import { join } from "node:path";
import { MAC_WINDOW_BUTTONS } from "@shared/macWindowButtons";
import type { ReleaseNotesView } from "@shared/releaseTracking";
import { SMALLEST_WINDOW } from "@shared/smallestWindow";
import { checksUpdates } from "@shared/update";
import { app, BrowserWindow } from "electron";
import { hostDesktop, hostPlatform } from "../core/platform";
import { installAppMenu, resetAllKeysAfterAsking } from "./appMenu";
import { followWindowMenu } from "./browserMenu";
import type { FrameMountRegistry } from "./frames/frameMounts";
import { broadcast } from "./ipc";
import { followWindowCommands, moveCommands, shellCommands } from "./keyboard";
import type { KeyReminderStore } from "./keyReminders";
import { launchMarks } from "./launchMarks";
import { followPresence } from "./presence";
import { followRendererRecovery } from "./rendererRecovery";
import { bringWindowForward } from "./runCommand";
import { assertSecurityBaseline, REQUIRED_WEB_PREFERENCES } from "./security/baseline";
import { lockdownNavigation } from "./security/navigation";
import type { RendererSourceOptions } from "./security/rendererSource";
import type { Shell } from "./shell";
import { showWhenReady } from "./showWhenReady";
import { followWindowState } from "./windowControls";
import { mainWindowMaterial, windowMaterialOptions } from "./windowMaterial";
import { followWindowSize } from "./windowSize";
import {
  appWindows,
  frontWindows,
  isOverlayWindow,
  markMainWindow,
  openMainWindows,
} from "./windows";

/**
 * The app's main window (docs/translucent-window.md, docs/keyboard.md): how
 * each one is made, and what follows it once the first mate started - the app
 * menu, What's New and Check for Updates, the window in front, and the window
 * again where closing it kept Firstmate working. `startApp` (./app.ts) opens
 * the first one once its first mate started, and never in a run.
 */

// This desktop's conventions (design skill readme, "Linux desktop
// conventions"): a Mac keeps its inset window buttons, menu and Dock.
const desktop = hostDesktop();

/** What every main window of one start is made with (`startApp`). */
export type MainWindowStart = {
  /** Where the main build lives (out/main). */
  mainDir: string;
  rendererSource: RendererSourceOptions;
  frameMounts: FrameMountRegistry;
  shell: Pick<
    Shell,
    "preferences" | "keymap" | "size" | "dispatch" | "windowFocused" | "windowFront"
  >;
  hideWindow: boolean;
  isDev: boolean;
  isRelease: boolean;
  /** What every app page learns from its preload's argv before its first paint. */
  pageArguments: () => string[];
  keyReminders: KeyReminderStore;
};

function createMainWindow(start: MainWindowStart): BrowserWindow {
  const {
    mainDir,
    rendererSource,
    frameMounts,
    shell,
    hideWindow,
    isDev,
    isRelease,
    pageArguments,
    keyReminders,
  } = start;
  const windowMaterial = mainWindowMaterial({
    platform: hostPlatform(),
    hidden: hideWindow,
  });
  const { additionalArguments, ...material } = windowMaterialOptions(windowMaterial);
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: SMALLEST_WINDOW.width,
    minHeight: SMALLEST_WINDOW.height,
    // A shown macOS window is the system material under the renderer's tint
    // (docs/translucent-window.md); every other window is the opaque void.
    ...material,
    show: false,
    // A Mac's window buttons sit inset in the top bar's left, on its line;
    // on any other desktop the window has no system frame or menu bar, and
    // the top bar draws its own buttons at its right (./windowControls.ts).
    ...(desktop.windowControls === "system"
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: MAC_WINDOW_BUTTONS }
      : { frame: false }),
    webPreferences: {
      preload: join(mainDir, "../preload/index.cjs"),
      // Empty share data spends activation locally, then fails validation
      // before any browser/OS request (frameActivation.ts). Enable it only
      // for the app window, never task browsers or the media probe.
      enableBlinkFeatures: "WebShare",
      // The page learns the material from its preload's argv, before its
      // first paint (src/shared/windowMaterial.ts), and the rest the same way.
      additionalArguments: [...additionalArguments, ...pageArguments()],
      ...REQUIRED_WEB_PREFERENCES,
      devTools: !isRelease,
    },
  });

  launchMarks.mark("windowCreated");
  followRendererRecovery(win.webContents);
  followWindowSize(win, shell.preferences);
  if (desktop.windowControls === "app") followWindowState(win);
  followPresence(win);
  followWindowMenu(win);
  const { panel: panelCommand, ...pageCommands } = shellCommands(win);
  followWindowCommands(
    win,
    { ...shell.size, ...moveCommands(win.webContents), ...pageCommands },
    shell.keymap,
    panelCommand,
    {
      system: desktop.keys,
      run: (action) => (action === "quit" ? app.quit() : win.close()),
    },
    (id) => keyReminders?.pressed(id, shell.keymap.bindings()),
    () => keyReminders?.letterCommandRan(),
  );
  // Its first frame: Electron says a hidden window is ready to show once its page first painted.
  win.once("ready-to-show", () => launchMarks.mark("firstFrame"));
  // E2E runs (isolated userData) stay hidden: the tests only need the
  // page, DOM, and IPC, and a flashing window disrupts the desktop.
  if (!hideWindow) showWhenReady(win, app.commandLine.getSwitchValue("ozone-platform"));

  win.webContents.once("did-finish-load", () => {
    void assertSecurityBaseline(win, isDev);
  });

  lockdownNavigation(win, rendererSource);

  // A renderer that navigates (a dev reload) abandons every frame it
  // mounted; the shell forgets those documents rather than serving them
  // to nobody.
  win.webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame) frameMounts.clear();
  });

  if (isDev && rendererSource.devServerUrl) {
    void win.loadURL(rendererSource.devServerUrl);
  } else {
    void win.loadFile(join(mainDir, "../renderer/index.html"));
  }

  markMainWindow(win);
  return win;
}

/**
 * Opens the first main window and follows it: answers what opens the window
 * again, and what follows each release note shown (the `inf:release-notes`
 * push), for `startApp` to call from then on.
 */
export function openMainWindow(start: MainWindowStart): {
  reopen: () => void;
  followReleaseNotes: (view: ReleaseNotesView) => void;
} {
  const { shell, isRelease } = start;
  // Whether a release note was shown, for the Help menu's What's New;
  // followed once the menu is installed below.
  let notesShown = false;
  // Whether this copy can check for updates, for the app menu's Check for Updates….
  let updatesChecked = true;
  const win = createMainWindow(start);
  // Every reader of the window's keys follows each install (docs/keyboard.md):
  // the page through its push, and the app menu, built again.
  shell.keymap.subscribe((snapshot) => broadcast("inf:keyboard:keymap", snapshot));
  // A menu command never reaches the card overlay, which floats over another app.
  const focusedWindow = () => {
    const focused = BrowserWindow.getFocusedWindow();
    if (focused && isOverlayWindow(focused)) return undefined;
    return focused ?? frontWindows()[0];
  };
  const rebuildMenu =
    desktop.windowControls === "system"
      ? installAppMenu(
          shell.keymap,
          {
            size: shell.size,
            shell: (command) => {
              const target = focusedWindow();
              if (target) shellCommands(target)[command]();
            },
            resetAllKeys: () => resetAllKeysAfterAsking(shell.keymap, focusedWindow()),
            whatsNew: () => notesShown,
            checksUpdates: () => updatesChecked,
          },
          isRelease,
        )
      : () => {};
  // The Help menu's What's New is greyed out until a release note was
  // shown (docs/release-notes.md "Reading a note again"): read now, then
  // followed through the push that says a new one was shown.
  const followReleaseNotes = (view: ReleaseNotesView) => {
    if (notesShown === view.notes.length > 0) return;
    notesShown = view.notes.length > 0;
    rebuildMenu();
  };
  void shell
    .dispatch("inf:release-notes:list", [])
    .then(followReleaseNotes)
    .catch(() => {});
  // Check for Updates… is greyed out on a copy whose installation the app
  // could not confirm, which cannot check (docs/keyboard.md, "The app menu").
  void shell
    .dispatch("inf:update:status", [])
    .then((status) => {
      if (updatesChecked === checksUpdates(status)) return;
      updatesChecked = checksUpdates(status);
      rebuildMenu();
    })
    .catch(() => {});
  // Each window says when it comes to the front and when it leaves it:
  // a first mate in another program pushes no card to a phone while one
  // is in front (docs/phone-push.md).
  const followFront = (window: BrowserWindow) => {
    window.on("focus", () => {
      shell.windowFocused();
      shell.windowFront(true);
    });
    const left = () =>
      shell.windowFront(
        appWindows().some((other) => other !== window && !other.isDestroyed() && other.isFocused()),
      );
    window.on("blur", left);
    window.on("closed", left);
  };
  followFront(win);
  if (win.isFocused()) shell.windowFront(true);
  app.on("activate", () => {
    // A panel's hidden capture is no window the person can use.
    if (openMainWindows().length === 0) {
      followFront(createMainWindow(start));
    }
  });
  // The window again, from the top bar's icon or a second launch, where
  // closing it kept Firstmate working (design skill readme, "Linux
  // desktop conventions"). A development run quits instead, unless
  // `pnpm dev`'s starter started it as the daily app.
  const reopen = () =>
    bringWindowForward(openMainWindows(), () => followFront(createMainWindow(start)));
  return { reopen, followReleaseNotes };
}

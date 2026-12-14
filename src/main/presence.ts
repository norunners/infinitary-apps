import { execFile } from "node:child_process";
import { settingFrom } from "@shared/envSettings";
import { type BrowserWindow, powerMonitor, systemPreferences } from "electron";
import { hostEnv } from "../core/hostEnv";
import { hostPlatform } from "../core/platform";
import { PresenceWatch } from "./presenceWatch";
import { watchWindowsDisplay } from "./windowsDisplay";

/**
 * Whether someone is at this computer (docs/ambient-music.md, "When nobody
 * is at the computer"), from what the system tells the app (./presenceWatch.ts).
 * A Mac and a Windows PC say it; a Linux desktop says none of it through
 * Electron, so there nobody is ever away and `watched` is false. Linux's
 * idle reading can answer zero forever on some Wayland desktops, so a card's
 * seen report reads idle time only where `watched` is true.
 */
let watch: PresenceWatch | null = null;
let readsSystem = true;

/**
 * Called once before any window opens. An isolated run reads no presence, so
 * every journey sees cards marked seen as on a computer that cannot tell;
 * `INFINITARY_PRESENCE=system` reads this computer's own there anyway.
 */
export function choosePresenceReading(isolated: boolean): void {
  readsSystem = !isolated || settingFrom(process.env, "PRESENCE") === "system";
}

/**
 * Whether `ioreg -n Root -d1` lists this user's console session as locked.
 * `IOConsoleUsers` holds one entry per logged-in user, so with fast user
 * switching another user's locked session sits beside this one.
 */
function ownSessionLocked(ioreg: string, uid: number | undefined): boolean {
  if (uid === undefined) return false;
  for (const entry of ioreg.match(/\{[^{}]*\}/g) ?? []) {
    if (!new RegExp(`"kCGSSessionUserIDKey"\\s*=\\s*${uid}(?!\\d)`).test(entry)) continue;
    return /"CGSSessionScreenIsLocked"\s*=\s*Yes/.test(entry);
  }
  return false;
}

export function presenceWatch(): PresenceWatch {
  if (watch) return watch;
  const platform = hostPlatform();
  const started = new PresenceWatch(
    readsSystem && (platform === "darwin" || platform === "win32"),
    () => powerMonitor.getSystemIdleTime(),
  );
  watch = started;
  if (!started.watched) return started;
  powerMonitor.on("lock-screen", () => started.set("locked", true));
  // Someone just unlocked this session, so its screens are lit and no
  // screen saver runs, even if those reasons' own stop events never came.
  powerMonitor.on("unlock-screen", () => {
    started.set("locked", false);
    started.touched();
  });
  // The events tell only a change: an app that starts on a locked screen
  // reads the lock once here, or it would count someone as present until
  // the next lock. On a Mac Electron's idle state reads such a lock as
  // "idle", so there the session's own flag is read instead; an event that
  // arrives first is newer than that answer.
  if (platform === "darwin") {
    let heard = false;
    powerMonitor.once("lock-screen", () => (heard = true));
    powerMonitor.once("unlock-screen", () => (heard = true));
    // i18n-exempt: a system tool's arguments, read by no person
    execFile(
      "/usr/sbin/ioreg",
      ["-n", "Root", "-d1"],
      { env: hostEnv(), timeout: 5_000 },
      (error, out) => {
        if (!error && !heard && ownSessionLocked(String(out), process.getuid?.()))
          started.set("locked", true);
      },
    );
  } else if (powerMonitor.getSystemIdleState(1) === "locked") started.set("locked", true);
  if (platform === "darwin") {
    // Fast user switching: another person's session took the screen.
    powerMonitor.on("user-did-resign-active", () => started.set("other-session", true));
    powerMonitor.on("user-did-become-active", () => started.set("other-session", false));
    systemPreferences.subscribeWorkspaceNotification("NSWorkspaceScreensDidSleepNotification", () =>
      started.set("screen-off", true),
    );
    systemPreferences.subscribeWorkspaceNotification("NSWorkspaceScreensDidWakeNotification", () =>
      started.set("screen-off", false),
    );
    // Not in Apple's documents, though long posted by the screen saver.
    systemPreferences.subscribeNotification("com.apple.screensaver.didstart", () =>
      started.set("screen-saver", true),
    );
    systemPreferences.subscribeNotification("com.apple.screensaver.didstop", () =>
      started.set("screen-saver", false),
    );
  }
  return started;
}

/**
 * Tells the window's page each time someone leaves this computer or comes
 * back. On Windows the display's own state reaches the app only through a
 * window, so each window also listens for it there.
 */
export function followPresence(win: BrowserWindow): void {
  const watched = presenceWatch();
  const stop = watched.listen((presence) => {
    if (!win.isDestroyed() && !win.webContents.isDestroyed())
      win.webContents.send("inf:window:presence", presence);
  });
  const stopDisplay =
    watched.watched && hostPlatform() === "win32"
      ? watchWindowsDisplay(win, (off) => watched.set("screen-off", off))
      : null;
  win.once("closed", () => {
    stop();
    stopDisplay?.();
  });
}

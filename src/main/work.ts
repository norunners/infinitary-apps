import { appendFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { inspect } from "node:util";
import { runCli } from "@core/helper/cli";
import { buildIdentityOf } from "@core/helper/sourceBuild";
import { watchRunStop } from "@core/helper/windowsTask";
import { helperWords } from "@core/helper/words";
import type { HostKeychain } from "@core/host";
import { fseventsdHelperPath } from "@core/placed/fseventsdAutoRestart";
import { dataFolderRefusal } from "@core/storage/dataFolderRefusal";
import { keepDataFolderPrivate } from "@core/storage/ownerOnly";
import { configureWindowsGit, findWindowsGit } from "@core/windowsGit";
import { settingFrom } from "@shared/envSettings";
import { app } from "electron";
import { hostPlatform } from "../core/platform";
import { readSelfSourceAsync, readSelfSourceIdentity } from "../core/selfSource/resolve";
import { registerFrameScheme } from "./frames/frameScheme";
import { askNotification } from "./host/askNotification";
import { createAxiProcessSpawner } from "./host/axiProcess";
import { diskDiscovery } from "./host/diskDiscovery";
import { hostProbes } from "./host/hostProbes";
import { nativeStandbyLock } from "./host/nativeSecrets";
import { createSetAsideProcessSpawner } from "./host/setAsideProcess";
import { createTaskBrowserHost } from "./host/taskBrowser";
import { startOwnDisplay, xvfbFailedWords } from "./ownDisplay";
import { followProcessesGone } from "./processesGone";
import { openWindowOnReopen } from "./runReopen";
import { onStopSignals } from "./stopSignals";
import { windowsStdin } from "./windowsStdin";
import { workContext } from "./workContext";

/**
 * Before `app.ready`. The entry awaits this module's load, and Electron is
 * ready once that entry has finished, so this runs before `prepareWorkMode`
 * can await a display and before `runWorkMode` opens the media probe.
 * Without these privileges Chromium refuses the probe's `app-frame:`
 * recording (`./frames/frameScheme.ts`).
 */
registerFrameScheme();

/**
 * The app started as `<app> work <command> ...` (docs/helper.md): it runs
 * work for another Mac's Firstmate, or for this Mac's as another macOS
 * user, with no window. Only Firstmate's own code runs - the archive the
 * fuses already pin - and the core's windowless composition
 * (src/core/helper/) does the work; this file only gives it the app's
 * version, where its data lives and the Terminal it was started from.
 *
 * Nothing of the app itself starts: the main entry (./index.ts) loads this
 * module instead of the app's (./app.ts), so none of the app's modules are
 * evaluated - no core, no window, no single-instance lock - and nothing in
 * the app's own userData is opened but its `work/` folder.
 */
/**
 * The notes the core's parts leave on the console - the search path it
 * found, a file it could not read - go to `work.log` in the data folder,
 * never to the Terminal the person reads; an error stays on stderr.
 */
function noteToLog(dataDir: () => string): void {
  const note =
    (level: string) =>
    (...parts: unknown[]) => {
      try {
        appendFileSync(
          join(dataDir(), "work.log"),
          `${new Date().toISOString()} ${level} ${parts.map((part) => (typeof part === "string" ? part : inspect(part))).join(" ")}\n`,
          { mode: 0o600 },
        );
      } catch {
        // Before the folder exists, or when it cannot be written, a note is dropped.
      }
    };
  console.log = note("log");
  console.info = note("info");
  console.debug = note("debug");
  console.warn = note("warn");
}

/**
 * This Mac's saved passwords, where Claude Code keeps its login, read the way
 * the app reads its own (./host/keychainProcess.ts) and loaded with the first
 * read, so a computer that never signs in to Claude never loads it. It
 * offers no unlock: nothing here ever lets macOS ask (docs/helper.md, "Its
 * own sign-ins").
 */
function savedPasswords(mainDir: string): HostKeychain {
  let loaded: Promise<HostKeychain> | undefined;
  const keychain = () =>
    (loaded ??= import("./host/electronKeychain").then(({ createElectronKeychain }) =>
      createElectronKeychain(join(mainDir, "keychainProcessMain.js")),
    ));
  return {
    findGenericPassword: async (query) => (await keychain()).findGenericPassword(query),
    readGenericPassword: async (query) => (await keychain()).readGenericPassword(query),
  };
}

/** The commands that live past Chromium's start, and so need a display to draw on. */
const DRAWING_COMMANDS = new Set(["join", "run", "update", "remove", "connect"]);

/**
 * What the work mode needs before Chromium opens a display: on Linux, a
 * display of its own (./ownDisplay.ts), which outlives any desktop session;
 * a Wayland session's own, which Chromium chose at its start; or with no
 * Xvfb, or one that would not start, an X session's. With no way to draw it
 * says what to install, or what Xvfb said, ends the work mode, and answers
 * false.
 */
export async function prepareWorkMode(args: readonly string[]): Promise<boolean> {
  const platform = hostPlatform();
  if (platform === "win32" && DRAWING_COMMANDS.has(args[0] ?? "")) return prepareOnWindows();
  if (platform !== "linux" || !DRAWING_COMMANDS.has(args[0] ?? "")) return true;
  const { place } = workContext();
  const chromiumPlatform = app.commandLine.getSwitchValue("ozone-platform");
  const own = await startOwnDisplay({
    platform,
    env: process.env,
    chromiumPlatform,
    dataDir: place.dataDir,
  });
  if (own.kind === "started") return true;
  if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) return true;
  const words = own.kind === "xvfb-failed" ? xvfbFailedWords(own) : helperWords.needsDisplay;
  process.stdout.write(`${words.join("\n")}\n`, () => app.exit(1));
  return false;
}

/**
 * On Windows, before anything writes the work folder (docs/helper.md, "On
 * Windows"): the folder takes an owner-only access list, as the app's own
 * data folder does (docs/windows-private-files.md), or the work mode says
 * why it cannot and ends; and the Git for Windows the window found or
 * installed runs its commands and git (src/core/windowsGit.ts).
 */
async function prepareOnWindows(): Promise<boolean> {
  const { place } = workContext();
  const privacy = await keepDataFolderPrivate({
    platform: "win32",
    dataDir: place.dataDir,
    env: process.env,
    tempDir: tmpdir(),
  });
  const refused = privacy.refused ? dataFolderRefusal(dirname(place.dataDir), privacy) : null;
  if (refused) {
    process.stdout.write(`${refused.title}\n${refused.message}\n${refused.next}\n`, () =>
      app.exit(1),
    );
    return false;
  }
  configureWindowsGit(await findWindowsGit(process.env));
  return true;
}

/** `mainDir` is where the main process's built entries are, the task command's among them. */
export function runWorkMode(args: readonly string[], mainDir: string): void {
  // No Dock icon, no menu bar, never brought forward: macOS lists it as
  // background-only. macOS still lists it under the app's own identity, so
  // a click on the app that reaches it - one that runs the app a person
  // clicks, as a Mac joined at its window's first launch does - opens the
  // window beside it, as the home's run does (./runReopen.ts). That window
  // starts as at any launch: a view of the home this work runs for
  // (docs/view.md, "A Mac that runs work").
  if (hostPlatform() === "darwin") {
    app.setActivationPolicy("prohibited");
    openWindowOnReopen({
      app,
      execPath: process.execPath,
      args: app.isPackaged ? [] : [app.getAppPath()],
    });
  }
  // Nothing is ever drawn, and the connection is Node's own, so Chromium's
  // graphics and network services each run as a thread of this process
  // rather than a process of their own, and graphics never touches the
  // hardware: the work is one process.
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch("in-process-gpu");
  app.commandLine.appendSwitch("enable-features", "NetworkServiceInProcess2");
  const { place, launcher, serviceManager, backgroundEnv } = workContext();
  // Chromium's own files, which Electron makes even with no window, go in
  // the work folder, never in the app's own userData: the folder the work is
  // in now, whose `chromium/` the one-time move leaves behind.
  app.setPath("userData", join(place.dataDir, "chromium"));
  // Terminal shows only what the work mode says to its person; the notes
  // its parts leave go to the folder's own log, in the folder the work is
  // in now: an older spelling's until the one-time move brings it over.
  let workingIn = place.dataDir;
  noteToLog(() => workingIn);

  // Ctrl-C, or a service stopping it, quits the app; the command ends
  // first and says so, then the app exits with its code.
  let stop: () => void = () => {};
  const stopped = new Promise<void>((resolve) => {
    stop = resolve;
  });
  let ending = false;
  // The only windows here are hidden: the media probe's, short-lived
  // (./mediaProbe.ts), and the pages of its tasks' browsers
  // (./host/taskBrowser.ts). The last of them closing is no reason to quit.
  app.on("window-all-closed", () => {});
  app.on("will-quit", (event) => {
    if (ending) return;
    event.preventDefault();
    stop();
  });
  // Electron makes the first Ctrl-C (SIGINT), SIGTERM or SIGHUP that quit.
  // Node hears a signal only once something listens for it, and then in
  // Electron's place; a module loaded later that listens - Pi's sign-in store
  // locks its file through signal-exit - would take the signal from Electron
  // and, hearing no other listener, end the process by the signal itself,
  // before the command ends. A listener of the work mode's own, here before
  // Electron is ready, keeps Electron the one that hears it, and stops the run
  // the same way should Node ever be the one.
  onStopSignals(() => stop());
  // On Windows another program ends this one at once rather than signal it,
  // so its Task Scheduler entry's removal and pause ask through the folder
  // instead (`requestRunStop`, @core/helper/windowsTask), as `<app> run` is asked.
  if (hostPlatform() === "win32" && args[0] === "run")
    watchRunStop(place.dataDir, new Date(), () => stop());

  const isolated = !app.isPackaged && Boolean(settingFrom(process.env, "HELPER_DATA_DIR")?.trim());
  const standbyLock = isolated
    ? undefined
    : nativeStandbyLock({
        platform: hostPlatform(),
        flavor: place.flavor,
      });

  // The yes at this computer asks its person with a notification while the work runs here.
  const ask = askNotification({ isolated, packaged: app.isPackaged });
  void runCli(args, {
    version: app.getVersion(),
    ...(ask ? { notifications: { ask } } : {}),
    processesGone: (hear) => {
      followProcessesGone(app, hear);
    },
    // Which build this is, which its hello tells its home (docs/devices.md, "Matching the home's build").
    build: buildIdentityOf({
      packaged: app.isPackaged,
      appDir: app.getAppPath(),
      releaseCommit: app.isPackaged
        ? readSelfSourceIdentity({
            isPackaged: true,
            resourcesPath: process.resourcesPath,
            appPath: app.getAppPath(),
            version: app.getVersion(),
            computer: hostname(),
          }).commit
        : null,
    }),
    appDir: app.getAppPath(),
    source: () =>
      readSelfSourceAsync({
        isPackaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
        appPath: app.getAppPath(),
        version: app.getVersion(),
        computer: hostname(),
      }),
    place,
    // The background starts this app again as it was started here: the
    // installed app itself, or Electron with the checkout's folder.
    launcher,
    serviceManager,
    backgroundEnv,
    // The app's own git helper, outside the archive in a packaged app.
    gitAskpass: app.isPackaged
      ? join(process.resourcesPath, "git-askpass")
      : join(app.getAppPath(), "resources", "git-askpass"),
    ...(hostPlatform() === "darwin"
      ? {
          fseventsdHelper: fseventsdHelperPath({
            packaged: app.isPackaged,
            resourcesDir: process.resourcesPath,
            appDir: app.getAppPath(),
          }),
        }
      : {}),
    // The app's own git: beside the archive in an installed app, in the
    // checkout's vendor/ otherwise.
    appGit: {
      packaged: app.isPackaged,
      appDir: app.getAppPath(),
      resourcesDir: process.resourcesPath,
    },
    // A run whose data a test isolated reads no saved passwords, so no test
    // ever reads the Claude login of the person running it.
    ...(hostPlatform() === "darwin" && !isolated ? { keychain: savedPasswords(mainDir) } : {}),
    // This computer's own lock for the secrets kept with its copy
    // (docs/devices.md, "Secrets on a computer that keeps a copy"), never in
    // a run a test isolated, which keeps no Secrets of the person's.
    ...(standbyLock ? { standbyLock } : {}),
    // A card's demo recording and a preview's project font are read here
    // before the card goes to the home, as they are on the home.
    ...hostProbes(),
    // Each task's own browser runs here, in hidden windows of its own, and
    // its crewmate reaches it through this computer's own task channel
    // (docs/task-browser.md, "On another computer").
    browser: {
      host: createTaskBrowserHost(),
      spawner: createAxiProcessSpawner(join(mainDir, "axiProcess.js")),
      binDir: app.isPackaged
        ? join(process.resourcesPath, "axi-bin")
        : join(app.getAppPath(), "resources", "axi-bin"),
    },
    // A file the home copies from here is set aside in a process of its
    // own, so the copy never drops this process's locks (docs/files.md).
    diskDiscovery: diskDiscovery(join(mainDir, "diskVolumeProcess.js")),
    setAsideProcess: createSetAsideProcessSpawner(join(mainDir, "setAsideProcess.js")),
    env: process.env,
    stdin: hostPlatform() === "win32" ? windowsStdin() : process.stdin,
    stdout: process.stdout,
    stopSignal: () => stopped,
    workingIn: (dataDir) => {
      workingIn = dataDir;
    },
  })
    .catch((error: unknown) => {
      process.stderr.write(
        `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
      );
      return 1;
    })
    .then((code) => {
      ending = true;
      // What it said reaches the Terminal before the process ends.
      process.stdout.write("", () => app.exit(code));
    });
}

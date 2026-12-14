import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { homedir, tmpdir, userInfo } from "node:os";
import { basename, join } from "node:path";
import { changesWithout } from "@core/connection/contractChanges";
import { shellSignIn } from "@core/devices/addressSignIn";
import { ownComputerName } from "@core/devices/computerName";
import { homeFinder } from "@core/devices/findHome";
import { JoinedHome } from "@core/devices/joinedHome";
import { dueMove, type FolderMove } from "@core/folderMove/due";
import { startInBackground } from "@core/helper/background";
import { grantFollowed } from "@core/helper/fromWindow";
import { hostEnv, hostPath } from "@core/hostEnv";
import { type Core, startCore } from "@core/index";
import { isAllowedOpenExternalUrl } from "@core/openExternal";
import { appPathsFor } from "@core/paths";
import { createManagedPolicy } from "@core/policy/managedPolicy";
import { POLICY_ADDRESS_FOLDER, policyUserAgent } from "@core/policy/policyAddress";
import { readStandIns } from "@core/standIns";
import { dataFolderRefusal } from "@core/storage/dataFolderRefusal";
import { clearPrivateTemp, keepDataFolderPrivate } from "@core/storage/ownerOnly";
import {
  SAVED_DATA_REFUSAL_TITLE,
  UnsupportedSavedDataError,
} from "@core/storage/savedDataCompatibility";
import { keepRecordBeforeSourceRun } from "@core/storage/sourceRunCopy";
import { viewTailscale } from "@core/tailscale/privateNetwork";
import { computerTrustSettled, trustComputerRootsInBackground } from "@core/trustedRoots";
import { channelPolicyOf } from "@core/update/channelLock";
import { DEV_STARTER_SETTING, markStarted } from "@core/update/devStarter";
import { createInstalledUpdateChecker } from "@core/update/updateChecker";
import { crewWorkHeldThere } from "@core/update/updateHold";
import { configureWindowsGit, findWindowsGit } from "@core/windowsGit";
import { APP_IDENTITIES, OWN_IDENTITY, readSpellings } from "@shared/codeNames";
import { settingFrom } from "@shared/envSettings";
import { computerLanguagesArgument } from "@shared/fonts";
import { setComputerLocale } from "@shared/i18n/current";
import {
  languageArgument,
  localeArgument,
  readableLocale,
  SOURCE_LANGUAGE,
  textDirection,
} from "@shared/i18n/languages";
import { speakLanguage } from "@shared/i18n/load";
import {
  chosenLanguage,
  defaultLanguage,
  languageOverride,
  startLanguage,
} from "@shared/i18n/start";
import { platformArgument } from "@shared/platform";
import { FRAME_FOCUS_BLINK_FEATURE } from "@shared/plugins/containment";
import type { ReleaseNotesView } from "@shared/releaseTracking";
import { remoteAllowed } from "@shared/remoteAccess";
import { app, BrowserWindow, dialog, Menu, nativeTheme, powerMonitor, session } from "electron";
import { hostDesktop, hostPlatform } from "../core/platform";
import { relaunchInstalledCopy } from "./appImageRestart";
import { nameAppMenu } from "./appMenu";
import {
  betweenStops,
  entryWaitMs,
  LET_GO_JOB_ARG,
  noteStartedHere,
  START_HERE_ARG,
  startedHere,
} from "./besideRun";
import { type CardOverlayHost, cardOverlayAbsence, startCardOverlay } from "./cardOverlayWindow";
import { disableChromiumFeatures } from "./chromiumFeatures";
import { commandStarter, moveLoginToCommand } from "./commandStarter";
import { windowFileViews } from "./frames/fileViews";
import { frameFontFiles } from "./frames/fontFiles";
import { frameLibPins } from "./frames/frameLibFiles";
import { FrameMountRegistry } from "./frames/frameMounts";
import { handleFrameProtocol } from "./frames/frameProtocol";
import { handOverProfileDir, runHandOver } from "./handOver";
import { handOverNames, handOverReach } from "./handOverReach";
import { openHomeConnection } from "./homeConnection";
import {
  createElectronHost,
  type ElectronHostOptions,
  forgetAutostart,
  startAtLoginFor,
} from "./host/electronHost";
import { createElectronKeychainFile } from "./host/electronKeychain";
import {
  approverCustodyForMoves,
  nativeApproverForView,
  nativeSecrets,
  nativeStandbyLock,
} from "./host/nativeSecrets";
import { openWindowStandIn } from "./host/openWindowStandIn";
import { sessionScreen } from "./host/sessionScreen";
import { broadcast, registerIpc } from "./ipc";
import { KeyReminderStore } from "./keyReminders";
import { launchMarks } from "./launchMarks";
import { deferCoreDisposal } from "./lifecycle";
import { answerStartupAsks, STARTUP_ASK_BUTTONS, startupAsks } from "./linuxStartup";
import { WorkLocalYes } from "./localYesWork";
import { openMainWindow } from "./mainWindow";
import { startOwnDisplay, xvfbFailedWords } from "./ownDisplay";
import { choosePresenceReading, presenceWatch } from "./presence";
import { followSecondLaunches, watchRefusedLaunch } from "./refusedLaunch";
import { resetsFor } from "./reset/wiring";
import {
  clearWindowAnswers,
  commandHolding,
  commandPipe,
  holdCommandPipe,
  keepsStarterBesideGrant,
  lockHolder,
  ownedRunOf,
  processAlive,
  programIdentity,
  RUN_REFUSED_EXIT,
  RUN_WORDS,
  runOptions,
  stopRunningCommand,
  windowProfileDir,
} from "./runCommand";
import { handOverInRun, type RunHandOver } from "./runHandOver";
import { endRun, RunLife } from "./runLife";
import { bundleOf, openNewCopy, openWindowOnReopen } from "./runReopen";
import { readRunStatus } from "./runStatus";
import { showDataRefusal, showSavedDataRefusal } from "./savedDataRefusal";
import { registerPrivilegedSchemes } from "./schemes";
import { installCsp } from "./security/baseline";
import { configurePermissions } from "./security/permissions";
import { defaultRendererSourceOptions } from "./security/rendererSource";
import { Shell } from "./shell";
import { ownStartEntry } from "./startAtBootContext";
import { showTrayIcon } from "./trayIcon";
import {
  chooseUserDataDir,
  folderSpellingFor,
  packagedFlavor,
  readPackageJsonAt,
} from "./userDataDir";
import { createVoiceHelper, speechPlace } from "./voice/voiceHelper";
import { VoiceModelService } from "./voice/voiceModelService";
import { handleVoiceModelProtocol } from "./voice/voiceProtocol";
import { appWindows, confirmationWindow, mainWindowOpen, startWindowsOver } from "./windows";
import { ensureWindowsGit, GIT_SETUP_WORDS, windowsGitDeps } from "./windowsGitSetup";
import { windowsAppUserModelId } from "./windowsStartup";
import { workContext } from "./workContext";

/**
 * The Electron host (daemon study D1): the window, the security lockdown,
 * the voice plumbing, and the IPC adapter. Everything the app DOES lives in
 * src/core/, which this process starts as its first client - or, when this
 * app controls Firstmate on another Mac, does not start at all, and asks
 * that Mac instead (./shell.ts, docs/view.md). The main entry (./index.ts)
 * loads this module only when the app starts as itself, never when it runs
 * work for another Mac (./work.ts, docs/helper.md).
 */

const isDev = !app.isPackaged;
// A run `pnpm dev`'s starter started (docs/alpha.md, "Updates from source"):
// its main process runs, so the build it started works, and as the daily app
// it keeps working when its window closes, like the installed app.
const devStarterDir = isDev ? settingFrom(process.env, DEV_STARTER_SETTING)?.trim() : undefined;
if (devStarterDir) {
  try {
    markStarted(devStarterDir);
  } catch {
    // The starter then reads this start as one that failed, which only matters after an update.
  }
}
/** A run from source that quits with its last window: every one but the starter's. */
const quitsWithWindow = isDev && !devStarterDir;
const isRelease = !isDev && packagedFlavor(readPackageJsonAt(app.getAppPath())) === "release";
// Windows files the app's windows and notifications under the identity its
// Start menu entry carries (./windowsStartup.ts).
if (hostPlatform() === "win32") app.setAppUserModelId(windowsAppUserModelId(isRelease));

/**
 * Turns start at login on for this app once the work is in, as the older
 * app had it, and forgets the older app's own entry, which would start the
 * same program again. A development run's rehearsal leaves this computer's
 * login items alone.
 */
function carryStartAtLogin(move: FolderMove): void {
  if (isDev) return;
  startAtLoginFor(basename(move.to)).set(true);
  forgetAutostart(basename(move.from));
}

// This desktop's conventions (design skill readme, "Linux desktop
// conventions"): a Mac keeps its inset window buttons, menu and Dock.
const desktop = hostDesktop();
/**
 * The catalog language the operating system asks for, read once the app is
 * ready (docs/i18n.md, "The language fact"): what a saved choice is weighed
 * against, and what the default language is once the app follows the
 * computer ("The default language").
 */
let systemLanguage: string = SOURCE_LANGUAGE;

/**
 * The computer's own preferred locale, the first of its preferred languages,
 * read with its language: English writes dates and times in it (docs/i18n.md,
 * "Dates and times").
 */
let computerLocale: string | undefined;

/**
 * Every language the computer prefers, most preferred first, read with its
 * language: a window puts their scripts' faces after the chosen font in that
 * order (docs/fonts.md, "Letters in other scripts").
 */
let computerLanguages: readonly string[] = [];

/** The key reminder's switch and the keys pressed, made once userData is decided (./keyReminders.ts). */
let keyReminders: KeyReminderStore | null = null;

/**
 * What every app page learns from its preload's argv before its first paint:
 * its desktop (src/shared/platform.ts), its language (docs/i18n.md) and the
 * computer's languages (docs/fonts.md).
 */
function pageArguments(): string[] {
  return [
    platformArgument(hostPlatform()),
    languageArgument(defaultLanguage(systemLanguage)),
    ...(computerLocale ? [localeArgument(computerLocale)] : []),
    computerLanguagesArgument(computerLanguages),
  ];
}

/** The app started as `<app> run` (./runCommand.ts): the words after `run`. */
/** A run's words after `run`, and the mark its agent gave it (`takeRunAgentMark`), already taken. */
export type RunStart = { args: readonly string[]; agentMark?: string };

/** What a run asked to stop as its core accepted its saved data throws there, so the core starts nothing; never shown. */
// i18n-exempt: the reason a start ends on a stop asked before it, read by no person
const RUN_START_STOPPED = "stop asked before start";

/**
 * The app itself, with its core and, unless a command started it with no
 * window (`run`, ./runCommand.ts, docs/run.md), its window. `mainDir` is
 * where the main build lives (out/main): the entry says it, since this
 * module is a chunk of its own beneath it. A run awaits its display on Linux
 * before Chromium opens one, so the entry awaits this.
 */
export async function startApp(
  mainDir: string,
  run: RunStart | null = null,
  capabilities: Pick<ElectronHostOptions, "secrets"> & { started?: (core: Core) => void } = {},
): Promise<void> {
  const windowless = run !== null;
  const options = run ? runOptions(run.args) : {};
  if (!options) {
    process.stderr.write(`${RUN_WORDS.usage.join("\n")}\n`, () => process.exit(2));
    return;
  }
  // No Dock icon, no menu bar, never brought forward: macOS lists a run as
  // background-only, as it does the work mode.
  // A click on the app that reaches the run - a development run's, or one
  // that runs from the main executable (./runReopen.ts) - opens the window beside it.
  if (windowless && hostPlatform() === "darwin") {
    app.setActivationPolicy("prohibited");
    openWindowOnReopen({
      app,
      execPath: process.execPath,
      args: app.isPackaged ? [] : [app.getAppPath()],
    });
  }
  const rendererSource = defaultRendererSourceOptions(mainDir);

  // Privileged schemes must be registered before the app is ready, all in
  // one call: the voice model's and the plugin frames' (./schemes.ts).
  // The work mode registers the frame scheme alone (./work.ts); a process
  // calls this once.
  registerPrivilegedSchemes();

  // A card's or a panel's frame takes focus only from the captain's own
  // click or key (FRAME_ALLOW, docs/ui-plugins.md "Focus and the frames"):
  // Chromium honours that policy only with this feature on, and every
  // renderer, each frame's own included, reads it from the switches it
  // starts with, so it is set before the app is ready.
  app.commandLine.appendSwitch("enable-blink-features", FRAME_FOCUS_BLINK_FEATURE);

  // Chromium features the app never uses, off before Chromium reads its
  // feature list, so a quit never waits on one of them (./chromiumFeatures.ts).
  disableChromiumFeatures(app.commandLine);

  // userData is decided before anything reads it - above all before the
  // single-instance lock, which lives inside it (./userDataDir.ts). The
  // release and pnpm dev open <appData>/infinitary, the person's own saved
  // data; the local dev bundle opens <appData>/infinitary-dev. In dev, an
  // isolated dir can be requested via INFINITARY_USER_DATA_DIR so e2e runs
  // get fresh state without touching real data; packaged builds ignore it.
  const folderSpelling = folderSpellingFor({ packaged: app.isPackaged, env: process.env });
  const userDataChoice = chooseUserDataDir({
    packaged: app.isPackaged,
    env: process.env,
    hasUserDataDirSwitch: app.commandLine.hasSwitch("user-data-dir"),
    appData: app.getPath("appData"),
    readAppPackageJson: readPackageJsonAt(app.getAppPath()),
    spelling: folderSpelling,
  });
  // The one-time move (src/core/folderMove/move.ts): an app with a new
  // identity that finds an older app's folder of its flavor brings that work
  // into its own before anything opens either: this build is Infinitary, so
  // it moves Firstmate 3000's folder of its flavor. An isolated or switched
  // folder never moves. While a move is due, Chromium runs on a
  // throwaway profile beside the folders (./handOver.ts).
  let move =
    userDataChoice.kind === "flavor"
      ? dueMove({
          appData: app.getPath("appData"),
          spelling: folderSpelling,
          flavor: userDataChoice.flavor,
        })
      : null;
  // A run hands over in its terminal before Chromium opens either folder,
  // taking over from an older copy with no window that still holds the
  // older one, and then goes on from its own (./runHandOver.ts).
  if (move && windowless) {
    const moving = move;
    let handed: RunHandOver;
    try {
      handed = await handOverInRun(moving, workContext(), () => carryStartAtLogin(moving));
    } catch (error) {
      endRun(1, RUN_WORDS.couldNotStart(error instanceof Error ? error.message : String(error)));
      return;
    }
    if (handed.kind === "ended") {
      const { end } = handed;
      // A stop ends cleanly, as a run's stop does; anything else ends as a start that failed.
      if (end.reason === "signal")
        process.stdout.write(`${end.lines.join("\n")}\n`, () => app.exit(end.exitCode));
      else endRun(end.exitCode, end.lines);
      return;
    }
    move = null;
  }
  if (move) {
    app.setPath("userData", handOverProfileDir(move.to));
  } else if (userDataChoice.kind !== "switch") {
    app.setPath("userData", userDataChoice.dir);
  }
  const isolatedUserDataDir = userDataChoice.kind === "isolated" ? userDataChoice.dir : undefined;
  choosePresenceReading(Boolean(isolatedUserDataDir));
  // pnpm dev on the person's own data folder: a run from source with nothing isolating it.
  const sourceOnOwnData = !app.isPackaged && userDataChoice.kind === "flavor";
  // An isolated run is started from outside, which starts it again; only a person's app starts
  // itself again. A development one notes the words it would start with in the file
  // `INFINITARY_RELAUNCH_NOTE` names, so a journey starts what it asked for
  // (tests/e2e/window-starts-run.spec.ts).
  const relaunchNote =
    isDev && isolatedUserDataDir ? settingFrom(process.env, "RELAUNCH_NOTE") : undefined;
  const relaunchWith = (args: string[], execPath?: string) => {
    if (isolatedUserDataDir) {
      if (relaunchNote) writeFileSync(relaunchNote, JSON.stringify(args));
      return;
    }
    // A window following a replaced AppImage starts from the new file, and
    // from this process: Electron's relaunch helper would start it with
    // no_new_privs, and the new file could not mount (#697).
    relaunchInstalledCopy({
      platform: hostPlatform(),
      isolated: false,
      execPath,
      args,
      env: hostEnv(),
      pid: process.pid,
      electronRelaunch: (next, nextArgs) => {
        app.relaunch({ args: [...nextArgs], ...(next ? { execPath: next } : {}) });
      },
    });
  };
  // The e2e that launches from source without an isolated dir still keeps
  // its window hidden (captain directive: e2e runs are windowless).
  const hideWindow =
    Boolean(isolatedUserDataDir) || (isDev && settingFrom(process.env, "HIDE_WINDOW") === "1");

  const desktopScreen = sessionScreen(process.env); // Before a run's own display, which no one sees.
  let ownDisplay = false;
  if (windowless) {
    // On Linux a run draws its hidden pages - a task's browser, a card's
    // demo checked before it goes up - on a display of its own, which
    // outlives any desktop session, as the work mode does (./ownDisplay.ts).
    const own = await startOwnDisplay({
      platform: hostPlatform(),
      env: process.env,
      chromiumPlatform: app.commandLine.getSwitchValue("ozone-platform"),
      dataDir: app.getPath("userData"),
    });
    ownDisplay = own.kind === "started";
    // Chromium's GPU process keeps the display this process started with,
    // so a run started inside a desktop session would draw its pages' windows
    // on its own display but composite them on the desktop's, where no window
    // has their numbers: ANGLE's GLX surface then reads a missing window's
    // visual and the GPU process crashes (#610). Graphics as a thread of
    // this process, off the hardware, use the display it now names, as the
    // work mode's do: a display in memory has no graphics card to lose.
    if (ownDisplay) {
      app.disableHardwareAcceleration();
      app.commandLine.appendSwitch("in-process-gpu");
    }
    if (
      !ownDisplay &&
      hostPlatform() === "linux" &&
      !process.env.DISPLAY &&
      !process.env.WAYLAND_DISPLAY
    ) {
      endRun(1, own.kind === "xvfb-failed" ? xvfbFailedWords(own) : RUN_WORDS.needsDisplay);
      return;
    }
  }

  // A Mac keeps Firstmate in its Dock with the window closed; another
  // desktop keeps it working with its icon in the top bar (./trayIcon.ts).
  const keepsWorkingClosed = hostPlatform() === "darwin" || desktop.closeToIcon;
  // Opens the window again where closing it left Firstmate working with none.
  let reopen: () => void = () => {};

  // The data folder: the record and everything a first mate keeps. Beside a
  // run the window joins it as a view of its first mate (docs/run.md, "The
  // window opened beside it") and keeps a browser profile of its own, since
  // the run's holds the folder's; it asks before it asks for the lock.
  const dataDir = app.getPath("userData");
  // On Windows the data folder takes an owner-only access list before
  // anything writes it, or is refused as an unsafe place; a system temporary
  // folder another account can read gives way to one inside it
  // (src/core/storage/ownerOnly.ts, docs/windows-private-files.md).
  const privacy = move
    ? null
    : await keepDataFolderPrivate({
        platform: hostPlatform(),
        dataDir,
        env: process.env,
        tempDir: tmpdir(),
      });
  if (privacy?.refused) {
    const { why, detail } = privacy.refused;
    console.warn(`[data folder] not kept private (${why})${detail ? `: ${detail}` : ""}`);
  }
  // It joins too when it opens between two commands, where a start entry
  // will start the next: it waits for that one, under its notice, and
  // starts no first mate of its own unless the person chose Start it here
  // (docs/run.md, "When the command stops").
  // The start entry's own restart wait; a development run may stand in a shorter one.
  const restartWaitMs =
    isDev && Number(settingFrom(process.env, "RUN_RESTART_WAIT_MS")) > 0
      ? Number(settingFrom(process.env, "RUN_RESTART_WAIT_MS"))
      : undefined;
  // How long a running command gets to answer the window; a development run may stand in a shorter one.
  const answerWaitMs =
    isDev && Number(settingFrom(process.env, "RUN_ANSWER_WAIT_MS")) > 0
      ? Number(settingFrom(process.env, "RUN_ANSWER_WAIT_MS"))
      : undefined;
  // Start it here: the person chose this window's own first mate over waiting
  // for the command that ended, which no later launch waits for again.
  const startsHere = !windowless && process.argv.includes(START_HERE_ARG);
  if (startsHere) noteStartedHere(dataDir, readRunStatus(dataDir));
  // This user's work: a computer that joins here runs its home's work
  // there, and a computer a command or its address added controls its
  // home with the grant its work keeps (docs/view.md, "A Mac that runs work").
  const work = workContext(isolatedUserDataDir);
  // The window starts the command itself (docs/run.md, "The window starts
  // it"; the captain's answer on INF-1352's plan, starter=login-agent): with
  // none running, it sets `<app> run` up with this account's service manager
  // and opens beside it. Never where that run would not open the folder or
  // would control another computer, beside an earlier version's system job
  // (`mac-daemon`), which starts the run itself, or once the person chose
  // Start it here. A Mac's login agent `start-at-boot` writes is the window's
  // own, so the window starts the run with it as it does on Linux.
  const joinedHere = new JoinedHome(join(dataDir, "joined"));
  // A grant an address add left in the work folder takes the window's
  // starter away while no command runs, so the window opens as that home's
  // view as it always has; beside the command this app's own agent started it
  // keeps that agent, so the window opens beside the command and follows
  // along. A grant the window kept its own first mate beside counts as none.
  // A command the person started by hand keeps running, with no starter
  // beside it (docs/view.md, "Following along").
  const starterOptions = {
    work,
    flavor: work.place.flavor,
    dataDir,
    isolated: Boolean(isolatedUserDataDir),
    switched: userDataChoice.kind === "switch",
    packaged: app.isPackaged,
  };
  // Start it here over a run that its own agent started again since (the job's own start after a
  // force stop, or one that came in its place): the window opens beside that run as its own, with its
  // starter, and neither starts nor stops it; over a run started by hand, or none, it has no starter.
  // One reading decides both whether a command holds the folder and whether it is the agent's own,
  // so the window never opens beside an owned run with no starter, nor keeps a starter for none.
  // The same reading decides whether a grant waiting keeps the starter (`keepsStarterBesideGrant`).
  const holding = commandHolding(dataDir);
  // A command holds the folder that is not known to be the noted run, as where Windows cannot read
  // its birth: it may be a window's lock beside a stale note. The window keeps its starter, opens
  // beside nothing yet and asks whoever holds the lock to answer (`lockHolderKind`), starting again
  // once a run is known to hold it.
  const unknownHolder = holding.running && !holding.known;
  const starter =
    windowless ||
    move ||
    (startsHere && holding.owned === null && !unknownHolder) ||
    ownStartEntry(dataDir) === "mac-daemon" ||
    dataFolderRefusal(dataDir, privacy) ||
    joinedHere.read() ||
    !keepsStarterBesideGrant(holding, grantFollowed(work.place.dataDir, joinedHere))
      ? null
      : commandStarter(starterOptions);
  let besideRun = !windowless && holding.running && holding.known;
  // When this window started the command it opens beside, until that one welcomes it.
  let startedAt: number | undefined;
  // A window already running its first mate here holds the folder's lock:
  // this launch only focuses it, and a command started now could not open it.
  // Where the lock names no holder (Windows' own lock), a held one is a window's too.
  const holder = lockHolder(dataDir);
  const heldByWindow =
    holder === undefined
      ? hostPlatform() === "win32"
      : typeof holder === "number" && processAlive(holder);
  // An installed app on a Windows PC with no Git yet offers it first
  // (./windowsGitSetup.ts), which a run cannot: this window runs its own
  // first mate, and the next window starts the command once Git is there.
  const gitForRun =
    hostPlatform() !== "win32" ||
    !app.isPackaged ||
    !starter ||
    besideRun ||
    Boolean(await findWindowsGit(process.env));
  // The start asked of the service manager: the window opens beside the command without waiting for
  // its answer, and follows it (`BesideOptions.starting`).
  let commandStart: Promise<boolean> | undefined;
  // Start it here never starts the command: its starter only keeps the run it opens beside.
  if (!besideRun && starter && !startsHere && !heldByWindow && gitForRun) {
    // Where the service manager cannot be asked at all, as a Linux computer with no user systemd,
    // this window runs its own first mate rather than open beside a start that fails every launch.
    if ((await starter.startable?.()) ?? true) {
      startedAt = Date.now();
      besideRun = true;
      commandStart = starter.start();
    }
  } else if (!besideRun && !windowless && !startsHere)
    besideRun = betweenStops(readRunStatus(dataDir), ownStartEntry(dataDir), {
      now: Date.now(),
      waitMs: entryWaitMs(restartWaitMs),
      startedHere: startedHere(dataDir),
    });
  if (besideRun) app.setPath("userData", windowProfileDir(dataDir));
  // A window launch on the folder's own lock that opens beside no run asks a window that holds the
  // lock to answer, which a run never does (`lockHolderKind`), so a refused launch knows a window is
  // there before it quits: a run may hold the lock before it notes itself, or with a note this
  // launch cannot tell, and ignores a second launch. Never during a folder move, whose lock is a
  // throwaway profile's.
  const answerAsk = !windowless && !move && !besideRun ? randomBytes(8).toString("hex") : null;
  const lockAsk = answerAsk ? { windowAnswers: answerAsk, asker: process.pid } : undefined;
  /** The live program the folder's lock names, by its link: null for none, undefined unnamed. */
  const lockHolderNow = () => {
    const pid = lockHolder(dataDir);
    return typeof pid === "number" && !processAlive(pid) ? null : pid;
  };
  // The holder this launch's own ask reaches, read just before it, so a holder that takes the
  // lock after is asked too (`lockHolderKind`).
  const askedHolder = answerAsk ? lockHolderNow() : undefined;
  const onWindows = hostPlatform() === "win32";
  // Single instance: a second launch focuses the existing window instead,
  // or, where closing kept Firstmate working with no window, opens it again.
  // A second run says so and exits.
  if (!app.requestSingleInstanceLock(lockAsk)) {
    if (windowless) endRun(1, RUN_WORDS.alreadyOpen);
    // A run took the folder after this window read it, as the agent's job starting its run again
    // after Start it here's force stop: a run ignores a second launch, so this window starts again
    // and opens beside it, never quitting with no window and never starting or stopping that run.
    // A run notes that it holds the folder in the same step as it takes the lock, and one that
    // ends before then lets the lock go, which this window then starts again on as well; a window
    // that holds the lock answers and focuses itself, and this launch quits, as it does once the
    // holder its ask reached shows it is no command by what it runs as (`holderIsWindow`): a window
    // from before that answer, which brought its window forward at the ask as every version does.
    // A holder that shows nothing yet, as one with no command's pipe on Windows, is waited for,
    // never taken for a window, and never asked again unless it changes; one that still shows
    // nothing read again has the person asked once whether to open here when it closes. An answer wins over a
    // run's note and a lock taken, so a window the person quit after it answered stays quit. An ordinary launch waits the same way, for a run known to hold
    // the folder or a window, and starts again beside such a run.
    else if (answerAsk) {
      watchRefusedLaunch({
        answerAsk,
        lockAsk,
        askedHolder,
        lockHolderNow,
        dataDir,
        hideWindow,
        privacy,
        onWindows,
        startsHere,
        sourceOnOwnData,
        relaunchWith,
      });
    } else {
      // One app writes a data folder: pnpm dev says in its terminal why it ended.
      if (sourceOnOwnData)
        console.warn(
          `[data folder] Infinitary is already open on ${dataDir}; quit it to run this copy on your saved data.`,
        );
      app.quit();
    }
  } else {
    // On a Windows PC, whose lock names no holder, a command holds a pipe of its own from once it
    // holds the lock until it ends, so a window launch refused the lock tells it from a window
    // (`commandPipe`); a command refused the lock holds none, so it is never taken for the holder.
    // Never during a folder move, nor on a folder it would refuse.
    if (windowless && !move && onWindows && !dataFolderRefusal(dataDir, privacy))
      holdCommandPipe(commandPipe(dataDir));
    // The launch that holds the folder clears what earlier ones left in its
    // own temporary folder; a window beside a run leaves it to the run, and
    // a run clears it once it noted that it holds the folder (below), in the
    // same step as it took the lock.
    if (privacy?.temp && !besideRun && !windowless) await clearPrivateTemp(privacy.temp);
    const resets = resetsFor({
      ...{ dataDir, choice: userDataChoice, starter, work, isolated: Boolean(isolatedUserDataDir) },
      countsStarts: !windowless && !move && !besideRun && app.getPath("userData") === dataDir,
      relaunch: (args) => relaunchWith(args, besideRun ? process.env.APPIMAGE : undefined),
      quit: () => app.quit(),
      ...(windowless ? { endRun: () => life.endForGood(RUN_WORDS.reset()) } : {}),
    });
    if (resets.couldNotStart(hideWindow, confirmationWindow)) return;
    // This computer's certificate list is read on a thread of its own from here, while the
    // window and saved data load, and the core awaits it (`computerTrustSettled`, below). Never
    // before this point: a launch that ends early, such as a second one handing over to the open
    // app, would exit while the thread is still starting, which crashes Electron on Linux. For
    // the same reason a quit from here on waits for the read to settle.
    void trustComputerRootsInBackground();
    deferCoreDisposal(app, () => computerTrustSettled().then(() => {}));
    // What a launch on an accepted folder recovers once it is known to open its own first mate there
    // (`recover`, below).
    const recoveries: (() => void)[] = [];
    // The stop and force stop a run reads once its folder and saved data are accepted, before its
    // first mate finishes starting (`read`, below).
    const readers: (() => void)[] = [];
    // Start it here over a run that did not answer ended that run alone and asked its service
    // manager nothing, so its job may start the run again (`stopRunAgent`'s force). Now that this
    // window holds the folder, whatever that job runs is a start the folder refuses, so the job is
    // let go and stops starting one; the agent stays in place for the next login.
    // Only after a force stop of the agent's own run, and only on the folder's own lock: never during
    // a folder move, whose lock is a throwaway profile's. A job that refuses to let go is reported;
    // the window goes on as this computer's first mate either way.
    // Only once the folder was accepted, saved data included, which a refused launch opens nothing
    // on (`recover`, below).
    if (
      startsHere &&
      process.argv.includes(LET_GO_JOB_ARG) &&
      !besideRun &&
      !move &&
      app.getPath("userData") === dataDir
    )
      recoveries.push(() =>
        commandStarter(starterOptions)
          ?.stop({ forget: false, run: null })
          .catch((error: unknown) => {
            console.warn(
              `[app] the background job did not stop starting its run: ${(error as Error).message}`,
            );
          }),
      );
    // A run notes that it holds the folder, for a window opened beside it,
    // and stops cleanly on a signal (./runLife.ts).
    const life = new RunLife(resets);
    if (
      windowless &&
      !(await life.hold({
        mainDir,
        run,
        options,
        isDev,
        ownDisplay,
        work,
        isolatedUserDataDir,
        userDataChoice,
        privacy,
        readers,
      }))
    )
      return;
    // A Start it here launch refused the lock asks whether a window holds it (`lockHolderKind`).
    const asked = new Set<string>();
    // The answers this window wrote, with the launch that asked: as it quits, it takes away those
    // whose launch is gone, as one that told this window from what it runs as before the answer
    // came, and leaves one whose launch is still there to read it (`clearWindowAnswers`).
    const answers = new Map<string, number | null>();
    if (!windowless) app.on("will-quit", () => clearWindowAnswers(answers));
    followSecondLaunches({
      windowless,
      isDev,
      hideWindow,
      asked,
      answers,
      keepsWorkingClosed,
      reopen: () => reopen(),
    });

    // No window may ever attach a <webview> or open a child window
    // (docs/architecture.md section 4).
    app.on("web-contents-created", (_event, contents) => {
      contents.on("will-attach-webview", (event) => event.preventDefault());
      contents.setWindowOpenHandler(() => ({ action: "deny" }));
    });

    const starting = app.whenReady().then(async () => {
      if (!windowless) launchMarks.mark("appReady");
      // The language this process speaks, from the computer's own languages,
      // before anything is worded or any window opens (docs/i18n.md).
      const preferred = app.getPreferredSystemLanguages();
      const override = languageOverride(process.env, app.isPackaged);
      systemLanguage = await startLanguage(preferred, override);
      computerLocale = readableLocale(preferred[0]);
      computerLanguages = preferred;
      setComputerLocale(computerLocale);
      // Electron's own menu names the app as macOS does in every start that
      // may show it: the window, and a run macOS brings forward (./runReopen.ts).
      if (hostPlatform() === "darwin")
        nameAppMenu({
          electron: app.name,
          app: APP_IDENTITIES[OWN_IDENTITY].app[isRelease ? "release" : "dev"],
        });
      // An installed Linux app with no git, or with its sandbox off (an
      // AppImage promises neither), asks before it opens (./linuxStartup.ts).
      // A run has nobody to ask: with no git it says so and exits, and with
      // its sandbox off it says so and runs, as its starter chose.
      const opens = await answerStartupAsks(
        startupAsks({
          platform: hostPlatform(),
          packaged: app.isPackaged,
          searchPath: hostPath(),
          sandboxOff: app.commandLine.hasSwitch("no-sandbox"),
          appImage: !!process.env.APPIMAGE,
        }),
        async (question) => {
          if (windowless) {
            process.stderr.write(`${question.message}\n${question.detail}\n`);
            if (question.id === "git")
              life.end = {
                reason: "start-failed",
                exitCode: 1,
                lines: [question.message, question.detail],
              };
            return question.id === "git" ? "quit" : "open";
          }
          const { response } = await dialog.showMessageBox({
            type: "warning",
            title: "Infinitary",
            message: question.message,
            detail: question.detail,
            buttons: [STARTUP_ASK_BUTTONS.quit, STARTUP_ASK_BUTTONS.open],
            defaultId: 0,
            cancelId: 0,
          });
          return response === 1 ? "open" : "quit";
        },
      );
      if (!opens) {
        if (windowless) life.exitCode = 1;
        resets.personQuit();
        return;
      }
      // A Windows PC needs Git for Windows: the app uses a suitable one it
      // finds, and an installed app with none offers to install it before
      // it opens (./windowsGitSetup.ts). A run has nobody to ask, and a run
      // from source keeps Pi's own lookup.
      if (hostPlatform() === "win32") {
        const setup = await ensureWindowsGit(
          windowsGitDeps(process.env, app.getPath("temp"), async (words) => {
            if (windowless || !app.isPackaged) {
              process.stderr.write(`${words.message}\n${words.detail}\n`);
              return words.buttons.length - 1;
            }
            const { response } = await dialog.showMessageBox({
              type: "question",
              title: "Infinitary",
              message: words.message,
              detail: words.detail,
              buttons: [...words.buttons],
              defaultId: 0,
              cancelId: words.buttons.length - 1,
              noLink: true,
              ...(words.signal ? { signal: words.signal } : {}),
            });
            return response;
          }),
        );
        if ("git" in setup) configureWindowsGit(setup.git);
        else if (app.isPackaged) {
          if (windowless) {
            life.exitCode = 1;
            life.end = {
              reason: "start-failed",
              exitCode: 1,
              lines: [GIT_SETUP_WORDS.ask.message],
            };
          }
          resets.personQuit();
          return;
        }
      }
      await computerTrustSettled();
      const policy = await createManagedPolicy({
        standIns: readStandIns(app.isPackaged, process.env),
        address: {
          folder: join(dataDir, POLICY_ADDRESS_FOLDER),
          userAgent: policyUserAgent(app.getVersion()),
          loadOnly: besideRun || move !== null,
        },
      });
      app.once("will-quit", () => policy.stop());
      // This app as a view of another first mate is a window on another computer.
      const remoteAccessDisabled = () =>
        !remoteAllowed(policy.current().effective, "computer-windows");
      if (move) {
        await runHandOver(move, {
          names: handOverNames(move),
          hidden: hideWindow,
          ...handOverReach(move, work),
          startAtLogin: () => carryStartAtLogin(move),
          relaunch: () => {
            app.relaunch();
            app.quit();
          },
          quit: () => app.quit(),
        });
        return;
      }
      // A hand-over that finished left its throwaway profile behind.
      if (userDataChoice.kind === "flavor")
        void rm(handOverProfileDir(userDataChoice.dir), {
          recursive: true,
          force: true,
        });
      // A desktop with no menu bar has no app menu either: the window takes
      // the menu's keys itself (./keyboard.ts) and Settings is the top bar's
      // gear, so no window carries Electron's default menu or its keys.
      if (desktop.windowControls === "app") Menu.setApplicationMenu(null);
      installCsp(session.defaultSession, rendererSource);
      // The frame realm's lib this build made (out/frame-lib, beside
      // out/main), which the shell serves its own frames and the first mate
      // answers a phone (docs/view.md, "Panels on the phone").
      const frameLib = { dir: join(mainDir, "../frame-lib"), pins: frameLibPins };
      const ownSecrets = nativeSecrets({
        platform: hostPlatform(),
        choice: userDataChoice,
        // Unlock's own child processes: only a fresh one may still show
        // macOS's unlock dialog (./host/nativeSecrets.ts).
        keychainFile: createElectronKeychainFile(join(mainDir, "keychainProcessMain.js")),
        window: confirmationWindow,
        screen: desktopScreen,
      });
      // This computer's own lock, should the first mate start here from a
      // copy it kept (docs/devices.md, "Secrets on a computer that keeps a copy").
      const standbyLock =
        ownSecrets &&
        nativeStandbyLock({
          platform: hostPlatform(),
          flavor: userDataChoice.kind === "flavor" ? userDataChoice.flavor : undefined,
          window: confirmationWindow,
        });
      // This Mac's own approval key, which a move carries to the new home
      // so this computer approves there once it is its window
      // (docs/devices.md, "Approving devices in a move").
      const approver = ownSecrets
        ? approverCustodyForMoves({ platform: hostPlatform(), choice: userDataChoice })
        : undefined;
      const secrets =
        capabilities.secrets ??
        (ownSecrets && {
          ...ownSecrets,
          ...(standbyLock ? { standbyLock: standbyLock.custody } : {}),
          ...(approver ? { approver } : {}),
        });
      const host = createElectronHost({
        resetForController: resets.forController,
        // Beside a command's first mate, that first mate ends first, with its
        // crew's work saved, before this window's update replaces the copy.
        prepareUpdateRestart: async () => {
          await shell.updateReplacing();
          await shell.dispose();
        },
        // A run has no window to reopen: it ends for its starter to start the new copy.
        ...(windowless ? { relaunch: life.endUpdated } : {}),
        // The keys the window installed, which the first mate reads as Keyboard
        // settings shows them, asked at each read: with no main window open now,
        // as in a run or after the last one closed, it reads the saved keys; a
        // hidden helper window, such as a panel's capture, installs no keys.
        installedKeys: () => (mainWindowOpen() ? shell.keymap.current() : null),
        // A paired view's update needs the window on a Mac: the run opens it
        // beside itself, as a click on the app does (docs/view.md, "Updating
        // the first mate's computer").
        // A development or test run may stand in that opening (./host/openWindowStandIn.ts).
        ...(() => {
          if (!windowless) return {};
          const standIn = openWindowStandIn(process.env, app.isPackaged);
          if (standIn) return { openOwnWindow: standIn };
          if (hostPlatform() !== "darwin" || !bundleOf(process.execPath)) return {};
          return {
            openOwnWindow: () => {
              const bundle = bundleOf(process.execPath);
              if (bundle) openNewCopy(bundle, app.isPackaged ? [] : [app.getAppPath()]);
            },
          };
        })(),
        // Protected Secrets: the caller's own capability (a check's disposable
        // one), else this platform's native custody on the person's own data
        // folder only (./host/nativeSecrets.ts, docs/secrets.md).
        ...(secrets ? { secrets } : {}),
        isolatedUserDataDir,
        ...(userDataChoice.kind === "flavor"
          ? { autostartName: basename(userDataChoice.dir) }
          : {}),
        sourceOnOwnData,
        flavor: work.place.flavor,
        frameLib,
        keychainProcessPath: join(mainDir, "keychainProcessMain.js"),
        sqlProcessPath: join(mainDir, "sqlProcess.js"),
        diskVolumeProcessPath: join(mainDir, "diskVolumeProcess.js"),
        recordProcessPath: join(mainDir, "recordProcess.js"),
        axiProcessPath: join(mainDir, "axiProcess.js"),
        programProcessPath: join(mainDir, "programProcess.js"),
        panelProcessPath: join(mainDir, "panelProcess.js"),
        setAsideProcessPath: join(mainDir, "setAsideProcess.js"),
        ...(desktop.closeToIcon ? { openWindow: () => reopen() } : {}),
      });
      // Voice models live in the data folder, which the window beside a run reads too.
      const voiceModel = new VoiceModelService(join(dataDir, "models"));
      // The voice helper (docs/architecture.md section 8): Whisper in a
      // process of its own, started on the first recording. A development
      // run may name another entry that speaks its messages, as the
      // end-to-end suite does in place of the 1.6 GB model.
      const voiceHelperOptions = {
        entryPath:
          (isDev && settingFrom(process.env, "VOICE_HELPER_ENTRY")) ||
          join(mainDir, "voiceHelper.js"),
        modelsDir: join(dataDir, "models"),
      };
      const voiceHelper = createVoiceHelper(voiceHelperOptions);
      app.once("will-quit", () => voiceHelper.release());
      // Where this computer transcribes, asked now so the answer is ready
      // when the window first asks (docs/architecture.md section 8, "Where
      // speech runs").
      const voicePlace = speechPlace(voiceHelperOptions);
      // A run has nobody to speak to it.
      if (!windowless) void voicePlace();
      const voiceHost = {
        ...host,
        // The shell is made below, before any core starts.
        get notifications() {
          return shell.ownNotifications;
        },
        voice: {
          modelReady: () => voiceModel.modelReady(),
          ensureModel: (progress: Parameters<VoiceModelService["ensureModel"]>[0]) =>
            voiceModel.ensureModel(progress),
        },
      };
      // This Mac's own name, which a device says it joined from and a paired
      // view says it controls (docs/devices.md). A development run may stand
      // in another, so two apps on one Mac read as two Macs.
      const ownName = ownComputerName({ packaged: !isDev, env: process.env });
      let nameNow: string | undefined;
      void ownName.then((name) => {
        nameNow = name;
      });
      // Follows each release note shown once the window's menu is there (./mainWindow.ts).
      let followReleaseNotes: (view: ReleaseNotesView) => void = () => {};
      // A development run may stand in another contract version for the Mac
      // where Firstmate lives, so a view on this build reads the two as too
      // far apart (docs/view.md); a packaged app ignores it.
      const standInContract = isDev
        ? settingFrom(process.env, "CONTRACT_VERSION")?.trim() || undefined
        : undefined;
      // ...and its view floor, so a stand-in newer contract can be one whose
      // major broke views (docs/contract.md, "The version rule").
      const standInViewFloor = isDev
        ? Number.parseInt(settingFrom(process.env, "VIEW_FLOOR")?.trim() ?? "", 10)
        : Number.NaN;
      // ...and contract changes its welcome leaves out (docs/view.md); a packaged app ignores it.
      const changes = changesWithout(isDev && settingFrom(process.env, "CONTRACT_CHANGES_WITHOUT"));
      // ...and Infinitary's spelling of channel names, so two development
      // runs rehearse a home and a device on two sides of the rename
      // (docs/connection.md, "Two spellings"); a packaged app ignores it.
      const standInSpelling = isDev
        ? readSpellings([settingFrom(process.env, "WIRE_SPELLING")?.trim() ?? ""])?.[0]
        : undefined;
      // ...and the loopback address a view catches a sign-in's return on, so
      // two development runs on one Linux PC each play a computer of their
      // own (docs/view.md, "A sign-in that returns to the first mate's
      // computer"); a packaged app ignores it.
      const standInReturnHost = isDev
        ? settingFrom(process.env, "SIGN_IN_RETURN_HOST")?.trim() || undefined
        : undefined;
      // A view that cannot reach its home at any address it keeps listens
      // for the home's announcement (docs/devices.md, "Finding the home
      // again"): through a development run's dns-sd stand-in, so a test never
      // listens on this computer's own network; a packaged app ignores it.
      const findHome = homeFinder(
        isDev ? settingFrom(process.env, "DNS_SD")?.trim() || undefined : undefined,
      );
      const { serviceManager } = work;
      // Whether the program this window runs was replaced since it started,
      // read where a run follows it (`followInstalledProgram`).
      const programPath =
        (isDev && settingFrom(process.env, "RUN_PROGRAM")) ||
        process.env.APPIMAGE ||
        process.execPath;
      const programAtStart = programIdentity(programPath);
      const programReplaced = () => {
        const now = programIdentity(programPath);
        return programAtStart !== null && now !== null && now !== programAtStart;
      };
      const shell: Shell = new Shell({
        keyReminders: () => keyReminders,
        keySystem: desktop.keys,
        policy,
        ...viewTailscale(dataDir, app.isPackaged, process.resourcesPath, remoteAccessDisabled),
        joined: new JoinedHome(join(dataDir, "joined")),
        signIn: shellSignIn(dataDir, app.isPackaged, () =>
          policy.remoteAccessSignal(["computer-windows"]),
        ),
        // Beside a run: its local door, its pictures, and this window's own look.
        ...(besideRun
          ? {
              beside: {
                door: appPathsFor(dataDir).localDoorDir,
                crewmatesDir: appPathsFor(dataDir).crewmatesDir,
                look: new JoinedHome(join(app.getPath("userData"), "look")),
                status: () => readRunStatus(dataDir),
                resetAsked: resets.resetWaiting,
                // The agent this window set up starts the command again too.
                startEntry: () =>
                  ownStartEntry(dataDir) ??
                  (starter?.inPlace()
                    ? hostPlatform() === "linux"
                      ? "linux-unit"
                      : hostPlatform() === "win32"
                        ? "windows-task"
                        : "mac-agent"
                    : null),
                ...(restartWaitMs === undefined ? {} : { restartWaitMs }),
                ...(answerWaitMs === undefined ? {} : { answerWaitMs }),
                presence: host.presence,
                chooseFiles: async (choice) => (await host.browser?.chooseFiles?.(choice)) ?? [],
                ...(host.capture ? { capturePanel: host.capture.capturePanel } : {}),
                // Only a window installs an update on a Mac that updates itself.
                installsUpdates: Boolean(host.macUpdates),
                programReplaced,
                ...(starter ? { starter } : {}),
                ...(startedAt === undefined ? {} : { startedAt }),
                ...(commandStart ? { starting: commandStart } : {}),
                ownedRun: ownedRunOf,
                stopCommand: (only) => stopRunningCommand(dataDir, undefined, undefined, only),
              },
            }
          : {}),
        work: {
          dataDir: work.place.dataDir,
          // A disk image or a copy macOS moved aside cannot be started later (`placeDoesNotLast`).
          appPath: process.execPath,
          ...(serviceManager
            ? {
                background: ({ launcher, app: kept }) =>
                  startInBackground(
                    {
                      flavor: work.place.flavor,
                      dataDir: work.place.dataDir,
                      spelling: work.place.folderSpelling,
                      homeDir: homedir(),
                      uid: process.getuid?.() ?? userInfo().uid,
                      ...serviceManager,
                    },
                    { launcher: launcher ?? work.launcher, env: work.backgroundEnv, app: kept },
                  ),
              }
            : {}),
        },
        // A run whose first mate moved to another computer ends for good:
        // nothing here starts it again, at login or after (docs/devices.md,
        // "Moving the first mate"). One whose move failed, or that the
        // captain started here again, ends for its starter to start again.
        // A run never opens a grant waiting in the work folder; the window beside it does.
        ...(windowless ? { headless: true } : {}),
        ...(windowless
          ? {
              endRun: (how: "moved" | "restart") => {
                if (how === "restart") {
                  life.endToStartAgain("restart");
                  return;
                }
                life.endForGood(RUN_WORDS.movedAway);
              },
            }
          : {}),
        // Started by a command, a page the core would open goes to each
        // computer that controls it (docs/run.md, "Control from another computer").
        startCore: async (hooks) => {
          // A development run's hold: while the file a setting names is there, marked reached beside
          // it once held, and marked stopping once a stop was taken while it holds.
          const devHold = async (setting: string) => {
            const hold = windowless && isDev ? settingFrom(process.env, setting) : undefined;
            if (!hold || !existsSync(hold)) return;
            writeFileSync(`${hold}.reached`, "");
            let toldStopping = false;
            while (existsSync(hold)) {
              if (life.stopping && !toldStopping) {
                toldStopping = true;
                writeFileSync(`${hold}.stopping`, "");
              }
              await new Promise((resolve) => setTimeout(resolve, 100));
            }
          };
          // A development run may hold its core's start back while a file it names is there, so a
          // journey stops it while its first mate starts (tests/e2e/run-command.spec.ts); it marks
          // the hold reached beside that file, its stops already listened for.
          await devHold("RUN_START_HOLD");
          // The core's first request trusts this computer's certificates (above).
          await computerTrustSettled();
          const core = await startCore(voiceHost, {
            policy,
            startedByCommand: windowless,
            // A run reads the stops asked of it once its saved data is accepted, before its first
            // mate starts; one a stop already reached starts nothing.
            ...(windowless
              ? {
                  accepted: () => {
                    // A stop the first reader found sets nothing more up, a force watch included.
                    for (const read of readers.splice(0)) {
                      if (life.stopping) break;
                      read();
                    }
                    if (life.stopping) throw new Error(RUN_START_STOPPED);
                  },
                }
              : {}),
            computerLanguage: systemLanguage,
            ...(hooks?.onHomeMoved ? { onHomeMoved: hooks.onHomeMoved } : {}),
          });
          // A development run may hold its started core back from the startup that disposes it
          // while a file it names is there, so a journey stops it after its saved data was
          // accepted (tests/e2e/run-command.spec.ts), marked reached as the start's hold is.
          await devHold("RUN_STARTED_HOLD");
          capabilities.started?.(core);
          // A window that runs its own first mate is connected to it once its core started.
          if (!windowless) launchMarks.mark("firstMateConnected");
          return core;
        },
        // The same core for paired devices (docs/connection.md). It listens
        // for them only while a device is paired or a link to pair one is
        // open (docs/devices.md), and on its local door for as long as it
        // runs, windowed or started by a command.
        startConnection: (core) =>
          openHomeConnection(core, () => nameNow, {
            ...(life.ownRun ? { localDoorRun: life.ownRun } : {}),
            ...(standInContract ? { protocolVersion: standInContract } : {}),
            ...(Number.isInteger(standInViewFloor) ? { viewFloor: standInViewFloor } : {}),
            ...(changes ? { changes } : {}),
            ...(standInSpelling ? { speaks: standInSpelling } : {}),
            appVersion: app.getVersion(),
          }),
        // The window here reaches its first mate through that door, as a
        // view of it (docs/view.md); a command's run has no window to.
        ...(windowless ? {} : { localDoor: (core: Core) => core.paths.localDoorDir }),
        broadcast: (channel, payload) => {
          broadcast(channel, payload as never);
          if (channel === "inf:release-notes") followReleaseNotes(payload as ReleaseNotesView);
        },
        notifications: host.notifications,
        // Whether someone is at this computer, which the phone sender follows.
        presence: presenceWatch,
        deviceName: () => ownName,
        // A run that is not the packaged app may stand in its installed
        // version, as its own updater does (`createInstalledUpdateChecker`), so
        // its connection says the version it follows its home from.
        appVersion:
          (!app.isPackaged && settingFrom(process.env, "UPDATE_CURRENT_VERSION")?.trim()) ||
          app.getVersion(),
        restartWindows: startWindowsOver,
        relaunch: (how) => {
          // Start it here is asked for one start: no later one carries it on.
          const args = process.argv
            .slice(1)
            .filter((arg) => arg !== START_HERE_ARG && arg !== LET_GO_JOB_ARG);
          if (how?.startHere) args.push(START_HERE_ARG);
          if (how?.startHere && how.letGoJob) args.push(LET_GO_JOB_ARG);
          // A window following a replaced AppImage starts from the new file.
          relaunchWith(args, besideRun ? process.env.APPIMAGE : undefined);
          app.quit();
        },
        // A page the first mate would open for this view opens here, where
        // the person is (docs/view.md, "Pages it would open").
        openPage: async (url) => {
          if (isAllowedOpenExternalUrl(url)) await host.openExternal(url);
        },
        ...(standInReturnHost ? { returnHost: standInReturnHost } : {}),
        approver: () => nativeApproverForView(capabilities.secrets, userDataChoice),
        ...(host.secrets?.clipboard ? { secretClipboard: host.secrets.clipboard } : {}),
        // This computer's own system confirmation, as its Secrets confirm a use:
        // it confirms setting up an approver on a home that cannot confirm the
        // person, and on a Windows PC also Take over (docs/devices.md, "Taking over").
        ownAuthentication: () => secrets?.authentication,
        ...(findHome
          ? { findHome: () => findHome(policy.remoteAccessSignal(["computer-windows"])) }
          : {}),
        // A view runs no core, and still tells this Mac when its own app has an update.
        // Its update channel is kept in the data folder, beside a run too.
        updates: createInstalledUpdateChecker({
          app: { ...host.app, userDataDir: dataDir },
          ...(host.macUpdates ? { macDriver: host.macUpdates } : {}),
          openExternal: (url) => host.openExternal(url),
          ...(host.relaunch ? { relaunch: host.relaunch } : {}),
          // Beside a command's first mate, an update this window installs waits for
          // that first mate to save its crew's work, and holds it saved meanwhile.
          ...(besideRun && host.macUpdates
            ? {
                work: crewWorkHeldThere((step) => shell.dispatch("inf:update:hold", [step])),
              }
            : {}),
          // This computer's own policy locks the channel this copy reads
          // (docs/managed-policy.md, "The update channel").
          policy: channelPolicyOf(policy),
        }),
      });
      if (besideRun && starter)
        void moveLoginToCommand(starter, host.presence, commandStart ?? Promise.resolve(true));
      configurePermissions(session.defaultSession, rendererSource, () => shell.dictationEnabled());
      // A folder that moved to Infinitary, or one a move holds, is never opened
      // here: nothing is started on it (./savedDataRefusal.ts).
      const startOver = resets.withoutFirstMate(secrets?.authentication);
      const refusal = dataFolderRefusal(dataDir, privacy);
      if (refusal) {
        if (windowless) endRun(refusal.forGood ? RUN_REFUSED_EXIT : 1, RUN_WORDS.refusal(refusal));
        else await showDataRefusal(hideWindow, refusal, startOver);
        return;
      }
      // A run quits cleanly from here on: its core's disposal waits for a start still going on
      // (`Shell.dispose`), so a stop asked while it starts ends it once its first mate stops as a
      // quit stops it. It reads a stop or force stop asked of it as soon as its core accepted its
      // saved data (`accepted`, above), not only once its first mate started; one that controls
      // another computer reads none, and ends below. Once a stop was asked, the stop alone ends
      // the run, with its own reason, after that disposal.
      if (windowless) deferCoreDisposal(app, () => shell.dispose());
      // Before a run from source first opens the person's own record, and
      // before any run whose build would migrate it past what the installed
      // app opens, it keeps a copy to go back to
      // (src/core/storage/sourceRunCopy.ts); beside a command,
      // the command's first mate holds the record and this window opens none.
      if (sourceOnOwnData && !besideRun) {
        try {
          const kept = keepRecordBeforeSourceRun(dataDir);
          if (kept)
            console.warn(
              `[data folder] Kept a copy of your saved record from before this source run in ${kept}. To go back, quit Infinitary and copy its files back into ${dataDir}.`,
            );
        } catch (error) {
          console.warn(
            `[data folder] Could not keep a copy of your saved record: ${(error as Error).message}`,
          );
          app.quit();
          return;
        }
      }
      try {
        await shell.start();
        resets.started();
      } catch (error) {
        if (windowless && life.stopping) return;
        if (!(error instanceof UnsupportedSavedDataError)) throw error;
        if (windowless) {
          endRun(
            RUN_REFUSED_EXIT,
            RUN_WORDS.refusal({ title: SAVED_DATA_REFUSAL_TITLE, message: error.message }),
          );
          return;
        }
        await showSavedDataRefusal(hideWindow, startOver);
        return;
      }
      if (windowless && life.stopping) return;
      // A run is this computer's own first mate: an app that controls one
      // elsewhere has nothing to run with no window.
      if (windowless && !shell.core()) {
        endRun(1, RUN_WORDS.controls);
        return;
      }
      // Only now, this computer's own first mate started on the accepted folder, does Start it here
      // let the job go: a refused launch ends above, and a window that opened as a view of another
      // computer started nothing here, with the folder's job as it was.
      if (shell.core()) for (const recover of recoveries.splice(0)) recover();
      // The language the captain chose in Settings → Appearance, or the
      // computer's own: the menus, the tray, the dialogs and the crew follow
      // each change (docs/i18n.md, "The language choice"), and a window
      // follows it from the same saved look.
      await speakLanguage(
        chosenLanguage(shell.preferences.get().appearance.language, systemLanguage),
      );
      shell.preferences.subscribe((value) => {
        void speakLanguage(chosenLanguage(value.appearance.language, systemLanguage));
      });
      // The host serves model files; download policy and the trail run through core dispatch.
      // A panel drawn in the frame realm reads the lib this build made
      // (out/frame-lib, beside out/main) and, for one of the captain's own or
      // one he added, the built files the first mate answers at exactly the
      // version asked for, whichever computer it is on - with the first mate's
      // panel library when those files were built for another version.
      const frameMounts = new FrameMountRegistry({
        panels: {
          libPins: frameLibPins,
          version: app.getVersion(),
          panelFiles: (request) => shell.panelFiles(request),
          panelLibrary: (version) => shell.panelLibrary(version),
        },
      });
      const fileViews = windowFileViews(shell, frameLib.pins);
      const reminders = new KeyReminderStore(join(app.getPath("userData"), "key-reminders.json"));
      keyReminders = reminders;
      reminders.subscribe((value) => broadcast("inf:keyboard:reminders", value));
      // The card overlay (docs/card-overlay.md): a Mac's and a Windows PC's, and never a run's, which has no window.
      const overlayMarks = settingFrom(process.env, "OVERLAY_MARKS");
      const cardOverlay: CardOverlayHost = startCardOverlay({
        mainDir,
        rendererSource,
        keymap: shell.keymap,
        pageArguments,
        preferences: shell.preferences,
        rightToLeft: () =>
          textDirection(
            chosenLanguage(shell.preferences.get().appearance.language, systemLanguage),
          ) === "rtl",
        file: join(app.getPath("userData"), "card-overlay.json"),
        absent: cardOverlayAbsence(windowless),
        isDev,
        devTools: !isRelease,
        ...(overlayMarks ? { mark: (line: string) => console.info(`[card overlay] ${line}`) } : {}),
      });
      cardOverlay.controller.subscribe((value) => broadcast("inf:overlay:settings", value));
      // The yes of the work this computer runs for another first mate, read and answered here.
      const workLocalYes = new WorkLocalYes({
        workDir: work.place.dataDir,
        broadcast: (state) => broadcast("inf:local-yes:work", state),
      });
      workLocalYes.start();
      registerIpc({
        workLocalYes,
        rendererSource,
        dataDir,
        shell,
        keyReminders: reminders,
        cardOverlay,
        host,
        frameMounts,
        fileViews,
        voice: { place: voicePlace, helper: voiceHelper },
        reset: resets.inApp(shell, secrets?.authentication),
      });
      handleVoiceModelProtocol(voiceModel);
      handleFrameProtocol({
        mounts: frameMounts,
        fonts: frameFontFiles,
        pictures: () => shell.pictures(),
        lib: frameLib,
        views: fileViews,
      });
      // A 5-minute setInterval fires once late after a sleep and then drifts,
      // which is exactly when a reading is most likely to be both wrong and
      // fixable. The shell owns this trigger because only the shell can see the
      // machine wake; the core just gets told. (Coming back online is the
      // renderer's own `online` event, which already has a refresh channel.)
      powerMonitor.on("resume", () => shell.resumed());
      powerMonitor.on("suspend", () => shell.suspended());
      if (windowless) {
        life.started(isDev);
        return;
      }
      const ownCore = shell.core();
      if (ownCore) host.presence.setShowInDock(ownCore.services.settings.getShowInDock());
      // The window material follows the window's appearance, so the captain's
      // theme is also the window's: a dark material under dark tokens, light
      // under light. Seeded before the window exists, then kept in step.
      nativeTheme.themeSource = shell.preferences.get().appearance.theme;
      shell.preferences.subscribe((value) => {
        nativeTheme.themeSource = value.appearance.theme;
      });
      // The core's start and the window's creation, most of it Electron's
      // own native work, are each a long stretch of the main thread on a
      // slow processor. Waiting for a timer turn between them runs every
      // timer that came due during the core's start before the window is
      // made, not after it; an immediate would run in the same turn as the
      // input that finished the start, with no timer between (INF-2338).
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const opened = openMainWindow({
        mainDir,
        rendererSource,
        frameMounts,
        shell,
        hideWindow,
        isDev,
        isRelease,
        pageArguments,
        keyReminders: reminders,
      });
      followReleaseNotes = opened.followReleaseNotes;
      reopen = opened.reopen;
      if (desktop.closeToIcon && !quitsWithWindow) showTrayIcon(reopen);

      deferCoreDisposal(app, () => shell.dispose());
    });
    // The window's start leaves a failure to the process's own handlers
    // (./processErrors.ts); a run that could not start ends with its reason,
    // never as a process with no core.
    if (windowless)
      starting.catch((error: unknown) => {
        endRun(1, RUN_WORDS.couldNotStart(error instanceof Error ? error.message : String(error)));
      });
    else void starting;

    app.on("window-all-closed", () => {
      // A run's only windows are hidden pages: the last of them closing is no reason to quit.
      if (windowless) return;
      if (quitsWithWindow || !keepsWorkingClosed) {
        app.quit();
      }
    });
    // A task browser's hidden page is a window too, so the last of the
    // app's own closing is told apart from "all closed" (./windows.ts).
    app.on("browser-window-created", (_event, created) => {
      created.once("closed", () => {
        if (windowless) return;
        if (appWindows().length > 0 || BrowserWindow.getAllWindows().length === 0) return;
        if (quitsWithWindow || !keepsWorkingClosed) app.quit();
      });
    });
  }
}

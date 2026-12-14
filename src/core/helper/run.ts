import { appendFileSync, existsSync } from "node:fs";
import type { Socket } from "node:net";
import { homedir, type NetworkInterfaceInfo } from "node:os";
import { dirname, join } from "node:path";
import type { MachineLoginOutcome } from "@shared/accounts";
import type { BuildIdentity } from "@shared/buildIdentity";
import { CONNECTION_PORT } from "@shared/connection";
import { type DeviceGrant, type HomeFirewall, PAIRING_LINK_ALSO_MAX } from "@shared/devices";
import { isFileOrderChannel } from "@shared/files";
import { isHomeMoveOrderChannel } from "@shared/homeMove";
import { formatDateTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { WorkInvokeChannel } from "@shared/ipc";
import { KEPT_FILES_ORDER } from "@shared/keptFiles";
import { KEPT_JOB_ORDER } from "@shared/keptJobs";
import { LEFT_BEHIND_ORDER, leftBehindOrders } from "@shared/leftoverPrograms";
import { LOAD_ORDER } from "@shared/load";
import { PLACEMENT_FACTS_ORDER } from "@shared/placement";
import {
  DISK_ORDER,
  FSEVENTSD_AUTO_OFF_ORDER,
  FSEVENTSD_RESTART_ORDER,
  RESOURCE_ORDER,
  type ResourceMemory,
  resourceOrders,
} from "@shared/resources";
import { isSignInOrderChannel } from "@shared/signIns";
import {
  HOME_GOODBYE_LIVE,
  isStandbyOrderChannel,
  STANDBY_DROP_ORDER,
  STANDBY_LOCK_ORDER,
} from "@shared/standby";
import {
  COPY_LINK_PORT,
  type CopyOrderChannel,
  isStandbyPeersOrderChannel,
} from "@shared/standbyPeers";
import {
  STANDBY_PHONE_OFFER,
  STANDBY_PHONE_TAKE_OVER,
  standbyPhoneOrders,
} from "@shared/standbyPhone";
import { isTailscaleOrderChannel, type TailscaleStatus, tailscaleOrders } from "@shared/tailscale";
import { placedTaskFolders, worktreesDirOf } from "@shared/work";
import { isBrowserOrderChannel } from "@shared/workBrowsers";
import {
  downloadOrders,
  packageCopyCheck,
  packageOrders,
  restartOrders,
  type SystemPackageKind,
  sourceOrders,
  type UpdateProgress,
  updateOrders,
  WORK_DOWNLOAD_ORDER,
  WORK_PACKAGE_COPY_CHECK,
  WORK_PACKAGE_ORDER,
  WORK_PROGRESS_ORDER,
  WORK_RESTART_ORDER,
  WORK_SOURCE_ORDER,
  WORK_UPDATE_ORDER,
  type WorkDownloadAnswer,
  type WorkPackageAnswer,
  type WorkRestartAnswer,
  type WorkSourceAnswer,
  type WorkUpdateAnswer,
} from "@shared/workUpdate";
import type { WebSocket } from "ws";
import { defaultClaudeConfigDir } from "../claude/claudeQuota";
import { offeredAddresses } from "../connection/addresses";
import { contractChange, listsChange } from "../connection/contractChanges";
import { computerName } from "../devices/computerName";
import { dialHome } from "../devices/dial";
import { ownFirewallLook } from "../devices/firewall";
import { HomeLink, type HomeLinkOptions, type HomeLinkState } from "../devices/homeLink";
import { JoinedHome } from "../devices/joinedHome";
import { FileReach, protectedPlaces } from "../files/fileReach";
import type { MoveDeps } from "../folderMove/move";
import { HOME_ARRIVING_DIR, IncomingHomeMove } from "../homeMove/arriving";
import { ReachListener } from "../homeMove/reach";
import type { FreeBytes } from "../homeMove/space";
import type { HostChildSpawner, HostKeychain } from "../host";
import { hostEnv } from "../hostEnv";
import type { MediaProbe, TypefaceProbe } from "../pi/cardImages";
import { diskPausesAt } from "../placed/diskPauses";
import type { DiskDiscovery } from "../placed/diskVolumes";
import { readAutoRestart, withAutomatic } from "../placed/fseventsdAutoRestart";
import { fseventsdFixture, fseventsdSampler, readFseventsd } from "../placed/fseventsdReading";
import {
  type FseventsdRun,
  requestAutoRestartOff,
  requestFseventsdRestart,
} from "../placed/fseventsdRestart";
import { type LoadLine, workLoadLine } from "../placed/loadLine";
import { answerPlacementFacts } from "../placed/placementFacts";
import { readProcessPass } from "../placed/processResources";
import { ResourceSampler } from "../placed/resourceSampler";
import { createManagedPolicy } from "../policy/managedPolicy";
import { reportPolicy } from "../policy/reportPolicy";
import { restClock } from "../restClock";
import { beginRunNote } from "../runNote";
import { CopyAccess } from "../standby/copyAccess";
import { readStandbyState, StandbyKeeper } from "../standby/keeper";
import { type StandbyLockHost, StandbyLockKeeper } from "../standby/lock";
import { readCopyPeers, StandbyPeers } from "../standby/peers";
import { askTakeOver, phoneOffer, TakeOverHere } from "../standby/takeOver";
import { readStandIns } from "../standIns";
import type { ClientTailscaleDialer } from "../tailscale/clientDialer";
import {
  followPrivateNetwork,
  holdsPrivateNetwork,
  standInPrivateNetwork,
  tailscaleReport,
} from "../tailscale/privateNetwork";
import { runKeptJobHere } from "../tasks/keptRunning";
import type { LeftBehindHere } from "../tasks/leftBehind";
import { leftBehindHere } from "../tasks/leftoverPrograms";
import { keptRoot } from "../tasks/taskStops";
import type { ComputerAccounts } from "./accounts";
import {
  type BackgroundContext,
  readAutomaticStartup,
  readInstalled,
  retireStrays,
  separateMac,
} from "./background";
import { type CleanUpResult, LEFT_CLAUDE_ACCOUNTS, signOutLeftClaude } from "./cleanUp";
import type { ComputerBrowserParts, Conversations } from "./conversations";
import { configureComputerGit, holdsForgeSignIn } from "./forges";
import { homePlace } from "./homePlace";
import { homeDialAddress } from "./join";
import { FolderBusyError, folderHolder, lockFolder } from "./lock";
import { canKeepPackageCopy } from "./packageCopy";
import { installPackageHere, packageKindHere } from "./packageInstall";
import { PlacedTasks } from "./placedTasks";
import { homeDialOptions } from "./route";
import type { HeldSignIns } from "./signIns";
import { buildSourceHere, type SourceBuilt } from "./sourceBuild";
import {
  canRestart,
  type DownloadedHere,
  downloadHere,
  runsSystemPackage,
  type UpdatedHere,
  updateHere,
} from "./update";
import {
  endTrial,
  forgetWentBack,
  packageRollbackWatcher,
  readWentBack,
  recoverPackageTrial,
} from "./updateTrial";
import { helperWords, homeLabel } from "./words";

/** A home that reads a computer's administrator policy (`managed-policy.md`). */
const MANAGED_POLICY = contractChange("managed-policy");
/**
 * What runs work for a home on another Mac, or as another user on the home's
 * own Mac, entire (docs/helper.md): the composition the app's work mode
 * starts. It holds the data folder, dials the home with the grant it joined
 * with, keeps dialing while the home is out of reach, and says each change
 * in plain words. Unlike `createServices` it has no Firstmate, task record,
 * scheduler or sharing: the home keeps all of those. Beside the link it
 * holds the crewmate conversations its home opens here (`SessionHost`,
 * docs/helper.md "Holding a conversation"), loaded once there is one, and
 * this computer's own sign-ins (`SignInHost`, docs/helper.md "Its own
 * sign-ins"), loaded once the home asks about them or there is one. Every
 * git it starts answers a host the app signs in to with this computer's own
 * sign-in there, and never prompts (`configureComputerGit`).
 */

/**
 * How a run ended: `removed` when the home took it off its list, `updated`
 * when the home updated Firstmate here and the background starts it again,
 * `restarted` when the home asked it to restart and the background starts it
 * again unchanged, `stopped` otherwise.
 */
export type HelperEnded = "removed" | "updated" | "restarted" | "stopped";

export type HelperRun = {
  state: () => HomeLinkState;
  readonly ended: Promise<HelperEnded>;
  /**
   * Lets every conversation it holds go, stops dialing, lets the folder go,
   * and resolves `ended`; resolves once all of that is done.
   */
  stop: () => Promise<void>;
  /**
   * Asks another computer that keeps a copy an order over the link between
   * the copies (docs/devices.md, "Copies that reach each other"), home or no
   * home; rejects while that copy is out of reach.
   */
  askCopy: (deviceId: string, channel: CopyOrderChannel, args: unknown[]) => Promise<unknown>;
};

export type StartHelperOptions = {
  source?: import("../selfSource/resolve").SelfSourceReader;
  dataDir: string;
  say: (lines: readonly string[]) => void;
  /** Whether it runs from a packaged app; the dev and test endpoint overrides are read only off one. */
  packaged?: boolean;
  /**
   * The app's own git helper (`resources/git-askpass`), which every child
   * it starts is given to answer a host with this computer's own sign-in.
   * A test that starts no git leaves it out, and the process's git is left
   * as it is.
   */
  gitAskpass?: string;
  /**
   * The app's own automatic fseventsd restart program on a Mac, which turning
   * the job on copies for root and every reading compares root's copy with.
   * Without it the reading carries no automatic state, so the card treats the
   * Mac as one built before the feature and offers no opt-in.
   */
  fseventsdHelper?: string;
  /**
   * This Mac's saved passwords, where Claude Code keeps its login: a Claude
   * sign-in looks there for the login already here, and its allowance is
   * read with it, only ever without asking (docs/helper.md, "Its own
   * sign-ins"). Without one, only the login's file is read.
   */
  keychain?: HostKeychain;
  /** This computer's decoder for a card's demo recording; absent, a card naming one is refused here. */
  mediaProbe?: MediaProbe;
  /** This computer's loader for a preview's project font; absent, a card naming one is refused here. */
  typefaceProbe?: TypefaceProbe;
  /** Host memory observations, independent of accounts and conversations. */
  resourceMemory?: () => Promise<ResourceMemory | null>;
  /**
   * This computer's browser engine and command process, which its tasks'
   * own browsers run on (docs/task-browser.md, "On another computer");
   * absent, it keeps none and its tasks have no browser.
   */
  browser?: Omit<ComputerBrowserParts, "version">;
  /**
   * Starts the process each file the home copies from here is set aside in,
   * so a copy never drops this process's own locks
   * (`FileReachOptions.setAsideProcess`).
   */
  setAsideProcess?: HostChildSpawner;
  diskDiscovery?: DiskDiscovery | undefined;
  interfaces?: () => NodeJS.Dict<NetworkInterfaceInfo[]>;
  /**
   * Where it listens for the other copies while it keeps one (docs/devices.md,
   * "Copies that reach each other"): by default this computer's own
   * addresses on the network, at `COPY_LINK_PORT` when it is free. A test
   * listens on loopback at a port it claimed.
   */
  copies?: { hosts: () => readonly string[]; port: number };
  /** The contract version it speaks to the home; this build's own unless a test stands in another. */
  protocolVersion?: string;
  /**
   * The contract changes its hello lists by name; this build's own unless a
   * test stands in a computer from before one (`HomeLinkOptions.changes`).
   */
  changes?: readonly string[];
  /** What its hello says it is; this computer's own system and chip unless a test stands in another (`HomeLinkOptions.system`). */
  system?: HomeLinkOptions["system"];
  /** The version of Firstmate it runs, which its hello tells the home; unsaid when absent. */
  appVersion?: string;
  /** Which build it runs (`buildIdentityOf`, ./sourceBuild.ts), which its hello tells the home; unsaid when absent. */
  build?: BuildIdentity;
  /**
   * The folder of the home's source build this run started from, kept in
   * the work folder (`runsSourceBuild`): an update to a release moves the
   * background back to the installed copy. Absent for any other run.
   */
  sourceRun?: string;
  /**
   * Builds the home's source here when the home asks (`buildSourceHere`),
   * unless a test stands in its own.
   */
  sourceBuild?: (
    grant: DeviceGrant,
    commit: string,
    signal: AbortSignal,
    onStep: (step: "fetching" | "installing" | "building") => void,
  ) => Promise<SourceBuilt>;
  /**
   * Opens the WebSocket to the home: by default where the grant dials now,
   * read again on every dial (`homeDialOptions`), then every other address
   * it keeps, then `findHome`, unless a test stands in its own.
   */
  dial?: (grant: DeviceGrant, reached: (at: string) => void) => Promise<WebSocket>;
  /**
   * The addresses heard announcing Infinitary on the local network, the
   * dial's last way to the home (docs/helper.md, "Finding the home again"):
   * the command passes this computer's own Bonjour, or a development run's
   * dns-sd stand-in (`homeFinder`); none when left out.
   */
  findHome?: () => Promise<readonly string[]>;
  /** Dials a Tailscale target through this computer's built-in Tailscale device when saved addresses fail. */
  dialTailscale?: (target: string, timeoutMs: number) => Promise<Socket>;
  /** This computer's built-in Tailscale controller, answered remotely when the home toggles or signs it out. */
  tailscale?: ClientTailscaleDialer;
  /**
   * Whether this computer holds a private-network address of its own, said
   * beside its Tailscale status (`computer-private-network`); its own
   * addresses (`holdsPrivateNetwork`) unless a test stands one in.
   */
  privateNetwork?: () => boolean;
  retryMs?: readonly number[];
  /** How long a stop waits for what it holds to let go; `HELPER_LET_GO_MS` when left out. */
  letGoMs?: number;
  now?: () => number;
  /**
   * Starts the conversations it holds; this computer's own Pi and Claude
   * (`startConversations`) unless a test stands in its own.
   */
  conversations?: (options: {
    dataDir: string;
    tasks: PlacedTasks;
    placedClaudePolicy?: string;
    load?: LoadLine;
    leftBehind?: LeftBehindHere;
    ask: (channel: WorkInvokeChannel, args: unknown, signal?: AbortSignal) => Promise<unknown>;
    tell: (channel: WorkInvokeChannel, args: unknown) => Promise<unknown>;
    browser?: ComputerBrowserParts;
    accounts: () => Promise<ComputerAccounts>;
    /** This computer's own sign-ins when it keeps or is making any, never loaded for nothing. */
    signedIn: () => Promise<ComputerAccounts> | undefined;
    mediaProbe?: MediaProbe;
    typefaceProbe?: TypefaceProbe;
    source?: import("../selfSource/resolve").SelfSourceReader;
    homeVersion?: () => string | null;
    homeChanges?: () => readonly string[] | null;
    /** Whether its crewmates' builds and tests stay below the UI: on the home's own Mac (`separateMac`). */
    belowUi: boolean;
  }) => Promise<Conversations>;
  /**
   * Loads this computer's own sign-ins (`startSignIns`) unless a test
   * stands in its own.
   */
  signIns?: (options: {
    dataDir: string;
    packaged: boolean;
    tell: (channel: "inf:work:sign-in" | "inf:work:sign-ins", args: unknown) => Promise<unknown>;
    log: (line: string) => void;
    keychain?: HostKeychain;
    homeChanges?: () => readonly string[] | null | undefined;
  }) => Promise<HeldSignIns>;
  /**
   * This computer's own lock for the first mate's secrets kept with its copy
   * (docs/devices.md, "Secrets on a computer that keeps a copy"): its custody
   * and its own confirmation of the person; absent, it keeps no secrets.
   */
  standbyLock?: StandbyLockHost;
  /** Where notes about the work go; the folder's own `work.log` unless a test stands in its own. */
  log?: (line: string) => void;
  /**
   * Removes what Firstmate set up here once the home removed it
   * (`cleanUp`), after every conversation and sign-in let go; nothing is
   * removed when absent.
   */
  cleanUp?: () => Promise<CleanUpResult>;
  /**
   * Brings Firstmate here to the home's version when the home asks
   * (`updateHere`), unless a test stands in its own. `signal` aborts when
   * the run stops part way, which lets the copy go.
   */
  update?: (grant: DeviceGrant, signal: AbortSignal) => Promise<UpdatedHere>;
  /**
   * This Linux computer keeps no copy of its own for an update to replace,
   * as on Ubuntu's system package, which its hello tells the home
   * (`system-package-hello.md`); read from the work folder unless a test says.
   */
  systemPackage?: boolean;
  /**
   * Which system package this run comes from, which its hello says beside
   * `systemPackage` (`package-install-order.md`); read from a packaged
   * app's resources folder unless a test says.
   */
  packageKind?: SystemPackageKind | null;
  /** The program that runs the package install's root step; this system's `sudo` unless a test stands in its own. */
  sudo?: string;
  /**
   * The program a download here checks its publisher with (`downloadHere`):
   * this Mac's own codesign unless a development run or a test stands in
   * its own.
   */
  verifier?: string;
  /** No byte moving this long stops a download here; two minutes unless a test says. */
  downloadIdleSeconds?: number;
  /** How long a copy an update kept has to reach the home before it goes back; the update's wait unless a test says. */
  trialSeconds?: number;
  /**
   * How the one-time move runs here when the home sends an app that keeps
   * its work in another folder (`updateHere`); this computer's own unless a
   * test stands in its own.
   */
  moveDeps?: MoveDeps;
  /**
   * This user's background, which the update moves to another spelling's
   * app the home sends, and whose agent left beside it by a move that
   * stopped partway the run takes away (`retireStrays`); none for a run
   * started where nothing runs it in the background.
   */
  background?: { context: BackgroundContext; env: Readonly<Record<string, string>> } | null;
  /**
   * Signs out the Claude logins Firstmate made for one account here, as its
   * records name them (`ClaudeAuthBackend.logout`): those a join that left a
   * home kept for this run (`LEFT_CLAUDE_ACCOUNTS`) go before anything else
   * here can use them. Nothing is signed out when absent.
   */
  signOutClaude?: (accountDir: string) => Promise<MachineLoginOutcome>;
  /**
   * Starts the first mate here in the background once its home moves here
   * (docs/devices.md, "Moving the first mate"), answering whether it
   * started; a computer that cannot start one takes no move.
   */
  startHome?: () => Promise<boolean>;
  /** Where a first mate here would answer; this computer's own offered addresses unless a test says. */
  homeAddresses?: () => string[];
  /** This user's home folder, where a moved first mate's projects and Claude conversations land; the real one unless a test says. */
  homeFolder?: string;
  /** Reads a disk's free space for a move here; the disk's own reading unless a test stands in one with known room. */
  homeMoveFree?: FreeBytes;
  /** Reads this computer's own firewall for a move's reach check; the platform's own reading unless a test stands in one. */
  homeFirewall?: () => Promise<HomeFirewall | null>;
};

export type StartHelperOutcome =
  | { ok: true; run: HelperRun }
  | { ok: false; reason: "busy" | "not-joined" | "newer" };

/**
 * How long a stop waits for what this computer holds to let go. Past it the
 * run ends with what is left, so a crewmate's tool call or program that
 * ignores the stop cannot keep the process from exiting.
 */
export const HELPER_LET_GO_MS = 20_000;

export function startHelper(options: StartHelperOptions): StartHelperOutcome {
  const { dataDir, say } = options;
  const joinedHome = new JoinedHome(dataDir, () => {});
  if (!joinedHome.read()) {
    // Saved by a newer Infinitary: named, and never read as not joined.
    if (joinedHome.savedByNewer()) {
      say([m.devicesWorkSavedByNewer()]);
      return { ok: false, reason: "newer" };
    }
    say(helperWords.notJoined);
    return { ok: false, reason: "not-joined" };
  }
  let release: () => void;
  try {
    release = lockFolder(dataDir);
  } catch (error) {
    if (!(error instanceof FolderBusyError)) throw error;
    say(helperWords.busy);
    return { ok: false, reason: "busy" };
  }
  // Read again under the lock: a join or a removal may have finished between.
  const joined = joinedHome.read();
  if (!joined) {
    release();
    say(helperWords.notJoined);
    return { ok: false, reason: "not-joined" };
  }
  const log = options.log ?? workLog(dataDir);
  // Under the lock, so the note has this one writer: whether the last run
  // here stopped in order, which the conversations tell the home with a turn
  // that run left running (docs/inbox.md, "A turn the app stops under twice").
  const runNote = beginRunNote(dataDir, { log });
  const packageKind = (): SystemPackageKind | null =>
    options.packageKind !== undefined
      ? options.packageKind
      : options.packaged
        ? packageKindHere(process.resourcesPath)
        : null;
  const canKeepCopy = async () => {
    const installed = readInstalled(dataDir);
    return Boolean(
      !installed.app &&
        installed.service &&
        options.background &&
        packageKind() &&
        (await canKeepPackageCopy(options.background.context, installed.service)),
    );
  };
  const packageBackground = options.background?.context;
  let checkingRollback: Promise<void> | undefined;
  const logRecoveryFailure = (error: unknown) => {
    // i18n-exempt: worker log, not displayed text.
    log(`could not recover the interrupted AppImage trial: ${String(error)}`);
  };
  if (packageKind() && packageBackground && "systemctl" in packageBackground) {
    try {
      const { service } = readInstalled(dataDir);
      const recover = (abandonedRollback = false) => {
        if (service && recoverPackageTrial(dataDir, service.file, abandonedRollback))
          return packageBackground.systemctl(["--user", "daemon-reload"]).then(() => {});
      };
      const watcher = packageRollbackWatcher(dataDir);
      if (watcher)
        checkingRollback = packageBackground
          .systemctl(["--user", "--quiet", "is-active", watcher])
          .then(({ ok }) => {
            if (!ok && !stopped) return recover(true);
          })
          .catch(logRecoveryFailure);
      else void recover()?.catch(logRecoveryFailure);
    } catch (error) {
      logRecoveryFailure(error);
    }
  }
  // With the folder held, an agent or copy a move left behind goes.
  if (options.background)
    void retireStrays(options.background.context).catch((error) =>
      log(`could not take away what a move left: ${String(error)}`),
    );
  const place = homePlace(joined.grant, options.interfaces);
  const packaged = options.packaged ?? false;
  const {
    placedClaudePolicy,
    policyDir,
    isolatedResources,
    fseventsdFixture: fileEventsFixture,
    fseventsdFixturePrompt: fileEventsFixturePrompt,
  } = readStandIns(packaged, process.env);
  const fileEventsRun: FseventsdRun = {
    isolated: isolatedResources === true,
    fixture: fileEventsFixture,
    fixturePrompt: fileEventsFixturePrompt,
  };
  // This computer's administrator policy, read whole before the link to the
  // home starts (below), and said to the home as it reaches it and on each
  // change (docs/managed-policy.md, "On every computer").
  const policyOwner = createManagedPolicy({ standIns: { policyDir } });
  let policyReport: ReturnType<typeof reportPolicy> | undefined;
  const { line: loadLine, answer: answerLoad } = workLoadLine({
    stateFile: join(dataDir, "load", "holds.json"),
  });
  // The one PlacedTasks of this run, which the conversations write through,
  // so the open tasks it keeps in memory see every close (docs/helper.md).
  const placedTasks = new PlacedTasks(dataDir, worktreesDirOf(dataDir));
  // What this computer's finished tasks left (docs/leftover-programs.md,
  // "What a close leaves"), which the home lists and a cleanup look acts on.
  const leftBehind = leftBehindHere({
    tasksDir: placedTasks.tasksDir,
    closed: (task) => placedTasks.has(task) && placedTasks.state(task).closed,
    runs: () => loadLine.snapshot().runs,
  });
  const resources = new ResourceSampler({
    memory: options.resourceMemory,
    fseventsd: fileEventsFixture
      ? fseventsdFixture(fileEventsFixture)
      : isolatedResources
        ? undefined
        : fseventsdSampler(
            withAutomatic(readFseventsd, async () =>
              options.fseventsdHelper ? readAutoRestart(options.fseventsdHelper) : undefined,
            ),
          ),
    processes: readProcessPass,
    disk: {
      pauses: diskPausesAt(dataDir),
      discovery: options.diskDiscovery,
      roots: [
        { path: dirname(dataDir), location: { kind: "app-data" } },
        { path: dataDir, location: { kind: "helper-data" } },
        { path: placedTasks.tasksDir, location: { kind: "task-area" } },
        { path: worktreesDirOf(dataDir), location: { kind: "work-area" } },
      ],
      tasks: () =>
        placedTasks.open().map((task) => ({
          taskId: task,
          ...placedTaskFolders(placedTasks.tasksDir, task),
        })),
    },
    repeat: restClock.every,
    observed: (observation, processes, started, window, cpuWindow) =>
      loadLine.observe(observation, processes, started, window, cpuWindow),
  });
  if (options.gitAskpass) configureComputerGit({ dataDir, askpass: options.gitAskpass, packaged });
  // This computer's own files, as the home reads them for a crewmate on
  // another computer (docs/files.md), with the app's sign-ins and keys
  // refused here and in the app data folder this one sits in.
  const filesHome = hostEnv().HOME ?? homedir();
  const files = new FileReach({
    home: filesHome,
    protectedPlaces: protectedPlaces({
      userData: dirname(dataDir),
      home: filesHome,
      workDir: dataDir,
    }),
    stagingDir: join(dataDir, "file-reach"),
    ...(options.setAsideProcess ? { setAsideProcess: options.setAsideProcess } : {}),
  });
  let name = joined.name;
  let onHomeMac = joined.grant.onHomeMac ?? null;
  let said: HomeLinkState | null = null;
  let finish: (how: HelperEnded) => void = () => {};
  const ended = new Promise<HelperEnded>((resolve) => {
    finish = resolve;
  });
  // Dialing waits on unreferenced timers between attempts; this keeps the
  // process up while the home is out of reach.
  const alive = setInterval(() => {}, 1 << 30);
  let stopped = false;
  const privateNetwork =
    options.privateNetwork ??
    standInPrivateNetwork(readStandIns(packaged, process.env)) ??
    (() => holdsPrivateNetwork(options.interfaces?.()));
  // Its home hears its own private network beside the status once it lists the change.
  const sayTailscale = (status: TailscaleStatus) => {
    void link
      .invoke(
        "inf:work:tailscale",
        tailscaleReport(status, link.state().homeChanges, privateNetwork),
      )
      .catch(() => undefined);
  };
  // A home on this Mac is dialed at loopback from now on, so a change of
  // this Mac's network address never strands it.
  const grant = { ...joined.grant, at: homeDialAddress(joined.grant.at, options.interfaces) };
  if (grant.at !== joined.grant.at) {
    try {
      joinedHome.dialAt(grant.at);
    } catch (error) {
      log(`could not keep where the home is dialed: ${String(error)}`);
    }
  }
  // The grant the link dials now, which the home's update order and a
  // published download fetch with too: it follows the home's routes.
  let dialing: DeviceGrant = grant;

  // The Claude logins Firstmate made for a home this user left, which the
  // join kept for this run: signed out here, in this user's login session,
  // before a sign-in or a conversation could use them (docs/helper.md,
  // "Removed").
  const signOutClaude = options.signOutClaude;
  const leftSignedOut: Promise<void> = signOutClaude
    ? signOutLeftClaude(dataDir, signOutClaude)
        .catch((error: unknown): undefined => {
          log(`could not sign out the Claude logins a removal kept: ${String(error)}`);
          return undefined;
        })
        .then((outcome) => {
          if (outcome) say(helperWords.claudeLogin(outcome));
        })
    : Promise.resolve();
  // This computer's own sign-ins, loaded with the first order about them or
  // the first conversation: a computer that signs in to nothing never loads
  // a model's code.
  let signIns: Promise<HeldSignIns> | undefined;
  const signingIn = (): Promise<HeldSignIns> => {
    // A stop closes only what loaded before it; loaded after, the sign-ins
    // would write their folders back after the stop let go, even after a
    // removal took them away.
    if (stopped && !signIns) return Promise.reject(new Error("This computer is stopping."));
    signIns ??= leftSignedOut
      .then(() =>
        (options.signIns ?? (async (start) => (await import("./signIns")).startSignIns(start)))({
          dataDir,
          packaged,
          // Asked once, while the home is in reach: a sign-in is the captain's
          // to answer now, and stops when nobody can.
          tell: (channel, args) => link.invoke(channel, args),
          log,
          ...(options.keychain ? { keychain: options.keychain } : {}),
          ...(options.appVersion ? { appVersion: options.appVersion } : {}),
          homeChanges: () => link.state().homeChanges,
        }),
      )
      .then((held) => {
        if (link.state().contact === "in-reach") held.host.reached();
        return held;
      });
    return signIns;
  };
  // The copy of the first mate's record the captain asked this computer to
  // keep (docs/devices.md, "Keeping a copy on another computer"): in this
  // work folder, written only by the home's orders and never opened here.
  // It reaches the other computers that keep a copy, home or no home
  // (docs/devices.md, "Copies that reach each other").
  // The keeper writes the copy and the other copies read it here: neither
  // holds a file open while the other renames it (docs/devices.md, "On the
  // computer that keeps it").
  const copyAccess = new CopyAccess();
  const peers = new StandbyPeers({
    workDir: dataDir,
    access: copyAccess,
    own: { deviceId: joined.grant.deviceId, key: joined.grant.key, cert: joined.grant.cert },
    hosts:
      options.copies?.hosts ??
      (() => offeredAddresses(options.interfaces?.()).map(({ address }) => address)),
    port: options.copies?.port ?? COPY_LINK_PORT,
    homeNumber: () => joinedHome.homeNumber(),
    log,
    ...(options.retryMs ? { redialMs: options.retryMs } : {}),
    // A phone that cannot reach the home asks here what Take over is based
    // on, and takes over once its person confirmed it there
    // (docs/devices.md, "Taking over from a phone").
    phone: async (channel, args) => {
      if (channel === STANDBY_PHONE_OFFER) {
        standbyPhoneOrders[channel].request.parse(args);
        const state = link.state();
        return phoneOffer({
          workDir: dataDir,
          deviceId: joined.grant.deviceId,
          home: { contact: state.contact, heardAt: state.heardAt, slept: homeSlept },
          homeNumber: joinedHome.homeNumber(),
        });
      }
      const [{ id }] = standbyPhoneOrders[STANDBY_PHONE_TAKE_OVER].request.parse(args);
      return askTakeOver(dataDir, id, { look: () => takeOver?.look() });
    },
  });
  // The home said its computer is going to sleep (`inf:home:goodbye`), until it answers again.
  let homeSlept = false;
  const ownAddresses = (): string[] =>
    options.homeAddresses?.() ??
    offeredAddresses(options.interfaces?.()).map(({ address }) => `${address}:${CONNECTION_PORT}`);
  const standby = new StandbyKeeper({
    workDir: dataDir,
    access: copyAccess,
    addresses: ownAddresses,
    log,
    listens: () => peers.listens(),
    onCopy: (what) => peers.copyChanged(what),
  });
  peers.start();
  const standbyLock = new StandbyLockKeeper(options.standbyLock, log);
  let takeOver: TakeOverHere | undefined;
  // A move's reach check listens with the key this computer joined with, whose pin the home keeps.
  const moveFirewall = options.homeFirewall ?? ownFirewallLook();
  const moveReach = new ReachListener({
    own: () => ({ key: joined.grant.key, cert: joined.grant.cert }),
    addresses: ownAddresses,
    ...(moveFirewall ? { firewall: moveFirewall } : {}),
    log,
  });
  // The first mate itself, when its home moves here (docs/devices.md,
  // "Moving the first mate"): its record lands in the app's own data folder,
  // beside this work folder.
  const homeMove = new IncomingHomeMove({
    homeData: dirname(dataDir),
    arrivingDir: join(dataDir, HOME_ARRIVING_DIR),
    homeDir: options.homeFolder ?? homedir(),
    claudeDir: options.homeFolder
      ? join(options.homeFolder, ".claude")
      : defaultClaudeConfigDir(hostEnv()),
    appVersion: options.appVersion ?? null,
    addresses: ownAddresses,
    reach: moveReach,
    background: Boolean(options.startHome),
    ...(options.homeMoveFree ? { free: options.homeMoveFree } : {}),
    ...(options.standbyLock ? { lock: options.standbyLock.custody } : {}),
    // The first mate running here keeps no copy of its own record: the copy goes once it starts.
    startHome: async () => {
      const started = (await options.startHome?.()) ?? false;
      if (started)
        await standby.answer(STANDBY_DROP_ORDER, []).catch((error: unknown) => {
          log(`could not drop the copy kept here: ${String(error)}`);
        });
      return started;
    },
    log,
  });
  // The conversations the home opened here, loaded with the first one: a
  // computer never given work never loads a model's code.
  let conversations: Promise<Conversations> | undefined;
  /** The conversations once started, which a stop tells synchronously, before the link closes. */
  let conversationsHeld: Conversations | undefined;
  const holding = (): Promise<Conversations> => {
    // As with the sign-ins: conversations loaded after a stop would never close.
    if (stopped && !conversations) return Promise.reject(new Error("This computer is stopping."));
    conversations ??= leftSignedOut
      .then(() =>
        (
          options.conversations ??
          (async (start) => (await import("./conversations")).startConversations(start))
        )({
          dataDir,
          tasks: placedTasks,
          ...(placedClaudePolicy ? { placedClaudePolicy } : {}),
          load: loadLine,
          leftBehind,
          ask: (channel, args, signal) => link.ask(channel, args, signal),
          // A browser's fact and pictures go once, while the home is in reach.
          tell: (channel, args) => link.invoke(channel, args),
          ...(options.browser
            ? { browser: { ...options.browser, version: options.appVersion ?? "0.0.0" } }
            : {}),
          accounts: async () => (await signingIn()).accounts,
          signedIn: () => signIns?.then((held) => held.accounts),
          ...(options.mediaProbe ? { mediaProbe: options.mediaProbe } : {}),
          ...(options.source ? { source: options.source } : {}),
          ...(options.typefaceProbe ? { typefaceProbe: options.typefaceProbe } : {}),
          // The contract its home said in its welcome, which decides whether it keeps project fonts.
          homeVersion: () => link.state().homeVersion,
          // The changes its home listed, which decide whether a report hands files on.
          homeChanges: () => link.state().homeChanges,
          ...(runNote.endedUnexpectedly ? { lastRunEndedUnexpectedly: true as const } : {}),
          belowUi: !separateMac(dataDir, options.interfaces),
        }),
      )
      .then((held) => {
        conversationsHeld = held;
        if (stopped) held.host.stopping();
        else if (link.state().contact === "in-reach") held.host.reached();
        return held;
      });
    return conversations;
  };
  let ending: Promise<void> | undefined;
  const end = (how: HelperEnded): Promise<void> => {
    if (ending) return ending;
    stopped = true;
    // A stop asked for: what it cuts is a stop's cut, even past the let-go limit.
    runNote.end();
    // The home hears this computer leave before anything here lets go: it
    // stops reading it as in reach and placing work on it, and every request
    // still waiting on the home is refused. The conversations hear the stop
    // first, so they read those refusals as the stop's, not the home's.
    conversationsHeld?.host.stopping();
    link.close();
    policyReport?.stop();
    void policyOwner.then((owner) => owner.stop()).catch(() => undefined);
    clearInterval(alive);
    resources.dispose();
    takeOver?.dispose();
    moveReach.close();
    loadLine.dispose();
    peers.stop();
    downloading?.abort();
    stopUpdating.abort();
    // Every conversation lets go and writes what it holds, and a download or
    // update stopped part way takes what it fetched away, before the folder
    // goes. A tool or program that ignores the stop is cut at the limit: the
    // process exits once this run ends, and the background starts it again.
    let limit: NodeJS.Timeout | undefined;
    const letGo = Promise.race([
      Promise.all([
        leftSignedOut,
        fetching,
        updating?.catch(() => undefined),
        conversations?.then((held) => held.close()).catch(() => undefined),
        signIns?.then((held) => held.close()).catch(() => undefined),
        files.close().catch(() => undefined),
      ]),
      new Promise<void>((resolve) => {
        limit = setTimeout(() => {
          // i18n-exempt: a note in the work's own log, which a person reading a fault reads in English
          log("what this computer held did not let go in time, so the stop cut it");
          resolve();
        }, options.letGoMs ?? HELPER_LET_GO_MS);
      }),
    ]).finally(() => clearTimeout(limit));
    ending = letGo
      .then(async () => {
        if (how !== "removed" || !options.cleanUp) return;
        try {
          const { kept, unreadable, unremoved, claude } = await options.cleanUp();
          say(helperWords.cleanedUp(kept, unreadable, unremoved, claude ? { claude } : {}));
        } catch (error) {
          log(`could not remove what was set up here: ${String(error)}`);
        }
      })
      .then(async () => {
        release();
        // What an update that moved or rewrote the background leaves for last.
        if (how === "updated" && afterUpdate)
          await afterUpdate().catch((error) =>
            log(`could not finish what the update left for last: ${String(error)}`),
          );
        finish(how);
      });
    return ending;
  };

  // Updated by its home (docs/helper.md, "Updated by its home"): the home's
  // Firstmate is kept here first, then the answer goes, then this run ends
  // so the background starts it again from what is kept. One order at a
  // time; one that failed changed nothing, and the home may ask again.
  let updating: Promise<UpdatedHere> | undefined;
  /** A build of the home's source runs (`sourceBuild`): no update starts beside it. */
  let building = false;
  const stopUpdating = new AbortController();
  let afterUpdate: (() => Promise<void>) | undefined;
  const update = async (args: unknown): Promise<WorkUpdateAnswer> => {
    updateOrders[WORK_UPDATE_ORDER].request.parse(args);
    // A download running here is waited for, as a home that could not look
    // its version up asks this order: one that kept its copy updated this
    // computer, and answers the same; one that ended with nothing changed
    // lets this update go on.
    while (downloading) await fetching;
    if (downloaded) return downloaded;
    // A run that stopped while that download ran starts no update.
    if (stopped) throw new Error("This computer is stopping.");
    if (building) throw new Error("This computer is building its home's source.");
    progress = { received: 0, state: "updating" };
    updating ??= (
      options.update ??
      ((grant) =>
        updateHere({
          dataDir,
          grant,
          now: options.now,
          // The contract its home said in its welcome, which decides whether it is told this system.
          homeProtocol: link.state().homeVersion,
          packageFallback:
            onHomeMac === false && link.state().homeChanges?.includes("joined-ubuntu-update"),
          background: options.background ?? null,
          fromPackage: packageKind() !== null,
          ...(options.moveDeps ? { moveDeps: options.moveDeps } : {}),
          log,
          signal: stopUpdating.signal,
          ...(options.trialSeconds !== undefined ? { trialSeconds: options.trialSeconds } : {}),
          ...(options.sourceRun ? { fromSource: true } : {}),
        }))
    )(dialing, stopUpdating.signal);
    let answer: WorkUpdateAnswer;
    try {
      const { afterRun, ...answered } = await updating;
      answer = answered;
      afterUpdate = afterRun;
    } catch (error) {
      updating = undefined;
      progress = { received: 0, state: "idle" };
      log(`could not update Infinitary here: ${String(error)}`);
      throw error;
    }
    if (answer.needsPackage) {
      updating = undefined;
      progress = { received: 0, state: "idle" };
      return answer;
    }
    say(helperWords.updated(place, name, answer.restarts));
    // The answer is written before the connection closes.
    setImmediate(() => void end("updated"));
    return answer;
  };

  // Restarted by its home (docs/helper.md, "Restarted by its home"): the
  // answer goes, then this run ends as an update ends it, so the background
  // starts it again from what is kept here, unchanged. With no background to
  // start it again the run goes on, since ending it would leave this computer
  // stopped, and the home reads `restarts: false` as a restart that failed.
  const restart = async (args: unknown): Promise<WorkRestartAnswer> => {
    restartOrders[WORK_RESTART_ORDER].request.parse(args);
    if (downloading || updating || building) return { busy: true };
    const restarts = await canRestart(
      { background: options.background ?? null },
      readInstalled(dataDir).service,
    );
    if (!restarts) {
      // i18n-exempt: a line in that computer's own log, never shown
      log("not restarting, as nothing here would start this run again");
      return { restarts };
    }
    // i18n-exempt: a line in that computer's own log, never shown
    log("restarting, as the home asked");
    // The answer is written before the connection closes.
    setImmediate(() => void end("restarted"));
    return { restarts };
  };

  // Downloaded by itself (docs/helper.md, "Updated by its home"): the home
  // names where its version is published, and this Mac gets and checks it
  // itself, saying how far it got to the home's progress order. One that
  // could not answers `fallback` with nothing changed, and the home sends
  // its own copy with the update order. A home gone out of reach does not
  // stop it: it follows it by its progress once it is back. One asked while
  // an update runs answers that it is updating already.
  let progress: UpdateProgress = { received: 0, state: "idle" };
  let downloading: AbortController | undefined;
  let fetching: Promise<unknown> = Promise.resolve();
  let downloaded: WorkUpdateAnswer | undefined;
  const download = async (args: unknown): Promise<WorkDownloadAnswer> => {
    const [published] = downloadOrders[WORK_DOWNLOAD_ORDER].request.parse(args);
    if (updating || downloading || building) return { updating: true };
    const stopping = new AbortController();
    downloading = stopping;
    progress = { received: 0, state: "downloading" };
    let got: DownloadedHere;
    try {
      const getting = downloadHere({
        dataDir,
        grant: dialing,
        now: options.now,
        homeProtocol: link.state().homeVersion,
        background: options.background ?? null,
        ...(options.moveDeps ? { moveDeps: options.moveDeps } : {}),
        log,
        download: published,
        signal: stopping.signal,
        onProgress: (count) => {
          progress = count;
        },
        ...(options.verifier ? { verifier: options.verifier } : {}),
        ...(options.downloadIdleSeconds ? { idleSeconds: options.downloadIdleSeconds } : {}),
        ...(options.trialSeconds ? { trialSeconds: options.trialSeconds } : {}),
        ...(options.sourceRun ? { fromSource: true } : {}),
      });
      fetching = getting.catch(() => undefined);
      got = await getting;
    } catch (error) {
      progress = { received: 0, state: "idle" };
      log(`could not update Infinitary here: ${String(error)}`);
      throw error;
    } finally {
      downloading = undefined;
    }
    if ("fallback" in got) {
      progress = {
        received: got.received,
        ...(got.total ? { total: got.total } : {}),
        state: got.fallback,
      };
      return got;
    }
    const { afterRun, ...answer } = got;
    afterUpdate = afterRun;
    updating = Promise.resolve(got);
    downloaded = { restarts: answer.restarts };
    say(helperWords.updated(place, name, answer.restarts));
    setImmediate(() => void end("updated"));
    return answer;
  };

  // Built from the home's source (docs/helper.md, "Building the home's
  // source"): the home names its commit, and this Mac gets that tree, installs
  // and builds it, and moves its background to the build, saying each step
  // to the home's progress order. One that failed changes nothing here and
  // answers the step; one asked while an update or a build runs answers that
  // it is updating already.
  const sourceBuild = async (args: unknown): Promise<WorkSourceAnswer> => {
    const [{ commit }] = sourceOrders[WORK_SOURCE_ORDER].request.parse(args);
    if (updating || downloading || building) return { updating: true };
    const stopping = new AbortController();
    const stop = () => stopping.abort();
    stopUpdating.signal.addEventListener("abort", stop, { once: true });
    building = true;
    progress = { received: 0, state: "fetching" };
    let built: SourceBuilt;
    try {
      built = await (
        options.sourceBuild ??
        ((grant, commit, signal, onStep) =>
          buildSourceHere({
            dataDir,
            grant,
            commit,
            background: options.background ?? null,
            onStep,
            log,
            signal,
            ...(options.now ? { now: options.now } : {}),
            ...(options.trialSeconds ? { trialSeconds: options.trialSeconds } : {}),
            ...(options.sourceRun ? { running: options.sourceRun } : {}),
          }))
      )(dialing, commit, stopping.signal, (state) => {
        progress = { received: 0, state };
      });
    } catch (error) {
      built = { failed: "build", detail: String(error) };
    } finally {
      stopUpdating.signal.removeEventListener("abort", stop);
    }
    if ("failed" in built) {
      building = false;
      progress = { received: 0, state: "idle" };
      return built;
    }
    const { afterRun, restarts } = built;
    afterUpdate = afterRun;
    // Kept true: this run ends now, and starts no other update.
    say(helperWords.updated(place, name, restarts));
    // The answer is written before the connection closes.
    setImmediate(() => void end("updated"));
    return { restarts };
  };

  // Its package installed by its home (docs/helper.md, "Installing its
  // package"): the home sends the account's password, and the deb's size and
  // SHA-256; this computer gets the deb with its own key and root installs it
  // under sudo. Once installed, the answer goes and this run ends, so its
  // service starts the new program. Nothing installed changes nothing here.
  const packageInstall = async (args: unknown): Promise<WorkPackageAnswer> => {
    const [{ password: typed, ...order }] = packageOrders[WORK_PACKAGE_ORDER].request.parse(args);
    if (updating || downloading || building) return { updating: true };
    // Root's steps install a deb: any other run, such as an AppImage, a
    // source run or another package, starts no sudo, whatever its home sent.
    if (packageKind() !== "deb") {
      // i18n-exempt: a line in that computer's own log, never shown
      log("a package install order came for a run that is not from the Ubuntu package");
      return { failed: "install" };
    }
    building = true;
    progress = { received: 0, state: "installing" };
    let installed: Awaited<ReturnType<typeof installPackageHere>>;
    try {
      installed = await installPackageHere({
        dataDir,
        grant: dialing,
        order,
        password: Buffer.from(typed, "utf8"),
        signal: stopUpdating.signal,
        log,
        ...(options.now ? { now: options.now } : {}),
        ...(options.sudo ? { sudo: options.sudo } : {}),
      });
    } catch (error) {
      // i18n-exempt: a line in that computer's own log, never shown
      log(`could not install the package here: ${String(error)}`);
      installed = { failed: "install" };
    }
    if (!("installed" in installed)) {
      building = false;
      progress = { received: 0, state: "idle" };
      return installed;
    }
    const restarts = await canRestart(
      { background: options.background ?? null },
      readInstalled(dataDir).service,
    );
    say(helperWords.updated(place, name, restarts));
    // Kept true: the program on disk is the new one, and this run starts no other update.
    if (restarts) setImmediate(() => void end("updated"));
    return { restarts };
  };

  const automaticStartup = readAutomaticStartup(dataDir);
  const findHome = options.findHome;
  // On the home's own Mac the home is always at loopback (`homeDialOptions`):
  // no other route or announcement is a way to it, and none is kept.
  const routesFor = (dialing: DeviceGrant) => !homePlace(dialing, options.interfaces).thisMac;
  const link: HomeLink = new HomeLink({
    grant,
    // A Mac that also controls its home says this connection is its work.
    as: "work",
    ...(automaticStartup ? { automaticStartup } : {}),
    ...(options.protocolVersion ? { protocolVersion: options.protocolVersion } : {}),
    ...(options.changes ? { changes: options.changes } : {}),
    ...(options.system ? { system: options.system } : {}),
    ...(options.appVersion ? { appVersion: options.appVersion } : {}),
    ...(options.build ? { build: options.build } : {}),
    // A copy an update brought that did not reach the home, which this one
    // went back from, said until the home has heard it.
    failedUpdate: () => readWentBack(dataDir),
    systemPackage: () =>
      options.systemPackage ??
      runsSystemPackage({
        dataDir,
        background: options.background ?? null,
        ...(options.sourceRun ? { fromSource: true } : {}),
      }),
    packageKind,
    canKeepCopy,
    keepsOwnCopy: () => !packageKind() && !!readInstalled(dataDir).app?.endsWith(".AppImage"),
    // A home that reaches this computer through its own SSH connection is
    // dialed at the route its connection keeps now, never at the grant's
    // address; with no route the dial fails, and the link keeps trying.
    // Any other grant tries every address the home offered, then its
    // announcement on the local network.
    dial:
      options.dial ??
      ((grant, reached) =>
        dialHome(
          routesFor(grant)
            ? withWindowKept(grant, joinedHome.read()?.grant)
            : { ...grant, also: [] },
          {
            ...homeDialOptions(dataDir, grant, options.now),
            reached,
            ...(findHome && routesFor(grant) ? { find: findHome } : {}),
            ...(options.dialTailscale && routesFor(grant)
              ? { dialTailscale: options.dialTailscale }
              : {}),
          },
        )),
    // Every address the home offers, kept for this computer's next run.
    onRoutes: (routes) => {
      const kept = joinedHome.read()?.grant;
      if (!kept || !routesFor(kept)) return;
      dialing = { ...dialing, at: routes.at, also: routes.also };
      try {
        joinedHome.routes(routes.at, routes.also);
      } catch (error) {
        log(`could not keep where the home listens: ${String(error)}`);
      }
    },
    ...(options.retryMs ? { retryMs: options.retryMs } : {}),
    ...(options.now ? { now: options.now } : {}),
    // A home a move left behind is never this computer's again (docs/devices.md,
    // "Moving the first mate"); the move's new addresses come as routes.
    homeNumber: joinedHome.homeNumber(),
    onHomeNumber: (homeNumber) => {
      try {
        joinedHome.keepHomeNumber(homeNumber);
      } catch (error) {
        log(`could not keep the home number: ${String(error)}`);
      }
    },
    // A second home with the same number but another takeover is refused
    // (docs/devices.md, "Two homes with one number").
    heardTakeOver: joinedHome.heardTakeOver(),
    onTakeOver: (heard) => {
      try {
        joinedHome.keepHeardTakeOver(heard);
      } catch (error) {
        log(`could not keep the takeover: ${String(error)}`);
      }
    },
    // A computer that runs work is sent no pushes.
    onPush: () => {},
    onLive: (channel) => {
      if (channel === HOME_GOODBYE_LIVE) homeSlept = true;
    },
    // Each welcome, the home may have restarted - within the link's grace,
    // with no change of contact here - so what it has not kept goes again,
    // and it hears this computer's sign-ins whole.
    onCaughtUp: () => {
      void conversations?.then((held) => held.host.reached());
      void signIns?.then((held) => held.host.reached());
      policyReport?.reached();
      if (options.tailscale) sayTailscale(options.tailscale.status());
    },
    onInvoke: async (channel, args) => {
      if (stopped) throw new Error("This computer is stopping.");
      // Its home is still there: a saved update's wait for it starts over.
      void conversations?.then((held) => held.host.homeAsked()).catch(() => undefined);
      if (channel === WORK_PACKAGE_COPY_CHECK) {
        packageCopyCheck.request.parse(args);
        return canKeepCopy();
      }
      if (channel === WORK_UPDATE_ORDER) return update(args);
      if (channel === WORK_RESTART_ORDER) return restart(args);
      if (channel === WORK_DOWNLOAD_ORDER) return download(args);
      if (channel === WORK_SOURCE_ORDER) return sourceBuild(args);
      if (channel === WORK_PACKAGE_ORDER) return packageInstall(args);
      if (channel === WORK_PROGRESS_ORDER) {
        downloadOrders[WORK_PROGRESS_ORDER].request.parse(args);
        return progress;
      }
      if (channel === PLACEMENT_FACTS_ORDER) {
        return answerPlacementFacts(args, dataDir, () =>
          signingIn().then((held) => held.host.list()),
        );
      }
      if (channel === LOAD_ORDER) return answerLoad(args);
      if (channel === LEFT_BEHIND_ORDER) {
        leftBehindOrders[LEFT_BEHIND_ORDER].request.parse(args);
        return leftBehind.list();
      }
      if (isHomeMoveOrderChannel(channel)) return homeMove.answer(channel, args);
      // A kept job's own check or remove, the home's Kept running asks (docs/leftover-programs.md).
      if (channel === KEPT_JOB_ORDER) return runKeptJobHere(keptRoot(placedTasks.tasksDir), args);
      // The home's pass over the working files kept apart here (docs/helper.md, "Kept working files").
      if (channel === KEPT_FILES_ORDER) return placedTasks.kept.pass(args);
      if (channel === STANDBY_LOCK_ORDER) return standbyLock.answer(args);
      if (isStandbyOrderChannel(channel)) return standby.answer(channel, args);
      if (isStandbyPeersOrderChannel(channel)) return peers.answer(channel, args);
      if (channel === DISK_ORDER) {
        const [receipt] = resourceOrders[DISK_ORDER].request.parse(args);
        return resources.readDisk(receipt);
      }
      if (channel === FSEVENTSD_RESTART_ORDER) {
        const [expected, turnOn] = resourceOrders[FSEVENTSD_RESTART_ORDER].request.parse(args);
        return requestFseventsdRestart(
          expected,
          fileEventsRun,
          turnOn?.automatic === true ? options.fseventsdHelper : undefined,
        );
      }
      if (channel === FSEVENTSD_AUTO_OFF_ORDER) {
        resourceOrders[FSEVENTSD_AUTO_OFF_ORDER].request.parse(args);
        if (!options.fseventsdHelper) return "failed";
        return requestAutoRestartOff(options.fseventsdHelper, fileEventsRun);
      }
      if (channel === RESOURCE_ORDER) {
        const [receipt, skip] = resourceOrders[RESOURCE_ORDER].request.parse(args);
        return resources.read(receipt ?? undefined, skip);
      }
      if (isSignInOrderChannel(channel)) return (await signingIn()).host.answer(channel, args);
      if (isTailscaleOrderChannel(channel)) {
        if (!options.tailscale)
          throw new Error("Built-in Tailscale is not available on this computer.");
        if (channel === "inf:tailscale:status") {
          tailscaleOrders[channel].request.parse(args);
          return options.tailscale.status();
        }
        if (channel === "inf:tailscale:set") {
          const [{ enabled }] = tailscaleOrders[channel].request.parse(args);
          return options.tailscale.setEnabled(enabled);
        }
        tailscaleOrders[channel].request.parse(args);
        return options.tailscale.logout();
      }
      if (isFileOrderChannel(channel)) return files.answer(channel, args);
      if (isBrowserOrderChannel(channel)) {
        const held = await holding();
        if (!held.browsers) throw new Error("This computer keeps no task browsers.");
        return held.browsers.answer(channel, args);
      }
      return (await holding()).host.answer(channel, args);
    },
    onState: (state) => {
      if (state.name && state.name !== name) {
        name = state.name;
        joinedHome.name(state.name);
      }
      // Where the home says this computer runs, kept on the grant for the
      // next time its agent is set up and its run starts.
      if (state.onHomeMac !== null && state.onHomeMac !== onHomeMac) {
        onHomeMac = state.onHomeMac;
        try {
          joinedHome.onHomeMac(state.onHomeMac);
        } catch (error) {
          log(`could not keep where the home says this computer runs: ${String(error)}`);
        }
      }
      // What the home allows this computer, kept for the window beside it.
      if (state.abilities) {
        try {
          joinedHome.ownAbilities(state.abilities);
        } catch (error) {
          // i18n-exempt: a log line, never shown
          log(`could not keep what the home allows this computer: ${String(error)}`);
        }
      }
      if (state.removed) {
        // Noted as not finished until the removal says what it could not remove.
        joinedHome.leave(
          { name: homeLabel(place, name), reason: "removed", at: (options.now ?? Date.now)() },
          options.cleanUp ? [] : undefined,
        );
        say(helperWords.removed(place, name));
        void end("removed");
        return;
      }
      const before = said;
      said = state;
      // Nobody can answer a sign-in running here now, or watch a browser.
      if (state.contact !== "in-reach" && before?.contact === "in-reach") {
        void signIns?.then((held) => held.host.dropped());
        void conversations?.then((held) => held.browsers?.dropped()).catch(() => undefined);
      }
      // The copy an update kept reached the home: the one it replaced goes
      // (docs/helper.md, "A copy that does not start"). A run that kept a
      // copy for the next, or is stopping, is not that copy: its trial stays.
      if (
        state.contact === "in-reach" &&
        before?.contact !== "in-reach" &&
        !updating &&
        !downloading &&
        !stopped
      ) {
        try {
          // A package restarted before its unit switched cannot accept the AppImage's trial.
          if (!packageKind() && endTrial(dataDir))
            log("this copy reached the home, so the previous copy went");
          // The home heard, at this hello, any copy this one went back from.
          forgetWentBack(dataDir);
        } catch (error) {
          log(`could not end the update's trial: ${String(error)}`);
        }
      }
      if (state.contact === "in-reach") homeSlept = false;
      if (state.contact !== before?.contact) {
        if (state.contact === "in-reach") say(helperWords.inReach(place, name));
        else if (state.contact === "lost") say(helperWords.outOfReach(place, name));
        else if (state.contact === "closed") say(helperWords.quit(place, name));
      }
      if (state.takesWork === false && before?.takesWork !== false)
        say(helperWords.noNewWork(place, name));
    },
  });
  // A conversation left on disk by an earlier run still has things to tell the home.
  if (placedTasks.list().length > 0) void holding().catch(() => undefined);
  // A sign-in kept here has an allowance to read, or a short-lived sign-in
  // where projects live to keep renewed, and the home to tell.
  if (existsSync(join(dataDir, "accounts", "registry.json")) || holdsForgeSignIn(dataDir))
    void signingIn().catch((error: unknown) =>
      log(`this computer's sign-ins did not load: ${String(error)}`),
    );
  // The captain's Take over, asked by this computer's window once confirmed
  // (docs/devices.md, "Taking over"): only while the home is out of reach.
  takeOver = new TakeOverHere({
    workDir: dataDir,
    own: async () => {
      const kept = joinedHome.read();
      return kept
        ? { deviceId: kept.grant.deviceId, name: await computerName().catch(() => "Computer") }
        : null;
    },
    homeNumber: () => joinedHome.homeNumber(),
    inReach: () => link.state().contact === "in-reach",
    arrive: (order) => homeMove.takeOver(order),
    filesOf: (move) => homeMove.filesOf(move),
    recover: (move) => homeMove.recover(move),
    copies: {
      inReach: () => peers.inReach(),
      ask: (deviceId, channel, args) => peers.ask(deviceId, channel, args),
    },
    started: (addresses, homeNumber) => {
      // This computer's own work dials the first mate here from now on, in
      // this run and the next.
      const [first] = addresses;
      const at = first ? homeDialAddress(first, options.interfaces) : null;
      if (at) {
        dialing = { ...dialing, at, also: [] };
        link.tookOver(at, homeNumber);
      }
      try {
        joinedHome.keepHomeNumber(homeNumber);
        if (at) joinedHome.dialAt(at);
      } catch (error) {
        log(`could not keep where this computer's first mate answers: ${String(error)}`);
      }
    },
    log,
    ...(options.now ? { now: options.now } : {}),
  });
  takeOver.start();
  void Promise.all([checkingRollback, policyOwner]).then(
    ([, owner]) => {
      if (stopped) return;
      policyReport = reportPolicy(owner, {
        say: (policy) => link.invoke("inf:work:policy", [policy]),
        heard: () =>
          !stopped &&
          link.state().contact === "in-reach" &&
          listsChange(link.state().homeChanges, MANAGED_POLICY),
      });
      link.start();
    },
    (error: unknown) => {
      // Without its policy this computer cannot tell what its administrator
      // turned off, so it does not reach its home; the log says why.
      // i18n-exempt: a line in that computer's own log, never shown
      log(`could not read this computer's administrator policy: ${String(error)}`);
    },
  );
  const unsubTailscale = options.tailscale?.subscribe((status) => {
    if (!stopped && link.state().contact === "in-reach") sayTailscale(status);
  });
  const tailscale = options.tailscale;
  const unfollowNetwork = tailscale
    ? followPrivateNetwork(privateNetwork, () => {
        if (!stopped && link.state().contact === "in-reach") sayTailscale(tailscale.status());
      })
    : undefined;
  return {
    ok: true,
    run: {
      state: () => link.state(),
      ended,
      stop: () => {
        unsubTailscale?.();
        unfollowNetwork?.();
        return end("stopped");
      },
      askCopy: (deviceId, channel, args) => peers.ask(deviceId, channel, args),
    },
  };
}

/**
 * A removal an earlier run could not finish (docs/helper.md, "Removed"): its
 * home let it go, so this run finishes it instead of dialing, and says what
 * is still left. Null when no removal waits here, `busy` while another
 * process holds the folder.
 */
export async function finishRemoval(options: {
  dataDir: string;
  say: (lines: readonly string[]) => void;
  cleanUp: () => Promise<CleanUpResult>;
}): Promise<CleanUpResult | "busy" | null> {
  const { dataDir, say } = options;
  const joinedHome = new JoinedHome(dataDir, () => {});
  if (joinedHome.read() || !joinedHome.unfinished()) return null;
  let release: () => void;
  try {
    release = lockFolder(dataDir);
  } catch (error) {
    if (!(error instanceof FolderBusyError)) throw error;
    say(helperWords.busy);
    return "busy";
  }
  try {
    // Read again under the lock: another run may have finished it, or a join begun.
    if (joinedHome.read() || !joinedHome.unfinished()) return null;
    const result = await options.cleanUp();
    say(
      helperWords.cleanedUp(
        result.kept,
        result.unreadable,
        result.unremoved,
        result.claude ? { claude: result.claude } : {},
      ),
    );
    return result;
  } finally {
    release();
  }
}

/** What this user has joined, in words, without dialing or taking the folder. */
export function helperStatus(
  dataDir: string,
  options: {
    interfaces?: () => NodeJS.Dict<NetworkInterfaceInfo[]>;
    formatTime?: (ms: number) => string;
  } = {},
): readonly string[] {
  const joinedHome = new JoinedHome(dataDir, () => {});
  const joined = joinedHome.read();
  if (!joined && joinedHome.savedByNewer()) return [m.devicesWorkSavedByNewer()];
  if (!joined) {
    const left = joinedHome.left();
    return left
      ? leftWords(dataDir, left.name, joinedHome.unfinished(), left.reason)
      : helperWords.notJoined;
  }
  const format = options.formatTime ?? ((ms: number) => formatDateTime(ms));
  const copy = readStandbyState(dataDir);
  const running = folderHolder(dataDir) !== null;
  return [
    ...helperWords.status(
      homePlace(joined.grant, options.interfaces),
      joined.name,
      joined.grant.at,
      format(joined.joinedAt),
      running,
    ),
    ...(copy.stream && copy.at !== null ? [helperWords.standby(format(copy.at))] : []),
    // Whether its run reaches each other copy now, as the run last saw it.
    ...(running
      ? readCopyPeers(dataDir).map((peer) => helperWords.copyPeer(peer.name, peer.state))
      : []),
  ];
}

/**
 * What a removal left, in words: the Claude logins Firstmate made here, whose
 * records the note keeps beside the paths for the work's own run, said as
 * that and never as a path.
 */
function leftWords(
  dataDir: string,
  name: string,
  unfinished: readonly string[] | null,
  reason: Parameters<typeof helperWords.left>[2],
): readonly string[] {
  const record = join(dataDir, LEFT_CLAUDE_ACCOUNTS);
  const paths = unfinished?.filter((path) => path !== record) ?? null;
  return helperWords.left(name, paths, reason, paths?.length !== unfinished?.length);
}

/** Notes about the work, kept in the folder's own log; Terminal never shows them. */
export function workLog(dataDir: string): (line: string) => void {
  return (line) => {
    try {
      appendFileSync(join(dataDir, "work.log"), `${new Date().toISOString()} ${line}\n`, {
        mode: 0o600,
      });
    } catch {
      // A note that cannot be kept is not the work's failure.
    }
  };
}

/**
 * The grant a run dials with, and every address the folder's grant keeps
 * that it does not: an address this Mac's window reached the same home at
 * with its key and kept there while this run was out of reach too
 * (docs/view.md, "Out of reach: another address"), tried after the run's own
 * first address like any other it keeps, so the run finds it at its next try.
 */
export function withWindowKept(grant: DeviceGrant, kept: DeviceGrant | undefined): DeviceGrant {
  if (!kept || kept.deviceId !== grant.deviceId || kept.homeKey !== grant.homeKey) return grant;
  const known = new Set([grant.at, ...(grant.also ?? [])]);
  const more = [kept.at, ...(kept.also ?? [])].filter((at) => !known.has(at));
  if (more.length === 0) return grant;
  return { ...grant, also: [...more, ...(grant.also ?? [])].slice(0, PAIRING_LINK_ALSO_MAX) };
}

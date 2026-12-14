import { appendFileSync, existsSync } from "node:fs";
import { homedir, type NetworkInterfaceInfo } from "node:os";
import { dirname, join } from "node:path";
import { CONNECTION_PORT } from "@shared/connection";
import { COMPUTER } from "@shared/deviceNames";
import { type DeviceGrant, PAIRING_LINK_ALSO_MAX } from "@shared/devices";
import { isFileOrderChannel } from "@shared/files";
import { isHomeMoveOrderChannel } from "@shared/homeMove";
import { formatDateTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { KEPT_FILES_ORDER } from "@shared/keptFiles";
import { KEPT_JOB_ORDER } from "@shared/keptJobs";
import { LEFT_BEHIND_ORDER, leftBehindOrders } from "@shared/leftoverPrograms";
import { LOAD_ORDER } from "@shared/load";
import { UNKNOWN_VERSION } from "@shared/localYes";
import { type ManagedPolicy, UNMANAGED } from "@shared/managedPolicy";
import { PLACEMENT_FACTS_ORDER } from "@shared/placement";
import { runAntigravityMultiAccount, runComingSoonProviders } from "@shared/providers";
import { someRemoteAllowed } from "@shared/remoteAccess";
import {
  DISK_ORDER,
  FSEVENTSD_AUTO_OFF_ORDER,
  FSEVENTSD_RESTART_ORDER,
  RESOURCE_ORDER,
  resourceOrders,
} from "@shared/resources";
import { isSignInOrderChannel } from "@shared/signIns";
import {
  HOME_GOODBYE_LIVE,
  isStandbyOrderChannel,
  STANDBY_DROP_ORDER,
  STANDBY_LOCK_ORDER,
} from "@shared/standby";
import { COPY_LINK_PORT, isStandbyPeersOrderChannel } from "@shared/standbyPeers";
import {
  STANDBY_PHONE_OFFER,
  STANDBY_PHONE_TAKE_OVER,
  standbyPhoneOrders,
} from "@shared/standbyPhone";
import {
  isTailscaleOrderChannel,
  type TailscaleStatus,
  tailscaleOrders,
  tailscaleTargetsOf,
} from "@shared/tailscale";
import { TERMINAL_STEP_ORDER, terminalStepOrders } from "@shared/terminalStep";
import { worktreesDirOf } from "@shared/work";
import { browserOrders, isBrowserOrderChannel } from "@shared/workBrowsers";
import {
  downloadOrders,
  packageCopyCheck,
  WORK_DOWNLOAD_ORDER,
  WORK_PACKAGE_COPY_CHECK,
  WORK_PACKAGE_ORDER,
  WORK_PROGRESS_ORDER,
  WORK_RESTART_ORDER,
  WORK_SOURCE_ORDER,
  WORK_UPDATE_ORDER,
} from "@shared/workUpdate";
import { defaultClaudeConfigDir } from "../claude/claudeQuota";
import { offeredAddresses } from "../connection/addresses";
import { contractChange, listsChange } from "../connection/contractChanges";
import { computerName } from "../devices/computerName";
import { dialHome } from "../devices/dial";
import { ownFirewallLook } from "../devices/firewall";
import { HomeLink, type HomeLinkState } from "../devices/homeLink";
import { JoinedHome } from "../devices/joinedHome";
import { FileReach, protectedPlaces } from "../files/fileReach";
import { HOME_ARRIVING_DIR, IncomingHomeMove } from "../homeMove/arriving";
import { takeSignInsLeftHere } from "../homeMove/leavingSignIns";
import {
  answerDial,
  pinnedReach,
  pinnedReachThrough,
  REACH_DIAL_MS,
  ReachListener,
} from "../homeMove/reach";
import { hostEnv } from "../hostEnv";
import { diskPausesAt } from "../placed/diskPauses";
import { readAutoRestart, withAutomatic } from "../placed/fseventsdAutoRestart";
import { fseventsdFixture, fseventsdSampler, readFseventsd } from "../placed/fseventsdReading";
import {
  type FseventsdRun,
  requestAutoRestartOff,
  requestFseventsdRestart,
} from "../placed/fseventsdRestart";
import { workLoadLine } from "../placed/loadLine";
import { answerPlacementFacts } from "../placed/placementFacts";
import { readProcessPass } from "../placed/processResources";
import { ResourceSampler } from "../placed/resourceSampler";
import { hostPlatform } from "../platform";
import { gateHomeOrder } from "../policy/localYesOrders";
import { createManagedPolicy } from "../policy/managedPolicy";
import { POLICY_ADDRESS_FOLDER, policyUserAgent } from "../policy/policyAddress";
import { policyForHome, reportPolicy } from "../policy/reportPolicy";
import { restClock } from "../restClock";
import { beginRunNote } from "../runNote";
import { CopyAccess } from "../standby/copyAccess";
import { readStandbyState, StandbyKeeper } from "../standby/keeper";
import { StandbyLockKeeper } from "../standby/lock";
import { readCopyPeers, StandbyPeers } from "../standby/peers";
import { askTakeOver, phoneOffer, TakeOverHere, writeHomeReach } from "../standby/takeOver";
import { readStandIns } from "../standIns";
import { FIRSTMATE_USAGE_TASK_ID } from "../storage/usageStore";
import {
  followPrivateNetwork,
  holdsPrivateNetwork,
  standInPrivateNetwork,
  tailscaleReport,
} from "../tailscale/privateNetwork";
import { runKeptJobHere } from "../tasks/keptRunning";
import { leftBehindHere } from "../tasks/leftoverPrograms";
import { keptRoot } from "../tasks/taskStops";
import { runInTerminal } from "../terminalStep/opener";
import { readAutomaticStartup, retireStrays, separateMac } from "./background";
import { type CleanUpResult, LEFT_CLAUDE_ACCOUNTS, signOutLeftClaude } from "./cleanUp";
import type { Conversations } from "./conversations";
import { configureComputerGit, holdsForgeSignIn } from "./forges";
import { HandOverEnd } from "./handOverEnd";
import { homePlace, workKindsOf } from "./homePlace";
import { homeDialAddress } from "./join";
import { FolderBusyError, folderHolder, lockFolder } from "./lock";
import { handedOverMoves, workHomeMoves } from "./movedHomeWork";
import { giveWayBackToPackage } from "./packageCopy";
import { PlacedTasks } from "./placedTasks";
import { homeDialOptions } from "./route";
import {
  HELPER_LET_GO_MS,
  type HelperEnded,
  type HelperRun,
  type StartHelperOptions,
  type StartHelperOutcome,
} from "./runOptions";
import { startHelperUpdates } from "./runUpdates";
import type { HeldSignIns } from "./signIns";
import { endTrial, forgetWentBack, readWentBack } from "./updateTrial";
import { helperWords, homeLabel } from "./words";
import { startWorkLocalYes } from "./workLocalYes";

export {
  HELPER_LET_GO_MS,
  type HelperEnded,
  type HelperRun,
  type StartHelperOptions,
  type StartHelperOutcome,
};

/** A home that reads a computer's administrator policy (`managed-policy.md`). */
const MANAGED_POLICY = contractChange("managed-policy");
/**
 * How long a hand-over to the first mate arriving here waits for each
 * conversation's turn to stop where nothing is lost before it is cut
 * (docs/devices.md, "The work already there").
 */
const HAND_OVER_SAVE_MS = 2 * 60 * 1000;
// i18n-exempt: refused to the old home, which logs it
const HANDED_OVER_WORDS = "This computer's work went to the first mate that runs on it now.";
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
  // The sign-ins a first mate that moved away from here left, before any loads (docs/devices.md, "The computer it leaves").
  // One that throws is taken back from its journal at the next start; the
  // work run starts with its own sign-ins meanwhile.
  try {
    takeSignInsLeftHere({ workDir: dataDir, homeKey: joined.grant.homeKey, log });
  } catch (error) {
    // i18n-exempt: a line of the work log, never shown
    log(`the sign-ins a first mate left here stay where they are: ${String(error)}`);
  }
  // With the folder held, an agent or copy a move left behind goes.
  if (options.background)
    void retireStrays(options.background.context).catch((error) =>
      log(`could not take away what a move left: ${String(error)}`),
    );
  let place = homePlace(joined.grant, options.interfaces);
  const updates = startHelperUpdates({
    options,
    dataDir,
    log,
    say,
    place: () => place,
    name: () => name,
    onHomeMac: () => onHomeMac,
    dialing: () => dialing,
    linkState: () => link.state(),
    remoteSignal: () => remoteSignal,
    stopped: () => stopped,
    endAfterAnswer: (how) => endAfterAnswer(how),
    policy: () => policyOwner,
  });
  const { checkingRollback, packageKind, canKeepCopy } = updates;
  const packaged = options.packaged ?? false;
  const {
    placedClaudePolicy,
    managedClaudeSettings: managedSettings,
    policyDir,
    isolatedResources,
    fseventsdFixture: fileEventsFixture,
    fseventsdFixturePrompt: fileEventsFixturePrompt,
    comingSoonRuns,
    antigravityMultiAccount,
    terminalOpener,
  } = readStandIns(packaged, process.env);
  if (comingSoonRuns) runComingSoonProviders(true);
  if (antigravityMultiAccount) runAntigravityMultiAccount(true);
  const fileEventsRun: FseventsdRun = {
    isolated: isolatedResources === true,
    fixture: fileEventsFixture,
    fixturePrompt: fileEventsFixturePrompt,
  };
  // This computer's administrator policy, read whole before the link to the
  // home starts (below), and said to the home as it reaches it and on each
  // change (docs/managed-policy.md, "On every computer").
  const policyOwner = options.managedPolicy
    ? Promise.resolve(options.managedPolicy)
    : createManagedPolicy({
        standIns: { policyDir },
        address: {
          folder: join(dataDir, POLICY_ADDRESS_FOLDER),
          userAgent: policyUserAgent(options.appVersion),
        },
      });
  options.managedPolicy?.startKeepingAddressCopies();
  let stopFollowingPolicy: (() => void) | undefined;
  let remoteSignal: AbortSignal = AbortSignal.abort();
  let policyReport: ReturnType<typeof reportPolicy> | undefined;
  // This computer's own errors and heartbeat go to its own administrator's
  // managed Claude Code setup once its policy is read, while the home sends
  // every task's usage (docs/usage-report.md, "Errors, the heartbeat and
  // kept batches").
  let heldPolicy: ManagedPolicy = UNMANAGED;
  // Each task's key as its home opened it here, once the conversations
  // have loaded (below); none before, as a computer given no work has none.
  let taskKeyOf = (_task: string): string | null => null;
  // The yes at this computer: its home's orders wait for its person while its own policy asks.
  const {
    yes: localYes,
    shellGroups,
    stop: stopLocalYes,
  } = startWorkLocalYes({
    dataDir,
    required: () => heldPolicy.effective.requireLocalApproval === true,
    ...(options.now ? { now: options.now } : {}),
    ...(options.notifications?.ask ? { ask: options.notifications.ask } : {}),
    home: () => ({
      deviceId: joined.grant.homeKey,
      name: link.state().name ?? name ?? COMPUTER.One,
    }),
    version: options.appVersion,
    log,
  });
  const orgTelemetry = options.orgTelemetry?.({
    dataDir,
    version: options.appVersion ?? "0.0.0",
    computer: "work",
    policy: () => heldPolicy,
    lastRunEndedUnexpectedly: runNote.endedUnexpectedly,
    roleOf: (owner) => (owner === FIRSTMATE_USAGE_TASK_ID ? "firstmate" : "crewmate"),
    // The task's record and its kind of work are the home's; its key comes with each open.
    workKindOf: () => null,
    taskKeyOf: (task) => taskKeyOf(task),
    managedSettings,
  }).telemetry;
  if (orgTelemetry) options.processesGone?.((gone) => orgTelemetry.processGone(gone));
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
    ...(options.resourceMemory
      ? { memory: () => options.resourceMemory?.({ lineHoldsRun: () => loadLine.active }) ?? null }
      : {}),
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
      tasks: () => placedTasks.open().map((task) => placedTasks.sampledFolders(task)),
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
  // Its work was handed to the first mate arriving here (docs/devices.md,
  // "The work already there"): nothing it handed over loads again here.
  let handedOver = false;
  // ...and once the first mate started on it, when this run ends.
  const handOverEnd = new HandOverEnd({
    workDir: dataDir,
    inReach: () => link.state().contact === "in-reach",
    end: () => void end("stopped"),
  });
  const signingIn = (): Promise<HeldSignIns> => {
    // A stop closes only what loaded before it; loaded after, the sign-ins
    // would write their folders back after the stop let go, even after a
    // removal took them away.
    if (stopped && !signIns) return Promise.reject(new Error("This computer is stopping."));
    if (handedOver && !signIns) return Promise.reject(new Error(HANDED_OVER_WORDS));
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
  const standbyLock = new StandbyLockKeeper(options.standbyLock, log);
  let takeOver: TakeOverHere | undefined;
  // A move's reach check listens with the key this computer joined with, whose pin the home keeps.
  const moveFirewall = options.homeFirewall ?? ownFirewallLook();
  const moveTailscale = options.tailscale;
  const moveReach = new ReachListener({
    own: () => ({ key: joined.grant.key, cert: joined.grant.cert }),
    addresses: ownAddresses,
    ...(moveTailscale
      ? {
          tailnet: (port, accept) => moveTailscale.listen(port, accept),
          tailnetTargets: () => {
            const status = moveTailscale.status();
            return status.enabled && status.state === "running"
              ? tailscaleTargetsOf(status.ips, status.dnsName, CONNECTION_PORT)
              : [];
          },
        }
      : {}),
    ...(moveFirewall ? { firewall: moveFirewall } : {}),
    log,
  });
  // The first mate itself, when its home moves here (docs/devices.md,
  // "Moving the first mate"): its record lands in the app's own data folder,
  // beside this work folder.
  const homeMove = new IncomingHomeMove({
    remoteAccessSignal: () => remoteSignal,
    homeData: dirname(dataDir),
    arrivingDir: join(dataDir, HOME_ARRIVING_DIR),
    homeDir: options.homeFolder ?? homedir(),
    claudeDir: options.homeFolder
      ? join(options.homeFolder, ".claude")
      : defaultClaudeConfigDir(hostEnv()),
    appVersion: options.appVersion ?? null,
    // Its built-in Tailscale addresses go after its own, as the first mate started here offers them.
    addresses: () => moveReach.offered(),
    reach: moveReach,
    dial: (ask, signal) =>
      answerDial(
        ask,
        options.homeMoveDial ?? pinnedReach,
        REACH_DIAL_MS,
        options.dialTailscale ? pinnedReachThrough(options.dialTailscale) : null,
        signal,
      ),
    background: Boolean(options.startHome),
    ...(options.homeMoveFree ? { free: options.homeMoveFree } : {}),
    ...(options.standbyLock ? { lock: options.standbyLock.custody } : {}),
    // Its own work goes to the first mate arriving here, so the computer is one device.
    handOver: {
      workDir: dataDir,
      deviceId: () => joined.grant.deviceId,
      stop: async () => {
        handedOver = true;
        const held = await conversations?.catch(() => undefined);
        if (held) {
          await held.host.saveForHandOver(HAND_OVER_SAVE_MS).catch((error: unknown) => {
            // i18n-exempt: a line of the work log, never shown
            log(`could not stop the conversations here safely: ${String(error)}`);
          });
          await held.close();
        }
        conversations = undefined;
        conversationsHeld = undefined;
        const signedIn = await signIns?.catch(() => undefined);
        if (signedIn) await signedIn.close();
        signIns = undefined;
      },
      resume: () => {
        handedOver = false;
        loadOwnWork();
      },
      finished: () => endHandedOver(),
    },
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
    if (handedOver && !conversations) return Promise.reject(new Error(HANDED_OVER_WORDS));
    conversations ??= Promise.all([leftSignedOut, policyOwner])
      .then(([, policy]) =>
        (
          options.conversations ??
          (async (start) => (await import("./conversations")).startConversations(start))
        )({
          dataDir,
          policy,
          tasks: placedTasks,
          ...(placedClaudePolicy ? { placedClaudePolicy } : {}),
          ...(orgTelemetry
            ? {
                watchFactories: (factories) => orgTelemetry.factories(factories),
                audit: orgTelemetry,
              }
            : {}),
          load: loadLine,
          leftBehind,
          shellGroups,
          ask: (channel, args, signal) => link.ask(channel, args, signal),
          // A browser's fact and pictures go once, while the home is in reach.
          tell: (channel, args) => link.invoke(channel, args),
          ...(options.browser
            ? {
                browser: {
                  ...options.browser,
                  version: options.appVersion ?? "0.0.0",
                  installedOnly: async () =>
                    (await policyOwner).current().effective.disableBuiltInBrowserEngine === true,
                  homeDevice: joined.grant.deviceId,
                },
              }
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
          // Read off an unpackaged app only, as Exa Free's address (`exaFreeUrl`).
          packaged,
        }),
      )
      .then((held) => {
        conversationsHeld = held;
        taskKeyOf = (task) => held.host.taskKeyOf(task);
        if (stopped) held.host.stopping();
        else if (link.state().contact === "in-reach") held.host.reached();
        return held;
      });
    return conversations;
  };
  const maintenance = new Set<Promise<unknown>>();
  const maintain = <T>(action: () => Promise<T>): Promise<T> => {
    const running = action().finally(() => maintenance.delete(running));
    maintenance.add(running);
    return running;
  };
  let maintainedAs: "updated" | "restarted" | undefined;
  const endAfterAnswer = (how: "updated" | "restarted") => {
    maintainedAs = how;
    setImmediate(() => void end(how));
  };
  let ending: Promise<void> | undefined;
  const end = (how: HelperEnded, managed = false): Promise<void> => {
    if (ending) return ending;
    stopped = true;
    // A stop asked for: what it cuts is a stop's cut, even past the let-go limit.
    runNote.end();
    // The home hears this computer leave before anything here lets go: it
    // stops reading it as in reach and placing work on it, and every request
    // still waiting on the home is refused. The conversations hear the stop
    // first, so they read those refusals as the stop's, not the home's.
    conversationsHeld?.host.stopping();
    link.close(remoteSignal.aborted);
    policyReport?.stop();
    stopFollowingPolicy?.();
    if (!options.managedPolicy)
      void policyOwner.then((owner) => owner.stop()).catch(() => undefined);
    orgTelemetry?.stop();
    stopLocalYes();
    clearInterval(alive);
    resources.dispose();
    takeOver?.dispose();
    moveReach.close();
    loadLine.dispose();
    peers.stop();
    void options.tailscale?.close(remoteSignal?.aborted);
    if (!managed) updates.abort();
    // Every conversation lets go and writes what it holds, and a download or
    // update stopped part way takes what it fetched away, before the folder
    // goes. A tool or program that ignores the stop is cut at the limit: the
    // process exits once this run ends, and the background starts it again.
    let limit: NodeJS.Timeout | undefined;
    const letGo = Promise.race([
      Promise.all([
        leftSignedOut,
        ...updates.pending(),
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
        if (!managed) return;
        // A policy cutoff retires the connection, not an admitted local step.
        // An ordinary stop must still finish if the destination never answers.
        await homeMove.drain();
        await Promise.allSettled([...maintenance]);
        how = maintainedAs ?? how;
      })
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
        await policyOwner.then(
          (owner) => owner.stopKeepingAddressCopies(),
          () => undefined,
        );
        release();
        // What an update that moved or rewrote the background leaves for last.
        const afterUpdate = updates.afterUpdate();
        if (how === "updated" && afterUpdate)
          await afterUpdate().catch((error) =>
            log(`could not finish what the update left for last: ${String(error)}`),
          );
        finish(how);
      });
    return ending;
  };

  /**
   * What this computer holds of its own loads: a conversation left on disk
   * by an earlier run still has things to tell the home, and a sign-in kept
   * here has an allowance to read, or a short-lived sign-in where projects
   * live to keep renewed, and the home to tell.
   */
  function loadOwnWork(): void {
    if (placedTasks.list().length > 0) void holding().catch(() => undefined);
    if (existsSync(join(dataDir, "accounts", "registry.json")) || holdsForgeSignIn(dataDir))
      void signingIn().catch((error: unknown) =>
        // i18n-exempt: a line of the work log, never shown
        log(`this computer's sign-ins did not load: ${String(error)}`),
      );
  }
  /**
   * The first mate started on the work this run handed over: it ends as
   * `HandOverEnd` says, removing nothing; with its grant set aside, its
   * background start does not start it again.
   */
  function endHandedOver(): void {
    handedOver = true;
    say(helperWords.handedOver);
    handOverEnd.finished();
  }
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
    systemPackage: updates.systemPackage,
    packageKind,
    canKeepCopy: updates.helloCanKeepCopy,
    updatesItself: updates.updatesItself,
    keepsOwnCopy: updates.keepsOwnCopy,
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
            ...(remoteSignal ? { signal: remoteSignal } : {}),
            ...(findHome && routesFor(grant) ? { find: () => findHome(remoteSignal) } : {}),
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
    ...handedOverMoves(
      workHomeMoves(joinedHome, options.homeAddresses, log, (local) => {
        dialing = local;
        place = homePlace(local, options.interfaces);
      }),
      () => handedOver,
    ),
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
      remoteSignal.throwIfAborted();
      if (stopped) throw new Error("This computer is stopping.");
      // Only the move's own orders, asked again, are answered once the work went to the first mate.
      if (handedOver && !isHomeMoveOrderChannel(channel)) throw new Error(HANDED_OVER_WORDS);
      // An order that drives this computer waits for its person's yes while its policy asks.
      gateHomeOrder(localYes, channel, {
        deviceId: joined.grant.homeKey,
        name: link.state().name ?? name ?? COMPUTER.One,
        versions: {
          from: options.appVersion ?? UNKNOWN_VERSION,
          to: link.state().homeAppVersion ?? UNKNOWN_VERSION,
        },
      });
      // Its home is still there: a saved update's wait for it starts over.
      void conversations?.then((held) => held.host.homeAsked()).catch(() => undefined);
      if (channel === WORK_PACKAGE_COPY_CHECK) {
        packageCopyCheck.request.parse(args);
        return canKeepCopy();
      }
      if (channel === WORK_UPDATE_ORDER) return maintain(() => updates.update(args));
      if (channel === WORK_RESTART_ORDER) return maintain(() => updates.restart(args));
      if (channel === WORK_DOWNLOAD_ORDER) return maintain(() => updates.download(args));
      if (channel === WORK_SOURCE_ORDER) return maintain(() => updates.sourceBuild(args));
      if (channel === WORK_PACKAGE_ORDER) return maintain(() => updates.packageInstall(args));
      if (channel === WORK_PROGRESS_ORDER) {
        downloadOrders[WORK_PROGRESS_ORDER].request.parse(args);
        return updates.progress();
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
      // A step the captain pressed Run in Terminal for, in a window in front of this computer.
      if (channel === TERMINAL_STEP_ORDER) {
        const [run] = terminalStepOrders[TERMINAL_STEP_ORDER].request.parse(args);
        return runInTerminal(run, {
          platform: hostPlatform(),
          ...(terminalOpener ? { standIn: terminalOpener } : {}),
        });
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
          remoteSignal?.throwIfAborted();
          const [{ enabled }] = tailscaleOrders[channel].request.parse(args);
          return options.tailscale.setEnabled(enabled);
        }
        tailscaleOrders[channel].request.parse(args);
        return options.tailscale.logout();
      }
      if (isFileOrderChannel(channel)) return files.answer(channel, args);
      if (isBrowserOrderChannel(channel)) {
        const held = await holding();
        if (channel === "inf:task-browser:policy" && !held.browsers) {
          browserOrders[channel].request.parse(args);
          return { ok: true };
        }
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
      // A run that handed its work over is no device of any home: the old
      // home dropping it, or the new one not knowing it, removes nothing here.
      if (handedOver) {
        if (state.removed || state.contact !== "in-reach") handOverEnd.letGo();
        return;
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
        !updates.isUpdatingOrDownloading() &&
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
        // A copy kept before its launcher could go back to its package gets that way now.
        if (!packageKind() && options.background)
          void giveWayBackToPackage(options.background, options.packageProgram).then(
            (given) => {
              if (!given) return;
              // i18n-exempt: a log line, never shown
              log("this kept copy can now go back to its package if it loses its sandbox");
            },
            // i18n-exempt: a log line, never shown
            (error) => log(`could not give the kept copy its way back: ${String(error)}`),
          );
      }
      if (state.contact === "in-reach") homeSlept = false;
      if (state.contact !== before?.contact) {
        try {
          writeHomeReach(dataDir, state.contact === "in-reach");
        } catch (error) {
          // i18n-exempt: a log line, never shown
          log(`could not keep whether the home is in reach: ${String(error)}`);
        }
        if (state.contact === "in-reach") say(helperWords.inReach(place, name));
        else if (state.contact === "lost") say(helperWords.outOfReach(place, name));
        else if (state.contact === "closed") say(helperWords.quit(place, name));
      }
      if (state.takesWork === false && before?.takesWork !== false)
        say(helperWords.noNewWork(place, name));
    },
  });
  // A hand-over a restart cut short is taken back before anything loads, or
  // holds this run's own work while the first mate may run on it.
  if (homeMove.holdsHandOver()) handedOver = true;
  else loadOwnWork();
  // The captain's Take over, asked by this computer's window once confirmed
  // (docs/devices.md, "Taking over"): only while the home is out of reach.
  takeOver = new TakeOverHere({
    remoteAccessSignal: () => remoteSignal,
    workDir: dataDir,
    own: async () => {
      const kept = joinedHome.read();
      return kept
        ? { deviceId: kept.grant.deviceId, name: await computerName().catch(() => "Computer") }
        : null;
    },
    homeNumber: () => joinedHome.homeNumber(),
    inReach: () => link.state().contact === "in-reach",
    firstMateHere: () => homeMove.firstMateRunning(),
    arrive: (order) => handOverEnd.takeOver(() => homeMove.takeOver(order)),
    filesOf: (move) => homeMove.filesOf(move),
    recover: (move, signal) => homeMove.recover(move, signal),
    copies: {
      inReach: () => peers.inReach(),
      ask: (deviceId, channel, args) => peers.ask(deviceId, channel, args),
    },
    started: (addresses, homeNumber) => {
      // Its work went to the first mate, so nothing here dials it, and the
      // run ends once the takeover's answer, written next, is on disk.
      if (handedOver) {
        handOverEnd.takeOverStarted();
        return;
      }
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
  // A move that handed the work over before a restart cut its last step short.
  homeMove.finishHandOvers();
  void Promise.all([checkingRollback, policyOwner]).then(
    ([, owner]) => {
      if (stopped) return;
      const followAccess = () => {
        heldPolicy = owner.current();
        const kinds = workKindsOf(joinedHome.read()?.grant, options.interfaces);
        localYes.policyChanged();
        if (someRemoteAllowed(heldPolicy.effective, kinds)) return false;
        void end("stopped", true);
        return true;
      };
      remoteSignal = owner.remoteAccessSignal(
        workKindsOf(joinedHome.read()?.grant, options.interfaces),
      );
      stopFollowingPolicy = owner.subscribe(followAccess);
      if (followAccess()) return;
      peers.start();
      takeOver?.start();
      void options.tailscale?.startIfEnabled();
      void orgTelemetry?.start();
      policyReport = reportPolicy(owner, {
        say: (policy) =>
          link.invoke("inf:work:policy", [policyForHome(link.state().homeChanges, policy)]),
        heard: () =>
          !stopped &&
          link.state().contact === "in-reach" &&
          listsChange(link.state().homeChanges, MANAGED_POLICY),
      });
      link.start(remoteSignal);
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

import { existsSync, renameSync, statSync } from "node:fs";
import { speaksChangePresentations, speaksKnowledge, speaksSeed } from "@shared/contractFeatures";
import { COMPUTER, PLACE_SAID } from "@shared/deviceNames";
import { type ComputerReach, type ListedDevice, ownPlaceWord } from "@shared/devices";
import type { FmEvent } from "@shared/events";
import { said, saidLine } from "@shared/i18n/said";
import type { InvokeRequest, InvokeResponse, WorkInvokeChannel } from "@shared/ipc";
import type { KeptFilesKeep } from "@shared/keptFiles";
import { type ComputerSignIns, signInPlace } from "@shared/signIns";
import {
  type PlacedRosterTask,
  placedTaskFolders,
  type WorkingCopyBase,
  type WorkOrderResponse,
  workOrders,
} from "@shared/work";
import type { CheckedOut, Unpushed } from "@shared/workCopies";
import { ANTIGRAVITY_ON_COMPUTERS } from "../antigravity/placedContract";
import type { WorkDeviceContact } from "../connection/connection";
import {
  type ContractChangeName,
  contractChange,
  listsChange,
} from "../connection/contractChanges";
import { frameRoom } from "../connection/orderFrame";
import { saveThereFor } from "../devices/saveThere";
import type { OutsideDue, PlacedOutsideVisit } from "../integrations";
import type { SaveThere } from "../orchestrator/crewUpdates";
import { type AppPaths, crewmatePlacedDir, crewmateSessionsDir } from "../paths";
import { errorText } from "../personal/errorText";
import type { ServedPool } from "../routing/computerPool";
import type { PersonalVersion } from "../session/personalSet";
import type {
  ControlProfile,
  ModelSession,
  SessionBackend,
  SessionFactories,
  SessionFactory,
  SessionSpec,
} from "../session/session";
import type { TaskRecord, TaskRetentionFields } from "../storage/taskRecords";
import { type KeptJobs, keptJobsAt } from "../tasks/keptJobs";
import { TaskService } from "../tasks/taskService";
import type { DependencyInstall } from "../workspace/workspaceService";
import {
  type AnsweredWait,
  type CrewMachines,
  type PlacedBrowserSink,
  type PlacedHost,
  REATTACH_ONLY_OPEN,
} from "./crewMachines";
import { type HomePersonal, PersonalSync } from "./personalSync";
import { accountKey, PlacedAccounts, type PlacedAccountsOptions } from "./placedAccounts";
import type { CallbackReach } from "./placedCallbacks";
import { PlacedCloses } from "./placedCloses";
import { PlacedCopies, type PlacedCopiesOptions, type PlacedCopy } from "./placedCopies";
import { PlacedLedger } from "./placedLedger";
import { PlacedOpens } from "./placedOpens";
import { deleteOutside, type OutsideReach } from "./placedOutside";
import { PlacedRequests } from "./placedRequests";
import { type PlacedSession, working } from "./placedSession";
import {
  awaitRoster,
  type Device,
  heldSession,
  loadPlaced,
  newDevice,
  type Placed,
  recordedOn,
} from "./placedState";
import type { PlacedWork } from "./placedWork";
import { RecordCopy } from "./recordCopy";
import { sendSourceFile } from "./sourceFiles";
import type { WorkDevices } from "./workDevices";

/**
 * The home's side of a crewmate's conversation held on a computer that runs
 * work (docs/helper.md, "Holding a conversation"; src/shared/work.ts).
 *
 * - **Factories.** One `SessionFactory` per backend for each such computer
 *   (`factories(deviceId)`), presenting the backend it runs there, so no
 *   third backend exists. Each opens a `PlacedSession`: the conversation
 *   runs there, with the crewmate's tools, and this Mac drives it by orders.
 * - **Work requests.** What the computer asks about a task it holds for this
 *   home (`answer`): each tool callback is done here exactly as for a
 *   crewmate of this Mac, by the callbacks its session was opened with, and
 *   its answer is kept in `crewmates/<task>/placed/calls.jsonl` before it is
 *   returned, so a callback asked again after a drop is answered from there.
 *   The numbered events are taken in order once each, and the newest the
 *   home keeps for good is saved in `crewmates/<task>/placed/state.json` at
 *   every model turn's end. A request about a task this Mac does not record
 *   on that computer is refused.
 * - **Lost contact.** A task's computer out of reach, or back and not yet
 *   caught up, holds the task (`ready`): its lane waits and nothing calls it
 *   stuck. Once back, the computer's roster is read: a turn it runs that
 *   this Mac does not follow - after a restart here - is adopted, a closed
 *   record's conversation is closed there, and orders it could not be asked
 *   go now under their own ids. The feed says when a computer has been out
 *   of reach for a minute and when its work caught up.
 *
 * Nothing here reaches a computer before the shell attaches the connection
 * (`WorkDevices`). What the crew reads of it is `CrewMachines`
 * (`crewMachines.ts`); the work requests are answered in `placedRequests.ts`,
 * the callbacks among them in `placedCallbacks.ts`, kept in `placedLedger.ts`,
 * the record copied home in `recordCopy.ts`, and the computer's own accounts
 * read in `placedAccounts.ts`. What it keeps of each computer and task is
 * `placedState.ts`, its opens there are asked in `placedOpens.ts`, the spec
 * an open asks is `placedSpecs.ts`, its close orders go through
 * `placedCloses.ts`, and words from outside are cleared there in
 * `placedOutside.ts`.
 */

/** Uses of this Mac's Secrets whose programs run on that computer (`secret-uses-elsewhere.md`). */
const SECRET_USES_ELSEWHERE = contractChange("secret-uses-elsewhere");
/** Asks to keep a secret raised on this Mac for a task there (`secret-asks-elsewhere.md`). */
const SECRET_ASKS_ELSEWHERE = contractChange("secret-asks-elsewhere");
/** Brings from another tool on that computer, kept by this Mac's Secrets (`secret-brings-elsewhere.md`). */
const SECRET_BRINGS_ELSEWHERE = contractChange("secret-brings-elsewhere");

/** Jobs the captain asked to keep running past a close (`kept-jobs.md`). */
const KEPT_JOBS = contractChange("kept-jobs");

/** How long a computer with work is out of reach before the feed says so. */
const OUT_OF_REACH_LINE_MS = 60_000;
export type PlacedSessionsOptions = {
  /**
   * Waited on before a computer is told what was kept, which it then
   * forgets (docs/devices.md, "Before an act that cannot be undone").
   */
  beforeKept?: () => Promise<void>;
  tasks: TaskService;
  paths: AppPaths;
  devices: WorkDevices;
  /**
   * Whether a computer on the list runs as another user on this Mac
   * (`DevicePairing.onThisMac`): its crewmates keep no job, which would run
   * as that user. Absent, none may keep one.
   */
  onThisMac?: (deviceId: string) => boolean;
  /**
   * Whether this Mac reaches a computer on the list with the captain's own
   * SSH key: added by its address, and not one where Infinitary let only its
   * own key in.
   */
  reachedByCaptainKey?: (deviceId: string) => boolean;
  /** The home's record of kept jobs, at `<userData>/kept` when absent (docs/leftover-programs.md). */
  keptJobs?: KeptJobs;
  /** Each backend's control plane on this Mac, which it presents from there. */
  profiles: { pi: ControlProfile; claude?: ControlProfile; antigravity?: ControlProfile };
  /** A paired computer's name, as Devices lists it. */
  deviceName: (deviceId: string) => string | undefined;
  /** A paired computer as the list shows it (`ownNameOf`, `ownWordOf`, `takesNewWork`). */
  deviceView?: (deviceId: string) => ListedDevice | undefined;
  /** The computers that run work on the list, by device id; absent, none. */
  computers?: () => readonly string[];
  /** How the home's words place a paired computer (`devicePlace`); absent, by its name alone. */
  devicePlace?: (deviceId: string) => ReturnType<typeof signInPlace>;
  projectName: (repoId: string) => string | undefined;
  /**
   * The home's repository for a task's work: its project's, or this Mac's
   * own local workspace for a task with none. A placed task's branch and
   * kept work are brought into it (`PlacedCopies`).
   */
  homeRepo?: (repoId: string | null) => Promise<string | undefined>;
  /** Fetches a home repository's default branch before starting work crosses (`PlacedCopies`). */
  refreshDefaultBranch?: (repoDir: string) => Promise<unknown>;
  /** Words refusing a branch whose project's folder here is missing (`PlacedCopies`, INF-572). */
  folderMissing?: (repoId: string, taskId: string) => string;
  /** A project's saved address, cloned from while its folder here is missing (`PlacedCopies`). */
  projectOrigin?: (repoId: string) => string | null | undefined;
  workingBranch?: PlacedCopiesOptions["workingBranch"];
  /** Every project's id, to find the one a leftover working copy there was cloned from. */
  projects?: () => readonly string[];
  /**
   * Asks a computer its sign-ins again and resolves once it answered or
   * could not (`DeviceSignIns.refresh`): before a turn there that met a
   * cut-off ends here, so the turn ends held.
   */
  refreshSignIns?: (deviceId: string) => Promise<boolean>;
  /**
   * Whether Firstmate on a computer runs work for another Firstmate now, as
   * this Mac's own SSH connection to it found (`runsForAnotherFirstmate`):
   * its work never catches up here, and removing it here stops that work.
   * Absent, none does.
   */
  runsForAnotherFirstmate?: (deviceId: string) => boolean;
  /** Reach (`reachFrom`) and a followed update (`Computers.updatingOf`): the minute's line waits on either. */
  reachOf?: (deviceId: string) => ComputerReach;
  updatingOf?: (deviceId: string) => boolean;
  /**
   * Where what a task's browser on a computer tells this Mac goes
   * (docs/task-browser.md, "On another computer"): its fact, its pictures
   * and what it has this Mac do once. Read when it arrives, since the
   * browsers are composed after the conversations; absent, nothing there
   * is heard.
   */
  browsers?: () => PlacedBrowserSink | undefined;
  /**
   * A computer went out of reach, came back, or caught up: whether its
   * tasks wait on it moved, which their Tasks rows say (`TaskView.place`).
   */
  reachMoved?: () => void;
  broadcastEvent: (event: FmEvent) => void;
  now: () => number;
  /** One-shot copy delay; answers its own cancel. Tests drive it with the same clock as now. */
  schedule?: (ms: number, run: () => void) => () => void;
  log?: (line: string) => void;
  /**
   * The home's personal instructions and skills, kept on each computer when
   * the switch is on (`PersonalSync`); absent, none is sent.
   */
  personal?: HomePersonal;
  /**
   * The administrator's policy for work on a computer, the strictest of the
   * home's and its own (docs/managed-policy.md); absent, nothing is off.
   */
  policyOf?: (deviceId: string) => import("@shared/managedPolicy").EffectivePolicy;
} & Pick<PlacedAccountsOptions, "signIns" | "saidSignIns" | "catalogModels" | "selectors">;

const rosterSchema = workOrders["inf:session:roster"].response;

/** How long a check of whether a computer answers waits for its roster (`answers`). */
const ROSTER_ANSWER_WAIT = 10_000;

export class PlacedSessions implements PlacedWork, CrewMachines {
  /** The tasks' working copies on those computers (docs/helper.md, "Its working copies"). */
  readonly copies: PlacedCopies;
  private readonly devices = new Map<string, Device>();
  private readonly placed = new Map<string, Placed>();
  private readonly closing = new Set<Promise<void>>();
  /** Each contact's read of what its computer holds, while it runs (`settled`). */
  private readonly reaching = new Set<Promise<void>>();
  private readonly stopTaskChanges: () => void;
  private readonly stopContacts: () => void;
  private stoppingCopies: Promise<void> | undefined;
  private host: PlacedHost | undefined;
  private readonly startedAt: number;
  private readonly log: (line: string) => void;
  /** The computers' own sign-ins and accounts, as each last said. */
  private readonly accounts: PlacedAccounts;
  /** What answering a callback reads of this side. */
  private readonly callbackReach: CallbackReach;
  /** What clearing words from outside reads of this side (`placedOutside.ts`). */
  private readonly outsideReach: OutsideReach;
  /** The home's record of the jobs closes kept running, here and there (`KeptJobs`). */
  readonly keptJobs: KeptJobs;
  /** The close orders it sends those computers (`placedCloses.ts`). */
  private readonly closes: PlacedCloses;
  /** The home's personal set on each computer (docs/personal-resources.md). */
  private readonly personal: PersonalSync | undefined;
  /** The opens it asks there (`placedOpens.ts`). */
  private readonly opens: PlacedOpens;
  /** The work requests it answers (`placedRequests.ts`). */
  private readonly requests: PlacedRequests;

  constructor(private readonly options: PlacedSessionsOptions) {
    this.startedAt = options.now();
    this.keptJobs = options.keptJobs ?? keptJobsAt(options.paths.crewmatesDir, options.now);
    this.log = options.log ?? ((line) => console.warn(`[placed] ${line}`));
    this.closes = new PlacedCloses({
      tasks: options.tasks,
      devices: options.devices,
      keptJobs: this.keptJobs,
      listsStops: (deviceId) => this.listsStops(deviceId),
      log: this.log,
    });
    this.copies = new PlacedCopies({
      tasks: options.tasks,
      devices: options.devices,
      paths: options.paths,
      homeRepo: options.homeRepo ?? (async () => undefined),
      refreshDefaultBranch: options.refreshDefaultBranch,
      folderMissing: options.folderMissing,
      projectOrigin: options.projectOrigin,
      workingBranch: options.workingBranch,
      projects: options.projects ?? (() => []),
      deviceName: (deviceId) => this.nameOf(deviceId),
      projectName: options.projectName,
      broadcastEvent: options.broadcastEvent,
      now: options.now,
      log: this.log,
      closeThere: (deviceId, task, orderId) => this.closes.closeThere(deviceId, task, orderId),
      awayCopyKept: (taskId) => this.host?.awayCopyKept?.(taskId),
      workHome: (taskId) => this.host?.workHome?.(taskId),
      copyRecordThere: (deviceId, task) => this.copyRecordThere(deviceId, task),
      heldThere: async (deviceId) =>
        (await this.readRoster(deviceId)).tasks.map((entry) => entry.task),
      copyFolder: (deviceId, task) => this.copyFolder(deviceId, task),
    });
    this.accounts = new PlacedAccounts({
      ...options,
      placeOf: (deviceId) => this.placeOf(deviceId),
    });
    this.personal = options.personal
      ? new PersonalSync({
          devices: options.devices,
          personal: options.personal,
          log: this.log,
          ...(options.policyOf ? { policy: options.policyOf } : {}),
        })
      : undefined;
    options.personal?.onChange(() => void this.bringPersonal());
    this.callbackReach = {
      paths: options.paths,
      host: () => this.host,
      browsers: () => options.browsers?.(),
      takesSharedCards: (deviceId) => this.takesSharedCards(deviceId),
      takesCheckDeclarations: (deviceId) => this.takesCheckDeclarations(deviceId),
    };
    this.outsideReach = {
      devices: options.devices,
      now: () => this.options.now(),
      computers: () => this.computers(),
      nameOf: (deviceId) => this.nameOf(deviceId),
      takesOutsideFiles: (deviceId) => this.takesOutsideFiles(deviceId),
      listsChange: (deviceId, change) => this.listsChange(deviceId, change),
      refusedHeld: (taskId) => this.refusedHeld(taskId),
      refuseHeld: (taskId, refused) => this.refuseHeld(taskId, refused),
      host: () => this.host,
      load: (task, deviceId) => this.load(task, deviceId),
      reopen: (placed, session, deviceId) => this.opens.reopen(placed, session, deviceId),
    };
    this.opens = new PlacedOpens(options, {
      host: () => this.host,
      log: this.log,
      load: (task, deviceId) => this.load(task, deviceId),
      device: (deviceId) => this.device(deviceId),
      nameOf: (deviceId) => this.nameOf(deviceId),
      listsChange: (deviceId, change) => this.listsChange(deviceId, change),
      refuseHeld: (taskId, refused) => this.refuseHeld(taskId, refused),
      takes: this,
      personal: this.personal,
      copies: this.copies,
    });
    this.requests = new PlacedRequests(options, {
      callbackReach: this.callbackReach,
      host: () => this.host,
      log: this.log,
      load: (task, deviceId) => this.load(task, deviceId),
      device: (deviceId) => this.device(deviceId),
      nameOf: (deviceId) => this.nameOf(deviceId),
      release: (deviceId) => this.release(deviceId),
      settleSaid: (placed) => this.settleSaid(placed),
      reopenIfOwed: (placed) => this.reopenIfOwed(placed),
    });
    this.stopContacts = options.devices.onWorkDevice((contact) => this.contact(contact));
    // A record that closes closes its conversation there; one that goes - a start that failed,
    // a purge - leaves what it had there to the leftover rule (`PlacedCopies.retireLeftover`).
    this.stopTaskChanges = options.tasks.onChange((change) => {
      for (const taskId of change.taskIds) {
        this.closeIfClosed(taskId);
        this.removeAwayCopiesIfClosed(taskId);
      }
      if (change.removed.length > 0 || change.reset) this.sweepLeftovers();
    });
  }

  /** Stop taking new close and reconnect work, then finish the closes and copy queues already owed. */
  stopCopies(): Promise<void> {
    if (this.stoppingCopies) return this.stoppingCopies;
    this.stopTaskChanges();
    this.stopContacts();
    this.stoppingCopies = Promise.all(this.closing).then(() => this.copies.stop());
    return this.stoppingCopies;
  }

  /**
   * Resolves once each contact's read of what its computer holds has
   * finished, with everything that read awaits: for a test.
   */
  async settled(): Promise<void> {
    while (this.reaching.size > 0) await Promise.all(this.reaching);
  }

  /** The supervisor, once it exists. */
  serve(host: PlacedHost): void {
    this.host = host;
  }

  factories(machine: string): SessionFactories | undefined {
    const claude = this.factory(machine, "claude");
    const antigravity = this.listsChange(machine, ANTIGRAVITY_ON_COMPUTERS)
      ? this.factory(machine, "antigravity")
      : undefined;
    return {
      pi: this.factory(machine, "pi") as SessionFactory,
      ...(claude ? { claude } : {}),
      ...(antigravity ? { antigravity } : {}),
    };
  }

  folders(machine: string, taskId: string): ReturnType<typeof placedTaskFolders> | undefined {
    const roster = this.devices.get(machine)?.roster;
    return roster ? placedTaskFolders(roster.tasksDir, taskId, roster.worktreesDir) : undefined;
  }

  /**
   * A task's working copy there, only where that computer's roster names a
   * folder for its working copies, which it makes each one in by the task's
   * id (`WorkingCopies`); a computer that keeps none has no such folder.
   */
  copyFolder(machine: string, taskId: string): string | undefined {
    const roster = this.devices.get(machine)?.roster;
    return roster?.worktreesDir ? this.folders(machine, taskId)?.work : undefined;
  }

  keepsBrowsers(machine: string): boolean {
    return this.browserCapability(machine) === true;
  }

  browserCapability(machine: string): boolean | undefined {
    return this.devices.get(machine)?.roster?.browsers;
  }

  takesRepoless(machine: string): boolean {
    const version = this.options.devices.version(machine);
    return version ? speaksSeed(version.contract) : true;
  }

  takesChangePresentations(machine: string): boolean {
    const version = this.options.devices.version(machine);
    return version ? speaksChangePresentations(version.contract) : false;
  }

  /**
   * Whether the computer serves show_merge_card: every one admitted to work
   * on this major does, and one on another major keeps the three calls.
   */
  takesMergeCardCall(machine: string): boolean {
    return this.options.devices.takesCurrentWork(machine);
  }

  takesCheckDeclarations(machine: string): boolean {
    return this.options.devices.takesCurrentWork(machine);
  }

  takesResults(machine: string): boolean {
    return this.options.devices.takesCurrentWork(machine);
  }

  listsChange(machine: string, change: ContractChangeName): boolean {
    return listsChange(this.options.devices.version(machine)?.changes, change);
  }

  takesResponses(machine: string): boolean {
    return this.options.devices.takesCurrentWork(machine);
  }

  takesSharedCards(machine: string): boolean {
    return this.options.devices.takesCurrentWork(machine);
  }

  reportsFolds(machine: string): boolean {
    return this.options.devices.takesCurrentWork(machine);
  }

  takesKnowledge(machine: string): boolean {
    const version = this.options.devices.version(machine);
    return version ? speaksKnowledge(version.contract) : false;
  }

  /** A work computer can keep its task channel without a browser engine. */
  keepsTaskCommands(machine: string): boolean {
    return this.devices.get(machine)?.roster?.taskCommands === true;
  }

  takesIntegrations(machine: string): boolean {
    return this.keepsTaskCommands(machine) && this.options.devices.takesCurrentWork(machine);
  }

  /**
   * The files command rides the computer's task channel too, and its lists
   * and copies ride the work requests of this contract major (docs/files.md).
   */
  takesFiles(machine: string): boolean {
    return this.takesIntegrations(machine) && this.answersFiles(machine);
  }

  /**
   * The stops command rides the computer's task channel too, and the close
   * order there runs the stops and answers what it did (docs/leftover-programs.md).
   */
  takesStops(machine: string): boolean {
    return this.keepsTaskCommands(machine) && this.listsStops(machine);
  }

  /**
   * Whether the computer's crewmates may keep a job past the close
   * (docs/leftover-programs.md, "A job the captain asked to keep"): one
   * that runs as another user on this Mac may not, since the job would run
   * as that user (false, which its crewmate hears as that refusal), and one
   * without the change cannot (undefined).
   */
  takesKeeps(machine: string): boolean | undefined {
    if (
      !this.takesStops(machine) ||
      !this.options.onThisMac ||
      !listsChange(this.options.devices.version(machine)?.changes, KEPT_JOBS)
    )
      return undefined;
    return !this.options.onThisMac(machine);
  }

  reachedBySsh(machine: string): boolean {
    return this.options.reachedByCaptainKey?.(machine) === true;
  }

  /** Whether the computer's emit_card takes files for the captain (docs/card-authoring.md). */
  takesCardFiles(machine: string): boolean {
    return this.options.devices.takesCurrentWork(machine);
  }

  /** Whether the computer's close order runs the task's stops and answers its report. */
  private listsStops(machine: string): boolean {
    return this.options.devices.takesCurrentWork(machine);
  }

  answersFiles(machine: string): boolean {
    return this.options.devices.takesCurrentWork(machine);
  }

  /**
   * The Secrets command rides the same task channel, and its list rides the
   * metadata-only work request included in this major; no request there asks for a use.
   */
  takesSecrets(machine: string): boolean {
    return this.takesIntegrations(machine);
  }

  /**
   * Whether the computer's Secrets command asks this Mac for uses whose
   * programs run there (`secret-uses-elsewhere.md`, docs/secrets.md "On a
   * computer that runs work").
   */
  takesSecretUses(machine: string): boolean {
    return (
      this.takesSecrets(machine) &&
      listsChange(this.options.devices.version(machine)?.changes, SECRET_USES_ELSEWHERE)
    );
  }

  /**
   * Whether the computer's Secrets command asks this Mac to keep a secret,
   * raised on this Mac's own card (`secret-asks-elsewhere.md`, docs/secrets.md
   * "Asking to keep a secret"); one without the change says an ask is not
   * offered there.
   */
  takesSecretAsks(machine: string): boolean {
    return (
      this.takesSecretUses(machine) &&
      listsChange(this.options.devices.version(machine)?.changes, SECRET_ASKS_ELSEWHERE)
    );
  }

  /**
   * Whether the computer's Secrets command brings secrets from another tool
   * there into this Mac's Secrets, raised on this Mac's own card
   * (`secret-brings-elsewhere.md`, docs/secrets.md "Bringing secrets from
   * another tool"); one without the change says a bring is not offered there.
   */
  takesSecretBrings(machine: string): boolean {
    return (
      this.takesSecretUses(machine) &&
      listsChange(this.options.devices.version(machine)?.changes, SECRET_BRINGS_ELSEWHERE)
    );
  }

  prepare(
    machine: string,
    taskId: string,
    repoId: string | null,
    base?: WorkingCopyBase,
    branch?: string,
  ): Promise<PlacedCopy> {
    return this.copies.prepare(machine, taskId, repoId, base, branch);
  }

  sourceFile(
    machine: string,
    taskId: string,
    name: string,
    file: string,
    into?: "handover",
    sha256?: string,
  ): Promise<string> {
    if (statSync(file).size === 0 && !this.options.devices.takesCurrentWork(machine))
      throw new Error(
        "Update Infinitary on the work computer before it can receive an empty attached file.",
      );
    return sendSourceFile(
      this.options.devices,
      machine,
      taskId,
      name,
      file,
      into,
      undefined,
      sha256,
    );
  }

  frameRoom(machine: string, channel: string): number | undefined {
    const framing = this.options.devices.framing(machine, channel);
    return framing ? frameRoom(channel, framing) : undefined;
  }

  takesHandover(machine: string): boolean {
    return this.options.devices.takesCurrentWork(machine);
  }

  /** Whether the computer removes files from outside when they are due: every one on the home's major. */
  takesOutsideFiles(machine: string): boolean {
    return this.options.devices.takesCurrentWork(machine);
  }

  sourceRef(
    machine: string,
    taskId: string,
    repoId: string | null,
    sourceId: string,
    ref: string,
  ): Promise<string> {
    return this.copies.sourceRef(machine, taskId, repoId, sourceId, ref);
  }

  revision(
    machine: string,
    taskId: string,
    headSha?: string,
    builtOn?: string,
    batchBases?: readonly string[],
    freshReading?: boolean,
    since?: string,
  ): Promise<WorkOrderResponse<"inf:working-copy:revision">> {
    return this.copies.revision(machine, taskId, headSha, builtOn, batchBases, freshReading, since);
  }

  install(machine: string, taskId: string): Promise<DependencyInstall> {
    return this.copies.install(machine, taskId);
  }
  takesMoves(machine: string): boolean {
    return this.options.devices.takesCurrentWork(machine);
  }

  moveOut(
    machine: string,
    taskId: string,
    attempt: string,
    pack: string,
    keep?: readonly string[],
  ): Promise<{ head: string; branch: string; repoDir: string }> {
    return this.copies.moveOut(machine, taskId, attempt, pack, keep);
  }

  moveIn(
    machine: string,
    taskId: string,
    attempt: string,
    input: { repoId: string | null; head: string; branch: string; pack: string },
  ): Promise<PlacedCopy> {
    return this.copies.moveIn(machine, taskId, attempt, input);
  }

  removeAwayCopy(machine: string, taskId: string): Promise<void> {
    return this.copies.removeAwayCopy(machine, taskId, this.folders(machine, taskId)?.work);
  }

  retireMoved(machine: string, taskId: string): Promise<void> {
    return this.copies.retireMoved(machine, taskId);
  }

  forgetExecution(taskId: string): void {
    const placed = this.placed.get(taskId);
    if (placed && heldSession(placed))
      throw new Error("The task's conversation there is still held here.");
    this.placed.delete(taskId);
    const dir = crewmatePlacedDir(this.options.paths, taskId);
    if (existsSync(dir)) renameSync(dir, `${dir}-before-${this.options.now()}`);
  }

  workStatus(taskId: string): Promise<{ dirty: boolean; unlandedCommits: number } | null> {
    return this.copies.status(taskId);
  }

  homeCopy(taskId: string): ReturnType<PlacedCopies["homeCopy"]> {
    return this.copies.homeCopy(taskId);
  }

  bringBranchHome(taskId: string, strict?: boolean, branch?: string): Promise<string | undefined> {
    return this.copies.bringBranchHome(taskId, strict, branch);
  }

  checkedOut(taskId: string): Promise<CheckedOut | null> {
    return this.copies.checkoutThere(taskId);
  }

  adoptBranch(taskId: string, from: string, to: string, restore = false): Promise<void> {
    return this.copies.adoptBranchThere(taskId, from, to, restore);
  }

  unpushed(taskId: string, pushed: string): Promise<Unpushed | undefined | null> {
    return this.copies.unpushedThere(taskId, pushed);
  }

  signInsOf(machine: string): Promise<ComputerSignIns | null> {
    return this.accounts.signInsOf(machine);
  }

  served(machine: string, fresh = false, taskId?: string): Promise<ServedPool> {
    return this.accounts.served(machine, fresh, taskId);
  }

  refuseHeld(taskId: string, refused: boolean): void {
    this.ledgerOf(taskId).keepRefused(refused);
  }

  refusedHeld(taskId: string): boolean {
    return this.ledgerOf(taskId).refused();
  }

  legacyBrowserGrant(taskId: string): PlacedLedger {
    return this.ledgerOf(taskId);
  }

  private ledgerOf(taskId: string): PlacedLedger {
    const dir = crewmatePlacedDir(this.options.paths, taskId);
    return this.placed.get(taskId)?.ledger ?? new PlacedLedger(dir);
  }

  servingAccount(session: ModelSession): string | undefined {
    return this.accounts.servingAccount(session);
  }

  accountOf(machine: string, taskId: string): string | undefined {
    const placed = this.placed.get(taskId);
    const listed = this.devices.get(machine)?.roster?.tasks.get(taskId);
    const accountId =
      (placed && heldSession(placed)?.servingAccount()) ??
      listed?.state?.accountId ??
      listed?.accountId;
    return accountId ? accountKey(machine, accountId) : undefined;
  }

  personalOf(taskId: string): PersonalVersion | undefined {
    const placed = this.placed.get(taskId);
    return placed ? heldSession(placed)?.personalVersion() : undefined;
  }

  cutOffOf(account: string): ReturnType<CrewMachines["cutOffOf"]> {
    return this.accounts.cutOffOf(account);
  }

  accessOf(account: string): ReturnType<PlacedAccounts["accessOf"]> {
    return this.accounts.accessOf(account);
  }

  modelHeldOf(account: string, model: string): ReturnType<PlacedAccounts["modelHeldOf"]> {
    return this.accounts.modelHeldOf(account, model);
  }

  knows(account: string): boolean {
    return this.accounts.knows(account);
  }

  accountPlace(account: string): ReturnType<CrewMachines["accountPlace"]> {
    return this.accounts.accountPlace(account);
  }

  signInWait(machine: string): ReturnType<CrewMachines["signInWait"]> {
    return this.accounts.signInWait(machine);
  }

  saveThere(machine: string): SaveThere | undefined {
    return saveThereFor(this.options.devices, machine);
  }

  ready(machine: string, taskId: string): boolean {
    if (!this.options.devices.inReach(machine)) return false;
    const roster = this.devices.get(machine)?.roster;
    if (!roster) return false;
    const placed = this.placed.get(taskId);
    if (placed?.adopting) return false;
    const there = roster.tasks.get(taskId);
    if (!there) return true;
    // The closed conversation a move off that computer, out of reach, left
    // there is not caught up on: it goes before the task moves back there.
    const record = this.options.tasks.get(taskId);
    const left = record?.shape?.away_copies?.findLast((entry) => entry.from === machine);
    if (record?.deviceId !== machine && left?.kept && left.kept.removed === undefined) return true;
    return (placed ?? this.load(taskId, machine)).through >= there.seq;
  }

  conversationOpen(machine: string, taskId: string): boolean {
    const roster = this.devices.get(machine)?.roster;
    if (!roster || this.placed.get(taskId)?.adopting) return true;
    const there = roster.tasks.get(taskId);
    return there?.open === true || there?.running !== undefined;
  }

  reattachOnly(machine: string): boolean {
    return this.listsChange(machine, REATTACH_ONLY_OPEN);
  }

  catchingUpSince(machine: string, taskId: string): number | undefined {
    if (!this.options.devices.inReach(machine) || this.ready(machine, taskId)) return undefined;
    const back = this.devices.get(machine)?.reachedAt ?? this.startedAt;
    return Math.max(back, this.placed.get(taskId)?.adoptingSince ?? back);
  }

  refusingSince(machine: string): number | undefined {
    if (!this.options.devices.inReach(machine)) return undefined;
    return this.devices.get(machine)?.refusedAt;
  }

  answers(machine: string): Promise<void> {
    if (!this.options.devices.inReach(machine)) return Promise.resolve();
    // An ask settles only on an answer or a cut, so a computer that never
    // answers is waited for no longer than this; a late answer is no refusal.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ROSTER_ANSWER_WAIT);
    });
    const read = this.readRoster(machine).then(
      () => undefined,
      () => undefined,
    );
    return Promise.race([read, waited]).finally(() => clearTimeout(timer));
  }

  answer<C extends WorkInvokeChannel>(
    deviceId: string,
    channel: C,
    request: InvokeRequest<C>[0],
  ): Promise<InvokeResponse<C>> {
    return this.requests.answer(deviceId, channel, request);
  }

  /**
   * The minute's line for a computer with work that went out of reach, once
   * per absence; one whose Firstmate runs work for another one now is never
   * said to come back.
   */
  tick(now: number): void {
    for (const deviceId of this.devicesWithWork()) {
      if (this.options.devices.inReach(deviceId)) continue;
      // Still connecting is not an absence yet, and an update's minute counts from its end.
      if (this.options.reachOf?.(deviceId) === "connecting") continue;
      const device = this.device(deviceId);
      if (this.options.updatingOf?.(deviceId) && !device.saidGone) device.goneSince = now;
      if (device.saidGone || now - device.goneSince < OUT_OF_REACH_LINE_MS) continue;
      device.saidGone = true;
      const name = this.nameOf(deviceId);
      const projects = this.projectsOf(deviceId);
      // Here is the first mate's computer, which a computer that controls it names.
      this.options.broadcastEvent({
        type: "firstmate_note",
        ...saidLine(
          this.options.runsForAnotherFirstmate?.(deviceId)
            ? said("feedComputerOtherFirstMate", { name, projects, here: PLACE_SAID.here })
            : said("feedComputerOutOfReach", { name, projects, here: PLACE_SAID.here }),
        ),
      });
    }
  }

  private factory(deviceId: string, backend: SessionBackend): SessionFactory | undefined {
    const profile = this.options.profiles[backend as "pi" | "claude" | "antigravity"];
    if (!profile) return undefined;
    // The computer's own background work is out of this Mac's sight: the
    // stall clock watches it, as for Claude here.
    const controlProfile: ControlProfile = { ...profile, backgroundWork: "client" };
    return {
      backend,
      controlProfile,
      open: (spec) => this.open(deviceId, backend, controlProfile, spec),
    };
  }

  /** Called on this object, so a test may hold an open before it asks there (`placedRestartRecovery.test.ts`). */
  private open(
    deviceId: string,
    backend: SessionBackend,
    controlProfile: ControlProfile,
    spec: SessionSpec,
  ): Promise<PlacedSession> {
    return this.opens.open(deviceId, backend, controlProfile, spec);
  }

  /**
   * The home's personal set changed, or the switch turned on: each computer
   * in reach is sent it now, and one out of reach when it is back.
   */
  bringPersonal(): Promise<void> {
    const sends = [...this.devices.values()]
      .filter((device) => device.roster && this.options.devices.inReach(device.id))
      .map((device) => this.personal?.bring(device.id));
    return Promise.all(sends).then(() => undefined);
  }

  private contact(contact: WorkDeviceContact): void {
    const device = this.device(contact.deviceId);
    device.contact += 1;
    device.refusedAt = undefined;
    awaitRoster(device);
    if (contact.contact === "gone") {
      device.roster = undefined;
      this.personal?.forget(contact.deviceId);
      device.goneSince = this.options.now();
      device.reachedAt = undefined;
      for (const placed of this.placed.values())
        if (placed.deviceId === contact.deviceId) {
          placed.released = false;
          placed.record.cancelLive();
        }
      this.options.reachMoved?.();
      return;
    }
    // In reach is not caught up: its tasks say since when they catch up.
    device.reachedAt ??= this.options.now();
    this.options.reachMoved?.();
    const reaching = this.reach(device, device.contact).catch((caught: unknown) =>
      this.log(`could not read what ${contact.deviceId} holds: ${errorText(caught)}`),
    );
    this.reaching.add(reaching);
    void reaching.then(() => this.reaching.delete(reaching));
  }

  /**
   * Back in reach: its roster first, then each closed record's conversation
   * closed there, what a task this Mac no longer records there left removed
   * by the leftover rule, each running turn followed, and what waited asked
   * now.
   */
  private async reach(device: Device, contact: number): Promise<void> {
    // A save there for an update this Mac no longer follows is let go before
    // anything waiting goes to it (`PlacedHost.letGoUpdate`).
    await this.host?.letGoUpdate?.(device.id);
    const roster = await this.readRoster(device.id);
    if (this.stoppingCopies || device.contact !== contact) return;
    device.roster = {
      tasksDir: roster.tasksDir,
      ...(roster.worktreesDir ? { worktreesDir: roster.worktreesDir } : {}),
      tasks: new Map(roster.tasks.map((entry) => [entry.task, entry])),
      browsers: roster.browsers === true,
      taskCommands: roster.taskCommands ?? roster.browsers === true,
    };
    this.personal?.heard(device.id, roster.personal);
    device.rosterRead();
    // Its personal set first, so a conversation it opens again reads the home's newest.
    await this.personal?.bring(device.id);
    if (this.stoppingCopies || device.contact !== contact) return;
    const adopting: Promise<unknown>[] = [];
    // Each entry's computer and close, in one read: a computer keeps every
    // task's folder for a while, thousands of them, and composing each
    // held the main thread a third of a second at every contact (INF-3040).
    const records = recordedOn(this.options.tasks, roster.tasks);
    const retiring: Promise<{ task: string; outcome: string }>[] = [];
    for (const entry of roster.tasks) {
      const record = records.get(entry.task);
      if (record?.deviceId !== device.id) {
        // No task of this Mac's there: its working copy and folder go once
        // any work in them is here.
        void this.copies.retireLeftover(
          device.id,
          entry.task,
          this.folders(device.id, entry.task)?.work,
        );
        continue;
      }
      if (TaskService.isClosed(record)) {
        // Closed here: its conversation closes there, then its working copy
        // goes once its work is here.
        if (!entry.closed) this.close(entry.task, device.id);
        else if (entry.workingCopy)
          retiring.push(
            this.copies.retire(entry.task).then((outcome) => ({ task: entry.task, outcome })),
          );
        continue;
      }
      const placed = this.load(entry.task, device.id);
      const session = heldSession(placed);
      // That computer restarted: the conversation this Mac holds opens there
      // again, and a Secrets program it started there tells nothing more.
      if (session && !entry.open) {
        this.requests.secretUsesGone(entry.task, device.id);
        adopting.push(this.opens.reopen(placed, session, device.id));
      } else if (session) session.adopt(entry, entry.seq >= placed.through);
      // A turn this Mac does not follow: a restart here left it running there.
      else if (entry.running) adopting.push(this.requests.live(placed).catch(() => undefined));
      this.heard(placed, entry);
    }
    for (const placed of this.placed.values()) {
      const session = heldSession(placed);
      if (placed.deviceId !== device.id || !session) continue;
      // What waited for it goes now; the record's copy may have missed a turn's end the drop cut off.
      session.reached();
      void placed.record
        .copy()
        .finally(() => {
          if (placed.record.growing()) placed.record.duringTurn();
        })
        .catch(() => undefined);
    }
    // Copies kept there are named once, as this Mac's own are at boot.
    void Promise.all(retiring)
      .then((results) =>
        this.copies.listKept(
          device.id,
          results.filter((result) => result.outcome === "kept").map((result) => result.task),
        ),
      )
      .catch(() => undefined);
    // A closed task whose working copy it no longer holds has nothing left there to bring home.
    if (roster.worktreesDir)
      for (const taskId of this.options.tasks.closedPresentOn(device.id))
        if (!device.roster.tasks.has(taskId)) this.copies.forget(taskId);
    await Promise.all(adopting);
    if (device.contact === contact) this.release(device.id);
  }

  /** Lets each of the computer's caught-up tasks go on, and says its work caught up. */
  private release(deviceId: string): void {
    const ready: string[] = [];
    let behind = false;
    for (const record of this.options.tasks.listLive()) {
      if (record.deviceId !== deviceId) continue;
      const placed = this.load(record.id, deviceId);
      if (!this.ready(deviceId, record.id)) {
        behind = true;
        continue;
      }
      if (placed.released) continue;
      placed.released = true;
      ready.push(record.id);
    }
    const device = this.device(deviceId);
    if (!behind && device.saidGone) {
      device.saidGone = false;
      this.options.broadcastEvent({
        type: "firstmate_note",
        text: `${this.nameOf(deviceId)} is back. Its work on ${this.projectsOf(deviceId)} caught up.`,
      });
    }
    if (ready.length > 0) this.host?.caughtUp(ready);
    this.options.reachMoved?.();
  }

  async answerReads(taskId: string): Promise<AnsweredWait[]> {
    const deviceId = this.options.tasks.get(taskId)?.deviceId;
    if (!deviceId || !this.options.devices.inReach(deviceId)) return [];
    if (!this.options.devices.takesCurrentWork(deviceId)) return [];
    const through = this.load(taskId, deviceId).through;
    const answer = workOrders["inf:session:answer-reads"].response.parse(
      await this.options.devices.ask(deviceId, "inf:session:answer-reads", [
        { task: taskId, through },
      ]),
    );
    return answer.answered;
  }

  async confirm(taskId: string): Promise<boolean> {
    const record = this.options.tasks.get(taskId);
    const deviceId = record?.deviceId;
    if (!deviceId || !this.options.devices.inReach(deviceId)) return false;
    const device = this.device(deviceId);
    const contact = device.contact;
    const roster = await this.readRoster(deviceId);
    if (device.contact !== contact) return false;
    const entry = roster.tasks.find((each) => each.task === taskId);
    if (!entry) return false;
    const placed = this.load(taskId, deviceId);
    placed.said = { seq: entry.seq, working: working(entry) };
    return this.settleSaid(placed);
  }

  /**
   * One roster row, the computer's own answer from its live session: a turn
   * it runs for a prompt, or a session that says it works (INF-2332).
   */
  private heard(placed: Placed, entry: PlacedRosterTask): void {
    placed.said = { seq: entry.seq, working: working(entry) };
    void this.settleSaid(placed).catch((caught: unknown) =>
      this.log(`could not end ${placed.task}'s turn here: ${errorText(caught)}`),
    );
  }

  /**
   * Compares the computer's answer once the home has taken every event it
   * had counted, and no later one: then a turn the home still holds as
   * running there, which that computer says is over, ended out of sight and
   * ends here as interrupted, and an open owed goes again. An answer the
   * events have already passed says nothing new, and one still ahead of
   * them waits for them.
   */
  private async settleSaid(placed: Placed): Promise<boolean> {
    const said = placed.said;
    if (!said || placed.through < said.seq) return false;
    placed.said = undefined;
    if (said.working || placed.through > said.seq) return false;
    const session = heldSession(placed);
    if (!session) return false;
    const following = session.isStreaming();
    if (following) await session.endedThere();
    // Nothing runs there with every event in: an open owed goes now.
    this.reopenIfOwed(placed);
    return following && !session.isStreaming();
  }

  /**
   * The turn an open found working there has ended here - its end taken, or
   * ended out of sight (`settleSaid`) - with nothing else running: that open
   * goes again, so a contract that moved meanwhile is applied and its answer
   * - a conversation that started over - reaches the supervisor (INF-2332).
   * Called only at such an end, never on an event mid-turn.
   */
  private reopenIfOwed(placed: Placed): void {
    const session = heldSession(placed);
    if (!placed.reopenOwed || !session || session.isStreaming()) return;
    placed.reopenOwed = false;
    void this.opens.reopen(placed, session, placed.deviceId, true);
  }

  /**
   * A record went while its computer may be in reach: each computer in
   * reach whose roster was read is asked again, and what a task this Mac
   * no longer records there left goes by the leftover rule now rather than
   * at its next contact.
   */
  private sweepLeftovers(): void {
    for (const device of this.devices.values()) {
      if (!device.roster || !this.options.devices.inReach(device.id)) continue;
      void this.readRoster(device.id)
        .then((roster) => {
          if (this.stoppingCopies) return;
          const records = recordedOn(this.options.tasks, roster.tasks);
          for (const entry of roster.tasks)
            if (records.get(entry.task)?.deviceId !== device.id)
              void this.copies.retireLeftover(
                device.id,
                entry.task,
                this.folders(device.id, entry.task)?.work,
              );
        })
        .catch((caught: unknown) =>
          this.log(`could not read what ${device.id} holds: ${errorText(caught)}`),
        );
    }
  }

  /**
   * Before a computer that runs work is removed (docs/devices.md, "Remove"):
   * every conversation it holds is closed there for good and every working
   * copy whose task this Mac records is retired once its kept work is here.
   * Rejects while one of its tasks is still open here, and when a working
   * copy there still holds work this Mac lacks, so nothing that never came
   * home is ever lost to a removal.
   */
  async bringHome(deviceId: string): Promise<void> {
    const name = this.nameOf(deviceId);
    const roster = await this.readRoster(deviceId);
    for (const entry of roster.tasks) {
      const record = this.options.tasks.get(entry.task);
      const ours = record?.deviceId === deviceId;
      if (ours && record && !TaskService.isClosed(record))
        throw new Error(`"${record.title}" is still running on ${name}.`);
      if (!entry.closed) {
        await this.closes.closeThere(deviceId, entry.task);
        if (ours) this.load(entry.task, deviceId).closed = true;
      }
      if (entry.workingCopy && ours) await this.copies.retire(entry.task);
    }
    const after = await this.readRoster(deviceId);
    const left = after.tasks.filter(
      (entry) => entry.workingCopy && this.options.tasks.get(entry.task)?.deviceId === deviceId,
    ).length;
    if (left > 0)
      throw new Error(
        `the work of ${left === 1 ? "one task" : `${left} tasks`} on ${name} could not come here yet`,
      );
  }

  /** Called only for a closed task whose home-authoritative retention period is over (`PlacedCloses`). */
  removeClosedTaskFiles(
    record: TaskRetentionFields,
    keep?: KeptFilesKeep,
  ): Promise<WorkOrderResponse<"inf:session:clean-files">> {
    return this.closes.removeClosedTaskFiles(record, keep);
  }

  /** Removes only the provisioned temporary folder there (`PlacedCloses`). */
  removeClosedTaskTemp(
    record: TaskRetentionFields,
    keep?: KeptFilesKeep,
  ): Promise<WorkOrderResponse<"inf:session:clean-temp">> {
    return this.closes.removeClosedTaskTemp(record, keep);
  }

  /** The words from outside a task's conversation there holds, once due (`placedOutside.ts`). */
  deleteOutside(
    record: TaskRecord,
    due: OutsideDue,
    files: readonly string[] = [],
  ): Promise<PlacedOutsideVisit> {
    return deleteOutside(this.outsideReach, record, due, files);
  }

  /**
   * A closed task's copies on computers it moved off while they were out of
   * reach go now for each computer in reach, their work saved here first;
   * one out of reach goes at its next contact (`PlacedCopies.retireLeftover`).
   */
  private removeAwayCopiesIfClosed(taskId: string): void {
    const record = this.options.tasks.get(taskId);
    const copies = record?.shape?.away_copies;
    if (!copies || !TaskService.isClosed(record)) return;
    for (const from of new Set(copies.map((entry) => entry.from))) {
      const left = copies.findLast((entry) => entry.from === from);
      if (left?.kept?.removed !== undefined || !this.options.devices.inReach(from)) continue;
      void this.copies.retireLeftover(from, taskId, this.folders(from, taskId)?.work);
    }
  }

  /**
   * Brings this Mac's copy of a task's conversation record up to what that
   * computer holds, for a conversation there this Mac no longer follows: the
   * one a move off that computer, out of reach, left there.
   */
  private copyRecordThere(deviceId: string, task: string): Promise<void> {
    return new RecordCopy(
      {
        task,
        deviceId,
        devices: this.options.devices,
        now: this.options.now,
        log: this.log,
        following: () => false,
        callOpen: () => false,
      },
      crewmateSessionsDir(this.options.paths, task),
    ).copy();
  }

  /**
   * A closed task's working copy there, retired now for a close that waits
   * on it: a stronger-model retry waits for its predecessor's save, and the
   * person's discard removes a copy the rule kept (`PlacedCopies.discard`),
   * which throws while that computer cannot. Out of reach, the copy is kept
   * until the next contact retires it.
   */
  async retireClosedCopy(
    taskId: string,
    options: { discard?: boolean } = {},
  ): Promise<"removed" | "kept" | "none"> {
    const record = this.options.tasks.get(taskId);
    const deviceId = record?.deviceId;
    if (!record || !deviceId || !TaskService.isClosed(record)) return "none";
    if (options.discard) {
      const discarded = await this.copies.discard(taskId);
      this.load(taskId, deviceId).closed = true;
      return discarded;
    }
    if (!this.options.devices.inReach(deviceId)) return "kept";
    this.load(taskId, deviceId).closed = true;
    await this.closes.closeThere(deviceId, taskId);
    const outcome = await this.copies.retire(taskId, { noteKept: true });
    return outcome === "waiting" ? "kept" : outcome;
  }

  private closeIfClosed(taskId: string): void {
    const record = this.options.tasks.get(taskId);
    if (!record?.deviceId || !TaskService.isClosed(record)) return;
    const placed = this.load(taskId, record.deviceId);
    if (placed.closed || !this.options.devices.inReach(record.deviceId)) return;
    this.close(taskId, record.deviceId);
  }

  /**
   * The record closed here: its conversation closes there for good, now or
   * at its next roster, and then its working copy goes there once its work
   * is here (`PlacedCopies.retire`).
   */
  private close(taskId: string, deviceId: string): void {
    const placed = this.load(taskId, deviceId);
    placed.closed = true;
    placed.openCalls.clear();
    placed.endedCalls.clear();
    placed.record.cancelLive();
    const closing = this.closes
      .closeThere(deviceId, taskId)
      .then(async () => {
        this.requests.secretUsesGone(taskId, deviceId);
        await this.copies.retire(taskId, { noteKept: true });
      })
      .catch((caught: unknown) => {
        placed.closed = false;
        this.log(`could not close ${taskId} there yet: ${errorText(caught)}`);
      });
    this.closing.add(closing);
    void closing.then(() => this.closing.delete(closing));
  }

  /** What the computer holds now, read whole. */
  private async readRoster(deviceId: string): Promise<WorkOrderResponse<"inf:session:roster">> {
    const device = this.device(deviceId);
    const contact = device.contact;
    try {
      const roster = rosterSchema.parse(
        await this.options.devices.ask(deviceId, "inf:session:roster", []),
      );
      if (device.contact === contact) device.refusedAt = undefined;
      return roster;
    } catch (caught) {
      if (device.contact === contact && this.options.devices.inReach(deviceId))
        device.refusedAt ??= this.options.now();
      throw caught;
    }
  }

  private device(deviceId: string): Device {
    let device = this.devices.get(deviceId);
    if (!device) {
      device = newDevice(deviceId, this.startedAt);
      this.devices.set(deviceId, device);
    }
    return device;
  }

  private load(task: string, deviceId: string): Placed {
    return loadPlaced(this.placed, task, deviceId, this.options, this.log);
  }

  private devicesWithWork(): Set<string> {
    const devices = new Set<string>();
    for (const record of this.options.tasks.listActive())
      if (record.deviceId) devices.add(record.deviceId);
    return devices;
  }

  computers(): readonly string[] {
    return this.options.computers?.() ?? [];
  }

  takesNewWork(deviceId: string): boolean {
    return this.options.deviceView?.(deviceId)?.abilities?.work.on !== false;
  }

  nameOf(deviceId: string): string {
    return this.options.deviceName(deviceId) ?? `The other ${COMPUTER.one}`;
  }

  ownNameOf(deviceId: string): string | undefined {
    return this.options.deviceView?.(deviceId)?.ownName;
  }

  ownWordOf(deviceId: string): string | undefined {
    return ownPlaceWord(this.options.deviceView?.(deviceId));
  }

  placeOf(deviceId: string): ReturnType<typeof signInPlace> {
    if (this.options.devicePlace) return this.options.devicePlace(deviceId);
    return signInPlace({ name: this.nameOf(deviceId), onThisMac: false });
  }

  private projectsOf(deviceId: string): string {
    const names = [
      ...new Set(
        this.options.tasks
          .listActive()
          .filter((record) => record.deviceId === deviceId)
          .map((record) =>
            record.repoId
              ? (this.options.projectName(record.repoId) ?? record.title)
              : record.title,
          ),
      ),
    ];
    if (names.length <= 1) return names[0] ?? "its tasks";
    return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  }
}

import { type Card, cardWord } from "@shared/cards";
import type { ProofAwaitingReader } from "@shared/liveValidation";
import { answeringAgainLine, providerOutageFold } from "@shared/plainProblem";
import type { KeptPutOff } from "@shared/putOff";
import { formatDurationShort } from "@shared/quotaSignals";
import type { WorkWait } from "@shared/recovery";
import type { ServedWakeOrigin } from "@shared/servedFrame";
import { capWithOverflow } from "../overflow";
import { FIRSTMATE_RECIPIENT, type InboxStore } from "../storage/inboxStore";
import type { FirstmateAsk, TaskGate, TaskRecord } from "../storage/taskRecords";
import { standingDependencyWaits } from "../tasks/dependencyWaits";
import { builtOnRows } from "../tasks/taskQuery";
import { TaskService } from "../tasks/taskService";
import { cardEmitter } from "./cardEmit";
import { routineRepairReviewDeferred } from "./carefulRepair";
import {
  type CarefulReviewOwed,
  carefulReviewOwed,
  refusedReviewStart,
  type UnstartedReview,
} from "./carefulReview";
import type { TaskRuntime } from "./crewRuntime";
import type { HeldMergeFact } from "./heldMergeWake";
import { crewHoldWays, idleStallWays } from "./holds";
import { AccountHolds, type AccountServeability, type TaskAccount } from "./idleAccountHolds";
import { idleCardFacts } from "./idleCardFacts";
import { DependencySteers, type TaskWait } from "./idleDependencySteers";
import { raiseStallCard } from "./idleStallCard";
import { stallCardId, stallCardTitle } from "./idleStallCardNames";
import { finishedOpenOnce, finishedOpenWake, idleNudge, type WakeNote } from "./idleWakes";
import {
  type BoundJob,
  CHECK_BACK_BOUND,
  checkBackBoundOnce,
  checkBackBoundWake,
  checkBackPastBound,
  jobBoundOnce,
  jobBoundWake,
  type RunningJob,
  timedWaitOver,
} from "./jobWakes";
import { stoppedKeptMerge } from "./keptMergeStop";
import { keptMergeRestsNow } from "./mergeAuthorization";
import { NextMove } from "./nextMove";
import { recoveredWake, stillDownOnce, stillDownWake } from "./outageWakes";
import { crewRefusedKeyOfCard } from "./refusedAccounts";
import { type IdleRule, type IdleTurn, idleTurn, reworking, type Witnesses } from "./reportSort";
import { wakeBuiltOn } from "./reportWakes";
import { asksAbout } from "./reviewCard";
import { proofAwaitingReaderOf } from "./reviewCarry";
import { keepsCaptainTurn, type StackHold } from "./stackHold";
import { carryWaitsOn } from "./startWakes";
import { waitingGuidance } from "./waitingGuidance";
import type { TypedWake, WakeFacts, WakeTask } from "./wakes";

/**
 * The idle ladder and the holds (captain-approved 2026-09-26 and the
 * primitives review's P2, docs/report-sort.md "The idle ladder",
 * docs/task-graph.md "Gates"): the one module that answers "is this task
 * moving, and whose turn is it" for every reader, and acts when the answer
 * is nobody's.
 *
 * - `witnesses(taskId, now)` gathers the typed facts once; the report's
 *   sort (`sortReport`) and the reconciler (`idleTurn`) both read them.
 * - The gate is one of them. A `captain` gate is the captain's turn while
 *   the card it names is up, and the Firstmate's while no card is (a round
 *   cap before its card); an `at-time` gate is a wait the sweep clears.
 * - The caps and every card with actions place the `captain` gate
 *   (`syncCaptainGate`); a card leaving, the captain's answer or an
 *   in-person steer release it, and a release restarts the idle clock.
 * - The ready sweep walks open rows (dispatch) and active rows (a due
 *   timed wait, or a wait on another task that closed, becomes one steer
 *   on the task's lane, never a dispatch).
 *
 * The supervisor composes it and supplies the runtime, the card stack and
 * the steer path through `IdleLadderHost`. Nothing here closes, lands or
 * discards a task.
 */

/**
 * The ladder's clock (docs/report-sort.md). Constants, never settings, and
 * exported so tests reason in their units: the nudge to the crewmate at ten
 * idle minutes, the wake to the Firstmate ten minutes after that, and a
 * wake counts as ignored after thirty minutes with no Firstmate action on
 * the task - the second ignored one raises the host's own card.
 */
export const STALL_WAKE_MS = 10 * 60 * 1000;
export const IDLE_WAKE_MS = 20 * 60 * 1000;
export const IDLE_IGNORED_MS = 30 * 60 * 1000;
/**
 * The wakes a crewmate's unanswered request gets (FI3-714): the report's
 * own, then two reminders, thirty minutes apart, and nothing after them.
 */
export const ASKED_WAKES = 3;
/** A background job counts as moving for a turn's own wall-clock bound and no longer. */
export const JOB_BOUND_MS = 2 * 60 * 60 * 1000;
/** The honest retry's still-down wake (the captain's Q1 note: "can we make it 15?"). */
export const STILL_DOWN_MS = 15 * 60 * 1000;
/**
 * Finished work still open this long after its crewmate declared it gets
 * the first mate's one wake (INF-4072, finding 4; the captain started "one
 * wake for a task that reported finished and is still open an hour later").
 */
export const FINISHED_OPEN_MS = 60 * 60 * 1000;

function waitingFact(waiting: WakeNote[]): { waiting?: WakeNote[] } {
  return waiting.length > 0 ? { waiting } : {};
}

/**
 * Whether the task is an internal step whose result is not a change
 * (FI3-801): its nudge asks for its answer, never the completion card its
 * brief forbids. A change step the crew started still ends on a merge card
 * (INF-4574), so it takes the ordinary nudge.
 */
function declaredStep(record: TaskRecord | undefined): boolean {
  return record?.shape?.internal_step === true && record.shape.deliverable !== "change";
}

/** Whether the task delivers an answer (INF-1732): its nudge names `finished`, never a completion card. */
function deliversAnswer(record: TaskRecord | undefined): boolean {
  return record?.shape?.deliverable === "answer";
}

export { stallCardId, stallCardTitle };

/** The timeline events that are the Firstmate acting on a task (the ladder's "ignored" test). */
const FIRSTMATE_ACTS: ReadonlySet<string> = new Set([
  "steered",
  "interrupted",
  "card_raised",
  "answered",
]);

export type { AccountServeability, TaskAccount } from "./idleAccountHolds";
export type { RunningJob } from "./jobWakes";

/** What the ladder needs from the supervisor that composes it. */
export type IdleLadderHost = Pick<
  import("./idleDependencySteers").DependencySteersHost,
  "batchOf" | "stackDisposition" | "batchStanding"
> & {
  /** The host's one clock (the ticker's). */
  now: () => number;
  tasks: TaskService;
  inbox: InboxStore;
  /** Guidance on the task's lane a turn will serve, inside its bound (`CrewFacts.servesTurn`). */
  servesTurn(taskId: string, now: number): boolean;
  runtime(
    taskId: string,
  ): Pick<TaskRuntime, "turn" | "crewmate" | "answeredAt" | "failedAt" | "committed"> | undefined;
  hasRunningJobs?: (taskId: string) => boolean;
  oldestRunningJob?: (taskId: string) => RunningJob | undefined;
  oldestBoundJob?: (taskId: string, now: number) => BoundJob | undefined;
  openCards(): Iterable<Card>;
  stackHold?(id: string): StackHold | undefined;
  heldMerge?(record: TaskRecord): HeldMergeFact | undefined;
  /** A saved marked answer waits for explicit Done even after it was read. */
  answerNoteForTask?(taskId: string): Card | undefined;
  /** The task's open cards whose captain reply waits on their author, oldest first. */
  threadsAwaitingAuthor(taskId: string): WakeNote[];
  /** A merge card of its task's own change, and whether its interim line is posted (`ownMergeThread`). */
  ownMergeCard?(cardId: string): { interim: boolean } | undefined;
  /** A review task bypasses supervision; its builder is sorted like any task (INF-1876). */
  bypassesSupervision(taskId: string): boolean;
  notifyOp(wake: TypedWake, origin: ServedWakeOrigin, taskId?: string): void;
  premiumCanServe?: () => boolean;
  /**
   * One ledger row per act, with its effect in the same transaction: the
   * wake it sent, typed, or the line that records what went up instead.
   */
  recordSort(
    taskId: string,
    title: string,
    wake: string | TypedWake,
    verdict: "routine" | "captain",
    reason: string,
    rule: IdleRule,
    effect: () => void,
  ): void;
  /** The supervisor's own steer on the task's durable lane (actor supervisor). */
  steer(taskId: string, message: TypedWake): Promise<unknown>;
  raiseCard(card: Card): void;
  withdrawCard(id: string, resolution: string): void;
  /** Whether a captain reply on an open card still waits for its answer. */
  answerOwed(cardId: string): boolean;
  /** The ready sweep's effects: a queued start, a dead wait's wake, containers, counts. */
  dispatchQueuedTask(taskId: string): Promise<unknown>;
  /** Accounts' serveability; absent = every account serves (no cut-off watch). */
  serveability?: AccountServeability;
  /**
   * The account a task on a computer that runs work is served by there, as
   * `serveability` keys it (`CrewMachines.accountOf`); absent = none is.
   */
  placedAccount?: (deviceId: string, taskId: string) => string | undefined;
  /**
   * The task runs on a computer that runs work, out of reach or back and not
   * yet caught up: its turn goes on there, unseen here. Absent = every task
   * runs here.
   */
  outOfReach?: (taskId: string) => boolean;
  /**
   * The task's computer must be updated before it takes a turn
   * (`CrewUpdates.waitsForUpdateThere`): its lane waits for that, not for
   * its provider. Absent = no task waits so.
   */
  waitsForUpdate?: (taskId: string) => boolean;
  /** Deliver a task lane's due rows now, resuming the task when no runtime holds it. */
  deliverLane(taskId: string): void;
  /**
   * End an idle builder's conversation while its approved change rests
   * (`CrewSessions.restBuilder`); false when it stays open. Absent = none ends.
   */
  restBuilder?: (taskId: string) => Promise<boolean>;
  /**
   * The account a cut-off held a task on serves again: the sign-in card its
   * turn raised comes down, since nothing is left to sign in to. Absent =
   * no card is raised for one.
   */
  accountBack?: (taskId: string) => void;
  quotaGateCleared?: (
    ref: string,
    deviceId: string | null,
    taskId: string,
  ) => boolean | Promise<boolean>;
  /**
   * An Automatic task held on its own level's reset, which a computer other
   * than this one may end first: only its choice reads that, so the sweep
   * asks it again whatever this computer's quota says. Absent = none is.
   */
  heldOnItsLevel?: (record: TaskRecord) => boolean;
  wakeDeadGate(record: TaskRecord, dead: TaskRecord): void;
  /**
   * Whether the first mate has not yet finished a turn on this task's close:
   * its news still on the first mate's lane, or it closed in the turn still
   * running. Absent = every close is handled.
   */
  closeUnhandled?(taskId: string): boolean;
  /** Tell the first mate once of each approved plan whose chain was never filed; absent = none is told. */
  remindUnfiledPlans?(): void;
  completeContainers(): void;
  broadcastCrewCounts(): void;
  /** The host watches the task's checks for it (`./checkWatch.ts`); absent = nothing is watched. */
  checksWatched?: (record: TaskRecord) => boolean;
  /**
   * The task's browser is in the captain's hands (docs/task-browser.md,
   * "Taking control"); absent = no task has a browser.
   */
  browserWithCaptain?: (taskId: string) => boolean;
  /**
   * The captain's put-off on this task ("Not until…", INF-3846 piece 3)
   * still holding the task (`PutOffs.witness`): `word` when every one waits
   * for their word, else `wait`. Absent or undefined = none holds it.
   */
  putOff?: (taskId: string) => "wait" | "word" | undefined;
  /**
   * The tasks this task's put-offs wait to close, which count as its waits
   * (`waitsOnUnstarted`): one nobody has started is the first mate's to start.
   */
  putOffAwaits?: (taskId: string) => TaskRecord[];
  /** Whether this closed card is put off, so the row its click left stays open. */
  cardPutOff?: (cardId: string) => boolean;
  /**
   * Every put-off that belongs to a task, in one read (`PutOffs.onTasks`):
   * the next-move check reads it once a pass. Absent = none is kept.
   */
  putOffsOnTasks?: () => (KeptPutOff & { task: string })[];
};

export class IdleLadder {
  private readonly dependencyFact = Symbol("idle dependency waits");
  private readonly liveWaitFact = Symbol("idle live dependency waits");
  private readonly askFact = Symbol("unanswered first-mate request");

  private readonly steers: DependencySteers;

  /** Begun work's parts that wait for a start (INF-3846 piece 2). */
  private readonly nextMove: NextMove;

  private readonly accountHolds: AccountHolds;

  constructor(private readonly host: IdleLadderHost) {
    this.nextMove = new NextMove(host, STALL_WAKE_MS);
    this.steers = new DependencySteers(host, (record) => this.liveWaits(record));
    this.accountHolds = new AccountHolds(host);
  }

  heldMerge(record: TaskRecord | undefined): HeldMergeFact | undefined {
    return record && this.host.heldMerge?.(record);
  }

  /**
   * The witness set for a task (docs/report-sort.md): gathered here once, so
   * the report's sort and the reconciler read the same facts the same way.
   * Cards are read by task, never by id; guidance is what its lane holds that
   * a turn would serve, inside its bound (`CrewFacts.servesTurn`); a job
   * counts inside its bound.
   */
  witnesses(taskId: string, now: number, reportingWait?: boolean): Witnesses {
    const record = this.host.tasks.get(taskId);
    const gate = record?.gate ?? null;
    const finished = record?.delivery?.finishedAt !== undefined;
    const waitingOnCaptain = reportingWait ?? Boolean(record?.delivery?.captainWait);
    const screen = idleCardFacts(
      this.host.openCards(),
      (id) => this.host.stackHold?.(id),
      this.host.tasks,
      taskId,
      gate,
      waitingOnCaptain,
      finished,
    );
    const answerReady = this.host.answerNoteForTask?.(taskId) !== undefined;
    const putOff = this.host.putOff?.(taskId);
    // A wait its crewmate declared is the captain's turn while a card of
    // the task is on their stack or they put it aside, unless a round cap stands, whose
    // card the Firstmate owes. With no card up he has nothing to answer, so
    // its gate is a card the Firstmate owes as well (INF-11).
    const captainWait = waitingOnCaptain && screen.any;
    // A browser in the captain's hands wakes its crewmate when he returns it.
    const browserWithCaptain = this.host.browserWithCaptain?.(taskId) === true;
    // Finished work with its own card still up waits on the captain.
    // An ordinary read can start its author's next turn; aside and saved-
    // answer reads cannot. A marked saved answer waits for explicit Done.
    const finishedCardUp = finished && screen.own;
    const proofUnread = record ? this.proofUnread(record) : undefined;
    const carefulUnreviewed = record ? this.carefulUnreviewed(record) : undefined;
    const unstartedReview =
      record && (proofUnread || carefulUnreviewed) ? this.unstartedReview(record, now) : undefined;
    const waiting = this.host.threadsAwaitingAuthor(taskId);
    return {
      threadAwaitingAuthor: waiting.length > 0,
      ...(reworking(waiting, this.host.ownMergeCard) ? { threadReworking: true } : {}),
      decisionCardOpen: screen.decision || captainWait || browserWithCaptain,
      ...(screen.aside ? { captainAside: true } : {}),
      captainWait,
      answerReady,
      finishedCardUp,
      // With no card of its own up, only the Firstmate's close is left
      // (INF-1428): never a nudge for a crewmate with nothing left to do.
      finishedNoCard: finished && !finishedCardUp,
      browserWithCaptain,
      askedFirstmate: record ? this.unansweredAsk(record) !== undefined : false,
      captainGateOwed: gate?.kind === "captain" && !screen.decision && !captainWait && !answerReady,
      deliverable:
        this.host.runtime(taskId)?.turn.stage !== "stopped" && this.host.servesTurn(taskId, now),
      jobsRunning: this.jobInBound(taskId, now),
      pendingSettle: Boolean(record?.pendingSettle),
      // A due one is the sweep's, on this same tick: counting it until then
      // keeps the nudge and the wait's own steer from both going out. A
      // check-back with nothing running counts only inside its bound.
      timedWait: gate?.kind === "at-time" && !(record && this.timerPastBound(record, now)),
      checksWatched: record ? this.host.checksWatched?.(record) === true : false,
      mergeInLine: record ? keptMergeRestsNow(record, this.host.tasks.graph) : false,
      accountHeld: record ? this.cutOffHolds(record) : false,
      outOfReach: this.host.outOfReach?.(taskId) === true,
      ...(record ? this.waitWitnesses(record) : { waitsOnUnstarted: false }),
      reviewOpen: record ? this.reviewOpen(record) : false,
      ...(proofUnread ? { proofUnread } : {}),
      ...(carefulUnreviewed ? { carefulUnreviewed } : {}),
      ...(unstartedReview ? { unstartedReview } : {}),
      inBacklog: record?.status === "active" && record.backlogSince != null,
      ...(putOff ? { putOff } : {}),
    };
  }

  /**
   * A delivery child still has a turn to run. An idle reviewer has handed
   * work back to its builder, including proof after a code pass: keeping
   * that reader open is not evidence that the builder is moving.
   */
  private reviewOpen(record: TaskRecord): boolean {
    return this.host.tasks.graph
      .openChildren(record.id)
      .some(
        (child) =>
          TaskService.isDeliveryChild(child) &&
          !TaskService.isClosed(child) &&
          child.activity !== "idle" &&
          refusedReviewStart(child) === undefined,
      );
  }

  /**
   * Recorded proof no review is open to read (INF-6536 finding 3): any
   * open review reads it, an idle one kept for the proof read included.
   * A review's own record holds no proof of its own.
   */
  private proofUnread(record: TaskRecord): ProofAwaitingReader | undefined {
    if (record.shape?.kind === "review") return undefined;
    if (this.reviewReading(record)) return undefined;
    const proof = proofAwaitingReaderOf(record.delivery);
    return proof && !routineRepairReviewDeferred(record, proof.head) ? proof : undefined;
  }

  /**
   * Any review of the task still open, an idle one included. One whose
   * start was refused reads nothing and nothing retries it, so it is not
   * one (`refusedReviewStart`): its wait would otherwise hide the review
   * owed for as long as nobody looks.
   */
  private reviewReading(record: TaskRecord): boolean {
    return this.host.tasks.graph
      .openChildren(record.id)
      .some(
        (child) =>
          child.shape?.kind === "review" &&
          !TaskService.isClosed(child) &&
          refusedReviewStart(child) === undefined,
      );
  }

  /**
   * The task's newest review whose start was refused, with its newest
   * reason and how long it has waited since its first could-not-start line:
   * a later refused try keeps the same wait. With no such line kept it
   * waits from its record's last change.
   */
  unstartedReview(record: TaskRecord, now: number): UnstartedReview | undefined {
    const refused = this.host.tasks.graph
      .openChildren(record.id)
      .flatMap((child) => {
        const reason = refusedReviewStart(child);
        return reason === undefined ? [] : [{ child, reason }];
      })
      .sort((a, b) => b.child.createdAt - a.child.createdAt)[0];
    if (!refused) return undefined;
    const { child, reason } = refused;
    let refusedAt: number | undefined;
    for (const event of this.host.tasks.timeline(child.id)) {
      const data = event.data as { startNotice?: unknown } | null | undefined;
      if (event.kind === "status" && data?.startNotice !== undefined)
        refusedAt = Math.min(refusedAt ?? event.at, event.at);
    }
    const since = refusedAt ?? child.updatedAt;
    return { key: child.key || child.id, reason, waitedMs: Math.max(0, now - since) };
  }

  /**
   * Careful work committed at the version its last report read, with no
   * review open and no pass covering it (INF-7116 fix 3; `carefulReviewOwed`).
   * The report's sort and the crew status read it.
   */
  carefulUnreviewed(record: TaskRecord): CarefulReviewOwed | undefined {
    const committed = this.host.runtime(record.id)?.committed;
    if (committed && routineRepairReviewDeferred(record, committed.head)) return undefined;
    return carefulReviewOwed({
      rigor: this.host.tasks.policiesOf(record)?.rigor.value,
      kind: record.shape?.kind,
      committed,
      reviewOpen: this.reviewReading(record),
      reviewStartedAt: () =>
        this.host.tasks.graph
          .children(record.id)
          .filter(
            (child) => child.shape?.kind === "review" && refusedReviewStart(child) === undefined,
          )
          .reduce<number | undefined>(
            (latest, child) => Math.max(latest ?? 0, child.createdAt),
            undefined,
          ),
      delivery: record.delivery,
    });
  }

  /** Its crewmate's own check-back stood past its bound (`checkBackPastBound`). */
  private timerPastBound(record: TaskRecord, now: number): boolean {
    const running = this.host.hasRunningJobs?.(record.id) === true;
    return checkBackPastBound(record, running, now, JOB_BOUND_MS);
  }

  /**
   * A wait on work nobody has started is the Firstmate's to start (FI3-671);
   * a wait on work underway, with nothing unstarted beside it, moves on its
   * own: the sweep resumes it when that work closes (FI3-250). A wait whose
   * unstarted work is all work the captain stopped waits on the captain
   * (INF-6853's no-hold choice): starting it is theirs, so it is no wake
   * asking the first mate to start it.
   */
  private waitWitnesses(
    record: TaskRecord,
  ): Pick<Witnesses, "waitsOnUnstarted" | "waitsOnUnderway" | "waitsOnStopped"> {
    const waits = this.awaited(record);
    const unstarted = this.unstartedWaits(record);
    const stopped =
      unstarted.length > 0 &&
      unstarted.every((task) => this.host.tasks.starts.startIsCaptains(task));
    return {
      waitsOnUnstarted: unstarted.length > 0 && !stopped,
      waitsOnUnderway: unstarted.length === 0 && waits.length > 0,
      ...(stopped ? { waitsOnStopped: true } : {}),
    };
  }

  /**
   * Its crewmate's request that the Firstmate act, while it stands
   * unanswered (FI3-714): its last report asked (`needs_firstmate`, kept
   * until its next turn starts), and the Firstmate has not acted on the
   * task since.
   */
  unansweredAsk(record: TaskRecord): LadderAsk | undefined {
    return this.host.tasks.projectedFact(record, this.askFact, () =>
      this.readUnansweredAsk(record),
    );
  }

  private readUnansweredAsk(record: TaskRecord): LadderAsk | undefined {
    const ask = this.askOf(record);
    if (!ask) return undefined;
    return this.firstmateActedSince(record, ask.at) === undefined ? ask : undefined;
  }

  /**
   * What its crewmate's last report asked of the Firstmate: its own
   * request (`needs_firstmate`), or else work it declared finished with no
   * card of its own up (INF-1428), which only the Firstmate's close ends -
   * its crewmate has nothing left to do, so nothing nudges it.
   */
  private askOf(record: TaskRecord): LadderAsk | undefined {
    const ask = record.delivery?.needsFirstmate;
    if (ask) return ask;
    const finishedAt = record.delivery?.finishedAt;
    if (finishedAt === undefined || this.ownCardAwaitsRead(record.id)) return undefined;
    return { at: finishedAt, finished: true };
  }

  /**
   * When the Firstmate first acted on a task after `since`, if it has
   * (FI3-714): an event of its own on the task's timeline - a steer, an
   * interrupt, a card, a change, a link, a close - never the `decided`
   * record each of its turns about the task leaves; or a task built on it
   * (its basis) or under it (its parent) created or started since, open or
   * closed alike, so a successor that already merged or was dropped still
   * stands as the act it was (INF-976); or a task it waits on (a `blocks`
   * link, as a report's waits_on records one) started since (INF-8303's
   * finding 2). An act before the request answers
   * no later one. What the act was is never judged, only that one took
   * effect.
   */
  private firstmateActedSince(record: TaskRecord, since: number): number | undefined {
    return this.host.tasks.firstmateActedSince(record, since);
  }

  /**
   * Every typed wait a task stands on, with how it was declared and when it
   * began: a task its standing baseline wait names (FI3-671), and every
   * task a `blocks` edge runs from (a `blocks_me` follow-up, a link the
   * Firstmate made). Host delivery machinery (a review) never counts: its
   * own verdict moves its builder.
   */
  private dependencyWaits(record: TaskRecord): TaskWait[] {
    return this.host.tasks.projectedFact(record, this.dependencyFact, () =>
      this.readDependencyWaits(record),
    );
  }

  private readDependencyWaits(record: TaskRecord): TaskWait[] {
    const tasks = this.host.tasks;
    const blocks = tasks.graph.linksTo(record.id).flatMap((link): TaskWait[] => {
      const task = link.type === "blocks" ? tasks.get(link.fromId) : undefined;
      return task ? [{ task, since: link.createdAt, kind: "blocks" }] : [];
    });
    return [...this.baselineWaits(record), ...blocks].filter(
      (wait) => !TaskService.isDeliveryChild(wait.task),
    );
  }

  private baselineWaits(record: TaskRecord): TaskWait[] {
    return standingDependencyWaits(this.host.tasks, record.delivery).map(
      (wait): TaskWait => ({ ...wait, kind: "baseline" }),
    );
  }

  /**
   * The work a task waits on that only a start begins (FI3-671), from both
   * typed waits: a task its standing baseline wait names, and a blocker
   * holding its close. Closed work is not waiting to start, including a
   * dropped baseline dependency; its close already resumes the waiter. A
   * named task that cannot start until its own blockers close stands for
   * those blockers (the wait chain, INF-1428): the work only a start begins
   * is whatever that chain reaches, so a chain that ends in work underway
   * names nothing here.
   */
  unstartedWaits(record: TaskRecord): TaskRecord[] {
    return [
      ...new Map(
        this.awaited(record)
          .flatMap((task) => this.chainOf(task, new Set([record.id])).unstarted)
          .map((task) => [task.id, task]),
      ).values(),
    ];
  }

  /**
   * The work a task waits on that is underway, or queued to start by itself
   * (FI3-250): live, and not something only a start begins - or a task
   * that cannot start until its own blockers close, every one of them
   * underway in turn (the wait chain, INF-1428). The task moves again when
   * it closes, or the chain's next report says what needs a start.
   */
  underwayWaits(record: TaskRecord): TaskRecord[] {
    return uniqueTasks(this.liveWaits(record)).filter(
      (task) => this.chainOf(task, new Set([record.id])).unstarted.length === 0,
    );
  }

  /**
   * The live work a task waits on, each once: its typed waits, and the tasks
   * its put-offs wait to close (INF-3846 piece 3), which only a start may
   * begin like any other wait.
   */
  private awaited(record: TaskRecord): TaskRecord[] {
    const waits = uniqueTasks(this.liveWaits(record));
    const seen = new Set([record.id, ...waits.map((task) => task.id)]);
    for (const task of this.host.putOffAwaits?.(record.id) ?? []) {
      if (seen.has(task.id) || !TaskService.blockerHoldsClose(task)) continue;
      seen.add(task.id);
      waits.push(task);
    }
    return waits;
  }

  /**
   * The typed waits whose work is still live. Every posture read asks this,
   * so it reads only the live blockers: a long record links many closed
   * ones into live work, and composing each of them on every read froze the
   * app (INF-2342, INF-2457). The sweep's resume reads the closed ones
   * (`endedWaits`).
   */
  private liveWaits(record: TaskRecord): TaskWait[] {
    return this.host.tasks.projectedFact(record, this.liveWaitFact, () =>
      this.readLiveWaits(record),
    );
  }

  private readLiveWaits(record: TaskRecord): TaskWait[] {
    const blocks = this.host.tasks.graph
      .liveBlocks(record.id)
      .map(({ link, task }): TaskWait => ({ task, since: link.createdAt, kind: "blocks" }));
    return [...this.baselineWaits(record), ...blocks].filter(
      ({ task }) => TaskService.blockerHoldsClose(task) && !TaskService.isDeliveryChild(task),
    );
  }

  /**
   * Where a live wait on `task` leads (INF-1428): work underway moves by
   * itself; an open task that cannot start until its own blockers close
   * waits on them, read the same way; anything else only a start begins,
   * including an open task a dropped blocker holds, which nothing will
   * free. A task already on the path is not followed again, so a cycle
   * ends on the task that closes it, which only a start begins.
   */
  private chainOf(task: TaskRecord, path: ReadonlySet<string>): { unstarted: TaskRecord[] } {
    const tasks = this.host.tasks;
    if (!tasks.graph.awaitsStart(task)) return { unstarted: [] };
    if (task.status !== "open") return { unstarted: [task] };
    const blockers = tasks.graph.waitingOn(task.id);
    if (blockers.length === 0 || blockers.some((blocker) => blocker.status === "dropped"))
      return { unstarted: [task] };
    const onPath = new Set([...path, task.id]);
    const ahead = blockers.filter((blocker) => !onPath.has(blocker.id));
    if (ahead.length === 0) return { unstarted: [task] };
    return { unstarted: ahead.flatMap((blocker) => this.chainOf(blocker, onPath).unstarted) };
  }

  /**
   * The started work waiting on this task through a recorded wait (INF-735,
   * INF-3167): every active task a `blocks` link from it reaches, whoever
   * recorded it. Its report may carry what that work waits for, which only
   * the Firstmate can judge and pass on; the close that ends the wait may
   * be days away. A baseline wait is a wait on its merge alone, and its
   * close still ends it.
   */
  heldOn(record: TaskRecord): TaskRecord[] {
    return this.host.tasks.graph.activeWaiters(record.id);
  }

  /**
   * The waits whose work closed while the task waited on it (FI3-250): the
   * task it named is done or dropped, and it closed after the wait began
   * and after the task started - so a continuation its origin's close
   * started is no resume - and the task has not gone idle since, so a turn
   * that already ran past the close is not told it again. A baseline wait
   * outranks a link naming the same work: its words say more.
   */
  private endedWaits(record: TaskRecord): TaskWait[] {
    const ended = new Map<string, TaskWait>();
    for (const wait of this.dependencyWaits(record)) {
      const closedAt = wait.task.closedAt;
      if (!TaskService.isClosed(wait.task) || closedAt == null) continue;
      if (closedAt < Math.max(wait.since ?? 0, record.startedAt ?? 0)) continue;
      if (record.idleSince != null && record.idleSince > closedAt) continue;
      if (ended.get(wait.task.id)?.kind !== "baseline") ended.set(wait.task.id, wait);
    }
    return [...ended.values()];
  }

  /**
   * The open cards with actions about a task, whoever wrote them
   * (`cardWord`): its own, and its reviewer's question card (INF-5004).
   */
  private decisionCardsFor(taskId: string): Card[] {
    return [...this.host.openCards()].filter(
      (card) => asksAbout(card, taskId, this.host.tasks) && cardWord(card) === "decision",
    );
  }

  /**
   * The newest note up on a task, whoever wrote it (FI3-438): it holds no
   * turn, but what the ladder sends names it rather than claim no card is up.
   */
  private noteFor(taskId: string): WakeNote | undefined {
    const notes = [...this.host.openCards()].filter(
      (card) =>
        card.taskId === taskId && cardWord(card) === "note" && !this.host.stackHold?.(card.id),
    );
    const note = newestCard(notes);
    return note ? { id: note.id, title: note.title } : undefined;
  }

  /** The stall card's Nudge: the nudge, naming the newest note up on the task, as rung 1 does. */
  nudgeFor(taskId: string): TypedWake {
    const record = this.host.tasks.get(taskId);
    return idleNudge(
      false,
      this.noteFor(taskId),
      declaredStep(record),
      [],
      deliversAnswer(record),
      false,
      stoppedKeptMerge(record?.delivery),
    );
  }

  private cardOpen(id: string): boolean {
    for (const card of this.host.openCards()) if (card.id === id) return true;
    return false;
  }

  /** A visible or put-aside card still awaits its own acknowledgement. */
  private ownCardAwaitsRead(taskId: string): boolean {
    for (const card of this.host.openCards()) {
      if (
        !asksAbout(card, taskId, this.host.tasks) ||
        cardEmitter(card.id, card.taskId ?? taskId) !== "crewmate"
      )
        continue;
      if (keepsCaptainTurn(this.host.stackHold?.(card.id))) return true;
    }
    return false;
  }

  /** A background job of the task runs inside its bound (`JOB_BOUND_MS`). */
  jobInBound(taskId: string, now: number): boolean {
    if (this.host.hasRunningJobs?.(taskId) !== true) return false;
    const job = this.host.oldestBoundJob?.(taskId, now) ?? this.host.oldestRunningJob?.(taskId);
    return !job || now - job.startedAt < JOB_BOUND_MS;
  }

  /**
   * The idle reconciler (captain-approved 2026-09-26; docs/report-sort.md,
   * "The idle ladder"): the one supervisor of every idle crewmate, whatever
   * situation left it idle. The tick, every idle boundary and the boot
   * sweep run it over every live idle record, with or without a runtime,
   * and it reads the witnesses in the whose-turn rule's order (`idleTurn`):
   * the captain wrote last and nothing will answer him, its crewmate's
   * request waits on the Firstmate, a card is up, the task is moving, the
   * gate holds it for a card nobody raised yet, or nobody's turn - and only
   * the request, the gate and nobody's turn read the durable clock.
   *
   * The only trigger is the absence of a witness, never the name of a
   * situation. Nothing here closes, lands or discards anything.
   */
  reconcileIdle(now: number): void {
    // One projection per pass: each witness re-reads its task, and each
    // read composed the whole record again, its saved delivery facts
    // parsed anew each time (INF-3412). A write inside clears it.
    this.host.tasks.readProjection(() => {
      this.checkCutOffs();
      for (const record of this.host.tasks.listActive()) this.reconcileIdleTask(record.id, now);
      this.nextMove.reconcile(now);
    });
  }

  reconcileIdleTask(taskId: string, now: number): void {
    let record = this.host.tasks.get(taskId);
    if (!record || TaskService.isClosed(record) || record.kind !== "work") return;
    // A review task bypasses supervision, as the sort does.
    if (this.host.bypassesSupervision(taskId)) return;
    this.checkStillDown(record, now);
    const runtime = this.host.runtime(taskId);
    if (runtime ? runtime.turn.busy : !TaskService.isResumable(record)) return;
    const witnesses = this.witnesses(taskId, now);
    this.checkFinishedOpen(record, witnesses, now);
    const turn = idleTurn(witnesses);
    if (turn !== "asked" && this.endAnsweredAsk(record, now)) {
      record = this.host.tasks.get(taskId) ?? record;
    }
    // A check-back later than the job's bound never silences the bound,
    // which stays the backstop (INF-1244).
    if (turn === "moving" && witnesses.timedWait) this.checkJobBound(record, now);
    // An approved change that rests ends its builder's conversation here, at the turn's end or the
    // first tick after the click (INF-10951); it ends synchronously when it ends at all.
    if (turn === "moving" && witnesses.mergeInLine && runtime) void this.host.restBuilder?.(taskId);
    // Told when the nudge would have come, only while a conversation is still open: a quick line
    // costs its crewmate no turn, and a rested one hears nothing.
    if (
      turn === "moving" &&
      witnesses.mergeInLine &&
      this.host.runtime(taskId) !== undefined &&
      record.idleSince != null &&
      now - record.idleSince >= STALL_WAKE_MS
    )
      this.steers.tellMergeLine(record);
    if (turn === "captain" || turn === "moving") return;
    if (turn !== "thread") {
      this.checkJobBound(record, now);
      this.checkCheckBackBound(record, now);
    }
    this.climb(record, runtime, now, turn);
  }

  /**
   * The Firstmate acted on a request the ladder was raising (FI3-714): its
   * reminders are moot, so the clock starts over, as a gate change restarts
   * it. Read off the record alone: the ladder's last act fell after the
   * request and before the Firstmate's first act since, so it runs once.
   */
  private endAnsweredAsk(record: TaskRecord, now: number): boolean {
    const ask = this.askOf(record);
    const lastAct = record.recoveryAt;
    if (!ask || lastAct == null || lastAct < ask.at || record.idleSince == null) return false;
    const acted = this.firstmateActedSince(record, ask.at);
    if (acted === undefined || lastAct >= acted) return false;
    this.host.tasks.turns.recordRecovery(record.id, {
      rung: 0,
      count: 0,
      at: null,
      idleSince: now,
    });
    return true;
  }

  /**
   * The standing line an open idle episode puts on a task's crew entry
   * (`stalled 1h 20m · 2 wakes`) once the ladder has acted, while the turn
   * is nobody's - so every captain turn sees it, not only the wake.
   */
  stalledFact(
    record: TaskRecord,
    now: number,
    stalled = this.stalledSince(record, now),
  ): string | undefined {
    if (!stalled) return undefined;
    return `stalled ${formatDurationShort(now - stalled.since)} · ${stalled.wakes} wake${stalled.wakes === 1 ? "" : "s"}`;
  }

  /** The same stall as the time it began and its wakes (INF-1712). */
  stalledSince(record: TaskRecord, now: number): { since: number; wakes: number } | undefined {
    if (record.idleSince == null || record.recoveryAt == null) return undefined;
    // A started task in the backlog waits for a Start; it is not stalled (INF-2062).
    if (record.backlogSince != null) return undefined;
    const runtime = this.host.runtime(record.id);
    if (runtime && runtime.turn.busy) return undefined;
    // A request the Firstmate left unanswered stalls it once the ladder has
    // raised it again, whatever card is up (FI3-714).
    const witnesses = this.witnesses(record.id, now);
    const held =
      idleTurn(witnesses) === "asked"
        ? (record.recoveryCount ?? 0) < 2
        : witnesses.decisionCardOpen ||
          // An approved change waiting in a line is not stalled (INF-4497 finding 2).
          witnesses.mergeInLine === true ||
          (witnesses.putOff !== undefined && !witnesses.waitsOnUnstarted) ||
          (witnesses.waitsOnStopped === true && !witnesses.captainGateOwed) ||
          witnesses.finishedCardUp === true ||
          witnesses.finishedNoCard === true;
    if ((record.recoveryRung ?? 0) < 3 && held) return undefined;
    const count = record.recoveryCount ?? 0;
    return { since: record.idleSince, wakes: count };
  }

  /**
   * A running background job is proof of life for as long as a turn may
   * run (the captain's Q9) and no longer: past the bound, one wake names
   * the job, and the job stops counting so the ladder can climb. Nothing
   * kills it - the bound demands inspection, never an automatic kill. Once
   * per job: the wake names the job (`once`), and the inbox remembers it
   * durably.
   */
  private checkJobBound(record: TaskRecord, now: number): void {
    if (this.host.hasRunningJobs?.(record.id) !== true) return;
    const job =
      this.host.oldestBoundJob?.(record.id, now) ?? this.host.oldestRunningJob?.(record.id);
    if (!job || now - job.startedAt < JOB_BOUND_MS) return;
    if (this.host.inbox.woken(record.id, jobBoundOnce(job))) return;
    const wake = jobBoundWake(record, job, now);
    this.host.recordSort(
      record.id,
      record.title,
      wake,
      "captain",
      "a background job ran past its bound, so it no longer counts as the task moving.",
      "job-bound",
      () => this.host.notifyOp(wake, "agent", record.id),
    );
  }

  /** A check-back past its bound gets one wake, once, as a job past its bound does. */
  private checkCheckBackBound(record: TaskRecord, now: number): void {
    const back = record.delivery?.checkBack;
    if (!back || !this.timerPastBound(record, now)) return;
    if (this.host.inbox.woken(record.id, checkBackBoundOnce(record.id, back))) return;
    const wake = checkBackBoundWake(record, back, now);
    const notify = () => this.host.notifyOp(wake, "agent", record.id);
    this.host.recordSort(
      record.id,
      record.title,
      wake,
      "captain",
      CHECK_BACK_BOUND,
      "job-bound",
      notify,
    );
  }

  /**
   * Finished work still open an hour after its crewmate declared it
   * (INF-4072, finding 4): once the first mate acted on it, its close
   * reminders end (`endAnsweredAsk`), and nothing else would ever say it
   * again. One wake per finish names how long it has stood and the
   * messages still waiting for its crewmate, which hold the first mate's
   * own close. A card of the task up, a settle under way, a put-off or a
   * stay in the backlog is someone's turn already, and while the first
   * mate has not acted the close reminders speak for it.
   */
  private checkFinishedOpen(record: TaskRecord, witnesses: Witnesses, now: number): void {
    const finishedAt = record.delivery?.finishedAt;
    if (finishedAt === undefined || now - finishedAt < FINISHED_OPEN_MS) return;
    if (
      witnesses.inBacklog ||
      witnesses.decisionCardOpen ||
      witnesses.finishedCardUp ||
      witnesses.pendingSettle ||
      witnesses.putOff !== undefined ||
      witnesses.askedFirstmate
    )
      return;
    if (this.host.inbox.woken(record.id, finishedOpenOnce(finishedAt))) return;
    this.host.notifyOp(
      finishedOpenWake(
        { id: record.id, title: record.title, key: record.key || record.id },
        finishedAt,
        waitingGuidance(this.host.inbox, record.id, now),
        now,
      ),
      "agent",
      record.id,
    );
  }

  /**
   * The honest retry's one wake in the middle of an outage (the captain's
   * Q1): the task's guidance has been failing at the provider for fifteen
   * minutes. Once per outage - the wake names the outage by when it began
   * (`once`), and the inbox remembers it durably, so a restart does not say
   * it again. The recovered wake is `endOutage`'s. A lane whose model has
   * answered since its last failure is not still down, though its outage
   * ends only when that turn does: a retry that is working now, such as
   * one its computer took up again after a quit there, says nothing.
   */
  private checkStillDown(record: TaskRecord, now: number): void {
    // A lane a cut-off holds is the account's wait, and the account's wakes
    // speak for it (`checkCutOffs`); a lane whose computer is out of reach
    // waits for that computer, as one waits whose computer must be updated
    // first. The outage itself stays as it was.
    if (
      this.cutOffHolds(record) ||
      this.host.outOfReach?.(record.id) === true ||
      this.host.waitsForUpdate?.(record.id) === true
    )
      return;
    // A lane stuck at its provider was told once, with its ways out.
    if (this.host.inbox.stuck(record.id)) return;
    const outage = this.host.inbox.outage(record.id);
    if (outage.failures === 0 || outage.since === null) return;
    if (now - outage.since < STILL_DOWN_MS) return;
    if (this.host.inbox.woken(record.id, stillDownOnce(outage.since))) return;
    const runtime = this.host.runtime(record.id);
    if (
      runtime?.answeredAt !== undefined &&
      runtime.answeredAt > Math.max(runtime.failedAt ?? 0, outage.since)
    )
      return;
    const crewmate = runtime?.crewmate;
    this.host.notifyOp(
      stillDownWake(
        { ...record, ...(crewmate ? { crewmate } : {}) },
        { since: outage.since, failures: outage.failures },
        now,
      ),
      "agent",
      record.id,
    );
  }

  /**
   * The provider answered on a lane that was failing: every row still
   * backing off is due now, and after two or more failures the Firstmate
   * hears that it recovered.
   */
  endOutage(
    task: { id: string; title: string; crewmate: string },
    failures: number,
    since: number | null = null,
  ): void {
    this.host.inbox.endOutage(task.id);
    if (since !== null)
      this.host.tasks.note(task.id, answeringAgainLine(failures), {
        news: false,
        feed: true,
        data: { feedLine: true, feedOnce: providerOutageFold(since) },
      });
    if (failures < 2) return;
    this.host.notifyOp(recoveredWake(task, failures), "agent", task.id);
  }

  /**
   * The account holds (`AccountHolds`, docs/inbox.md "A lane on a withheld
   * account"): the sort, crew delivery and the turns read them through the
   * ladder.
   */
  cutOffHolds(record: TaskAccount): boolean {
    return this.accountHolds.cutOffHolds(record);
  }

  heldBy(record: TaskAccount): ReturnType<AccountHolds["heldBy"]> {
    return this.accountHolds.heldBy(record);
  }

  checkCutOffs(): void {
    this.accountHolds.checkCutOffs();
    this.withdrawEndedCrewHolds();
  }

  /**
   * A crew hold's card names a refused cut-off; once none stands on its
   * account - the card's Resume, the seat's own try-again, a new sign-in, a
   * new client, or the account removed - the card says something no longer
   * so, and comes down. An account not known yet is neither.
   */
  private withdrawEndedCrewHolds(): void {
    const serveability = this.host.serveability;
    if (!serveability) return;
    for (const card of [...this.host.openCards()]) {
      const accountKey = crewRefusedKeyOfCard(card.id);
      if (accountKey === undefined || serveability.known?.(accountKey) === false) continue;
      if (serveability.cutOff(accountKey)?.class === "refused") continue;
      this.host.withdrawCard(card.id, "hold-ended");
    }
  }

  accountOf(taskId: string): string | undefined {
    return this.accountHolds.accountOf(taskId);
  }

  tasksOnAccount(accountId: string): WakeTask[] {
    return this.accountHolds.tasksOnAccount(accountId);
  }

  /**
   * Nobody's turn, or the Firstmate's: the durable clock decides the rung.
   * The rungs are timed from the rung before - so a clock that already ran
   * long (a job past its bound, a record older than the clock) still gets
   * its nudge, and ten minutes to answer it, before anything wakes the
   * Firstmate. A task the gate holds for a card nobody raised skips the
   * nudge - its crewmate cannot act - and is woken at the nudge's time
   * plus ten, and so is one whose crewmate reported a wait with an end
   * (INF-2600): it already said what blocks it and what ends that. A
   * restart or a sleep changes nothing: the next tick reads the same row.
   */
  private climb(
    record: TaskRecord,
    runtime: { crewmate: string } | undefined,
    now: number,
    turn: Exclude<IdleTurn, "captain" | "moving">,
  ): void {
    const idleSince = record.idleSince;
    if (idleSince == null) {
      // Idle with no clock: a record from before the clock, or one a quit
      // interrupted mid-turn. Its clock starts here.
      this.host.tasks.turns.markIdle(record.id, { at: now });
      return;
    }
    const rung = record.recoveryRung ?? 0;
    const count = record.recoveryCount ?? 0;
    const lastAct = record.recoveryAt;
    if (rung >= 3) return;
    if (turn === "asked") {
      this.climbAsked(record, runtime, now);
      return;
    }
    if (rung === 0 && turn !== "owed") {
      if (now - idleSince < STALL_WAKE_MS) return;
      // The nudge would only ask it again to finish or say what blocks it.
      // Skipped counts as taken, so the Firstmate's wake keeps its time; a
      // captain reply still waiting is answered first, so it is nudged.
      // Nor would it start a review whose start was refused: only the
      // Firstmate's start does, so its wake comes without one.
      if (
        turn === "nobody" &&
        (this.declaredWait(record) || this.unstartedReview(record, now) !== undefined)
      ) {
        this.host.tasks.turns.recordRecovery(record.id, { rung: 1, count: 0, at: null });
        return;
      }
      this.nudge(record, now, turn === "thread");
      return;
    }
    if (rung <= 1) {
      // Skipped (the last turn failed at the provider, or the crewmate
      // cannot act) counts as taken when due.
      const nudgedAt = (rung === 1 ? lastAct : null) ?? idleSince + STALL_WAKE_MS;
      if (now - nudgedAt < IDLE_WAKE_MS - STALL_WAKE_MS) return;
      this.wake(record, runtime, now, 1, turn);
      return;
    }
    // A wake the Firstmate has not been handed yet - its seat is paused, or
    // its lane is backing off - is not ignored: the clock runs from the
    // delivery, kept at the last tick the wake still waited. So a paused
    // seat's one card speaks for the pause, never a stall card per crewmate.
    if (this.host.inbox.holdsUndelivered(FIRSTMATE_RECIPIENT, record.id)) {
      this.host.tasks.turns.recordRecovery(record.id, { rung, count, at: now });
      return;
    }
    const since = Math.max(lastAct ?? idleSince, this.lastFirstmateActionAt(record.id));
    if (now - since < IDLE_IGNORED_MS) return;
    if (count < 2) {
      this.wake(record, runtime, now, count + 1, turn);
      return;
    }
    raiseStallCard(this.host, record, this.episodeNudged(record), now);
  }

  /**
   * A crewmate's request the Firstmate has not acted on (FI3-714): the
   * Firstmate's turn, and its crewmate already did its part, so nothing
   * nudges it. Work declared finished with no card of its own up asks for
   * the Firstmate's close the same way (INF-1428). The report's own wake
   * (`rule:needs-firstmate`, or `rule:finished`) was the first, so the ladder counts it as rung 2's first wake, sent when the
   * crewmate asked; from there the rung's own rules run - held while a wake
   * about the task still waits on the Firstmate's lane, and a reminder each
   * time one went thirty minutes without an act. The captain's choice of
   * 2026-10-10: two reminders and no card, since a card would only ask him
   * to send what the app sends itself; after them, the task's crew line
   * says it is stalled. An act of the Firstmate's ends it (`endAnsweredAsk`).
   */
  private climbAsked(
    record: TaskRecord,
    runtime: { crewmate: string } | undefined,
    now: number,
  ): void {
    const ask = this.askOf(record);
    if (!ask) return;
    // The ladder's own acts on this request, never an earlier rung's.
    const ours =
      (record.recoveryRung ?? 0) >= 2 && record.recoveryAt != null && record.recoveryAt >= ask.at;
    const count = ours ? (record.recoveryCount ?? 1) : 1;
    if (count >= ASKED_WAKES) return;
    const since = ours ? (record.recoveryAt ?? ask.at) : ask.at;
    if (this.host.inbox.holdsUndelivered(FIRSTMATE_RECIPIENT, record.id)) {
      this.host.tasks.turns.recordRecovery(record.id, { rung: 2, count, at: now });
      return;
    }
    if (now - since < IDLE_IGNORED_MS) return;
    this.wake(record, runtime, now, count + 1, "asked");
  }

  /**
   * The captain read a card of a crewmate that declared its work finished
   * (INF-2718): the read starts no turn for it, since nothing is left for
   * it and after an update a fresh conversation raised the closed note
   * again (INF-2662). Once no card of its own is up, the close it asks of
   * the Firstmate is woken now, as the first of the rung's wakes; the
   * reminders follow on the rung's own clock (`climbAsked`).
   */
  finishedRead(taskId: string, now: number): void {
    const record = this.host.tasks.get(taskId);
    const ask = record ? this.askOf(record) : undefined;
    if (!record || !ask || !("finished" in ask)) return;
    const runtime = this.host.runtime(taskId);
    if (runtime && runtime.turn.busy) return;
    this.wake(record, runtime, now, 1, "asked");
  }

  /**
   * When the Firstmate last acted on a task, read from its timeline: a
   * steer, an interrupt, or a card of its own. A settle that went through
   * closes the task, so the ladder never reads it.
   */
  private lastFirstmateActionAt(taskId: string): number {
    let latest = 0;
    for (const event of this.host.tasks.timeline(taskId)) {
      if (event.actor !== "firstmate") continue;
      if (!FIRSTMATE_ACTS.has(event.kind)) continue;
      latest = Math.max(latest, event.at);
    }
    return latest;
  }

  /**
   * Rung 1: one typed steer to the crewmate, once per episode. It rides the
   * durable lane like any steer, recorded as the supervisor's own, and the
   * turn it starts continues the episode rather than ending it.
   */
  private nudge(record: TaskRecord, now: number, threadUnanswered: boolean): void {
    const note = threadUnanswered ? undefined : this.noteFor(record.id);
    const waiting = threadUnanswered ? this.host.threadsAwaitingAuthor(record.id) : [];
    const nudge = idleNudge(
      threadUnanswered,
      note,
      declaredStep(record),
      waiting,
      deliversAnswer(record),
      waiting.some((card) => this.host.ownMergeCard?.(card.id) !== undefined),
      stoppedKeptMerge(record.delivery),
    );
    this.host.tasks.turns.recordRecovery(record.id, { rung: 1, count: 0, at: now });
    this.host.recordSort(
      record.id,
      record.title,
      nudge,
      "routine",
      threadUnanswered
        ? "the captain wrote under its card and nothing will deliver an answer; nudged the crewmate."
        : `idle with nothing running, nothing queued and ${note ? "only a note" : "no card"} up; nudged the crewmate.`,
      "idle-nudge",
      () => {
        void this.host.steer(record.id, nudge).catch((caught: unknown) => {
          // The nudge could not go (no conversation to resume): the ladder
          // climbs to the Firstmate on its own clock regardless.
          console.warn("[crew] idle nudge not delivered:", caught);
        });
      },
    );
  }

  /**
   * Rung 2: a wake to the Firstmate carrying the ways out as a hold does,
   * and its one repeat when the first went ignored. A task the gate holds
   * for the captain carries the gate's own hold - the cap's ways, never a
   * stall's - because the Firstmate owes its card. The wake is typed facts
   * (`wakes.ts`); the ledger row and the served turn render the same prose.
   */
  private wake(
    record: TaskRecord,
    runtime: { crewmate: string } | undefined,
    now: number,
    count: number,
    turn: Exclude<IdleTurn, "captain" | "moving">,
  ): void {
    const idleMs = now - (record.idleSince ?? now);
    const note = turn === "nobody" ? this.noteFor(record.id) : undefined;
    const nudged = turn === "nobody" || turn === "thread" ? this.episodeNudged(record) : false;
    // The wait it declared is why no nudge went (INF-2600).
    const wait = turn === "nobody" && !nudged ? this.declaredWait(record) : undefined;
    const unstarted = turn === "nobody" ? this.unstartedReview(record, now) : undefined;
    const wake =
      turn === "owed"
        ? this.owedWake(record, idleMs, count)
        : turn === "asked"
          ? this.askedWake(record, runtime, now, count)
          : this.stallWake(
              record,
              runtime,
              idleMs,
              count,
              turn === "thread",
              note,
              nudged,
              wait,
              unstarted,
            );
    this.host.tasks.turns.recordRecovery(record.id, { rung: 2, count, at: now });
    this.host.recordSort(
      record.id,
      record.title,
      wake,
      "captain",
      turn === "asked"
        ? count >= ASKED_WAKES
          ? "the first mate has not acted on its crewmate's request since the first reminder; reminded it a last time."
          : count <= 1
            ? "its crewmate declared its work finished and the captain read its card; woke the first mate for its close."
            : "the first mate has not acted on its crewmate's request since the report that asked woke it; reminded it."
        : turn === "owed"
          ? count >= 2
            ? "the first wake about this held task went ignored; woke the first mate again."
            : "held for the captain with no card up; woke the first mate for the card."
          : count >= 2
            ? "the first wake about this idle crewmate went ignored; woke the first mate again."
            : `idle with nothing running, nothing queued and ${note ? "only a note" : "no card"} up, ${wait ? "after reporting a wait with an end, which takes no nudge" : "after a nudge"}; woke the first mate.`,
      count >= 2 ? "idle-repeat" : "idle-wake",
      () => this.host.notifyOp(wake, "agent", record.id),
    );
  }

  private stallWake(
    record: TaskRecord,
    runtime: { crewmate: string } | undefined,
    idleMs: number,
    wakes: number,
    thread: boolean,
    note: WakeNote | undefined,
    nudged: boolean,
    wait: WorkWait | undefined,
    unstartedReview: UnstartedReview | undefined,
  ): TypedWake {
    const last = this.lastWords(record);
    const heldMerge = this.heldMerge(record);
    const facts: WakeFacts = {
      kind: "idle-stall",
      ...(heldMerge ? { heldMerge } : {}),
      task: { id: record.id, title: record.title },
      ...(runtime ? { crewmate: runtime.crewmate } : {}),
      key: record.key || record.id,
      idleMs,
      thread,
      ...(thread ? waitingFact(this.host.threadsAwaitingAuthor(record.id)) : {}),
      nudged,
      ...(wait ? { wait } : {}),
      wakes,
      ...(last ? { last } : {}),
      ...(note && note.id !== heldMerge?.heldNote ? { note } : {}),
      ...(unstartedReview ? { unstartedReview } : {}),
    };
    return { facts, ways: idleStallWays(record.id) };
  }

  /**
   * The request again, as the crewmate put it (FI3-714): no ways out, since
   * only the Firstmate knows how to carry it out, and the report that asked.
   */
  private askedWake(
    record: TaskRecord,
    runtime: { crewmate: string } | undefined,
    now: number,
    wakes: number,
  ): TypedWake {
    const ask = this.askOf(record);
    const last = this.lastWords(record);
    const builtOn = wakeBuiltOn(builtOnRows(this.host.tasks, record.id));
    const heldMerge = ask && "request" in ask ? this.heldMerge(record) : undefined;
    const facts: WakeFacts = {
      kind: "idle-asked",
      ...(heldMerge ? { heldMerge } : {}),
      task: { id: record.id, title: record.title },
      ...(runtime ? { crewmate: runtime.crewmate } : {}),
      key: record.key || record.id,
      ...(ask && "finished" in ask ? { finished: true } : { request: ask?.request ?? "" }),
      askedMs: now - (ask?.at ?? now),
      wakes,
      ...(builtOn ? { builtOn } : {}),
      ...(last ? { last } : {}),
    };
    return { facts };
  }

  /** The reason a captain gate with no card behind it stands for. */
  private owedWake(record: TaskRecord, idleMs: number, wakes: number): TypedWake {
    const reason = record.gate?.reason;
    const facts: WakeFacts = {
      kind: "idle-owed",
      held: "captain-gate",
      task: { id: record.id, title: record.title },
      ...(reason ? { reason } : {}),
      idleMs,
      wakes,
    };
    return {
      facts,
      ways: crewHoldWays(record.id, record, undefined, this.host.premiumCanServe?.()),
    };
  }

  /**
   * The work wait its crewmate's newest report declared, when it named the
   * wait's end (INF-2600): what blocks it and what ends that are already
   * said. The next turn's report or failure replaces it, so a change since
   * - a steer, a reply, the end itself - is read off that turn, never off
   * the words.
   */
  private declaredWait(record: TaskRecord): WorkWait | undefined {
    const wait = this.standingWait(record);
    return wait?.end ? wait : undefined;
  }

  /**
   * The owner its crewmate's newest report declared outside the captain and
   * crew (`work_wait` with `outside` and an owner), while that report stands.
   */
  declaredOutside(record: TaskRecord): string | undefined {
    const wait = this.standingWait(record);
    return wait?.outside ? wait.owner : undefined;
  }

  /**
   * The work wait the newest report declared, until a later failed turn
   * replaces it. Posture reads this for every active task on each
   * presentation pass, so it reads the newest report's time and wait and the
   * newest failure's time, never a report's words or the whole timeline
   * (docs/task-record.md).
   */
  private standingWait(record: TaskRecord): WorkWait | undefined {
    const report = this.host.tasks.turns.newestReportWait(record.id);
    if (!report) return undefined;
    if ((this.host.tasks.lastFailureAt(record.id) ?? -1) > report.at) return undefined;
    return report.workWait;
  }

  /**
   * Whether this idle episode's nudge actually went out: it is skipped
   * after a provider failure, or for a wait with an end, so the rung alone
   * cannot say.
   */
  private episodeNudged(record: TaskRecord): boolean {
    const since = record.idleSince;
    if (since == null) return false;
    return this.host.tasks
      .timeline(record.id)
      .some(
        (event) => event.kind === "steered" && event.actor === "supervisor" && event.at >= since,
      );
  }

  /**
   * The newest of the task's report and its failure, capped once here: an
   * overflow spills to a file, so the capped excerpt is the fact the wake
   * carries, and every render of it names the same file.
   */
  private lastWords(
    record: TaskRecord,
  ): { kind: "report" | "failed"; excerpt: string } | undefined {
    const newest = this.host.tasks
      .timeline(record.id)
      .filter((event) => event.kind === "report" || event.kind === "failed")
      .at(-1);
    if (!newest) return undefined;
    return newest.kind === "report"
      ? { kind: "report", excerpt: capWithOverflow(newest.text, "task-report") }
      : { kind: "failed", excerpt: capWithOverflow(newest.text, "turn-error") };
  }

  /**
   * The task moved on its own: its stall card, if the host raised one, is
   * moot - unless the captain replied under it and the first mate's answer
   * has not landed yet (INF-1670): it stays up until that answer arrives.
   */
  withdrawStallCard(taskId: string): void {
    const id = stallCardId(taskId);
    if (!this.cardOpen(id) || this.host.answerOwed(id)) return;
    this.host.withdrawCard(id, "moved");
  }

  /**
   * Keep an active task's `captain` gate true to what holds it (the owner's
   * call 3 on the primitives review; docs/task-graph.md "Gates"): the card
   * with actions that is up on it - the one the gate already names while it
   * stays up, else the newest - or, with no card, a round cap that stands
   * (ref the head it was reached at), or else a wait on the captain its
   * crewmate declared in its report (ref the card it named, its reason the
   * crewmate's; FI3-435). With none of them there is no captain gate. Every card placement and departure, cap and answer runs this,
   * and the sweep runs it on every active row to heal a crash between two
   * writes. A change on an idle record is an act on it - a card the captain
   * answered or closed, a cap placed - so the idle clock restarts there:
   * the first rung acts ten minutes after the close, not on the next tick.
   * Rung 3 stays terminal. A timed wait is left to the sweep.
   */
  syncCaptainGate(taskId: string, now: number): void {
    const record = this.host.tasks.get(taskId);
    if (record?.status !== "active" || record.kind !== "work") return;
    const have = record.gate;
    const want = this.captainGateFor(record);
    if (!want && have?.kind !== "captain") return;
    if (sameGate(want, have)) return;
    this.host.tasks.placement.setGate(taskId, want);
    this.restartClock(record, now);
  }

  private captainGateFor(record: TaskRecord): TaskGate | null {
    const cards = this.decisionCardsFor(record.id);
    const held = record.gate?.kind === "captain" ? record.gate.ref : undefined;
    const card = cards.find((entry) => entry.id === held) ?? newestCard(cards);
    if (card) return { kind: "captain", ref: card.id };
    const answer = this.host.answerNoteForTask?.(record.id);
    if (answer) return { kind: "captain", ref: answer.id, reason: "Read the answer or mark Done" };
    const wait = record.delivery?.captainWait;
    if (wait)
      return { kind: "captain", ...(wait.cardId ? { ref: wait.cardId } : {}), reason: wait.reason };
    return null;
  }

  private restartClock(record: TaskRecord, now: number): void {
    if (record.idleSince == null || (record.recoveryRung ?? 0) >= 3) return;
    this.host.tasks.turns.recordRecovery(record.id, {
      rung: 0,
      count: 0,
      at: null,
      idleSince: now,
    });
  }

  /**
   * The ready sweep (R1, the ready query since P2). Open rows: a decision
   * or host-card row whose card is gone closes, held work whose gate
   * cleared dispatches, unheld work waiting on a dropped task gets one wake
   * instead of silent rot, and then everything the ready query lists (open,
   * unheld, when-ready, every blocker closed) dispatches in priority order.
   * Active rows: the captain gate is healed to what holds it, and a due
   * timed wait is cleared into one steer on the task's own lane - the
   * ladder's steer path, recorded as the supervisor's - never a dispatch.
   * Runs on the shared tick, after any close, after a graph change, on
   * quota refresh, and once at boot.
   */
  async sweepGates(now: number): Promise<void> {
    const tasks = this.host.tasks;
    for (const record of tasks.listOpen()) {
      const gate = record.gate;
      if (record.delivery?.captainAction) continue;
      if (record.kind === "decision" || (record.kind === "operation" && gate?.kind === "captain")) {
        // A card's row lives exactly as long as its card is on the stack:
        // the choice, a dismissal, or a close_card closes it
        // (recordCardResolution). One whose card is off the stack anyway -
        // a park from before P0, a crash between the two writes - no longer
        // applies and closes quietly. A card the captain put off is kept by
        // the host, which raises it again, so its row stays (INF-3846).
        const cardId = gate?.ref;
        if (!cardId || (!this.cardOpen(cardId) && this.host.cardPutOff?.(cardId) !== true)) {
          tasks.close(record.id, {
            status: "dropped",
            reason: "superseded",
            actor: "host",
            text: "its card is gone",
            ...(record.kind === "operation" ? { feed: false } : {}),
          });
          this.host.broadcastCrewCounts();
        }
        continue;
      }
      if (record.kind !== "work") continue;
      // Unheld work is the ready query's business, below.
      if (!gate) continue;
      switch (gate.kind) {
        case "at-time": {
          if (gate.until !== undefined && gate.until <= now) {
            await this.host.dispatchQueuedTask(record.id);
          }
          break;
        }
        case "quota-reset": {
          if (
            gate.ref &&
            ((await this.host.quotaGateCleared?.(gate.ref, record.deviceId ?? null, record.id)) ||
              this.host.heldOnItsLevel?.(record))
          ) {
            await this.host.dispatchQueuedTask(record.id);
          }
          break;
        }
        case "captain":
          // Cleared only by the user's answer on its card.
          break;
      }
    }
    for (const record of tasks.listActive()) {
      if (record.kind !== "work") continue;
      this.syncCaptainGate(record.id, now);
      const gate = tasks.get(record.id)?.gate;
      if (gate?.kind === "at-time" && gate.until !== undefined && gate.until <= now) {
        this.endTimedWait(record.id, gate, now);
      }
      // The part under a part built on it says more than its wait's close does.
      const told = this.steers.followBase(record);
      for (const ended of this.endedWaits(record))
        if (ended.task.id !== told) this.steers.endDependencyWait(record.id, ended);
      for (const moved of this.steers.movedWaits(record))
        this.steers.tellMovedWait(record.id, moved);
    }
    // A wait that can never end (a dropped blocker) is one wake to the
    // Firstmate, whose tools already express every way out; the row stays
    // as it is - no hold, no card (cards/tasks/agents P0, WI-3).
    for (const record of tasks.graph.listDeadBlocked()) {
      for (const blocker of tasks.graph.waitingOn(record.id))
        if (blocker.status === "dropped") this.host.wakeDeadGate(record, blocker);
    }
    // Waits whose answer carries on in other work move there, and those left
    // unstarted are one wake each (docs/task-graph.md).
    carryWaitsOn(tasks.graph, {
      closeUnhandled: (id) => this.host.closeUnhandled?.(id) ?? false,
      notify: (wake, record) => this.host.notifyOp(wake, "agent", record.id),
    });
    this.host.remindUnfiledPlans?.();
    // The ready query (design section 7): everything it lists starts now,
    // in priority order. On-request rows never appear in it.
    for (const record of tasks.graph.listReady()) {
      await this.host.dispatchQueuedTask(record.id);
    }
    // A program a Start ran is started: after a quit it runs again from its record.
    for (const record of tasks.listOpen()) {
      if (
        record.shape?.program &&
        record.startPolicy === "on-request" &&
        tasks.starts.programStarted(record.id)
      )
        await this.host.dispatchQueuedTask(record.id);
    }
    this.host.completeContainers();
  }

  /**
   * A timed wait on an active task is over: the gate clears and the task
   * hears it as one steer on its own lane, a bare check-back's too (INF-7775
   * part B). The wait's end opens a new idle episode, so the turn it starts
   * is the task's own, not a ladder turn.
   */
  private endTimedWait(taskId: string, gate: TaskGate, now: number, event?: string): void {
    this.host.tasks.placement.setGate(taskId, null);
    this.host.tasks.turns.endIdle(taskId);
    const job = this.host.hasRunningJobs?.(taskId)
      ? this.host.oldestRunningJob?.(taskId)
      : undefined;
    void this.host.steer(taskId, timedWaitOver(gate, job, now, event)).catch((caught: unknown) => {
      // No conversation to resume: the ladder reads the task on its own clock.
      console.warn("[crew] timed wait's steer not delivered:", caught);
    });
  }

  /**
   * The event a started task's hold waited for came (INF-5145 part 2): its
   * rule's run ends the hold it names, as its time would, with the events
   * in the steer; with no `ref`, the app update the hold names was
   * installed (INF-5578 finding 4). A hold already ended, or one a later
   * hold replaced, is left alone. True when the hold ended.
   */
  endHoldOnEvent(taskId: string, ref: string | undefined, events: string): boolean {
    const record = this.host.tasks.get(taskId);
    const gate = record?.gate;
    const named = ref === undefined ? gate?.update !== undefined : gate?.ref === ref;
    if (record?.status !== "active" || gate?.kind !== "at-time" || !named) return false;
    this.endTimedWait(taskId, gate, this.host.now(), events);
    return true;
  }
}

/** What a crewmate's last report asked of the Firstmate (`IdleLadder.askOf`). */
type LadderAsk = FirstmateAsk | { at: number; finished: true };

function uniqueTasks(waits: readonly TaskWait[]): TaskRecord[] {
  return [...new Map(waits.map(({ task }) => [task.id, task])).values()];
}

function newestCard(cards: Card[]): Card | undefined {
  return cards.reduce<Card | undefined>(
    (newest, card) => (!newest || card.createdAt >= newest.createdAt ? card : newest),
    undefined,
  );
}

function sameGate(a: TaskGate | null, b: TaskGate | null): boolean {
  if (!a || !b) return a === b;
  return a.kind === b.kind && a.ref === b.ref && a.until === b.until && a.reason === b.reason;
}

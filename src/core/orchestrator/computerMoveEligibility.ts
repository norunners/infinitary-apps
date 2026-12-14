import { COMPUTER, HERE } from "@shared/deviceNames";
import { englishOf, said } from "@shared/i18n/said";
import { offeringKey, parseOfferingKey } from "@shared/modelSlots";
import type { ComputerMove } from "@shared/placement";
import { leftBehindLine, moveOutOfReach } from "@shared/recordBar";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { ComputerMoveView, TaskView } from "@shared/tasks";
import { takesNoNewWorkWords } from "@shared/workComputer";
import type { MoveRefusal } from "../placed/automaticPlacement";
import type { TaskRecord } from "../storage/taskRecords";
import { reviewOpen } from "../tasks/movingOffLine";
import { TaskService } from "../tasks/taskService";
import type { TaskRuntime } from "./crewRuntime";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { readsBuilder } from "./reviewCopy";
import { describeStatus } from "./settleService";

/**
 * How long a computer in reach may go without moving a task's move on -
 * catching up, or a waiting move making no progress - before the move
 * counts it, or asks it, as answering nothing.
 */
export const ANSWER_BOUND = 15 * 60 * 1000;

/**
 * A move to another computer holds its task's lane from the moment its work
 * starts crossing (`crossing`, set once the move's look decides it goes,
 * before the crossing's first wait) until it has moved, its new
 * conversation opened there and its dependencies installed (`restartFrom`,
 * `preparing`, `reopenMovedTask`). A move still waiting for a safe pause
 * holds nothing: what it waits for, such as the task's own review, may
 * need the crewmate's next turn (INF-7437). Read by `CrewFacts.laneHold`
 * and by the record's footer, so both say one span.
 */
export function moveHoldsLane(move: ComputerMove | undefined, crossing: boolean): boolean {
  return (
    crossing ||
    move?.phase === "moving" ||
    move?.restartFrom !== undefined ||
    move?.preparing === true
  );
}

type EligibilityHost = {
  now(): number;
  runtime(taskId: string): TaskRuntime | undefined;
  isPersonalTask(taskId: string): boolean;
  clientJobStart(taskId: string): number | undefined;
  /** The background tasks the task's Claude client runs on this Mac now. */
  clientTaskCount(taskId: string): number;
  modelName(model: { provider: string; id: string }): string;
  beingUpdated(deviceId: string): boolean;
  waitsOnAwaySource(record: TaskRecord): boolean;
  isCrossing(taskId: string): boolean;
  laneHeld(taskId: string): boolean;
  /** A switch to another model runs for the task now (`TaskMoves.runMove`). */
  switchingModel(taskId: string): boolean;
};

export class ComputerMoveEligibility {
  constructor(
    private readonly options: CrewSupervisorOptions,
    private readonly host: EligibilityHost,
  ) {}

  /**
   * The computer a task runs on answers nothing for a move - out of reach,
   * in reach but refusing its roster read as a computer stuck stopping does,
   * or catching up past `ANSWER_BOUND` - and is not being updated, so a
   * move can only leave what it holds behind (docs/helper.md, "Moving a
   * task off a computer that is out of reach").
   */
  isAway(from: string, taskId: string): boolean {
    if (from === RUNS_ON_THIS_MAC || this.host.beingUpdated(from)) return false;
    const machines = this.options.machines;
    if (machines?.refusingSince?.(from) !== undefined) return true;
    if (machines?.ready(from, taskId) === true) return false;
    const since = machines?.catchingUpSince?.(from, taskId);
    return since === undefined || this.host.now() - since >= ANSWER_BOUND;
  }

  readComputerMoveFacts(record: TaskRecord): Pick<TaskView, "movable" | "computerMove"> {
    const move = record.shape?.computer_move;
    if (move) {
      if (move.phase === "undoing") return {};
      const home = move.phase === "waiting" ? record.shape?.home_copy : undefined;
      // A move waiting on a computer gone out of reach offers to go without it.
      const leftBehind =
        home && this.host.waitsOnAwaySource(record)
          ? leftBehindLine(
              this.computerName(move.from),
              home.sha,
              { at: home.at, now: this.host.now() },
              HERE.this,
            )
          : undefined;
      return {
        computerMove: {
          from: this.computerName(move.from),
          to: this.computerName(move.to),
          state: move.phase,
          waitingFor: move.phase === "waiting" ? this.pauseBlockers(record.id) : [],
          ...(move.problem ? { problem: move.problem } : {}),
          ...(leftBehind ? { leftBehind, toId: move.to } : {}),
          ...this.messagesFact(record.id, move),
        },
      };
    }
    // A cancel the computer it stays on has not confirmed yet holds the task's messages.
    const cancel = record.shape?.move_cancel;
    if (cancel && !TaskService.isClosed(record))
      return {
        computerMove: {
          from: this.computerName(cancel.from),
          to: this.computerName(cancel.to),
          state: "waiting",
          waitingFor: [],
          cancelling: true,
          messages: "wait",
        },
      };
    if (this.moveBlocker(record)) return {};
    const from = this.computerOf(record);
    // Off a computer out of reach, only with a commit of it brought here to continue from.
    if (this.isAway(from, record.id) && !record.shape?.home_copy) return {};
    const others = [RUNS_ON_THIS_MAC, ...(this.options.machines?.computers() ?? [])].filter(
      (id) => id !== from,
    );
    return others.length ? { movable: true } : {};
  }

  /**
   * What happens to messages to a task while it moves, for its footer:
   * they wait while the move holds its lane, and reach it while a move
   * waits, nothing else holds the lane and the computer it leaves is not
   * out of reach for a move (`isAway`). Another hold - that computer out of
   * reach, being updated or catching up, a cost limit, a spent allowance
   * or a model wait - says neither, as that hold's own words say why it
   * waits.
   */
  private messagesFact(taskId: string, move: ComputerMove): Pick<ComputerMoveView, "messages"> {
    if (moveHoldsLane(move, this.host.isCrossing(taskId))) return { messages: "wait" };
    if (move.phase === "waiting" && !this.host.laneHeld(taskId) && !this.isAway(move.from, taskId))
      return { messages: "reach" };
    return {};
  }

  computerOf(record: TaskRecord): string {
    return record.deviceId ?? RUNS_ON_THIS_MAC;
  }

  computerName(id: string): string {
    return id === RUNS_ON_THIS_MAC
      ? HERE.this
      : (this.options.machines?.nameOf(id) ?? `the other ${COMPUTER.one}`);
  }

  /** The bulk view needs eligibility, not a refusal sentence for each row. */
  moveBlocker(record: TaskRecord, replacing = false): (() => string) | undefined {
    const handle = () => `${record.key || record.id} "${record.title}"`;
    if (record.kind !== "work" || record.status !== "active" || TaskService.isClosed(record))
      return () =>
        `${handle()} is ${describeStatus(record)}; only started work moves to another computer.`;
    if (!record.sessionFile || !record.branch)
      return () => `${handle()} has no working copy of its own to move.`;
    if (this.host.isPersonalTask(record.id))
      return () => `${handle()} builds in your personal workspace, which stays on ${HERE.this}.`;
    if (record.shape?.in_place)
      return () => `${handle()} works in its project's own folder, which stays where it is.`;
    if (record.shape?.kind === "review")
      return () => `${handle()} is a review and follows its builder's computer.`;
    const move = replacing ? undefined : record.shape?.computer_move;
    if (move?.phase === "waiting" || move?.phase === "moving")
      return () => `${handle()} is already moving to ${this.computerName(move.to)}.`;
    if (move) return () => `${handle()} is still finishing its last move; try again once it has.`;
    const from = this.computerOf(record);
    const machines = this.options.machines;
    // Out of reach, it moves leaving what that computer holds behind.
    if (this.isAway(from, record.id)) return undefined;
    if (from !== RUNS_ON_THIS_MAC && machines?.takesMoves?.(from) !== true)
      // A computer out of reach has no version to read until it is back.
      return () =>
        machines?.ready(from, record.id) !== true
          ? moveOutOfReach(this.computerName(from))
          : `Infinitary on ${this.computerName(from)} cannot move a started task yet. Update it first.`;
    return undefined;
  }

  async destinationRefusal(record: TaskRecord, to: string): Promise<MoveRefusal | undefined> {
    const name = this.computerName(to);
    const repo = record.repoId ? this.options.repos.get(record.repoId) : undefined;
    // What a start reads of a computer: its system, chip and programs, and
    // its own sign-in where the project lives; a project kept here only
    // crosses in a bundle (docs/helper.md, "Moving a started task").
    const eligible = () =>
      this.options.automaticPlacement?.moveRefusal(
        record,
        repo,
        to === RUNS_ON_THIS_MAC ? null : to,
        name,
      );
    if (to === RUNS_ON_THIS_MAC) return eligible();
    const machines = this.options.machines;
    if (!machines?.computers().includes(to))
      return { text: "No computer that runs work has that deviceId. Look with app_state." };
    if (machines.takesNewWork?.(to) === false) return { text: takesNoNewWorkWords(name) };
    // Reach first: a computer out of reach has no version to read until it is back.
    if (machines.ready(to, record.id) !== true)
      return { text: moveOutOfReach(name), unanswered: true };
    if (machines.takesMoves?.(to) !== true || !machines.moveIn)
      return { text: `Infinitary on ${name} cannot take a started task yet. Update it first.` };
    const model = this.modelOfTask(record);
    if (model) {
      const pool = await machines.served(to, false, record.id).catch(() => undefined);
      const serves = pool
        ? (pool.modelAccounts?.has(offeringKey(model)) ?? pool.accounts.has(model.provider))
        : false;
      if (!serves)
        return {
          text: `${name} has no signed-in account that serves ${this.host.modelName(model)}.`,
        };
    }
    return eligible();
  }

  modelOfTask(record: TaskRecord): { provider: string; id: string } | undefined {
    const routed = this.options.router?.servedChoice(record.id)?.model;
    if (routed) return { provider: routed.provider, id: routed.id };
    if (!record.model) return undefined;
    const parsed = parseOfferingKey(record.model);
    return parsed.provider ? { provider: parsed.provider, id: parsed.id } : undefined;
  }

  /**
   * What a move of the task asked now would wait for beyond its turn and
   * commands, which end once its waiting heavy runs leave the line (the
   * line-wait offer, docs/heavy-runs.md, "A task that moves").
   */
  moveWouldWaitFor(taskId: string): string[] {
    const record = this.options.tasks.get(taskId);
    return record ? this.lastingBlockers(record) : [];
  }

  /** The safe pause's blockers that outlast the crewmate's turn: its merge, its page and its review. */
  private lastingBlockers(record: TaskRecord): string[] {
    const blockers: string[] = [];
    if (record.pendingSettle) blockers.push(MERGE_SETTLES);
    // A live page, or one in the captain's hands, never moves or closes under the captain.
    if (
      this.options.browsers?.fact(record.id)?.state === "open" ||
      this.options.browsers?.withCaptain(record.id) === true
    )
      blockers.push("its browser is closed");
    if (reviewOpen(this.options.tasks, record.id)) blockers.push(...this.reviewWaits(record.id));
    return blockers;
  }

  /**
   * What each open review of the task waits for before it closes (#1112):
   * one still reading finishes; one whose last report asked the first mate
   * waits for its answer; and a code pass kept for the proof read waits for
   * the builder's live validation (docs/delivery-rigor.md, "A pass goes
   * directly to the builder"), which the builder runs while its move waits.
   */
  private reviewWaits(taskId: string): string[] {
    const waits = this.options.tasks.graph
      .children(taskId)
      .filter((child) => child.shape?.kind === "review" && !TaskService.isClosed(child))
      .map((review) => {
        if (!readsBuilder(review)) return REVIEW_FINISHES;
        const runtime = this.host.runtime(review.id);
        if (runtime && (runtime.turn.busy || runtime.session?.isStreaming() === true))
          return REVIEW_FINISHES;
        if (this.options.tasks.lastReportEntries(review.id).at(-1)?.declared.needsFirstmate)
          return englishOf(said("crewmateMoveReviewAsksFirstmate"));
        const assigned = review.delivery?.headSha;
        if (assigned && review.delivery?.passedHead === assigned)
          return englishOf(said("crewmateMoveReviewReadsValidation"));
        return REVIEW_FINISHES;
      });
    return [...new Set(waits)];
  }

  pauseBlockers(taskId: string): string[] {
    const record = this.options.tasks.get(taskId);
    if (!record) return [];
    const move = record.shape?.computer_move;
    // Off a computer out of reach, nothing there can be waited for: its
    // turn, its commands, its page and its review stay behind with it.
    if (move?.away && this.isAway(move.from, taskId)) {
      const blockers = record.pendingSettle ? [MERGE_SETTLES] : [];
      if (
        move.to !== RUNS_ON_THIS_MAC &&
        (this.host.beingUpdated(move.to) || this.options.machines?.ready(move.to, taskId) !== true)
      )
        blockers.push(`${this.computerName(move.to)} is in reach`);
      return blockers;
    }
    const runtime = this.host.runtime(taskId);
    const blockers: string[] = [];
    // Its heavy runs there leave that computer's line only once it answered (`SourceConfirmations`).
    if (move?.unconfirmed)
      blockers.push(
        englishOf(said("crewmateMoveSourceConfirms", { computer: this.computerName(move.from) })),
      );
    if (runtime && (runtime.turn.busy || runtime.session?.isStreaming() === true))
      blockers.push("its crewmate's current turn ends");
    // A switch to another model goes first at a turn's end, in place; the
    // move to another computer waits for the pause after it.
    if (record.shape?.model_switch || this.host.switchingModel(taskId))
      blockers.push("its switch to another model ends");
    if (
      this.options.hasRunningJobs?.(taskId) === true ||
      this.host.clientJobStart(taskId) !== undefined ||
      this.host.clientTaskCount(taskId) > 0
    )
      blockers.push("the commands it started finish");
    blockers.push(...this.lastingBlockers(record));
    for (const id of move ? [move.from, move.to] : []) {
      if (id === RUNS_ON_THIS_MAC) continue;
      if (this.host.beingUpdated(id) || this.options.machines?.ready(id, taskId) !== true)
        blockers.push(`${this.computerName(id)} is in reach`);
    }
    return blockers;
  }
}

/** The pause blocker a settling merge names, off a computer in reach or out of it. */
const MERGE_SETTLES = "its merge is settled";

/** The pause blocker an open review names while it still reads the change. */
const REVIEW_FINISHES = "its independent review finishes";

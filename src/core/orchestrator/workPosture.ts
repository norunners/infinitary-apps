import { BATCH_CHECK } from "@shared/batches";
import { checksStillRunning, waitsToStart } from "@shared/checkSnapshot";
import { waitingForMaintainers } from "@shared/contributions";
import { reviewWho } from "@shared/pullReview";
import type { AccountHold, WorkPosture } from "@shared/workPosture";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskRuntime } from "./crewRuntime";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import type { IdleLadder } from "./idleLadder";
import { heldPullReview } from "./pullReviews";
import type { Witnesses } from "./reportSort";
import { placeOf } from "./settleWords";

/** The live facts a posture reads; gathering them reads the database and the card stack. */
export type PostureFacts = Witnesses & {
  turnRunning: boolean;
  liveJobs: boolean;
  clientJobs: number | undefined;
  observable: boolean;
  blocked: boolean;
  /** The typed cut-off behind `accountHeld`, as the waiting line names it. */
  hold?: AccountHold;
  /** Its lane is failing at the provider: retried on its own, or stuck (docs/inbox.md). */
  atProvider?: "retrying" | "stuck";
  /** Beside `atProvider` `stuck`: the hold is the app stopping under its turn twice, not a provider (docs/inbox.md). */
  crashHeld?: true;
  /** What its put-off cards wait for, nearest first (`PutOffs.postureOf`). */
  putOffWait?: PutOffWait;
  /** The owner its crewmate's standing report declared outside the captain and crew. */
  outsideOwner?: string;
  /** A kept merge waits for a review its host requires (`reviewWaitOf`). */
  reviewWait?: ReviewWait;
};

/** The review a kept merge waits for: who it waits on, and where the project lives. */
export type ReviewWait = { changes: boolean; who: string; place: string };

/**
 * A task's put-offs as its posture reads them: the one nearest to bringing
 * a card back by itself - another task's close, then a time, then an event
 * something connected tells (`source` names it) - and the captain's word
 * only when every one waits for it.
 */
export type PutOffWait = { kind: "close" | "date" | "word" } | { kind: "event"; source: string };

/**
 * Unlike supervision, live jobs outrank a question and have no inspection bound.
 * Only active work has a live posture, so `gather` runs for active work alone:
 * every other row - most of a long record - is inactive without a fact read.
 */
export function deriveWorkPosture(record: TaskRecord, gather: () => PostureFacts): WorkPosture {
  if (record.status !== "active") return { state: "idle", reason: "inactive" };
  const facts = gather();
  if (facts.turnRunning) return { state: "active", reason: "turn" };
  if (facts.liveJobs || (facts.clientJobs ?? 0) > 0) return { state: "active", reason: "job" };
  if (facts.pendingSettle) return { state: "active", reason: "settlement" };
  // A held lane is not evidence that its queued delivery can proceed.
  if (facts.accountHeld || record.gate?.kind === "quota-reset")
    return {
      state: "paused",
      reason: "access",
      ...(facts.accountHeld && facts.hold ? { hold: facts.hold } : {}),
    };
  // Stuck at its provider: nothing moves until the first mate answers.
  if (facts.atProvider === "stuck")
    return facts.crashHeld
      ? { state: "idle", reason: "inactive", crashHeld: true }
      : { state: "idle", reason: "inactive", atProvider: "stuck" };
  // A contribution with the other project's maintainers moves only while a
  // check still runs on its version, or the crew has guidance to act on.
  const maintainers = facts.checksWatched && waitingForMaintainers(record.delivery);
  if (maintainers && checksRunning(record))
    return { state: "active", reason: "checks", maintainers: true };
  const batch = pendingBatch(record);
  if (batch) return { state: "active", reason: "checks", batch };
  if (facts.checksWatched && !maintainers) return { state: "active", reason: "checks" };
  if (facts.deliverable || facts.threadAwaitingAuthor)
    return {
      state: "active",
      reason: "guidance",
      ...(facts.deliverable && facts.atProvider === "retrying"
        ? { atProvider: "retrying" as const }
        : {}),
    };
  // The clock and the captain's own turn outrank anyone outside: a check-back
  // still counts as moving work (the captain: "waits on a clock should count").
  if (facts.timedWait && Number.isFinite(record.gate?.until))
    return { state: "active", reason: "timed-wait" };
  if (facts.decisionCardOpen || facts.captainGateOwed) return { state: "idle", reason: "captain" };
  if (maintainers) return { state: "idle", reason: "checks", maintainers: true };
  const putOff = facts.putOffWait;
  if (putOff?.kind === "word") return { state: "idle", reason: "captain", putOff: "word" };
  // A blocks edge holding its close, a wait it declared on other work
  // (FI3-671, FI3-250), or a put-off until another task's close (INF-3846
  // piece 3): each waits on another task.
  if (facts.blocked || facts.waitsOnUnderway || facts.waitsOnUnstarted || putOff?.kind === "close")
    return { state: "idle", reason: "dependency" };
  // A put-off until a time comes back by itself: a timed wait, never a task's.
  if (putOff?.kind === "date") return { state: "idle", reason: "timed-wait", putOff: "date" };
  if (putOff?.kind === "event")
    return { state: "idle", reason: "inactive", putOff: "event", outside: putOff.source };
  // A kept merge held by a review rests with the reviewers, not the crew.
  if (facts.reviewWait) {
    const { changes, who, place } = facts.reviewWait;
    return {
      state: "idle",
      reason: "inactive",
      outside: who || place,
      review: { state: changes ? "changes" : "required", ...(who ? { who } : {}) },
    };
  }
  if (facts.outsideOwner) return { state: "idle", reason: "inactive", outside: facts.outsideOwner };
  if (!facts.observable && facts.clientJobs === undefined)
    return { state: "unknown", reason: "unobserved" };
  return { state: "idle", reason: "inactive" };
}

/**
 * A check still runs for the offered version: a run the crew watches, no
 * whole reading of that version yet, or a reading with a check pending that
 * no person has to start first. Only a finished reading lets the maintainers
 * hold it, so moving work never rests behind them.
 */
function checksRunning(record: TaskRecord): boolean {
  const delivery = record.delivery;
  if ((delivery?.runWatches?.length ?? 0) > 0) return true;
  const head = delivery?.headSha;
  if (!head) return false;
  const reading = delivery.checks?.headSha === head ? delivery.checks : undefined;
  if (!reading || reading.problem !== undefined) return true;
  const items = reading.items.filter((item) => !waitsToStart(item));
  return checksStillRunning({
    items,
    ...(reading.complete === undefined ? {} : { complete: reading.complete }),
  });
}

function pendingBatch(record: TaskRecord): WorkPosture["batch"] {
  const delivery = record.delivery;
  const head = delivery?.headSha;
  if (!head) return undefined;
  const snapshot = delivery.checks?.headSha === head ? delivery.checks : undefined;
  const status = snapshot?.items.find((item) => item.name === BATCH_CHECK);
  if (status?.state !== "pending") return undefined;
  const kept = delivery.queueStatus?.head === head ? delivery.queueStatus : undefined;
  const kind = kept?.kind ?? "waiting";
  return kind === "waiting" || kind === "in-batch" || kind === "paused" ? kind : undefined;
}

/**
 * The review a standing merge approval waits on (`MergeWait` review), read
 * from the review kept for the version it waits at; undefined while the
 * approval waits on anything else, or the kept review no longer holds it.
 */
export function reviewWaitOf(record: TaskRecord, place: string): ReviewWait | undefined {
  const delivery = record.delivery;
  const approval = delivery?.mergeAuthorization;
  if (approval?.status !== "standing" || approval.waiting?.on !== "review") return undefined;
  const held = heldPullReview(
    delivery?.pullReview,
    delivery?.prNumber,
    approval.waiting.head ?? delivery?.headSha,
  );
  if (!held) return undefined;
  return { changes: held.state === "changes-requested", who: reviewWho(held), place };
}

/** What a posture reads of the supervisor beyond its options. */
export type WorkPostureHost = {
  now(): number;
  witnesses: IdleLadder["witnesses"];
  /** The account and cut-off a task's lane is held on (`IdleLadder.heldBy`). */
  heldBy: IdleLadder["heldBy"];
  /** A task's crewmate running here, when one runs. */
  runtime(taskId: string): TaskRuntime | undefined;
  /** What the task's put-off cards wait for (`PutOffs.postureOf`); absent = none is kept. */
  putOffWait?(taskId: string): PutOffWait | undefined;
  /** The owner outside the fleet its crewmate's standing report declared (`IdleLadder.declaredOutside`). */
  outsideOwner?(record: TaskRecord): string | undefined;
};

/**
 * Each task's posture - what its dot shows - and the wait facts read from
 * the same snapshot, projected once per record change.
 */
export class WorkPostures {
  private readonly postureFact = Symbol("work posture");
  private readonly postureInputs = Symbol("work posture inputs");

  constructor(
    private readonly options: CrewSupervisorOptions,
    private readonly host: WorkPostureHost,
  ) {}

  /** Shared visual answer; deliberately independent of turn control and recovery. */
  workPosture(record: TaskRecord) {
    return this.options.tasks.projectedFact(record, this.postureFact, () =>
      this.readWorkPosture(record),
    );
  }

  private readWorkPosture(record: TaskRecord) {
    return deriveWorkPosture(record, () => this.workPostureInputs(record));
  }

  /** The wait view shares the posture snapshot, including facts its precedence hides. */
  workWaitFacts(record: TaskRecord) {
    if (record.status !== "active") return { job: false, timerOwned: false };
    const facts = this.workPostureInputs(record);
    const job = facts.liveJobs || (facts.clientJobs ?? 0) > 0;
    // The first mate's "running since" line reads the same two starts.
    const starts = [
      facts.liveJobs ? this.options.oldestRunningJob?.(record.id)?.startedAt : undefined,
      (facts.clientJobs ?? 0) > 0 ? this.host.runtime(record.id)?.clientJobsSince : undefined,
    ].filter((at): at is number => at !== undefined);
    return {
      job,
      ...(job && starts.length ? { jobSince: Math.min(...starts) } : {}),
      timerOwned: facts.timedWait,
      ...(facts.hold ? { hold: facts.hold } : {}),
    };
  }

  private workPostureInputs(record: TaskRecord): PostureFacts {
    return this.options.tasks.projectedFact(record, this.postureInputs, () => {
      const runtime = this.host.runtime(record.id);
      const hold = this.holdOf(record);
      const stuck = this.options.inbox.stuck(record.id);
      const atProvider = stuck
        ? ("stuck" as const)
        : this.options.inbox.outage(record.id).failures > 0
          ? ("retrying" as const)
          : undefined;
      const putOffWait = this.host.putOffWait?.(record.id);
      const outsideOwner = this.host.outsideOwner?.(record);
      const reviewWait = reviewWaitOf(record, placeOf(this.options.repos, record));
      return {
        ...this.host.witnesses(record.id, this.host.now()),
        turnRunning: runtime !== undefined && runtime.turn.busy,
        liveJobs: this.options.hasRunningJobs?.(record.id) === true,
        clientJobs: runtime?.session ? runtime.clientJobs : undefined,
        observable: runtime?.session?.controlProfile.backgroundWork === "host",
        blocked: this.options.tasks.graph.flagsOf(record).blocked,
        ...(hold ? { hold } : {}),
        ...(atProvider ? { atProvider } : {}),
        ...(stuck?.crashes !== undefined ? { crashHeld: true as const } : {}),
        ...(putOffWait ? { putOffWait } : {}),
        ...(outsideOwner ? { outsideOwner } : {}),
        ...(reviewWait ? { reviewWait } : {}),
      };
    });
  }

  /**
   * The typed cut-off on the account the hold witness reads
   * (`IdleLadder.cutOffHolds`), as a card thread's waiting line names it:
   * its class, the provider, a spent allowance's reset, and the model a
   * hold for usage credits stands on.
   */
  private holdOf(record: TaskRecord): AccountHold | undefined {
    const held = this.host.heldBy(record);
    if (!held) return undefined;
    const { account, cutOff } = held;
    // A task on another computer waits on that computer's own sign-in, and
    // the line says where (docs/helper.md, "Its own sign-ins").
    const place = this.options.machines?.accountPlace(account);
    return {
      class: cutOff.class,
      provider:
        place?.provider ?? this.options.serveability?.providerName(account) ?? "the provider",
      ...(cutOff.class === "no_headroom" && cutOff.resetsAt !== undefined
        ? { resetsAt: cutOff.resetsAt }
        : {}),
      ...(cutOff.model ? { model: cutOff.model } : {}),
      ...(place ? { where: place.where } : {}),
    };
  }
}

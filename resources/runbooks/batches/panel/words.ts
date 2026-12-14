import type { PanelBatchRepo, PanelTaskRow } from "@infinitary/contracts";
import * as m from "./messages.generated";

/**
 * The Batches panel's words for a batch's state, its times and its counts,
 * from one owner for the rail and the details card.
 */

type Open = NonNullable<PanelBatchRepo["open"]>;

/** What the open batch is doing now. */
export type BatchState = "held" | "queued" | "combining" | "opening" | "checking";

export function stateOf(open: Open): BatchState {
  if (open.hold) return "held";
  if (open.queued) return "queued";
  if (open.stale) return "combining";
  if (open.number === null) return "opening";
  return "checking";
}

/**
 * Who has a held batch's next step (docs/forge.md, "A held batch"): the crew
 * while something moves it or a rerun declaration names every check the hold
 * names now, the captain while its repair waits on a card of theirs or a
 * setting refuses the merge, a rule, no one, or `stalled` while a repair is
 * recorded but nothing moves it. A copy of `batchHoldState` in
 * src/shared/batches.ts, since a panel imports only its own files; a test
 * holds the two equal.
 */
export type HoldState =
  | "repairing"
  | "own"
  | "fixing"
  | "sent-back"
  | "passed"
  | "approve"
  | "card"
  | "setting"
  | "rule"
  | "none"
  | "stalled";

/** The facts `holdState` reads, as `BatchHoldFacts` names them. */
export type HoldFacts = {
  reason: "checks" | "merge-way" | "rules";
  checks: readonly string[];
  repair: { own: boolean; fixing: boolean } | null;
  awaitsFix: boolean;
  passed: readonly string[] | null;
  checksRun: boolean;
  fixJoins: boolean;
  reviewing: boolean;
  task: {
    status: string;
    activity: string | null;
    waiting: boolean;
    waitingCardId: string | null;
    waitingCardMerges?: boolean;
  } | null;
};

export function holdState(facts: HoldFacts): HoldState {
  if (facts.reason === "merge-way") return "setting";
  if (facts.reason === "rules") return "rule";
  const declared = facts.passed;
  if (declared && facts.checks.every((check) => declared.includes(check))) return "passed";
  const { repair, task } = facts;
  if (!repair || task?.status === "done" || task?.status === "dropped") return "none";
  if (task?.waitingCardId) return task.waitingCardMerges ? "approve" : "card";
  const works =
    task === null ||
    task.waiting ||
    facts.reviewing ||
    (task.status === "active" && (task.activity === "running" || task.activity === "starting"));
  if (!works && !facts.checksRun && !facts.fixJoins) return "stalled";
  if (facts.awaitsFix) return "sent-back";
  if (repair.fixing) return "fixing";
  return repair.own ? "own" : "repairing";
}

/** Whether the crew has the hold, so nothing is asked of the captain. */
export function crewHolds(state: HoldState): boolean {
  return (
    state === "repairing" ||
    state === "own" ||
    state === "fixing" ||
    state === "sent-back" ||
    state === "passed"
  );
}

/** The standing waits on a task's board row that end by themselves, so its crewmate is waiting, not stopped. */
export function waitsByItself(waits: readonly { kind: string }[] | undefined): boolean {
  return (waits ?? []).some((wait) => wait.kind !== "decision" && wait.kind !== "backlog");
}

/**
 * The facts `holdState` reads of a held open batch and the board's open rows,
 * or null rows before the board is read: then the repair's state is unknown;
 * once read, a repair the board does not list is closed, since it lists every
 * open task. Checks not read yet are unknown, never none running. The
 * repair's open review moves it only while at work, waiting on something that
 * ends by itself, or with a card up: an idle review kept for proof moves
 * nothing. A copy of
 * `batchHoldFactsOf` in src/shared/batches.ts; a test holds the two equal.
 */
export function holdFactsOf(
  open: Open,
  hold: NonNullable<Open["hold"]>,
  rows: readonly PanelTaskRow[] | null,
): HoldFacts {
  const repair = open.repair;
  const row = repair ? rows?.find((task) => task.id === repair.taskId) : undefined;
  const review = repair?.review;
  const reviewRow = review ? rows?.find((task) => task.id === review.taskId) : undefined;
  return {
    reason: hold.reason,
    checks: hold.checks,
    repair: repair ? { own: repair.own, fixing: repair.fixing } : null,
    awaitsFix: open.awaitsFix,
    passed: open.passed ? (open.passedChecks ?? hold.checks) : null,
    checksRun: open.checks === null || open.checks.running > 0,
    fixJoins: open.fixJoins === true,
    reviewing:
      reviewRow !== undefined &&
      (reviewRow.waitingCardId !== null ||
        waitsByItself(reviewRow.waits) ||
        (reviewRow.status === "active" &&
          (reviewRow.activity === "running" || reviewRow.activity === "starting"))),
    task: row
      ? {
          status: row.status,
          activity: row.activity,
          waiting: waitsByItself(row.waits),
          waitingCardId: row.waitingCardId,
          ...(row.waitingCardMerges ? { waitingCardMerges: true } : {}),
        }
      : rows && repair
        ? { status: "done", activity: null, waiting: false, waitingCardId: null }
        : null,
  };
}

/** An open batch's hold state from the board's open rows; null while it is not held. */
export function holdOf(open: Open, rows: readonly PanelTaskRow[] | null): HoldState | null {
  return open.hold ? holdState(holdFactsOf(open, open.hold, rows)) : null;
}

/** Whether the captain's next step is in Settings: a setting, a rule, no repair or nothing moving it. */
export function answersInSettings(state: HoldState | null): boolean {
  return state === "setting" || state === "rule" || state === "none" || state === "stalled";
}

/** Whether no one moves a held batch: no repair, or a repair with nothing moving the batch. Its failures are red. */
export function noOneMoves(state: HoldState): boolean {
  return state === "none" || state === "stalled";
}

/** Whether a hold's sentence names its repair by key. */
export function namesRepair(state: HoldState): boolean {
  return crewHolds(state)
    ? state !== "passed"
    : state === "approve" || state === "card" || state === "stalled";
}

/** The dot's tone for a state, and for a hold who has it. */
export function toneOf(open: Open, hold: HoldState | null = null): "busy" | "danger" | "warn" | "ok" | "idle" {
  const state = stateOf(open);
  if (state === "held") {
    const held = hold ?? (open.hold?.reason === "checks" ? "none" : "rule");
    if (crewHolds(held)) return "busy";
    return noOneMoves(held) ? "danger" : "warn";
  }
  if (state === "combining" || state === "opening") return "idle";
  return "busy";
}

/** A held batch's sentence: who has the hold, with the repair's key where `{key}` stands. */
export function holdSentence(open: Open, hold: HoldState): string {
  const key = open.repair ? taskName(open.repair) : "";
  switch (hold) {
    case "repairing":
      return m.batchesPanelWhoRepairing({ key });
    case "own":
      return m.batchesPanelWhoOwn({ key });
    case "fixing":
      return m.batchesPanelWhoFixing({ key });
    case "sent-back":
      return m.batchesPanelWhoSentBack({ key });
    case "passed": {
      const running = open.checks?.running ?? 0;
      return running > 0
        ? m.batchesPanelWhoPassedRunning({ count: running })
        : m.batchesPanelWhoPassed();
    }
    case "approve":
      return m.batchesPanelWhoApprove({ key });
    case "card":
      return m.batchesPanelWhoCard({ key });
    case "setting":
      return open.hold?.detail ? m.batchesPanelWhoRefused() : m.batchesPanelWhoNoWay();
    case "rule":
      return m.batchesPanelWhoRule();
    case "none":
      return m.batchesPanelWhoNone();
    case "stalled":
      return m.batchesPanelWhoStalled({ key });
  }
}

/** A span of time as the rail says it: `49m`, `1h 26m`. */
export function took(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  return minutes < 60
    ? m.batchesPanelMinutes({ count: minutes })
    : m.batchesPanelHours({
        hours: String(Math.floor(minutes / 60)),
        minutes: String(minutes % 60),
      });
}

/** A clock time in the frame's language: `3:18 PM`. */
export function clock(at: number): string {
  const lang = (typeof document === "undefined" ? "" : document.documentElement.lang) || "en";
  return new Date(at).toLocaleTimeString(lang, { hour: "numeric", minute: "2-digit" });
}

/**
 * The open batch's short state, with how long it has held it: `checking 49m`;
 * a hold says who has it: `repairing 5m`, `needs you 5m`, `held 5m`.
 */
export function stateShort(open: Open, now: number, hold: HoldState | null = null): string {
  switch (stateOf(open)) {
    case "held": {
      const duration = took(now - (open.hold?.at ?? now));
      if (hold === "passed") return m.batchesPanelRerunPassed();
      if (hold && crewHolds(hold)) return m.batchesPanelRepairing({ duration });
      if (hold === "approve" || hold === "card" || hold === "setting")
        return m.batchesPanelNeedsYou({ duration });
      return m.batchesPanelHeld({ duration });
    }
    case "queued":
      return m.batchesPanelInQueue();
    case "combining":
      return m.batchesPanelCombining();
    case "opening":
      return m.batchesPanelOpening();
    case "checking":
      return m.batchesPanelChecking({ duration: took(now - open.since) });
  }
}

/** The open batch's state in full words, for the details card. */
export function stateFull(open: Open): string {
  const hold = open.hold;
  if (hold) {
    const since = clock(hold.at);
    if (hold.reason === "rules") return m.batchesPanelHoldRules({ time: since });
    if (hold.reason === "merge-way")
      return hold.detail
        ? m.batchesPanelHoldRefused({ time: since, detail: hold.detail })
        : m.batchesPanelHoldMergeWay({ time: since });
    return m.batchesPanelHoldChecks({ time: since });
  }
  switch (stateOf(open)) {
    case "queued":
      return m.batchesPanelStateQueue();
    case "combining":
      return m.batchesPanelStateCombining();
    case "opening":
      return m.batchesPanelStateOpening();
    default:
      return m.batchesPanelStateChecking({ time: clock(open.since) });
  }
}

/** A batch's title: `Batch #1795 · 16 changes`, or a new one before its pull request. */
export function batchTitle(number: number | null, count: number): string {
  return number === null
    ? m.batchesPanelNewBatchTitle({ count })
    : m.batchesPanelBatchTitle({ number: String(number), count });
}

/** A check's own job name: the part after its last " / ", or the whole name when it has none. */
export function shortCheckName(name: string): string {
  const at = name.lastIndexOf(" / ");
  return at >= 0 && at + 3 < name.length ? name.slice(at + 3) : name;
}

/** A task as a chip or a list names it: its key, or its title when it has no key. */
export function taskName(task: { key: string | null; title: string }): string {
  return task.key ?? task.title;
}

/** What a repository shows: anything in line, open, left out or ended in the last day, or a pause. */
export function showsAny(repo: PanelBatchRepo): boolean {
  return (
    repo.paused != null ||
    repo.line.length > 0 ||
    repo.open !== null ||
    repo.leftOut.length > 0 ||
    repo.finished.length > 0
  );
}

/** Why the changes in line wait, in short: the gap's next batch, or the open batch. */
export function waitShort(repo: PanelBatchRepo): string | undefined {
  if (repo.open?.number) return m.batchesPanelAfter({ number: String(repo.open.number) });
  if (repo.nextBatchAt !== null) return m.batchesPanelNext({ time: clock(repo.nextBatchAt) });
  return undefined;
}

/** Why one change in line waits, in full, for the details card. */
export function waitFull(repo: PanelBatchRepo, change: PanelBatchRepo["line"][number]): string {
  if (change.fix) return m.batchesPanelWaitsFix();
  const base = change.afterKey
    ? m.batchesPanelWaitsAfter({ key: change.afterKey })
    : repo.paused != null
      ? m.batchesPanelWaitsPaused()
      : repo.open?.number
        ? m.batchesPanelWaitsBatch({ number: String(repo.open.number) })
        : repo.nextBatchAt !== null
          ? m.batchesPanelWaitsGap({ time: clock(repo.nextBatchAt) })
          : m.batchesPanelWaitsNow();
  if (!change.practice) return base;
  const parentInOpen = Boolean(
    change.afterKey && repo.open?.members.some((member) => member.key === change.afterKey),
  );
  if (change.practice === "fits" && change.afterKey && !parentInOpen) {
    return m.batchesPanelWaitsFitsAfter({ key: change.afterKey });
  }
  const practiced =
    change.practice === "rebuilding"
      ? change.practiceAheadKey
        ? m.batchesPanelWaitsRebuildingAhead({ key: change.practiceAheadKey })
        : m.batchesPanelWaitsRebuilding()
      : change.practice === "waiting-repair"
        ? change.practiceAheadKey
          ? m.batchesPanelWaitsRepairAhead({ key: change.practiceAheadKey })
          : m.batchesPanelWaitsRepair()
        : m.batchesPanelWaitsFits();
  return m.batchesPanelWaitsPracticed({ practice: practiced, reason: base });
}

type LeftOut = PanelBatchRepo["leftOut"][number];

/**
 * What happens next to a change left out of its batch, and who has it. A
 * copy of `leftOutNext` in src/shared/batches.ts, since a panel imports only
 * its own files; a test holds the two equal.
 */
export type LeftOutNext =
  | "merge"
  | "answer"
  | "rejoins"
  | "rebuilding"
  | "review"
  | "checks"
  | "after"
  | "alone"
  | "idle"
  | "none";

/** The facts `leftOutNext` reads, as `LeftOutFacts` names them. */
export type LeftOutFacts = {
  rejoins: boolean;
  review: boolean;
  ahead: boolean;
  alone: boolean;
  task: {
    status: string;
    activity: string | null;
    waitingCardId: string | null;
    waitingCardMerges?: boolean;
    checks?: boolean;
  } | null;
};

export function leftOutNext(facts: LeftOutFacts): LeftOutNext {
  const { task } = facts;
  if (task?.waitingCardId) return task.waitingCardMerges ? "merge" : "answer";
  if (facts.rejoins) return "rejoins";
  if (task?.status === "active" && (task.activity === "running" || task.activity === "starting"))
    return "rebuilding";
  if (facts.review) return "review";
  if (task?.status === "active" && task.checks) return "checks";
  if (facts.ahead) return "after";
  if (facts.alone) return "alone";
  if (task?.status === "active" || task?.status === "open") return "idle";
  return "none";
}

/**
 * A left-out change's next step, reading its task's row from the board: its
 * status, activity, the card it waits on, and whether the app watches its
 * checks or a run for its crewmate (a `checks` or `run` wait).
 */
export function nextOf(entry: LeftOut, rows: readonly PanelTaskRow[] | null): LeftOutNext {
  const row = rows?.find((task) => task.id === entry.taskId);
  const checks = row?.waits?.some((wait) => wait.kind === "checks" || wait.kind === "run");
  return leftOutNext({
    rejoins: entry.rejoins,
    review: entry.review !== null,
    ahead: entry.aheadKey !== null,
    alone: entry.alone,
    task: row
      ? {
          status: row.status,
          activity: row.activity,
          waitingCardId: row.waitingCardId,
          ...(row.waitingCardMerges ? { waitingCardMerges: true } : {}),
          ...(checks ? { checks: true } : {}),
        }
      : null,
  });
}

/** Whether a left-out change's next step is the captain's or no one's: its label is bright. */
export function nextLit(next: LeftOutNext): boolean {
  return next === "merge" || next === "answer" || next === "none";
}

/** A left-out row's dot, by the held batch's rule: warm for you and the crew, a ring for nothing needed, red for no one. */
export function nextTone(next: LeftOutNext): "busy" | "warn" | "danger" | "ring" {
  if (next === "merge" || next === "answer") return "warn";
  if (next === "rebuilding" || next === "review" || next === "checks" || next === "idle")
    return "busy";
  if (next === "none") return "danger";
  return "ring";
}

/** A left-out row's short next step: `needs your merge`, `after INF-12`. */
export function nextShort(entry: LeftOut, next: LeftOutNext): string {
  switch (next) {
    case "merge":
      return m.batchesPanelNextMerge();
    case "answer":
      return m.batchesPanelNextAnswer();
    case "rejoins":
      return m.batchesPanelNextRejoins();
    case "rebuilding":
      return m.batchesPanelNextRebuilding();
    case "review":
      return m.batchesPanelNextReview();
    case "checks":
      return m.batchesPanelNextChecks();
    case "after":
      return m.batchesPanelNextAfter({ key: entry.aheadKey ?? "" });
    case "alone":
      return m.batchesPanelNextAlone();
    case "idle":
      return m.batchesPanelNextIdle();
    case "none":
      return m.batchesPanelNextNone();
  }
}

/** A left-out change's next step as a sentence, for the rest label and the details card. */
export function nextSentence(entry: LeftOut, next: LeftOutNext): string {
  switch (next) {
    case "merge":
      return m.batchesPanelNextMergeSentence();
    case "answer":
      return m.batchesPanelNextAnswerSentence();
    case "rejoins":
      return m.batchesPanelNextRejoinsSentence();
    case "rebuilding":
      return m.batchesPanelNextRebuildingSentence();
    case "review":
      return m.batchesPanelNextReviewSentence({ key: entry.review ? taskName(entry.review) : "" });
    case "checks":
      return m.batchesPanelNextChecksSentence();
    case "after":
      return m.batchesPanelNextAfterSentence({ key: entry.aheadKey ?? "" });
    case "alone":
      return m.batchesPanelNextAloneSentence();
    case "idle":
      return m.batchesPanelNextIdleSentence();
    case "none":
      return m.batchesPanelNextNoneSentence();
  }
}

/** Why a change was left out, in a sentence; the reason's own words stay English, as the crewmate reads them. */
export function leftOutWhy(entry: LeftOut): string {
  return m.batchesPanelLeftOutBecause({
    reason: entry.aheadKey
      ? m.batchesPanelLeftOutAhead({ reason: entry.reason, key: entry.aheadKey })
      : entry.reason,
  });
}

/** A batch control the panel offers (docs/forge.md, "Batch controls"), Try again on a hold among them. */
export type Control = "start-now" | "pause" | "resume" | "stop" | "try-again";

/**
 * The controls a project's batches take now, as the app would answer them: Start now while
 * no batch is open and a change waits; Pause while changes wait and none is paused; Resume
 * while paused; Stop on a batch whose checks run, never a held one or one being merged; Try
 * again on a held batch. A project from a home before batch controls takes none.
 */
export function controlsOf(repo: PanelBatchRepo): Control[] {
  if (repo.paused === undefined) return [];
  const open = repo.open;
  const controls: Control[] = [];
  if (!open && repo.line.length > 0) controls.push("start-now");
  if (repo.paused === null && repo.line.length > 0) controls.push("pause");
  if (repo.paused !== null) controls.push("resume");
  if (open?.head && stateOf(open) === "checking") controls.push("stop");
  if (open?.head && open.hold) controls.push("try-again");
  return controls;
}

/** How long new batches have been paused: `paused 12m`. */
export function pausedFor(repo: PanelBatchRepo, now: number): string {
  return m.batchesPanelPausedFor({ duration: took(now - (repo.paused ?? now)) });
}

/**
 * The batch a panel row names, handed to the details card as its data so the
 * card opens on the batch pressed (docs/forge.md, "The Batches panel"):
 * `open` for the project's open batch, whose number may not exist yet, or a
 * finished batch's number. The header button and Show your batches hand none.
 */
export type BatchFocus = { repoId: string; batch: "open" | number };

/** A card's data read as a `BatchFocus`, or null for anything else. */
export function batchFocusOf(data: unknown): BatchFocus | null {
  if (typeof data !== "object" || data === null) return null;
  const { repoId, batch } = data as Record<string, unknown>;
  if (typeof repoId !== "string") return null;
  if (batch !== "open" && typeof batch !== "number") return null;
  return { repoId, batch };
}

/**
 * The idle ladder's wakes: a crewmate left idle with nothing running, one
 * stalled after its nudge, an ask the first mate has not acted on, a task
 * held for the captain with no card up, finished work still open an hour
 * on, and the retired round caps an
 * older build queued, whose saved rows still read.
 *
 * The wake envelope, `renderWake` and `WAKE_WORDS`, the map of every
 * kind's words, are in `wakes.ts`.
 */

import { formatDurationShort } from "@shared/quotaSignals";
import type { WorkWait } from "@shared/recovery";
import type { CrewStop } from "@shared/tasks";
import { type AppToolWordsMode, appTool } from "../axi/appToolWords";
import { mergeWaitWords } from "../batches/lineBehind";
import { type UnstartedReview, unstartedReviewWords } from "./carefulReview";
import { type HeldMergeFact, heldMergeWords } from "./heldMergeWake";
import { type HoldRefusal, type HoldWay, renderHold } from "./holds";
import type { KeptMergeStop } from "./keptMergeStop";
import {
  builtOnText,
  type ReviewVerdictFacts,
  renderReviewVerdict,
  type WakeBuiltOn,
} from "./reportWakes";
import type { WaitingMessage } from "./waitingWords";
import { waitingWords } from "./waitingWords";
import type { KindWords, TypedWake, WakeTask } from "./wakes";

export type IdleFacts =
  | {
      /** The idle ladder's first rung, to the crewmate. */
      kind: "idle-nudge";
      /** The captain wrote last under one of its cards. */
      thread: boolean;
      /** The cards whose captain reply waits on the crewmate, when `thread` (INF-990 friction 4). */
      waiting?: WakeNote[];
      /** The newest note up on the task, when one is (FI3-438). */
      note?: WakeNote;
      /** The Firstmate declared the task an internal step (`shape.internal_step`, FI3-801). */
      step?: true;
      /** The task's deliverable is an answer the captain asked for (INF-1732). */
      answer?: true;
      /** A card in `waiting` offers a merge of the task's own change (INF-8206). */
      merge?: true;
      /** Where the task's kept merge stopped, when the nudge is not about a thread (`keptMergeStop`, INF-12323). */
      stop?: KeptMergeStop;
    }
  | {
      /** Rung 2 (and its repeat): an idle crewmate nobody is moving. */
      kind: "idle-stall";
      heldMerge?: HeldMergeFact;
      task: WakeTask;
      /** The live crewmate's name; absent when no runtime holds the task. */
      crewmate?: string;
      /** The task's key (or id), naming the crewmate when no runtime does. */
      key: string;
      idleMs: number;
      /** The captain wrote under its card and nothing queued will answer him. */
      thread: boolean;
      /** The cards whose captain reply waits on the crewmate, when `thread` (INF-990 friction 4). */
      waiting?: WakeNote[];
      /** This episode's nudge actually went out. */
      nudged: boolean;
      /** The work wait with an end its newest report declared, which is why no nudge went (INF-2600). */
      wait?: WorkWait;
      /** 1 for the first wake, 2 for its repeat. */
      wakes: number;
      /** The task's newest report or failure, already capped for a wake. */
      last?: { kind: "report" | "failed"; excerpt: string };
      /** The newest note up on the task, when one is: never "no card up" beside it (FI3-438). */
      note?: WakeNote;
      /** Its review whose start was refused, which only the first mate's start moves. */
      unstartedReview?: UnstartedReview;
    }
  | {
      /**
       * The idle ladder's reminder (FI3-714): a crewmate asked the Firstmate
       * to act (`needs_firstmate`), or declared its work finished with no
       * card of its own up (INF-1428), and it has not acted on the task since.
       */
      kind: "idle-asked";
      heldMerge?: HeldMergeFact;
      task: WakeTask;
      /** The live crewmate's name; absent when no runtime holds the task. */
      crewmate?: string;
      /** The task's key (or id), naming the crewmate when no runtime does. */
      key: string;
      /** What it asked the Firstmate to do, in its own words; absent when `finished`. */
      request?: string;
      /** It declared its work finished with no card of its own up: its close is asked. */
      finished?: boolean;
      askedMs: number;
      /** 1 when the captain read its finished crewmate's card; 2 for the first reminder, 3 for the last: the report's own wake was the first. */
      wakes: number;
      /** The work built on the task, open or closed, when there is any (INF-976). */
      builtOn?: WakeBuiltOn[];
      /** The task's newest report, already capped for a wake. */
      last?: { kind: "report" | "failed"; excerpt: string };
    }
  | {
      /**
       * Work its crewmate declared finished is still open an hour on, with
       * no card of the task up and no reminder about it left to come
       * (INF-4072, finding 4): told once per finish.
       */
      kind: "finished-open";
      task: WakeTask;
      /** The task's key, or its id when it has none. */
      key: string;
      finishedMs: number;
      /** The messages still waiting for its crewmate, which hold the first mate's close. */
      waiting: WaitingMessage[];
    }
  | {
      /**
       * The host's news reached a started task in the backlog, where it waits
       * on its lane until a Start (INF-3143, direction A): told once per stay
       * there, so a parked blocker that changes is not missed.
       */
      kind: "backlog-news";
      task: WakeTask;
      waitedMs: number;
      /** The news as its lane holds it, already capped for a wake. */
      news: string;
      /** The stop its crew declared, which holds it there (#357). */
      stop?: CrewStop;
    }
  | {
      /**
       * A part of begun work with no next move (INF-3846 piece 2): it waits
       * for a start nobody gave, no card of it asks the captain anything,
       * and no stop from the captain is recorded on it. Told once per stay in that state;
       * if it still stands after the turn that read it, the captain gets
       * one card.
       */
      kind: "next-move";
      task: WakeTask;
      key: string;
      /**
       * How it waits: open on request, started and back in the backlog, or
       * a crewmate's filing on request that nobody judged (#690's plan,
       * part 2), told once and never carded.
       */
      stands: "on-request" | "backlog" | "filing";
      /**
       * Why it is read: why it counts as begun work, and the task that makes
       * it so when another does, or, for a filing, the task it was filed from.
       */
      begun: NextMoveBegun;
      standingMs: number;
      /** The stop its crew declared, when that is what moved it to the backlog (#357). */
      stop?: CrewStop;
    }
  | {
      /** Rung 2 (and its repeat) on a task a captain gate holds with no card up. */
      kind: "idle-owed";
      held: "ci-cap" | "review-cap" | "captain-gate";
      task: WakeTask;
      /** What holds it: the gate's reason, or the standing cap's. */
      reason?: string;
      idleMs: number;
      wakes: number;
    }
  | {
      kind: "ci-cap";
      task: WakeTask;
      rounds: number;
      cap: number;
      head: string;
    }
  | {
      /** The review round cap was reached: it rides the findings wake that reached it. */
      kind: "review-cap";
      /** Missing on queued legacy wakes means captain. */
      owner?: "firstmate" | "captain";
      task: WakeTask;
      rounds: number;
      cap: number;
      findings?: ReviewVerdictFacts;
      /**
       * A row the previous build queued (#348) carried the findings wake as
       * its own prose; such a row still words it.
       */
      report?: string;
    };

/** The plain, step and answer nudges' one opening; a stopped kept merge's nudge is it followed by the stop's words, with no ask to finish. */
// i18n-exempt: served to the crewmate, never shown to a person
const IDLE_OPENING = "You stopped with nothing running and nothing up for the captain to decide.";

export const IDLE_NUDGE_TEXT = `${IDLE_OPENING} Either finish - report under the five headings and emit your merge card - or say what blocks you.`;

/**
 * What a declared internal step is told it is (FI3-801): its brief makes
 * its report the answer the next step builds on and takes no completion
 * card, so the nudge never asks it for one.
 */
const STEP_ANSWER_WORDS =
  "This task is a step whose answer the next step builds on: your report is that answer, and it takes no merge card - a card is only for something the captain must decide or see before the next step can start.";

const STEP_FINISH_WORDS =
  "report the whole answer, if your report does not carry it yet, or say what blocks you. If it already does, nothing is left for you: say so in one line, and the first mate decides the next step.";

/** The nudge to a task the Firstmate declared an internal step (`shape.internal_step`). */
export const IDLE_STEP_NUDGE_TEXT = `${IDLE_OPENING} ${STEP_ANSWER_WORDS} Either ${STEP_FINISH_WORDS}`;

/**
 * A captain-asked answer task shows its outcome on a card marked answering.
 * Its saved answer waits for explicit Done, never the minimize corner.
 * Other acknowledged work reaches settlement through the typed `finished`
 * report flag, not the word "finished" in prose.
 */
const ANSWER_WORDS =
  "This task's deliverable is an answer, shown on your card marked answering; it takes no merge card.";

/** How the nudge asks an answer task to finish: the typed flag, never the words. */
function answerFinishWords(mode?: AppToolWordsMode): string {
  // i18n-exempt: served to the crewmate, never shown to a person
  return `when nothing is left for you, ${appTool("report", mode)} with finished true - saying so in words does not close the task - or say what blocks you.`;
}

function idleAnswerNudgeText(mode?: AppToolWordsMode): string {
  return `${IDLE_OPENING} ${ANSWER_WORDS} Either post that card, or ${answerFinishWords(mode)}`;
}

export const IDLE_ANSWER_NUDGE_TEXT = idleAnswerNudgeText("tools");

/**
 * The nudge while a note is up on the task (FI3-438). A note does not hold
 * the turn, so the ladder still nudges, but it names the note: a crewmate
 * whose outcome it is says it waits, and is never asked to post it again.
 * A declared internal step is asked for its answer, never a completion card.
 */
export function idleNoteNudgeText(
  note: WakeNote,
  step = false,
  answer = false,
  stop?: KeptMergeStop,
): string {
  const noted = `You stopped with nothing running, and the note "${note.title}" (${note.id}) is up, asking the captain nothing.${stop ? ` ${keptMergeStopWords(stop)}` : ""}`;
  const waits = `If that note is your outcome and only the captain can act next, ${appTool("report")} with waiting_on_captain naming it; do not post it again.`;
  if (step) return `${noted} ${STEP_ANSWER_WORDS} ${waits} Otherwise either ${STEP_FINISH_WORDS}`;
  if (answer) return `${noted} ${ANSWER_WORDS} ${waits} Otherwise, ${answerFinishWords()}`;
  return `${noted} ${waits} Otherwise either finish - report under the five headings and emit your merge card - or say what blocks you.`;
}

/**
 * The kept merge's stop in the nudge (INF-12323): on Dec 11 the nudge named only the
 * merge note, and its crewmate answered from an earlier summary that every check passed
 * while one cancelled check in the host's reading kept the change out of every batch.
 */
function keptMergeStopWords(stop: KeptMergeStop): string {
  const red =
    stop.red.length > 0
      ? // i18n-exempt: served to the crewmate, never shown to a person
        ` The host's own reading of that version has these checks red: ${stop.red.map((name) => JSON.stringify(name)).join(", ")}.`
      : "";
  // i18n-exempt: served to the crewmate, never shown to a person
  return `The kept approval of your change has not merged: it stopped at ${stop.head} because ${mergeWaitWords(stop.on)}.${red} Read that reading with ${appTool("check_change")} before you answer, never an earlier report's summary. When a red check is not your change's own, such as a cancelled duplicate run, rerun it or fix it; when only the captain can pass it, ${appTool("report")} with needs_firstmate naming it.`;
}

function idleThreadNudgeDefault(mode?: AppToolWordsMode): string {
  return `The captain wrote under your card and you have not answered: answer in the thread with ${appTool("reply", mode)}, or pass your answer as the reply of your ${appTool("emit_card", mode)} revision, naming their message in answers_message.`;
}

export const IDLE_THREAD_NUDGE_TEXT = idleThreadNudgeDefault("tools");

/**
 * The nudge naming the cards the captain wrote under (INF-990 friction 4):
 * a crewmate with another card, or one it already closed, answers the
 * card that waits rather than the one it last touched.
 */
export function idleThreadNudgeText(waiting?: readonly WakeNote[], merge = false): string {
  const asked = !waiting?.length
    ? idleThreadNudgeDefault()
    : `The captain wrote under your ${waitingCardWords(waiting)} and you have not answered: answer in ${waiting.length === 1 ? "that card's" : "each card's"} thread with ${appTool("reply")}, naming its card_id, or pass your answer as the reply of ${waiting.length === 1 ? "that card's" : "its"} ${appTool("emit_card")} revision under the same id, naming their message in answers_message.`;
  return merge ? `${asked} ${mergeThreadWords()}` : asked;
}

/**
 * The merge-card rule of the thread steer (`THREAD_STEER_PREAMBLE`), repeated
 * when the nudge names a merge card (INF-8206): a thread answer there
 * returns the card at once, before the revised version is ready.
 */
// i18n-exempt: served to the crewmate, never shown to a person
function mergeThreadWords(mode?: AppToolWordsMode): string {
  return `On your merge card, when their words change the work, do not answer before the revised version is ready: post one line with ${appTool("reply", mode)} and interim true saying what you are doing, then answer with the revised card once the checks on the version you pushed pass. The app keeps the card from them until then.`;
}

type NamedTask = { id: string; key: string; title: string };

/**
 * Why a task counts as begun work (INF-3846 piece 2): it sits under a parent
 * where building work has started (`part`, naming the parent), started work
 * waits on it (`waited-on`, naming that work, and `via`, the parent above it
 * that work waits on when it is not the task itself), or it started itself
 * (`started`). A crewmate's filing nobody judged is not begun work: it is
 * read because a crewmate filed it from its origin (`filed`).
 */
export type NextMoveBegun =
  | { why: "part"; task: NamedTask }
  | { why: "waited-on"; task: NamedTask; via?: NamedTask }
  | { why: "started" }
  | { why: "filed"; task: NamedTask };

/**
 * A change its crew stopped (#357): the first mate starts it only on the
 * captain's words or on the reason that cleared, and the host keeps every
 * review handoff until that start.
 */
function crewStopWake(facts: { key: string; task: WakeTask; standingMs: number }, stop: CrewStop) {
  // i18n-exempt: served to the first mate's model, never shown to a person
  const who = stop.by === "review" ? `its review ${stop.review ?? ""}` : "its crewmate";
  return `[fm-op] task ${facts.key} "${facts.task.title}" was stopped by ${who} ${formatDurationShort(facts.standingMs)} ago and waits in the backlog: ${stop.why}. ${crewStopRule(stop)}; otherwise put the stop to the captain on a card naming it in task_id, and when they say to keep it waiting, record that with update_task captain_stop true; or drop it with update_task drop and a reason if it is no longer needed. You are told this once: if it still stands after this turn, the app shows the captain one card about it.`;
}

/** What a crew stop holds and the only starts it takes, for each wake that meets one. */
function crewStopRule(stop: CrewStop): string {
  // i18n-exempt: served to the first mate's model, never shown to a person
  return `It waits until ${stop.until}. While it waits nothing returns to review and no review handoff reaches it. Start it with update_task start_now only on the captain's words to start it (from naming where they are, or this turn's) or once what it waits for has cleared (reason naming what cleared)`;
}

function begunWords(begun: Exclude<NextMoveBegun, { why: "filed" }>): string {
  if (begun.why === "started") return "it started before";
  const named = `${begun.task.key} "${begun.task.title}"`;
  if (begun.why === "part") return `it is a part of ${named}, where work has started`;
  return begun.via
    ? `started work waits on ${begun.via.key} "${begun.via.title}", which it is a part of: ${named}`
    : `started work waits on it: ${named}`;
}

/** A note up on a task: a card with no actions, which holds no turn. */
export type WakeNote = { id: string; title: string };

export function waitingCardWords(cards: readonly WakeNote[]): string {
  const named = cards.map((card) => `"${card.title}" (${card.id})`);
  return `card${cards.length === 1 ? "" : "s"} ${named.join(" and ")}`;
}

/**
 * The nudge as a typed wake: the ladder's rung 1, and the stall card's
 * Continue. The thread's nudge outranks the note's and the step's: the
 * captain spoke, and its words are the same for a step. A step's words
 * outrank an answer's: its answer goes to the next step, not to a card.
 */
export function idleNudge(
  thread = false,
  note?: WakeNote,
  step = false,
  waiting: readonly WakeNote[] = [],
  answer = false,
  merge = false,
  stop?: KeptMergeStop,
): TypedWake {
  return {
    facts: {
      kind: "idle-nudge",
      thread,
      ...(thread && waiting.length > 0 ? { waiting: [...waiting] } : {}),
      ...(thread && merge ? { merge: true as const } : {}),
      ...(note && !thread ? { note } : {}),
      ...(!thread && stop ? { stop } : {}),
      ...(step && !thread ? { step: true as const } : {}),
      ...(answer && !step && !thread ? { answer: true as const } : {}),
    },
  };
}

const SECOND_WAKE =
  " This is the second time: if nothing is done about it in 30 minutes, the host puts it to the captain on a card of its own.";

/** Typed legacy count notices remain readable, but no longer ask the agents to enforce a hold. */
function retiredCountHold(task: WakeTask): string {
  return `[fm-op] An earlier version recorded a count hold on task ${task.id} "${task.title}". Repair, re-review and rerun count holds are retired. This record places no hold and grants no authorization. Read current facts and judge the next action from your delivery guidance.`;
}

function repeat(wakes: number): string {
  return wakes >= 2 ? SECOND_WAKE : "";
}

function hold(
  held: HoldRefusal["held"],
  task: WakeTask,
  ways: HoldWay[] | undefined,
  text: string,
): HoldRefusal {
  return { held, task: { id: task.id, title: task.title }, ways: ways ?? [], text };
}

export function finishedOpenOnce(finishedAt: number): string {
  return `finished-open:${finishedAt}`;
}

/** The one wake when finished work is still open an hour on (INF-4072, finding 4). */
export function finishedOpenWake(
  task: WakeTask & { key: string },
  finishedAt: number,
  waiting: WaitingMessage[],
  now: number,
): TypedWake {
  return {
    facts: {
      kind: "finished-open",
      task: { id: task.id, title: task.title },
      key: task.key,
      finishedMs: now - finishedAt,
      waiting,
    },
    once: finishedOpenOnce(finishedAt),
  };
}

export const IDLE_WORDS: KindWords<IdleFacts> = {
  "idle-nudge": (facts) => {
    if (facts.thread) return idleThreadNudgeText(facts.waiting, facts.merge === true);
    if (facts.note)
      return idleNoteNudgeText(facts.note, facts.step === true, facts.answer, facts.stop);
    const stop = facts.stop ? ` ${keptMergeStopWords(facts.stop)}` : "";
    if (facts.step) return `${IDLE_STEP_NUDGE_TEXT}${stop}`;
    if (facts.answer) return `${idleAnswerNudgeText()}${stop}`;
    // A change already approved owes no merge card: the stop says what it owes instead.
    return facts.stop ? `${IDLE_OPENING}${stop}` : IDLE_NUDGE_TEXT;
  },
  "idle-stall": (facts, wake) => {
    const state = facts.thread
      ? `since the captain wrote under ${facts.waiting?.length ? waitingCardWords(facts.waiting) : "its card"}, without answering them, and nothing queued will`
      : facts.note
        ? `with nothing running, nothing queued and only the note "${facts.note.title}" (${facts.note.id}) up, which asks the captain nothing`
        : "with nothing running, nothing queued and no card up";
    const noted =
      facts.note && !facts.thread
        ? " If that note is its outcome, steer it to report waiting on the captain naming the note, never to post it again."
        : "";
    const crewmate = facts.crewmate ?? `the crewmate on ${facts.key}`;
    const last = !facts.last
      ? ""
      : facts.last.kind === "report"
        ? ` Its last report: ${facts.last.excerpt}`
        : ` Its last turn ${facts.last.excerpt}`;
    // i18n-exempt: served to the first mate's model, never shown to a person
    const unstarted = facts.unstartedReview
      ? {
          unnudged: "; it waits on its review, so the host did not nudge it",
          review: ` It waits on its review: ${unstartedReviewWords(facts.unstartedReview)}.`,
        }
      : { unnudged: "", review: "" };
    return renderHold(
      hold(
        "idle-stall",
        facts.task,
        wake.ways,
        `[fm-op] ${crewmate} on task ${facts.task.id} "${facts.task.title}" has been idle for ${formatDurationShort(facts.idleMs)} ${state}${facts.nudged ? "; the host's nudge did not move it" : facts.wait ? "; it reported a wait with an end, so the host did not nudge it" : unstarted.unnudged}.${unstarted.review}${noted}${facts.wait && !facts.nudged ? ` Work wait: ${JSON.stringify(facts.wait)}.` : ""}${repeat(facts.wakes)}${last}${heldMergeWords(facts.heldMerge)}`,
      ),
    );
  },
  "idle-asked": (facts) => {
    const crewmate = facts.crewmate ?? `the crewmate on ${facts.key}`;
    const last = facts.last?.kind === "report" ? ` Its report: ${facts.last.excerpt}` : "";
    const reminder =
      facts.wakes >= 3
        ? " This is the last reminder: nothing more is sent about it, and its crew line says it is stalled."
        : " If nothing is done about it in 30 minutes, you are reminded once more.";
    const since =
      "You have not acted on that task since: no steer, card or change to it, and no task built on it or under it was created or started.";
    if (facts.finished)
      return `[fm-op] ${crewmate} on task ${facts.task.id} "${facts.task.title}" declared its work finished ${formatDurationShort(facts.askedMs)} ago with no card of its own up, so nothing is left for it and it is not nudged. ${since}${builtOnText(facts.builtOn)}${reminder} Close the task if the record bears that out, or steer the crewmate with what is still missing.${last}`;
    return `[fm-op] ${crewmate} on task ${facts.task.id} "${facts.task.title}" asked you ${formatDurationShort(facts.askedMs)} ago to act: ${facts.request ?? ""}. ${since}${builtOnText(facts.builtOn)}${reminder} The ask authorizes nothing by itself; the captain's own words do. Act on it, or steer the crewmate to tell it why not.${last}${heldMergeWords(facts.heldMerge)}`;
  },
  "finished-open": (facts) => {
    const waiting =
      facts.waiting.length > 0
        ? ` A message still waits for its crewmate, which holds your close. ${waitingWords(facts.waiting)}`
        : "";
    return `[fm-op] task ${facts.key} "${facts.task.title}" declared its work finished ${formatDurationShort(facts.finishedMs)} ago and is still open, with nothing up for the captain to decide and no reminder about it left to come. Close it with settle_task done if the record bears that out, or steer its crewmate with what is still missing. You are told this once.${waiting}`;
  },
  "backlog-news": (facts) => {
    // i18n-exempt: served to the first mate's model, never shown to a person
    const next = facts.stop
      ? `${facts.stop.by === "review" ? `Its review ${facts.stop.review ?? ""}` : "Its crewmate"} stopped it there: ${facts.stop.why}. ${crewStopRule(facts.stop)}; otherwise leave it parked.`
      : "If the news means it can move, start it with update_task start_now; otherwise leave it parked.";
    return `[fm-op] task ${facts.task.id} "${facts.task.title}" has waited in the backlog for ${formatDurationShort(facts.waitedMs)}, and news from the app reached it there; its crewmate hears it only once it starts again. ${next} You are told this once per stay in the backlog. The news: ${facts.news}`;
  },
  "next-move": (facts) => {
    if (facts.stop) return crewStopWake(facts, facts.stop);
    if (facts.begun.why === "filed") {
      const origin = `${facts.begun.task.key} "${facts.begun.task.title}"`;
      return `[fm-op] task ${facts.key} "${facts.task.title}", a crewmate's filing from ${origin}, has waited on request for ${formatDurationShort(facts.standingMs)} with no verdict, no start, no drop and no stop from the captain, so nobody has judged it. Give it one of four outcomes: start it now with update_task start_now; queue it behind its wait with update_task start_policy when-ready and blocked_by naming the work it waits on; leave it for the captain's Start with update_task verdict and priority, saying why it waits for their Start and what waiting costs; or drop it with update_task drop and a reason, with replaced_by naming the task that covers it when one does. If the captain asked for it to wait, record that with update_task captain_stop true. You are told this once.`;
    }
    const open = facts.stands === "on-request";
    const stands = open
      ? `has waited on request for ${formatDurationShort(facts.standingMs)} for a start nobody has given`
      : `went back to the backlog ${formatDurationShort(facts.standingMs)} ago and waits there for a start`;
    const start = open
      ? "start it with update_task start_now, or start_policy when-ready to start once nothing holds it"
      : "start it with update_task start_now";
    return `[fm-op] task ${facts.key} "${facts.task.title}" is begun work (${begunWords(facts.begun)}), and nothing will move it: it ${stands}, no card of it asks the captain anything, and no stop from the captain is recorded on it. Begun work is always moving, waiting on the captain with a card up, or stopped by the captain. First read its history with tasks: if the captain asked for it to wait, record that with update_task captain_stop true and leave it. Otherwise give it a next move: ${start}; put what holds it to the captain on a card naming it in task_id or related; or drop it with update_task drop and a reason if it is no longer needed. You are told this once: if it still stands after this turn, the app shows the captain one card about it.`;
  },
  "idle-owed": (facts, wake) => {
    if (facts.held !== "captain-gate") return retiredCountHold(facts.task);
    return renderHold(
      hold(
        facts.held,
        facts.task,
        wake.ways,
        `[fm-op] task ${facts.task.id} "${facts.task.title}" is held for the captain${facts.reason ? ` (its crewmate waits on them to ${facts.reason})` : ""} and has had no card up for ${formatDurationShort(facts.idleMs)}: its crewmate cannot move until the captain answers one.${repeat(facts.wakes)}`,
      ),
    );
  },
  "ci-cap": (facts) => retiredCountHold(facts.task),
  "review-cap": (facts) => {
    const rode = facts.findings ? renderReviewVerdict(facts.findings, false) : facts.report;
    return rode ? `${retiredCountHold(facts.task)} ${rode}` : retiredCountHold(facts.task);
  },
};

import { type Card, mergeEffectOf, settleEffectOf } from "@shared/cards";
import type { TaskRecord } from "../storage/taskRecords";
import { cardEmitter, FIRSTMATE_CARD_PREFIX } from "./cardEmit";

/**
 * The action a signed-off card is recorded under (INF-2845, the captain's
 * direction A; the first mate's own cards since INF-6317): its author marked
 * the captain's line under it as saying they are done, and the card ended as
 * Done ends a saved answer.
 */
export const SIGNED_OFF_ACTION_ID = "signed-off";

/** What the host reads before a crewmate's line may sign an answer off. */
export type SignOffFacts = {
  taskId: string;
  /** The card the line names, while it is on the stack. */
  card: Card | undefined;
  record: TaskRecord | undefined;
  answersMessage: number | undefined;
  interim: boolean;
  /** The captain's message the card waits on for its author, if any. */
  waitingOn: number | undefined;
};

/**
 * Why a crewmate's line may not carry `signs_off`, or undefined when it may.
 * Typed facts only: whether the captain's words say they are done is the
 * crewmate's judgment, never the host's (docs/principles.md, "Put ambiguous
 * judgments in agent instructions"). A mark never stands in for a merge, a
 * write, a question still asking or work the card continues.
 */
export function signOffRefusal(facts: SignOffFacts): string | undefined {
  const { card, record } = facts;
  if (facts.answersMessage === undefined) {
    return "signs_off needs answers_message, naming the captain's message that says they are done.";
  }
  if (facts.interim) return "signs_off ends the answer, so it is never an interim line.";
  if (!card || card.taskId !== facts.taskId || cardEmitter(card.id, facts.taskId) !== "crewmate") {
    return "signs_off goes only on your own card while it is on the stack.";
  }
  if (record?.status !== "active" || record.kind !== "work") {
    return "signs_off goes only on the answer of a task that is still open.";
  }
  if (record.shape?.deliverable !== "answer" || card.answering !== true) {
    return "signs_off ends only an answer task's answering card; write the line without it.";
  }
  return sharedRefusal(card, facts);
}

/** The refusals a crewmate's mark and the first mate's share, read off the card. */
function sharedRefusal(
  card: Card,
  facts: Pick<SignOffFacts, "answersMessage" | "waitingOn">,
): string | undefined {
  if (card.asking === true || card.continues === true) {
    return "this card still asks or continues, so the captain's choice on it comes first; write the line without signs_off.";
  }
  if (sendsOnClick(card, false)) {
    return "this card carries something only the captain's click sends, so write the line without signs_off.";
  }
  return waitRefusal("signs_off", facts);
}

/**
 * Whether only the captain's click can answer the card: an action whose
 * effect the host runs (a merge, a settle, a kept write, a required action's
 * Confirm and Not now), a browser hand-off, or a consent its task keeps on
 * it (`allows`, `validation_request`). A mark would drop such a card without
 * the click its effect or consent needs.
 */
function sendsOnClick(card: Card, consent: boolean): boolean {
  const sends = card.actions.some(
    (action) =>
      settleEffectOf(action) !== undefined ||
      mergeEffectOf(action) !== undefined ||
      action.effect?.kind === "request_write" ||
      // A required action's Confirm and Not now (INF-6333 review): a mark
      // would drop the card without completing or deferring the action.
      action.effect?.kind === "host",
  );
  return (
    sends || consent || (card.attachment?.kind === "browser" && Boolean(card.attachment.handoff))
  );
}

/** A mark answers only the captain's message the card waits on. */
function waitRefusal(
  mark: "signs_off" | "settles",
  facts: Pick<SignOffFacts, "answersMessage" | "waitingOn">,
): string | undefined {
  if (facts.waitingOn !== facts.answersMessage) {
    // i18n-exempt: a refusal served only to the author's model
    return facts.waitingOn === undefined
      ? `no message of the captain's waits on this card, so there is nothing to ${mark === "signs_off" ? "sign off" : "settle"}.`
      : `${mark} answers only the captain's message this card waits on (${facts.waitingOn}).`;
  }
  return undefined;
}

/**
 * What the host reads before an author's line may carry `settles` (#454,
 * the captain's pick on INF-11646: "Marked settled by your reply, your
 * words kept as its answer"): the sign-off's facts, the words the mark
 * gives, and whether the card's task keeps a consent on it.
 */
export type SettleFacts = Pick<
  SignOffFacts,
  "card" | "answersMessage" | "interim" | "waitingOn"
> & {
  /** What the author says the captain's reply decided. */
  reason: string;
  /** The line also carries signs_off. */
  signsOff: boolean;
  /** The card's task keeps a marked yes (`allows`) or a live validation question (`validation_request`) on it. */
  consent: boolean;
};

/**
 * Why an author's line may not carry `settles`, or undefined when it may.
 * Unlike a sign-off, the mark ends a decision that still asks or continues:
 * the captain answered it in words instead of a choice, and whether their
 * words decide it is the author's judgment, never the host's
 * (docs/principles.md, "Put ambiguous judgments in agent instructions").
 * The host checks only typed facts, and never lets a mark end a card that
 * only the captain's click can answer.
 */
function settleRefusal(facts: SettleFacts): string | undefined {
  // i18n-exempt: a refusal served only to the author's model
  if (facts.signsOff) return "settles and signs_off are two endings; pass only one.";
  // i18n-exempt: a refusal served only to the author's model
  if (!facts.reason.trim())
    return "settles names what the captain's reply decided, in a few words.";
  if (facts.answersMessage === undefined) {
    // i18n-exempt: a refusal served only to the author's model
    return "settles needs answers_message, naming the captain's message that settled the card.";
  }
  // i18n-exempt: a refusal served only to the author's model
  if (facts.interim) return "settles ends the card, so it is never an interim line.";
  return undefined;
}

/** What a settles mark needs of the card itself, once it is the author's own. */
function settleCardRefusal(card: Card, facts: SettleFacts): string | undefined {
  if (card.actions.length === 0) {
    // i18n-exempt: a refusal served only to the author's model
    return "settles ends a decision's choices, and this card offers none; write the line without settles.";
  }
  if (sendsOnClick(card, facts.consent)) {
    // i18n-exempt: a refusal served only to the author's model
    return "this card carries something only the captain's click sends or allows, so its choices stay; write the line without settles.";
  }
  return waitRefusal("settles", facts);
}

/** Why a crewmate's line may not carry `settles` on a card, or undefined when it may. */
export function crewmateSettleRefusal(
  facts: SettleFacts & Pick<SignOffFacts, "taskId" | "record">,
): string | undefined {
  const early = settleRefusal(facts);
  if (early) return early;
  const { card, record } = facts;
  if (!card || card.taskId !== facts.taskId || cardEmitter(card.id, facts.taskId) !== "crewmate") {
    // i18n-exempt: a refusal served only to the author's model
    return "settles goes only on your own card while it is on the stack.";
  }
  if (record?.status !== "active" || record.kind !== "work") {
    // i18n-exempt: a refusal served only to the author's model
    return "settles goes only on a card of a task that is still open.";
  }
  return settleCardRefusal(card, facts);
}

/** Why the first mate's line may not carry `settles` on a card, or undefined when it may. */
export function firstmateSettleRefusal(facts: SettleFacts): string | undefined {
  // i18n-exempt: refusals served only to the first mate's model
  const early = settleRefusal(facts);
  if (early) return early;
  const { card } = facts;
  if (!card || !card.id.startsWith(FIRSTMATE_CARD_PREFIX)) {
    // i18n-exempt: a refusal served only to the first mate's model
    return "settles goes only on your own card while it is on the stack.";
  }
  return settleCardRefusal(card, facts);
}

/** What the host reads before the first mate's line may sign off its own card. */
export type FirstmateSignOffFacts = Pick<SignOffFacts, "card" | "answersMessage" | "waitingOn">;

/**
 * Why the first mate's line may not carry `signs_off`, or undefined when it
 * may (INF-6317 part 1). The same typed facts as a crewmate's mark, read for
 * the first mate's own card: it answers the message it was shown for, so it
 * has no answer task to check. Without the mark its only way to end the card
 * was close_card, a withdrawal that answers nothing.
 */
export function firstmateSignOffRefusal(facts: FirstmateSignOffFacts): string | undefined {
  const { card } = facts;
  if (facts.answersMessage === undefined) {
    // i18n-exempt: a refusal served only to the first mate's model
    return "signs_off needs answers_message, naming the captain's message that says they are done.";
  }
  if (!card || !card.id.startsWith(FIRSTMATE_CARD_PREFIX)) {
    // i18n-exempt: a refusal served only to the first mate's model
    return "signs_off goes only on your own card while it is on the stack.";
  }
  return sharedRefusal(card, facts);
}

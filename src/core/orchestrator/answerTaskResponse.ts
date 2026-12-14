import { ANSWER_DONE_ACTION_ID } from "@shared/cardLeave";
import type { Card } from "@shared/cards";
import { SETTLED_BY_REPLY_ACTION_ID } from "@shared/endedCard";
import type { TaskRecord } from "../storage/taskRecords";
import { cardEmitter } from "./cardEmit";
import { SIGNED_OFF_ACTION_ID } from "./cardSignOff";

/** A terminal response to the task's own result, never an intermediate consent. */
export function taskResultResponse(
  card: Card,
  record: TaskRecord | undefined,
  action: string,
  by: "captain" | "firstmate" | "crewmate" | "host",
): boolean {
  // A line its crewmate signed off is the captain's words, judged by it (INF-2845).
  const signedOff = action === SIGNED_OFF_ACTION_ID && by === "crewmate";
  // A decision the captain's reply settled, as its crewmate marked it (#454):
  // their words answer it as their choice on it would.
  const settled = action === SETTLED_BY_REPLY_ACTION_ID && by === "crewmate";
  // The app's choice under a Decision cards setting answers as the captain's
  // click would: the setting is the captain's grant (docs/fleet.md).
  if ((by !== "captain" && by !== "host" && !signedOff && !settled) || !card.taskId) return false;
  if (record?.status !== "active" || record.kind !== "work") return false;
  if (cardEmitter(card.id, card.taskId) !== "crewmate") return false;
  if (card.continues || card.awaiting === "answer") return false;
  if (card.actions.some((entry) => entry.effect?.kind === "request_write")) return false;
  if (card.attachment?.kind === "browser" && card.attachment.handoff) return false;
  if (signedOff) return card.answering === true && record.shape?.deliverable === "answer";
  if (settled) return true;
  // A put-off (INF-3846 piece 3) answers later, when the same card is back,
  // and Critique (#426) answers nothing: the plan stays up for its choice.
  if (card.actions.some((entry) => entry.id === action && (entry.until || entry.critique)))
    return false;
  // A declared choice retains its own meaning; bare close and put-away never receipt an answer.
  if (card.actions.some((entry) => entry.id === action)) return true;
  return action === ANSWER_DONE_ACTION_ID && card.answering === true && card.actions.length === 0;
}

/** The same terminal choice that closes an answer task, for ask acceptance. */
export function answerTaskChoice(
  card: Card,
  record: TaskRecord | undefined,
  action: string | undefined,
): boolean {
  return (
    action !== undefined &&
    card.actions.some((entry) => entry.id === action) &&
    record?.shape?.deliverable === "answer" &&
    taskResultResponse(card, record, action, "captain")
  );
}

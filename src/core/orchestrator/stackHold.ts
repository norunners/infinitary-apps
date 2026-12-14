import { type Card, onStage } from "@shared/cards";
import type { StageHold } from "./cardStage";

/**
 * Why the captain's stack does not show an open card (docs/card-threads.md,
 * "Why a card is off the stack"), read from the stage's typed facts: the
 * card's saved wait and what the stage holds on it (`StageHold`). The
 * agents' card reads serve it, so neither points the captain to a card
 * they cannot see.
 *
 * - `merge`: a story note of a task that merges on its own, held until its
 *   merge has a result (INF-2533);
 * - `close-out`: written on and waiting for its writer's close-out;
 * - `answer`: sent away on a captain's reply by an older version, waiting
 *   for its author's answer;
 * - `aside`: the captain put it aside.
 */
export type StackHold =
  | { why: "merge" }
  | { why: "close-out"; writer: Writer }
  | { why: "answer" }
  | { why: "aside" };

type Writer = { kind: "firstmate" } | { kind: "crewmate"; taskId: string } | { kind: "author" };

/** A card the captain put aside keeps its turn without being on screen (INF-1879). */
export function keepsCaptainTurn(hold: StackHold | undefined): boolean {
  return !hold || hold.why === "aside";
}

/** The hold on a card as the stage stages it, or undefined while the stack shows it. */
export function stackHold(card: Card, hold: StageHold): StackHold | undefined {
  if (!onStage(card)) {
    // A story note's merge wait is a close-out wait the author's close-out
    // does not end (`CardRelease.release`), so it is read first.
    if (hold.forMerge) return { why: "merge" };
    if (card.awaiting === "answer") return { why: "answer" };
    return { why: "close-out", writer: writerOf(card, hold) };
  }
  if (card.minimized || hold.aside) return { why: "aside" };
  return undefined;
}

/** The writer whose close-out releases the card: another writer's, else its author's. */
function writerOf(card: Card, hold: StageHold): Writer {
  if (hold.writer === "firstmate") return { kind: "firstmate" };
  if (hold.writer?.startsWith("crewmate:"))
    return { kind: "crewmate", taskId: hold.writer.slice("crewmate:".length) };
  if (card.author === "firstmate") return { kind: "firstmate" };
  if (card.author === "crewmate" && card.taskId) return { kind: "crewmate", taskId: card.taskId };
  return { kind: "author" };
}

/** The hold as an agent reads it; `key` names a task by its key. */
export function stackHoldWords(hold: StackHold, key: (taskId: string) => string): string {
  // i18n-exempt: served to the first mate and crew on their card reads, never shown to a person
  const off = "held off the captain's stack, so the captain cannot see it now";
  // i18n-exempt: served to the first mate and crew on their card reads, never shown to a person
  switch (hold.why) {
    case "merge":
      return `${off}: a story note of a task that merges on its own, shown once its merge has a result`;
    case "answer":
      return `${off}: waiting for its author's answer to the captain's reply`;
    case "aside":
      return "put aside by the captain: off their stack until they bring it back or its author answers on it";
    case "close-out":
      switch (hold.writer.kind) {
        case "firstmate":
          return `${off}: shown when the first mate's turn ends`;
        case "crewmate":
          return `${off}: shown when the crewmate on ${key(hold.writer.taskId)} reports or its turn ends`;
        case "author":
          return `${off}: shown when its author's work ends`;
      }
  }
}

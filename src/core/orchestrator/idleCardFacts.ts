import { type Card, cardWord } from "@shared/cards";
import type { TaskGate } from "../storage/taskRecords";
import { cardEmitter } from "./cardIds";
import { asksAbout } from "./reviewCard";
import { keepsCaptainTurn, type StackHold } from "./stackHold";

/** Open is a lifecycle fact, not a witness that the captain has something to answer. */
export function idleCardFacts(
  cards: Iterable<Card>,
  holdOf: (id: string) => StackHold | undefined,
  tasks: Parameters<typeof asksAbout>[2],
  taskId: string,
  gate: TaskGate | null,
  waiting: boolean,
  finished: boolean,
) {
  let decision = false;
  let any = false;
  let own = false;
  let aside = false;
  let shown = false;
  for (const card of cards) {
    const named = gate?.kind === "captain" && gate.ref === card.id;
    const about = asksAbout(card, taskId, tasks);
    if (!named && !about) continue;
    const holdsDecision = named || cardWord(card) === "decision";
    const crew = about && cardEmitter(card.id, card.taskId ?? taskId) === "crewmate";
    const hold = holdOf(card.id);
    if (!keepsCaptainTurn(hold)) continue;
    any = true;
    decision ||= holdsDecision;
    own ||= crew;
    if (holdsDecision || waiting || (finished && crew)) {
      if (hold) aside = true;
      else shown = true;
    }
  }
  return { decision, any, own, aside: aside && !shown };
}

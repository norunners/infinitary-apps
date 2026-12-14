import { cardAnswerLines } from "@shared/cardAnswerLines";
import { DECLINE_ACTION_ID } from "@shared/cardLeave";
import { anythingElseOf, type PastCard } from "@shared/cards";
import { SETTLED_BY_REPLY_ACTION_ID } from "@shared/endedCard";
import { cardChoiceQuestions } from "../pi/cardLint";
import { answersWithAuthorWordsMarked } from "./readerData";

/** A refusal's words for a repeated question; a scripted stand-in recognizes them. */
// i18n-exempt: part of a refusal served to the card's author, never shown to a person
export const ANSWERED_QUESTION_WORDS = "already answered this question";

/**
 * The refusal of a card that asks the captain a question they already
 * answered (INF-6523 part 4) or declined with the app's Decline (INF-9684
 * part 3), or undefined. A question repeats one on a closed card when both
 * carry the same control name with the same option values, whatever the
 * title, legend or body say, and the captain closed the earlier card with
 * either the app's Decline or a choice that is neither an author's own
 * declining choice nor a put-off. A non-Decline choice settles only a
 * question named in its answers; the app's Decline settles every choice
 * question on the card. Only the newest such card counts, so a question
 * asked again on purpose is settled by its latest answer or decline, and
 * `asks_again` naming that card sends it once more. The refusal shows the
 * earlier question, its options, the choice and answers (or the decline
 * and any words the captain typed) and when, because the author judges
 * whether the question is really the same; `mark` serves an unsafe data
 * reader's card's words as data. The earlier cards are read only for a
 * body that asks a choice question. A card its author marked as settled by
 * the captain's reply (#454) settles every choice question on it, as the
 * Decline does, and the refusal quotes the captain's words it kept.
 */
export function answeredQuestionRefusal(
  body: string,
  earlier: () => readonly PastCard[],
  pass: { revising?: string; asksAgain?: string },
  mark: (card: PastCard, words: string) => string,
): string | undefined {
  const asked = cardChoiceQuestions(body).filter((question) => question.values.length > 0);
  if (asked.length === 0) return undefined;
  const settled = earlier()
    .filter((past) => past.id !== pass.revising && settledBy(past))
    .sort((a, b) => b.ending.at - a.ending.at);
  for (const question of asked) {
    const newest = settled.flatMap((past) => {
      const match = cardChoiceQuestions(past.body).find(
        (entry) => entry.name === question.name && sameValues(entry.values, question.values),
      );
      return match &&
        (isCaptainDecline(past) ||
          isSettledByReply(past) ||
          past.answers.some((entry) => entry.name === question.name))
        ? [{ past, match }]
        : [];
    })[0];
    if (!newest || newest.past.id === pass.asksAgain) continue;
    const { past, match } = newest;
    const words = (text: string) => mark(past, text);
    // i18n-exempt: part of a refusal served to the card's author, never shown to a person
    const questionLine = `Its question "${words(question.name)}"${match.legend ? ` asked: ${JSON.stringify(words(match.legend))}` : ""}, with the options ${match.values.map((value) => JSON.stringify(words(value))).join(", ")}.`;
    if (isSettledByReply(past)) {
      const typed = anythingElseOf(past.answers);
      // i18n-exempt: a refusal served to the card's author, never shown to a person
      return [
        `Card refused: the captain ${ANSWERED_QUESTION_WORDS} on card "${past.id}" ("${words(past.title)}") in a reply its author marked as settling it, closed at ${new Date(past.ending.at).toISOString()}.`,
        questionLine,
        ...(typed !== undefined ? [`Their words: ${JSON.stringify(words(typed))}`] : []),
        `That reply settles the question: act on it and raise no card for it. If the facts it was settled on changed, emit again with asks_again {card: "${past.id}", why}, and open the card with their earlier reply and what changed. A different question that only shares this name takes a name of its own. Nothing was shown.`,
      ].join("\n");
    }
    if (isCaptainDecline(past)) {
      const typed = anythingElseOf(past.answers);
      // i18n-exempt: a refusal served to the card's author, never shown to a person
      return [
        `Card refused: the captain declined every choice on card "${past.id}" ("${words(past.title)}"), closed at ${new Date(past.ending.at).toISOString()}.`,
        questionLine,
        ...(typed !== undefined ? [`Their words: ${JSON.stringify(typed)}`] : []),
        `That decline settles the question: act on it and raise no card for it. If the facts it was declined on changed, emit again with asks_again {card: "${past.id}", why}, and open the card with their earlier decline and what changed. A different question that only shares this name takes a name of its own. Nothing was shown.`,
      ].join("\n");
    }
    // i18n-exempt: part of a refusal served to the card's author
    const choice = words(past.ending.label ?? past.ending.actionId ?? "an action");
    const answers = cardAnswerLines(answersWithAuthorWordsMarked(past.answers, words));
    // i18n-exempt: a refusal served to the card's author, never shown to a person
    return [
      `Card refused: the captain ${ANSWERED_QUESTION_WORDS} on card "${past.id}" ("${words(past.title)}"), closed at ${new Date(past.ending.at).toISOString()} by choosing "${choice}".`,
      questionLine,
      `Their answers:\n${answers.join("\n")}`,
      `That answer settles the question: act on it and raise no card for it. If the facts it was answered on changed, emit again with asks_again {card: "${past.id}", why}, and open the card with their earlier answer and what changed. A different question that only shares this name takes a name of its own. Nothing was shown.`,
    ].join("\n");
  }
  return undefined;
}

/** Whether the captain closed the card with the app's own Decline. */
function isCaptainDecline(past: PastCard): boolean {
  return (
    past.ending.how === "chose" &&
    past.ending.by === "captain" &&
    past.ending.actionId === DECLINE_ACTION_ID
  );
}

/** Whether its author ended the card as settled by the captain's reply (#454). */
function isSettledByReply(past: PastCard): boolean {
  return (
    past.ending.how === "chose" &&
    past.ending.by !== "captain" &&
    past.ending.actionId === SETTLED_BY_REPLY_ACTION_ID
  );
}

/**
 * Whether the captain settled the card: their own choice or Decline, or a
 * reply its author marked as settling it, never an author's declining
 * choice or a put-off.
 */
function settledBy(past: PastCard): boolean {
  if (isSettledByReply(past)) return true;
  if (past.ending.how !== "chose" || past.ending.by !== "captain") return false;
  if (past.ending.actionId === DECLINE_ACTION_ID) return true;
  const chosen = past.actions.find((action) => action.id === past.ending.actionId);
  return !chosen?.declines && !chosen?.until;
}

function sameValues(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

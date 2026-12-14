import * as m from "@shared/i18n/messages.generated";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { WorkShapeAsk } from "@shared/routingPolicy";
import type { CaptainInputPlace } from "../devices/captainPlaces";
import type { AskRecord } from "../storage/askStore";
import type { SpawnIntent } from "./intentBrief";

/**
 * /feedback while the first mate cannot answer (docs/feedback.md, "When the
 * first mate cannot answer"; the captain's Approve and build on INF-11615's
 * plan, part feedback-when-stuck). /feedback reaches Infinitary's maker only
 * through the first mate, so a first mate that cannot answer stalls the one
 * way to report that it cannot. The app reads two typed facts it holds and
 * then starts the feedback task itself, the way the Feedback runbook's
 * first-mate guide does; otherwise the first mate handles /feedback as
 * every other message. What the words mean stays the crewmate's judgment.
 */

/** Why the app judged the first mate unable to answer. */
export type FirstmateStuck = "turn-failed" | "answer-missing";

/** The Feedback runbook, whose crewmate skill drafts the report. */
export const FEEDBACK_RUNBOOK_ID = "feedback";

/**
 * The typed facts the app holds: whether the first mate's failure card is
 * up (it goes up when a turn fails and comes down when one succeeds), and
 * the newest message the first mate was handed.
 */
export type StuckFacts = {
  failureCardUp: boolean;
  newest?: Pick<AskRecord, "delivery" | "takenBackAt">;
};

/**
 * Its latest turn failed, else the newest message it was handed ended with
 * no answer after its one retry: the message whose missed-message notice the
 * app raised (`unresolved`), whether the captain since chose Leave it or
 * left it up. A message the captain took back says nothing either way.
 */
export function firstmateStuck(facts: StuckFacts): FirstmateStuck | undefined {
  if (facts.failureCardUp) return "turn-failed";
  const newest = facts.newest;
  if (newest?.delivery === "unresolved" && newest.takenBackAt === undefined)
    return "answer-missing";
  return undefined;
}

/** Where the /feedback message was typed, as the guide asks the first mate to pass it on. */
export type FeedbackTypedAt = {
  /** The card it was a reply under. */
  card?: { id: string; title: string };
  /** The task open beside it: its record card, or the crewmate tab it was typed in. */
  task?: { key: string; title: string };
  place?: CaptainInputPlace;
};

function whereTyped(at: FeedbackTypedAt): string {
  // i18n-exempt: served to the crewmate's model, never shown to a person
  const box = at.card
    ? `as a reply under the card "${at.card.title}" (${at.card.id})`
    : at.task
      ? `with task ${at.task.key} ("${at.task.title}") open, in its record or its Crewmate tab`
      : "in the main message box";
  const place = at.place;
  // i18n-exempt: served to the crewmate's model, never shown to a person
  const from = !place
    ? "on this computer"
    : place.kind === "phone"
      ? `from a phone or iPad (${place.name})`
      : place.kind === "computer"
        ? `from the window of the computer ${place.name}`
        : "from the window on this computer";
  // i18n-exempt: served to the crewmate's model, never shown to a person
  return `The captain typed it ${box}, ${from}.`;
}

// i18n-exempt: served to the crewmate's model, never shown to a person
const STUCK_WORDS: Record<FirstmateStuck, string> = {
  "turn-failed": "the first mate's latest turn had failed",
  "answer-missing":
    "the first mate's answer to the captain's newest message had gone missing after its one retry, and the app showed the notice 'Your first mate may have missed your message'",
};

/** The goal of the feedback task the app starts, served to its crewmate. */
// i18n-exempt: served to the crewmate's model, never shown to a person
export const FEEDBACK_TASK_GOAL =
  "Turn the captain's /feedback message into one report for Infinitary's maker with the feedback-report skill, and ask on your card before anything is published.";

/**
 * The feedback task as the guide has the first mate start it: on this
 * computer, in no project, the captain's words verbatim, where they typed
 * them, and the context the app knows. Text served to a model stays English.
 */
export function feedbackTask(
  words: string,
  stuck: FirstmateStuck,
  at: FeedbackTypedAt,
): { title: string; intent: SpawnIntent; shape: WorkShapeAsk } {
  return {
    title: m.feedbackTaskTitle(),
    intent: {
      goal: FEEDBACK_TASK_GOAL,
      userWords: words,
      constraints: [
        { kind: "free", text: whereTyped(at) },
        {
          kind: "free",
          text: `The app started this task itself, not the first mate: when the message was sent, ${STUCK_WORDS[stuck]}. Use it as context for what happened; the captain's words say what the report is about.`,
        },
      ],
    },
    shape: { runs_on_ask: RUNS_ON_THIS_MAC },
  };
}

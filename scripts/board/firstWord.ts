import type { Scenario } from "../../tests/e2e/mockProvider";
import { providerMessages } from "../../tests/e2e/providerRequest";

/**
 * The scoreboard's first-word message: a short question the first mate
 * answers in one request whose first words the stand-in sends at once and
 * whose rest it holds back for REST_MS, the way a model writes its first
 * words and takes its time over the rest. The reply line shows the first
 * words while the turn is still open (docs/composer.md, "The last turn"),
 * so the time to them is the app's own, not the model's.
 */
export const FIRST_WORD_ASK = "What is on the crew's plate right now?";
const LEAD = "Nothing is running yet.";
const REST = "Tell me what you would like the crew to start on.";
/** Long enough that the first words are on screen well before the rest is sent. */
const REST_MS = 1_500;

/** Whether the newest served input ends in one of the first-word asks as the captain's words. */
export function isFirstWordAsk(body: string): boolean {
  const users = providerMessages(body).filter((message) => message.role === "user");
  return (users.at(-1)?.text ?? "").includes(FIRST_WORD_ASK);
}

export function firstWord(): Scenario {
  return () =>
    ({ body, isFirstmate, wantsStream, hasToolResults }) => {
      if (!wantsStream || !isFirstmate || hasToolResults || !isFirstWordAsk(body)) return undefined;
      return { text: `${LEAD} ${REST}`, lead: LEAD, afterMs: REST_MS };
    };
}

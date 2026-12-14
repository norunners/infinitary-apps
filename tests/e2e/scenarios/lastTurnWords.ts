import { emoteMark } from "../../../src/core/orchestrator/emoteMarks";
import { MOCK_FM_DONE_TEXT, type Scenario } from "../mockProvider";

/**
 * Any captain turn carrying this phrase gets the rest of its answer after its
 * salute's mark only once MOCK_SLOW_CLOSE_MS has passed, the way a real
 * model streams its first words and takes its time over the rest: the
 * Firstmate's turn stays open, so what happens mid-turn and what waits for
 * the turn's end differ observably (the reply emotes).
 */
export const SLOW_CLOSE_PROMPT_MARKER = "and take your time closing";

export const MOCK_SLOW_CLOSE_MS = 2_500;

/**
 * The reply line (docs/composer.md "The last turn"): the mock Firstmate
 * answers a turn carrying SALUTE_PROMPT_MARKER with one answer that opens on
 * a salute's emote mark and closes with MOCK_FM_DONE_TEXT, which becomes the
 * turn's reply line. Beside SLOW_CLOSE_PROMPT_MARKER the mark streams at
 * once and the words wait, so the Firstmate's bubble works a while before
 * the reply. A turn carrying WORDLESS_CLOSE_PROMPT_MARKER closes with no
 * words after its tool calls, so the line is the app's typed fallback.
 */
export const SALUTE_PROMPT_MARKER = "salute me";

export const WORDLESS_CLOSE_PROMPT_MARKER = "and close without words";

/**
 * A captain turn carrying this phrase is answered in one request whose first
 * words, WRITING_LEAD, stream at once and whose rest waits
 * MOCK_SLOW_CLOSE_MS: the reply line shows the first words while the turn
 * is still open (docs/composer.md, "The last turn").
 */
export const WRITING_PROMPT_MARKER = "and say it as you write it";

export const WRITING_LEAD = "Reading the crew's work now.";

export const lastTurnWords: Scenario =
  () =>
  ({ isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
    if (!isFirstmate || !wantsStream) return undefined;
    if (!hasToolResults && latestUserTail.includes(SALUTE_PROMPT_MARKER)) {
      const salute = emoteMark("salute");
      const text = `${salute} ${MOCK_FM_DONE_TEXT}`;
      return latestUserTail.includes(SLOW_CLOSE_PROMPT_MARKER)
        ? { text, lead: salute, afterMs: MOCK_SLOW_CLOSE_MS }
        : { text };
    }
    if (!hasToolResults && latestUserTail.includes(WRITING_PROMPT_MARKER)) {
      return {
        text: `${WRITING_LEAD} ${MOCK_FM_DONE_TEXT}`,
        lead: WRITING_LEAD,
        afterMs: MOCK_SLOW_CLOSE_MS,
      };
    }
    if (hasToolResults && latestUserTail.includes(WORDLESS_CLOSE_PROMPT_MARKER)) {
      return { text: "" };
    }
    return undefined;
  };

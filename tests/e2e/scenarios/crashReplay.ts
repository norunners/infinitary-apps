import type { Scenario } from "../mockProvider";

/**
 * A crewmate whose one turn takes the app down every time it runs
 * (crash-mid-turn.spec.ts; docs/inbox.md, "A turn a quit or crash cut"):
 * its turn is held open each time its message arrives, the model still
 * working, and the journey kills the app under it. It never reports.
 */
export const CRASH_REPLAY_PROMPT_MARKER = "keep working through crashes";

export const crashReplay: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream, hasToolResults }) => {
    if (isFirstmate || !wantsStream || !body.includes(CRASH_REPLAY_PROMPT_MARKER)) return undefined;
    return hasToolResults ? { text: "Working." } : { held: true };
  };

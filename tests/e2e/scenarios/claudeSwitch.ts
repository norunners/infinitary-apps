import { PROVIDER_FAILED_RETRY_LINE } from "../../../src/core/orchestrator/wakes";
import { type Scenario, spentPlanRefusal } from "../mockProvider";

/**
 * Work on a spent Claude account moves to another one
 * (docs/claude-client.md, "Moving work between Claude accounts"). The
 * marked crewmate reports once; the captain's next word for it meets a
 * spent plan once `spent.on` is set, the way Anthropic answers a session
 * allowance used up, and is answered with a short report after that. The
 * plan is spent for one request only: the account the work moves to serves.
 * The moved conversation already holds that word, so its retry carries the
 * short retry line in its place (docs/inbox.md, "The honest retry").
 */
export const CLAUDE_SWITCH_MARKER = "tally the anchor chain";
export const CLAUDE_SWITCH_STEER = "and count the shackles too";
export const CLAUDE_SWITCH_FIRST_REPORT = "The anchor chain is tallied: forty fathoms.";
export const CLAUDE_SWITCH_MOVED_REPORT = "The shackles are counted too.";

export function claudeSwitch(spent: { on: boolean; resetsAt: number }): Scenario {
  return () =>
    ({ body, isFirstmate, hasToolResults, latestUserTail }) => {
      if (isFirstmate || !body.includes(CLAUDE_SWITCH_MARKER)) return undefined;
      if (hasToolResults) return { text: "done" };
      const steered =
        latestUserTail.includes(CLAUDE_SWITCH_STEER) ||
        (latestUserTail.includes(PROVIDER_FAILED_RETRY_LINE) && body.includes(CLAUDE_SWITCH_STEER));
      if (!steered)
        return { calls: [{ name: "report", args: { text: CLAUDE_SWITCH_FIRST_REPORT } }] };
      if (spent.on) {
        spent.on = false;
        return { refusal: spentPlanRefusal(spent.resetsAt) };
      }
      return { calls: [{ name: "report", args: { text: CLAUDE_SWITCH_MOVED_REPORT } }] };
    };
}

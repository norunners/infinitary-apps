import { SECRETS_USE_ENDED_LEAD } from "../../../src/core/orchestrator/wakes";
import { SECRETS_COMMAND } from "../../../src/core/secrets/commandWords";
import type { Scenario } from "../mockProvider";
import { calledTool, sinceLastUser } from "../providerRequest";

export const MONDAY_GOAL = "Deploy Monday's fixes to staging through Secrets, on the Mac mini.";
export const TUESDAY_GOAL = "Deploy Tuesday's fixes to staging through Secrets, on the Mac mini.";
export const DEPLOYED = "The staging deploy completed; its output stayed private.";

const quote = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;

/**
 * INF-10598's part 2: a crewmate on a computer that runs work asks Secrets to
 * run the project's `deploy.sh --staging` in its own working copy there, and
 * reports once the run's end reaches it as a wake. Two tasks of the project
 * each run it once. Only the model's choices stand in: the command, the
 * home's card, the saved decision and the wakes are the app's own.
 */
export function alwaysFollowsElsewhere(reference: string): Scenario {
  return () => {
    const asked = new Set<string>();
    return ({ body, isFirstmate, wantsStream, latestUserTail }) => {
      if (isFirstmate || !wantsStream) return undefined;
      const goal = [MONDAY_GOAL, TUESDAY_GOAL].find((one) => body.includes(one));
      if (!goal) return undefined;
      if (!asked.has(goal)) {
        asked.add(goal);
        return {
          calls: [
            {
              name: "bash",
              args: {
                // The shell starts in the task's working copy there.
                command: `${SECRETS_COMMAND} inject --env ${quote(JSON.stringify({ DEPLOY_KEY: reference }))} --reason ${quote(goal)} --id deploy -- /bin/sh "$PWD/deploy.sh" --staging`,
                description: "Run deploy.sh through Secrets",
              },
            },
          ],
        };
      }
      const { user } = sinceLastUser(body);
      if (!(user.includes(SECRETS_USE_ENDED_LEAD) && user.includes(": completed.")))
        return { text: "The protected run is under way; its end arrives as a wake." };
      if (!calledTool(latestUserTail, "report"))
        return { calls: [{ name: "report", args: { text: DEPLOYED, summary: DEPLOYED } }] };
      return { text: "Reported the deploy." };
    };
  };
}

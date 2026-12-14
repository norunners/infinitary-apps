import { SECRETS_USE_ENDED_LEAD } from "../../../src/core/orchestrator/wakes";
import { SECRETS_COMMAND } from "../../../src/core/secrets/commandWords";
import type { Scenario, ScenarioAnswer } from "../mockProvider";
import { calledTool, sinceLastUser } from "../providerRequest";

export const TASK_YES_GOAL = "Upload the release and check it, through Secrets, on the Mac mini.";
export const TASK_YES_REPORT = "Both runs completed; their output stayed private.";

const quote = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;

/**
 * INF-10598's part 1: a crewmate on a computer that runs work asks Secrets to
 * run `upload.sh`, and once that run completes, `check.sh` with the same
 * program and secret. Each run's end reaches it as a wake; after the second it
 * reports. Only the model's choices stand in: the command, the home's card,
 * the allowance and the wakes are the app's own.
 */
export function taskYesElsewhere(cwd: string, reference: string): Scenario {
  return () => {
    let asked = 0;
    const inject = (id: string, script: string): ScenarioAnswer => {
      asked += 1;
      return {
        calls: [
          {
            name: "bash",
            args: {
              command: `cd ${quote(cwd)} && ${SECRETS_COMMAND} inject --env ${quote(JSON.stringify({ DEPLOY_KEY: reference }))} --reason ${quote(TASK_YES_GOAL)} --id ${id} -- /bin/sh ${quote(`${cwd}/${script}`)}`,
              description: `Run ${script} through Secrets`,
            },
          },
        ],
      };
    };
    return ({ body, isFirstmate, wantsStream, latestUserTail }) => {
      if (isFirstmate || !wantsStream || !body.includes(TASK_YES_GOAL)) return undefined;
      if (asked === 0) return inject("upload-run", "upload.sh");
      const { user } = sinceLastUser(body);
      const ended = user.includes(SECRETS_USE_ENDED_LEAD) && user.includes(": completed.");
      // Each completed run's wake stays in the conversation, so their count says which ended.
      const completed = body
        .split(SECRETS_USE_ENDED_LEAD)
        .slice(1)
        .filter((wake) => /^ [\w-]+: completed\./.test(wake)).length;
      if (!ended || completed < asked)
        return { text: "The protected run is under way; its end arrives as a wake." };
      if (asked === 1) return inject("check-run", "check.sh");
      if (!calledTool(latestUserTail, "report"))
        return {
          calls: [{ name: "report", args: { text: TASK_YES_REPORT, summary: TASK_YES_REPORT } }],
        };
      return { text: "Reported both runs." };
    };
  };
}

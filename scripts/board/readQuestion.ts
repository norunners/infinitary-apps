import type { Scenario } from "../../tests/e2e/mockProvider";
import { requestToolNames } from "../../tests/e2e/providerRequest";
import type { ScriptedCall } from "../../tests/helpers/scriptedCalls";

/**
 * The scoreboard's second typed message: a question about two named files
 * in a project, which asks for reading and nothing else. The stand-in
 * answers it the way today's first mate does, which has no tool that reads
 * a file: it starts a crewmate on a read-only task, and that crewmate reads
 * both files, answers on a card and reports. A change to how the app
 * answers such a question changes this script in the same change, so the
 * scoreboard's count follows the app.
 */

export const READ_PROJECT_ID = "repo-board";
export const READ_PROJECT_NAME = "meterlab";
export const READ_FILES = {
  "README.md":
    "# meterlab\n\nA small library that reads a water meter's pulses and turns them into litres.\n\nRun `npm test` to check it.\n",
  "src/meter.ts":
    "/** Litres per pulse for the meter this library reads. */\nexport const LITRES_PER_PULSE = 0.5;\n\nexport function litres(pulses: number): number {\n  return pulses * LITRES_PER_PULSE;\n}\n",
} as const;
export const READ_QUESTION =
  "In meterlab, what does README.md say the project is for, and what does src/meter.ts export? Only read them; change nothing.";
const READ_TITLE = "Read README.md and src/meter.ts in meterlab";
const ANSWER_TITLE = "meterlab reads water meter pulses as litres";
const ANSWER_BODY =
  "<p>README.md says meterlab turns a water meter's pulses into litres.</p>" +
  "<p><code>src/meter.ts</code> exports <code>LITRES_PER_PULSE</code> (0.5) and <code>litres(pulses)</code>.</p>";

function reads(body: string): ScriptedCall[] {
  const claudeClient = requestToolNames(body).includes("Read");
  return Object.keys(READ_FILES).map((path) =>
    claudeClient ? { name: "Read", args: { file_path: path } } : { name: "read", args: { path } },
  );
}

/**
 * The scenario for one stand-in, and whether its crewmate has ended its
 * turn: the answer is on its card, its report is in, and its last step was
 * answered with words alone.
 */
export function readQuestion(): { scenario: Scenario; finished: () => boolean } {
  let answered = false;
  let finished = false;
  const scenario: Scenario =
    () =>
    ({ body, isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
      if (!wantsStream) return undefined;
      if (isFirstmate) {
        if (hasToolResults || !latestUserTail.includes(READ_QUESTION)) return undefined;
        return {
          calls: [
            {
              name: "spawn_crewmate",
              args: {
                title: READ_TITLE,
                goal: "Read README.md and src/meter.ts and answer what the project is for and what the file exports, changing nothing.",
                user_words: READ_QUESTION,
                repo_id: READ_PROJECT_ID,
                constraints: [{ kind: "read-only" }],
              },
            },
          ],
        };
      }
      if (!body.includes(READ_QUESTION)) return undefined;
      if (!hasToolResults) return { calls: reads(body) };
      if (answered) {
        finished = true;
        return { text: "done" };
      }
      answered = true;
      return {
        calls: [
          { name: "emit_card", args: { title: ANSWER_TITLE, body: ANSWER_BODY, answering: true } },
          { name: "report", args: { text: `${ANSWER_TITLE}; the answer is on its card.` } },
        ],
      };
    };
  return { scenario, finished: () => finished };
}

import type { ScriptedCall } from "../../helpers/scriptedCalls";
import type { Scenario } from "../mockProvider";
import { sinceLastUser } from "../providerRequest";

/**
 * A Pi crewmate under the person's own hooks (docs/hooks.md): it runs two
 * shell commands, one a turned-on hook denies before it runs and one an
 * after-call hook fails, each appending a line to the journey's proof file,
 * so the file says what ran.
 */

/** The crewmate's marker, in its task's ask. */
export const HOOKS_MARKER = "count the keel rivets behind the person's hooks";
/** The mark the guard script refuses in a command. */
export const DENY_MARK = "DENY-ME";
/** The line the after-call check fails a command for. */
export const CHECKED_LINE = "keel-checked";

const append = (file: string, line: string, mark = "") =>
  `printf '%s\\n' '${line}' >> '${file}'${mark ? ` # ${mark}` : ""}`;

/** The crewmate's two commands, in order. */
export function hooksCommands(file: string) {
  return { denied: append(file, "keel-denied", DENY_MARK), checked: append(file, CHECKED_LINE) };
}

/**
 * Every tool result the script read, in order, for the journey to assert
 * on: the stand-in runs in the journey's own process.
 */
export const hooksResults: string[] = [];

export function personalHooks(file: string): Scenario {
  const commands = hooksCommands(file);
  return () =>
    ({ body, isFirstmate, wantsStream }) => {
      if (isFirstmate || !wantsStream || !body.includes(HOOKS_MARKER)) return undefined;
      const { user, results } = sinceLastUser(body);
      if (!user.includes(HOOKS_MARKER)) return { text: "" };
      hooksResults.splice(0, hooksResults.length, ...results);
      const bash = (command: string): { calls: ScriptedCall[] } => ({
        calls: [{ name: "bash", args: { command } }],
      });
      if (results.length === 0) return bash(commands.denied);
      if (results.length === 1) return bash(commands.checked);
      if (results.length === 2) return { calls: [{ name: "report", args: { text: "Done." } }] };
      return { text: "Done." };
    };
}

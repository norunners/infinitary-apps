import { settingFrom } from "@shared/envSettings";
import { isAlphaVersion } from "@shared/semver";
import { APP_TOOL_COMMANDS, isBridgedAppTool } from "./appToolRegistry";
import type { AppToolWordsMode } from "./appToolWords";

/**
 * Whether a crewmate's bridged app tools reach it as task commands instead of
 * tools (INF-9584 part 6, `switch`; docs/axi-commands.md, "The switch"). Each
 * runtime has its own switch with an alpha setting and a release setting: an
 * alpha build is one whose version `isAlphaVersion` reads as an alpha, the
 * test the freeze recorder uses, and every other build reads the release
 * setting. Every setting starts off, which serves exactly the tools crewmates
 * had before the switch; turning one on is its own app change (part 9).
 */

/** The runtimes a crewmate runs on, each with its own switch. */
export type AppToolRuntime = "claude" | "pi" | "antigravity";

export type AppToolSwitch = Readonly<
  Record<AppToolRuntime, { readonly alpha: boolean; readonly release: boolean }>
>;

export const APP_TOOL_COMMANDS_SWITCH: AppToolSwitch = {
  claude: { alpha: false, release: false },
  pi: { alpha: false, release: false },
  antigravity: { alpha: false, release: false },
};

/**
 * `INFINITARY_APP_TOOL_COMMANDS`: a test or evaluation run turns commands on
 * whatever the build, for `all` runtimes or a comma-separated list of them
 * (`claude,pi`). It only turns runtimes on; any other word changes nothing.
 */
export const APP_TOOL_COMMANDS_SETTING = "APP_TOOL_COMMANDS";

function runtimeOf(backend: string): AppToolRuntime | undefined {
  return backend === "claude" || backend === "pi" || backend === "antigravity"
    ? backend
    : undefined;
}

/** Whether `backend`'s crewmates are served commands on a build of `version`. */
export function appToolCommandsOn(
  backend: string,
  build: { version: string; env: Readonly<Record<string, string | undefined>> },
  table: AppToolSwitch = APP_TOOL_COMMANDS_SWITCH,
): boolean {
  const runtime = runtimeOf(backend);
  if (!runtime) return false;
  const asked = settingFrom(build.env, APP_TOOL_COMMANDS_SETTING)
    ?.split(",")
    .map((word) => word.trim().toLowerCase());
  if (asked?.includes("all") || asked?.includes(runtime)) return true;
  const setting = table[runtime];
  return isAlphaVersion(build.version) ? setting.alpha : setting.release;
}

/** The words mode a crewmate's session renders in, from whether it is served commands. */
export function appToolWordsFor(commands: boolean): AppToolWordsMode {
  return commands ? "commands" : "tools";
}

/**
 * The bridged tools a session served commands holds in its shell, and the
 * tools it is still served whole: an unsafe data reader's three are never
 * bridged, so they always stay.
 */
export function splitAppCommands<T extends { name: string }>(
  tools: readonly T[],
): { commands: T[]; kept: T[] } {
  const commands: T[] = [];
  const kept: T[] = [];
  for (const tool of tools) (isBridgedAppTool(tool.name) ? commands : kept).push(tool);
  return { commands, kept };
}

/**
 * The prompt's lines for a session served commands: one per command whose
 * verbs it holds, with only those verbs, each saying to read the command's
 * help once before the first use. That help carries every verb's tool
 * description and every field's, word for word, with each field's type and
 * allowed values, so the prompt carries none of it and one read serves every
 * verb.
 */
export function appCommandLines(held: readonly { name: string }[]): string[] {
  const names = new Set(held.map((tool) => tool.name));
  return APP_TOOL_COMMANDS.flatMap((def) => {
    const verbs = def.verbs.filter((entry) => names.has(entry.tool)).map((entry) => entry.verb);
    if (verbs.length === 0) return [];
    // i18n-exempt: served to the crew in English
    return [
      `- \`${def.command}\`: ${def.description} Verbs: ${verbs.join(", ")}. Read \`${def.command} --help\` once before first use: it lists every verb's flags and fields.`,
    ];
  });
}

/** The prompt's block for a session served commands, led by what they are. */
export function appCommandsNote(held: readonly { name: string }[]): string | undefined {
  const lines = appCommandLines(held);
  if (lines.length === 0) return undefined;
  // i18n-exempt: served to the crew in English
  return [
    "The app's tools for this task are commands in your shell; each answers for this task alone:",
    ...lines,
  ].join("\n");
}

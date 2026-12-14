import { readdirSync, readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";

/**
 * Which of the Claude client's own tools and skills a crewmate's coding
 * session is sent (INF-4201 and INF-9559, the captain's answers): a tool sent
 * whole or a skill listed in context rides every call a crewmate makes, so
 * only the ones crewmates use are kept. The four removed client tools either
 * duplicate what the app does or reach past its record; every other client
 * tool goes by name only and loads through ToolSearch on request. For skills,
 * the SDK's `skills` kept list holds every staged project, personal, plugin
 * and runbook skill plus the two bundled client skills crewmates use, so
 * every other bundled skill — and any new one — stays off.
 */

/**
 * The client tools sent whole. Every other client tool, a future one
 * included, goes by name only; the app's own tools are always sent whole.
 */
// i18n-exempt: the client's own tool names
export const CLAUDE_KEPT_CLIENT_TOOLS = [
  "Bash",
  "Read",
  "Edit",
  "Write",
  "Skill",
  "ToolSearch",
  "Agent",
] as const;

/**
 * The client tools a crewmate never gets: Workflow, which the app's programs
 * replace; ScheduleWakeup, the client's own repeat mode, where the report
 * tool's check-back wakes a crewmate; ReportFindings, for a review view the
 * app has none of; and ListAgents, messages between sessions that bypass
 * the app's record.
 */
// i18n-exempt: the client's own tool names
export const CLAUDE_REMOVED_CLIENT_TOOLS = [
  "Workflow",
  "ScheduleWakeup",
  "ReportFindings",
  "ListAgents",
] as const;

/**
 * The bundled client skills a crewmate's coding session keeps (INF-9559,
 * piece A). Every other bundled client skill — and any new one — stays off
 * because the session passes the SDK's `skills` option as a kept list.
 */
// i18n-exempt: the client's own skill names
export const CLAUDE_KEPT_BUNDLED_SKILLS = ["dataviz", "claude-api"] as const;

/**
 * The kept skill list a crewmate's coding session hands the SDK's `skills`
 * option: every staged project, personal, plugin and runbook skill, plus the
 * two bundled client skills crewmates use.
 */
export function claudeKeptClientSkills(staged: readonly string[] = []): string[] {
  return [...staged, ...CLAUDE_KEPT_BUNDLED_SKILLS];
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: mirrors the Claude SDK's skill-name validator
const SDK_FORBIDDEN_SKILL_CHARS = /[(),\u0000-\u001f\u007f-\u009f]/;

function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/**
 * Whether the Claude Agent SDK accepts `name` in `Options.skills` without
 * throwing inside `query()`: non-empty, well-formed UTF-16, no surrounding
 * white space, no parentheses, commas or control characters, no wildcard
 * suffix, no leading slash, no doubled backslash and no trailing backslash.
 */
export function isSdkSkillName(name: string): boolean {
  if (name.trim() === "" || name !== name.trim() || hasLoneSurrogate(name)) return false;
  if (SDK_FORBIDDEN_SKILL_CHARS.test(name)) return false;
  if (name === "*" || name.endsWith(":*") || name.endsWith(" *")) return false;
  if (name.startsWith("/") || name.includes("\\\\") || name.endsWith("\\")) return false;
  return true;
}

/** The name the app's own tools plugin is loaded under. */
export const CLAUDE_TOOLS_PLUGIN = "infinitary-tools";

/** Where a coding session stages the tools plugin, inside its staging folder. */
export const CLAUDE_TOOLS_PLUGIN_DIR = "tools-plugin";

/**
 * The plugin's hooks module, in the client's own module format: its
 * `tool.describe` event asks a plugin how each tool is declared, and an
 * answer with `isDeferred` sends the tool by name only. A tool on a server
 * (`mcp__`) is never touched, so the app's own tools keep their
 * always-load. A client without the event never calls it and sends every
 * tool whole, as before.
 */
export function claudeToolsHooksModule(kept: readonly string[] = CLAUDE_KEPT_CLIENT_TOOLS): string {
  return [
    `const KEPT = new Set(${JSON.stringify(kept)});`,
    "export function register(on) {",
    '  on("tool.describe", async ($, e, next) => {',
    "    const described = await next(e);",
    '    if (KEPT.has(e.tool) || String(e.tool).startsWith("mcp__")) return described;',
    "    return { ...described, isDeferred: true };",
    "  });",
    "}",
    "",
  ].join("\n");
}

/**
 * Stage the tools plugin in `dir`: an app-written manifest and the hooks
 * module, rebuilt at each attach.
 */
export async function stageClaudeToolsPlugin(
  dir: string,
  kept: readonly string[] = CLAUDE_KEPT_CLIENT_TOOLS,
): Promise<string> {
  await rm(dir, { recursive: true, force: true });
  await mkdir(join(dir, ".claude-plugin"), { recursive: true });
  await mkdir(join(dir, "hooks"));
  await writeFile(
    join(dir, ".claude-plugin", "plugin.json"),
    // i18n-exempt: the client reads it, never a person.
    JSON.stringify({
      name: CLAUDE_TOOLS_PLUGIN,
      description: "Sends rarely used client tools by name only.",
    }),
  );
  await writeFile(join(dir, "hooks", "hooks.json"), JSON.stringify({ modules: ["./register.js"] }));
  await writeFile(join(dir, "hooks", "register.js"), claudeToolsHooksModule(kept));
  return dir;
}

function frontmatterOf(markdown: string): string | undefined {
  const opening = /^\uFEFF?---\s*\n/.exec(markdown);
  if (!opening) return undefined;
  const rest = markdown.slice(opening[0].length);
  const end = rest.search(/^---/m);
  return end < 0 ? rest : rest.slice(0, end);
}

/**
 * Whether a SKILL.md declares hooks of its own. The client registers a
 * skill's frontmatter `hooks` when the skill loads and runs them like any
 * other hook. With the tools plugin loaded the session cannot turn every
 * hook off (`disableAllHooks` also stops the plugin's module), so a skill
 * that declares hooks is what keeps a session's hooks off or is refused.
 * Fails closed: a `hooks` key at any depth of the frontmatter, in block or
 * flow style, quoted or not, counts, and so does a file that cannot be read.
 * The frontmatter read here holds at least what the client reads: it opens
 * where the client's does (`---`, then any white space, after a byte order
 * mark) and runs to the first line starting with `---`, or the file's end,
 * while the client stops at the first `---` anywhere.
 */
export function skillDeclaresHooks(markdown: string): boolean {
  const frontmatter = frontmatterOf(markdown);
  if (frontmatter === undefined) return false;
  return /(^[ \t]*|[{,[][ \t]*)["']?hooks["']?[ \t]*:/m.test(frontmatter);
}

/** A staged skill as the client may name it: its folder and its frontmatter's name. */
type StagedSkill = { plugin?: string; names: string[]; declaresHooks: boolean };

function pluginNameOf(plugin: string): string | undefined {
  try {
    const manifest = JSON.parse(
      readFileSync(join(plugin, ".claude-plugin", "plugin.json"), "utf8"),
    ) as {
      name?: unknown;
    };
    return typeof manifest.name === "string" && manifest.name.length > 0
      ? manifest.name
      : undefined;
  } catch {
    return undefined;
  }
}

function stagedSkills(plugins: readonly string[]): StagedSkill[] {
  return plugins.flatMap((plugin) => {
    const pluginName = pluginNameOf(plugin);
    let folders: string[];
    try {
      folders = readdirSync(join(plugin, "skills")).sort();
    } catch {
      return [];
    }
    return folders.flatMap((folder) => {
      let text: string;
      try {
        text = readFileSync(join(plugin, "skills", folder, "SKILL.md"), "utf8");
      } catch (error) {
        // A skill that is gone lists nothing; one that cannot be read counts as declaring.
        return (error as NodeJS.ErrnoException).code === "ENOENT"
          ? []
          : [{ plugin: pluginName, names: [folder], declaresHooks: true }];
      }
      const frontmatter = frontmatterOf(text);
      const named = frontmatter
        ? /^name:[ \t]*["']?([^"'#\r\n]+?)["']?[ \t]*(#.*)?$/m.exec(frontmatter)?.[1]?.trim()
        : undefined;
      const names = named && named !== folder ? [folder, named] : [folder];
      return [{ plugin: pluginName, names, declaresHooks: skillDeclaresHooks(text) }];
    });
  });
}

/**
 * Every staged skill qualified with its plugin's name (`<plugin>:<skill>`),
 * for the client SDK's `skills` kept list. Plugin-qualified names match only
 * the staged plugin's own skill and never enable a bundled skill of the same
 * bare name. Because the client names a plugin skill by its folder, any
 * staged skill whose folder alias the SDK would refuse is returned in
 * `unkept` so the attach omits `skills` rather than failing to start or
 * hiding that skill; refused frontmatter aliases are simply dropped.
 */
export function stagedSkillNames(plugins: readonly string[]): {
  kept: string[];
  unkept: string[];
} {
  const kept: string[] = [];
  const unkept: string[] = [];
  for (const skill of stagedSkills(plugins)) {
    if (!skill.plugin) continue;
    const [folder, ...aliases] = skill.names;
    if (!folder) continue;
    const folderAlias = `${skill.plugin}:${folder}`;
    if (!isSdkSkillName(folderAlias)) {
      unkept.push(folderAlias);
      continue;
    }
    kept.push(folderAlias);
    for (const alias of aliases) {
      const qualified = `${skill.plugin}:${alias}`;
      if (isSdkSkillName(qualified)) kept.push(qualified);
    }
  }
  return { kept: [...new Set(kept)], unkept: [...new Set(unkept)] };
}

/**
 * Whether any skill staged in these plugin folders declares hooks, read at
 * an attach; such a session keeps every hook off.
 */
export function stagedSkillsDeclareHooks(plugins: readonly string[]): boolean {
  return stagedSkills(plugins).some((skill) => skill.declaresHooks);
}

// i18n-exempt: the model reads it, never a person.
const SKILL_HOOKS_REFUSAL =
  "This skill declares hooks of its own, and hooks a skill declares do not run in this session, so it was not loaded.";

// i18n-exempt: the model reads it, never a person.
const UNCHECKED_SKILL_REFUSAL =
  "A skill staged in this session now declares hooks, and this call names no skill the app could check, so it was not loaded.";

/**
 * The gate the client asks before each Skill call while hooks are on: it
 * refuses a staged skill whose SKILL.md declares hooks now, such as one
 * edited after the attach checked it. A skill named with or without its
 * plugin is matched in every staged plugin by its folder and its
 * frontmatter's name. Fails closed: while any staged skill declares hooks,
 * a call whose skill cannot be read or matches no staged skill is refused
 * too, since the client may know that skill by a name this gate missed.
 */
export function claudeSkillHooksGate(plugins: readonly string[]): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== "PreToolUse" || input.tool_name !== "Skill") return {};
    const skills = stagedSkills(plugins);
    if (!skills.some((skill) => skill.declaresHooks)) return {};
    const named = (input.tool_input as { skill?: unknown } | undefined)?.skill;
    const name =
      typeof named === "string" ? (named.replace(/^\//, "").split(":").at(-1) ?? "") : "";
    const matched = skills.filter((skill) => skill.names.includes(name));
    const reason =
      matched.length === 0
        ? UNCHECKED_SKILL_REFUSAL
        : matched.some((skill) => skill.declaresHooks)
          ? SKILL_HOOKS_REFUSAL
          : undefined;
    return reason
      ? {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: reason,
          },
        }
      : {};
  };
}

/** The client's own web search tool. */
// i18n-exempt: the client's own tool name
export const CLAUDE_WEB_SEARCH_TOOL = "WebSearch";

/** What a WebSearch call refused by `claudeWebSearchGate` answers; the activity line reads it as nothing searched. */
// i18n-exempt: served to the crewmate's model as a refused call
export const WEB_SEARCH_OFF_REFUSAL =
  "Refused: Claude is switched off for web search in Settings, so nothing was searched. Use web_search if you have it, or addresses you know.";

/**
 * The gate the client asks before each WebSearch call of a session opened
 * while Claude's row of the Web search list was on (docs/web-search.md): it
 * refuses the call once the row is off, so a switch turned off reaches a
 * session already open.
 */
export function claudeWebSearchGate(allowed: () => boolean | Promise<boolean>): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== "PreToolUse" || input.tool_name !== CLAUDE_WEB_SEARCH_TOOL)
      return {};
    if (await allowed()) return {};
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: WEB_SEARCH_OFF_REFUSAL,
      },
    };
  };
}

/** Hands each WebSearch call's output to `onResult`, as the client returns it. */
export function claudeWebSearchResults(onResult: (output: unknown) => void): HookCallback {
  return async (input) => {
    if (input.hook_event_name === "PostToolUse" && input.tool_name === CLAUDE_WEB_SEARCH_TOOL)
      onResult(input.tool_response);
    return {};
  };
}

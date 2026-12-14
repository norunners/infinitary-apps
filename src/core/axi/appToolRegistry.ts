import { ownTaskCommand } from "./names";

/**
 * The six task commands that bridge 22 crewmate app tools onto the task
 * channel (INF-9584 part 1, `command-bridge`). The three unsafe-data-reader
 * tools (`web_read`, `integrations`, `use_integration`) are never bridged
 * because a reader has no shell.
 *
 * This module is the single source of truth for command names, verb-to-tool
 * mappings, and shell-command recognition (used by AxiChannel, axiProcess,
 * tool repetition, and the transcript view).
 */

export const TASK_AXI_COMMAND = "infinitary-task-axi";
export const CARD_AXI_COMMAND = "infinitary-card-axi";
export const CHANGE_AXI_COMMAND = "infinitary-change-axi";
export const FORGE_AXI_COMMAND = "infinitary-forge-axi";
export const KNOWLEDGE_AXI_COMMAND = "infinitary-knowledge-axi";
export const PANEL_AXI_COMMAND = "infinitary-panel-axi";

export type AppToolVerbDef = {
  readonly verb: string;
  readonly tool: string;
  /** What the verb does, as a clause of its command's description when a seat holds only some verbs. */
  readonly does: string;
};

export type AppToolCommandDef = {
  readonly command: string;
  readonly description: string;
  readonly verbs: readonly AppToolVerbDef[];
};

export const APP_TOOL_COMMANDS = [
  {
    command: TASK_AXI_COMMAND,
    // i18n-exempt: served to the crew in English
    description:
      "Report finished work, note timeline progress, file follow-ups, start programs, and query the task record.",
    // i18n-exempt: served to the crew in English
    verbs: [
      { verb: "report", tool: "report", does: "report finished work" },
      { verb: "progress", tool: "note_progress", does: "note timeline progress" },
      { verb: "followup", tool: "file_followup", does: "file follow-ups" },
      { verb: "program", tool: "start_program", does: "start programs" },
      { verb: "tasks", tool: "tasks", does: "query the task record" },
    ],
  },
  {
    command: CARD_AXI_COMMAND,
    // i18n-exempt: served to the crew in English
    description:
      "Show cards to the captain, close your own cards, reply in card threads, and revise required actions.",
    // i18n-exempt: served to the crew in English
    verbs: [
      { verb: "emit", tool: "emit_card", does: "show cards to the captain" },
      { verb: "close", tool: "close_card", does: "close your own cards" },
      { verb: "reply", tool: "reply", does: "reply in card threads" },
      { verb: "revise-action", tool: "revise_required_action", does: "revise required actions" },
    ],
  },
  {
    command: CHANGE_AXI_COMMAND,
    // i18n-exempt: served to the crew in English
    description:
      "Prepare change stories, open pull or merge requests, check CI status, and show merge cards.",
    // i18n-exempt: served to the crew in English
    verbs: [
      { verb: "prepare", tool: "prepare_change", does: "prepare change stories" },
      { verb: "open", tool: "open_change", does: "open pull or merge requests" },
      { verb: "check", tool: "check_change", does: "check CI status" },
      { verb: "merge-card", tool: "show_merge_card", does: "show merge cards" },
    ],
  },
  {
    command: FORGE_AXI_COMMAND,
    // i18n-exempt: served to the crew in English
    description:
      "Read and write where your project lives, inspect CI workflow runs and logs, and download CI artifacts.",
    // i18n-exempt: served to the crew in English
    verbs: [
      { verb: "read", tool: "github_read", does: "read where your project lives" },
      { verb: "write", tool: "github_write", does: "write where your project lives" },
      { verb: "workflow", tool: "read_workflow", does: "inspect CI workflow runs and logs" },
      { verb: "artifact", tool: "download_artifact", does: "download CI artifacts" },
    ],
  },
  {
    command: KNOWLEDGE_AXI_COMMAND,
    // i18n-exempt: served to the crew in English
    description: "Search and record user-owned knowledge concepts, findings, and saved sources.",
    // i18n-exempt: served to the crew in English
    verbs: [
      {
        verb: "search",
        tool: "knowledge",
        does: "search user-owned knowledge concepts, findings, and saved sources",
      },
      {
        verb: "record",
        tool: "record_knowledge",
        does: "record user-owned knowledge concepts, findings, and saved sources",
      },
    ],
  },
  {
    command: PANEL_AXI_COMMAND,
    // i18n-exempt: served to the crew in English
    description: "Lint, place, and capture live side panels in the personal workspace (home only).",
    // i18n-exempt: served to the crew in English
    verbs: [
      {
        verb: "lint",
        tool: "lint_panel",
        does: "lint live side panels in the personal workspace (home only)",
      },
      {
        verb: "place",
        tool: "place_panel",
        does: "place live side panels in the personal workspace (home only)",
      },
      {
        verb: "capture",
        tool: "capture_panel",
        does: "capture live side panels in the personal workspace (home only)",
      },
    ],
  },
] as const satisfies readonly AppToolCommandDef[];

export type BridgedAppToolName = (typeof APP_TOOL_COMMANDS)[number]["verbs"][number]["tool"];

const BY_COMMAND = new Map<string, AppToolCommandDef>(
  APP_TOOL_COMMANDS.map((entry) => [entry.command, entry]),
);

const BY_TOOL = new Map<string, { command: string; verb: string }>();
const BY_COMMAND_VERB = new Map<string, string>();

for (const entry of APP_TOOL_COMMANDS) {
  for (const { verb, tool } of entry.verbs) {
    BY_TOOL.set(tool, { command: entry.command, verb });
    BY_COMMAND_VERB.set(`${entry.command}:${verb}`, tool);
  }
}

/**
 * The command's description for a seat that holds `verbs`: the whole description when it holds
 * every verb, otherwise only what the held verbs do, so the line never offers a verb the seat's
 * command refuses as unknown.
 */
export function appCommandDescription(def: AppToolCommandDef, verbs: readonly string[]): string {
  const held = def.verbs.filter((entry) => verbs.includes(entry.verb));
  if (held.length === def.verbs.length) return def.description;
  const clauses = held.map((entry) => entry.does);
  // i18n-exempt: served to the crew in English
  const list =
    clauses.length <= 2
      ? clauses.join(" and ")
      : `${clauses.slice(0, -1).join(", ")}, and ${clauses.at(-1)}`;
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}.`;
}

export function isAppToolCommand(name: string): boolean {
  return BY_COMMAND.has(ownTaskCommand(name));
}

export function appToolCommandSpec(command: string): AppToolCommandDef | undefined {
  return BY_COMMAND.get(ownTaskCommand(command));
}

export function appCommandForTool(toolName: string): { command: string; verb: string } | undefined {
  return BY_TOOL.get(toolName);
}

export function isBridgedAppTool(toolName: string): boolean {
  return BY_TOOL.has(toolName);
}

/**
 * Recognizes a shell command line that invokes one of the six bridged app-tool
 * commands, returning its normalized command name, verb (if present and known),
 * and underlying app tool name (if a known verb is present). Handles leading
 * directory paths, quotes, and Windows `.cmd` suffixes.
 */
export function bridgedToolFromShellCommand(
  commandLine: string,
): { command: string; verb?: string; tool?: string } | undefined {
  const trimmed = commandLine.trim();
  if (!trimmed) return undefined;
  const tokens = trimmed.split(/\s+/, 2);
  const rawFirst = (tokens[0] ?? "").replace(/^["']|["']$/g, "");
  const base = rawFirst.slice(Math.max(rawFirst.lastIndexOf("/"), rawFirst.lastIndexOf("\\")) + 1);
  const stripped = base.toLowerCase().endsWith(".cmd") ? base.slice(0, -4) : base;
  const command = ownTaskCommand(stripped);
  if (!BY_COMMAND.has(command)) return undefined;
  const rawSecond = tokens[1]?.replace(/^["']|["']$/g, "");
  if (rawSecond && /^[a-z][a-z-]*$/.test(rawSecond)) {
    const tool = BY_COMMAND_VERB.get(`${command}:${rawSecond}`);
    if (tool) return { command, verb: rawSecond, tool };
  }
  return { command };
}

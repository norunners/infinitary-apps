import { AsyncLocalStorage } from "node:async_hooks";
import {
  APP_TOOL_COMMANDS,
  appCommandForTool,
  type BridgedAppToolName,
  isBridgedAppTool,
} from "./appToolRegistry";

/**
 * The one words helper for served mentions of the 22 bridged crewmate app
 * tools (INF-9584 part 3, `served-words`).
 *
 * Until part 6 turns a runtime's switch on, mode is `"tools"` and every
 * mention renders the exact tool name (`emit_card`, `check_change`, `report`,
 * ...), leaving served sentences unchanged. When a runtime's switch is on
 * (`withAppToolWords("commands", ...)` or explicit `"commands"`), every
 * mention renders the bridged command and verb (`infinitary-card-axi emit`,
 * `infinitary-change-axi check`, `infinitary-task-axi report`, ...).
 */

export type { BridgedAppToolName };

export type AppToolWordsMode = "tools" | "commands";

/** `"kept"`: text written now and read later by a reader whose words are not known yet. */
const currentMode = new AsyncLocalStorage<AppToolWordsMode | "kept">();

/** Runs `work` with `mode` active for every `appTool` and `renderAppToolMentions` call inside it. */
export function withAppToolWords<T>(mode: AppToolWordsMode, work: () => T): T {
  return currentMode.run(mode, work);
}

/**
 * Runs `work` so that every mention it writes stays a `{{tool:<name>}}`
 * placeholder: for a brief one task writes and another task's conversation
 * reads later, rendered in that reader's words when it reads it
 * (`renderKeptAppToolMentions`).
 */
export function keepAppToolMentions<T>(work: () => T): T {
  return currentMode.run("kept", work);
}

/** The words mode a caller chose for the current async call chain, or none. */
export function appToolWordsChosen(): AppToolWordsMode | undefined {
  const mode = currentMode.getStore();
  return mode === "kept" ? undefined : mode;
}

/** The active words mode for the current async call chain (`"tools"` when unset or kept). */
export function appToolWordsMode(): AppToolWordsMode {
  const mode = currentMode.getStore();
  return mode === "kept" || mode === undefined ? "tools" : mode;
}

/** All 22 bridged crewmate app tool names, in registry order. */
export const BRIDGED_APP_TOOL_NAMES: readonly BridgedAppToolName[] = APP_TOOL_COMMANDS.flatMap(
  (entry) => entry.verbs.map((verb) => verb.tool),
);

/**
 * The 18 snake_case bridged app tool names that never appear as ordinary
 * English words (`report`, `tasks`, `reply` and `knowledge` are excluded
 * because prose uses them as ordinary words too).
 */
export const DISTINCTIVE_BRIDGED_APP_TOOLS: readonly BridgedAppToolName[] =
  BRIDGED_APP_TOOL_NAMES.filter((name) => name.includes("_"));

/**
 * Names a bridged crewmate app tool in served text: the tool name in `"tools"`
 * mode, or `<command> <verb>` in `"commands"` mode.
 */
export function appTool(tool: BridgedAppToolName, given?: AppToolWordsMode): string {
  if (given === undefined && currentMode.getStore() === "kept") return `{{tool:${tool}}}`;
  const mode = given ?? appToolWordsMode();
  if (mode === "tools") return tool;
  const entry = appCommandForTool(tool);
  if (!entry) throw new Error(`Unknown bridged app tool: ${tool}`);
  return `${entry.command} ${entry.verb}`;
}

const TOOL_PLACEHOLDER = /\{\{tool:([a-z][a-z0-9_]*)\}\}/g;

/** Returns every unknown `{{tool:<name>}}` placeholder name in `text`, in order. */
export function findUnknownAppToolPlaceholders(text: string): string[] {
  if (!text.includes("{{tool:")) return [];
  const unknown: string[] = [];
  for (const match of text.matchAll(TOOL_PLACEHOLDER)) {
    const name = match[1];
    if (name && !isBridgedAppTool(name)) unknown.push(name);
  }
  return unknown;
}

/**
 * Expands `{{tool:<name>}}` placeholders in runbook and skill guidance through
 * `appTool`, failing fast on any unknown tool name.
 */
export function renderAppToolMentions(text: string, given?: AppToolWordsMode): string {
  if (!text.includes("{{tool:")) return text;
  const kept = given === undefined && currentMode.getStore() === "kept";
  return text.replace(TOOL_PLACEHOLDER, (match, name: string) => {
    if (!isBridgedAppTool(name)) throw new Error(`Unknown bridged app tool placeholder: ${name}`);
    return kept ? match : appTool(name as BridgedAppToolName, given ?? appToolWordsMode());
  });
}

/**
 * Renders the placeholders a kept text holds (`keepAppToolMentions`) in the
 * reader's words. The text also carries words people wrote, such as the
 * captain's, so a placeholder naming no bridged tool is left as it was.
 */
export function renderKeptAppToolMentions(
  text: string,
  mode: AppToolWordsMode = appToolWordsMode(),
): string {
  if (!text.includes("{{tool:")) return text;
  return text.replace(TOOL_PLACEHOLDER, (match, name: string) =>
    isBridgedAppTool(name) ? appTool(name as BridgedAppToolName, mode) : match,
  );
}

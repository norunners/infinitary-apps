import { sep } from "node:path";
import type { GateAction, GatePass, GateRuntime } from "@shared/actionGate";
import { GATE_CALL_MAX, GATE_INPUT_MAX } from "@shared/actionGate";
import { bridgedToolFromShellCommand } from "../axi/appToolRegistry";
import { outsideWorkingCopy, workingCopyPath } from "../session/fencedReads";
import { CLAUDE_SEAT_TOOL_SERVER } from "../storage/sessionReader";
import { keyOf } from "./actionOrder";

/**
 * The gate's first step, typed per runtime (docs/action-gate.md, "The
 * first step"): which of a runtime's own tools only read, which edit files
 * and where, which are the app's own, and a shell command line that is
 * exactly one of the app's task commands. Anything else - a command, a web
 * request, a subagent, an edit that names no path or leaves the working
 * copy - has no pass and goes on to the mode.
 */

type Json = Record<string, unknown>;

function field(input: unknown, key: string): unknown {
  return typeof input === "object" && input !== null ? (input as Json)[key] : undefined;
}

function text(input: unknown, key: string): string | undefined {
  const value = field(input, key);
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * Whether an edit of `path` stays inside the working copy, links followed,
 * and outside its git metadata, whose hooks run as commands.
 */
export function editsInside(cwd: string, path: string): boolean {
  if (outsideWorkingCopy(cwd, path) !== undefined) return false;
  return !path.split(/[\\/]/).includes(".git");
}

/**
 * The words of a command line that runs one program with no shell operator
 * outside quotes, no expansion and no second line, or undefined. Single
 * quotes keep everything; double quotes keep all but `$`, a backtick and a
 * backslash, which end the read.
 */
export function singleCommandWords(line: string): string[] | undefined {
  const words: string[] = [];
  let word = "";
  let started = false;
  let quote: "'" | '"' | undefined;
  for (const char of line) {
    if (quote === "'") {
      if (char === "'") quote = undefined;
      else word += char;
      continue;
    }
    if (quote === '"') {
      if (char === '"') quote = undefined;
      else if (char === "$" || char === "`" || char === "\\") return undefined;
      else word += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
      continue;
    }
    if (char === " " || char === "\t") {
      if (started) words.push(word);
      word = "";
      started = false;
      continue;
    }
    if (";&|<>()$`\\\n\r{}*?~#!".includes(char)) return undefined;
    word += char;
    started = true;
  }
  if (quote) return undefined;
  if (started) words.push(word);
  return words.length > 0 ? words : undefined;
}

/**
 * Whether a command line is exactly one of the app's task commands that
 * serve its own tools, named bare: a path could name a program the
 * crewmate wrote under the same name.
 */
export function runsAppCommand(line: string): boolean {
  const words = singleCommandWords(line.trim());
  const program = words?.[0];
  if (!words || !program || /[\\/]/.test(program)) return false;
  return bridgedToolFromShellCommand(words.join(" ")) !== undefined;
}

/** Claude's client tools that only read or keep the turn's own list. */
// i18n-exempt: the client's tool names.
const CLAUDE_READS = new Set([
  "Read",
  "Grep",
  "Glob",
  "LS",
  "NotebookRead",
  "TodoWrite",
  "TodoRead",
  "ToolSearch",
]);
/** Claude's client tools that write one file, by the field naming it. */
const CLAUDE_EDITS: Record<string, string> = {
  Edit: "file_path",
  MultiEdit: "file_path",
  Write: "file_path",
  NotebookEdit: "notebook_path",
};

/** The app's own tools on Claude's client, named after the app's tool server. */
const CLAUDE_APP_PREFIX = `mcp__${CLAUDE_SEAT_TOOL_SERVER}__`;

export function claudePass(cwd: string, tool: string, input: unknown): GatePass | undefined {
  if (tool.startsWith(CLAUDE_APP_PREFIX)) return "app";
  if (CLAUDE_READS.has(tool)) return "read";
  const key = CLAUDE_EDITS[tool];
  if (key) {
    const path = text(input, key);
    return path && editsInside(cwd, path) ? "edit" : undefined;
  }
  if (tool === "Bash") {
    const command = text(input, "command");
    return command && runsAppCommand(command) ? "app" : undefined;
  }
  return undefined;
}

const PI_READS = new Set(["read", "grep", "find", "ls"]);
const PI_EDITS = new Set(["edit", "write"]);

/** Pi's coding tools; `appTools` names the app's own tools the session serves. */
export function piPass(
  cwd: string,
  tool: string,
  input: unknown,
  appTools: ReadonlySet<string>,
): GatePass | undefined {
  if (appTools.has(tool)) return "app";
  if (PI_READS.has(tool)) return "read";
  if (PI_EDITS.has(tool)) {
    const path = text(input, "path") ?? text(input, "file_path");
    return path && editsInside(cwd, path) ? "edit" : undefined;
  }
  if (tool === "bash") {
    const command = text(input, "command");
    return command && runsAppCommand(command) ? "app" : undefined;
  }
  return undefined;
}

/**
 * An Antigravity permission question's tool call, by the Agent Client
 * Protocol's own kind and locations. `appTool` is whether the call names one
 * of the session's own app tools: the program names them with or without
 * their server (`report`, `infinitary/report`, `mcp_infinitary_report`), so
 * the session that knows its tools says so (`appToolCall`).
 */
export function acpPass(cwd: string, call: Json, appTool: boolean): GatePass | undefined {
  if (appTool) return "app";
  const kind = typeof call.kind === "string" ? call.kind : "";
  if (kind === "read" || kind === "search" || kind === "think") return "read";
  if (kind === "edit") {
    const paths = (Array.isArray(call.locations) ? call.locations : []).flatMap((each) => {
      const path = field(each, "path");
      return typeof path === "string" && path !== "" ? [path] : [];
    });
    return paths.length > 0 && paths.every((path) => editsInside(cwd, path)) ? "edit" : undefined;
  }
  if (kind === "execute") {
    const command = text(call.rawInput, "command") ?? text(call.rawInput, "CommandLine");
    return command && runsAppCommand(command) ? "app" : undefined;
  }
  return undefined;
}

/**
 * Where a call its first step passed as an edit writes, each path relative to
 * the working copy with `/` between folders: the file a Claude or Pi write or
 * edit tool names, or each location of an Antigravity edit (`input` is then
 * the protocol's whole call, as `acpPass` reads it). A shell command's writes
 * are never here: only the command knows where it wrote.
 */
export function editedPaths(
  runtime: GateRuntime,
  cwd: string,
  tool: string,
  input: unknown,
): string[] {
  const claudeKey = CLAUDE_EDITS[tool];
  const locations = field(input, "locations");
  const named =
    runtime === "claude"
      ? [claudeKey ? text(input, claudeKey) : undefined]
      : runtime === "pi"
        ? [text(input, "path") ?? text(input, "file_path")]
        : (Array.isArray(locations) ? locations : []).map((each) => text(each, "path"));
  return named.flatMap((path) => {
    const inside = path === undefined ? undefined : workingCopyPath(cwd, path);
    return inside ? [inside.split(sep).join("/")] : [];
  });
}

/** Keys sorted, so the same call is the same text whatever order its runtime wrote. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === "object" && value !== null) {
    const out: Json = {};
    for (const key of Object.keys(value).sort()) out[key] = canonical((value as Json)[key]);
    return out;
  }
  return value;
}

/** A call's whole input as canonical JSON. */
function wholeInput(input: unknown): string {
  try {
    return JSON.stringify(canonical(input ?? {})) ?? "null";
  } catch {
    return String(input);
  }
}

/** A call's input as the gate carries it: canonical JSON, cut with a mark past `GATE_INPUT_MAX`. */
export function gateInput(input: unknown): string {
  return cutInput(wholeInput(input));
}

function cutInput(whole: string): string {
  // i18n-exempt: served to the reviewer model; a consent card shows `whole` instead.
  return whole.length > GATE_INPUT_MAX
    ? `${whole.slice(0, GATE_INPUT_MAX)} [cut: ${whole.length} characters]`
    : whole;
}

/**
 * The input a call's key is made from: Claude's shell call less its
 * `description`, the model's own words for the command, so the same command
 * said another way is still the call the captain said yes to.
 */
function keyedInput(runtime: GateRuntime, tool: string, input: unknown): unknown {
  if (runtime !== "claude" || tool !== "Bash" || typeof input !== "object" || input === null)
    return input;
  const { description: _description, ...rest } = input as Json;
  return rest;
}

export function gateAction(
  runtime: GateRuntime,
  tool: string,
  input: unknown,
  pass: GatePass | undefined,
  extra: Pick<GateAction, "held" | "runtimeReviews"> = {},
): GateAction {
  const whole = wholeInput(input);
  return {
    runtime,
    tool,
    input: cutInput(whole),
    key: keyOf(tool, wholeInput(keyedInput(runtime, tool, input))),
    ...(pass ? { pass } : {}),
    ...(whole.length > GATE_INPUT_MAX ? { cut: true } : {}),
    ...(whole.length > GATE_INPUT_MAX && whole.length <= GATE_CALL_MAX ? { whole } : {}),
    ...(extra.held ? { held: true } : {}),
    ...(extra.runtimeReviews ? { runtimeReviews: true } : {}),
  };
}

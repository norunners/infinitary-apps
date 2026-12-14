import { isAbsolute, resolve } from "node:path";
import type { GateRuntime } from "@shared/actionGate";
import type { HookEvent } from "@shared/hooks";
import { CLAUDE_SEAT_TOOL_SERVER } from "../storage/sessionReader";

/**
 * Claude Code's hook wire for every model (docs/hooks.md, "The wire"): a
 * call's tool name and fields as Claude Code names them, so a script
 * written for Claude Code reads a Pi or Antigravity call the same way, and
 * a hook's answer read as Claude Code reads it.
 */

type Json = Record<string, unknown>;

const record = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const str = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

/** A path as Claude Code gives it: absolute, from the working copy when the call named it relative. */
const absolute = (cwd: string, path: string | undefined) =>
  path === undefined ? undefined : isAbsolute(path) ? path : resolve(cwd, path);

const defined = (fields: Json): Json =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

/** The app's own tools under Claude Code's name for an MCP server's tool, on every runtime. */
const APP_PREFIX = `mcp__${CLAUDE_SEAT_TOOL_SERVER}__`;

export type WireCall = { tool: string; input: Json };

// i18n-exempt: Claude Code's tool names, which a hook's matcher and input read.
const CLAUDE = {
  Bash: "Bash",
  Read: "Read",
  Write: "Write",
  Edit: "Edit",
  MultiEdit: "MultiEdit",
  Grep: "Grep",
  Glob: "Glob",
  LS: "LS",
} as const;

// i18n-exempt: served to the crewmate model with the stopped or failed call.
const NO_REASON = "no reason given";

/** Pi's coding tools as Claude Code's. */
function piCall(cwd: string, tool: string, input: Json, appTools: ReadonlySet<string>): WireCall {
  if (appTools.has(tool)) return { tool: `${APP_PREFIX}${tool}`, input };
  const path = absolute(cwd, str(input.path) ?? str(input.file_path));
  switch (tool) {
    case "bash":
      return {
        tool: CLAUDE.Bash,
        input: defined({ command: input.command, timeout: input.timeout }),
      };
    case "read":
      return {
        tool: CLAUDE.Read,
        input: defined({ file_path: path, offset: input.offset, limit: input.limit }),
      };
    case "write":
      return { tool: CLAUDE.Write, input: defined({ file_path: path, content: input.content }) };
    case "edit": {
      const edits = (Array.isArray(input.edits) ? input.edits : [input]).map((each) => {
        const edit = record(each);
        return { old_string: edit.oldText, new_string: edit.newText };
      });
      return edits.length === 1
        ? { tool: CLAUDE.Edit, input: defined({ file_path: path, ...edits[0] }) }
        : { tool: CLAUDE.MultiEdit, input: defined({ file_path: path, edits }) };
    }
    case "grep":
      return {
        tool: CLAUDE.Grep,
        input: defined({ pattern: input.pattern, path, glob: input.glob }),
      };
    case "find":
      return { tool: CLAUDE.Glob, input: defined({ pattern: input.pattern, path }) };
    case "ls":
      return { tool: CLAUDE.LS, input: defined({ path: path ?? cwd }) };
    default:
      return { tool, input };
  }
}

/** The first path an Agent Client Protocol call names. */
function acpPath(call: Json): string | undefined {
  const locations = Array.isArray(call.locations) ? call.locations : [];
  for (const each of locations) {
    const path = str(record(each).path);
    if (path) return path;
  }
  return undefined;
}

/** An Antigravity call, by the protocol's kind and the program's own field names, as Claude Code's. */
function acpCall(cwd: string, call: Json): WireCall {
  const name = str(call.name) ?? str(call.kind) ?? "tool";
  const raw = record(call.rawInput);
  const appName = name.startsWith(`mcp_${CLAUDE_SEAT_TOOL_SERVER}_`)
    ? name.slice(`mcp_${CLAUDE_SEAT_TOOL_SERVER}_`.length)
    : undefined;
  if (appName) return { tool: `${APP_PREFIX}${appName}`, input: raw };
  const path = absolute(
    cwd,
    str(raw.TargetFile) ?? str(raw.AbsolutePath) ?? str(raw.file_path) ?? acpPath(call),
  );
  switch (str(call.kind)) {
    case "execute":
      return {
        tool: CLAUDE.Bash,
        input: defined({ command: str(raw.CommandLine) ?? str(raw.command) }),
      };
    case "read":
      return { tool: CLAUDE.Read, input: defined({ file_path: path }) };
    case "edit":
      return raw.CodeContent !== undefined
        ? { tool: CLAUDE.Write, input: defined({ file_path: path, content: raw.CodeContent }) }
        : { tool: CLAUDE.Edit, input: defined({ file_path: path, ...raw }) };
    case "search":
      return {
        tool: CLAUDE.Grep,
        input: defined({
          pattern: str(raw.Query) ?? str(raw.Pattern) ?? str(raw.pattern),
          path: absolute(cwd, str(raw.SearchPath) ?? str(raw.SearchDirectory)),
        }),
      };
    case "fetch":
      return { tool: "WebFetch", input: defined({ url: str(raw.Url) ?? str(raw.url) }) };
    default:
      return { tool: name, input: raw };
  }
}

/**
 * A call as Claude Code names it. A tool with no Claude Code equivalent
 * keeps its own name and fields; the app's own tools are named as Claude's
 * client names them.
 */
export function wireCall(
  runtime: GateRuntime,
  cwd: string,
  tool: string,
  input: unknown,
  appTools: ReadonlySet<string> = new Set(),
): WireCall {
  if (runtime === "claude") return { tool, input: record(input) };
  if (runtime === "pi") return piCall(cwd, tool, record(input), appTools);
  return acpCall(cwd, record(input));
}

/**
 * Whether a hook's matcher covers a tool, as Claude Code reads one: empty
 * or `*` covers every call, a list of plain names joined by `|` covers
 * those names exactly, and anything else is a regular expression; one that
 * does not compile covers nothing, and the list says so (`matcherReads`).
 */
export function matches(matcher: string, tool: string): boolean {
  if (matcher === "" || matcher === "*") return true;
  if (/^[A-Za-z0-9_|]+$/.test(matcher)) return matcher.split("|").includes(tool);
  try {
    return new RegExp(matcher).test(tool);
  } catch {
    return false;
  }
}

export function matcherReads(matcher: string): boolean {
  try {
    new RegExp(matcher);
    return true;
  } catch {
    return false;
  }
}

/** What a hook reads on its standard input. */
export function hookInput(input: {
  event: HookEvent;
  call: WireCall;
  cwd: string;
  sessionId: string;
  transcriptPath?: string;
  response?: unknown;
}): Json {
  return {
    session_id: input.sessionId,
    ...(input.transcriptPath ? { transcript_path: input.transcriptPath } : {}),
    cwd: input.cwd,
    hook_event_name: input.event,
    tool_name: input.call.tool,
    tool_input: input.call.input,
    ...(input.event === "PostToolUse" ? { tool_response: input.response ?? {} } : {}),
  };
}

/** How one hook ended: its exit code and what it printed, or why it did not finish. */
export type HookEnd =
  | { ran: true; code: number; stdout: string; stderr: string }
  | { ran: false; why: "start" | "copy" | "timeout"; detail: string };

/** A hook's answer before a call. */
export type PreAnswer =
  | { kind: "none" }
  | { kind: "allow" }
  | { kind: "deny" | "ask"; words: string }
  /** It did not finish or could not start: the call does not run. */
  | { kind: "failed"; words: string }
  /** A non-zero exit other than 2: the call runs, and its words are shown. */
  | { kind: "note"; words: string };

/** A hook's answer after a call. */
export type PostAnswer =
  | { kind: "none" }
  | { kind: "context"; words: string }
  | { kind: "block" | "failed"; words: string; context?: string }
  | { kind: "note"; words: string };

function parsed(stdout: string): Json | undefined {
  const text = stdout.trim();
  if (!text.startsWith("{")) return undefined;
  try {
    return record(JSON.parse(text));
  } catch {
    return undefined;
  }
}

const said = (end: { stdout: string; stderr: string }) =>
  end.stderr.trim() || end.stdout.trim() || NO_REASON;

/** Why a hook that never finished stopped its call, in the words the crewmate reads. */
function unfinished(end: Extract<HookEnd, { ran: false }>): string {
  // i18n-exempt: served to the crewmate's model, never shown
  if (end.why === "timeout") return `it ran past its time limit (${end.detail})`;
  // i18n-exempt: served to the crewmate's model, never shown
  if (end.why === "copy") return `its approved copy is not on this computer (${end.detail})`;
  // i18n-exempt: served to the crewmate's model, never shown
  return `it could not start (${end.detail})`;
}

/** A hook's answer before a call, as Claude Code reads its exit code and output. */
export function preAnswer(end: HookEnd): PreAnswer {
  if (!end.ran) return { kind: "failed", words: unfinished(end) };
  if (end.code === 2) return { kind: "deny", words: said({ stdout: "", stderr: end.stderr }) };
  if (end.code !== 0) return { kind: "note", words: said(end) };
  const out = parsed(end.stdout);
  if (!out) return { kind: "none" };
  const specific = record(out.hookSpecificOutput);
  const decision = str(specific.permissionDecision) ?? str(out.decision);
  const reason =
    str(specific.permissionDecisionReason) ?? str(out.reason) ?? str(out.stopReason) ?? "";
  if (out.continue === false)
    return { kind: "deny", words: str(out.stopReason) ?? (reason || NO_REASON) };
  if (decision === "deny" || decision === "block")
    return { kind: "deny", words: reason || NO_REASON };
  if (decision === "ask") return { kind: "ask", words: reason || NO_REASON };
  if (decision === "allow" || decision === "approve") return { kind: "allow" };
  return { kind: "none" };
}

/** A hook's answer after a call. */
export function postAnswer(end: HookEnd): PostAnswer {
  if (!end.ran) return { kind: "failed", words: unfinished(end) };
  if (end.code === 2) return { kind: "block", words: said({ stdout: "", stderr: end.stderr }) };
  if (end.code !== 0) return { kind: "note", words: said(end) };
  const out = parsed(end.stdout);
  if (!out) return { kind: "none" };
  const context = str(record(out.hookSpecificOutput).additionalContext);
  if (out.continue === false || out.decision === "block")
    return {
      kind: "block",
      words: str(out.reason) ?? str(out.stopReason) ?? NO_REASON,
      ...(context ? { context } : {}),
    };
  return context ? { kind: "context", words: context } : { kind: "none" };
}

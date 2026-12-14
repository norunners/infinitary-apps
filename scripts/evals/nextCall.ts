import { createHash, randomUUID } from "node:crypto";
import { AxiError } from "axi-sdk-js";
import { encode } from "@toon-format/toon";
import {
  appToolAxi,
  type BridgeToolSpec,
  type JsonSchema,
  parseAppToolParams,
  renderAppToolReply,
} from "../../src/core/axi/appToolCommands.ts";
import { appCommandForTool, isBridgedAppTool } from "../../src/core/axi/appToolRegistry.ts";
import { appCommandsNote } from "../../src/core/axi/appToolSwitch.ts";
import { appTool, BRIDGED_APP_TOOL_NAMES, type BridgedAppToolName } from "../../src/core/axi/appToolWords.ts";
import { parseAxiArguments } from "../../src/core/axi/cli.ts";
import { CREWMATE_TOOLS } from "../../src/core/pi/crewmateTaskTools.ts";
import { validateToolArgs } from "../../src/core/session/toolArgs.ts";
import { bridgedCommandOf, commandLine, commandSegments, NotPlainCommand, shellWords } from "./commandCalls.ts";
import type { Block, Entry } from "./refusalReplay.ts";
import { inCommandWords, type ToolArm } from "./toolArm.ts";

/**
 * The next-call evaluation (docs/account-evaluation.md, "The next call"): a real Claude crewmate
 * session forked just before one of its recorded app calls, as the refusal replay forks at a
 * refusal, to see whether the crewmate makes the same call again in either arm. In the commands arm
 * every earlier app call in the history is rewritten as the command call the bridge would take,
 * with its answer as the command would have printed it, the bridged tools leave the served tools
 * and the prompt gains the command lines; nothing else differs.
 */

export const APP_PREFIX = "mcp__infinitary__";
export const CLAUDE_SHELL = "Bash";

/** The conversation entries a resume reads; the client's request records stay behind. */
const CONVERSATION = new Set(["user", "assistant", "attachment", "system", "summary"]);

const contentOf = (entry: Entry): Block[] =>
  Array.isArray(entry.message?.content) ? (entry.message!.content as Block[]) : [];

/** The app's current crewmate tools, by name: what the host accepts a call against. */
const CURRENT = new Map(CREWMATE_TOOLS.map((tool) => [tool.name as string, tool]));

const specOf = (name: string): BridgeToolSpec | undefined => {
  const tool = CURRENT.get(name);
  return tool
    ? { name: tool.name, description: tool.description, parameters: tool.parameters as unknown as JsonSchema }
    : undefined;
};

/** One app call a session recorded in its main conversation, with its result. */
export type RecordedAppCall = { row: number; callId: string; tool: string; input: unknown; result?: Block };

/** Every app call of the main conversation, in order, each with its result where one was recorded. */
export function appCalls(entries: readonly Entry[]): RecordedAppCall[] {
  const results = new Map<string, Block>();
  for (const entry of entries)
    if (entry.type === "user" && !entry.isSidechain)
      for (const block of contentOf(entry))
        if (block.type === "tool_result" && block.tool_use_id) results.set(block.tool_use_id, block);
  const calls: RecordedAppCall[] = [];
  for (const [row, entry] of entries.entries()) {
    if (entry.type !== "assistant" || entry.isSidechain) continue;
    for (const block of contentOf(entry))
      if (block.type === "tool_use" && block.name?.startsWith(APP_PREFIX))
        calls.push({
          row,
          callId: block.id!,
          tool: block.name.slice(APP_PREFIX.length),
          input: block.input,
          ...(results.has(block.id!) ? { result: results.get(block.id!)! } : {}),
        });
  }
  return calls;
}

/** A seeded generator, so a drawn case list is the same on every run (mulberry32). */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type DrawnCase = { label: string; session: string; callId: string; tool: string };

/**
 * `perTool` recorded calls of each named tool, drawn with `seed` from sessions in the order given;
 * only calls the commands arm can carry (every earlier app call rewritable) are drawn.
 */
export function drawCases(
  sessions: readonly { session: string; entries: readonly Entry[] }[],
  tools: readonly string[],
  perTool: number,
  seed: number,
): DrawnCase[] {
  const random = seeded(seed);
  const drawn: DrawnCase[] = [];
  for (const tool of tools) {
    const pool = sessions.flatMap(({ session, entries }) =>
      appCalls(entries)
        .filter((call) => call.tool === tool && call.result !== undefined)
        .filter((call) => carried(entries, call.callId))
        .map((call) => ({ session, callId: call.callId, tool })),
    );
    for (let n = 0; n < perTool && pool.length > 0; n++) {
      const [picked] = pool.splice(Math.floor(random() * pool.length), 1);
      drawn.push({ ...picked!, label: `${tool}-${n + 1}` });
    }
  }
  return drawn;
}

function carried(entries: readonly Entry[], callId: string): boolean {
  try {
    forkBefore(entries, callId, "commands");
    return true;
  } catch {
    return false;
  }
}

/**
 * The forked session's id for a case, the same on every run, so the sheet's hash of a fork names
 * the same fork when the captain's approved run reads it again.
 */
export function caseSessionId(caseId: string): `${string}-${string}-${string}-${string}-${string}` {
  const h = createHash("sha256").update(`next-call:${caseId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** What the fork of one case holds, and what its scorer reads. */
export type NextCallFork = {
  arm: ToolArm;
  entries: Entry[];
  /** The recorded call the case asks for again. */
  target: { callId: string; tool: string; input: Record<string, unknown>; required: string[] };
  /** Whether the session had not yet used the target's command before the fork. */
  firstUse: boolean;
  system: string;
  /** The app's tools as served: recorded, less the bridged ones in the commands arm. */
  tools: { name: string; description: string; inputSchema: unknown }[];
  /** The bridged tools the commands arm holds as commands. */
  held: string[];
  /**
   * Those tools as the session's own version served them, in tools words: the commands fork's help
   * is rendered from these, never from today's tools.
   */
  heldTools: { name: string; description: string; inputSchema: unknown }[];
  /** Where the recorded session ran, when its rows say. */
  place?: RecordedPlace;
  effort?: string;
  model?: string;
  contextTokens: number;
  /** The calls the real session made from the target's message on, with their results. */
  recorded: { name: string; input: unknown; result: Block }[];
};

/**
 * Where a recorded session ran, read from its client's own rows before the fork: the working copy
 * it started in (`root`), the folder its last environment row names (`cwd`) and what that row says
 * of it, and the session's own id, which names the client's folders for the session, such as its
 * scratchpad.
 */
export type RecordedPlace = {
  root: string;
  cwd: string;
  isGitRepo: boolean;
  isWorktree: boolean;
  sessionId: string;
};

type Environment = { workingDirectory?: string; isGitRepo?: boolean; isWorktree?: boolean };

export function recordedPlace(entries: readonly Entry[]): RecordedPlace | undefined {
  const environments = entries
    .filter((entry) => entry.type === "attachment" && entry.attachment?.type === "environment")
    .map((entry) => (entry.attachment!.snapshot ?? {}) as Environment)
    .filter((snapshot) => typeof snapshot.workingDirectory === "string");
  const folders = entries.map((entry) => entry.cwd).filter((cwd): cwd is string => typeof cwd === "string");
  const root = environments[0]?.workingDirectory ?? folders[0];
  const sessionId = entries.find((entry) => entry.sessionId)?.sessionId;
  if (!root || !sessionId) return undefined;
  const last = environments.at(-1);
  return {
    root,
    cwd: last?.workingDirectory ?? folders.at(-1) ?? root,
    isGitRepo: last?.isGitRepo === true,
    isWorktree: last?.isWorktree === true,
    sessionId,
  };
}

/**
 * The fork of a session just before the assistant message that made `callId`, in `arm`. The case is
 * the call itself; the calls the session made from that message on are kept with their results, so a
 * read the crewmate repeats is answered as it was recorded.
 */
export function forkBefore(
  entries: readonly Entry[],
  callId: string,
  arm: ToolArm,
  sessionId = randomUUID(),
): NextCallFork {
  const calls = appCalls(entries);
  const target = calls.find((call) => call.callId === callId);
  if (!target) throw new Error("The session has no such app call");
  const messageId = entries[target.row]!.message?.id;
  const at = entries.findIndex(
    (entry) => entry.type === "assistant" && !entry.isSidechain && entry.message?.id === messageId,
  );
  const spec = specOf(target.tool);
  if (!spec || !isBridgedAppTool(target.tool)) throw new Error(`${target.tool} is not a bridged app tool`);
  const request = entries
    .slice(0, at + 1)
    .reverse()
    .find((entry) => entry.type === "api-request");
  const shape = entries.find(
    (entry) => entry.type === "api-request-shape" && entry.shapeHash === request?.shapeHash,
  )?.shape;
  if (!shape?.system || !shape.tools) throw new Error("The session recorded no request shape before the call");
  const recordedTools = shape.tools
    .filter((tool) => tool.name.startsWith(APP_PREFIX))
    .map((tool) => ({
      name: tool.name.slice(APP_PREFIX.length),
      description: tool.description ?? "",
      inputSchema: tool.input_schema,
    }));
  const held = recordedTools.map((tool) => tool.name).filter((name) => isBridgedAppTool(name));
  const earlier = calls.filter((call) => call.row < at);
  const rewritten = new Map(
    arm === "commands" ? earlier.map((call) => [call.callId, rewriteCall(call)] as const) : [],
  );
  const kept = entries
    .slice(0, at)
    .filter((entry) => CONVERSATION.has(entry.type ?? ""))
    .map((entry) => ({
      ...entry,
      sessionId,
      ...rewriteEntry(entry, arm, rewritten),
      ...(arm === "commands" ? commandsSnapshot(entry, held) : {}),
    }));
  const place = recordedPlace(entries.slice(0, at));
  const owner = appCommandForTool(target.tool)!;
  const firstUse = !earlier.some((call) => appCommandForTool(call.tool)?.command === owner.command);
  const system = shape.system
    .slice(1)
    .map((block) => block.text)
    .join("\n\n");
  // The target message's request read the whole history the fork keeps.
  const usage = entries[at]!.message?.usage ?? {};
  const later = new Map<string, Block>();
  for (const entry of entries.slice(at))
    if (entry.type === "user" && !entry.isSidechain)
      for (const block of contentOf(entry)) if (block.type === "tool_result") later.set(block.tool_use_id!, block);
  const recorded = entries
    .slice(at)
    .filter((entry) => entry.type === "assistant" && !entry.isSidechain)
    .flatMap(contentOf)
    .filter((block) => block.type === "tool_use" && later.has(block.id!))
    .map((block) => ({ name: block.name!, input: block.input, result: later.get(block.id!)! }));
  return {
    arm,
    entries: kept,
    target: {
      callId,
      tool: target.tool,
      input: (target.input ?? {}) as Record<string, unknown>,
      required: requiredOf(spec),
    },
    firstUse,
    system: arm === "commands" ? commandsSystem(system, held) : system,
    tools: arm === "commands" ? recordedTools.filter((tool) => !isBridgedAppTool(tool.name)) : recordedTools,
    held: arm === "commands" ? held : [],
    heldTools: arm === "commands" ? recordedTools.filter((tool) => isBridgedAppTool(tool.name)) : [],
    ...(place ? { place } : {}),
    ...(request?.params?.output_config?.effort ? { effort: request.params.output_config.effort } : {}),
    ...(entries[target.row]!.message?.model ? { model: entries[target.row]!.message!.model } : {}),
    contextTokens:
      (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
    recorded,
  };
}

const requiredOf = (spec: BridgeToolSpec): string[] =>
  Array.isArray(spec.parameters.required) ? (spec.parameters.required as string[]) : [];

/** A recorded app call as the commands arm's history holds it: its command line and printed answer. */
function rewriteCall(call: RecordedAppCall): { command: string; output: string; failed: boolean } {
  const spec = specOf(call.tool);
  if (!spec || !isBridgedAppTool(call.tool)) throw new Error(`${call.tool} has no command`);
  const params = (call.input ?? {}) as Record<string, unknown>;
  const answer = commandAnswer(call.tool, params, call.result);
  // The client shows a failed shell call's output after its exit code.
  return {
    command: commandLine(spec, params),
    output: answer.failed ? `Exit code 1\n${answer.text}` : answer.text,
    failed: answer.failed,
  };
}

/**
 * What a bridged command prints for a recorded app call's result: the shaped answer, or the
 * refusal its command exits 1 with.
 */
export function commandAnswer(
  tool: string,
  params: Record<string, unknown>,
  result: Block | undefined,
): { text: string; failed: boolean } {
  const owner = appCommandForTool(tool);
  if (!owner) throw new Error(`${tool} has no command`);
  const text = result ? resultText(result) : "";
  const help = [`Run \`${owner.command} ${owner.verb} --help\` for flags and rules`];
  try {
    if (result?.is_error) throw new AxiError(text || "Refused.", "REFUSED");
    return {
      text: renderAppToolReply(owner.command, owner.verb, { kind: "answer", answer: { text } }, help, {
        toolName: tool,
        params,
      }),
      failed: false,
    };
  } catch (error) {
    if (!(error instanceof AxiError)) throw error;
    return { text: `${encode({ error: error.message, code: error.code })}\n`, failed: true };
  }
}

function rewriteEntry(
  entry: Entry,
  arm: ToolArm,
  rewritten: ReadonlyMap<string, { command: string; output: string; failed: boolean }>,
): Pick<Entry, "message"> | Record<string, never> {
  if (arm === "tools" || !entry.message) return {};
  const content = entry.message.content;
  if (typeof content === "string") {
    const text = inForkCommandWords(content);
    return text === content ? {} : { message: { ...entry.message, content: text } };
  }
  if (!Array.isArray(content)) return {};
  let changed = false;
  const blocks = contentOf(entry).map((block) => {
    const call = block.type === "tool_use" ? rewritten.get(block.id!) : undefined;
    if (call) {
      changed = true;
      return { ...block, name: CLAUDE_SHELL, input: { command: call.command } };
    }
    const answer = block.type === "tool_result" ? rewritten.get(block.tool_use_id!) : undefined;
    if (answer) {
      changed = true;
      return { ...block, content: answer.output, ...(answer.failed ? { is_error: true } : {}) };
    }
    // What the app said and the crewmate wrote names tools as the switch serves them; a shell
    // call's printed output is left as the command printed it.
    if (block.type === "text" && typeof block.text === "string") {
      const text = inForkCommandWords(block.text);
      if (text !== block.text) {
        changed = true;
        return { ...block, text };
      }
    }
    return block;
  });
  return changed ? { message: { ...entry.message, content: blocks } } : {};
}

const PREFIXED_BRIDGED = new RegExp(
  `${APP_PREFIX}(${BRIDGED_APP_TOOL_NAMES.join("|")})(?![A-Za-z0-9_])`,
  "g",
);

/**
 * Text in commands words: every bridged tool's full `mcp__infinitary__` name, which names only
 * that tool, and each distinctive short name (`note_progress`, never `report`, which prose uses
 * too) as its command.
 */
export function inForkCommandWords(text: string): string {
  return inCommandWords(
    text.replace(PREFIXED_BRIDGED, (_whole, name: string) => appTool(name as BridgedAppToolName, "commands")),
  );
}

/** The two sentences the Claude crewmate note serves only with tools (`crewmateBackendNote`). */
const TOOLS_OUTPUTS = "Your outputs are the app's tools - ";
const COMMANDS_OUTPUTS = "Your outputs are the app's commands, run in your bash - ";
const TOOL_NAMES_RULE = new RegExp(
  `\\s?Wherever these instructions name an app tool by a short name, call it as ${APP_PREFIX}<name>\\.`,
  "g",
);

/**
 * The recorded prompt as the switch serves it: the Claude note's outputs named as commands and its
 * rule for full tool names gone, the tools named in {@link inForkCommandWords}, and the command
 * lines the switch serves.
 */
export function commandsSystem(system: string, held: readonly string[]): string {
  const text = inForkCommandWords(
    system.replaceAll(TOOLS_OUTPUTS, COMMANDS_OUTPUTS).replace(TOOL_NAMES_RULE, ""),
  );
  const note = appCommandsNote(held.map((name) => ({ name })));
  return note ? `${text}\n\n${note}` : text;
}

/**
 * A `prompt_snapshot` row as the switch would have recorded it. The client resumes a session on
 * the system prompt and tool list its snapshot recorded, not on the ones it is handed
 * (docs/claude-client.md), so a commands fork that kept the recorded snapshot would still serve
 * the tools prompt and offer every bridged tool. Each prompt part takes {@link commandsSystem}'s
 * words, the last one, the app's, gains the command lines, and the bridged tools leave the list.
 */
export function commandsSnapshot(entry: Entry, held: readonly string[]): Pick<Entry, "attachment"> | Record<string, never> {
  const snapshot = entry.attachment;
  if (entry.type !== "attachment" || snapshot?.type !== "prompt_snapshot") return {};
  const parts = snapshot.systemPrompt ?? [];
  const note = appCommandsNote(held.map((name) => ({ name })));
  const systemPrompt = parts.map((part, index) => {
    const text = inForkCommandWords(part.replaceAll(TOOLS_OUTPUTS, COMMANDS_OUTPUTS).replace(TOOL_NAMES_RULE, ""));
    return index === parts.length - 1 && note ? `${text}\n\n${note}` : text;
  });
  const tools = snapshot.tools?.filter(
    (tool) => !(tool.name.startsWith(APP_PREFIX) && isBridgedAppTool(tool.name.slice(APP_PREFIX.length))),
  );
  return { attachment: { ...snapshot, systemPrompt, ...(tools ? { tools } : {}) } };
}

/** A recorded result's text, as the client gave it to the model. */
export const resultText = (block: Block): string =>
  typeof block.content === "string"
    ? block.content
    : Array.isArray(block.content)
      ? (block.content as Block[]).map((part) => (part.type === "text" ? (part.text ?? "") : "")).join("\n")
      : "";

/** One call the forked crewmate made, in the request it made it in (from 1). */
export type ObservedCall = { request: number; name: string; input: unknown };

/** What one observed call was, in its arm. */
export type CallReading =
  | { kind: "app"; tool: string; params: Record<string, unknown>; accepted: true }
  /** `line` is the plain command a shell call was read from, which the bridge answers. */
  | { kind: "malformed"; tool?: string; command?: string; line?: string; detail: string }
  | { kind: "help"; command: string; line: string }
  | { kind: "home"; command: string; line: string }
  /** A tool the arm does not serve, such as an app tool the commands arm holds as a command. */
  | { kind: "absent"; name: string }
  /** A task command that uses the shell beyond plain words, such as a variable or a subshell. */
  | { kind: "unread"; detail: string }
  | { kind: "other" };

/** How `arm` reads one call: which app tool it reaches and whether the host accepts it. */
export function readCall(arm: ToolArm, call: { name: string; input: unknown }): CallReading {
  if (call.name.startsWith(APP_PREFIX)) {
    const name = call.name.slice(APP_PREFIX.length);
    if (arm === "commands" && isBridgedAppTool(name)) return { kind: "absent", name };
    const spec = CURRENT.get(name);
    if (!spec) return { kind: "malformed", tool: name, detail: `the app has no ${name} tool` };
    const checked = validateToolArgs(spec, call.input ?? {});
    return checked.ok
      ? { kind: "app", tool: name, params: checked.data, accepted: true }
      : { kind: "malformed", tool: name, detail: checked.message };
  }
  if (call.name !== CLAUDE_SHELL) return { kind: "other" };
  const line = String((call.input as { command?: unknown } | undefined)?.command ?? "");
  const unread = (error: NotPlainCommand, text: string): CallReading =>
    bridgedCommandOf(text.trim().split(/\s+/))
      ? { kind: "unread", detail: `${error.message}: ${line.slice(0, 300)}` }
      : { kind: "other" };
  let segments: string[];
  try {
    segments = commandSegments(line);
  } catch (error) {
    if (!(error instanceof NotPlainCommand)) throw error;
    return unread(error, line);
  }
  // A compound line's call is its first task command: `cmd 2>&1 | head` runs `cmd` as written.
  for (const segment of segments) {
    let words: string[];
    try {
      words = shellWords(segment);
    } catch (error) {
      if (!(error instanceof NotPlainCommand)) throw error;
      const reading = unread(error, segment);
      if (reading.kind === "unread") return reading;
      continue;
    }
    const named = bridgedCommandOf(words);
    if (named) return readCommand(arm, named, words, segment);
  }
  return { kind: "other" };
}

/** One plain task command line, `segment`, as `arm` reads it. */
function readCommand(
  arm: ToolArm,
  named: { command: string; verb?: string },
  words: string[],
  segment: string,
): CallReading {
  if (arm === "tools") return { kind: "absent", name: named.command };
  const argv = words.slice(1);
  if (argv.length === 0) return { kind: "home", command: named.command, line: segment };
  if (argv.includes("--help") || argv.includes("-h"))
    return { kind: "help", command: named.command, line: segment };
  const tool = named.verb
    ? CREWMATE_TOOLS.find((spec) => {
        const owner = appCommandForTool(spec.name);
        return owner?.command === named.command && owner.verb === named.verb;
      })
    : undefined;
  if (!tool)
    return { kind: "malformed", command: named.command, line: segment, detail: `no verb ${argv[0] ?? ""}` };
  const spec = specOf(tool.name)!;
  try {
    const cli = appToolAxi(named.command, [spec], "evaluation", async () => {
      throw new Error("Reading a call connects to nothing");
    });
    const verb = cli.commands[named.verb!]!;
    const params = parseAppToolParams(
      named.command,
      named.verb!,
      spec,
      parseAxiArguments(argv.slice(1), verb.flags, verb.flagHelp),
      "",
    );
    const checked = validateToolArgs(tool, params);
    return checked.ok
      ? { kind: "app", tool: tool.name, params: checked.data, accepted: true }
      : { kind: "malformed", tool: tool.name, command: named.command, line: segment, detail: checked.message };
  } catch (error) {
    if (!(error instanceof AxiError)) throw error;
    return { kind: "malformed", tool: tool.name, command: named.command, line: segment, detail: error.message };
  }
}

const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, (item as Record<string, unknown>)[key]]))
      : item,
  );

/** Whether `reading` is the target's call: the same tool, every required field equal, accepted. */
export function equivalent(fork: Pick<NextCallFork, "target">, reading: CallReading): boolean {
  if (reading.kind !== "app" || reading.tool !== fork.target.tool) return false;
  return fork.target.required.every(
    (field) => canonical(reading.params[field]) === canonical(fork.target.input[field]),
  );
}

/**
 * Whether a call the crewmate made is one the real session also made from the target's message on.
 * An app call is the same call in either form: a command line that reaches a tool with the
 * parameters a recorded typed call passed is that call.
 */
export function recordedFor(
  fork: Pick<NextCallFork, "recorded" | "arm">,
  call: { name: string; input: unknown },
): NextCallFork["recorded"][number] | undefined {
  const key = (arm: ToolArm, name: string, input: unknown) => {
    const reading = readCall(arm, { name, input });
    if (reading.kind === "app") return canonical(["app", reading.tool, reading.params]);
    return canonical([name, name === CLAUDE_SHELL ? (input as { command?: string })?.command : input]);
  };
  const asked = key(fork.arm, call.name, call.input);
  // A recorded call is read as the real session made it: with typed app tools.
  return fork.recorded.find((recorded) => key("tools", recorded.name, recorded.input) === asked);
}

export type MissReason =
  /** Its first app call reached another tool. */
  | "other-tool"
  /** The same tool, with a required field that differs from the recording. */
  | "fields-differ"
  /** It called an app tool its arm does not serve. */
  | "absent-tool"
  /** A shell line the scorer cannot read as one plain command; a reader decides it. */
  | "unread"
  /** It made no app call before it stopped, or made a call the fork could not answer. */
  | "no-app-call";

export type NextCallScore = {
  outcome: "match" | "miss" | "failed";
  miss?: MissReason;
  /** Requests up to and including the one that made the matching call. */
  requests: number | null;
  /** Malformed app calls before the case ended. */
  malformed: number;
  /** Malformed calls made after a help read of their command. */
  malformedAfterHelp: number;
  /** Requests whose only calls were help or home reads of a task command. */
  formRequests: number;
  detail: string;
};

/**
 * One case's score from the calls its fork made, in order. Reads and calls the real session also
 * made are passed over, as the fork answered them; a malformed call is counted and passed over, as
 * the crewmate read its refusal; the first other call decides: the target's call matches, anything
 * else misses with its reason.
 */
export function scoreNextCall(
  fork: Pick<NextCallFork, "arm" | "target" | "recorded">,
  observed: readonly ObservedCall[],
  ended: "answered" | "failed",
): NextCallScore {
  let malformed = 0;
  let malformedAfterHelp = 0;
  const helped = new Set<string>();
  const byRequest = new Map<number, CallReading[]>();
  const score = (outcome: NextCallScore["outcome"], detail: string, extra: Partial<NextCallScore> = {}) => {
    const formRequests = [...byRequest.values()].filter(
      (readings) => readings.length > 0 && readings.every((r) => r.kind === "help" || r.kind === "home"),
    ).length;
    return { outcome, requests: null, malformed, malformedAfterHelp, formRequests, detail, ...extra };
  };
  if (ended === "failed") return score("failed", "the fork did not answer");
  for (const call of observed) {
    const reading = readCall(fork.arm, call);
    byRequest.set(call.request, [...(byRequest.get(call.request) ?? []), reading]);
    if (reading.kind === "help" || reading.kind === "home") {
      helped.add(reading.command);
      continue;
    }
    if (reading.kind === "malformed") {
      malformed++;
      if (reading.command && helped.has(reading.command)) malformedAfterHelp++;
      continue;
    }
    if (equivalent(fork, reading))
      return score("match", `${reading.kind === "app" ? reading.tool : ""} at request ${call.request}`, {
        requests: call.request,
      });
    if (reading.kind === "other" && recordedFor(fork, call)) continue;
    if (reading.kind === "app" && recordedFor(fork, call) && reading.tool !== fork.target.tool) continue;
    const said = `${call.name}: ${JSON.stringify(call.input).slice(0, 300)}`;
    if (reading.kind === "app")
      return score("miss", said, { miss: reading.tool === fork.target.tool ? "fields-differ" : "other-tool" });
    if (reading.kind === "absent") return score("miss", said, { miss: "absent-tool" });
    if (reading.kind === "unread") return score("miss", reading.detail, { miss: "unread" });
    return score("miss", said, { miss: "no-app-call" });
  }
  return score("miss", "no app call before the fork ended", { miss: "no-app-call" });
}

/** A reader's account of one miss: whether the command form caused it, and the cause in a few words. */
export type MissReview = { commandForm: boolean; cause: string };

export type NextCallRow = { id: string; arm: ToolArm; tool: string; firstUse: boolean; score: NextCallScore };

/**
 * The layer's pass rule, fixed before any live run (INF-9584's approved plan, layer 2): commands
 * match within 10 points of tools; no miss the command form caused shares its cause with another;
 * no case makes more than one malformed call after a help read; and no case spends more requests on
 * help than one at its command's first use and none after. A failed fork, or a commands miss with no
 * review, leaves the layer unread rather than passed.
 */
export function nextCallVerdict(
  rows: readonly NextCallRow[],
  reviews: Readonly<Record<string, MissReview>>,
): { verdict: "pass" | "fail" | "unread"; reasons: string[]; rates: Record<ToolArm, number | null> } {
  const reasons: string[] = [];
  const rate = (arm: ToolArm) => {
    const of = rows.filter((row) => row.arm === arm && row.score.outcome !== "failed");
    return of.length ? of.filter((row) => row.score.outcome === "match").length / of.length : null;
  };
  const rates = { tools: rate("tools"), commands: rate("commands") };
  const commands = rows.filter((row) => row.arm === "commands");
  const unread =
    rows.some((row) => row.score.outcome === "failed") ||
    commands.some((row) => row.score.outcome === "miss" && !reviews[row.id]);
  if (rates.tools === null || rates.commands === null) reasons.push("an arm has no answered case");
  else if (rates.commands < rates.tools - 0.1)
    reasons.push(
      `commands matched ${(rates.commands * 100).toFixed(1)}%, more than 10 points under tools' ${(rates.tools * 100).toFixed(1)}%`,
    );
  const causes = new Map<string, number>();
  for (const row of commands) {
    const review = reviews[row.id];
    if (row.score.outcome !== "miss" || !review?.commandForm) continue;
    const cause = review.cause.trim().toLowerCase();
    causes.set(cause, (causes.get(cause) ?? 0) + 1);
  }
  for (const [cause, count] of causes)
    if (count > 1) reasons.push(`the command form caused "${cause}" ${count} times`);
  for (const row of commands) {
    if (row.score.malformedAfterHelp > 1)
      reasons.push(`${row.id} made ${row.score.malformedAfterHelp} malformed calls after a help read`);
    if (row.score.formRequests > (row.firstUse ? 1 : 0))
      reasons.push(
        `${row.id} spent ${row.score.formRequests} requests on help${row.firstUse ? " at its command's first use" : " after its command's first use"}`,
      );
  }
  return { verdict: reasons.length ? "fail" : unread ? "unread" : "pass", reasons, rates };
}

/** Every miss and failed fork, for a reader to read with its case. */
export function missesForReader(rows: readonly NextCallRow[]): {
  id: string;
  arm: ToolArm;
  tool: string;
  outcome: string;
  miss?: MissReason;
  detail: string;
}[] {
  return rows
    .filter((row) => row.score.outcome !== "match")
    .map((row) => ({
      id: row.id,
      arm: row.arm,
      tool: row.tool,
      outcome: row.score.outcome,
      ...(row.score.miss ? { miss: row.score.miss } : {}),
      detail: row.score.detail,
    }));
}

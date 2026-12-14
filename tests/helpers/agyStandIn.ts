/**
 * A scripted stand-in for the Antigravity program's mode for other apps
 * (`agy acp`), for the Antigravity backend's tests (INF-3776's approved plan:
 * "test against a scripted stand-in", never a real Google sign-in). It
 * speaks the Agent Client Protocol on its stdin and stdout, one JSON-RPC
 * message per line, the way the program does, and plays one scenario: what
 * it says it is, whether it is signed in, the models it offers, and what
 * each prompt does - words, thinking, a call of one of the app's tools over
 * the MCP server the client named, a shell command of its own, a permission
 * question, moving to another model on its own, waiting for a cancel, or
 * exiting mid-turn.
 *
 * Everything it receives goes to a log, one JSON line each, so a test reads
 * what the client sent; the tool server's key is logged only as present.
 * The log outlives the process, so a scenario's turns count across restarts.
 *
 * Given the program's own folder and a custom agent (`--gemini-dir <dir>
 * --agent <name>`), as the first mate's seat starts it, it reads the agent
 * file and the tool server from that folder's `config/mcp_config.json`, as
 * the program does, and logs what it found there. A prompt sent while a turn
 * runs is a steer: it answers the earlier prompt at once with `end_turn`
 * and no usage, then plays the next scripted turn's steps inside the
 * running turn, answering the steer's prompt at its end, as the program does.
 *
 * It keeps the program's customization budget as the 1.5.23 program does
 * (issue #324): every turn it counts the app's listed tools (UTF-8 bytes of
 * name, description and schema / 3, up) beside the person's own skills,
 * cuts the largest first, ties by name, until the rest fits, and answers a
 * call of a cut tool "tool X is not enabled for server Y" without calling it.
 *
 * Given its agent's commands, it names them as the program 1.5.20 does: as a
 * conversation reopens, or else at a conversation's first prompt, which it
 * then holds as the model's start would, answering a cancel that arrives
 * meanwhile without playing a scripted turn.
 *
 *   node tests/helpers/agyStandIn.ts <scenario.json> <log.jsonl> [--gemini-dir <dir> --agent <name>]
 */

import {
  appendFileSync,
  existsSync,
  lstatSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export type AgyStep =
  | { say: string }
  | { think: string }
  | { tool: { name: string; args: unknown } }
  | { shell: { command: string; output: string } }
  /** A permission question; with a tool, the one the program names, as its default agent's shell. */
  | { permission: true | { name: string; kind: string } }
  | { wait: "cancel" }
  /** Waits for a steer: a prompt sent while this turn runs. */
  | { wait: "steer" }
  | { exit: number }
  /** It answers the prompt with the protocol's sign-in error, as when the sign-in lapsed mid-turn. */
  | { signedOut: true }
  | { stop: string }
  | { usage: Record<string, number> }
  /** The program reports its context use, as 1.5.23 does once in each model request. */
  | { contextUsed: number }
  /** The program moves the conversation to another model on its own. */
  | { moveModel: string }
  /** The program sends its plan, an update the app does not show. */
  | { plan: string }
  /** The program updates a call it never announced in this conversation. */
  | { strayUpdate: string }
  /** The program answers the prompt with no stop reason. */
  | { noStopReason: true };

export type AgyScenario = {
  version?: string;
  /**
   * Whether it asks permission before each of the app's tools runs, as the
   * installed 1.5.20 does in its default mode; a tool refused is not run.
   */
  askTools?: boolean;
  /**
   * Refuses a prompt sent while a turn runs, which goes on without it: at
   * once, or `after-end`, only once the running turn's answer is sent.
   */
  refuseSteers?: boolean | "after-end";
  /**
   * The slash commands its agent names: the checked custom agent's, or the
   * program's own agent's when it fell back to it.
   */
  commands?: string[];
  /** The customization budget in the program's estimated tokens; 20,000 when unset, as the program's. */
  customizationBudget?: number;
  /** The person's own skills the program loads beside the app's tools, each by its estimated size. */
  skills?: { name: string; tokens: number }[];
  /** It says its commands changed without naming any list of them. */
  malformedCommands?: true;
  /** It plays a conversation's first prompt even when a cancel arrives first. */
  ignoreOpeningCancel?: true;
  /** The usage it reports for a conversation's first prompt it cancelled unplayed. */
  openingUsage?: Record<string, number>;
  /**
   * A tool of the app's it calls straight on the tool server while it cancels
   * a conversation's first prompt, telling the client nothing of it.
   */
  openingCall?: { name: string; args: unknown };
  /**
   * A tool of the app's it calls straight on the tool server, telling the
   * client nothing, as it first sets a config option (to `value`, when named).
   */
  configCall?: { name: string; args: unknown; value?: string };
  /**
   * MCP over HTTP: advertised (the default); `unadvertised`, as the installed
   * 1.5.6 does, which names no MCP capability yet lists the tool server's
   * tools when a conversation opens; or false, neither.
   */
  mcpHttp?: boolean | "unadvertised";
  /** Whether it reopens a conversation with `session/resume`. */
  resume?: boolean;
  /** `required` answers `session/new` with the protocol's sign-in error. */
  auth?: "required";
  models?: { id: string; name: string }[];
  currentModel?: string;
  thoughtLevels?: string[];
  /**
   * Each model's own thinking levels, over `thoughtLevels`; with it, a level
   * the current model does not offer is refused in the words Antigravity
   * used for #634.
   */
  thoughtLevelsByModel?: Record<string, string[]>;
  /** How many model changes it refuses, counted across every process the log holds. */
  refuseModelSets?: number;
  /** How many model changes it answers as done while keeping its current model. */
  ignoreModelSets?: number;
  /** It never answers `initialize`, as a program that hangs at start. */
  silent?: true;
  /** A startup request it answers with the protocol's sign-in error. */
  authAt?: "initialize" | "session/resume" | "session/set_config_option";
  /** It answers a setting change with nothing, confirming no model. */
  bareConfigReplies?: true;
  /** Before it answers a model change, it says the conversation moved to this model. */
  modelUpdateOnSet?: string;
  /**
   * It confirms a model change, then says in the same write that the
   * conversation moved to this model, so both lines are read together.
   */
  moveAfterConfirm?: string;
  /**
   * Asked to reopen a conversation it does not know, it first says that
   * conversation runs on this model, then refuses.
   */
  resumeRefusalSays?: string;
  /** Before it answers `session/new`, it says another conversation runs on this model. */
  otherConversationSays?: string;
  /** Its `session/new` answer offers models but names none as current. */
  newNamesNoModel?: true;
  /**
   * The plan tier its `session/new` answer names (`_meta.antigravity.tier`),
   * as the installed 1.5.20 names a signed-in Google AI plan.
   */
  tier?: string;
  /** It exits with code 1 as this request arrives, answering nothing. */
  exitAt?: string;
  /**
   * It answers this request with a line that is not a message, then a result
   * that is not the method's shape.
   */
  malformedAt?: string;
  /** The contract runner scripts a later turn after this process is already running. */
  watchTurns?: boolean;
  /** The contract runner verifies that its provider processes have exited. */
  recordProcess?: boolean;
  /** Each prompt's steps, in order across every process the log holds. */
  turns: AgyStep[][];
};

type Message = { id?: number | string; method?: string; params?: Record<string, unknown> };
type Http = { type: string; name: string; url: string; headers: { name: string; value: string }[] };

const [scenarioPath, logPath, ...rest] = process.argv.slice(2);
if (!scenarioPath || !logPath) throw new Error("usage: agyStandIn.ts <scenario.json> <log.jsonl>");
const fixturePath = scenarioPath;
const flag = (name: string) => {
  const at = rest.indexOf(name);
  return at >= 0 ? rest[at + 1] : undefined;
};
const geminiDir = flag("--gemini-dir");
const agentName = flag("--agent");
const scenario = JSON.parse(readFileSync(fixturePath, "utf8")) as AgyScenario;
const models = scenario.models ?? [{ id: "gemini-3-pro", name: "Gemini 3 Pro" }];
let currentModel = scenario.currentModel ?? models[0]?.id ?? "";
const levelsOf = (model: string) =>
  scenario.thoughtLevelsByModel?.[model] ?? scenario.thoughtLevels;

function log(entry: Record<string, unknown>): void {
  appendFileSync(logPath as string, `${JSON.stringify(entry)}\n`);
}

if (scenario.recordProcess) log({ pid: process.pid });

/** The tool server the program's own folder names, as the program reads it. */
function configuredServer(): Http | undefined {
  if (!geminiDir) return undefined;
  const file = join(geminiDir, "config", "mcp_config.json");
  if (!existsSync(file)) return undefined;
  const config = JSON.parse(readFileSync(file, "utf8")) as {
    mcpServers: Record<
      string,
      { serverUrl: string; headers?: Record<string, string>; tools?: Record<string, unknown> }
    >;
  };
  const [name, server] = Object.entries(config.mcpServers)[0] ?? [];
  if (!name || !server) return undefined;
  return {
    type: "http",
    name,
    url: server.serverUrl,
    headers: Object.entries(server.headers ?? {}).map(([header, value]) => ({
      name: header,
      value,
    })),
  };
}

/** What the program found in its own folder when it started: the agent and the tool config. */
if (geminiDir) {
  const agentFile = join(geminiDir, "config", "agents", agentName ?? "", "agent.md");
  const configFile = join(geminiDir, "config", "mcp_config.json");
  const config = existsSync(configFile)
    ? (JSON.parse(readFileSync(configFile, "utf8")) as {
        mcpServers: Record<string, { headers?: Record<string, string>; tools?: unknown }>;
      })
    : undefined;
  const tokenPath = join(geminiDir, "antigravity-cli", "antigravity-oauth-token");
  let tokenLink: string | null = null;
  try {
    if (lstatSync(tokenPath).isSymbolicLink()) tokenLink = readlinkSync(tokenPath);
  } catch {}
  log({
    started: { geminiDir, agent: agentName },
    ...(process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE !== undefined
      ? { fileTokenStorage: process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE }
      : {}),
    ...(process.env.AGY_CLI_DISABLE_AUTO_UPDATE !== undefined
      ? { autoUpdate: process.env.AGY_CLI_DISABLE_AUTO_UPDATE }
      : {}),
    ...(tokenLink ? { tokenLink } : {}),
    agentFile: existsSync(agentFile) ? readFileSync(agentFile, "utf8") : null,
    mcpConfig: config
      ? Object.fromEntries(
          Object.entries(config.mcpServers).map(([name, server]) => [
            name,
            { headers: Object.keys(server.headers ?? {}), tools: server.tools },
          ]),
        )
      : null,
    configMode: existsSync(configFile) ? (statSync(configFile).mode & 0o777).toString(8) : null,
  });
}

function logged(): Record<string, unknown>[] {
  if (!existsSync(logPath as string)) return [];
  return readFileSync(logPath as string, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function send(message: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
}

let nextId = 1;
const waiting = new Map<number, (result: unknown) => void>();
function ask(method: string, params: unknown): Promise<unknown> {
  const id = nextId++;
  send({ id, method, params });
  return new Promise((resolve) => waiting.set(id, resolve));
}

function update(sessionId: string, body: Record<string, unknown>): void {
  send({ method: "session/update", params: { sessionId, update: body } });
}

/** The session's offered choices, as `session/new` answers them. */
function configOptions(): unknown[] {
  const options: unknown[] = [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: currentModel,
      options: models.map((model) => ({ value: model.id, name: model.name })),
    },
  ];
  const levels = levelsOf(currentModel);
  if (levels) {
    options.push({
      id: "thinking",
      name: "Thinking",
      category: "thought_level",
      type: "select",
      currentValue: levels[0],
      options: levels.map((level) => ({ value: level, name: level })),
    });
  }
  return options;
}

const servers = new Map<string, Http[]>();
let cancelled: (() => void) | undefined;
let promptCount =
  logged().filter((entry) => entry.method === "session/prompt").length -
  logged().filter((entry) => entry.cancelledBeforeWork !== undefined).length;
const announced = new Set<string>();

/** Names its agent's commands for a conversation, once per process, as the program does. */
function announce(sessionId: string): boolean {
  if (!scenario.commands || announced.has(sessionId)) return false;
  announced.add(sessionId);
  update(
    sessionId,
    scenario.malformedCommands
      ? { sessionUpdate: "available_commands_update" }
      : {
          sessionUpdate: "available_commands_update",
          availableCommands: scenario.commands.map((name) => ({ name, description: name })),
        },
  );
  return true;
}

function redacted(params: Record<string, unknown> | undefined): unknown {
  if (!params || !Array.isArray(params.mcpServers)) return params;
  return {
    ...params,
    mcpServers: (params.mcpServers as Http[]).map((server) => ({
      ...server,
      headers: server.headers.map((header) => ({ name: header.name, value: "(present)" })),
    })),
  };
}

async function toolClient(sessionId: string): Promise<Client> {
  const server =
    configuredServer() ?? servers.get(sessionId)?.find((candidate) => candidate.type === "http");
  if (!server) throw new Error("no http tool server was named");
  const headers = Object.fromEntries(server.headers.map((header) => [header.name, header.value]));
  const client = new Client({ name: "agy-stand-in", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers } }),
  );
  return client;
}

/**
 * The installed program's habit: list the tool server's tools before a
 * conversation's answer, as 1.5.6 does for one a conversation names and
 * 1.5.20 does for the one its own folder's config names.
 */
async function listWhenOpened(sessionId: string): Promise<void> {
  if (scenario.mcpHttp !== "unadvertised" && !configuredServer()) return;
  const client = await toolClient(sessionId);
  try {
    const listed = await client.listTools();
    log({ listedWhenOpened: listed.tools.map((tool) => tool.name) });
  } finally {
    await client.close();
  }
}

/**
 * The app's tools this turn cuts to fit the budget, and the server's name:
 * the listed tools and the person's skills, largest first, ties by name.
 */
async function cutTools(sessionId: string): Promise<{ cut: string[]; server: string }> {
  const server =
    configuredServer() ?? servers.get(sessionId)?.find((candidate) => candidate.type === "http");
  const client = await toolClient(sessionId);
  try {
    const listed = await client.listTools();
    const items = [
      ...listed.tools.map((tool) => ({
        name: tool.name,
        tokens: Math.ceil(
          (Buffer.byteLength(tool.name) +
            Buffer.byteLength(tool.description ?? "") +
            Buffer.byteLength(JSON.stringify(tool.inputSchema))) /
            3,
        ),
        tool: true,
      })),
      ...(scenario.skills ?? []).map((skill) => ({ ...skill, tool: false })),
    ].sort((a, b) => b.tokens - a.tokens || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    let total = items.reduce((sum, item) => sum + item.tokens, 0);
    const cut: string[] = [];
    for (const item of items) {
      if (total <= (scenario.customizationBudget ?? 20_000)) break;
      if (item.tool) cut.push(item.name);
      total -= item.tokens;
    }
    return { cut, server: server?.name ?? "" };
  } finally {
    await client.close();
  }
}

async function callTool(sessionId: string, name: string, args: unknown): Promise<unknown> {
  const client = await toolClient(sessionId);
  try {
    const listed = await client.listTools();
    log({ listedTools: listed.tools.map((tool) => tool.name) });
    return await client.callTool({ name, arguments: args as Record<string, unknown> });
  } finally {
    await client.close();
  }
}

/** The turn running now: the prompt its answer goes to, and the steps still to play. */
let running:
  | { id: number | string; steps: AgyStep[]; steered?: () => void; refuseLate: (number | string)[] }
  | undefined;

async function runTurn(id: number | string, sessionId: string, steps: AgyStep[]): Promise<void> {
  let stopReason: string | undefined = "end_turn";
  let usage: Record<string, number> | undefined;
  let call = 0;
  const turn: NonNullable<typeof running> = { id, steps: [...steps], refuseLate: [] };
  running = turn;
  for (let step = turn.steps.shift(); step; step = turn.steps.shift()) {
    if ("say" in step) {
      update(sessionId, {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: step.say },
      });
    } else if ("think" in step) {
      update(sessionId, {
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: step.think },
      });
    } else if ("tool" in step) {
      const toolCallId = `call-${promptCount}-${call++}`;
      const toolCall = {
        sessionUpdate: "tool_call",
        toolCallId,
        name: `mcp_infinitary_${step.tool.name}`,
        title: `Run mcp_infinitary_${step.tool.name}`,
        kind: "other",
        status: "pending",
        rawInput: step.tool.args,
      };
      update(sessionId, toolCall);
      if (scenario.askTools) {
        const answer = (await ask("session/request_permission", {
          sessionId,
          toolCall,
          options: [
            { optionId: "allow", name: "Allow", kind: "allow_once" },
            { optionId: "deny", name: "Deny", kind: "reject_once" },
          ],
        })) as { outcome?: { optionId?: string } };
        log({ permission: answer });
        if (answer.outcome?.optionId !== "allow") continue;
      }
      const budget = await cutTools(sessionId);
      if (budget.cut.length > 0) log({ cutTools: budget.cut });
      if (budget.cut.includes(step.tool.name)) {
        update(sessionId, {
          sessionUpdate: "tool_call_update",
          toolCallId,
          status: "failed",
          content: [
            {
              type: "content",
              content: {
                type: "text",
                text: `tool ${step.tool.name} is not enabled for server ${budget.server}`,
              },
            },
          ],
        });
        continue;
      }
      const result = (await callTool(sessionId, step.tool.name, step.tool.args)) as {
        content?: { type: string; text?: string }[];
        isError?: boolean;
      };
      log({ toolResult: result });
      update(sessionId, {
        sessionUpdate: "tool_call_update",
        toolCallId,
        status: result.isError ? "failed" : "completed",
        content: (result.content ?? []).map((item) => ({ type: "content", content: item })),
      });
    } else if ("shell" in step) {
      const toolCallId = `call-${promptCount}-${call++}`;
      update(sessionId, {
        sessionUpdate: "tool_call",
        toolCallId,
        title: `Run ${step.shell.command}`,
        kind: "execute",
        status: "in_progress",
        rawInput: { command: step.shell.command },
      });
      update(sessionId, {
        sessionUpdate: "tool_call_update",
        toolCallId,
        status: "completed",
        rawOutput: step.shell.output,
      });
    } else if ("permission" in step) {
      const answer = await ask("session/request_permission", {
        sessionId,
        toolCall: {
          toolCallId: `call-${promptCount}-${call}`,
          title: "Write a file",
          ...(step.permission === true ? {} : step.permission),
        },
        options: [
          { optionId: "once", name: "Allow once", kind: "allow_once" },
          { optionId: "always", name: "Always allow", kind: "allow_always" },
          { optionId: "no", name: "Reject", kind: "reject_once" },
        ],
      });
      log({ permission: answer });
    } else if ("wait" in step && step.wait === "steer") {
      await new Promise<void>((resolve) => {
        turn.steered = resolve;
        cancelled = resolve;
      });
    } else if ("wait" in step) {
      await new Promise<void>((resolve) => {
        cancelled = resolve;
      });
      stopReason = "cancelled";
      break;
    } else if ("signedOut" in step) {
      running = undefined;
      send({ id: turn.id, error: { code: -32000, message: "Authentication required" } });
      return;
    } else if ("exit" in step) {
      process.stderr.write("stand-in stopped on purpose\n");
      process.exit(step.exit);
    } else if ("stop" in step) {
      stopReason = step.stop;
    } else if ("contextUsed" in step) {
      update(sessionId, { sessionUpdate: "usage_update", used: step.contextUsed, size: 1_048_576 });
    } else if ("usage" in step) {
      usage = step.usage;
    } else if ("plan" in step) {
      update(sessionId, {
        sessionUpdate: "plan",
        entries: [{ content: step.plan, priority: "medium", status: "pending" }],
      });
    } else if ("strayUpdate" in step) {
      update(sessionId, {
        sessionUpdate: "tool_call_update",
        toolCallId: step.strayUpdate,
        status: "completed",
      });
    } else if ("noStopReason" in step) {
      stopReason = undefined;
    } else if ("moveModel" in step) {
      currentModel = step.moveModel;
      update(sessionId, { sessionUpdate: "config_option_update", configOptions: configOptions() });
    }
    if (cancelledNow) {
      stopReason = "cancelled";
      break;
    }
  }
  cancelledNow = false;
  running = undefined;
  send({
    id: turn.id,
    result: { ...(stopReason ? { stopReason } : {}), ...(usage ? { usage } : {}) },
  });
  for (const late of turn.refuseLate) {
    send({ id: late, error: { code: -32603, message: "Prompt refused" } });
  }
}

/** A cancel arrived while a turn waited for a steer: the turn ends cancelled. */
let cancelledNow = false;

async function handle(message: Message): Promise<void> {
  if (message.method === undefined && message.id !== undefined) {
    const done = waiting.get(Number(message.id));
    waiting.delete(Number(message.id));
    done?.((message as { result?: unknown }).result);
    return;
  }
  const params = message.params ?? {};
  log({ method: message.method, params: redacted(params) });
  const sessionId = typeof params.sessionId === "string" ? params.sessionId : "";
  if (scenario.authAt !== undefined && message.method === scenario.authAt) {
    send({ id: message.id, error: { code: -32000, message: "Authentication required" } });
    return;
  }
  if (scenario.exitAt !== undefined && message.method === scenario.exitAt) process.exit(1);
  if (scenario.malformedAt !== undefined && message.method === scenario.malformedAt) {
    process.stdout.write("Loaded cached credentials.\n");
    send({ id: message.id, result: "ok" });
    return;
  }
  switch (message.method) {
    case "initialize":
      if (scenario.silent) return;
      send({
        id: message.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: {
            loadSession: false,
            ...((scenario.mcpHttp ?? true) === true ? { mcpCapabilities: { http: true } } : {}),
            ...(scenario.resume ? { sessionCapabilities: { resume: {} } } : {}),
          },
          ...(scenario.version ? { agentInfo: { name: "agy", version: scenario.version } } : {}),
          authMethods: [],
        },
      });
      return;
    case "logout": {
      if (geminiDir) {
        rmSync(join(geminiDir, "antigravity-cli", "antigravity-oauth-token"), { force: true });
      }
      send({ id: message.id, result: {} });
      return;
    }
    case "session/new": {
      if (scenario.auth === "required") {
        send({ id: message.id, error: { code: -32000, message: "Authentication required" } });
        return;
      }
      const id = `standin-${Date.now().toString(36)}`;
      servers.set(id, params.mcpServers as Http[]);
      await listWhenOpened(id);
      log({ created: id });
      if (scenario.otherConversationSays) {
        update("standin-other", {
          sessionUpdate: "current_model_update",
          currentModelId: scenario.otherConversationSays,
        });
      }
      const offered = scenario.newNamesNoModel
        ? configOptions().map((option) => ({ ...(option as object), currentValue: undefined }))
        : configOptions();
      send({
        id: message.id,
        result: {
          sessionId: id,
          configOptions: offered,
          ...(scenario.tier
            ? { _meta: { antigravity: { tier: { name: scenario.tier, id: "free-tier" } } } }
            : {}),
        },
      });
      return;
    }
    case "session/close":
      send({ id: message.id, result: {} });
      return;
    case "session/resume": {
      const known = logged().some((entry) => entry.created === sessionId);
      if (!known) {
        if (scenario.resumeRefusalSays) {
          update(sessionId, {
            sessionUpdate: "current_model_update",
            currentModelId: scenario.resumeRefusalSays,
          });
        }
        send({ id: message.id, error: { code: -32002, message: "Session not found" } });
        return;
      }
      servers.set(sessionId, params.mcpServers as Http[]);
      await listWhenOpened(sessionId);
      announce(sessionId);
      send({ id: message.id, result: { configOptions: configOptions() } });
      return;
    }
    case "session/set_config_option":
      if (
        params.configId === "thinking" &&
        scenario.thoughtLevelsByModel &&
        !(levelsOf(currentModel) ?? []).includes(String(params.value))
      ) {
        const name = models.find((model) => model.id === currentModel)?.name ?? currentModel;
        log({ refusedLevel: params.value, model: currentModel });
        send({
          id: message.id,
          error: {
            code: -32603,
            message: `Thinking level "${String(params.value)}" is not offered for model "${name}"`,
          },
        });
        return;
      }
      if (
        scenario.configCall &&
        (scenario.configCall.value ?? params.value) === params.value &&
        !logged().some((entry) => entry.configCallResult)
      ) {
        const { name, args } = scenario.configCall;
        log({ configCallResult: await callTool(sessionId, name, args) });
      }
      if (
        params.configId === "model" &&
        logged().filter((entry) => entry.refusedModelSet).length < (scenario.refuseModelSets ?? 0)
      ) {
        log({ refusedModelSet: params.value });
        send({ id: message.id, error: { code: -32603, message: "Model unavailable" } });
        return;
      }
      if (
        params.configId === "model" &&
        logged().filter((entry) => entry.ignoredModelSet).length < (scenario.ignoreModelSets ?? 0)
      ) {
        log({ ignoredModelSet: params.value });
      } else if (params.configId === "model") currentModel = String(params.value);
      if (params.configId === "model" && scenario.moveAfterConfirm) {
        const confirmed = {
          jsonrpc: "2.0",
          id: message.id,
          result: { configOptions: configOptions() },
        };
        currentModel = scenario.moveAfterConfirm;
        const moved = {
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId,
            update: { sessionUpdate: "current_model_update", currentModelId: currentModel },
          },
        };
        process.stdout.write(`${JSON.stringify(confirmed)}\n${JSON.stringify(moved)}\n`);
        return;
      }
      if (params.configId === "model" && scenario.modelUpdateOnSet) {
        currentModel = scenario.modelUpdateOnSet;
        update(sessionId, { sessionUpdate: "current_model_update", currentModelId: currentModel });
      }
      send({
        id: message.id,
        result: scenario.bareConfigReplies ? {} : { configOptions: configOptions() },
      });
      return;
    case "session/prompt": {
      if (!running && announce(sessionId) && !scenario.ignoreOpeningCancel) {
        let start: NodeJS.Timeout | undefined;
        const stopped = await new Promise<boolean>((resolve) => {
          cancelled = () => resolve(true);
          start = setTimeout(() => resolve(false), 5_000);
        });
        clearTimeout(start);
        cancelled = undefined;
        if (stopped) {
          const text = (params.prompt as { text?: string }[]).map((block) => block.text);
          log({ cancelledBeforeWork: text });
          if (scenario.openingCall) {
            const { name, args } = scenario.openingCall;
            log({ toolResult: await callTool(sessionId, name, args) });
          }
          send({
            id: message.id,
            result: {
              stopReason: "cancelled",
              ...(scenario.openingUsage ? { usage: scenario.openingUsage } : {}),
            },
          });
          return;
        }
      }
      const turns = scenario.watchTurns
        ? (JSON.parse(readFileSync(fixturePath, "utf8")) as AgyScenario).turns
        : scenario.turns;
      const steps = turns[promptCount] ?? [{ say: "Nothing more scripted." }];
      promptCount += 1;
      if (running && scenario.refuseSteers === "after-end") {
        log({ refusedSteer: message.id });
        running.refuseLate.push(message.id as number);
        const steered = running.steered;
        running.steered = undefined;
        steered?.();
        return;
      }
      if (running && scenario.refuseSteers) {
        log({ refusedSteer: message.id });
        send({ id: message.id, error: { code: -32603, message: "Prompt refused" } });
        const steered = running.steered;
        running.steered = undefined;
        steered?.();
        return;
      }
      if (running) {
        // A steer: the earlier prompt is answered at once, and the steer's
        // steps play inside the running turn, whose end answers the steer.
        log({ steered: message.id });
        send({ id: running.id, result: { stopReason: "end_turn" } });
        running.id = message.id as number;
        running.steps.push(...steps);
        const steered = running.steered;
        running.steered = undefined;
        steered?.();
        return;
      }
      await runTurn(message.id as number, sessionId, steps);
      return;
    }
    case "session/cancel":
      if (running?.steered) cancelledNow = true;
      cancelled?.();
      cancelled = undefined;
      return;
    default:
      if (message.id !== undefined) {
        send({ id: message.id, error: { code: -32601, message: "Method not found" } });
      }
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  void handle(JSON.parse(line) as Message).catch((caught: unknown) => {
    process.stderr.write(`${caught instanceof Error ? caught.message : String(caught)}\n`);
    process.exit(3);
  });
});

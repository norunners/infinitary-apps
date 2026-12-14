import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { claudeEnvFor, resolveClaudeExecutable } from "../../src/core/claude/claudeCli.ts";
import { CLAUDE_SESSION_ENV } from "../../src/core/claude/claudeSessionOptions.ts";
import { claudeToolServer } from "../../src/core/claude/claudeTaskTools.ts";
import { hostEnv } from "../../src/core/hostEnv.ts";
import type { BoundTool } from "../../src/core/session/tools.ts";
import { APP_GIT_IDENTITY, git } from "../../src/core/workspace/git.ts";
import {
  bridgeFor,
  CLAUDE_SHELL,
  FORK_STOP as STOP,
  commandAnswer,
  equivalent,
  type NextCallFork,
  type CallReading,
  type ObservedCall,
  readCalls,
  recordedAs,
  recordedFor,
  resultText,
} from "./nextCall.ts";
import { type Entry, NUDGE } from "./refusalReplay.ts";
import { projectFolder, sweepForks } from "./refusalReplayLive.ts";
import { CLIENT_ENDED, claudeAccountFolder, claudeCrewClient, claudeCrewFolder } from "./runner.ts";

/** Requests a fork may make before it ends without the call. */
const MAX_TURNS = 6;

export type NextCallAnswer = {
  observed: ObservedCall[];
  /** The answer's blocks, thinking left out, each with the request it came in. */
  blocks: { request: number; block: unknown }[];
  ended: "answered" | "failed";
  /** Whether the client's forked session carried the fork's history as written. */
  delivered: boolean;
  usage?: unknown;
  modelUsage?: unknown;
};

type Decision = { allow: false; stop: boolean; reason: string } | { allow: true; updatedInput?: Record<string, unknown> };

/**
 * What the fork does with one call: a call that reaches the target ends the case before it runs; a
 * malformed tool call gets the host's refusal; a shell line in the commands arm prints each task
 * command's answer in order, a help read, home view or malformed command in the real bridge's own
 * words and an app call the real session also made from the target's message on as recorded; any
 * other call the real session also made is answered as recorded; anything else ends the case.
 */
export function decide(
  fork: NextCallFork,
  call: { name: string; input: unknown },
  scratch: string,
  readBack: number,
  bridge: (line: string) => Promise<string>,
): Promise<Decision> | Decision {
  const readings = readCalls(fork.arm, call);
  const first = readings[0] ?? { kind: "other" as const };
  if (readings.some((reading) => equivalent(fork, reading))) return { allow: false, stop: true, reason: STOP };
  if (first.kind === "malformed" && call.name !== CLAUDE_SHELL)
    return { allow: false, stop: false, reason: first.detail };
  const printed = (text: string, exit: number) => {
    const file = join(scratch, `answer-${readBack}.txt`);
    writeFileSync(file, text);
    return { allow: true as const, updatedInput: { command: `cat '${file}'${exit ? `; exit ${exit}` : ""}` } };
  };
  if (call.name === CLAUDE_SHELL && fork.arm === "commands" && first.kind !== "other") {
    const answers = lineAnswers(fork, readings, bridge);
    if (!answers) return { allow: false, stop: true, reason: STOP };
    return answers.then((each) =>
      printed(each.map(({ text }) => (text.endsWith("\n") ? text : `${text}\n`)).join(""), each.at(-1)!.exit),
    );
  }
  const recorded = recordedFor(fork, call);
  if (!recorded) return { allow: false, stop: true, reason: STOP };
  if (call.name.startsWith("mcp__infinitary__")) return { allow: true };
  if (call.name !== CLAUDE_SHELL) return { allow: false, stop: true, reason: STOP };
  return printed(resultText(recorded.result), recorded.result.is_error ? 1 : 0);
}

/**
 * Each task command's answer on a commands-arm line, in the order the line runs them, or undefined
 * when one cannot be answered: a command the scorer cannot read, or an app call the real session
 * did not make. The operators between them are not kept (`commandSegments`), so every command
 * answers and the line exits with the last one's status, as `;` would; words the line prints or
 * pipes through around its task commands are left out.
 */
function lineAnswers(
  fork: NextCallFork,
  readings: readonly CallReading[],
  bridge: (line: string) => Promise<string>,
): Promise<{ text: string; exit: number }[]> | undefined {
  const each: (() => Promise<{ text: string; exit: number }>)[] = [];
  for (const reading of readings) {
    if (reading.kind === "help" || reading.kind === "home" || (reading.kind === "malformed" && reading.line)) {
      const line = reading.line!;
      each.push(async () => {
        const text = await bridge(line);
        const exit = /Command exited with code (\d+)\s*$/.exec(text);
        return { text: text.replace(/\nCommand exited with code \d+\s*$/, ""), exit: exit ? Number(exit[1]) : 0 };
      });
      continue;
    }
    const recorded = reading.kind === "app" ? recordedAs(fork, reading) : undefined;
    if (reading.kind !== "app" || !recorded) return undefined;
    // A command the session made as a typed app call prints that call's recorded answer as the
    // command would.
    const answer = commandAnswer(reading.tool, reading.params, recorded.result);
    each.push(async () => ({ text: answer.text, exit: answer.failed ? 1 : 0 }));
  }
  return (async () => {
    const out: { text: string; exit: number }[] = [];
    for (const answer of each) out.push(await answer());
    return out;
  })();
}

/**
 * The fork's history and prompt moved to `root`, a folder made as the recorded working copy was
 * (`workingCopy`), for the client to resume as session `sessionId`: every mention of the recorded
 * working copy, of the client's folder name for it and of the recorded session's id names the
 * fork's own instead. The client then finds the environment its history recorded and tells the model
 * of no move; INF-9707's forks, run from a scratch folder, were told their working directory had
 * moved and was no git repository, and spent their next call checking. `cwd` is the folder the last
 * environment row names, moved likewise, and never a folder outside `root`.
 */
export function relocated(
  fork: NextCallFork,
  root: string,
  sessionId: string,
): { entries: Entry[]; system: string; cwd: string } {
  const place = fork.place;
  if (!place) return { entries: fork.entries.map((entry) => ({ ...entry, cwd: root })), system: fork.system, cwd: root };
  const swaps: [string, string][] = [
    [place.root, root],
    [projectFolder(place.root), projectFolder(root)],
    [place.sessionId, sessionId],
  ];
  const swap = (text: string, quoted = false) =>
    swaps.reduce(
      (out, [from, to]) =>
        quoted ? out.replaceAll(JSON.stringify(from).slice(1, -1), JSON.stringify(to).slice(1, -1)) : out.replaceAll(from, to),
      text,
    );
  const within = (folder: string | undefined) =>
    folder !== undefined && (folder === root || folder.startsWith(`${root}/`));
  const moved = swap(place.cwd);
  const cwd = within(moved) ? moved : root;
  const entries = fork.entries.map((entry) => {
    const out = JSON.parse(swap(JSON.stringify(entry), true)) as Entry;
    return { ...out, cwd: within(out.cwd) ? out.cwd : cwd };
  });
  return { entries, system: swap(fork.system), cwd };
}

/**
 * A folder at `root` made as the recorded working copy was: a git worktree of a scratch repository
 * beside it, a repository of its own, or a plain folder. Git reads none of the person's settings
 * here, and its one commit is empty.
 */
async function workingCopy(scratch: string, root: string, place: NextCallFork["place"]): Promise<void> {
  const isolated = {
    env: { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TEMPLATE_DIR: "" },
  };
  const gitIn = (folder: string, args: string[]) =>
    git(folder, [...APP_GIT_IDENTITY, "-c", "commit.gpgSign=false", ...args], isolated);
  // A case run again in the same scratch folder starts from a new working copy.
  rmSync(dirname(root), { recursive: true, force: true });
  rmSync(join(scratch, "repo"), { recursive: true, force: true });
  if (place?.isWorktree) {
    const repo = join(scratch, "repo");
    mkdirSync(repo, { recursive: true });
    await gitIn(repo, ["init", "-q"]);
    await gitIn(repo, ["commit", "-q", "--allow-empty", "-m", "Fork working copy"]);
    await gitIn(repo, ["worktree", "add", "-q", "--detach", root]);
    return;
  }
  mkdirSync(root, { recursive: true });
  if (place?.isGitRepo) await gitIn(root, ["init", "-q"]);
}

/** Whether the session the client forked holds the fork's last entry as the fork wrote it. */
function carriesFork(entries: readonly Entry[], folder: string, sessionId: string): boolean {
  const last = JSON.stringify(entries.at(-1)?.message?.content);
  return readdirSync(folder)
    .filter((name) => name.endsWith(".jsonl") && name !== `${sessionId}.jsonl`)
    .some((name) =>
      readFileSync(join(folder, name), "utf8")
        .split("\n")
        .filter(Boolean)
        .some((line) => JSON.stringify((JSON.parse(line) as { message?: { content?: unknown } }).message?.content) === last),
    );
}

/**
 * Run one fork on the account's own Claude folder, as the refusal replay runs one
 * (`refusalReplayLive.ts`): the forked transcript is written under its projects folder and resumed
 * as a fork with {@link NUDGE}; {@link decide} decides every call. The case ends at the target's
 * call, a call the fork cannot answer, or its request allowance.
 */
export async function nextCallOnce(
  fork: NextCallFork,
  input: {
    configDir: string;
    model: string;
    scratch: string;
    /** The client and its environment, where a test boxes one; else the installed client on the host's. */
    client?: { executable: string; env: NodeJS.ProcessEnv };
  },
): Promise<NextCallAnswer> {
  mkdirSync(input.scratch, { recursive: true });
  const scratch = realpathSync(input.scratch);
  // The client's fork of the session takes this id, so its folders can be named in the history.
  const forkId = randomUUID();
  const root = join(scratch, "worktrees", basename(fork.place?.root ?? "repo"));
  await workingCopy(scratch, root, fork.place);
  const place = relocated(fork, root, forkId);
  const cwd = place.cwd;
  mkdirSync(cwd, { recursive: true });
  // What a read prints lies outside the working copy, as a crewmate's own files would.
  const answers = join(scratch, "answers");
  mkdirSync(answers, { recursive: true });
  const folder = join(input.configDir, "projects", projectFolder(cwd));
  const sessionId = fork.entries[0]?.sessionId ?? "";
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, `${sessionId}.jsonl`),
    `${place.entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`,
  );
  const tools: BoundTool[] = fork.tools.map((tool) => ({
    name: tool.name,
    label: tool.name,
    description: tool.description,
    parameters: tool.inputSchema as BoundTool["parameters"],
    run: async (params: unknown) => {
      const recorded = recordedFor(fork, { name: `mcp__infinitary__${tool.name}`, input: params });
      if (!recorded) throw new Error(STOP);
      if (recorded.result.is_error) throw new Error(resultText(recorded.result));
      return { text: resultText(recorded.result) };
    },
  }));
  const bridge = bridgeFor(fork);
  let readBacks = 0;
  async function* prompt(): AsyncGenerator<SDKUserMessage> {
    yield { type: "user", message: { role: "user", content: NUDGE }, parent_tool_use_id: null };
  }
  const blocks: NextCallAnswer["blocks"] = [];
  const observed: ObservedCall[] = [];
  const requests = new Map<string, number>();
  let failure: string | undefined;
  let usage: unknown;
  let modelUsage: unknown;
  const run = query({
    prompt: prompt(),
    options: {
      cwd,
      resume: sessionId,
      forkSession: true,
      sessionId: forkId,
      env: {
        ...claudeEnvFor(input.client?.env ?? hostEnv(), input.configDir),
        ...CLAUDE_SESSION_ENV,
        CLAUDE_CODE_MAX_RETRIES: "0",
      },
      settingSources: [],
      strictMcpConfig: true,
      systemPrompt: place.system,
      mcpServers: { infinitary: claudeToolServer(tools) } as never,
      model: input.model,
      ...(fork.effort ? { effort: fork.effort as never } : {}),
      maxTurns: MAX_TURNS,
      canUseTool: async () => ({ behavior: "deny", message: STOP, interrupt: true }),
      hooks: {
        PreToolUse: [
          {
            hooks: [
              async (hook) => {
                const call = hook as { tool_name: string; tool_input: unknown };
                const decision = await decide(fork, { name: call.tool_name, input: call.tool_input }, answers, readBacks++, bridge);
                if (!decision.allow)
                  return {
                    ...(decision.stop ? { continue: false, stopReason: STOP } : {}),
                    hookSpecificOutput: {
                      hookEventName: "PreToolUse" as const,
                      permissionDecision: "deny" as const,
                      permissionDecisionReason: decision.reason,
                    },
                  };
                return {
                  hookSpecificOutput: {
                    hookEventName: "PreToolUse" as const,
                    permissionDecision: "allow" as const,
                    ...(decision.updatedInput ? { updatedInput: decision.updatedInput } : {}),
                  },
                };
              },
            ],
          },
        ],
      },
      ...(input.client
        ? { pathToClaudeCodeExecutable: input.client.executable }
        : resolveClaudeExecutable()
          ? { pathToClaudeCodeExecutable: resolveClaudeExecutable()! }
          : {}),
    },
  });
  try {
    for await (const message of run) {
      if (message.type === "assistant" && !message.parent_tool_use_id) {
        usage = message.message.usage;
        const id = String(message.message.id);
        if (!requests.has(id)) requests.set(id, requests.size + 1);
        const request = requests.get(id)!;
        for (const block of message.message.content as { type: string; name?: string; input?: unknown }[]) {
          if (block.type === "thinking" || block.type === "redacted_thinking") continue;
          blocks.push({ request, block });
          if (block.type === "tool_use") observed.push({ request, name: block.name ?? "", input: block.input });
        }
      }
      if (message.type === "result") modelUsage = message.modelUsage;
    }
  } catch (error) {
    failure = error instanceof Error ? error.name : "failed";
  } finally {
    run.close();
  }
  let delivered = false;
  try {
    delivered = carriesFork(place.entries, folder, sessionId);
  } finally {
    rmSync(folder, { recursive: true, force: true });
    rmSync(join(scratch, "worktrees"), { recursive: true, force: true });
    rmSync(join(scratch, "repo"), { recursive: true, force: true });
  }
  const ended: NextCallAnswer["ended"] = blocks.length > 0 && !failure && delivered ? "answered" : "failed";
  return { observed, blocks, ended, delivered, usage, modelUsage };
}

/** A case of a live round: its fork is read only when the case opens. */
export type NextCallCase = { id: string; fork: () => NextCallFork | Promise<NextCallFork> };

/**
 * Run a round's cases in order on the named account's own Claude folder, only under the Claude
 * crewmate's client, as the refusal replay's round does (`replayLive`). A failed case stops the
 * round: no automatic retry on the captain's account.
 */
export async function nextCallLive<C extends NextCallCase>(
  cases: readonly C[],
  input: { userData: string; account: string; model: string; scratchRoot: string },
  onAnswer: (c: C, answer: NextCallAnswer) => void,
  deps: { underClient?: () => boolean; crewFolder?: string; once?: typeof nextCallOnce } = {},
): Promise<"finished" | "failed" | typeof CLIENT_ENDED> {
  const underClient = deps.underClient ?? claudeCrewClient();
  if (!underClient()) throw new Error("A live next-call round must run under the Claude crewmate's own client");
  const configDir = claudeAccountFolder(input.userData, input.account, deps.crewFolder ?? claudeCrewFolder());
  const once = deps.once ?? nextCallOnce;
  sweepForks(configDir, input.scratchRoot);
  try {
    for (const c of cases) {
      if (!underClient()) return CLIENT_ENDED;
      const answer = await once(await c.fork(), { configDir, model: input.model, scratch: join(input.scratchRoot, c.id) });
      onAnswer(c, answer);
      if (answer.ended === "failed") return "failed";
    }
    return "finished";
  } finally {
    sweepForks(configDir, input.scratchRoot);
  }
}

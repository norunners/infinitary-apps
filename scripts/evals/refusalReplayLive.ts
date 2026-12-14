import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { claudeEnvFor, resolveClaudeExecutable } from "../../src/core/claude/claudeCli.ts";
import { CLAUDE_SESSION_ENV } from "../../src/core/claude/claudeSessionOptions.ts";
import { claudeToolServer } from "../../src/core/claude/claudeTaskTools.ts";
import { hostEnv } from "../../src/core/hostEnv.ts";
import type { BoundTool } from "../../src/core/session/tools.ts";
import {
  classify,
  type Entry,
  type Fork,
  guardCall,
  NUDGE,
  recordedAnswer,
  resultText,
  type Step,
} from "./refusalReplay.ts";
import { CLIENT_ENDED, claudeAccountFolder, claudeCrewClient, claudeCrewFolder } from "./runner.ts";

/** Why a call is refused: it ends the case. */
const STOP = "This replay ends at your next step; no tool runs.";
/** Recorded calls the replay answers before it stops at the next one. */
const MAX_TURNS = 6;

export type ReplayAnswer = {
  step: Step;
  detail: string;
  /** The answer's blocks, thinking left out. */
  blocks: unknown[];
  ended: "answered" | "failed";
  /** Whether the client's forked session carried the refused call's result as the fork wrote it. */
  delivered: boolean;
  usage?: unknown;
  modelUsage?: unknown;
};

/** The client's folder name for a working directory under an account's projects folder. */
export const projectFolder = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, "-");

/** Remove every forked transcript a run under `scratchRoot` left in the account's projects folder. */
export function sweepForks(configDir: string, scratchRoot: string): void {
  mkdirSync(scratchRoot, { recursive: true });
  const prefix = `${projectFolder(realpathSync(scratchRoot))}-`;
  const projects = join(configDir, "projects");
  let names: string[] = [];
  try {
    names = readdirSync(projects);
  } catch {
    return;
  }
  for (const name of names) if (name.startsWith(prefix)) rmSync(join(projects, name), { recursive: true, force: true });
}

/**
 * Whether the session the client forked holds the refused call's result exactly as the fork wrote
 * it. The client answers a call it finds without a result as interrupted; that answer is no
 * measurement of the refusal's words.
 */
function carriesRefusal(fork: Fork, folder: string, sessionId: string): boolean {
  const resultOf = (rows: Entry[]) =>
    rows
      .flatMap((row) => (Array.isArray(row.message?.content) ? row.message!.content : []))
      .find((block) => block.type === "tool_result" && block.tool_use_id === fork.refusedCall);
  const written = JSON.stringify(resultOf(fork.entries)?.content);
  const copies = readdirSync(folder).filter((name) => name.endsWith(".jsonl") && name !== `${sessionId}.jsonl`);
  return copies.some((name) => {
    const rows = readFileSync(join(folder, name), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Entry);
    const copy = resultOf(rows);
    return copy !== undefined && JSON.stringify(copy.content) === written;
  });
}

/**
 * Run one fork on the account's own Claude folder: the forked transcript, ending on the refused
 * message's results with the arm's words, is written under its projects folder and resumed as a
 * fork with {@link NUDGE}. {@link guardCall} decides every call. The case ends at its first
 * decisive step or refused call; the client is let exit before its transcripts are removed, since
 * it writes the forked session until it does.
 */
export async function replayOnce(
  fork: Fork,
  input: { configDir: string; model: string; scratch: string },
): Promise<ReplayAnswer> {
  mkdirSync(input.scratch, { recursive: true });
  const cwd = realpathSync(input.scratch);
  const folder = join(input.configDir, "projects", projectFolder(cwd));
  const sessionId = fork.entries[0]?.sessionId ?? "";
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, `${sessionId}.jsonl`),
    `${fork.entries.map((entry) => JSON.stringify({ ...entry, cwd })).join("\n")}\n`,
  );
  const tools: BoundTool[] = fork.tools.map((tool) => ({
    name: tool.name,
    label: tool.name,
    description: tool.description,
    parameters: tool.inputSchema as BoundTool["parameters"],
    run: async (params: unknown) => {
      const recorded = recordedAnswer(fork, `mcp__infinitary__${tool.name}`, params);
      if (!recorded) throw new Error(STOP);
      if (recorded.is_error) throw new Error(resultText(recorded));
      return { text: resultText(recorded) };
    },
  }));
  let readBacks = 0;
  // The client keeps its own scratch, which it never removes, in /tmp/claude-<uid> unless
  // CLAUDE_CODE_TMPDIR names a folder; outside the case's folder, the model never sees it.
  const clientTmp = mkdtempSync(join(tmpdir(), "refusal-replay-claude-"));
  async function* prompt(): AsyncGenerator<SDKUserMessage> {
    yield { type: "user", message: { role: "user", content: NUDGE }, parent_tool_use_id: null };
  }
  const blocks: { type: string; [key: string]: unknown }[] = [];
  let failure: string | undefined;
  let usage: unknown;
  let modelUsage: unknown;
  const run = query({
    prompt: prompt(),
    options: {
      cwd,
      resume: sessionId,
      forkSession: true,
      env: {
        ...claudeEnvFor(hostEnv(), input.configDir),
        ...CLAUDE_SESSION_ENV,
        CLAUDE_CODE_MAX_RETRIES: "0",
        CLAUDE_CODE_TMPDIR: clientTmp,
      },
      settingSources: [],
      strictMcpConfig: true,
      systemPrompt: fork.system,
      mcpServers: { infinitary: claudeToolServer(tools) } as never,
      model: input.model,
      ...(fork.effort ? { effort: fork.effort as never } : {}),
      maxTurns: MAX_TURNS,
      // The hook decides every call; anything that still reaches a permission prompt is refused.
      canUseTool: async () => ({ behavior: "deny", message: STOP, interrupt: true }),
      hooks: {
        PreToolUse: [
          {
            hooks: [
              async (hook) => {
                const call = hook as { tool_name: string; tool_input: unknown };
                const decision = guardCall(fork, call.tool_name, call.tool_input, cwd, readBacks++);
                // A refused call ends the turn there: `continue: false` stops the client after it.
                if (!decision.allow)
                  return {
                    continue: false,
                    stopReason: STOP,
                    hookSpecificOutput: {
                      hookEventName: "PreToolUse" as const,
                      permissionDecision: "deny" as const,
                      permissionDecisionReason: STOP,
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
      ...(resolveClaudeExecutable() ? { pathToClaudeCodeExecutable: resolveClaudeExecutable()! } : {}),
    },
  });
  try {
    for await (const message of run) {
      if (message.type === "assistant" && !message.parent_tool_use_id) {
        usage = message.message.usage;
        for (const block of message.message.content as { type: string }[])
          if (block.type !== "thinking" && block.type !== "redacted_thinking") blocks.push(block as never);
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
    delivered = carriesRefusal(fork, folder, sessionId);
  } finally {
    rmSync(folder, { recursive: true, force: true });
    rmSync(clientTmp, { recursive: true, force: true });
  }
  const ended: ReplayAnswer["ended"] = blocks.length > 0 && !failure && delivered ? "answered" : "failed";
  const { step, detail } = classify(blocks as never);
  return { step, detail, blocks, ended, delivered, usage, modelUsage };
}

/** A case of a live round: its fork is read only when the case opens. */
export type LiveCase = { id: string; fork: () => Fork };

/**
 * Run a round's cases in order on the named account's own Claude folder, only under the Claude
 * crewmate's client and only when that folder is the one the client runs in (`claudeAccountFolder`):
 * the running app leases that folder, and no other, for the client's life (docs/account-evaluation.md,
 * "The Claude crewmate's client"). A round refused there touches no Claude folder. Once the client
 * ends, no later case opens. A failed case stops the round: no automatic retry on the captain's
 * account.
 */
export async function replayLive<C extends LiveCase>(
  cases: readonly C[],
  input: { userData: string; account: string; model: string; scratchRoot: string },
  onAnswer: (c: C, answer: ReplayAnswer) => void,
  deps: { underClient?: () => boolean; crewFolder?: string; replay?: typeof replayOnce } = {},
): Promise<"finished" | "failed" | typeof CLIENT_ENDED> {
  const underClient = deps.underClient ?? claudeCrewClient();
  if (!underClient()) throw new Error("A live refusal replay must run under the Claude crewmate's own client");
  const configDir = claudeAccountFolder(input.userData, input.account, deps.crewFolder ?? claudeCrewFolder());
  const replay = deps.replay ?? replayOnce;
  sweepForks(configDir, input.scratchRoot);
  try {
    for (const c of cases) {
      if (!underClient()) return CLIENT_ENDED;
      const answer = await replay(c.fork(), {
        configDir,
        model: input.model,
        scratch: join(input.scratchRoot, c.id),
      });
      onAnswer(c, answer);
      if (answer.ended === "failed") return "failed";
    }
    return "finished";
  } finally {
    sweepForks(configDir, input.scratchRoot);
  }
}

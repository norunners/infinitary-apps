import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { bridgeFor, forkBefore, withHelpReads } from "../scripts/evals/nextCall.ts";
import { nextCallOnce } from "../scripts/evals/nextCallLive.ts";
import type { Entry } from "../scripts/evals/refusalReplay.ts";
import { projectFolder } from "../scripts/evals/refusalReplayLive.ts";
import { withAppToolWords } from "../src/core/axi/appToolWords.ts";
import { resolveClaudeExecutable } from "../src/core/claude/claudeCli.ts";
import { CLAUDE_MODEL_PROVIDER } from "../src/core/claude/claudeQueryCore.ts";
import { resetStoreLeasesForTest } from "../src/core/claude/claudeStoreLease.ts";
import { createClaudeSessionFactory } from "../src/core/claude/session.ts";
import { crewmateSessionSpec } from "../src/core/orchestrator/crewSession.ts";
import { appPathsFor, crewmateSessionsDir } from "../src/core/paths.ts";
import { crewmateBackendNote } from "../src/core/pi/piResources.ts";
import { LOCAL_MACHINE_ID } from "../src/core/session/session.ts";
import { SessionRecordStore } from "../src/core/storage/sessionRecordStore.ts";
import { sdkBundledClaudeClient, writeMockClaudeClient } from "./e2e/mockClaudeClient.ts";
import {
  answerText,
  beginAnthropicStream,
  finishAnthropicStream,
  type StubApi,
  startStubApi,
  writeAnthropicToolUse,
} from "./helpers/anthropicDialect.ts";
import { crewmateToolDelegate } from "./helpers/crewmateToolDelegate.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

// Three client starts in turn (one recorded session, two forks of it); the boxed client starts in
// about 2 s on the Linux checks (claudeCrewAgents), so 40 s as claudeCrewContract sizes four.
vi.setConfig({ testTimeout: 40_000 });

/**
 * Intent: INF-9584's approved plan (part eval-gate) measures the command form by forking a real
 * Claude crewmate session in the words the command switch serves. The client resumes a session on
 * the system prompt and tool list its `prompt_snapshot` recorded, not on the ones it is handed
 * (docs/claude-client.md), so this runs the next-call driver on the client the product would run,
 * boxed against a local stub API, over a session that client recorded itself: the commands fork's
 * request must carry the switch's words and no bridged tool, and the tools fork's the recorded ones.
 */

const MODEL = "claude-haiku-4-5";
/** Every request of the recorded crewmate carries it; the client's housekeeping does not. */
const CREWMATE = "You are a crewmate";
const RUN = "/repos/acme/site/actions/runs/7";

let api: StubApi;

beforeAll(async () => {
  api = await startStubApi((body) => JSON.stringify(body.system ?? "").includes(CREWMATE));
});

afterAll(async () => {
  await api.close();
});

/**
 * A crewmate session the boxed client records in a task's worktree, as the app runs one: a progress
 * note, a read of the run, an answer.
 */
async function recordedSession(home: string, executable: string) {
  const configDir = join(home, ".claude");
  const repo = join(home, "repo");
  const cwd = join(home, "worktrees", "task-1");
  mkdirSync(repo, { recursive: true });
  const isolated = {
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  };
  execFileSync("git", ["init", "-q", repo], isolated);
  execFileSync(
    "git",
    ["-C", repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid"].concat([
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "Fixture",
    ]),
    isolated,
  );
  execFileSync("git", ["-C", repo, "worktree", "add", "-q", "--detach", cwd], isolated);
  const paths = appPathsFor(scratchDir("next-call-resume-app-"));
  const store = new SessionRecordStore(crewmateSessionsDir(paths, "task-1"));
  const factory = createClaudeSessionFactory({
    configDir,
    env: () => ({ PATH: process.env.PATH ?? "", HOME: home, INFINITARY_CLAUDE_CLI: executable }),
    clock: { now: () => Date.now(), register: () => () => {} },
    log: () => {},
    records: () => store,
  });
  const { calls: _calls, ...delegate } = crewmateToolDelegate();
  const spec = crewmateSessionSpec(
    paths,
    {
      ...delegate,
      machineId: LOCAL_MACHINE_ID,
      taskId: "task-1",
      cwd,
      model: { provider: CLAUDE_MODEL_PROVIDER, id: MODEL },
    },
    { backend: "claude", accountId: "acct_claude" },
  );
  const calls = [
    {
      id: "toolu_progress",
      name: "mcp__infinitary__note_progress",
      args: { text: "Reading the failed run" },
    },
    { id: "toolu_read", name: "mcp__infinitary__github_read", args: { path: RUN } },
  ];
  api.answer((request, res) => {
    const call = calls[request.n - 1];
    if (!call) return answerText(request, res, "The lint step failed.");
    beginAnthropicStream(res, 42, request.n);
    writeAnthropicToolUse(res, 0, call);
    finishAnthropicStream(res, "tool_use", 7);
  });
  const session = await factory.open(spec);
  await session.prompt("Find why the site's check failed.");
  const sessionId = session.sessionId;
  session.dispose();
  await session.closed();
  await store.flushed();
  resetStoreLeasesForTest();
  const path = join(configDir, "projects", projectFolder(realpathSync(cwd)), `${sessionId}.jsonl`);
  const recorded = readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Entry);
  // The app's own copy of a session keeps each request's shape beside the client's rows: the
  // read's request is the one that carried the progress note's answer, as the client sent it.
  const read = api.requests.find((request) => request.n === 2);
  if (!read) throw new Error("The recorded crewmate never asked to read the run");
  const shape: NonNullable<Entry["shape"]> = {
    system: (read.body.system ?? []).map((block) => ({ type: "text", text: block.text ?? "" })),
    tools: read.body.tools ?? [],
  };
  const at = recorded.findIndex(
    (entry) =>
      entry.type === "assistant" &&
      JSON.stringify(entry.message?.content ?? "").includes("toolu_read"),
  );
  const entries: Entry[] = [
    ...recorded.slice(0, at),
    { type: "api-request", shapeHash: "read" },
    { type: "api-request-shape", shapeHash: "read", shape },
    ...recorded.slice(at),
  ];
  return { configDir, entries, cwd: realpathSync(cwd) };
}

type ServedBlock = {
  type: string;
  id?: string;
  tool_use_id?: string;
  input?: { command?: string };
  content?: unknown;
};

/** A served tool result's words, which a client sends as a string or as text blocks. */
const resultWords = (block: ServedBlock | undefined): string =>
  typeof block?.content === "string"
    ? block.content.trim()
    : Array.isArray(block?.content)
      ? (block.content as { text?: string }[])
          .map((part) => part.text ?? "")
          .join("\n")
          .trim()
      : "";

const served = (n: number) => {
  const body = api.requests[n]?.body ?? {};
  const system = (body.system ?? []).map((block) => block.text ?? "").join("\n");
  return {
    system,
    messages: (body.messages ?? []) as { role: string; content: unknown }[],
    tools: (body.tools ?? []).map((offered) => offered.name),
    // A client names its working copy in the system prompt (the SDK's 2.1.234) or in an
    // environment message (later ones), so what it told the model is read from both.
    told: `${system}\n${JSON.stringify(body.messages ?? [])}`,
  };
};

it("resumes each fork on its own arm's words", async () => {
  const home = scratchDir("next-call-resume-");
  const client = resolveClaudeExecutable() ?? sdkBundledClaudeClient();
  const executable = writeMockClaudeClient(home, {
    turns: { baseUrl: api.url, credential: "subscription", maxRetries: 0, client },
  });
  const { configDir, entries, cwd } = await recordedSession(home, executable);
  // Only a client that records a `prompt_snapshot` (the installed 2.1.283 and later; the SDK's
  // own 2.1.234, which the Linux checks run, records none) resumes on it; next-call-eval owns
  // the snapshot's rewrite, and this reads what the client served either way.
  const box = { executable, env: { PATH: process.env.PATH ?? "", HOME: home } };

  api.answer((request, res) => answerText(request, res, "I will read the run's log next."));
  const commandsAt = api.requests.length;
  const commandsFork = await withHelpReads(forkBefore(entries, "toolu_read", "commands"));
  const commands = await nextCallOnce(commandsFork, {
    configDir,
    model: MODEL,
    scratch: join(home, "fork-commands"),
    client: box,
  });
  expect(commands.ended).toBe("answered");
  const asCommands = served(commandsAt);
  // INF-10453: the client follows each row's link back from the last, so the help read written
  // before the progress note's message reaches the model ahead of it, with the bridge's answer.
  const help = await bridgeFor(commandsFork)("infinitary-task-axi --help");
  const blocks = asCommands.messages.flatMap((message) =>
    Array.isArray(message.content) ? (message.content as ServedBlock[]) : [],
  );
  const ran = (command: string) =>
    blocks.findIndex((block) => block.type === "tool_use" && block.input?.command === command);
  const helpAt = ran("infinitary-task-axi --help");
  expect(helpAt).toBeGreaterThanOrEqual(0);
  expect(helpAt).toBeLessThan(ran("infinitary-task-axi progress --text 'Reading the failed run'"));
  const answered = blocks.find(
    (block) => block.type === "tool_result" && block.tool_use_id === blocks[helpAt]!.id,
  );
  expect(resultWords(answered)).toBe(help.trim());
  expect(asCommands.system).not.toContain("mcp__infinitary__");
  expect(asCommands.system).toContain("infinitary-forge-axi");
  expect(asCommands.system).toContain(
    withAppToolWords("commands", () => crewmateBackendNote("claude")),
  );
  expect(asCommands.tools).not.toContain("mcp__infinitary__note_progress");
  expect(asCommands.tools).not.toContain("mcp__infinitary__github_read");
  expect(asCommands.tools).toContain("Bash");
  // INF-10405: the fork runs in a worktree of its own, which its history names where the recorded
  // one stood, so the client tells the model of no move (INF-9707's forks were told theirs moved).
  const forkCopy = join(realpathSync(join(home, "fork-commands")), "worktrees", "task-1");
  expect(asCommands.told).not.toContain("Environment update");
  expect(asCommands.told).not.toContain(cwd);
  expect(asCommands.told).toContain(`Primary working directory: ${forkCopy}`);

  const toolsAt = api.requests.length;
  const tools = await nextCallOnce(forkBefore(entries, "toolu_read", "tools"), {
    configDir,
    model: MODEL,
    scratch: join(home, "fork-tools"),
    client: box,
  });
  expect(tools.ended).toBe("answered");
  const asTools = served(toolsAt);
  expect(asTools.system).toContain("mcp__infinitary__");
  expect(asTools.tools).toContain("mcp__infinitary__github_read");
  expect(asTools.tools).toContain("mcp__infinitary__note_progress");
  expect(asTools.told).not.toContain("Environment update");
  expect(asTools.told).not.toContain(cwd);
});

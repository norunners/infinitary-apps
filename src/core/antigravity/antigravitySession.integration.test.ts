import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { GateAction, GateVerdict } from "@shared/actionGate";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { CrewApproval } from "@shared/approvalMode";
import type { CutOff } from "@shared/authFailure";
import { PolicyLocked } from "@shared/managedPolicy";
import { runAntigravityMultiAccount } from "@shared/providers";
import { Type } from "typebox";
import { afterEach, describe, expect, it } from "vitest";
import type { AgyScenario } from "../../../tests/helpers/agyStandIn";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { crewmateToolDelegate } from "../../../tests/helpers/crewmateToolDelegate";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CREWMATE_TOOLS } from "../pi/crewmateTaskTools";
import { actionKey } from "../policy/actionOrder";
import type { ActionGateAsk } from "../policy/gateCall";
import type { ModelSession, SessionEvent, SessionResume, SessionSpec } from "../session/session";
import { type BoundTool, bindTools, boundTool } from "../session/tools";
import { readSession, sessionAssistantLines, sessionToolCalls } from "../storage/sessionReader";
import { AntigravityOffers } from "./antigravityModels";
import { ANTIGRAVITY_WINDOWS_SHELL, ANTIGRAVITY_WORDS } from "./antigravitySession";
import { createAntigravitySessionFactory } from "./session";

/**
 * Intent: INF-3776's approved plan, its first pull request - "Crewmates:
 * find the installed program, talk to it, serve Infinitary's tools, keep
 * the transcript, and test against a scripted stand-in" - under the
 * captain's constraints: Infinitary names itself as itself, offers Gemini
 * models only, and never reads the program's sign-in. The stand-in
 * (`tests/helpers/agyStandIn.ts`) speaks the program's protocol over a
 * real child process; no Google sign-in or network service is used.
 */

const STAND_IN = join(import.meta.dirname, "../../../tests/helpers/agyStandIn.ts");
const GEMINI = { id: "gemini-3-pro", name: "Gemini 3 Pro" };
const OTHER = { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" };
const ACCOUNT = { accountId: "antigravity", providerId: ANTIGRAVITY_PROVIDER_ID };

const open: ModelSession[] = [];
afterEach(async () => {
  for (const session of open.splice(0)) {
    session.dispose();
    await session.closed();
  }
});

/** A crewmate's tool, as the app binds one: it answers with what it was given. */
const noteTool = boundTool({
  name: "note_progress",
  label: "Note progress",
  description: "Put one line on the task's timeline.",
  parameters: Type.Object({ text: Type.String() }),
  run: ({ text }) => ({ text: `Noted: ${text}` }),
});

function setUp(
  scenario: AgyScenario,
  options: {
    resume?: SessionResume;
    model?: string;
    personal?: boolean;
    offers?: AntigravityOffers;
    openWaitMs?: number;
    tools?: BoundTool[];
    platform?: NodeJS.Platform;
    approval?: CrewApproval;
    actionGate?: ActionGateAsk;
    hooks?: NonNullable<SessionSpec["hooks"]>;
  } = {},
) {
  const home = scratchDir("infinitary-antigravity-");
  // The person's own home, where their instructions and skills are read from.
  const personHome = join(home, "person");
  mkdirSync(personHome);
  const cwd = join(home, "project");
  mkdirSync(cwd);
  const recordDir = join(home, "record");
  const scenarioPath = join(home, "scenario.json");
  const logPath = join(home, "agy-log.jsonl");
  writeFileSync(scenarioPath, JSON.stringify(scenario));
  const launches: string[][] = [];
  const cutOffs: [string, CutOff][] = [];
  const turnMarks: boolean[] = [];
  const factory = createAntigravitySessionFactory({
    clientVersion: "9.9.9-test",
    cancelGraceMs: 2_000,
    home: personHome,
    onCutOff: (accountId, cutOff) => cutOffs.push([accountId, cutOff]),
    onTurn: (running) => turnMarks.push(running),
    ...(options.openWaitMs ? { openWaitMs: options.openWaitMs } : {}),
    ...(options.offers ? { onOffered: options.offers.note.bind(options.offers) } : {}),
    ...(options.platform ? { platform: options.platform } : {}),
    launch: () => {
      const args = [STAND_IN, scenarioPath, logPath];
      launches.push(args);
      return { command: process.execPath, args };
    },
  });
  const spec = codingSpec({
    binding: { backend: "antigravity", accountId: "antigravity" },
    cwd,
    instructions: "You are a crewmate on the print shop project.",
    tools: options.tools ?? [noteTool],
    recordDir,
    ...(options.resume ? { resume: options.resume } : {}),
    ...(options.model ? { model: { provider: "google-antigravity", id: options.model } } : {}),
  });
  if (options.personal !== undefined) spec.personalResources = options.personal;
  const approval = options.approval;
  if (approval) spec.approval = () => approval;
  if (options.actionGate) spec.actionGate = options.actionGate;
  if (options.hooks) spec.hooks = options.hooks;
  const events: SessionEvent[] = [];
  const start = async (resume?: SessionResume) => {
    const session = await factory.open(
      resume && spec.shape.turns === "rolling"
        ? { ...spec, shape: { ...spec.shape, record: { ...spec.shape.record, resume } } }
        : spec,
    );
    open.push(session);
    session.subscribe((event) => events.push(event));
    return session;
  };
  const log = () =>
    readFileSync(logPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  const prompts = () =>
    log()
      .filter((entry) => entry.method === "session/prompt")
      .map((entry) => {
        const params = entry.params as { prompt: { text: string }[] };
        return params.prompt.map((block) => block.text);
      });
  return {
    start,
    events,
    log,
    prompts,
    launches,
    cutOffs,
    turnMarks,
    factory,
    spec,
    cwd,
    personHome,
    recordDir,
  };
}

describe("an Antigravity crewmate under the action gate", () => {
  // INF-10838's brief: "Antigravity: session/request_permission (answerRequest),
  // with --gemini-dir settings that make the program ask before commands".
  it("asks before every call, and the gate answers each question but the app's own tools", async () => {
    const asked: GateAction[] = [];
    const ask = async (action: GateAction): Promise<GateVerdict> => {
      asked.push(action);
      return {
        run: false,
        step: "ask",
        key: actionKey(action),
        text: "Stopped by the action gate.",
      };
    };
    const run = setUp(
      {
        version: "1.5.4",
        models: [GEMINI],
        currentModel: GEMINI.id,
        turns: [
          [
            {
              permission: {
                name: "run_command",
                kind: "execute",
                rawInput: { CommandLine: "curl https://example.com" },
              },
            },
            { permission: { name: "view_file", kind: "read" } },
            { permission: { name: "infinitary/note_progress", kind: "other" } },
            { say: "Done." },
          ],
          [{ say: "Second turn." }],
        ],
      },
      { approval: { mode: "ask" }, actionGate: ask },
    );
    const session = await run.start();
    await session.prompt("Fetch the page.");

    const hooks = JSON.parse(
      readFileSync(join(run.recordDir, "antigravity", "config", "hooks.json"), "utf8"),
    );
    expect(hooks["infinitary-action-gate"].PreToolUse[0].matcher).toBe("*");
    expect(hooks["infinitary-action-gate"].PreToolUse[0].hooks[0].command).toContain("force_ask");

    const answers = run.log().flatMap((entry) => ("permission" in entry ? [entry.permission] : []));
    expect(answers).toEqual([
      { outcome: { outcome: "selected", optionId: "no" } },
      { outcome: { outcome: "selected", optionId: "once" } },
      { outcome: { outcome: "selected", optionId: "once" } },
    ]);
    expect(asked).toEqual([
      expect.objectContaining({
        runtime: "antigravity",
        tool: "run_command",
        input: '{"CommandLine":"curl https://example.com"}',
      }),
    ]);

    // The protocol's rejection carries no words: the reason heads the next
    // prompt, set apart from the person's words, which the program joins on.
    await session.prompt("Go on.");
    expect(run.prompts()[1]?.join("")).toContain("Stopped by the action gate.\n\nGo on.");
  });
});

describe("an Antigravity crewmate under the person's hooks", () => {
  // INF-11292's approved plan, part personal-hooks: on Antigravity, "if it
  // cannot return words within the turn, a failing hook cancels the turn
  // and the next turn opens with its words". The program's own after-call
  // hook fails open on an answer it cannot read and cannot reach the app
  // (docs/hooks.md, "Where it runs"), so the app runs it on the call's end.
  // The same plan: "exit 2 or deny stops with no yes", here under Full
  // access, where only the hook stands between the model and the command.
  it("rejects a command a hook denies before it runs, and the next prompt opens with the hook's words", async () => {
    const asked: GateAction[] = [];
    const ask = async (action: GateAction): Promise<GateVerdict> => {
      asked.push(action);
      return action.hook
        ? { run: false, step: "hook", key: actionKey(action), text: action.hook.words }
        : { run: true, step: "full", key: actionKey(action) };
    };
    const run = setUp(
      {
        version: "1.5.26",
        models: [GEMINI],
        currentModel: GEMINI.id,
        turns: [
          [
            {
              permission: {
                name: "run_command",
                kind: "execute",
                rawInput: { CommandLine: "touch notes.txt" },
              },
            },
            { say: "Done." },
          ],
          [{ say: "Understood." }],
        ],
      },
      {
        approval: { mode: "full" },
        actionGate: ask,
        hooks: {
          runs: () => [
            {
              id: "user-guard",
              name: "Claude Code user settings: guard",
              event: "PreToolUse",
              matcher: "Bash",
              timeout: 10,
              parts: [
                `input=$(cat); case "$input" in *touch*) echo "no new files from the shell" >&2; exit 2;; esac; exit 0`,
              ],
              files: [],
            },
          ],
          context: { copies: undefined, owner: "task-1" },
        },
      },
    );
    const session = await run.start();
    await session.prompt("Make a notes file.");
    const answers = run.log().flatMap((entry) => ("permission" in entry ? [entry.permission] : []));
    expect(answers).toEqual([{ outcome: { outcome: "selected", optionId: "no" } }]);
    expect(asked.map((action) => action.hook?.answer)).toEqual(["deny"]);
    await session.prompt("Go on.");
    expect(run.prompts()[1]?.join("")).toContain("no new files from the shell");
  });

  it("ends the turn when an after-call hook fails a finished command, and the next prompt opens with its words", async () => {
    const run = setUp(
      {
        version: "1.5.26",
        models: [GEMINI],
        currentModel: GEMINI.id,
        turns: [
          [
            { shell: { command: "npm test", output: "1 failing" } },
            { wait: "cancel" },
            { say: "Never reached." },
          ],
          [{ say: "Fixed." }],
        ],
      },
      {
        hooks: {
          runs: () => [
            {
              id: "user-check",
              name: "Claude Code user settings: check",
              event: "PostToolUse",
              matcher: "Bash",
              timeout: 10,
              parts: [`cat >/dev/null; echo "tests must pass before going on" >&2; exit 2`],
              files: [],
            },
          ],
          context: { copies: undefined, owner: "task-1" },
        },
      },
    );
    const session = await run.start();
    await session.prompt("Run the tests.");
    // The app cancelled the turn the stand-in held open after the command.
    expect(run.log().some((entry) => entry.method === "session/cancel")).toBe(true);
    await session.prompt("Go on.");
    const next = run.prompts()[1]?.join("") ?? "";
    expect(next).toMatch(/^A hook the captain turned on failed this call's result/);
    expect(next).toContain("tests must pass before going on");
    expect(next).toMatch(/Go on\.$/);
  });
});

describe("an Antigravity crewmate", () => {
  it("runs a turn through the program, serves the app's tools and keeps a record the app reads", async () => {
    const run = setUp({
      version: "1.5.4",
      models: [OTHER, GEMINI],
      currentModel: OTHER.id,
      turns: [
        [
          { think: "Check the tests first." },
          { shell: { command: "pnpm test", output: "12 passed" } },
          { permission: true },
          { tool: { name: "note_progress", args: { text: "Tests pass" } } },
          { say: "Done: the tests pass." },
          { usage: { inputTokens: 1200, outputTokens: 80, thoughtTokens: 40 } },
        ],
        [{ say: "Second turn." }],
      ],
    });
    const session = await run.start();

    // It named itself as itself, and moved off the program's non-Gemini default.
    const init = run.log().find((entry) => entry.method === "initialize");
    expect((init?.params as { clientInfo: unknown } | undefined)?.clientInfo).toEqual({
      name: "infinitary",
      title: "Infinitary",
      version: "9.9.9-test",
    });
    expect(run.log()).toContainEqual({
      method: "session/set_config_option",
      params: expect.objectContaining({ configId: "model", value: GEMINI.id }),
    });
    expect(session.modelRef()).toEqual({ provider: "google-antigravity", id: GEMINI.id });

    // The tool server's key rides the session request only, never the command line.
    expect(run.launches[0]?.join(" ")).not.toMatch(/Bearer/);
    const created = run.log().find((entry) => entry.method === "session/new");
    expect((created?.params as { mcpServers: unknown[] } | undefined)?.mcpServers).toEqual([
      {
        type: "http",
        name: "infinitary",
        url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/),
        headers: [{ name: "Authorization", value: "(present)" }],
      },
    ]);
    // Intent: the approved plan lets the app name its server eager only when the
    // program hides its tools behind call_mcp_tool, which the 1.5.27 program did.
    expect((created?.params as { _meta?: unknown } | undefined)?._meta).toEqual({
      antigravity: { eagerMcpServers: ["infinitary"] },
    });

    await session.prompt("Run the tests and note the result.");
    expect(session.isStreaming()).toBe(false);
    expect(run.events).toContainEqual({
      type: "model_served",
      model: { provider: "google-antigravity", id: GEMINI.id },
    });

    // The program reached the app's own tool, which ran and answered.
    expect(run.log()).toContainEqual({ listedTools: ["note_progress"] });
    expect(run.log()).toContainEqual({
      toolResult: { content: [{ type: "text", text: "Noted: Tests pass" }] },
    });
    expect(run.log()).toContainEqual({
      // Once, never always: a remembered grant could leave rules in the
      // person's Antigravity settings or the working copy (INF-3805's review).
      permission: { outcome: { outcome: "selected", optionId: "once" } },
    });

    const types = run.events.map((event) => event.type);
    expect(types.slice(types.indexOf("request_started"))).toEqual([
      "request_started",
      "model_served",
      "input_read",
      "thinking_delta",
      "tool_start",
      "tool_end",
      "request_started",
      "tool_start",
      "tool_end",
      "request_started",
      "assistant_delta",
      "turn_end",
      "turn_closed",
    ]);
    expect(run.events).toContainEqual(
      expect.objectContaining({ type: "tool_start", toolName: "bash" }),
    );
    expect(run.events).toContainEqual(
      expect.objectContaining({ type: "tool_start", toolName: "note_progress" }),
    );
    expect(run.events).toContainEqual({
      type: "turn_end",
      taskId: "task-1",
      usage: { input: 1200, output: 80, reasoning: 40 },
    });
    expect(run.events.at(-1)).toEqual({ type: "turn_closed", text: "Done: the tests pass." });
    // Each turn's start and end pace the allowance's working reads (docs/quota.md).
    expect(run.turnMarks).toEqual([true, false]);

    // The instructions arrive at the head of the first prompt only.
    await session.prompt("Carry on.");
    const [first, second] = run.prompts();
    expect(first?.[0]).toContain("You are a crewmate on the print shop project.");
    // The block reads as the task's instructions, naming no identity of the app's own.
    expect(first?.[0]).toMatch(/^The task's instructions follow\. /);
    expect(first?.[1]).toBe("Run the tests and note the result.");
    expect(second).toEqual(["Carry on."]);

    // The app's record reads through the one reader as a Pi session does.
    const path = session.recordPath();
    if (!path) throw new Error("no record");
    const read = readSession(path);
    expect(read.dialect).toBe("pi");
    expect(read.sessionId).toBe(session.sessionId);
    expect(sessionToolCalls(read.text, "pi").map((call) => [call.name, call.arguments])).toEqual([
      [
        "bash",
        { CommandLine: "pnpm test", WaitMsBeforeAsync: 5000, toolSummary: "Run a shell command" },
      ],
      ["note_progress", { text: "Tests pass" }],
    ]);
    expect(sessionAssistantLines(read.text, "pi").flatMap((line) => line.texts)).toEqual([
      "Done: the tests pass.",
      "Second turn.",
    ]);
    // Each read names the record entry that holds its turn's words, as the Crewmate transcript
    // finds it.
    const lines = readFileSync(path, "utf8")
      .trim()
      .split("\n")
      .map(
        (line) => JSON.parse(line) as { type?: string; id?: string; message?: { role?: string } },
      );
    const sessionId = lines.find((entry) => entry.type === "session")?.id;
    const saved = lines.filter((entry) => entry.message?.role === "user");
    expect(saved).toHaveLength(2);
    expect(
      run.events.flatMap((event) => (event.type === "input_read" ? [event.entry] : [])),
    ).toEqual(saved.map((entry) => `id:${sessionId}/${entry.id}`));
  });

  it("gives the account the Gemini models the program offered when a conversation opened", async () => {
    // Intent: INF-3776's approved plan - Gemini models only, listed from the
    // program's own answer on that sign-in, with nothing started just to ask.
    const offers = new AntigravityOffers();
    const read = offers.reader();
    expect(await read(ACCOUNT)).toEqual({
      status: "skipped",
    });
    const run = setUp(
      { models: [OTHER, GEMINI], currentModel: GEMINI.id, turns: [[{ say: "Ready." }]] },
      { offers },
    );
    const session = await run.start();
    await session.prompt("Look at the footer.");

    expect(await read(ACCOUNT)).toEqual({
      status: "ok",
      models: [GEMINI],
    });
  });

  it("refuses a model that is not Gemini, and a program that offers none", async () => {
    await expect(
      setUp({ models: [OTHER, GEMINI], turns: [] }, { model: OTHER.id }).start(),
    ).rejects.toThrow("Infinitary runs Antigravity on Gemini models only");
    await expect(setUp({ models: [OTHER], turns: [] }).start()).rejects.toThrow(
      "Antigravity offers no Gemini model on this sign-in.",
    );
  });

  // Intent: INF-9508 - Orchestrator models work only inside Antigravity.
  it("refuses a wanted Orchestrator model and stops a turn moved to one", async () => {
    const ORCH = { id: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" };
    await expect(
      setUp({ models: [ORCH, GEMINI], turns: [] }, { model: ORCH.id }).start(),
    ).rejects.toThrow(
      "Orchestrator (Neon) works only inside Antigravity, so Infinitary cannot run it.",
    );
    const run = setUp({
      models: [GEMINI, ORCH],
      resume: true,
      turns: [[{ moveModel: ORCH.id }, { wait: "cancel" }], [{ say: "Back on Gemini." }]],
    });
    const session = await run.start();
    await session.prompt("Go.");
    expect(run.events).toContainEqual({
      type: "turn_failed",
      taskId: "task-1",
      error: "Orchestrator (Neon) works only inside Antigravity, so Infinitary cannot run it.",
    });
    expect(run.events).not.toContainEqual({
      type: "model_served",
      model: { provider: "google-antigravity", id: ORCH.id },
    });
  });

  it("ends a turn at once when the program moves it off Gemini, and the next prompt chooses Gemini", async () => {
    // INF-7957's approved plan keeps Gemini-only work: no step of a turn runs
    // on another model while a move back is pending.
    const run = setUp({
      models: [GEMINI, OTHER],
      resume: true,
      turns: [[{ moveModel: OTHER.id }, { wait: "cancel" }], [{ say: "Back on Gemini." }]],
    });
    const session = await run.start();
    await session.prompt("Go.");
    expect(run.events).toContainEqual({
      type: "turn_failed",
      taskId: "task-1",
      error: `Infinitary runs Antigravity on Gemini models only, and ${OTHER.name} is not one.`,
    });
    expect(run.events).not.toContainEqual({
      type: "model_served",
      model: { provider: "google-antigravity", id: OTHER.id },
    });

    // The next prompt starts the program again and chooses Gemini.
    await session.prompt("Again.");
    expect(run.launches).toHaveLength(2);
    expect(session.modelRef()).toEqual({ provider: "google-antigravity", id: GEMINI.id });
    expect(run.events.at(-1)).toEqual({ type: "turn_closed", text: "Back on Gemini." });
  });

  it("sends no prompt when the program answers a Gemini choice but keeps another model", async () => {
    const run = setUp({
      models: [OTHER, GEMINI],
      currentModel: OTHER.id,
      ignoreModelSets: 1,
      turns: [[{ say: "Never." }]],
    });
    await expect(run.start()).rejects.toThrow(
      `Infinitary runs Antigravity on Gemini models only, and ${OTHER.name} is not one.`,
    );
    expect(run.log()).toContainEqual({ ignoredModelSet: GEMINI.id });
    expect(run.prompts()).toEqual([]);
  });

  it("serves the person's own instructions and skills only under the personal opt-in", async () => {
    const shared = setUp({ turns: [[{ say: "One." }]] }, { personal: true });
    writeFileSync(join(shared.personHome, "AGENTS.md"), "Write commit subjects in lowercase.");
    const skill = join(shared.personHome, ".agents", "skills", "tidy-imports");
    mkdirSync(skill, { recursive: true });
    writeFileSync(join(skill, "SKILL.md"), "---\ndescription: Sort imports.\n---\n");
    await (await shared.start()).prompt("Begin.");
    const on = shared.prompts()[0]?.[0] ?? "";
    expect(on).toContain("Write commit subjects in lowercase.");
    expect(on).toContain(`- tidy-imports (${join(skill, "SKILL.md")}): Sort imports.`);

    const kept = setUp({ turns: [[{ say: "One." }]] }, { personal: false });
    writeFileSync(join(kept.personHome, "AGENTS.md"), "Write commit subjects in lowercase.");
    await (await kept.start()).prompt("Begin.");
    const off = kept.prompts()[0]?.[0] ?? "";
    expect(off).not.toContain("Write commit subjects in lowercase.");
  });

  it("runs a crewmate's program in a folder of its own beside its record, never the person's own", async () => {
    // Intent: the captain's choice on INF-9194, "Run each crewmate in an
    // Antigravity folder of Infinitary's own, as your first mate already
    // does": the program loads the skills and servers of the folder it runs
    // in, and they share its tool budget with the app's own tools.
    const run = setUp({ turns: [[{ say: "One." }], [{ say: "Two." }]] });
    const session = await run.start();
    await session.prompt("Begin.");
    const own = join(run.recordDir, "antigravity");
    const started = run.log().filter((entry) => entry.started !== undefined);
    expect(started.map((entry) => entry.started)).toEqual([{ geminiDir: own }]);
    expect(own.startsWith(run.personHome)).toBe(false);
    expect(statSync(own).mode & 0o777).toBe(0o700);
  });

  it("on agy's own sign-in, links the crewmate's folder to agy's token file only while its program runs", async () => {
    // Intent: the captain's words "our antigravity integration should just
    // use whatever sign-in that lives with their agy cli. we should not
    // separately manage sign-ins": once the program ends, the task's folder
    // keeps no name for agy's token, which on Windows is a hard link that
    // would keep the token's bytes after agy signs out or replaces its file.
    const home = scratchDir("infinitary-agy-own-home-");
    const ownToken = join(home, ".gemini", "antigravity-cli", "antigravity-oauth-token");
    mkdirSync(join(ownToken, ".."), { recursive: true });
    writeFileSync(ownToken, "agy's own");
    const homeWas = process.env.HOME;
    process.env.HOME = home;
    runAntigravityMultiAccount(false);
    try {
      const run = setUp({ turns: [[{ say: "One." }]] });
      const session = await run.start();
      await session.prompt("Begin.");
      const linked = join(
        run.recordDir,
        "antigravity",
        "antigravity-cli",
        "antigravity-oauth-token",
      );
      expect(realpathSync(linked)).toBe(realpathSync(ownToken));
      open.splice(open.indexOf(session), 1);
      session.dispose();
      await session.closed();
      await expect.poll(() => existsSync(linked)).toBe(false);
      expect(readFileSync(ownToken, "utf8")).toBe("agy's own");
    } finally {
      runAntigravityMultiAccount(true);
      process.env.HOME = homeWas;
    }
  });

  it("keeps the shared folder's link to agy's token while another session of the task still runs", async () => {
    // Intent: as above. Every session of a task runs in one folder, and a
    // renewal starts the next session's program before the last has exited:
    // the earlier program's exit must not take the link from the later one.
    const home = scratchDir("infinitary-agy-own-home-");
    const ownToken = join(home, ".gemini", "antigravity-cli", "antigravity-oauth-token");
    mkdirSync(join(ownToken, ".."), { recursive: true });
    writeFileSync(ownToken, "agy's own");
    const homeWas = process.env.HOME;
    process.env.HOME = home;
    runAntigravityMultiAccount(false);
    try {
      const run = setUp({ turns: [[{ say: "One." }]] });
      const first = await run.start();
      await first.prompt("Begin.");
      const second = await run.start();
      await second.prompt("Begin.");
      const linked = join(
        run.recordDir,
        "antigravity",
        "antigravity-cli",
        "antigravity-oauth-token",
      );
      open.splice(open.indexOf(first), 1);
      first.dispose();
      await first.closed();
      expect(realpathSync(linked)).toBe(realpathSync(ownToken));
      open.splice(open.indexOf(second), 1);
      second.dispose();
      await second.closed();
      await expect.poll(() => existsSync(linked)).toBe(false);
      expect(readFileSync(ownToken, "utf8")).toBe("agy's own");
    } finally {
      runAntigravityMultiAccount(true);
      process.env.HOME = homeWas;
    }
  });

  it("tells a Windows crewmate that its commands run in PowerShell and task commands run by name", async () => {
    // Intent: INF-9314 part 2 item 5.
    const win = setUp({ turns: [[{ say: "Ready." }]] }, { platform: "win32" });
    await (await win.start()).prompt("Begin.");
    const winLead = win.prompts()[0]?.[0] ?? "";
    expect(winLead).toContain(ANTIGRAVITY_WINDOWS_SHELL);

    for (const platform of ["darwin", "linux"] as const) {
      const other = setUp({ turns: [[{ say: "Ready." }]] }, { platform });
      await (await other.start()).prompt("Begin.");
      const otherLead = other.prompts()[0]?.[0] ?? "";
      expect(otherLead, platform).not.toContain(ANTIGRAVITY_WINDOWS_SHELL);
    }
  });

  it("serves its tools to a program that names no MCP capability but lists them, as the installed 1.5.6 does", async () => {
    // Intent: the real-program check on Antigravity 1.5.6 (INF-3791), whose
    // initialize answer carries no mcpCapabilities while it still lists the
    // HTTP tool server's tools before answering session/new.
    const run = setUp({
      mcpHttp: "unadvertised",
      models: [GEMINI],
      currentModel: GEMINI.id,
      turns: [[{ tool: { name: "note_progress", args: { text: "Reached" } } }, { say: "Noted." }]],
    });
    const session = await run.start();
    expect(run.log()).toContainEqual({ listedWhenOpened: ["note_progress"] });
    await session.prompt("Note it.");
    expect(run.log()).toContainEqual({
      toolResult: { content: [{ type: "text", text: "Noted: Reached" }] },
    });
    expect(run.events.at(-1)).toEqual({ type: "turn_closed", text: "Noted." });
  });

  it("sends no prompt when the program confirms no model, or says during startup it moved off Gemini", async () => {
    // Gemini only, confirmed at the end of startup: a setting change that
    // names no model confirms nothing.
    const bare = setUp({
      models: [OTHER, GEMINI],
      currentModel: OTHER.id,
      bareConfigReplies: true,
      turns: [[{ say: "Never." }]],
    });
    await expect(bare.start()).rejects.toThrow(
      "Antigravity did not confirm the Gemini model, so Infinitary sent it no work.",
    );
    expect(bare.prompts()).toEqual([]);

    const moved = setUp({
      models: [OTHER, GEMINI],
      currentModel: OTHER.id,
      bareConfigReplies: true,
      modelUpdateOnSet: OTHER.id,
      turns: [[{ say: "Never." }]],
    });
    await expect(moved.start()).rejects.toThrow(
      `Infinitary runs Antigravity on Gemini models only, and ${OTHER.name} is not one.`,
    );
    expect(moved.prompts()).toEqual([]);
  });

  it("sends no prompt when the program confirms Gemini and says it moved off in the same read", async () => {
    // Replies and updates count in the order their lines arrive, even when
    // one read carries both.
    const run = setUp({
      models: [OTHER, GEMINI],
      currentModel: OTHER.id,
      moveAfterConfirm: OTHER.id,
      turns: [[{ say: "Never." }]],
    });
    await expect(run.start()).rejects.toThrow(
      `Infinitary runs Antigravity on Gemini models only, and ${OTHER.name} is not one.`,
    );
    expect(run.prompts()).toEqual([]);
  });

  it("sends no prompt when only a conversation it failed to reopen, or another one, said Gemini", async () => {
    // Gemini only: the conversation opened confirms its own model; a Gemini
    // model said for any other conversation confirms nothing.
    const failedReopen = setUp(
      {
        resume: true,
        resumeRefusalSays: GEMINI.id,
        models: [OTHER, GEMINI],
        newNamesNoModel: true,
        bareConfigReplies: true,
        turns: [[{ say: "Never." }]],
      },
      { resume: { backend: "antigravity", sessionId: "standin-forgotten" } },
    );
    await expect(failedReopen.start()).rejects.toThrow(
      "Antigravity did not confirm the Gemini model, so Infinitary sent it no work.",
    );
    expect(failedReopen.log()).toContainEqual(
      expect.objectContaining({ method: "session/resume" }),
    );
    expect(failedReopen.prompts()).toEqual([]);

    const another = setUp({
      models: [OTHER, GEMINI],
      otherConversationSays: GEMINI.id,
      newNamesNoModel: true,
      bareConfigReplies: true,
      turns: [[{ say: "Never." }]],
    });
    await expect(another.start()).rejects.toThrow(
      "Antigravity did not confirm the Gemini model, so Infinitary sent it no work.",
    );
    expect(another.prompts()).toEqual([]);
  });

  it("reads a sign-in refused at any startup step as signed out", async () => {
    for (const authAt of ["initialize", "session/set_config_option"] as const) {
      const run = setUp({ models: [OTHER, GEMINI], currentModel: OTHER.id, authAt, turns: [] });
      await expect(run.start()).rejects.toThrow(ANTIGRAVITY_WORDS.signedOut);
      expect(run.cutOffs).toEqual([["antigravity", { class: "signed_out" }]]);
    }
  });

  it("says plainly when the program is signed out, too old or cannot reach the app's tools", async () => {
    const signedOut = setUp({ auth: "required", turns: [] });
    await expect(signedOut.start()).rejects.toThrow(ANTIGRAVITY_WORDS.signedOut);
    // No turn exists yet to carry it, so the opening records the typed
    // cut-off that withholds the account (docs/quota.md, "Typed cut-offs").
    expect(signedOut.cutOffs).toEqual([["antigravity", { class: "signed_out" }]]);
    await expect(setUp({ version: "1.5.0", turns: [] }).start()).rejects.toThrow(
      ANTIGRAVITY_WORDS.old,
    );
    await expect(setUp({ mcpHttp: false, turns: [] }).start()).rejects.toThrow(
      ANTIGRAVITY_WORDS.noTools,
    );
  });

  it("stops a program that never answers while the conversation opens", async () => {
    const run = setUp({ silent: true, turns: [] }, { openWaitMs: 500 });
    await expect(run.start()).rejects.toThrow(ANTIGRAVITY_WORDS.stopped);
    expect(run.cutOffs).toEqual([]);
  });

  it("refuses an unsafe data reader's fenced session before the program starts", async () => {
    // docs/agents-reach.md: a reader's session has no shell and no file
    // change, which the program's own tools cannot be held to.
    const run = setUp({ turns: [[{ say: "Never." }]] });
    await expect(run.factory.open({ ...run.spec, fenced: true })).rejects.toThrow(
      ANTIGRAVITY_WORDS.noReader,
    );
    expect(run.launches).toEqual([]);
  });

  it("refuses a crewmate under disableRepositorySkills before the program starts, naming the models that still run", async () => {
    // The approved plan for organizations adopting the app, measured against
    // agy 1.5.26: a custom agent with inheritCustomizations false still hands
    // its model a working copy's own Antigravity skills, so under the key no
    // Antigravity crewmate starts (docs/antigravity-client.md, "Instructions").
    const run = setUp({ turns: [[{ say: "Never." }]] });
    const refused = run.factory.open({ ...run.spec, noRepositorySkills: true });
    await expect(refused).rejects.toBeInstanceOf(PolicyLocked);
    await expect(refused).rejects.toThrow(
      "Your organization turned off project skills, and Antigravity loads a project's own skills itself, so it starts no crewmate on this computer. Claude models and the other providers' models still run.",
    );
    expect(run.launches).toEqual([]);
  });

  it("reports a spent plan as typed headroom, the one failure the program types", async () => {
    const run = setUp({ turns: [[{ say: "Starting." }, { stop: "refusal" }]] });
    const session = await run.start();
    await session.prompt("Go.");
    expect(run.events).toContainEqual({
      type: "turn_failed",
      taskId: "task-1",
      error: ANTIGRAVITY_WORDS.spent,
      cutOff: { class: "no_headroom" },
    });
    expect(run.events.at(-1)).toEqual({ type: "turn_closed" });
  });

  // A prompt the program refused never reached the model: no update but its answer says it read
  // it, and the record keeps only the prompt the model answered, so the Crewmate transcript's
  // first prompt is the retry with its new context.
  it("reads and records only a prompt the model answered, never one refused after an update", async () => {
    const run = setUp({
      turns: [[{ plan: "Look around." }, { stop: "refusal" }], [{ say: "Done." }]],
    });
    const session = await run.start();
    await session.prompt("Go, with the old context.", undefined, "order-refused");
    expect(run.events.filter((event) => event.type === "input_read")).toEqual([]);
    await session.prompt("Go, with the new context.", undefined, "order-retry");
    const lines = readFileSync(session.recordPath() as string, "utf8")
      .trim()
      .split("\n")
      .map(
        (line) =>
          JSON.parse(line) as {
            type?: string;
            id?: string;
            message?: { role?: string; content?: { text?: string }[] };
          },
      );
    const sessionId = lines.find((entry) => entry.type === "session")?.id;
    const saved = lines.filter((entry) => entry.message?.role === "user");
    expect(saved.map((entry) => entry.message?.content?.[0]?.text)).toEqual([
      "Go, with the new context.",
    ]);
    expect(run.events.filter((event) => event.type === "input_read")).toEqual([
      {
        type: "input_read",
        textSha256: createHash("sha256").update("Go, with the new context.").digest("hex"),
        entry: `id:${sessionId}/${saved[0]?.id}`,
        order: "order-retry",
      },
    ]);
  });

  it("reads a prompt answered at a limit, never one a stray call update or a bare answer met", async () => {
    const run = setUp({
      turns: [
        [{ strayUpdate: "call-elsewhere" }, { stop: "refusal" }],
        [{ noStopReason: true }],
        [{ stop: "max_tokens" }],
      ],
    });
    const session = await run.start();
    await session.prompt("First, refused.", undefined, "order-stray");
    await session.prompt("Second, unanswered.", undefined, "order-bare");
    await session.prompt("Third, cut at its limit.", undefined, "order-limit");
    const saved = readFileSync(session.recordPath() as string, "utf8")
      .trim()
      .split("\n")
      .map(
        (line) =>
          JSON.parse(line) as { message?: { role?: string; content?: { text?: string }[] } },
      )
      .filter((entry) => entry.message?.role === "user")
      .map((entry) => entry.message?.content?.[0]?.text);
    expect(saved).toEqual(["Third, cut at its limit."]);
    expect(
      run.events
        .filter((event) => event.type === "input_read")
        .map((event) => (event.type === "input_read" ? event.order : undefined)),
    ).toEqual(["order-limit"]);
  });

  it("stops a turn on request, and reports a stop's words as its failure", async () => {
    const run = setUp({
      turns: [
        [{ say: "Working." }, { wait: "cancel" }],
        [{ say: "Again." }, { wait: "cancel" }],
      ],
    });
    const session = await run.start();
    const first = session.prompt("Work for a long time.");
    await until(() => run.events.some((event) => event.type === "assistant_delta"));
    await session.abort();
    await first;
    expect(run.log().some((entry) => entry.method === "session/cancel")).toBe(true);
    expect(run.events.filter((event) => event.type === "turn_failed")).toEqual([]);

    const second = session.prompt("Work again.");
    await until(() => run.events.filter((event) => event.type === "assistant_delta").length === 2);
    await session.abort("Stopped: the task was cancelled.");
    await second;
    expect(run.events).toContainEqual({
      type: "turn_failed",
      taskId: "task-1",
      error: "Stopped: the task was cancelled.",
    });
  });

  it("ends a turn whose program exits, then reopens the same conversation on the next prompt", async () => {
    const run = setUp({
      resume: true,
      turns: [[{ say: "Read." }], [{ say: "Half." }, { exit: 1 }], [{ say: "Back again." }]],
    });
    const session = await run.start();
    const id = session.sessionId;
    await session.prompt("Read the brief.");
    await session.prompt("Begin.");
    expect(run.events).toContainEqual({
      type: "turn_failed",
      taskId: "task-1",
      error: "Antigravity stopped: stand-in stopped on purpose",
    });
    expect(session.isStreaming()).toBe(false);

    await session.prompt("Continue.");
    expect(run.launches).toHaveLength(2);
    expect(run.log()).toContainEqual({
      method: "session/resume",
      params: expect.objectContaining({ sessionId: id }),
    });
    expect(session.sessionId).toBe(id);
    expect(session.resume()).toEqual({ backend: "antigravity", sessionId: id });
    // The same session's conversation holds the instructions its finished first turn carried.
    expect(run.prompts()[2]).toEqual(["Continue."]);
    expect(run.events.at(-1)).toEqual({ type: "turn_closed", text: "Back again." });
  });

  it("serves the working copy's instructions and skills, and serves them again when a later session reopens the conversation", async () => {
    const run = setUp({ resume: true, turns: [[{ say: "One." }], [{ say: "Two." }]] });
    writeFileSync(join(run.cwd, "AGENTS.md"), "Run pnpm check before every push.");
    const skill = join(run.cwd, ".claude", "skills", "print-layout");
    mkdirSync(skill, { recursive: true });
    writeFileSync(
      join(skill, "SKILL.md"),
      "---\nname: print-layout\ndescription: Lay out a print sheet.\n---\n",
    );
    const first = await run.start();
    await first.prompt("Begin.");
    const resume = first.resume();
    if (resume?.backend !== "antigravity") throw new Error("no conversation to reopen");
    first.dispose();
    await first.closed();

    // A new session, as after an app restart, reopens the recorded conversation.
    const second = await run.start(resume);
    await second.prompt("Continue.");
    expect(run.log()).toContainEqual({
      method: "session/resume",
      params: expect.objectContaining({ sessionId: resume.sessionId }),
    });
    const [opening, reopened] = run.prompts();
    for (const head of [opening?.[0], reopened?.[0]]) {
      expect(head).toContain("You are a crewmate on the print shop project.");
      expect(head).toContain("Run pnpm check before every push.");
      expect(head).toContain(`- print-layout (${join(skill, "SKILL.md")}): Lay out a print sheet.`);
    }
    expect(reopened?.[1]).toBe("Continue.");
  });

  it("keeps a steer for the next turn, never sending it into the running one", async () => {
    // The program was never shown to take a steer into a running turn.
    const run = setUp({
      turns: [[{ say: "Working, " }, { wait: "cancel" }]],
    });
    const session = await run.start();
    expect(session.controlProfile.steer).toBe("followup-queue");
    const turn = session.prompt("Work.");
    await until(() => run.events.some((event) => event.type === "assistant_delta"));
    await session.steer("Also check the docs.");
    expect(session.takeUndeliveredSteers()).toEqual(["Also check the docs."]);
    await session.abort();
    await turn;
    expect(run.prompts()).toHaveLength(1);
  });

  // Intent: the captain's words on INF-9197, "we should make it so that we
  // can NEVER silently drop a tool when we're exceeding budget... this needs
  // to fail loud", for issue #324's cut emit_card.
  it("stops the turn naming a tool the program cut for its budget, never going on without it", async () => {
    const delegate = crewmateToolDelegate();
    // The person's own skills fill most of the budget, as issue #324's second case.
    const skills = Array.from({ length: 50 }, (_, at) => ({ name: `skill-${at}`, tokens: 300 }));
    const run = setUp(
      {
        skills,
        turns: [
          [
            { tool: { name: "emit_card", args: { title: "Which plan?" } } },
            { say: "I will go on without a card." },
            { usage: {} },
          ],
        ],
      },
      { tools: bindTools(CREWMATE_TOOLS, delegate) },
    );
    const session = await run.start();
    await session.prompt("Ask the captain which plan to build.");
    // The stopped turn's cancel still reaches the program, which logs it;
    // its log is read whole only once it has exited.
    session.dispose();
    await session.closed();
    expect(
      run.log().some((entry) => (entry.cutTools as string[] | undefined)?.includes("emit_card")),
    ).toBe(true);
    expect(run.events.filter((event) => event.type === "turn_failed")).toEqual([
      {
        type: "turn_failed",
        taskId: run.spec.owner,
        error: ANTIGRAVITY_WORDS.toolCut("emit_card"),
      },
    ]);
    expect(delegate.calls.filter((call) => call.callback === "onCard")).toEqual([]);
  });

  it("serves each field's description in the instructions, where the program's budget does not count it", async () => {
    const tools = bindTools(CREWMATE_TOOLS, crewmateToolDelegate());
    const run = setUp({ turns: [[{ say: "Read." }, { usage: {} }]] }, { tools });
    const session = await run.start();
    await session.prompt("Begin.");
    const emitCard = CREWMATE_TOOLS.find((tool) => tool.name === "emit_card");
    const fields = emitCard?.parameters.properties as
      | Record<string, { description?: string }>
      | undefined;
    const body = fields?.body;
    expect(body?.description).toBeTruthy();
    expect(run.prompts()[0]?.[0]).toContain(`- body: ${body?.description}`);
  });

  it("never starts the program with a tool list past its budget, and names the tools it would cut", async () => {
    // The field notes put back into each tool's own description, as before issue #324's fix.
    const tools = bindTools(CREWMATE_TOOLS, crewmateToolDelegate()).map((tool) => ({
      ...tool,
      description: `${tool.description}\n${JSON.stringify(tool.parameters)}`,
    }));
    const run = setUp({ turns: [] }, { tools });
    await expect(run.start()).rejects.toThrow(/emit_card/);
    expect(run.launches).toEqual([]);
  });

  it("refuses the one-shot roles, the first mate's seat, and a session of another backend", async () => {
    const run = setUp({ turns: [] });
    await expect(run.factory.open({ ...run.spec, shape: { turns: "one" } })).rejects.toThrow(
      ANTIGRAVITY_WORDS.noOneShot,
    );
    // The ask: Antigravity runs crewmates only; a spec with only the app's
    // tools is the first mate's, refused before the program starts.
    await expect(run.factory.open({ ...run.spec, builtins: "none" })).rejects.toThrow(
      ANTIGRAVITY_WORDS.noOneShot,
    );
    expect(run.launches).toEqual([]);
    await expect(
      run.factory.open({ ...run.spec, binding: { backend: "claude", accountId: "a" } }),
    ).rejects.toThrow("cannot open a claude session");
  });
});

/** Waits for a condition the stand-in's stream makes true; the test's own time limit bounds it. */
async function until(condition: () => boolean): Promise<void> {
  while (!condition()) await new Promise((resolve) => setImmediate(resolve));
}

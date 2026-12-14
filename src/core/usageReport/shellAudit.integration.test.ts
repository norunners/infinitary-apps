import { mkdirSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import { PROTOCOL_VERSION } from "@shared/ipc";
import type { TaskBrowserFact } from "@shared/taskBrowser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeMockClaudeClient } from "../../../tests/e2e/mockClaudeClient";
import type { AgyScenario } from "../../../tests/helpers/agyStandIn";
import {
  beginAnthropicStream,
  finishAnthropicStream,
  type StubApi,
  type StubRequest,
  startStubApi,
  writeAnthropicText,
  writeAnthropicToolUse,
} from "../../../tests/helpers/anthropicDialect";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { crewmateToolDelegate } from "../../../tests/helpers/crewmateToolDelegate";
import {
  type Arrived,
  closeCollectors,
  collector,
  managedSettings,
  records,
  until,
} from "../../../tests/helpers/otlpCollector";
import { piStubRuntime } from "../../../tests/helpers/piStubRuntime";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { FakePage } from "../../../tests/helpers/taskBrowserStandIn";
import { createAntigravitySessionFactory } from "../antigravity/session";
import { resolveClaudeExecutable } from "../claude/claudeCli";
import { CLAUDE_MODEL_PROVIDER } from "../claude/claudeQueryCore";
import { readClaudeCompanyReporting } from "../claude/claudeReporting";
import { resetStoreLeasesForTest } from "../claude/claudeStoreLease";
import { createClaudeSessionFactory } from "../claude/session";
import { ComputerBrowsers } from "../helper/browsers";
import { JobManager } from "../jobs/jobManager";
import { crewmateSessionSpec } from "../orchestrator/crewSession";
import { appPathsFor } from "../paths";
import { catalogRefreshesSettled } from "../pi/modelRuntime";
import { createPiSessionFactory } from "../pi/sessionFactory";
import { PlacedBrowsers } from "../placed/placedBrowsers";
import { LOCAL_MACHINE_ID, type ModelSession, type SessionEvent } from "../session/session";
import { SessionRecordStore } from "../storage/sessionRecordStore";
import { createOrgTelemetry } from "./createOrgTelemetry";
import type { OrgTelemetry } from "./orgTelemetry";

/**
 * Each shell command a crewmate's session asks for reaches the
 * organization's managed collector once, as Claude's client sends its own
 * (`claude_code.tool_result`), with keys hidden, the whole command only
 * where the managed setup turns on a tool's details, and never in an event
 * the session broadcasts to windows and phones (docs/audit-stream.md,
 * "Shell commands"; the captain's approved plan, part "Audit log: every
 * crew shell command", and its answer "follow" on what the stream carries).
 *
 * A Claude session's commands are its own client's to send: the app adds
 * none, so each reaches the collector once.
 *
 * The Pi sessions are real, on a real Pi runtime whose model is a local
 * stand-in of the Anthropic API, with the app's own bash runner
 * (`JobManager`); the Antigravity session talks to the program's scripted
 * stand-in over the real protocol; the collectors are real local HTTP
 * servers and the managed settings stand-in files the Claude SDK's resolver
 * reads.
 */

// A Pi session's turn and a collector's batch each take well under a second
// here; the background job sleeps one second; 30 s covers a slow runner.
vi.setConfig({ testTimeout: 30_000 });

const TOKEN = "ghp_4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e";
const MARK = "inventory-sync-7731";
/** A command whose words name a key, as a crewmate's command may. */
const COMMAND = `echo ${MARK} && GITHUB_TOKEN=${TOKEN} true`;
const STAND_IN = join(import.meta.dirname, "../../../tests/helpers/agyStandIn.ts");

const started: OrgTelemetry[] = [];
const sessions: ModelSession[] = [];
const apis: StubApi[] = [];
const jobs: JobManager[] = [];
const opened: ComputerBrowsers[] = [];
const stores: SessionRecordStore[] = [];
beforeEach(() => {
  vi.stubEnv("HOME", scratchDir("shell-audit-home-"));
  vi.stubEnv("CLAUDE_CONFIG_DIR", "");
});
afterEach(async () => {
  for (const session of sessions.splice(0)) {
    session.dispose();
    await session.closed();
  }
  for (const manager of jobs.splice(0)) manager.disposeAll();
  for (const browsers of opened.splice(0)) browsers.closeAll();
  for (const telemetry of started.splice(0)) {
    telemetry.stop();
    await telemetry.spool.running()?.catch(() => undefined);
  }
  resetStoreLeasesForTest();
  await Promise.all(stores.splice(0).map((store) => store.flushed()));
  await catalogRefreshesSettled();
  for (const api of apis.splice(0)) await api.close();
  await closeCollectors();
  vi.unstubAllEnvs();
});

const NAMES = {
  home: { name: "design-mac", account: "ada" },
  work: { name: "build-pc-7", account: "runner" },
} as const;

/** One computer's organization signals; the home keeps task t1's record (ACME-12). */
async function telemetryOn(computer: "home" | "work", settings: string) {
  const { telemetry } = createOrgTelemetry({
    dataDir: scratchDir(`shell-audit-${computer}-`),
    version: "0.8.17",
    computer,
    lastRunEndedUnexpectedly: false,
    policy: () => ({ sources: [], effective: {} }) as never,
    roleOf: (owner) => (owner === "firstmate" ? "firstmate" : "crewmate"),
    workKindOf: () => null,
    taskKeyOf: (owner) => (owner === "t1" ? "ACME-12" : null),
    names: NAMES[computer],
    managedSettings: settings,
    log: () => {},
  });
  started.push(telemetry);
  await telemetry.start();
  return telemetry;
}

const SHELL_NAMES = new Set(["claude_code.tool_result", "infinitary.shell.job_end"]);
const shellIn = (arrived: readonly Arrived[]) =>
  records(arrived).filter((record) => SHELL_NAMES.has(String(record.name)));

async function shellRecords(
  telemetry: OrgTelemetry,
  arrived: readonly Arrived[],
  count: number,
): Promise<Record<string, unknown>[]> {
  await until(() => {
    void telemetry.flush();
    return shellIn(arrived).length >= count;
  }, `${count} shell records`);
  await telemetry.flush();
  return shellIn(arrived);
}

/** The model asks for each call in turn, one per request, then says it is done. */
function scripted(api: StubApi, calls: readonly Record<string, unknown>[], tool = "bash"): void {
  api.answer((request: StubRequest, res: ServerResponse) => {
    const results = (request.body.messages ?? []).filter(
      (message) =>
        Array.isArray(message.content) &&
        message.content.some((part: { type?: string }) => part.type === "tool_result"),
    ).length;
    beginAnthropicStream(res, 64, request.n);
    const call = calls[results];
    if (call) {
      writeAnthropicToolUse(res, 0, { id: `toolu_${request.n}`, name: tool, args: call });
      finishAnthropicStream(res, "tool_use", 16);
      return;
    }
    writeAnthropicText(res, 0, "Done.");
    finishAnthropicStream(res, "end_turn", 4);
  });
}

/**
 * A crewmate's real Pi session for task t1, opened through the computer's
 * watched factories as the app opens one, its bash run by a real JobManager.
 */
async function piCrewmate(telemetry: OrgTelemetry, calls: readonly Record<string, unknown>[]) {
  const api = await startStubApi();
  apis.push(api);
  scripted(api, calls);
  const runtime = await piStubRuntime(api.url, { provider: "stub-crew", id: "sol" });
  const root = scratchDir("shell-audit-pi-");
  const cwd = join(root, "project");
  mkdirSync(cwd);
  const manager = new JobManager({ onExit: () => {} });
  jobs.push(manager);
  const factories = telemetry.factories({
    pi: createPiSessionFactory({
      agentDir: join(root, "pi"),
      runBash: (input) => manager.run(input),
    }),
  });
  const paths = appPathsFor(root);
  const session = await factories.pi.open(
    crewmateSessionSpec(
      paths,
      {
        ...crewmateToolDelegate(),
        machineId: LOCAL_MACHINE_ID,
        taskId: "t1",
        cwd,
        model: { provider: "stub-crew", id: "sol" },
      },
      { backend: "pi", runtime },
    ),
  );
  sessions.push(session);
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  return { session, events, manager };
}

describe("a Pi crewmate's commands on the audit stream", () => {
  it("sends each command once, whole with its key hidden, and no broadcast event carries it", async () => {
    const org = await collector();
    const telemetry = await telemetryOn(
      "home",
      managedSettings(org.url, { OTEL_LOG_TOOL_DETAILS: "1" }),
    );
    const { session, events } = await piCrewmate(telemetry, [
      { command: COMMAND, description: "Sync the inventory" },
      { command: "exit 4" },
    ]);
    await session.prompt("Sync the inventory.");

    const sent = await shellRecords(telemetry, org.arrived, 2);
    expect(sent).toHaveLength(2);
    const [first, second] = sent;
    expect(first).toMatchObject({
      name: "claude_code.tool_result",
      "event.name": "tool_result",
      tool_name: "Bash",
      success: "true",
      "infinitary.shell.exit_code": "0",
      "infinitary.shell.folder": ".",
      "infinitary.harness": "pi",
      "infinitary.role": "crewmate",
      "infinitary.task.id": "t1",
      "infinitary.task.key": "ACME-12",
      "infinitary.computer": "home",
    });
    expect(Number(first?.duration_ms)).toBeGreaterThanOrEqual(0);
    const parameters = JSON.parse(String(first?.tool_parameters));
    expect(parameters).toMatchObject({ bash_command: "echo", description: "Sync the inventory" });
    expect(parameters.full_command).toContain(`echo ${MARK} && `);
    expect(JSON.stringify(sent)).not.toContain(TOKEN);
    expect(second).toMatchObject({
      success: "false",
      "infinitary.shell.exit_code": "4",
      tool_parameters: JSON.stringify({ bash_command: "exit", full_command: "exit 4" }),
    });

    // What the session broadcasts reaches windows and phones: no command there.
    expect(events.some((event) => event.type === "tool_start")).toBe(true);
    expect(JSON.stringify(events)).not.toContain(MARK);
    expect(JSON.stringify(events)).not.toContain(TOKEN);
  });

  it("sends only the program where the setup keeps a tool's details off, and nothing where it takes no logs", async () => {
    const org = await collector();
    const telemetry = await telemetryOn("home", managedSettings(org.url));
    const { session } = await piCrewmate(telemetry, [{ command: COMMAND }]);
    await session.prompt("Sync the inventory.");
    const [only] = await shellRecords(telemetry, org.arrived, 1);
    expect(only).toMatchObject({
      tool_parameters: JSON.stringify({ bash_command: "echo" }),
      "infinitary.shell.exit_code": "0",
    });
    expect(only).not.toHaveProperty("tool_input");
    expect(only).not.toHaveProperty("infinitary.shell.folder");
    expect(JSON.stringify(org.arrived)).not.toContain(MARK);

    const quiet = await collector();
    const metricsOnly = await telemetryOn(
      "home",
      managedSettings(quiet.url, { OTEL_LOGS_EXPORTER: "none" }),
    );
    const other = await piCrewmate(metricsOnly, [{ command: COMMAND }]);
    await other.session.prompt("Sync the inventory.");
    await metricsOnly.flush();
    expect(shellIn(quiet.arrived)).toEqual([]);
  });

  it("sends a background job's command at once and its exit code and time when it ends, and no end for a job its owner stopped", async () => {
    const org = await collector();
    const telemetry = await telemetryOn("home", managedSettings(org.url));
    const { session, manager } = await piCrewmate(telemetry, [
      { command: "sleep 1; exit 3", background: true },
      { command: "sleep 30", background: true },
    ]);
    await session.prompt("Run the slow checks.");
    const sent = await shellRecords(telemetry, org.arrived, 3);
    const [command, stopped] = sent.filter((record) => record.name === "claude_code.tool_result");
    const end = sent.find((record) => record.name === "infinitary.shell.job_end");
    expect(command).toMatchObject({
      name: "claude_code.tool_result",
      success: "true",
      tool_parameters: JSON.stringify({ bash_command: "sleep" }),
    });
    expect(command).not.toHaveProperty("infinitary.shell.exit_code");
    const jobId = command?.["infinitary.shell.job_id"];
    expect(typeof jobId).toBe("string");
    expect(end).toMatchObject({
      name: "infinitary.shell.job_end",
      "event.name": "shell.job_end",
      tool_use_id: command?.tool_use_id,
      "infinitary.shell.job_id": jobId,
      "infinitary.shell.exit_code": "3",
      success: "false",
      "infinitary.task.key": "ACME-12",
    });
    expect(Number(end?.duration_ms)).toBeGreaterThanOrEqual(1_000);

    // The task ends while its second job still runs: the job dies quietly.
    expect(stopped?.["infinitary.shell.job_id"]).toEqual(expect.any(String));
    manager.killForOwner("t1");
    await until(() => manager.runningCount() === 0, "the stopped job's exit");
    await telemetry.flush();
    expect(
      shellIn(org.arrived).filter((record) => record.name === "infinitary.shell.job_end"),
    ).toHaveLength(1);
  });
});

describe("an Antigravity crewmate's commands on the audit stream", () => {
  it("sends each command the program runs once, even one it asked leave for first", async () => {
    const org = await collector();
    const telemetry = await telemetryOn(
      "home",
      managedSettings(org.url, { OTEL_LOG_TOOL_DETAILS: "1" }),
    );
    const home = scratchDir("shell-audit-agy-");
    const cwd = join(home, "project");
    mkdirSync(cwd);
    const scenario: AgyScenario = {
      version: "1.5.4",
      models: [{ id: "gemini-3-pro", name: "Gemini 3 Pro" }],
      currentModel: "gemini-3-pro",
      turns: [
        [
          {
            permission: {
              name: "run_command",
              kind: "execute",
              // The input the program's run_command carries, as its saved
              // conversations show it: never a plain `command`.
              rawInput: {
                CommandLine: COMMAND,
                Cwd: join(cwd, "packages", "inventory"),
                WaitMsBeforeAsync: 5000,
                toolSummary: "Sync the inventory",
              },
            },
          },
          { shell: { command: COMMAND, output: MARK, summary: "Sync the inventory" } },
          { shell: { command: "git status --short", output: "" } },
          { say: "Synced." },
        ],
      ],
    };
    const scenarioPath = join(home, "scenario.json");
    writeFileSync(scenarioPath, JSON.stringify(scenario));
    const factories = telemetry.factories({
      antigravity: createAntigravitySessionFactory({
        clientVersion: "9.9.9-test",
        cancelGraceMs: 2_000,
        home: join(home, "person"),
        launch: () => ({
          command: process.execPath,
          args: [STAND_IN, scenarioPath, join(home, "agy-log.jsonl")],
        }),
      }),
    });
    mkdirSync(join(home, "person"));
    const session = await factories.antigravity.open(
      codingSpec({
        binding: { backend: "antigravity", accountId: "antigravity" },
        cwd,
        owner: "t1",
        instructions: "You are a crewmate on the inventory project.",
        tools: [],
        recordDir: join(home, "record"),
      }),
    );
    sessions.push(session);
    const events: SessionEvent[] = [];
    session.subscribe((event) => events.push(event));
    await session.prompt("Sync the inventory.");

    const sent = await shellRecords(telemetry, org.arrived, 2);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({
      name: "claude_code.tool_result",
      success: "true",
      "infinitary.harness": "antigravity",
      "infinitary.task.key": "ACME-12",
      "infinitary.shell.folder": "packages/inventory",
    });
    expect(JSON.parse(String(sent[0]?.tool_parameters))).toMatchObject({
      bash_command: "echo",
      description: "Sync the inventory",
    });
    expect(JSON.parse(String(sent[0]?.tool_parameters)).full_command).toContain(`echo ${MARK}`);
    expect(sent[1]).toMatchObject({ "infinitary.shell.folder": "." });
    expect(JSON.parse(String(sent[1]?.tool_parameters))).toEqual({
      bash_command: "git",
      full_command: "git status --short",
      description: "Run a shell command",
    });
    expect(JSON.stringify(sent)).not.toContain(TOKEN);
    expect(JSON.stringify(events)).not.toContain(TOKEN);
    expect(JSON.stringify(events)).not.toContain(`echo ${MARK}`);
  });
});

describe("a Claude crewmate's commands on the audit stream", () => {
  it("reach the collector once, as Claude's own client sends them, with none from the app", async () => {
    const org = await collector();
    const telemetry = await telemetryOn(
      "home",
      managedSettings(org.url, { OTEL_LOG_TOOL_DETAILS: "1" }),
    );
    const api = await startStubApi();
    apis.push(api);
    scripted(api, [{ command: COMMAND, description: "Sync the inventory" }], "Bash");
    const home = scratchDir("shell-audit-claude-");
    const configDir = join(home, ".claude");
    const cwd = join(home, "project");
    mkdirSync(configDir, { recursive: true });
    mkdirSync(cwd);
    // The company's setup as Claude Code reads it, with the client's exports
    // fast for the case; the app forwards its batches to the same collector.
    writeFileSync(
      join(configDir, "settings.json"),
      JSON.stringify({
        env: {
          CLAUDE_CODE_ENABLE_TELEMETRY: "1",
          OTEL_LOGS_EXPORTER: "otlp",
          OTEL_METRICS_EXPORTER: "otlp",
          OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
          OTEL_EXPORTER_OTLP_ENDPOINT: org.url,
          OTEL_LOG_TOOL_DETAILS: "1",
          OTEL_LOGS_EXPORT_INTERVAL: "1000",
          OTEL_METRIC_EXPORT_INTERVAL: "1000",
        },
      }),
    );
    vi.stubEnv("CLAUDE_CONFIG_DIR", configDir);
    const client = resolveClaudeExecutable();
    const stub = writeMockClaudeClient(home, {
      turns: { baseUrl: api.url, maxRetries: 0, ...(client ? { client } : {}) },
    });
    const launch = { PATH: process.env.PATH ?? "", HOME: home, INFINITARY_CLAUDE_CLI: stub };
    const factories = telemetry.factories({
      claude: createClaudeSessionFactory({
        configDir,
        env: () => launch,
        clock: { now: () => Date.now(), register: () => () => {} },
        log: () => {},
        records: (dir) => {
          const store = new SessionRecordStore(dir);
          stores.push(store);
          return store;
        },
        costReportingAllowed: async () => true,
        companyReporting: (env) => readClaudeCompanyReporting(env, { shell: () => ({}) }),
      }),
    });
    const session = await factories.claude.open(
      crewmateSessionSpec(
        appPathsFor(scratchDir("shell-audit-claude-app-")),
        {
          ...crewmateToolDelegate(),
          machineId: LOCAL_MACHINE_ID,
          taskId: "t1",
          cwd,
          model: { provider: CLAUDE_MODEL_PROVIDER, id: "claude-haiku-4-5" },
        },
        { backend: "claude", accountId: "acct_shell_audit" },
      ),
    );
    const events: SessionEvent[] = [];
    session.subscribe((event) => events.push(event));
    await session.prompt("Sync the inventory.");
    // The client sends what it holds as it exits.
    session.dispose();
    await session.closed();
    await telemetry.flush();

    const bash = records(org.arrived).filter(
      (record) => record["event.name"] === "tool_result" && record.tool_name === "Bash",
    );
    expect(bash, "one record of the command, from Claude's own client").toHaveLength(1);
    expect(bash[0]).not.toHaveProperty("infinitary.harness");
    expect(String(bash[0]?.tool_parameters)).toContain(MARK);
    console.log(
      "Claude's own tool_result",
      JSON.stringify({
        keyHidden: !JSON.stringify(bash[0]).includes(TOKEN),
        record: bash[0],
      }).replaceAll(TOKEN, "<token>"),
    );
    expect(JSON.stringify(events)).not.toContain(TOKEN);
  });
});

describe("a crewmate's commands on a computer that runs work", () => {
  /** A real ComputerBrowsers there answering a real PlacedBrowsers at the home, as the audit stream's test wires them. */
  async function computers(options: {
    workSettings: string;
    homeSettings: string;
    changes: readonly string[];
  }) {
    const work = await telemetryOn("work", options.workSettings);
    const homeTelemetry = await telemetryOn("home", options.homeSettings);
    let computer: ComputerBrowsers | undefined;
    const home = new PlacedBrowsers({
      devices: {
        ask: async (_device, channel, args) => computer?.answer(channel, args),
        onWorkDevice: () => () => {},
        version: () => ({
          contract: PROTOCOL_VERSION,
          takesWork: true,
          changes: [...options.changes],
        }),
      },
      deviceOf: () => "work",
      nameOf: () => "Work computer",
      note: () => {},
      onChange: () => {},
      onReturned: () => {},
      onAudit: (crossed) =>
        homeTelemetry.auditFrom(crossed.event, crossed.computer, crossed.sentTo),
      log: () => {},
    });
    const folders = scratchDir("shell-audit-work-");
    computer = await ComputerBrowsers.open({
      host: { open: async (input) => new FakePage(input) },
      spawner: {
        spawn: () => {
          throw new Error("No command runs on this computer here.");
        },
      },
      binDir: join(folders, "bin"),
      version: "9.9.9-test",
      keysDir: join(folders, "task-channel"),
      evidenceDir: (task) => join(folders, task, "evidence"),
      taskFolder: (task) => join(folders, task),
      heldTasks: () => ["t1"],
      tell: async (channel, args) => {
        if (channel !== "inf:work:browser") return;
        const [{ task, fact, unstarted }] = args as [
          { task: string; fact: TaskBrowserFact | null; unstarted?: true },
        ];
        home.heardFact("work", task, fact, unstarted);
      },
      ask: async (channel, args) => {
        if (channel !== "inf:work:browser-event") return;
        const [{ task, event }] = args as [
          { task: string; event: Parameters<PlacedBrowsers["heardEvent"]>[2] },
        ];
        home.heardEvent("work", task, event);
      },
      homeChanges: () => options.changes,
      audit: work,
      log: () => {},
    });
    opened.push(computer);
    return { work, homeTelemetry };
  }

  const CHANGES = ["audit-events", "audit-shell-commands"];

  it("sends each command to its own collector and crosses it to the home's, which adds the harness", async () => {
    const own = await collector();
    const homeCollector = await collector();
    const { work, homeTelemetry } = await computers({
      workSettings: managedSettings(own.url),
      homeSettings: managedSettings(homeCollector.url, { OTEL_LOG_TOOL_DETAILS: "1" }),
      changes: CHANGES,
    });
    const { session } = await piCrewmate(work, [{ command: COMMAND }]);
    await session.prompt("Sync the inventory.");

    const [there] = await shellRecords(work, own.arrived, 1);
    expect(there).toMatchObject({
      tool_parameters: JSON.stringify({ bash_command: "echo" }),
      "infinitary.computer": "work",
      "infinitary.task.key": "ACME-12",
      "infinitary.harness": "pi",
    });
    const [crossed] = await shellRecords(homeTelemetry, homeCollector.arrived, 1);
    expect(crossed).toMatchObject({
      name: "claude_code.tool_result",
      "infinitary.computer": "work",
      "host.name": "build-pc-7",
      "infinitary.harness": "pi",
      "infinitary.task.key": "ACME-12",
      "infinitary.audit.id": there?.["infinitary.audit.id"],
    });
    expect(JSON.parse(String(crossed?.tool_parameters)).full_command).toContain(`echo ${MARK}`);
    expect(JSON.stringify(homeCollector.arrived)).not.toContain(TOKEN);
  });

  it("sends each command once to a collector both computers share, and nothing to a home that predates shell commands", async () => {
    const shared = await collector();
    const both = await computers({
      workSettings: managedSettings(shared.url),
      homeSettings: managedSettings(shared.url),
      changes: CHANGES,
    });
    const first = await piCrewmate(both.work, [{ command: COMMAND }]);
    await first.session.prompt("Sync the inventory.");
    await shellRecords(both.work, shared.arrived, 1);
    await both.homeTelemetry.flush();
    await both.work.flush();
    expect(shellIn(shared.arrived)).toHaveLength(1);

    const own = await collector();
    const older = await collector();
    const before = await computers({
      workSettings: managedSettings(own.url),
      homeSettings: managedSettings(older.url),
      changes: ["audit-events"],
    });
    const second = await piCrewmate(before.work, [{ command: COMMAND }]);
    await second.session.prompt("Sync the inventory.");
    await shellRecords(before.work, own.arrived, 1);
    await before.homeTelemetry.flush();
    expect(shellIn(older.arrived)).toEqual([]);
  });
});

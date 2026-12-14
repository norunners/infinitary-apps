import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_COST_LIMIT } from "@shared/costLimit";
import { type ManagedPolicy, NO_POLICY } from "@shared/managedPolicy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSessionFactory } from "../../../tests/helpers/fakeSession";
import {
  type Arrived,
  attributesOf,
  closeCollectors,
  collector,
  managedSettings,
  type OtlpAttribute,
  records,
  until,
} from "../../../tests/helpers/otlpCollector";
import { grpcCollectorStandIn } from "../../../tests/helpers/otlpProto";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { companyReportingFrom } from "../claude/claudeReporting";
import type { SessionSpec } from "../session/session";
import { openInMemoryDatabase } from "../storage/db";
import { homeUsage } from "../storage/homeUsage";
import { CollectorConnections } from "./collectorConnections";
import { companyDestination } from "./companyDestination";
import { createOrgTelemetry } from "./createOrgTelemetry";
import { ORG_SPOOL_DIR, OrgTelemetry } from "./orgTelemetry";

/**
 * The plan's part (1)-(4): an organization's managed Claude Code settings,
 * read by the Claude SDK's own settings resolver from a stand-in file, have
 * the app send `infinitary.error` events and a heartbeat to their collector,
 * keep every batch for it on disk until it takes it, and have a computer
 * that runs work send its own. The collectors are real local HTTP servers;
 * the person's home folder is an empty scratch folder, so no Claude Code
 * login is read.
 */

const errorsOf = (arrived: readonly Arrived[]) =>
  records(arrived).filter((r) => r.name === "infinitary.error");

/** Every gauge point that arrived, by metric name. */
function points(arrived: readonly Arrived[], name: string): Record<string, unknown>[] {
  return arrived.flatMap((batch) =>
    (
      (
        batch.body as {
          resourceMetrics?: {
            scopeMetrics: {
              metrics: {
                name: string;
                gauge?: { dataPoints: { attributes: OtlpAttribute[]; asInt: string }[] };
              }[];
            }[];
          }[];
        }
      ).resourceMetrics ?? []
    ).flatMap((r) =>
      r.scopeMetrics.flatMap((s) =>
        s.metrics
          .filter((m) => m.name === name)
          .flatMap((m) =>
            (m.gauge?.dataPoints ?? []).map((p) => ({
              value: Number(p.asInt),
              ...attributesOf(p.attributes),
            })),
          ),
      ),
    ),
  );
}

const BROWSER_OFF: ManagedPolicy = {
  sources: [
    {
      kind: "file",
      location: "/Library/Application Support/Infinitary/policy.json",
      state: "read",
      values: { disableBrowser: true },
      unknownKeys: [],
      unknownValues: [],
    },
  ],
  effective: { ...NO_POLICY, disableBrowser: true },
};
const UNMANAGED: ManagedPolicy = { sources: [], effective: NO_POLICY };

/** Each computer's name and the account the app runs under on it. */
const NAMES = {
  home: { name: "design-mac", account: "ada" },
  work: { name: "build-pc-7", account: "runner" },
} as const;

/** A session spec as an owner opens one; this factory reads only its owner and model. */
function spec(owner: string, model: { provider: string; id: string }): SessionSpec {
  return { owner, model } as SessionSpec;
}

function telemetryFor(options: {
  computer: "home" | "work";
  dataDir: string;
  managedSettings: string;
  policy?: () => ManagedPolicy;
  lastRunEndedUnexpectedly?: boolean;
  now?: () => number;
}) {
  return createOrgTelemetry({
    dataDir: options.dataDir,
    version: "0.8.17",
    computer: options.computer,
    policy: options.policy ?? (() => UNMANAGED),
    lastRunEndedUnexpectedly: options.lastRunEndedUnexpectedly ?? false,
    roleOf: (owner) => (owner === "firstmate" ? "firstmate" : "crewmate"),
    workKindOf: (owner) => (options.computer === "home" && owner === "task-1" ? "fix" : null),
    taskKeyOf: (owner) => (options.computer === "home" && owner === "task-1" ? "ACME-12" : null),
    names: NAMES[options.computer],
    managedSettings: options.managedSettings,
    ...(options.now ? { now: options.now } : {}),
    log: () => {},
  });
}

/** The home's usage ledger, reporting to the company setup and keeping the managed one's batches. */
function ledger(company: ReturnType<typeof telemetryFor>["company"], telemetry: OrgTelemetry) {
  const usage = homeUsage(openInMemoryDatabase(), {
    appLimit: () => DEFAULT_COST_LIMIT,
    projectLimit: () => null,
    isTask: () => true,
    hearEvents: () => {},
    reportDestinations: company.destinations,
    keepReport: (signal, body) => telemetry.keep(signal, body),
  });
  return async () => {
    usage.recordUsage({
      taskId: "task-1",
      accountId: "acct-codex",
      model: { provider: "openai-codex", id: "gpt-5.5" },
      usage: {
        input: 1200,
        output: 340,
        cacheRead: 8000,
        cost: 0.0123,
        costSource: "listed-prices",
        costParts: { input: 0.0015, output: 0.0034, cacheRead: 0.0074 },
      },
    });
    await usage.usageReporter.flush();
  };
}

const SECRET = "Bearer abcdefghijklmnopqrstuvwxyz0123456789ABCDEF";

const started: OrgTelemetry[] = [];
beforeEach(() => {
  vi.stubEnv("HOME", scratchDir("org-telemetry-home-"));
  vi.stubEnv("CLAUDE_CONFIG_DIR", "");
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const telemetry of started.splice(0)) {
    telemetry.stop();
    await telemetry.spool.running()?.catch(() => undefined);
  }
  await closeCollectors();
});

describe("errors to an organization's managed collector", () => {
  it("sends each failed turn, failed task, crashed process and unclean stop, with the message the setup allows", async () => {
    const org = await collector();
    const { telemetry } = telemetryFor({
      computer: "home",
      dataDir: scratchDir("org-home-"),
      managedSettings: managedSettings(org.url, { OTEL_LOG_TOOL_DETAILS: "1" }),
      lastRunEndedUnexpectedly: true,
    });
    started.push(telemetry);
    const pi = fakeSessionFactory("pi");
    const factories = telemetry.factories({ pi });
    await telemetry.start();
    const crewmate = await factories.pi.open(
      spec("task-1", { provider: "openai-codex", id: "gpt-5.5" }),
    );
    const firstmate = await factories.pi.open(spec("firstmate", { provider: "xai", id: "grok-4" }));
    pi.sessions[0]?.emit({
      type: "turn_failed",
      taskId: "task-1",
      error: `401 Unauthorized: the key was refused (${SECRET})`,
    });
    pi.sessions[1]?.emit({
      type: "turn_failed",
      taskId: "firstmate",
      error: `500: the provider broke. ${"x".repeat(2000)}`,
    });
    telemetry.heard({
      type: "task_finished",
      taskId: "task-1",
      status: "failed",
      error: "Stopped",
    });
    telemetry.heard({ type: "task_finished", taskId: "task-2", status: "completed" });
    telemetry.processGone({ type: "GPU", reason: "crashed", exitCode: 9 });
    telemetry.processGone({ type: "Utility", reason: "clean-exit", name: "Audio Service" });
    // The app ends each task command's utility process itself once it answers.
    telemetry.processGone({ type: "Utility", reason: "killed", name: "Node Utility Process" });
    await telemetry.flush();
    void crewmate;
    void firstmate;

    const errors = errorsOf(org.arrived);
    expect(errors.map((e) => [e["error.source"], e["error.kind"]]).sort()).toEqual(
      [
        ["process", "ended_without_stop"],
        ["process", "process_gone"],
        ["task", "task_failed"],
        ["turn", "provider_error"],
        ["turn", "signed_out"],
      ].sort(),
    );
    const signedOut = errors.find((e) => e["error.kind"] === "signed_out");
    expect(signedOut).toMatchObject({
      "event.name": "error",
      "infinitary.computer": "home",
      "host.name": "design-mac",
      "user.name": "ada",
      "infinitary.role": "crewmate",
      "infinitary.task.id": "task-1",
      "infinitary.task.key": "ACME-12",
      "infinitary.work_kind": "fix",
      "infinitary.harness": "pi",
      provider: "openai-codex",
      model: "gpt-5.5",
    });
    expect(signedOut?.message).toContain("401 Unauthorized");
    const broke = errors.find((e) => e["error.kind"] === "provider_error");
    expect(broke).toMatchObject({
      "infinitary.role": "firstmate",
      "infinitary.harness": "pi",
      provider: "xai",
      model: "grok-4",
    });
    expect(broke).not.toHaveProperty("infinitary.task.id");
    // The plan's limit: a message is cut at 1,000 characters.
    expect(String(broke?.message)).toHaveLength(1_000);
    expect(errors.find((e) => e["error.kind"] === "task_failed")).toMatchObject({
      "infinitary.task.id": "task-1",
      "infinitary.task.key": "ACME-12",
    });
    expect(errors.find((e) => e["error.kind"] === "process_gone")).toMatchObject({
      "process.type": "gpu",
      "process.reason": "crashed",
      "process.exit_code": "9",
    });
    expect(JSON.stringify(org.arrived)).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");
  });

  it("sends no message where the setup's tool details are off", async () => {
    const org = await collector();
    const { telemetry } = telemetryFor({
      computer: "home",
      dataDir: scratchDir("org-home-"),
      managedSettings: managedSettings(org.url),
    });
    started.push(telemetry);
    const pi = fakeSessionFactory("pi");
    const factories = telemetry.factories({ pi });
    await telemetry.start();
    await factories.pi.open(spec("task-1", { provider: "openai-codex", id: "gpt-5.5" }));
    pi.sessions[0]?.emit({ type: "turn_failed", taskId: "task-1", error: `401: ${SECRET}` });
    await telemetry.flush();
    const errors = errorsOf(org.arrived);
    expect(errors.map((e) => e["error.kind"])).toEqual(["signed_out"]);
    expect(errors[0]).not.toHaveProperty("message");
    expect(JSON.stringify(org.arrived)).not.toContain("401:");
  });
});

describe("the heartbeat to an organization's managed collector", () => {
  it("beats at start and every 5 minutes with the version, policy and batches waiting", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const org = await collector();
    org.answer.status = 503;
    let policy = UNMANAGED;
    const { telemetry } = telemetryFor({
      computer: "home",
      dataDir: scratchDir("org-home-"),
      managedSettings: managedSettings(org.url),
      policy: () => policy,
    });
    started.push(telemetry);
    await telemetry.start();
    await until(() => org.arrived.length === 1, "the first heartbeat was offered");
    policy = BROWSER_OFF;
    // The plan's beat: every 5 minutes.
    vi.advanceTimersByTime(5 * 60 * 1000);
    await until(() => telemetry.spool.waiting() === 2, "the second heartbeat was kept");
    org.answer.status = 200;
    const offered = org.arrived.length;
    await telemetry.flush();
    const beats = points(org.arrived.slice(offered), "infinitary.heartbeat");
    expect(beats).toHaveLength(2);
    // Both beats were refused, so the spool's refused-last order may send either first.
    const first = beats.find((beat) => beat["infinitary.policy.digest"] === "none");
    const second = beats.find((beat) => beat !== first);
    expect(first).toMatchObject({
      value: 1,
      "infinitary.version": "0.8.17",
      "infinitary.computer": "home",
      "host.name": "design-mac",
      "user.name": "ada",
      "infinitary.policy.digest": "none",
      "infinitary.policy.on": "",
    });
    expect(second?.["infinitary.policy.digest"]).toMatch(/^[0-9a-f]{16}$/);
    expect(second?.["infinitary.policy.on"]).toBe("disableBrowser");
    expect(
      points(org.arrived.slice(offered), "infinitary.report.waiting")
        .map((p) => p.value)
        .sort(),
    ).toEqual([0, 1]);
    expect(telemetry.spool.waiting()).toBe(0);
  });
});

describe("batches kept for an organization's managed collector", () => {
  it("keeps usage, errors and heartbeats through a restart and delivers each once", async () => {
    const org = await collector();
    await org.down();
    const dataDir = scratchDir("org-home-");
    const settings = managedSettings(org.url);
    const first = telemetryFor({ computer: "home", dataDir, managedSettings: settings });
    await first.telemetry.start();
    await ledger(first.company, first.telemetry)();
    first.telemetry.heard({ type: "task_finished", taskId: "task-1", status: "failed" });
    first.telemetry.stop();
    await first.telemetry.spool.running()?.catch(() => undefined);
    const spoolDir = join(dataDir, ORG_SPOOL_DIR);
    const kept = readdirSync(spoolDir).filter((name) => name.endsWith(".json"));
    // A heartbeat, the usage row's logs and metrics, and the failed task.
    expect(kept.map((name) => name.replace(/^\d+-\d+-/, "")).sort()).toEqual(
      ["logs.json", "logs.json", "metrics.json", "metrics.json"].sort(),
    );
    const keptBodies = kept.map((name) => JSON.parse(readFileSync(join(spoolDir, name), "utf8")));

    await org.up();
    const second = telemetryFor({ computer: "home", dataDir, managedSettings: settings });
    started.push(second.telemetry);
    await second.telemetry.start();
    await until(() => org.arrived.length >= kept.length + 1, "the kept batches arrived");
    await second.telemetry.flush();
    const bodies = org.arrived.map((a) => JSON.stringify(a.body));
    expect(new Set(bodies).size, "nothing arrived twice").toBe(bodies.length);
    for (const body of keptBodies) expect(bodies).toContain(JSON.stringify(body));
    expect(org.arrived).toHaveLength(kept.length + 1);
    expect(records(org.arrived).some((r) => r.name === "claude_code.api_request")).toBe(true);
    expect(errorsOf(org.arrived).map((e) => e["error.kind"])).toEqual(["task_failed"]);
    expect(readdirSync(spoolDir).filter((name) => /^\d/.test(name))).toEqual([]);
  });

  it("keeps the errors heard before quitting and sends nothing more while it quits", async () => {
    const org = await collector();
    const dataDir = scratchDir("org-home-");
    const { telemetry } = telemetryFor({
      computer: "home",
      dataDir,
      managedSettings: managedSettings(org.url),
    });
    await telemetry.start();
    await telemetry.flush();
    const before = org.arrived.length;
    telemetry.heard({ type: "task_finished", taskId: "task-1", status: "failed" });
    telemetry.stop();
    await telemetry.spool.running()?.catch(() => undefined);
    await telemetry.flush();
    expect(org.arrived).toHaveLength(before);
    const kept = readdirSync(join(dataDir, ORG_SPOOL_DIR)).filter((name) => /^\d/.test(name));
    expect(kept.map((name) => name.replace(/^\d+-\d+-/, ""))).toEqual(["logs.json"]);
  });

  it("sends the count of batches dropped past 7 days once a send gets through", async () => {
    const org = await collector();
    const dataDir = scratchDir("org-home-");
    const spoolDir = join(dataDir, ORG_SPOOL_DIR);
    mkdirSync(spoolDir, { recursive: true });
    const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60 * 1000;
    for (const seq of [1, 2])
      writeFileSync(
        join(spoolDir, `${String(eightDaysAgo).padStart(15, "0")}-00000000${seq}-logs.json`),
        JSON.stringify({ resourceLogs: [], stale: seq }),
      );
    const { telemetry } = telemetryFor({
      computer: "home",
      dataDir,
      managedSettings: managedSettings(org.url),
    });
    started.push(telemetry);
    await telemetry.start();
    await until(() => errorsOf(org.arrived).length > 0, "the dropped count arrived");
    expect(errorsOf(org.arrived)).toEqual([
      expect.objectContaining({ "error.kind": "report_dropped", dropped_count: "2" }),
    ]);
    expect(JSON.stringify(org.arrived)).not.toContain('"stale"');
  });
});

describe("a batch an organization's managed collector never takes", () => {
  it("holds back no newer batch, warns of nothing and lets the dropped count through", async () => {
    const org = await collector();
    org.answer.refuse = (body) => body.includes('"never"');
    const dataDir = scratchDir("org-home-");
    const spoolDir = join(dataDir, ORG_SPOOL_DIR);
    mkdirSync(spoolDir, { recursive: true });
    let clock = Date.now();
    const name = (at: number, seq: number) =>
      `${String(at).padStart(15, "0")}-${String(seq).padStart(9, "0")}-logs.json`;
    writeFileSync(
      join(spoolDir, name(clock - 8 * 24 * 60 * 60 * 1000, 1)),
      JSON.stringify({ resourceLogs: [], stale: 1 }),
    );
    writeFileSync(
      join(spoolDir, name(clock - 1000, 2)),
      JSON.stringify({ resourceLogs: [], never: 1 }),
    );
    const { telemetry } = telemetryFor({
      computer: "home",
      dataDir,
      managedSettings: managedSettings(org.url),
      now: () => clock,
    });
    started.push(telemetry);
    await telemetry.start();
    await until(
      () => errorsOf(org.arrived).some((e) => e["error.kind"] === "report_dropped"),
      "the dropped count arrived",
    );
    clock += 61_000;
    // Only the error batch's timer is faked, and only within these synchronous
    // lines: the polls below and the collector's connections keep real timers.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    telemetry.heard({ type: "task_finished", taskId: "task-1", status: "failed" });
    // The plan's batch: errors go five seconds after the first is heard.
    vi.advanceTimersByTime(5_000);
    vi.useRealTimers();
    // Sent as soon as its batch closes: no retry after the refusal holds it back.
    await until(
      () => errorsOf(org.arrived).some((e) => e["error.kind"] === "task_failed"),
      "the new error arrived",
    );
    await telemetry.spool.running()?.catch(() => undefined);
    expect(telemetry.refusal()).toBeUndefined();
    expect(telemetry.spool.waiting()).toBe(1);
  });

  it("holds back no newer batch behind a kept file a power loss cut short", async () => {
    const org = await collector();
    const dataDir = scratchDir("org-home-");
    const spoolDir = join(dataDir, ORG_SPOOL_DIR);
    mkdirSync(spoolDir, { recursive: true });
    let clock = Date.now();
    writeFileSync(
      join(spoolDir, `${String(clock - 1000).padStart(15, "0")}-000000001-logs.json`),
      '{"resourceLogs":[{"resou',
    );
    const { telemetry } = telemetryFor({
      computer: "home",
      dataDir,
      managedSettings: managedSettings(org.url),
      now: () => clock,
    });
    started.push(telemetry);
    await telemetry.start();
    await telemetry.flush();
    clock += 61_000;
    telemetry.heard({ type: "task_finished", taskId: "task-1", status: "failed" });
    await telemetry.flush();
    expect(errorsOf(org.arrived).map((e) => e["error.kind"])).toEqual(["task_failed"]);
    expect(points(org.arrived, "infinitary.heartbeat")).toHaveLength(1);
    expect(telemetry.refusal()).toBeUndefined();
    expect(telemetry.spool.waiting()).toBe(1);
  });

  it("warns once sends that fail before reaching the collector have gone on for a minute", async () => {
    const org = await collector();
    const failing = vi
      .spyOn(CollectorConnections.prototype, "send")
      .mockRejectedValue(new Error("the gRPC client did not load"));
    let clock = Date.now();
    const { telemetry } = telemetryFor({
      computer: "home",
      dataDir: scratchDir("org-home-"),
      managedSettings: managedSettings(org.url),
      now: () => clock,
    });
    started.push(telemetry);
    await telemetry.start();
    await telemetry.flush();
    clock += 61_000;
    await telemetry.flush();
    expect(failing).toHaveBeenCalled();
    expect(telemetry.refusal()).toEqual({ host: new URL(org.url).host, reason: "unreachable" });
    expect(telemetry.spool.waiting()).toBeGreaterThan(0);
  });
});

/**
 * The plan sends errors and a heartbeat from every managed computer, so a
 * managed setup over OTLP/gRPC or OTLP/HTTP with protobuf gets a turn's
 * error, the heartbeat and the kept usage, each in its protocol.
 */
describe("a managed collector over gRPC or OTLP/HTTP with protobuf", () => {
  async function deliversEach(arrived: () => Arrived[], settings: string): Promise<void> {
    const { telemetry, company } = telemetryFor({
      computer: "home",
      dataDir: scratchDir("org-home-"),
      managedSettings: settings,
    });
    started.push(telemetry);
    const pi = fakeSessionFactory("pi");
    const factories = telemetry.factories({ pi });
    // The ledger's database opens synchronously, which holds the event loop
    // for seconds on a busy runner. It opens before start puts the
    // heartbeat's Export call in flight, so no call's time limit runs down
    // while it waits.
    const report = ledger(company, telemetry);
    await telemetry.start();
    await factories.pi.open(spec("task-1", { provider: "openai-codex", id: "gpt-5.5" }));
    pi.sessions[0]?.emit({ type: "turn_failed", taskId: "task-1", error: "401 Unauthorized" });
    await report();
    await telemetry.flush();
    expect(errorsOf(arrived()).map((e) => e["error.kind"])).toEqual(["signed_out"]);
    expect(points(arrived(), "infinitary.heartbeat")).toEqual([
      expect.objectContaining({ value: 1, "infinitary.version": "0.8.17" }),
    ]);
    expect(records(arrived()).some((r) => r.name === "claude_code.api_request")).toBe(true);
    expect(telemetry.spool.waiting()).toBe(0);
  }

  it("sends each as one gRPC Export call, within the setup's time limit", async () => {
    const org = await grpcCollectorStandIn();
    try {
      const settings = managedSettings(org.origin, {
        OTEL_EXPORTER_OTLP_PROTOCOL: "grpc",
        OTEL_EXPORTER_OTLP_TIMEOUT: "3000",
      });
      await deliversEach(
        () => org.received.map((r) => ({ path: r.signal, body: r.body })),
        settings,
      );
      for (const call of org.received) {
        expect(call.timeoutMs).toBeGreaterThan(1000);
        expect(call.timeoutMs).toBeLessThanOrEqual(3000);
      }
    } finally {
      await org.close();
    }
  });

  it("posts each as protobuf to the setup's OTLP/HTTP address", async () => {
    const org = await collector();
    const settings = managedSettings(org.url, { OTEL_EXPORTER_OTLP_PROTOCOL: "http/protobuf" });
    await deliversEach(() => org.arrived, settings);
    expect(org.arrived.filter((a) => !a.protobuf)).toEqual([]);
    expect(new Set(org.arrived.map((a) => a.path))).toEqual(new Set(["/v1/logs", "/v1/metrics"]));
  });
});

describe("a computer that runs work", () => {
  it("sends its own errors and heartbeat to its own collector while the home sends the usage", async () => {
    const homeCollector = await collector();
    const workCollector = await collector();
    const home = telemetryFor({
      computer: "home",
      dataDir: scratchDir("org-home-"),
      managedSettings: managedSettings(homeCollector.url),
    });
    const work = telemetryFor({
      computer: "work",
      dataDir: scratchDir("org-work-"),
      managedSettings: managedSettings(workCollector.url),
    });
    started.push(home.telemetry, work.telemetry);
    const pi = fakeSessionFactory("pi");
    const workFactories = work.telemetry.factories({ pi });
    await Promise.all([home.telemetry.start(), work.telemetry.start()]);
    await workFactories.pi.open(spec("task-1", { provider: "openai-codex", id: "gpt-5.5" }));
    pi.sessions[0]?.emit({ type: "turn_failed", taskId: "task-1", error: "529: overloaded" });
    await ledger(home.company, home.telemetry)();
    await Promise.all([home.telemetry.flush(), work.telemetry.flush()]);

    expect(points(workCollector.arrived, "infinitary.heartbeat")).toEqual([
      expect.objectContaining({
        "infinitary.computer": "work",
        "host.name": "build-pc-7",
        "user.name": "runner",
      }),
    ]);
    expect(errorsOf(workCollector.arrived)).toEqual([
      expect.objectContaining({
        "error.kind": "provider_error",
        "infinitary.computer": "work",
        "host.name": "build-pc-7",
        "infinitary.role": "crewmate",
        "infinitary.task.id": "task-1",
        provider: "openai-codex",
      }),
    ]);
    expect(errorsOf(workCollector.arrived)[0]).not.toHaveProperty("infinitary.task.key");
    expect(records(workCollector.arrived).some((r) => r.name === "claude_code.api_request")).toBe(
      false,
    );
    expect(points(homeCollector.arrived, "infinitary.heartbeat")).toEqual([
      expect.objectContaining({ "infinitary.computer": "home" }),
    ]);
    expect(records(homeCollector.arrived).some((r) => r.name === "claude_code.api_request")).toBe(
      true,
    );
  });
});

describe("a company setup in the person's own Claude Code settings", () => {
  it("gets usage as before, no errors or heartbeat, and keeps nothing it could not take", async () => {
    const own = await collector();
    await own.down();
    const setup = companyReportingFrom({
      CLAUDE_CODE_ENABLE_TELEMETRY: "1",
      OTEL_METRICS_EXPORTER: "otlp",
      OTEL_LOGS_EXPORTER: "otlp",
      OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
      OTEL_EXPORTER_OTLP_ENDPOINT: own.url,
    });
    let telemetry: OrgTelemetry | undefined;
    const company = companyDestination({
      env: () => ({}),
      managed: async () => undefined,
      costReportingAllowed: async () => true,
      read: async () => setup,
      email: async () => undefined,
      keptRefusal: () => telemetry?.refusal(),
    });
    const dataDir = scratchDir("org-home-");
    telemetry = new OrgTelemetry({
      dataDir,
      version: "0.8.17",
      computer: "home",
      managed: () => company.managed(),
      refreshManaged: () => company.refresh(),
      policy: () => BROWSER_OFF,
      lastRunEndedUnexpectedly: true,
      roleOf: () => "crewmate",
      workKindOf: () => null,
      taskKeyOf: () => null,
      log: () => {},
    });
    started.push(telemetry);
    await telemetry.start();
    const report = ledger(company as ReturnType<typeof telemetryFor>["company"], telemetry);
    await report();
    expect(readdirSync(join(dataDir, ORG_SPOOL_DIR)).filter((n) => /^\d/.test(n))).toEqual([]);
    await own.up();
    await report();
    telemetry.heard({ type: "task_finished", taskId: "task-1", status: "failed" });
    await telemetry.flush();
    expect(own.arrived.map((a) => a.path).sort()).toEqual(["/v1/logs", "/v1/metrics"]);
    expect(errorsOf(own.arrived)).toEqual([]);
    expect(points(own.arrived, "infinitary.heartbeat")).toEqual([]);
  });
});

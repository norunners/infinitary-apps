import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { DEFAULT_COST_LIMIT } from "@shared/costLimit";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type CollectorTls, collectorTlsFixture } from "../../../tests/helpers/collectorTlsFixture";
import { integrationKeys } from "../../../tests/helpers/integrationKeys";
import {
  type GrpcReceived,
  type GrpcStandIn,
  grpcCollectorStandIn,
} from "../../../tests/helpers/otlpProto";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { openInMemoryDatabase } from "../storage/db";
import { homeUsage } from "../storage/homeUsage";
import { useSystemRootsForTests } from "../trustedRoots";
import type { CompanyHosts } from "./companyDestination";
import { USAGE_CONNECTION_FILE, usageConnection } from "./usageConnection";

/**
 * INF-10595's approved plan, part 2 (docs/usage-report.md, "The person's
 * reporting connection"): the reporting connection a person adds may send
 * over OTLP/gRPC as well as OTLP/HTTP, its kept headers applied inside
 * Secrets, its network class held on every send, its secure origin checked
 * against the computer's trusted list, and nothing sent to a host the
 * company setup already reaches. The collector is a real local gRPC server
 * decoding with the official protos, and Secrets the real controller over
 * disposable custody.
 */

const standIns: GrpcStandIn[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  useSystemRootsForTests();
  await Promise.all(standIns.splice(0).map((standIn) => standIn.close()));
});

let tls: CollectorTls;
beforeAll(() => {
  tls = collectorTlsFixture(scratchDir("infinitary-usage-connection-grpc-tls-"));
});

async function collector(options: Parameters<typeof grpcCollectorStandIn>[0] = {}) {
  const standIn = await grpcCollectorStandIn(options);
  standIns.push(standIn);
  return standIn;
}

const TOKEN = "glc_invented-grafana-cloud-token";

function setup(
  options: {
    resolve?: (hostname: string) => Promise<string[]>;
    company?: CompanyHosts;
    grpcMessageBytes?: number;
  } = {},
) {
  const secrets = integrationKeys();
  const file = join(scratchDir("usage-connection-grpc-"), USAGE_CONNECTION_FILE);
  const connection = usageConnection({
    file,
    keys: secrets.keys,
    ...(options.resolve ? { resolve: options.resolve } : {}),
    ...(options.grpcMessageBytes ? { grpcMessageBytes: options.grpcMessageBytes } : {}),
  });
  const usage = homeUsage(openInMemoryDatabase(), {
    appLimit: () => DEFAULT_COST_LIMIT,
    projectLimit: () => null,
    isTask: () => false,
    hearEvents: () => {},
    reportDestinations: () => connection.destinations(options.company),
  });
  return { secrets, file, connection, usage };
}

/** A Codex crewmate call as Pi reports it. */
const CODEX_CALL = {
  taskId: "task-1",
  accountId: "acct-codex",
  model: { provider: "openai-codex", id: "gpt-5.5" },
  usage: { input: 1200, output: 340, cost: 0.0123, costSource: "listed-prices" as const },
};

/** A Claude crewmate result as the normalizer reports it. */
const CLAUDE_CALL = {
  taskId: "task-1",
  accountId: "acct-claude",
  model: { provider: "anthropic-claude", id: "claude-opus-5-5" },
  usage: { input: 12, output: 900, cost: 0.41, costSource: "claude" as const },
};

const WITH_HEADER = [{ name: "Authorization", value: `Bearer ${TOKEN}` }];

/** Records one call of each, sends the report's batch, then what the connection holds. */
async function reportAndSend(
  { usage, connection }: ReturnType<typeof setup>,
  calls: readonly (typeof CODEX_CALL | typeof CLAUDE_CALL)[] = [CODEX_CALL],
) {
  for (const call of calls) usage.recordUsage(call);
  await usage.usageReporter.flush();
  await connection.stop();
}

function spanNames(received: GrpcReceived[]): string[] {
  return received
    .filter((call) => call.signal === "traces")
    .flatMap((call) => call.body.resourceSpans)
    .flatMap((resource: any) => resource.scopeSpans)
    .flatMap((scope: any) => scope.spans.map((span: any) => span.name));
}

function metricNames(received: GrpcReceived[]): string[] {
  return received
    .filter((call) => call.signal === "metrics")
    .flatMap((call) => call.body.resourceMetrics)
    .flatMap((resource: any) => resource.scopeMetrics)
    .flatMap((scope: any) => scope.metrics.map((metric: any) => metric.name));
}

/** A local port nothing listens on. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };
  await new Promise<void>((done) => server.close(() => done()));
  return port;
}

describe("the reporting connection over OTLP/gRPC", () => {
  it("saves the protocol with the address as the collector's origin, and an older window's save keeps it", async () => {
    const standIn = await collector();
    const { file, connection } = setup();
    expect(
      await connection.save({
        endpoint: `${standIn.origin}/v1/traces`,
        format: "standard",
        protocol: "grpc",
        headers: WITH_HEADER,
      }),
    ).toEqual({
      saved: true,
      view: {
        endpoint: standIn.origin,
        format: "standard",
        protocol: "grpc",
        headers: [{ name: "Authorization" }],
      },
    });
    const kept = JSON.parse(readFileSync(file, "utf8"));
    expect(kept.protocol).toBe("grpc");
    expect(readFileSync(file, "utf8")).not.toContain(TOKEN);

    // A window built before the choice sends no protocol: at the same address the saved one stays.
    await connection.save({
      endpoint: standIn.origin,
      format: "standard",
      headers: [{ name: "Authorization" }],
    });
    expect(connection.view()?.protocol).toBe("grpc");
    // At a new address it takes OTLP/HTTP, the only protocol such a window knows.
    await connection.save({ endpoint: "http://127.0.0.1:4318", format: "standard", headers: [] });
    expect(connection.view()).toEqual({
      endpoint: "http://127.0.0.1:4318",
      format: "standard",
      headers: [],
    });
  });

  it("sends each signal as one Export call with the kept header applied inside Secrets", async () => {
    const standIn = await collector();
    const ready = setup();
    await ready.connection.save({
      endpoint: standIn.origin,
      format: "standard",
      protocol: "grpc",
      headers: WITH_HEADER,
    });
    await reportAndSend(ready);

    expect(standIn.received.map((call) => call.signal).sort()).toEqual(["metrics", "traces"]);
    expect(standIn.calls).toBe(2);
    for (const call of standIn.received) {
      expect(call.metadata.authorization).toBe(`Bearer ${TOKEN}`);
      expect(call.timeoutMs).toBeGreaterThan(0);
      expect(call.timeoutMs).toBeLessThanOrEqual(10_000);
    }
    expect(metricNames(standIn.received)).toEqual(
      expect.arrayContaining(["gen_ai.client.token.usage", "infinitary.cost.usage"]),
    );
    expect(spanNames(standIn.received)).toEqual(["chat gpt-5.5"]);
    expect(ready.secrets.cards).toEqual([]);
    const { history } = await ready.secrets.keys.view();
    expect(history).toHaveLength(1);
    expect(JSON.stringify(history)).not.toContain(TOKEN);
    expect(ready.connection.refusal()).toBeUndefined();
  });

  it("sends without Secrets when it has no headers, in Claude Code's format with Claude's work from the ledger", async () => {
    const standIn = await collector();
    const ready = setup();
    await ready.connection.save({
      endpoint: standIn.origin,
      format: "claude-code",
      protocol: "grpc",
      headers: [],
    });
    await reportAndSend(ready, [CODEX_CALL, CLAUDE_CALL]);

    expect(standIn.received.map((call) => call.signal).sort()).toEqual(["logs", "metrics"]);
    for (const call of standIn.received) expect(call.metadata.authorization).toBeUndefined();
    const models = standIn.received
      .filter((call) => call.signal === "logs")
      .flatMap((call) => call.body.resourceLogs)
      .flatMap((resource: any) => resource.scopeLogs)
      .flatMap((scope: any) => scope.logRecords)
      .map(
        (record: any) =>
          record.attributes.find((attribute: any) => attribute.key === "model").value.stringValue,
      );
    expect(models.sort()).toEqual(["claude-opus-5-5", "gpt-5.5"]);
    expect((await ready.secrets.keys.view()).history).toEqual([]);
  });

  it("says a collector refused a batch, by its gRPC code, and never tries again", async () => {
    const standIn = await collector({ answer: () => ({ code: 16, details: "unauthenticated" }) });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ready = setup();
    await ready.connection.save({
      endpoint: standIn.origin,
      format: "standard",
      protocol: "grpc",
      headers: WITH_HEADER,
    });
    await reportAndSend(ready);

    expect(standIn.calls).toBe(2);
    expect(ready.connection.refusal()).toBe("refused");
    const host = new URL(standIn.origin).host;
    const lines = warn.mock.calls.map((call) => String(call[0])).sort();
    expect(lines).toEqual([
      `[usage report] ${host} refused a metrics batch (gRPC 16); dropped`,
      `[usage report] ${host} refused a traces batch (gRPC 16); dropped`,
    ]);
    expect(lines.join("\n")).not.toContain(TOKEN);
  });

  it("splits a batch past the collector's receive limit into Export calls it takes, under one Secrets use", async () => {
    // Ten minutes of turns, each its own resource entry; the collector takes
    // at most LIMIT bytes a call, as an OpenTelemetry Collector's
    // max_recv_msg_size_mib does, here small enough that the batch passes it.
    const LIMIT = 2_000;
    const TURNS = 12;
    const standIn = await collector({ receiveLimit: LIMIT });
    const ready = setup({ grpcMessageBytes: LIMIT });
    await ready.connection.save({
      endpoint: standIn.origin,
      format: "standard",
      protocol: "grpc",
      headers: WITH_HEADER,
    });
    for (let turn = 0; turn < TURNS; turn += 1) {
      ready.usage.recordUsage({ ...CODEX_CALL, taskId: `task-${turn}` });
      await ready.usage.usageReporter.flush();
    }
    await ready.connection.stop();

    expect(ready.connection.refusal()).toBeUndefined();
    expect(standIn.received.filter((call) => call.signal === "traces").length).toBeGreaterThan(1);
    for (const call of standIn.received) expect(call.bytes).toBeLessThanOrEqual(LIMIT);
    expect(spanNames(standIn.received)).toEqual(Array(TURNS).fill("chat gpt-5.5"));
    expect((await ready.secrets.keys.view()).history).toHaveLength(1);
  });

  it("says a collector that is not listening is unreachable, by host and gRPC code", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const origin = `http://127.0.0.1:${await closedPort()}`;
    const ready = setup();
    await ready.connection.save({
      endpoint: origin,
      format: "standard",
      protocol: "grpc",
      headers: [],
    });
    await reportAndSend(ready);

    expect(ready.connection.refusal()).toBe("unreachable");
    const host = new URL(origin).host;
    expect(warn.mock.calls.map((call) => String(call[0])).sort()).toEqual([
      `[usage report] ${host} unreachable for a metrics batch (unreachable, gRPC 14); dropped`,
      `[usage report] ${host} unreachable for a traces batch (unreachable, gRPC 14); dropped`,
    ]);
  });

  it("gives the later signals the failure of one a collector never answered, instead of calling again", async () => {
    const standIn = await collector({ silent: true });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ready = setup();
    await ready.connection.save({
      endpoint: standIn.origin,
      format: "standard",
      protocol: "grpc",
      headers: [],
    });
    await reportAndSend(ready);

    expect(standIn.calls).toBe(1);
    expect(ready.connection.refusal()).toBe("unreachable");
    const host = new URL(standIn.origin).host;
    expect(warn.mock.calls.map((call) => String(call[0])).sort()).toEqual([
      `[usage report] ${host} unreachable for a metrics batch (unreachable, gRPC 4); dropped`,
      `[usage report] ${host} unreachable for a traces batch (unreachable, gRPC 4); dropped`,
    ]);
  }, 30_000);

  it("reaches a named collector only at the address it checked, and nothing once the name points elsewhere", async () => {
    const standIn = await collector();
    const port = new URL(standIn.origin).port;
    let answer = ["127.0.0.1"];
    const ready = setup({ resolve: async () => answer });
    // collector.invalid resolves only through the connection's own resolver, so
    // a call that arrives went to the address the connection checked.
    await ready.connection.save({
      endpoint: `http://collector.invalid:${port}`,
      format: "standard",
      protocol: "grpc",
      headers: [],
    });
    await reportAndSend(ready);
    expect(standIn.received.map((call) => call.signal).sort()).toEqual(["metrics", "traces"]);

    vi.spyOn(console, "warn").mockImplementation(() => {});
    answer = ["203.0.113.7"];
    await reportAndSend(ready);
    expect(standIn.calls).toBe(2);
    expect(ready.connection.refusal()).toBe("unreachable");
  });

  it("connects for a connection saved on this computer only while every answer for its name is on this computer", async () => {
    // Bounded check, for a connection saved on this computer: every non-empty
    // set of answers drawn from this computer,
    // a private network and the public internet, this computer's first so a
    // channel that skipped the check would reach the collector through it.
    const standIn = await collector();
    const port = new URL(standIn.origin).port;
    const kinds = { local: "127.0.0.1", private: "10.0.0.5", public: "203.0.113.7" } as const;
    const names = Object.keys(kinds) as (keyof typeof kinds)[];
    const sets = [1, 2, 3, 4, 5, 6, 7].map((mask) => names.filter((_, bit) => mask & (1 << bit)));
    expect(sets).toHaveLength(7);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const set of sets) {
      let answer = ["127.0.0.1"];
      const ready = setup({ resolve: async () => answer });
      await ready.connection.save({
        endpoint: `http://collector.invalid:${port}`,
        format: "standard",
        protocol: "grpc",
        headers: [],
      });
      answer = set.map((kind) => kinds[kind]);
      const before = standIn.calls;
      ready.usage.recordUsage(CODEX_CALL);
      await ready.usage.usageReporter.flush();
      await ready.connection.stop();
      const allLocal = set.every((kind) => kind === "local");
      expect({ set, reached: standIn.calls > before }).toEqual({ set, reached: allLocal });
      expect({ set, refusal: ready.connection.refusal() }).toEqual({
        set,
        refusal: allLocal ? undefined : "unreachable",
      });
    }
  });

  it("reaches a secure collector the computer's trusted list vouches for, and names one it does not as not secure", async () => {
    const standIn = await collector({ tls: { cert: tls.serverCert, key: tls.serverKey } });
    useSystemRootsForTests(() => [tls.ca]);
    const trusted = setup();
    await trusted.connection.save({
      endpoint: standIn.origin,
      format: "standard",
      protocol: "grpc",
      headers: WITH_HEADER,
    });
    await reportAndSend(trusted);
    expect(standIn.received.map((call) => call.signal).sort()).toEqual(["metrics", "traces"]);
    expect(trusted.connection.refusal()).toBeUndefined();

    vi.spyOn(console, "warn").mockImplementation(() => {});
    useSystemRootsForTests(() => []);
    const untrusted = setup();
    await untrusted.connection.save({
      endpoint: standIn.origin,
      format: "standard",
      protocol: "grpc",
      headers: WITH_HEADER,
    });
    await reportAndSend(untrusted);
    expect(standIn.calls).toBe(2);
    expect(untrusted.connection.refusal()).toBe("secure-connection");
  });

  it("checks a named secure collector's certificate against its saved name while connecting to the checked address", async () => {
    // The certificate names collector.example.test alone, which resolves only
    // through the connection's own resolver, so a call that arrives was made
    // to the checked address with the name checked and sent as the authority.
    const named = collectorTlsFixture(
      scratchDir("infinitary-usage-connection-grpc-named-tls-"),
      "collector.example.test",
    );
    const standIn = await collector({ tls: { cert: named.serverCert, key: named.serverKey } });
    useSystemRootsForTests(() => [named.ca]);
    const ready = setup({ resolve: async () => ["127.0.0.1"] });
    const port = new URL(standIn.origin).port;
    await ready.connection.save({
      endpoint: `https://collector.example.test:${port}`,
      format: "standard",
      protocol: "grpc",
      headers: WITH_HEADER,
    });
    await reportAndSend(ready);
    expect(standIn.received.map((call) => call.signal).sort()).toEqual(["metrics", "traces"]);
    for (const call of standIn.received)
      expect(call.authority).toBe(`collector.example.test:${port}`);
    expect(ready.connection.refusal()).toBeUndefined();
  });

  it("sends nothing to a host the company setup already sends every model's work to", async () => {
    const standIn = await collector();
    const ready = setup({ company: { allWork: ["127.0.0.1"] } });
    await ready.connection.save({
      endpoint: standIn.origin,
      format: "standard",
      protocol: "grpc",
      headers: [],
    });
    await reportAndSend(ready);
    expect(standIn.calls).toBe(0);
  });
});

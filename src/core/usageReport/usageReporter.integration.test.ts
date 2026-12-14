import { writeFileSync } from "node:fs";
import {
  createServer as createHttpServer,
  type Server as HttpServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { createServer as createHttpsServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { TLSSocket } from "node:tls";
import { DEFAULT_COST_LIMIT } from "@shared/costLimit";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type CollectorTls, collectorTlsFixture } from "../../../tests/helpers/collectorTlsFixture";
import {
  decodeOtlp,
  type GrpcStandIn,
  grpcCollectorStandIn,
} from "../../../tests/helpers/otlpProto";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  companyReportingFrom,
  REFUSAL_LASTS_MS,
  resetRefusalsForTests,
} from "../claude/claudeReporting";
import { openInMemoryDatabase } from "../storage/db";
import { homeUsage } from "../storage/homeUsage";
import { useSystemRootsForTests } from "../trustedRoots";
import { companyDestination } from "./companyDestination";
import type { UsageReportProtocol } from "./usageReporter";

/**
 * INF-6710: the usage report reaches a company's secure collector as
 * Claude's own reports do, with the setup's certificate files or the
 * computer's trusted list, so every other provider's work arrives there too.
 * The collector is a real local HTTPS server on certificates OpenSSL made
 * for the run, under an authority no computer trusts.
 */

let tls: CollectorTls;
beforeAll(() => {
  tls = collectorTlsFixture(scratchDir("infinitary-usage-report-tls-"));
});

const servers: (Server | HttpServer)[] = [];
const grpcServers: GrpcStandIn[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  useSystemRootsForTests();
  resetRefusalsForTests();
  await Promise.all(grpcServers.splice(0).map((server) => server.close()));
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
});

/** One batch as the collector got it, and the name on the client certificate it came with. */
type Received = { path: string; headers: IncomingHttpHeaders; body: string; client?: string };

/**
 * The company's collector: a certificate its own authority signed and, with
 * `asks`, a connection only for a client certificate that authority signed.
 */
async function secureCollector(asks: boolean): Promise<{ url: string; received: Received[] }> {
  const received: Received[] = [];
  const server = createHttpsServer(
    {
      cert: tls.serverCert,
      key: tls.serverKey,
      ...(asks ? { ca: tls.ca, requestCert: true, rejectUnauthorized: true } : {}),
    },
    (req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const name = (req.socket as TLSSocket).getPeerCertificate().subject?.CN;
        received.push({
          path: req.url ?? "",
          headers: req.headers,
          body: Buffer.concat(chunks).toString("utf8"),
          ...(typeof name === "string" ? { client: name } : {}),
        });
        res.writeHead(200, { "content-type": "application/json" }).end("{}");
      });
    },
  );
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `https://127.0.0.1:${(server.address() as AddressInfo).port}`, received };
}

/** A Codex crewmate call recorded in the ledger and reported from it. */
async function reportCodexCall(keys: Record<string, string>): Promise<void> {
  await (await codexReporter(keys))();
}

/** One app run's usage report under this setup: each call records a Codex crewmate call and reports it. */
async function codexReporter(keys: Record<string, string>): Promise<() => Promise<void>> {
  const setup = companyReportingFrom({
    CLAUDE_CODE_ENABLE_TELEMETRY: "1",
    OTEL_METRICS_EXPORTER: "otlp",
    OTEL_LOGS_EXPORTER: "otlp",
    OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
    OTEL_EXPORTER_OTLP_HEADERS: "Authorization=Bearer%20company-secret-token",
    ...keys,
  });
  const source = companyDestination({
    env: () => ({}),
    managed: async () => undefined,
    costReportingAllowed: async () => true,
    read: async () => setup,
    email: async () => undefined,
  });
  await source.refresh();
  const usage = homeUsage(openInMemoryDatabase(), {
    appLimit: () => DEFAULT_COST_LIMIT,
    projectLimit: () => null,
    isTask: () => false,
    hearEvents: () => {},
    reportDestinations: source.destinations,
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

describe("the usage report to a company's secure collector", () => {
  it("reaches one on the company's own authority that takes only its client certificates", async () => {
    const collector = await secureCollector(true);
    await reportCodexCall({
      OTEL_EXPORTER_OTLP_ENDPOINT: collector.url,
      OTEL_EXPORTER_OTLP_CERTIFICATE: tls.caPath,
      OTEL_EXPORTER_OTLP_CLIENT_CERTIFICATE: tls.clientCertPath,
      OTEL_EXPORTER_OTLP_CLIENT_KEY: tls.clientKeyPath,
    });
    expect(collector.received.map((r) => r.path).sort()).toEqual(["/v1/logs", "/v1/metrics"]);
    expect(
      collector.received.map((r) => r.client),
      "every batch came with the developer's client certificate",
    ).toEqual(["dev@example.com", "dev@example.com"]);
    for (const batch of collector.received) {
      expect(batch.headers.authorization).toBe("Bearer company-secret-token");
      expect(batch.body).toContain('"stringValue":"openai-codex"');
    }
  });

  it("reaches one the computer's trusted list vouches for, with no certificate key in the setup", async () => {
    const collector = await secureCollector(false);
    useSystemRootsForTests(() => [tls.ca]);
    await reportCodexCall({ OTEL_EXPORTER_OTLP_ENDPOINT: collector.url });
    expect(collector.received.map((r) => r.path).sort()).toEqual(["/v1/logs", "/v1/metrics"]);
  });

  it("uses a certificate authority file renewed in place from the next batch", async () => {
    // A company renews its certificate files at the same paths, and the report keeps its
    // connections for the whole app run, so it must not go on sending the old file.
    const collector = await secureCollector(false);
    const renewed = join(scratchDir("infinitary-usage-report-renewal-"), "company-ca.pem");
    writeFileSync(renewed, collectorTlsFixture(scratchDir("infinitary-usage-report-old-tls-")).ca);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const report = await codexReporter({
      OTEL_EXPORTER_OTLP_ENDPOINT: collector.url,
      OTEL_EXPORTER_OTLP_CERTIFICATE: renewed,
    });
    await report();
    expect(collector.received, "the old authority does not vouch for the collector").toEqual([]);
    writeFileSync(renewed, tls.ca);
    await report();
    expect(collector.received.map((r) => r.path).sort()).toEqual(["/v1/logs", "/v1/metrics"]);
  });

  it("drops a batch to one it cannot trust, saying the connection could not be made secure", async () => {
    const collector = await secureCollector(false);
    useSystemRootsForTests(() => []);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await reportCodexCall({ OTEL_EXPORTER_OTLP_ENDPOINT: collector.url });
    expect(collector.received).toEqual([]);
    const host = new URL(collector.url).host;
    expect(warn.mock.calls.map((call) => String(call[0])).sort()).toEqual([
      `[usage report] ${host} unreachable for a logs batch (secure-connection); dropped`,
      `[usage report] ${host} unreachable for a metrics batch (secure-connection); dropped`,
    ]);
  });
});

/** Three calls of one batch: Codex, a custom API connection, and Claude's own client. */
const CALLS = [
  {
    taskId: "task-1",
    accountId: "acct-codex",
    model: { provider: "openai-codex", id: "gpt-5.5" },
    usage: { input: 1200, output: 340, cacheRead: 8000, cost: 0.0123, costSource: "listed-prices" },
  },
  {
    taskId: "task-1",
    accountId: "acct-custom",
    model: { provider: "custom-api", id: "qwen3-coder:30b" },
    usage: { input: 5400, output: 820, cost: 0.0041, costSource: "listed-prices" },
  },
  {
    taskId: "task-1",
    accountId: "acct-claude",
    model: { provider: "anthropic-claude", id: "claude-opus-5-5" },
    usage: { input: 12, output: 900, cacheRead: 40000, cost: 0.41, costSource: "claude" },
  },
] as const;

/** A company setup sending both signals over gRPC, and the app run reporting under it. */
async function grpcReporter(keys: Record<string, string>, now: () => number = Date.now) {
  const setup = companyReportingFrom({
    CLAUDE_CODE_ENABLE_TELEMETRY: "1",
    OTEL_METRICS_EXPORTER: "otlp",
    OTEL_LOGS_EXPORTER: "otlp",
    OTEL_EXPORTER_OTLP_PROTOCOL: "grpc",
    OTEL_EXPORTER_OTLP_HEADERS: "Authorization=Bearer%20company-secret-token",
    ...keys,
  });
  const source = companyDestination({
    env: () => ({}),
    managed: async () => undefined,
    costReportingAllowed: async () => true,
    read: async () => setup,
    email: async () => "dev@example.com",
    now,
  });
  await source.refresh();
  const usage = homeUsage(openInMemoryDatabase(), {
    appLimit: () => DEFAULT_COST_LIMIT,
    projectLimit: () => null,
    isTask: () => false,
    hearEvents: () => {},
    reportDestinations: source.destinations,
  });
  return {
    source,
    report: async () => {
      for (const call of CALLS) usage.recordUsage(structuredClone(call) as never);
      await usage.usageReporter.flush();
    },
  };
}

/** Each api_request event's provider, model and cost, as the collector stored it. */
function requests(server: GrpcStandIn) {
  return server.received
    .filter((call) => call.signal === "logs")
    .flatMap((call) => call.body.resourceLogs[0].scopeLogs[0].logRecords)
    .map((record: any) => {
      const fields = Object.fromEntries(
        record.attributes.map((kv: any) => [kv.key, Object.values(kv.value)[0]]),
      );
      return [fields.provider, fields.model, fields.cost_usd];
    });
}

describe("the usage report to a company's collector over OTLP/gRPC", () => {
  it("delivers every call but Claude's own client's, once, over plain HTTP/2", async () => {
    // INF-10595: custom connections' usage never reached a company gRPC collector.
    const collector = await grpcCollectorStandIn();
    grpcServers.push(collector);
    const { report } = await grpcReporter({
      OTEL_EXPORTER_OTLP_ENDPOINT: collector.origin.replace("http://", ""),
      OTEL_EXPORTER_OTLP_INSECURE: "true",
    });
    await report();
    expect(collector.calls).toBe(2);
    expect(collector.received.map((call) => call.signal).sort()).toEqual(["logs", "metrics"]);
    expect(requests(collector)).toEqual([
      ["openai-codex", "gpt-5.5", 0.0123],
      ["custom-api", "qwen3-coder:30b", 0.0041],
    ]);
    for (const call of collector.received)
      expect(call.metadata.authorization).toBe("Bearer company-secret-token");
  });

  it("reaches one that takes only its own authority's client certificates", async () => {
    const collector = await grpcCollectorStandIn({
      tls: { cert: tls.serverCert, key: tls.serverKey, ca: tls.ca },
    });
    grpcServers.push(collector);
    const { report } = await grpcReporter({
      OTEL_EXPORTER_OTLP_ENDPOINT: collector.origin,
      OTEL_EXPORTER_OTLP_CERTIFICATE: tls.caPath,
      OTEL_EXPORTER_OTLP_CLIENT_CERTIFICATE: tls.clientCertPath,
      OTEL_EXPORTER_OTLP_CLIENT_KEY: tls.clientKeyPath,
    });
    await report();
    expect(collector.received.map((call) => call.client)).toEqual([
      "dev@example.com",
      "dev@example.com",
    ]);
    expect(requests(collector).map(([provider]) => provider)).toEqual([
      "openai-codex",
      "custom-api",
    ]);
  });

  it("drops a batch sent without the client certificate, saying the connection was not secure", async () => {
    const collector = await grpcCollectorStandIn({
      tls: { cert: tls.serverCert, key: tls.serverKey, ca: tls.ca },
    });
    grpcServers.push(collector);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { report } = await grpcReporter({
      OTEL_EXPORTER_OTLP_ENDPOINT: collector.origin,
      OTEL_EXPORTER_OTLP_CERTIFICATE: tls.caPath,
    });
    await report();
    expect(collector.received).toEqual([]);
    const host = new URL(collector.origin).host;
    expect(warn.mock.calls.map((call) => String(call[0])).sort()).toEqual([
      `[usage report] ${host} unreachable for a logs batch (secure-connection, gRPC 14); dropped`,
      `[usage report] ${host} unreachable for a metrics batch (secure-connection, gRPC 14); dropped`,
    ]);
  });

  it("sends a refused batch once, logs its gRPC code, and warns once the refusals last", async () => {
    const collector = await grpcCollectorStandIn({ answer: () => ({ code: 16 }) });
    grpcServers.push(collector);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let at = Date.now();
    const { source, report } = await grpcReporter(
      { OTEL_EXPORTER_OTLP_ENDPOINT: collector.origin },
      () => at,
    );
    const host = new URL(collector.origin).host;
    await report();
    // No retry: one call per signal, so a batch is never delivered twice.
    expect(collector.calls).toBe(2);
    expect(warn.mock.calls.map((call) => String(call[0])).sort()).toEqual([
      `[usage report] ${host} refused a logs batch (gRPC 16); dropped`,
      `[usage report] ${host} refused a metrics batch (gRPC 16); dropped`,
    ]);
    expect(await source.reporting()).toEqual({ host });
    at += REFUSAL_LASTS_MS;
    await report();
    expect(collector.calls).toBe(4);
    expect(await source.reporting()).toEqual({ host, refusal: { host, reason: "refused" } });
  });
});

describe("each call reaches the company collector at most once, whatever protocols the setup names", () => {
  /**
   * Rule (INF-10595's plan): each call of another provider reaches the
   * company's collector at most once, and a call of Claude's own client never
   * goes through the report, since that client reports it there itself.
   * Bounded check: every batch of one to three calls from Codex, a custom API
   * and Claude's own client, under each of the nine ways a setup can send its
   * logs and metrics (http/json, http/protobuf or grpc each).
   */
  it("holds for every batch of up to three calls under every pair of protocols", async () => {
    const http: { signal: string; body: any }[] = [];
    const server = createHttpServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const signal = (req.url ?? "").split("/").at(-1) as "logs" | "metrics";
        const bytes = Buffer.concat(chunks);
        http.push({
          signal,
          body:
            req.headers["content-type"] === "application/x-protobuf"
              ? decodeOtlp(signal, bytes)
              : JSON.parse(bytes.toString("utf8")),
        });
        res.end("{}");
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const httpUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const grpc = await grpcCollectorStandIn();
    grpcServers.push(grpc);

    const providers = ["openai-codex", "custom-api", "anthropic-claude"] as const;
    const batches: (typeof providers)[number][][] = [];
    const grow = (batch: (typeof providers)[number][]) => {
      if (batch.length > 0) batches.push(batch);
      if (batch.length < 3) for (const provider of providers) grow([...batch, provider]);
    };
    grow([]);
    const protocols: UsageReportProtocol[] = ["http/json", "http/protobuf", "grpc"];
    let cases = 0;
    for (const logs of protocols)
      for (const metrics of protocols) {
        const keys: Record<string, string> = {
          CLAUDE_CODE_ENABLE_TELEMETRY: "1",
          OTEL_METRICS_EXPORTER: "otlp",
          OTEL_LOGS_EXPORTER: "otlp",
        };
        for (const [signal, protocol] of [
          ["LOGS", logs],
          ["METRICS", metrics],
        ] as const) {
          keys[`OTEL_EXPORTER_OTLP_${signal}_PROTOCOL`] = protocol;
          keys[`OTEL_EXPORTER_OTLP_${signal}_ENDPOINT`] =
            protocol === "grpc" ? grpc.origin : `${httpUrl}/v1/${signal.toLowerCase()}`;
        }
        const setup = companyReportingFrom(keys);
        const source = companyDestination({
          env: () => ({}),
          managed: async () => undefined,
          costReportingAllowed: async () => true,
          read: async () => setup,
          email: async () => undefined,
        });
        await source.refresh();
        const usage = homeUsage(openInMemoryDatabase(), {
          appLimit: () => DEFAULT_COST_LIMIT,
          projectLimit: () => null,
          isTask: () => false,
          hearEvents: () => {},
          reportDestinations: source.destinations,
        });
        for (const batch of batches) {
          http.length = 0;
          grpc.received.length = 0;
          // Each call names its own model, so the collector tells every call apart.
          for (const [at, provider] of batch.entries())
            usage.recordUsage({
              taskId: "task-1",
              accountId: `acct-${provider}`,
              model: { provider, id: `model-${at}` },
              usage: { input: 100 + at, output: 10, cost: 0.01, costSource: "listed-prices" },
            });
          await usage.usageReporter.flush();
          const arrived = [...http, ...grpc.received];
          const records = arrived
            .filter((entry) => entry.signal === "logs")
            .flatMap((entry) => entry.body.resourceLogs[0].scopeLogs[0].logRecords);
          const costPoints = arrived
            .filter((entry) => entry.signal === "metrics")
            .flatMap((entry) => entry.body.resourceMetrics[0].scopeMetrics[0].metrics)
            .filter((metric: any) => metric.name === "claude_code.cost.usage")
            .flatMap((metric: any) => metric.sum.dataPoints);
          const modelOf = (item: any) =>
            item.attributes.find((kv: any) => kv.key === "model")?.value.stringValue;
          batch.forEach((provider, at) => {
            const expected = provider === "anthropic-claude" ? 0 : 1;
            const where = `${logs}/${metrics} ${batch.join(",")} call ${at}`;
            expect(
              records.filter((r: any) => modelOf(r) === `model-${at}`),
              where,
            ).toHaveLength(expected);
            expect(
              costPoints.filter((p: any) => modelOf(p) === `model-${at}`),
              where,
            ).toHaveLength(expected);
          });
          cases += 1;
        }
      }
    expect(cases).toBe(9 * 39);
  });
});

import { writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { decodeOtlp } from "./otlpProto";
import { scratchDir } from "./scratchDirs";

/**
 * A managed collector stand-in for the organization's signals
 * (docs/usage-report.md, docs/audit-stream.md): a real local HTTP server
 * that keeps every OTLP batch it takes, JSON or protobuf, and the managed
 * Claude Code settings file that names it, as an administrator's would.
 */

export type Arrived = { path: string; body: unknown; protobuf?: true };
export type Collector = {
  url: string;
  port: number;
  arrived: Arrived[];
  /** The status every send gets, unless `refuse` names the body as one this collector never takes. */
  answer: { status: number; refuse?: (body: string) => boolean };
  down(): Promise<void>;
  up(): Promise<void>;
};

const servers: Server[] = [];

/** Ends every collector a test started. */
export async function closeCollectors(): Promise<void> {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise((resolve) => {
          server.closeAllConnections();
          server.close(resolve);
        }),
    ),
  );
}

export async function collector(port = 0): Promise<Collector> {
  const arrived: Arrived[] = [];
  const answer: Collector["answer"] = { status: 200 };
  let server: Server | undefined;
  const up = async () => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const bytes = Buffer.concat(chunks);
        const path = request.url ?? "";
        if (request.headers["content-type"] === "application/x-protobuf") {
          const signal = path.replace(/^\/v1\//, "") as "logs" | "metrics" | "traces";
          arrived.push({ path, body: decodeOtlp(signal, bytes), protobuf: true });
          response.writeHead(answer.status, { "content-type": "application/x-protobuf" }).end();
          return;
        }
        const text = bytes.toString("utf8");
        if (answer.refuse?.(text)) {
          response.writeHead(400, { "content-type": "application/json" }).end("{}");
          return;
        }
        arrived.push({ path, body: JSON.parse(text) });
        response.writeHead(answer.status, { "content-type": "application/json" }).end("{}");
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server?.listen(port, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  };
  const down = () =>
    new Promise<void>((resolve) => {
      if (!server) return resolve();
      server.closeAllConnections();
      server.close(() => resolve());
      server = undefined;
    });
  await up();
  return {
    get url() {
      return `http://127.0.0.1:${port}`;
    },
    get port() {
      return port;
    },
    arrived,
    answer,
    down,
    up,
  };
}

/** A managed Claude Code settings file naming the collector, as an administrator's would. */
export function managedSettings(url: string, extra: Record<string, string> = {}): string {
  const path = join(scratchDir("managed-settings-"), "managed-settings.json");
  writeFileSync(
    path,
    JSON.stringify({
      env: {
        CLAUDE_CODE_ENABLE_TELEMETRY: "1",
        OTEL_LOGS_EXPORTER: "otlp",
        OTEL_METRICS_EXPORTER: "otlp",
        OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
        OTEL_EXPORTER_OTLP_ENDPOINT: url,
        OTEL_EXPORTER_OTLP_HEADERS: "x-org-token=org-collector-token",
        ...extra,
      },
    }),
  );
  return path;
}

type OtlpValue = { stringValue?: string; intValue?: string; boolValue?: boolean };
export type OtlpAttribute = { key: string; value: OtlpValue };
const readValue = (value: OtlpValue) => value.stringValue ?? value.intValue ?? value.boolValue;
export const attributesOf = (list: OtlpAttribute[]) =>
  Object.fromEntries(list.map((a) => [a.key, readValue(a.value)]));

/** Every log record that arrived, with its body's name and its attributes read flat. */
export function records(arrived: readonly Arrived[]): Record<string, unknown>[] {
  return arrived.flatMap((batch) =>
    (
      (
        batch.body as {
          resourceLogs?: {
            scopeLogs: {
              logRecords: { body: { stringValue: string }; attributes: OtlpAttribute[] }[];
            }[];
          }[];
        }
      ).resourceLogs ?? []
    ).flatMap((r) =>
      r.scopeLogs.flatMap((s) =>
        s.logRecords.map((l) => ({ name: l.body.stringValue, ...attributesOf(l.attributes) })),
      ),
    ),
  );
}

export async function until(done: () => boolean, what: string): Promise<void> {
  for (let tries = 0; tries < 400; tries++) {
    if (done()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`never: ${what}`);
}

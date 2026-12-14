import { join } from "node:path";
import {
  type Metadata,
  Server,
  ServerCredentials,
  type ServerUnaryCall,
  type sendUnaryData,
} from "@grpc/grpc-js";
import protobuf from "protobufjs";

/**
 * OTLP's messages read by an implementation the app does not ship:
 * protobufjs over the official opentelemetry-proto files (v1.9.0, kept under
 * tests/fixtures/opentelemetry-proto with their license), so a test of the
 * app's own encoder decodes its bytes independently of it.
 */

type Signal = "logs" | "metrics" | "traces";

const ROOT = join(import.meta.dirname, "..", "fixtures", "opentelemetry-proto");

const REQUEST: Record<Signal, string> = {
  logs: "opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest",
  metrics: "opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest",
  traces: "opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest",
};

const SERVICE: Record<Signal, string> = {
  logs: "/opentelemetry.proto.collector.logs.v1.LogsService/Export",
  metrics: "/opentelemetry.proto.collector.metrics.v1.MetricsService/Export",
  traces: "/opentelemetry.proto.collector.trace.v1.TraceService/Export",
};

let root: protobuf.Root | undefined;

function otlpRoot(): protobuf.Root {
  if (root) return root;
  const loaded = new protobuf.Root();
  loaded.resolvePath = (_origin, target) => join(ROOT, target);
  loaded.loadSync(
    [
      "opentelemetry/proto/collector/logs/v1/logs_service.proto",
      "opentelemetry/proto/collector/metrics/v1/metrics_service.proto",
      "opentelemetry/proto/collector/trace/v1/trace_service.proto",
    ],
    { keepCase: false },
  );
  root = loaded;
  return loaded;
}

/** OTLP's JSON mapping writes ids as hex where protobufjs gives bytes. */
const HEX_FIELDS = new Set(["traceId", "spanId", "parentSpanId"]);

function hexIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(hexIds);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [
      key,
      HEX_FIELDS.has(key) && typeof inner === "string"
        ? Buffer.from(inner, "base64").toString("hex")
        : hexIds(inner),
    ]),
  );
}

/**
 * One Export request's bytes as OTLP's JSON mapping writes the same
 * message: 64-bit integers as decimal strings, enums as numbers, ids as hex,
 * unset fields left out.
 */
export function decodeOtlp(signal: Signal, bytes: Uint8Array): any {
  const type = otlpRoot().lookupType(REQUEST[signal]);
  const message = type.decode(bytes);
  return hexIds(type.toObject(message, { longs: String, enums: Number, bytes: String }));
}

function clientOf(call: ServerUnaryCall<Buffer, Buffer>): { client?: string } {
  const name = call.getAuthContext()?.sslPeerCertificate?.subject?.CN;
  return typeof name === "string" ? { client: name } : {};
}

/** One Export call as the stand-in collector took it. */
export type GrpcReceived = {
  signal: Signal;
  metadata: Record<string, unknown>;
  /** How long the caller gave the call, from its grpc-timeout, in milliseconds. */
  timeoutMs: number;
  /** The name on the client certificate the call came with, over mTLS. */
  client?: string;
  /** The `:authority` the call named. */
  authority: string;
  /** The Export request's size in bytes, as it arrived. */
  bytes: number;
  body: any;
};

export type GrpcStandIn = {
  /** The collector's origin, as a setup names a gRPC address. */
  origin: string;
  received: GrpcReceived[];
  /** Every call that arrived, taken or not, so a retry would show. */
  calls: number;
  close(): Promise<void>;
};

/**
 * A company's OTLP/gRPC collector: grpc-js serving the three Export services,
 * decoding each request with `decodeOtlp`. `answer` gives each call's gRPC
 * status (0 takes it); `tls` serves over TLS, asking for a client certificate
 * the same authority signed when `ca` is given. `receiveLimit` is the
 * largest request it takes, as a collector's own setting is, refusing a
 * larger one with RESOURCE_EXHAUSTED before it counts as a call; `silent`
 * answers no call, as a collector that hangs.
 */
export async function grpcCollectorStandIn(
  options: {
    answer?: () => { code: number; details?: string };
    tls?: { cert: string; key: string; ca?: string };
    receiveLimit?: number;
    silent?: boolean;
  } = {},
): Promise<GrpcStandIn> {
  const received: GrpcReceived[] = [];
  const server = new Server(
    options.receiveLimit ? { "grpc.max_receive_message_length": options.receiveLimit } : {},
  );
  const standIn: GrpcStandIn = {
    origin: "",
    received,
    calls: 0,
    close: () =>
      new Promise((resolve) => {
        if (options.silent) {
          server.forceShutdown();
          resolve();
        } else server.tryShutdown(() => resolve());
      }),
  };
  const identity = (bytes: Buffer) => bytes;
  for (const signal of ["logs", "metrics", "traces"] as const) {
    server.register(
      SERVICE[signal],
      (call: ServerUnaryCall<Buffer, Buffer>, reply: sendUnaryData<Buffer>) => {
        standIn.calls += 1;
        if (options.silent) return;
        const status = options.answer?.() ?? { code: 0 };
        if (status.code !== 0) {
          reply({ code: status.code, details: status.details ?? "refused" });
          return;
        }
        received.push({
          signal,
          metadata: (call.metadata as Metadata).getMap(),
          timeoutMs: Number(call.getDeadline()) - Date.now(),
          ...clientOf(call),
          authority: call.getHost(),
          bytes: call.request.length,
          body: decodeOtlp(signal, call.request),
        });
        reply(null, Buffer.alloc(0));
      },
      identity,
      identity,
      "unary",
    );
  }
  const credentials = options.tls
    ? ServerCredentials.createSsl(
        options.tls.ca ? Buffer.from(options.tls.ca) : null,
        [{ cert_chain: Buffer.from(options.tls.cert), private_key: Buffer.from(options.tls.key) }],
        Boolean(options.tls.ca),
      )
    : ServerCredentials.createInsecure();
  const port = await new Promise<number>((resolve, reject) =>
    server.bindAsync("127.0.0.1:0", credentials, (error, bound) =>
      error ? reject(error) : resolve(bound),
    ),
  );
  standIn.origin = `${options.tls ? "https" : "http"}://127.0.0.1:${port}`;
  return standIn;
}

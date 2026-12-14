import { createRequire } from "node:module";
import { isIP } from "node:net";
import type { SecureContext } from "node:tls";
import type * as GrpcJs from "@grpc/grpc-js";
import type { UsageReportingRefusalReason } from "@shared/usage";

/**
 * OTLP over gRPC to one collector address, for Claude's forward and the
 * usage report alike (docs/usage-report.md, "Sending"): unary Export calls
 * carrying protobuf bytes someone else wrote, on a channel the caller keeps
 * between batches or makes for one send.
 */

export type GrpcSignal = "logs" | "metrics" | "traces";

const EXPORT: Record<GrpcSignal, string> = {
  logs: "/opentelemetry.proto.collector.logs.v1.LogsService/Export",
  metrics: "/opentelemetry.proto.collector.metrics.v1.MetricsService/Export",
  traces: "/opentelemetry.proto.collector.trace.v1.TraceService/Export",
};

let grpcJs: typeof GrpcJs | undefined;

/**
 * grpc-js loads at the first gRPC channel, never at start: only a company
 * setup or a reporting connection over gRPC uses it (docs/architecture.md,
 * "Loading the main code").
 */
function loadGrpcJs(): typeof GrpcJs {
  grpcJs ??= createRequire(import.meta.url)("@grpc/grpc-js") as typeof GrpcJs;
  return grpcJs;
}

/**
 * How long a kept channel stays connected with nothing to send. grpc-js
 * leaves an idle channel's connection unreferenced, so it never holds the
 * app open.
 */
const IDLE_MS = 30_000;

/**
 * Headers HTTP/2 forbids or gRPC sets itself: a setup's header of one of
 * these names would break the call, so it is left out.
 */
const NOT_METADATA = new Set([
  "connection",
  "keep-alive",
  "proxy-connection",
  "transfer-encoding",
  "upgrade",
  "host",
  "te",
  "content-type",
  "content-length",
  "user-agent",
]);

/**
 * The call's gRPC status code, whether the collector sent it or grpc-js made
 * it up because no answer came (`answered` false), and why a batch was not
 * taken.
 */
export type GrpcAnswer = {
  code: number;
  answered: boolean;
  failure?: UsageReportingRefusalReason;
};

/** The certificate and TLS words in what Node and OpenSSL say when a secure connection fails. */
const SECURE_WORDS = /certificate|altnames|\bSSL\b|\bTLS|tlsv1/i;

/**
 * Why a call the collector never answered failed. grpc-js keeps only the
 * connection error's message ("No connection established. Last error: …"),
 * never its code, so a secure address's failure is read from Node's and
 * OpenSSL's own words for a certificate or handshake failure.
 */
function unansweredFailure(
  secure: boolean,
  error: GrpcJs.ServiceError,
): UsageReportingRefusalReason {
  return secure && SECURE_WORDS.test(error.details ?? "") ? "secure-connection" : "unreachable";
}

export type GrpcCollector = {
  send(
    signal: GrpcSignal,
    body: Buffer,
    headers: Record<string, string>,
    timeoutMs: number,
  ): Promise<GrpcAnswer>;
  /** Closes the channel; a call in flight finishes. */
  close(): void;
};

/**
 * One collector's channel. `origin` is an http or https origin; a secure one
 * is reached with `secureContext`, the setup's certificate files or else the
 * computer's trusted list. Nothing is retried, so a batch is never delivered
 * twice. `note` hears each header left out, by name, once per channel;
 * header values never reach it. `pinned` names the only addresses the
 * channel connects to, already checked, for an address whose network class
 * is held on every send (the person's reporting connection): grpc-js then
 * resolves no name of its own and follows no proxy, while the certificate is
 * still checked against the origin's name and `:authority` still names it.
 */
export function grpcCollector(
  origin: string,
  secureContext: SecureContext | undefined,
  note: (line: string) => void,
  pinned?: readonly string[],
): GrpcCollector {
  const url = new URL(origin);
  const secure = url.protocol === "https:";
  const port = url.port || (secure ? "443" : "80");
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  let client: GrpcJs.Client | undefined;
  const channel = (): GrpcJs.Client => {
    if (client) return client;
    const { Client, credentials } = loadGrpcJs();
    client = new Client(
      pinned ? pinnedTarget(pinned, port) : `${url.hostname}:${port}`,
      secure && secureContext
        ? credentials.createFromSecureContext(secureContext)
        : secure
          ? credentials.createSsl()
          : credentials.createInsecure(),
      {
        "grpc.primary_user_agent": "infinitary",
        "grpc.client_idle_timeout_ms": IDLE_MS,
        "grpc.enable_retries": 0,
        // An unclosed channel stays in grpc-js's process-wide channelz list
        // unless channelz is off; a replaced channel is never closed, and
        // the app reads no channelz.
        "grpc.enable_channelz": 0,
        ...(pinned
          ? {
              "grpc.default_authority": url.host,
              "grpc.enable_http_proxy": 0,
              ...(isIP(hostname) ? {} : { "grpc.ssl_target_name_override": hostname }),
            }
          : {}),
      },
    );
    return client;
  };
  const noted = new Set<string>();
  const leftOut = (name: string) => {
    if (noted.has(name)) return;
    noted.add(name);
    // i18n-exempt: a log line, never shown to a person
    note(`the reporting setup's ${name} header cannot go over gRPC; sending without it`);
  };
  const metadataOf = (headers: Record<string, string>): GrpcJs.Metadata => {
    const metadata = new (loadGrpcJs().Metadata)();
    for (const [given, value] of Object.entries(headers)) {
      const name = given.toLowerCase();
      if (NOT_METADATA.has(name) || name.startsWith("grpc-") || name.startsWith(":")) {
        leftOut(name);
        continue;
      }
      try {
        metadata.add(name, value);
      } catch {
        // grpc-js refuses a name or value gRPC metadata cannot carry, such as
        // a byte outside printable ASCII or a "-bin" name with text.
        leftOut(name);
      }
    }
    return metadata;
  };
  return {
    send: (signal, body, headers, timeoutMs) =>
      new Promise((resolve) => {
        const identity = (bytes: Buffer) => bytes;
        // Response headers mean the collector, or a proxy before it, answered.
        // grpc-js takes grpc-status and grpc-message out of the status's
        // metadata, so a status sent after headers can come with none.
        let headersCame = false;
        const call = channel().makeUnaryRequest(
          EXPORT[signal],
          identity,
          identity,
          body,
          metadataOf(headers),
          { deadline: Date.now() + timeoutMs },
          (error) => {
            if (!error) return resolve({ code: 0, answered: true });
            // A trailers-only status carries its response metadata; a status
            // grpc-js made up because no answer came has none.
            const answered = headersCame || Object.keys(error.metadata?.getMap() ?? {}).length > 0;
            resolve(
              answered
                ? { code: error.code, answered, failure: "refused" }
                : { code: error.code, answered, failure: unansweredFailure(secure, error) },
            );
          },
        );
        call.on("metadata", () => {
          headersCame = true;
        });
      }),
    close: () => {
      client?.close();
      client = undefined;
    },
  };
}

/**
 * grpc-js's target for fixed addresses: its `ipv4:` and `ipv6:` schemes take
 * a list of one family, so the first address's family is kept.
 */
function pinnedTarget(addresses: readonly string[], port: string): string {
  const family = isIP(addresses[0] ?? "");
  const kept = addresses.filter((address) => isIP(address) === family);
  return family === 6
    ? `ipv6:${kept.map((address) => `[${address}]:${port}`).join(",")}`
    : `ipv4:${kept.map((address) => `${address}:${port}`).join(",")}`;
}

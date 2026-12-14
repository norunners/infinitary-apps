import { statSync } from "node:fs";
import type { Agent } from "node:http";
import { resolve as resolvePath } from "node:path";
import type { UsageReportingRefusalReason } from "@shared/usage";
import {
  type CertificateFiles,
  collectorAgent,
  collectorChannel,
  postOtlpHttp,
  type ReportingProtocol,
} from "../claude/claudeReporting";
import type { GrpcCollector } from "../claude/otlpGrpc";
import { otlpProtobuf } from "./otlpProtobuf";
import type { OtlpSignal } from "./usageReportFormats";

/** A signal's time limit when its source names none. */
export const SEND_TIMEOUT_MS = 10_000;

/** Where and how one signal goes (`UsageReportDestination`'s fields for it). */
export type CollectorSignal = {
  /** The full OTLP/HTTP URL, or the collector's origin for gRPC. */
  url: string;
  protocol?: ReportingProtocol;
  timeoutMs?: number;
  certificates?: CertificateFiles;
  headers: Record<string, string>;
};

/** A collector's answer to one batch: nothing failed, or why not, with its status for a log line. */
export type CollectorAnswer = {
  failure?: UsageReportingRefusalReason;
  /** `HTTP 413` or `gRPC 14`, never a header value. */
  status: string;
  protocol: ReportingProtocol;
};

/**
 * Each destination signal's kept connections, made again when its address,
 * a certificate file's path or that file's last change moves, so a
 * certificate renewed in place is sent from the next batch, while a file
 * is read, and a file that cannot be read is logged, once per change
 * rather than per batch. The usage report and the managed setup's kept
 * batches each hold one, and send through `send`.
 */
export class CollectorConnections {
  private readonly agents = new Map<string, { made: string; kept: Agent }>();
  private readonly channels = new Map<string, { made: string; kept: GrpcCollector }>();

  constructor(private readonly log: (line: string) => void) {}

  /**
   * One signal's OTLP JSON body in the protocol its source names: OTLP/HTTP
   * with JSON (the default) or protobuf, or one OTLP/gRPC Export call
   * carrying the same protobuf message. `id` is stable while the
   * destination is. A body the protobuf table cannot write throws.
   */
  async send(
    id: string,
    to: CollectorSignal,
    signal: OtlpSignal,
    body: unknown,
  ): Promise<CollectorAnswer> {
    const protocol = to.protocol ?? "http/json";
    const timeoutMs = to.timeoutMs ?? SEND_TIMEOUT_MS;
    if (protocol === "grpc") {
      const answer = await this.kept(this.channels, id, to, collectorChannel).send(
        signal,
        otlpProtobuf(signal, body),
        to.headers,
        timeoutMs,
      );
      return {
        ...(answer.failure ? { failure: answer.failure } : {}),
        status: `gRPC ${answer.code}`,
        protocol,
      };
    }
    const protobuf = protocol === "http/protobuf";
    const answer = await postOtlpHttp(
      to.url,
      this.kept(this.agents, id, to, collectorAgent),
      protobuf ? otlpProtobuf(signal, body) : Buffer.from(JSON.stringify(body)),
      protobuf ? "application/x-protobuf" : "application/json",
      to.headers,
      timeoutMs,
    );
    return {
      ...(answer.failure ? { failure: answer.failure } : {}),
      status: `HTTP ${answer.status}`,
      protocol,
    };
  }

  private kept<T>(
    connections: Map<string, { made: string; kept: T }>,
    id: string,
    to: CollectorSignal,
    make: (
      url: string,
      files: CertificateFiles | undefined,
      cwd: string,
      note: (line: string) => void,
    ) => T,
  ): T {
    const files = to.certificates;
    // A relative certificate path resolves against the folder the app runs in.
    const cwd = process.cwd();
    const made = JSON.stringify([to.url, files ?? null, changedAt(files, cwd)]);
    const held = connections.get(id);
    if (held?.made === made) return held.kept;
    // The replaced connections are left to close once idle, not destroyed:
    // a batch still in flight on one finishes.
    const kept = make(to.url, files, cwd, (line) => this.log(`${hostOf(to.url)}: ${line}`));
    connections.set(id, { made, kept });
    return kept;
  }
}

/** When each named certificate file last changed, or null for one that is not named or cannot be read. */
function changedAt(files: CertificateFiles | undefined, cwd: string): (number | null)[] {
  return [files?.ca, files?.cert, files?.key].map((path) => {
    if (!path) return null;
    try {
      return statSync(resolvePath(cwd, path)).mtimeMs;
    } catch {
      return null;
    }
  });
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "unreadable";
  }
}

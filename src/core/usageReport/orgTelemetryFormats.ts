import type { UsageWorkKind } from "@shared/usage";
import {
  type OtlpBodies,
  otlpAttributes,
  otlpNanos,
  otlpResource,
  type UsageRole,
} from "./usageReportFormats";

const SCOPE = { name: "infinitary.org-telemetry", version: "1" };

/** OTLP's severity number for ERROR. */
const SEVERITY_ERROR = 17;

/**
 * One error a computer heard (docs/usage-report.md, "Errors"): a failed
 * turn of a session it ran, a task that ended failed, a process of the
 * app's own that crashed, or kept batches it had to drop.
 */
export type OrgError = {
  source: "turn" | "task" | "process" | "report";
  /** What went wrong, in a word a collector groups by, such as `signed_out` or `process_gone`. */
  kind: string;
  at?: number;
  role?: UsageRole;
  workKind?: UsageWorkKind | null;
  /** The task's id, and its key where this computer keeps the task's record. */
  task?: { id: string; key?: string };
  /** The session's harness (`SessionFactory.backend`): pi, claude or antigravity. */
  harness?: string;
  provider?: string;
  model?: string;
  /** The error's own words; sent only where the setup's tool-details switch allows. */
  message?: string;
  process?: { type: string; reason?: string; name?: string; exitCode?: number };
  droppedCount?: number;
};

/** Which computer sends, as each error and heartbeat names it. */
export type OrgComputer = {
  kind: "home" | "work";
  /** The computer's own name (`host.name`). */
  name: string;
  /** The account the app runs under on it (`user.name`). */
  account: string;
};

function computerLabels(computer: OrgComputer): Record<string, string | undefined> {
  return {
    "infinitary.computer": computer.kind,
    "host.name": computer.name || undefined,
    "user.name": computer.account || undefined,
  };
}

/**
 * The errors as `infinitary.error` log events, in Claude Code's own event
 * shape (a body naming the event, `event.name` and `event.timestamp`), so a
 * collector reading Claude Code's events reads these beside them.
 */
export function orgErrorBodies(
  errors: readonly OrgError[],
  options: {
    resource: Record<string, string>;
    person: Record<string, string>;
    computer: OrgComputer;
    withMessage: boolean;
    message: (text: string) => string;
  },
): OtlpBodies {
  if (errors.length === 0) return {};
  const logRecords = errors.map((error) => {
    const at = error.at ?? Date.now();
    return {
      timeUnixNano: otlpNanos(at),
      observedTimeUnixNano: otlpNanos(at),
      severityNumber: SEVERITY_ERROR,
      severityText: "ERROR",
      body: { stringValue: "infinitary.error" },
      attributes: otlpAttributes({
        ...options.person,
        "event.name": "error",
        "event.timestamp": new Date(at).toISOString(),
        ...computerLabels(options.computer),
        "error.source": error.source,
        "error.kind": error.kind,
        "infinitary.role": error.role,
        "infinitary.work_kind": error.workKind,
        "infinitary.task.id": error.task?.id,
        "infinitary.task.key": error.task?.key,
        "infinitary.harness": error.harness,
        provider: error.provider,
        model: error.model,
        "process.type": error.process?.type,
        "process.name": error.process?.name,
        "process.reason": error.process?.reason,
        "process.exit_code": error.process?.exitCode,
        dropped_count: error.droppedCount,
        ...(options.withMessage && error.message
          ? { message: options.message(error.message) }
          : {}),
      }),
    };
  });
  return {
    logs: {
      resourceLogs: [
        {
          resource: otlpResource(options.resource),
          scopeLogs: [{ scope: SCOPE, logRecords }],
        },
      ],
    },
  };
}

/**
 * The heartbeat as two gauges: `infinitary.heartbeat`, always 1, carrying
 * the app's version, the policy's digest and the switches it turns on, and
 * `infinitary.report.waiting`, the batches kept for the collector.
 */
export function orgHeartbeatBodies(options: {
  at: number;
  resource: Record<string, string>;
  person: Record<string, string>;
  computer: OrgComputer;
  version: string;
  policyDigest: string;
  switchesOn: readonly string[];
  waiting: number;
}): OtlpBodies {
  const labels = {
    ...options.person,
    ...computerLabels(options.computer),
    "infinitary.version": options.version,
  };
  const point = (value: number, extra: Record<string, string> = {}) => ({
    attributes: otlpAttributes({ ...labels, ...extra }),
    timeUnixNano: otlpNanos(options.at),
    asInt: String(value),
  });
  return {
    metrics: {
      resourceMetrics: [
        {
          resource: otlpResource(options.resource),
          scopeMetrics: [
            {
              scope: SCOPE,
              metrics: [
                {
                  name: "infinitary.heartbeat",
                  unit: "1",
                  // i18n-exempt: a metric description, stored by a collector
                  description: "Infinitary is running on this computer",
                  gauge: {
                    dataPoints: [
                      point(1, {
                        "infinitary.policy.digest": options.policyDigest,
                        "infinitary.policy.on": options.switchesOn.join(","),
                      }),
                    ],
                  },
                },
                {
                  name: "infinitary.report.waiting",
                  unit: "{batch}",
                  // i18n-exempt: a metric description, stored by a collector
                  description: "Batches kept on this computer for the collector",
                  gauge: { dataPoints: [point(options.waiting)] },
                },
              ],
            },
          ],
        },
      ],
    },
  };
}

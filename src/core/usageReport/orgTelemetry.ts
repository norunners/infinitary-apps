import { createHash, randomUUID } from "node:crypto";
import { hostname, userInfo } from "node:os";
import { join } from "node:path";
import {
  AUDIT_COMMAND_MAX,
  AUDIT_FILE_MAX,
  AUDIT_URL_MAX,
  type AuditBody,
  type AuditEvent,
} from "@shared/auditEvents";
import { isAuthFailureMessage, isOutOfCreditsRefusal } from "@shared/authFailure";
import type { FmEvent } from "@shared/events";
import { MANAGED_POLICY_KEYS, type ManagedPolicy, POLICY_KEY_RULES } from "@shared/managedPolicy";
import { cutText } from "@shared/textCut";
import type { UsageReporting, UsageReportingRefusalReason, UsageWorkKind } from "@shared/usage";
import { REFUSAL_LASTS_MS, truthy } from "../claude/claudeReporting";
import type { ProcessGone } from "../host";
import { redactObserveText } from "../observe/redact";
import type { ModelSession, SessionFactories, SessionFactory } from "../session/session";
import { type AuditRecord, orgAuditBodies } from "./auditFormats";
import { type CollectorAnswer, CollectorConnections, hostOf } from "./collectorConnections";
import { ManagedSpool, type SpoolAnswer } from "./managedSpool";
import {
  type OrgComputer,
  type OrgError,
  orgErrorBodies,
  orgHeartbeatBodies,
} from "./orgTelemetryFormats";
import { OtlpTableError } from "./otlpProtobuf";
import type { UsageReportDestination } from "./usageReporter";
import type { OtlpSignal, UsageRole } from "./usageReportFormats";

/** The spool's folder in a computer's data folder. */
export const ORG_SPOOL_DIR = "usage-report-kept";

/** A heartbeat goes at start and this often after. */
const HEARTBEAT_MS = 5 * 60 * 1000;

/** Errors heard within this long go in one batch, as the usage report batches its rows. */
const ERROR_BATCH_MS = 5_000;

/**
 * After passes that did not get through, in a row, the next waits this
 * long, the last for every pass after: a collector back from an outage
 * gets what waited within five minutes, and one that stays away is asked
 * no more often than that.
 */
const RETRY_DELAYS_MS = [30_000, 60_000, 120_000, 240_000, 300_000];

/**
 * The ends of a process that count as a crash. A process the app stops
 * itself (each task command's utility process once it answers, a disk probe,
 * a keychain helper past its time) ends `killed`, and a finished one
 * `clean-exit`: neither is a crash.
 */
const CRASH_REASONS: ReadonlySet<string> = new Set([
  "crashed",
  "oom",
  "abnormal-exit",
  "launch-failed",
  "integrity-failure",
  "memory-eviction",
]);

/** The longest error message sent, after keys are hidden. */
const ERROR_MESSAGE_MAX = 1_000;

/**
 * The administrator's managed Claude Code reporting setup as the owner sends
 * to it: the report's destination, and whether its tool-details switch
 * (`OTEL_LOG_TOOL_DETAILS`) lets an error's message go, as it lets Claude's
 * own client send a tool's details.
 */
export type ManagedTarget = UsageReportDestination & { toolDetails: boolean };

export type OrgTelemetryOptions = {
  /** This computer's data folder: the spool is kept in a folder of its own inside it. */
  dataDir: string;
  version: string;
  /** Which computer this is, as the heartbeat and each error say. */
  computer: "home" | "work";
  /** The managed setup's destination as last read, or null where there is none. */
  managed(): ManagedTarget | null;
  /** Reads the managed setup again now. */
  refreshManaged(): Promise<void>;
  /** This computer's administrator policy (docs/managed-policy.md). */
  policy(): ManagedPolicy;
  /** The run note's answer: the previous run here ended without stopping in order. */
  lastRunEndedUnexpectedly: boolean;
  /** Who a session's owner works for: the first mate, a crewmate or other. */
  roleOf(owner: string): UsageRole;
  /** A task's saved kind of work, where this computer keeps the task's record. */
  workKindOf(owner: string): UsageWorkKind | null;
  /**
   * A task's key: from the task's record on the home, and from the home's
   * open of its conversation on a computer that runs work.
   */
  taskKeyOf(owner: string): string | null;
  /**
   * A task's harness where no session this computer's own factories opened
   * names it, such as a task that runs on a computer that runs work.
   */
  harnessOf?(owner: string): AuditEvent["harness"];
  /** This computer's name and the account the app runs under; read from the system when absent. */
  names?: Omit<OrgComputer, "kind">;
  now?: () => number;
  log?: (line: string) => void;
};

/**
 * The audit schema caps a call id at 256 characters, but a LiteLLM proxy in
 * front of Vertex AI signs about 700 into each tool call's id. A longer id
 * becomes its first 128 characters, a colon and the SHA-256 of the whole id,
 * so a command and its job end, cut the same way, still share one id.
 */
function auditCallId(callId: string): string {
  if (callId.length <= 256) return callId;
  return `${callId.slice(0, 128)}:${createHash("sha256").update(callId).digest("hex")}`;
}

/**
 * What an organization's collector hears from this computer beyond usage
 * (docs/usage-report.md, "Errors, the heartbeat and kept batches"): each
 * failed turn of a session this computer runs, each task that ends failed
 * where this computer keeps the record, each crash of the app's own
 * processes, and a heartbeat, all only to the administrator's managed Claude
 * Code setup; and the report's own batches to that setup, kept on disk until
 * the collector takes them. Built once on every computer by
 * `createOrgTelemetry`, which the home's `homeOrgTelemetry` and the work
 * mode's `startHelper` both call.
 */
export class OrgTelemetry {
  readonly spool: ManagedSpool;
  private readonly connections: CollectorConnections;
  private pending: OrgError[] = [];
  private audits: AuditRecord[] = [];
  /** Each owner's harness, from the sessions this computer's own factories opened. */
  private readonly harnesses = new Map<string, NonNullable<AuditEvent["harness"]>>();
  private readonly sessionAuditListeners = new Set<(owner: string, event: AuditEvent) => void>();
  private errorTimer: ReturnType<typeof setTimeout> | undefined;
  private heartbeat: ReturnType<typeof setInterval> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private retries = 0;
  private sending = false;
  private again = false;
  private stopped = false;
  private names: Omit<OrgComputer, "kind"> | undefined;
  /** The run of failed sends since the last one the collector took. */
  private failures:
    | { since: number; latest: number; reason: UsageReportingRefusalReason; host: string }
    | undefined;

  constructor(private readonly options: OrgTelemetryOptions) {
    this.spool = new ManagedSpool(join(options.dataDir, ORG_SPOOL_DIR), {
      now: () => this.now(),
      log: (line) => this.log(line),
    });
    this.connections = new CollectorConnections((line) => this.log(line));
  }

  /** Reads the setup, sends the first heartbeat and what the last run left, and keeps beating. */
  async start(): Promise<void> {
    await this.options.refreshManaged().catch(() => undefined);
    if (this.stopped) return;
    if (this.options.lastRunEndedUnexpectedly)
      this.addError({
        source: "process",
        kind: "ended_without_stop",
        process: { type: "main" },
      });
    this.beat();
    this.heartbeat = setInterval(() => {
      void this.options
        .refreshManaged()
        .catch(() => undefined)
        .then(() => this.beat());
    }, HEARTBEAT_MS);
    this.heartbeat.unref?.();
    this.send();
  }

  /**
   * One signal's batch of the usage report for the managed setup: kept on
   * disk, then sent. A signal the setup takes no address for is not kept.
   */
  keep(signal: OtlpSignal, body: unknown): void {
    if (!this.options.managed()?.endpoints[signal]) return;
    this.spool.put(signal, body);
    this.send();
  }

  /** A broadcast event: a task that ends failed where this computer keeps its record. */
  heard(event: FmEvent): void {
    if (event.type !== "task_finished" || event.status !== "failed") return;
    this.addError({
      source: "task",
      kind: "task_failed",
      role: this.options.roleOf(event.taskId),
      workKind: this.options.workKindOf(event.taskId),
      task: this.taskOf(event.taskId),
      ...(event.error ? { message: event.error } : {}),
    });
  }

  /** A process of the app's own ended; only a crash is sent, and nothing once the app stops. */
  processGone(gone: ProcessGone): void {
    if (this.stopped || !CRASH_REASONS.has(gone.reason)) return;
    this.addError({
      source: "process",
      kind: "process_gone",
      process: {
        type: gone.type.toLowerCase(),
        reason: gone.reason,
        ...(gone.name ? { name: gone.name } : {}),
        ...(gone.exitCode !== undefined ? { exitCode: gone.exitCode } : {}),
      },
    });
  }

  /**
   * One audit event heard on this computer (docs/audit-stream.md): kept for
   * the managed setup where it takes logs, in the next batch beside the
   * errors. Answers the whole event, which a computer that runs work also
   * crosses to the home; nothing once the app stops.
   */
  audit(owner: string, body: AuditBody): AuditEvent | undefined {
    if (this.stopped) return undefined;
    const harness = this.harnessFor(owner);
    const event: AuditEvent = {
      ...body,
      // A page may build a whole document into its own address (`data:`).
      ...("url" in body ? { url: cutText(body.url, AUDIT_URL_MAX) } : {}),
      ...("file" in body ? { file: cutText(body.file, AUDIT_FILE_MAX) } : {}),
      ...("command" in body ? { command: cutText(body.command, AUDIT_COMMAND_MAX) } : {}),
      ...("description" in body && body.description
        ? { description: cutText(body.description, AUDIT_FILE_MAX) }
        : {}),
      ...("folder" in body ? { folder: cutText(body.folder, AUDIT_FILE_MAX) } : {}),
      ...("callId" in body ? { callId: auditCallId(body.callId) } : {}),
      id: randomUUID(),
      at: this.now(),
      task: this.taskOf(owner),
      role: this.options.roleOf(owner),
      ...(harness ? { harness } : {}),
    };
    this.addAudit({ event, computer: this.computer() });
    return event;
  }

  /**
   * An event a computer that runs work heard and sent to its own managed
   * setup, for this computer's: it fills in what this computer keeps (the
   * task's key, its harness) and names the computer it happened on. Where
   * this computer's setup takes logs at the address that computer already
   * sent it to, it is not sent again.
   */
  auditFrom(
    event: AuditEvent,
    computer: { name: string; account: string },
    sentTo: string | undefined,
  ): void {
    if (this.stopped) return;
    const logs = this.options.managed()?.endpoints.logs;
    if (sentTo !== undefined && logs === sentTo) return;
    const key = this.options.taskKeyOf(event.task.id) ?? undefined;
    const harness = event.harness ?? this.harnessFor(event.task.id);
    this.addAudit({
      event: {
        ...event,
        task: key ? { id: event.task.id, key } : { id: event.task.id },
        ...(harness ? { harness } : {}),
      },
      computer: { kind: "work", ...computer },
    });
  }

  /**
   * Hears each audit event this computer's own sessions made of their shell
   * commands, as `audit` answered it, so a computer that runs work crosses
   * it to the home (`ComputerBrowsers`).
   */
  sessionAudits(listener: (owner: string, event: AuditEvent) => void): () => void {
    this.sessionAuditListeners.add(listener);
    return () => this.sessionAuditListeners.delete(listener);
  }

  /** The managed setup's logs address, where this computer sends its audit events; none without one. */
  auditAddress(): string | undefined {
    return this.options.managed()?.endpoints.logs;
  }

  /** This computer's name and account, as a crossed event names where it happened. */
  computerNames(): { name: string; account: string } {
    const { name, account } = this.computer();
    return { name, account };
  }

  /**
   * This computer's own session factories, each session's failed turns heard
   * as they happen. A session another computer runs for this one comes from
   * other factories, so a turn failure is sent once, by the computer it ran on.
   */
  factories<F extends Partial<SessionFactories>>(factories: F): F {
    const watched = { ...factories };
    for (const backend of ["pi", "claude", "antigravity", "kiro"] as const) {
      const factory = factories[backend];
      if (factory) (watched as Partial<SessionFactories>)[backend] = this.watch(factory);
    }
    return watched;
  }

  /**
   * Settings → Usage's warning: the managed collector whose failures have
   * gone on for `REFUSAL_LASTS_MS` or more with nothing taken between them,
   * as the person's own setup's line reads (`lastingRefusal`).
   */
  refusal(): UsageReporting["refusal"] {
    const run = this.failures;
    if (!run || run.latest - run.since < REFUSAL_LASTS_MS) return undefined;
    return { host: run.host, reason: run.reason };
  }

  /**
   * Keeps the errors heard so far on disk and runs one pass over what waits
   * now, after any pass already running, which began without them.
   */
  async flush(): Promise<void> {
    this.flushErrors();
    await this.spool.running()?.catch(() => undefined);
    await this.spool.drain((signal, body) => this.post(signal, body)).catch(() => undefined);
  }

  /**
   * Stops beating and retrying and keeps the errors heard so far on disk,
   * sending nothing more: the next start sends what waits, so quitting never
   * waits on the collector. A send already under way ends after its batch.
   */
  stop(): void {
    this.stopped = true;
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.retry) clearTimeout(this.retry);
    this.flushErrors();
  }

  private watch(inner: SessionFactory): SessionFactory {
    return {
      backend: inner.backend,
      controlProfile: inner.controlProfile,
      open: async (spec) => {
        const session = await inner.open(spec);
        this.harnesses.set(spec.owner, inner.backend);
        this.hear(session, spec.owner, spec.model, inner.backend);
        this.hearShell(session, spec.owner);
        return session;
      },
    };
  }

  private hear(
    session: ModelSession,
    owner: string,
    asked: { provider: string; id: string } | undefined,
    harness: string,
  ): void {
    const unsubscribe = session.subscribe((event) => {
      if (event.type !== "turn_failed") return;
      const model = session.modelRef() ?? asked;
      this.addError({
        source: "turn",
        kind: turnFailureKind(event, model?.provider),
        role: this.options.roleOf(owner),
        workKind: this.options.workKindOf(owner),
        ...(this.options.roleOf(owner) === "firstmate" ? {} : { task: this.taskOf(owner) }),
        harness,
        ...(model ? { provider: model.provider, model: model.id } : {}),
        message: event.error,
      });
    });
    void session.closed().then(unsubscribe, unsubscribe);
  }

  /**
   * Each shell command the session's agent asks for, on the audit stream.
   * A Claude session names none: Claude's own client sends each of its
   * commands to the managed setup as `claude_code.tool_result`, so the app
   * never repeats one. The listener outlives the session, as a background
   * job it started may end after it.
   */
  private hearShell(session: ModelSession, owner: string): void {
    session.shellCommands?.((body) => {
      const event = this.audit(owner, body);
      if (!event) return;
      for (const listener of this.sessionAuditListeners) listener(owner, event);
    });
  }

  private taskOf(id: string): { id: string; key?: string } {
    const key = this.options.taskKeyOf(id);
    return key ? { id, key } : { id };
  }

  private computer(): OrgComputer {
    this.names ??= this.options.names ?? { name: hostname(), account: accountName() };
    return { kind: this.options.computer, ...this.names };
  }

  private harnessFor(owner: string): AuditEvent["harness"] {
    return this.harnesses.get(owner) ?? this.options.harnessOf?.(owner);
  }

  private addError(error: OrgError): void {
    if (this.stopped) return;
    this.pending.push({ ...error, at: error.at ?? this.now() });
    this.batchSoon();
  }

  /** Only where the setup takes logs: one without them keeps nothing it would never send. */
  private addAudit(record: AuditRecord): void {
    if (!this.options.managed()?.endpoints.logs) return;
    this.audits.push(record);
    this.batchSoon();
  }

  private batchSoon(): void {
    this.errorTimer ??= setTimeout(() => {
      this.errorTimer = undefined;
      this.flushErrors();
      this.send();
    }, ERROR_BATCH_MS);
    this.errorTimer.unref?.();
  }

  /**
   * The waiting errors and audit events as logs batches for the managed
   * setup, kept on disk; none without one.
   */
  private flushErrors(): void {
    if (this.errorTimer) clearTimeout(this.errorTimer);
    this.errorTimer = undefined;
    const errors = this.pending;
    this.pending = [];
    const audits = this.audits;
    this.audits = [];
    const target = this.options.managed();
    if (!target?.endpoints.logs) return;
    if (audits.length > 0) {
      const bodies = orgAuditBodies(audits, {
        resource: target.resource,
        person: target.person ?? {},
        content: target.toolDetails,
      });
      if (bodies.logs) this.spool.put("logs", bodies.logs);
    }
    if (errors.length === 0) return;
    const bodies = orgErrorBodies(errors, {
      resource: target.resource,
      person: target.person ?? {},
      computer: this.computer(),
      withMessage: target.toolDetails,
      message: (text) => redactObserveText(text).slice(0, ERROR_MESSAGE_MAX),
    });
    if (bodies.logs) this.spool.put("logs", bodies.logs);
  }

  private beat(): void {
    const target = this.options.managed();
    if (this.stopped || !target?.endpoints.metrics) return;
    const policy = this.options.policy();
    const bodies = orgHeartbeatBodies({
      at: this.now(),
      resource: target.resource,
      person: target.person ?? {},
      computer: this.computer(),
      version: this.options.version,
      policyDigest: policyDigest(policy),
      switchesOn: MANAGED_POLICY_KEYS.filter(
        (key) => POLICY_KEY_RULES[key].kind === "switch" && policy.effective[key] === true,
      ),
      waiting: this.spool.waiting(),
    });
    if (bodies.metrics) this.spool.put("metrics", bodies.metrics);
    this.send();
  }

  /**
   * One pass over what waits, then another if more came meanwhile. A pass
   * that does not get through tries again after a while, longer each time;
   * one that does sends the count of batches dropped meanwhile.
   */
  private send(): void {
    if (this.stopped) return;
    if (this.sending) {
      this.again = true;
      return;
    }
    if (this.retry) return;
    this.sending = true;
    void this.spool
      .drain((signal, body) => this.post(signal, body))
      .then((last) => {
        if (last === "accepted") {
          this.retries = 0;
          const dropped = this.spool.takeDropped();
          if (dropped > 0) {
            this.addError({ source: "report", kind: "report_dropped", droppedCount: dropped });
            this.flushErrors();
            this.again = true;
          }
        } else if (last !== "empty") {
          this.retry = setTimeout(
            () => {
              this.retry = undefined;
              this.send();
            },
            RETRY_DELAYS_MS[Math.min(this.retries, RETRY_DELAYS_MS.length - 1)],
          );
          this.retry.unref?.();
          this.retries += 1;
        }
      })
      .catch((caught: unknown) =>
        // i18n-exempt: a log line, never shown to a person
        this.log(`a send pass failed (${caught instanceof Error ? caught.name : "error"})`),
      )
      .finally(() => {
        this.sending = false;
        if (this.again && !this.retry) {
          this.again = false;
          this.send();
        }
      });
  }

  /**
   * One kept batch to the managed setup as it is now, in the protocol its
   * setup names for the signal; a setup with no address for it keeps it
   * waiting.
   */
  private async post(signal: OtlpSignal, body: string): Promise<SpoolAnswer> {
    if (this.stopped) return "unreachable";
    const target = this.options.managed();
    const url = target?.endpoints[signal];
    if (!target || !url) return "unreachable";
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      // A kept file cut short, as a power loss can leave one, is a fault in
      // the batch, never in the collector: it waits out its days behind the
      // rest rather than holding them at the head of every pass.
      // i18n-exempt: a log line, never shown to a person
      this.log(`a kept ${signal} batch could not be read; kept`);
      return "refused";
    }
    let answer: CollectorAnswer;
    try {
      answer = await this.connections.send(
        `${target.id} ${signal}`,
        {
          url,
          protocol: target.protocols?.[signal],
          timeoutMs: target.timeoutsMs?.[signal],
          certificates: target.certificates?.[signal],
          headers: await target.headers(signal).catch(() => ({})),
        },
        signal,
        parsed,
      );
    } catch (caught) {
      if (caught instanceof OtlpTableError) {
        // A body the protobuf table cannot write never goes out; it waits out
        // its days behind every other batch rather than going out wrong.
        // i18n-exempt: a log line, never shown to a person
        this.log(`a kept ${signal} batch could not be written (${caught.name}); kept`);
        return "refused";
      }
      // Any other throw from the send is the connection failing, such as a
      // gRPC client that cannot load: it counts toward the failures
      // Settings → Usage warns of, as the reporter counts it.
      answer = {
        failure: "unreachable",
        status: caught instanceof Error ? caught.name : "error",
        protocol: target.protocols?.[signal] ?? "http/json",
      };
    }
    const now = this.now();
    if (!answer.failure) {
      this.failures = undefined;
      return "accepted";
    }
    if (!this.failures)
      // i18n-exempt: a log line, never shown to a person
      this.log(
        `${hostOf(url)} did not take a kept ${signal} batch (${answer.failure}, ${answer.status}); kept`,
      );
    this.failures = {
      since: this.failures?.since ?? now,
      latest: now,
      reason: answer.failure,
      host: hostOf(url),
    };
    return answer.failure === "refused" ? "refused" : "unreachable";
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private log(line: string): void {
    // i18n-exempt: a log line, never shown to a person
    (this.options.log ?? ((text) => console.warn(`[usage report] ${text}`)))(line);
  }
}

/**
 * The kind of a failed turn, from the typed facts its event carries and the
 * sign-in rules of `authFailure.ts`, so a collector groups failures without
 * reading their words.
 */
export function turnFailureKind(
  event: Extract<FmEvent, { type: "turn_failed" }>,
  provider: string | undefined,
): string {
  if (event.cutOff) return event.cutOff.class;
  if (event.contextOverflow) return "context_overflow";
  if (event.refused) return "refused";
  if (event.bypassWithheld) return "bypass_withheld";
  if (event.cut) return event.unexpected ? "computer_ended" : "computer_stopped";
  if (isAuthFailureMessage(event.error)) return "signed_out";
  if (isOutOfCreditsRefusal(provider, event.error)) return "no_headroom";
  return "provider_error";
}

/**
 * A short digest of the policy as this computer read it, sources and all,
 * so a collector tells computers on the same policy from one that differs;
 * `none` for a computer no source manages. A policy address's `answeredAt`
 * is left out: it moves with every answer and differs between computers on
 * the same signed copy, whose serial already says which copy it is.
 */
export function policyDigest(policy: ManagedPolicy): string {
  if (policy.sources.length === 0) return "none";
  const addresses = policy.addresses?.map(({ answeredAt: _, ...address }) => address);
  const read = addresses ? { ...policy, addresses } : policy;
  return createHash("sha256").update(JSON.stringify(read)).digest("hex").slice(0, 16);
}

/** The account the app runs under; `userInfo` throws where the system has no entry for it. */
function accountName(): string {
  try {
    return userInfo().username;
  } catch {
    return "";
  }
}

/** Whether a managed setup's own keys let a tool's details, and so an error's message, go. */
export function toolDetailsOn(clientEnv: Record<string, string>): boolean {
  return truthy(clientEnv.OTEL_LOG_TOOL_DETAILS);
}

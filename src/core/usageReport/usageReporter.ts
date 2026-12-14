import { statSync } from "node:fs";
import type { Agent } from "node:http";
import { resolve as resolvePath } from "node:path";
import type { FmEvent } from "@shared/events";
import { isProgressTool } from "@shared/events";
import type { UsageReportingRefusalReason, UsageWorkKind } from "@shared/usage";
import {
  type CertificateFiles,
  collectorAgent,
  collectorChannel,
  postOtlpHttp,
  type ReportingProtocol,
} from "../claude/claudeReporting";
import type { GrpcCollector } from "../claude/otlpGrpc";
import type { UsageRow } from "../storage/usageStore";
import { otlpProtobuf } from "./otlpProtobuf";
import type { TurnWords } from "./sessionWords";
import {
  callSpan,
  claudeCodeBodies,
  newSpanId,
  newTraceId,
  type OtlpBodies,
  type OtlpSignal,
  type ReportedRow,
  type ReportedSpan,
  type ReportedWords,
  standardBodies,
  type UsageReportFormat,
  type UsageRole,
  wordsAttributes,
} from "./usageReportFormats";

/**
 * One place usage is reported to, in exactly one format. Its sources (a
 * company's Claude Code setup, a connection the person adds) own where it
 * comes from; the reporter only sends.
 */
export type UsageReportDestination = {
  /** Stable while the destination is unchanged; names it in log lines with its host. */
  id: string;
  format: UsageReportFormat;
  /**
   * Where each signal goes: the full OTLP/HTTP URL, or the collector's origin
   * for a signal sent over gRPC. A signal without one is not sent there.
   */
  endpoints: Partial<Record<OtlpSignal, string>>;
  /**
   * How each signal is sent, as its source names it: OTLP/HTTP with JSON (the
   * default), OTLP/HTTP with protobuf, or OTLP/gRPC. A destination with its
   * own `post` sends its own way and reads none of this.
   */
  protocols?: Partial<Record<OtlpSignal, UsageReportProtocol>>;
  /** Each signal's time limit, as its source names it; ten seconds otherwise. */
  timeoutsMs?: Partial<Record<OtlpSignal, number>>;
  /**
   * The certificate files a secure signal is sent with, as Claude's client
   * sends its own reports; a secure signal the reporter posts itself without
   * them is checked against the computer's trusted list. A destination with
   * its own `post` sends its own way and reads none of this.
   */
  certificates?: Partial<Record<OtlpSignal, CertificateFiles>>;
  /** Asked per batch; values often hold a token, so they are never logged. */
  headers(signal: OtlpSignal): Promise<Record<string, string>>;
  /** The destination's own resource attributes, such as which team. */
  resource: Record<string, string>;
  /**
   * Who the work is for, on each point and event, where Claude's client puts
   * it (`user.email`): a per-person panel groups by it, not by the resource.
   */
  person?: Record<string, string>;
  /**
   * In Claude Code's format, Claude work goes from the ledger too, because
   * Claude's own client never reports to this destination (a connection the
   * person adds); a company setup gets Claude's own records instead.
   */
  claudeFromLedger?: true;
  /**
   * The person turned on prompts and replies for this destination (a
   * connection the person adds; never a company setup): each turn it
   * receives carries the words its session records hold
   * (docs/usage-report.md, "Prompts and replies").
   */
  words?: true;
  /**
   * Sends one signal's body in place of a plain post with `headers`, for a
   * destination whose headers stay in Secrets; answers the HTTP status.
   */
  post?(signal: OtlpSignal, body: unknown): Promise<number>;
  /** Hears each send's outcome: nothing when the batch was taken, or why it was not. */
  answered?(signal: OtlpSignal, failure: UsageReportingRefusalReason | undefined): void;
};

export type UsageReportProtocol = ReportingProtocol;

export type UsageReporterOptions = {
  destinations(): readonly UsageReportDestination[];
  /** The saved work kind of a task, for grouping; never its title or project. */
  workKind(taskId: string): UsageWorkKind | null;
  /** Whether a task id is a task on the record (otherwise its work is `other`). */
  isTask(taskId: string): boolean;
  firstmateTaskId: string;
  /**
   * What a task's session records wrote after `since` and at or before
   * `until`, read only for a destination whose switch is on.
   */
  words?(taskId: string, since: number, until: number): TurnWords | null;
};

/** A batch goes this long after its first row or span, as Claude's client batches its own reports. */
const BATCH_MS = 5_000;

/** A turn heard but never ended, such as a session that crashed, is forgotten after this long. */
const TURN_FORGET_MS = 6 * 60 * 60 * 1000;

const POST_TIMEOUT_MS = 10_000;

/**
 * A turn's words are read this long after it ended: a session writes its
 * last lines, and the app's copy of Claude's transcript catches up, at the
 * turn's end, not before the owner hears it end.
 */
const WORDS_SETTLE_MS = 5_000;

/** An ended turn whose words wait to be read, and what its span is grouped by. */
type HeldTurn = {
  taskId: string;
  span: ReportedSpan;
  /** Where its words begin: the task's previous turn's end, or the moment the switch was seen on. */
  since: number;
  role: UsageRole;
  workKind: UsageWorkKind | null;
  runs: ReadonlyMap<string, { failed: boolean; ms: number }>;
};

type Turn = {
  traceId: string;
  spanId: string;
  start: number;
  /** The last call's moment, where the next call's span starts. */
  since: number;
  open: boolean;
  /** A step of it ended in a provider error. */
  failed: boolean;
  tools: Map<string, { name: string; start: number }>;
  /** Each tool run that ended, by call id, for a tool_result event's outcome. */
  runs: Map<string, { failed: boolean; ms: number }>;
};

/**
 * Infinitary's own usage report (docs/usage-report.md): every ledger row and
 * every heard turn, batched, projected per destination into its one format
 * and sent in each signal's protocol: OTLP/HTTP with JSON or protobuf, or
 * OTLP/gRPC. Reporting never blocks a turn: a refused or unreachable
 * destination drops its batch with one log line, and nothing is retried.
 */
export class UsageReporter {
  private rows: ReportedRow[] = [];
  private spans: ReportedSpan[] = [];
  private batchSince: number;
  private readonly turns = new Map<string, Turn>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Each destination signal's kept connections, made again when its address,
   * a certificate file's path or that file's last change moves, so a
   * certificate renewed in place is sent from the next batch, while a file
   * is read, and a file that cannot be read is logged, once per change
   * rather than per batch.
   */
  private readonly agents = new Map<string, { made: string; kept: Agent }>();
  /** Each gRPC signal's kept channel, made again on the same changes. */
  private readonly channels = new Map<string, { made: string; kept: GrpcCollector }>();
  /**
   * Since when a destination has had prompts and replies on, unbroken:
   * nothing written before it is ever read for words.
   */
  private wordsSince: number | undefined;
  /** Each task's last turn's end while words are on, where its next turn's words begin. */
  private readonly lastEnd = new Map<string, number>();
  private held: HeldTurn[] = [];

  constructor(private readonly options: UsageReporterOptions) {
    this.batchSince = Date.now();
  }

  /** Sends what is waiting, once, as the app stops, every ended turn's words with it. */
  async stop(): Promise<void> {
    await this.flush(true);
  }

  /** A batch goes a while after its first row or span; nothing waits while nothing is queued. */
  private schedule(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => void this.flush(), BATCH_MS);
    this.timer.unref?.();
  }

  private active(): boolean {
    const destinations = this.options.destinations();
    // A line stamped in the very millisecond the switch is first seen, such as a prompt
    // written as its turn begins, comes after it.
    if (destinations.some((destination) => destination.words)) this.wordsSince ??= Date.now() - 1;
    else this.wordsOff();
    if (destinations.length > 0) return true;
    this.rows = [];
    this.spans = [];
    this.turns.clear();
    return false;
  }

  private wordsOff(): void {
    this.wordsSince = undefined;
    this.lastEnd.clear();
    this.held = [];
  }

  /** The rows `UsageStore.record` just wrote. */
  recorded(rows: readonly UsageRow[]): void {
    if (rows.length === 0 || !this.active()) return;
    for (const row of rows) {
      const turn = this.turns.get(row.taskId);
      const reported: ReportedRow = {
        ...row,
        role: this.roleOf(row.taskId),
        workKind: this.options.workKind(row.taskId),
        ...(turn
          ? { parent: { traceId: turn.traceId, spanId: turn.spanId, since: turn.since } }
          : {}),
      };
      if (turn) turn.since = row.at;
      this.rows.push(reported);
      this.spans.push(callSpan(reported));
    }
    this.schedule();
  }

  /**
   * Every broadcast event; only a session's step and tool events and the
   * moments its owner settles the turn are read. A session ends a step
   * (`turn_end`, `turn_failed`) per model call, so a turn ends only where
   * its owner settles it: the first mate no longer busy, a crewmate's task
   * no longer running, or the task finished.
   */
  heard(event: FmEvent): void {
    if (
      event.type !== "assistant_delta" &&
      event.type !== "thinking_delta" &&
      event.type !== "tool_start" &&
      event.type !== "tool_end" &&
      event.type !== "turn_failed" &&
      event.type !== "task_changed" &&
      event.type !== "firstmate_state" &&
      event.type !== "task_finished"
    ) {
      return;
    }
    if (!this.active()) return;
    const at = Date.now();
    if (event.type === "firstmate_state") {
      if (!event.busy) this.settle(this.options.firstmateTaskId, at, false);
      return;
    }
    if (event.type === "task_changed") {
      if (event.activity !== "running" && event.activity !== "starting")
        this.settle(event.taskId, at, false);
      return;
    }
    if (event.type === "task_finished") {
      this.settle(event.taskId, at, event.status !== "completed");
      this.turns.delete(event.taskId);
      this.lastEnd.delete(event.taskId);
      return;
    }
    if (event.type === "turn_failed") {
      const turn = this.turns.get(event.taskId);
      if (turn?.open) turn.failed = true;
      return;
    }
    const turn = this.openTurn(event.taskId, at);
    if (event.type === "tool_start" && !isProgressTool(event.toolName)) {
      turn.tools.set(event.callId, { name: event.toolName, start: at });
    } else if (event.type === "tool_end") {
      const tool = turn.tools.get(event.callId);
      if (tool) {
        turn.tools.delete(event.callId);
        turn.runs.set(event.callId, { failed: event.isError, ms: at - tool.start });
        this.spans.push({
          traceId: turn.traceId,
          spanId: newSpanId(),
          parentSpanId: turn.spanId,
          name: `execute_tool ${tool.name}`,
          kind: "internal",
          start: tool.start,
          end: at,
          failed: event.isError,
          attributes: {
            "gen_ai.operation.name": "execute_tool",
            "gen_ai.tool.name": tool.name,
            "gen_ai.tool.call.id": event.callId,
          },
        });
        this.schedule();
      }
    }
  }

  /** Ends the task's open turn, if it has one. */
  private settle(taskId: string, at: number, failed: boolean): void {
    const turn = this.turns.get(taskId);
    if (!turn?.open) return;
    this.endTurn(taskId, turn, at, failed || turn.failed);
    this.schedule();
  }

  private roleOf(taskId: string): UsageRole {
    if (taskId === this.options.firstmateTaskId) return "firstmate";
    return this.options.isTask(taskId) ? "crewmate" : "other";
  }

  /** The task's open turn, or a new one; a closed turn stays as the parent of calls recorded just after it ended. */
  private openTurn(taskId: string, at: number): Turn {
    const held = this.turns.get(taskId);
    if (held?.open) return held;
    for (const [id, turn] of this.turns) {
      if (at - turn.start > TURN_FORGET_MS) this.turns.delete(id);
    }
    const turn: Turn = {
      traceId: newTraceId(),
      spanId: newSpanId(),
      start: at,
      since: at,
      open: true,
      failed: false,
      tools: new Map(),
      runs: new Map(),
    };
    this.turns.set(taskId, turn);
    return turn;
  }

  private endTurn(taskId: string, turn: Turn, at: number, failed: boolean): void {
    turn.open = false;
    const role = this.roleOf(taskId);
    const workKind = this.options.workKind(taskId);
    const span: ReportedSpan = {
      traceId: turn.traceId,
      spanId: turn.spanId,
      name: `invoke_agent ${role}`,
      kind: "internal",
      start: turn.start,
      end: at,
      failed,
      attributes: {
        "gen_ai.operation.name": "invoke_agent",
        "gen_ai.agent.name": role,
        "infinitary.role": role,
        ...(workKind ? { "infinitary.work_kind": workKind } : {}),
      },
    };
    this.spans.push(span);
    if (this.wordsSince === undefined || role === "other") return;
    this.held.push({
      taskId,
      span,
      since: this.lastEnd.get(taskId) ?? this.wordsSince,
      role,
      workKind,
      runs: turn.runs,
    });
    this.lastEnd.set(taskId, at);
  }

  /** The turn's words, or none when they cannot be read: reporting never costs a turn. */
  private wordsOf(turn: HeldTurn): TurnWords | null {
    try {
      return this.options.words?.(turn.taskId, turn.since, turn.span.end) ?? null;
    } catch (caught) {
      const reason = caught instanceof Error ? caught.name : "error";
      console.warn(`[usage report] a turn's words could not be read (${reason}); sent without`);
      return null;
    }
  }

  /**
   * Sends what is waiting to every destination, each in its own format. A
   * destination with words on gets each ended turn's span once its words
   * are read, a batch or two after the others get it plain; `all` reads
   * every ended turn's now, as the app stops.
   */
  async flush(all = false): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    const rows = this.rows;
    const spans = this.spans;
    const since = this.batchSince;
    const settled = Date.now() - WORDS_SETTLE_MS;
    const ready = this.held.filter((turn) => all || turn.span.end <= settled);
    const held = new Set(this.held.map((turn) => turn.span.spanId));
    this.held = this.held.filter((turn) => !ready.includes(turn));
    this.rows = [];
    this.spans = [];
    this.batchSince = Date.now();
    if (this.held.length > 0) this.schedule();
    const destinations = this.options.destinations();
    const withWords = destinations.some((destination) => destination.words);
    if (rows.length === 0 && spans.length === 0 && (ready.length === 0 || !withWords)) return;
    const words: ReportedWords[] = [];
    const turnSpans: ReportedSpan[] = [];
    for (const turn of withWords ? ready : []) {
      const found = this.wordsOf(turn);
      if (!found) {
        turnSpans.push(turn.span);
        continue;
      }
      words.push({ words: found, role: turn.role, workKind: turn.workKind, runs: turn.runs });
      turnSpans.push({
        ...turn.span,
        attributes: { ...turn.span.attributes, ...wordsAttributes(found) },
      });
    }
    const wordsSpans = [...spans.filter((span) => !held.has(span.spanId)), ...turnSpans];
    await Promise.all(
      destinations.map(async (destination) => {
        const sentSpans = destination.words ? wordsSpans : spans;
        const bodies: OtlpBodies =
          destination.format === "claude-code"
            ? claudeCodeBodies(
                rows,
                destination.resource,
                since,
                destination.person,
                destination.claudeFromLedger,
                destination.words ? words : [],
              )
            : standardBodies(rows, sentSpans, destination.resource, since, destination.person);
        await Promise.all(
          (Object.keys(bodies) as OtlpSignal[]).map((signal) =>
            this.send(destination, signal, bodies[signal]),
          ),
        );
      }),
    );
  }

  private async send(
    destination: UsageReportDestination,
    signal: OtlpSignal,
    body: unknown,
  ): Promise<void> {
    const url = destination.endpoints[signal];
    if (!url) return;
    const protocol = destination.protocols?.[signal] ?? "http/json";
    const timeoutMs = destination.timeoutsMs?.[signal] ?? POST_TIMEOUT_MS;
    let failure: UsageReportingRefusalReason | undefined;
    try {
      if (!destination.post && protocol === "grpc") {
        const answer = await this.connection(
          this.channels,
          destination,
          signal,
          url,
          collectorChannel,
        ).send(signal, otlpProtobuf(signal, body), await destination.headers(signal), timeoutMs);
        failure = answer.failure;
        if (answer.failure === "refused")
          console.warn(
            `[usage report] ${hostOf(url)} refused a ${signal} batch (gRPC ${answer.code}); dropped`,
          );
        else if (answer.failure)
          console.warn(
            `[usage report] ${hostOf(url)} unreachable for a ${signal} batch (${answer.failure}, gRPC ${answer.code}); dropped`,
          );
      } else {
        const protobuf = !destination.post && protocol === "http/protobuf";
        const answer = destination.post
          ? refusalOf(await destination.post(signal, body))
          : await postOtlpHttp(
              url,
              this.connection(this.agents, destination, signal, url, collectorAgent),
              protobuf ? otlpProtobuf(signal, body) : Buffer.from(JSON.stringify(body)),
              protobuf ? "application/x-protobuf" : "application/json",
              await destination.headers(signal),
              timeoutMs,
            );
        failure = answer.failure;
        if (answer.failure === "refused")
          console.warn(
            `[usage report] ${hostOf(url)} refused a ${signal} batch (HTTP ${answer.status}); dropped`,
          );
        else if (answer.failure)
          console.warn(
            `[usage report] ${hostOf(url)} unreachable for a ${signal} batch (${answer.failure}); dropped`,
          );
      }
    } catch (caught) {
      failure = "unreachable";
      const reason = caught instanceof Error ? caught.name : "error";
      console.warn(
        `[usage report] ${hostOf(url)} unreachable for a ${signal} batch (${reason}); dropped`,
      );
    }
    destination.answered?.(signal, failure);
  }

  private connection<T>(
    connections: Map<string, { made: string; kept: T }>,
    destination: UsageReportDestination,
    signal: OtlpSignal,
    url: string,
    make: (
      url: string,
      files: CertificateFiles | undefined,
      cwd: string,
      note: (line: string) => void,
    ) => T,
  ): T {
    const files = destination.certificates?.[signal];
    // A relative certificate path resolves against the folder the app runs in.
    const cwd = process.cwd();
    const made = JSON.stringify([url, files ?? null, changedAt(files, cwd)]);
    const id = `${destination.id} ${signal}`;
    const held = connections.get(id);
    if (held?.made === made) return held.kept;
    // The replaced connections are left to close once idle, not destroyed:
    // a batch still in flight on one finishes.
    const kept = make(url, files, cwd, (line) =>
      console.warn(`[usage report] ${hostOf(url)}: ${line}`),
    );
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

/** A destination's own post's answer, read as `postOtlpHttp` answers one. */
function refusalOf(status: number): { status: number; failure?: "refused" } {
  return status >= 200 && status < 300 ? { status } : { status, failure: "refused" };
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "unreadable";
  }
}

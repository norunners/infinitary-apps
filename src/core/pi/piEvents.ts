import { type AssistantMessage, isContextOverflow } from "@earendil-works/pi-ai";
import { classifyBedrockCode, isOutOfCreditsRefusal } from "@shared/authFailure";
import {
  type FmEvent,
  type FmUsage,
  PROGRESS_TOOL_NAMES,
  UNSTATED_TURN_ERROR,
  USAGE_MEASURED_COUNTS,
  type UsageRequest,
} from "@shared/events";
import { isMessageTooBig } from "@shared/plainProblem";
import { BEDROCK_PROVIDER_ID } from "@shared/providers";
import type { SessionEvent } from "../session/session";
import { bedrockCode } from "./bedrock";
import { reportedCountsOf } from "./usagePresence";

const [COMPACTION_TOOL, RETRY_TOOL] = PROGRESS_TOOL_NAMES;

/**
 * Normalizes raw Pi session events into the FmEvent union. Defensive by
 * design: the input is
 * `unknown`, anything unrecognized maps to no events, and only FmEvent ever
 * crosses IPC. Compaction and retries surface as pseudo-tools so the shell
 * can show progress without knowing Pi's internals.
 */
export function fmEventsFromPiEvent(event: unknown, taskId: string, provider?: string): FmEvent[] {
  if (
    !event ||
    typeof event !== "object" ||
    typeof (event as { type?: unknown }).type !== "string"
  ) {
    return [];
  }
  const typed = event as Record<string, unknown>;
  switch (typed.type) {
    case "message_update": {
      const assistantEvent = typed.assistantMessageEvent as Record<string, unknown> | undefined;
      if (assistantEvent?.type === "text_delta" && typeof assistantEvent.delta === "string") {
        return [{ type: "assistant_delta", taskId, text: assistantEvent.delta }];
      }
      if (assistantEvent?.type === "thinking_delta" && typeof assistantEvent.delta === "string") {
        return [{ type: "thinking_delta", taskId, text: assistantEvent.delta }];
      }
      // A tool call's arguments streaming in is the model at work, which a
      // quiet check must see: an empty thinking step, so the arguments,
      // which may be long or private, never cross the feed.
      if (assistantEvent?.type === "toolcall_delta") {
        return [{ type: "thinking_delta", taskId, text: "" }];
      }
      return [];
    }
    case "tool_execution_start": {
      return [
        {
          type: "tool_start",
          taskId,
          callId: String(typed.toolCallId),
          toolName: String(typed.toolName),
        },
      ];
    }
    case "tool_execution_end": {
      // A tool whose work is a model request of its own (`web_search`,
      // codexSearch.ts) reports that request's usage on its result.
      const usage = usageFromMessage(typed.result);
      return [
        {
          type: "tool_end",
          taskId,
          callId: String(typed.toolCallId),
          toolName: String(typed.toolName),
          isError: Boolean(typed.isError),
          ...(usage ? { usage } : {}),
        },
      ];
    }
    case "turn_end": {
      const usage = usageFromMessage(typed.message);
      const events: FmEvent[] = [];
      // Pi's agent loop resolves a provider-failed turn instead of throwing
      // (the message carries stopReason "error"); surface it as its own
      // event or the failure never becomes visible anywhere.
      const error = errorFromMessage(typed.message);
      if (error !== undefined) {
        // xAI's 402 is the typed fact "the allowance is spent"; the reset is
        // the host's to fill from the sign-in's own reading.
        events.push({
          type: "turn_failed",
          taskId,
          ...(provider === BEDROCK_PROVIDER_ID
            ? classifyBedrockCode(bedrockCode(typed.message as AssistantMessage))
            : { error }),
          ...(isOutOfCreditsRefusal(provider, error)
            ? { cutOff: { class: "no_headroom" as const } }
            : {}),
          // Pi's overflow reading misses a request too big for the Codex
          // client's connection (`isMessageTooBig`), which is the same limit.
          ...(isContextOverflow(typed.message as AssistantMessage) || isMessageTooBig(error)
            ? { contextOverflow: true as const }
            : {}),
        });
      }
      events.push({ type: "turn_end", taskId, ...(usage ? { usage } : {}) });
      return events;
    }
    case "compaction_start": {
      return [
        { type: "tool_start", taskId, callId: `${taskId}:compaction`, toolName: COMPACTION_TOOL },
      ];
    }
    case "compaction_end": {
      const usage =
        !typed.aborted && !typed.errorMessage ? usageFromMessage(typed.result) : undefined;
      return [
        {
          type: "tool_end",
          taskId,
          callId: `${taskId}:compaction`,
          toolName: COMPACTION_TOOL,
          isError: Boolean(typed.errorMessage),
          ...(usage ? { usage } : {}),
        },
      ];
    }
    case "auto_retry_start": {
      const attempt = Number(typed.attempt);
      // Pi numbers a run of retries from 1 and sends one auto_retry_end for
      // the whole run, naming its last attempt. A later attempt starting is
      // the earlier one's failure, so it ends that attempt's call here, or the
      // call would stay open for the rest of the turn.
      const earlier: FmEvent[] =
        attempt > 1
          ? [
              {
                type: "tool_end",
                taskId,
                callId: `${taskId}:retry:${attempt - 1}`,
                toolName: RETRY_TOOL,
                isError: true,
              },
            ]
          : [];
      return [
        ...earlier,
        { type: "tool_start", taskId, callId: `${taskId}:retry:${attempt}`, toolName: RETRY_TOOL },
      ];
    }
    case "auto_retry_end": {
      const attempt = Number(typed.attempt);
      return [
        {
          type: "tool_end",
          taskId,
          callId: `${taskId}:retry:${attempt}`,
          toolName: RETRY_TOOL,
          isError: typed.success === false,
        },
      ];
    }
    default:
      return [];
  }
}

/**
 * A session's view of one raw Pi event (the session contract,
 * `src/core/session/`): its FmEvents, a `request_started` as a model
 * request begins (the model's reply starting, or a compaction's summary
 * being asked for), and after a turn_end the `turn_closed` that carries the
 * turn's closing assistant text. The owner reads only these; no Pi event
 * shape crosses the contract.
 */
export function seatEventsFromPiEvent(
  event: unknown,
  taskId: string,
  provider?: string,
): SessionEvent[] {
  const type = (event as { type?: unknown } | null)?.type;
  // A retried attempt is not a failed turn, but its measured usage still is.
  // The holder already normalized it, provider included. Reading the message
  // again would drop a custom request whose counts are unknown.
  if (type === "turn_end" && (event as { usageOnly?: unknown }).usageOnly === true) {
    const usage = (event as { usage?: FmUsage }).usage;
    return usage ? [{ type: "turn_end", taskId, usage }] : [];
  }
  if (type === "compaction_start" || isAssistantStart(event)) {
    return [{ type: "request_started" }, ...fmEventsFromPiEvent(event, taskId)];
  }
  const events: SessionEvent[] = fmEventsFromPiEvent(event, taskId, provider);
  const compact = event as { aborted?: boolean; errorMessage?: string; willRetry?: boolean };
  if (type === "compaction_end" && !compact.aborted && !compact.errorMessage) {
    events.push({
      type: "context_compacted",
      ...(compact.willRetry === true ? { turn: "goes-on" as const } : {}),
    });
  }
  if (type !== "turn_end") return events;
  const text = closingText((event as { message?: unknown }).message);
  events.push({ type: "turn_closed", ...(text ? { text } : {}) });
  return events;
}

/** The model's reply began: Pi's first word of a model request. */
function isAssistantStart(event: unknown): boolean {
  if (!event || typeof event !== "object") return false;
  const typed = event as { type?: unknown; message?: { role?: unknown } };
  return typed.type === "message_start" && typed.message?.role === "assistant";
}

function closingText(message: unknown): string | undefined {
  if (!message || typeof message !== "object") return undefined;
  const content = (message as { content?: unknown }).content;
  if (!Array.isArray(content)) return undefined;
  const text = content
    .flatMap((part) => {
      if (!part || typeof part !== "object") return [];
      const typed = part as { type?: unknown; text?: unknown };
      return typed.type === "text" && typeof typed.text === "string" ? [typed.text] : [];
    })
    .filter(Boolean)
    .join("\n")
    .trim();
  return text || undefined;
}

function errorFromMessage(message: unknown): string | undefined {
  if (!message || typeof message !== "object") return undefined;
  const typed = message as { stopReason?: unknown; errorMessage?: unknown };
  if (typed.stopReason !== "error") return undefined;
  return typeof typed.errorMessage === "string" && typed.errorMessage
    ? typed.errorMessage
    : UNSTATED_TURN_ERROR;
}

/**
 * Pulls the per-message usage (tokens and cost) for burn tracking (D-18).
 * Pi prices a message from the model's listed per-category rates; a model
 * with no rates prices it at zero, which says nothing about what it cost,
 * so a zero estimate is left out rather than recorded as free. A custom
 * connection's zero is the exception: it comes only from stated free prices.
 */
export function usageFromMessage(message: unknown): FmUsage | undefined {
  if (!message || typeof message !== "object") return undefined;
  const usage = (message as { usage?: unknown }).usage;
  if (!usage || typeof usage !== "object") return undefined;
  const u = usage as Record<string, unknown>;
  const num = (value: unknown): number | undefined =>
    typeof value === "number" && Number.isFinite(value) ? value : undefined;
  const cost =
    u.cost && typeof u.cost === "object" ? (u.cost as Record<string, unknown>) : undefined;
  const result: FmUsage = {};
  const input = num(u.input);
  const output = num(u.output);
  const cacheRead = num(u.cacheRead);
  const cacheWrite = num(u.cacheWrite);
  const reasoning = num(u.reasoning);
  const total = cost ? num(cost.total) : undefined;
  // A missing custom count is stored as zero so Pi estimates the chat, and the
  // price stays unknown. Zero with an unknown price is that stand-in, not a measurement.
  // A reported price of zero still counts: those tokens were measured.
  const assistant = message as AssistantMessage;
  if (
    assistant.provider === BEDROCK_PROVIDER_ID &&
    assistant.stopReason === "error" &&
    (total ?? 0) === 0 &&
    [input, output, cacheRead, cacheWrite, reasoning].every((count) => !count)
  ) {
    const diag = assistant.diagnostics?.find((entry) => entry.type === "bedrock_response_failure");
    const { status, stage } = diag?.details ?? {};
    // An HTTP rejection before the stream, or a local sign-in refusal, is not an unpriced inference.
    if (status === 401 || status === 403 || status === 429 || stage === "credential_resolution")
      return undefined;
  }
  const priced = total !== undefined;
  // These are the figures Settings reads; what the provider itself measured
  // is the request's own fact (`measuredCounts`).
  const reported = (value: number | undefined) => value !== undefined && (value !== 0 || priced);
  if (reported(reasoning)) result.reasoning = reasoning;
  if (reported(input)) result.input = input;
  if (reported(output)) result.output = output;
  if (reported(cacheRead)) result.cacheRead = cacheRead;
  if (reported(cacheWrite)) result.cacheWrite = cacheWrite;
  const provider = (message as { provider?: unknown }).provider;
  const custom = typeof provider === "string" && /^fm-custom-[a-f0-9]{16}$/.test(provider);
  // A custom connection's unknown price is NaN, never zero (`restoreUnknownUsage`),
  // so its zero over measured tokens is the free price a person stated. A
  // failed request's empty usage is zero too, and stays unpriced.
  const free = custom && total === 0 && Boolean(input || output);
  if (cost && total !== undefined && (total > 0 || free)) {
    result.cost = total;
    result.costSource = "listed-prices";
    const parts = {
      input: num(cost.input),
      output: num(cost.output),
      cacheRead: num(cost.cacheRead),
      cacheWrite: num(cost.cacheWrite),
    };
    const known = Object.entries(parts).filter(([, value]) => value !== undefined);
    if (known.length > 0) result.costParts = Object.fromEntries(known);
  }
  // A custom reply with no volunteered counts still represents a request.
  // Keep the empty usage object so every ledger consumer records its unknowns.
  return Object.keys(result).length > 0 || custom ? result : undefined;
}

type MeasuredCount = (typeof USAGE_MEASURED_COUNTS)[number];

/**
 * The counts the provider's reply reported for this message's request, where
 * its raw counts were read (`reportedCountsOf`); undefined when nothing read
 * them. The ledger keeps them beside the figures Settings reads.
 */
export function measuredCounts(message: unknown): MeasuredCount[] | undefined {
  const present = reportedCountsOf(message)?.present;
  return present ? USAGE_MEASURED_COUNTS.filter((key) => present.has(key)) : undefined;
}

/** The counts a request's verdict may use: those its provider measured, else the ledger's. */
function measuredUsage(message: unknown, usage: FmUsage): FmUsage {
  const measured = measuredCounts(message);
  if (!measured) return usage;
  const raw = (message as { usage?: Record<string, unknown> }).usage ?? {};
  const counts: FmUsage = {};
  for (const key of measured) {
    const value = raw[key];
    if (typeof value === "number" && Number.isFinite(value)) counts[key] = value;
  }
  return counts;
}

/** A request's usage with the counts its provider measured named. */
function withMeasured<T extends object>(value: T, message: unknown): T {
  const measured = measuredCounts(message);
  return measured ? { ...value, measured } : value;
}

/**
 * The cache lifetime a request is measured against when the model's catalog
 * lists none and the app measured none (`retentionLifetimeMs`): five minutes, the
 * shortest default lifetime the providers document. A re-read judged against
 * it is only possible (`assumedLifetime`) until the real lifetime is known.
 */
export const UNLISTED_CACHE_LIFETIME_MS = 5 * 60_000;

/** What a Pi session knows of its conversation's cache, for marking its requests. */
export type PiRequestClock = {
  /**
   * The cache lifetime for the retention the session's requests send: the
   * model's listed tier, undefined when it lists none, or `off` when the
   * requests ask for no caching, so no pause can outlive a cache.
   */
  cacheLifetimeMs(): number | "off" | undefined;
  /** The conversation's saved entries, for the request before this subscription's first. */
  entries(): readonly unknown[];
  now(): number;
  /** The session's newest model requests, oldest first; absent when nothing observes them. */
  requests?(): readonly ObservedRequest[];
  /**
   * What every subscription to the session shares, so a listener subscribed
   * mid-request (the closing listener a disposed crewmate hands over to)
   * marks it as the listener it replaced would have.
   */
  shared?(): PiSessionShared;
  /**
   * Saves when a request ended that left no entry of its own, so a reopened
   * session measures its next pause from it (`REQUEST_END_ENTRY`).
   */
  keepEnd?(endedAt: number): void;
};

/** A session's request facts its subscriptions share (`PiRequestClock.shared`). */
export type PiSessionShared = {
  /** The running summary's first request, by its place among the session's requests. */
  summaryFrom?: number;
  /** The newest summary completion and its calls: Pi's one event, read once by all listeners. */
  summaryEnded?: { event: unknown; calls: ObservedRequest[] | undefined };
  /** The current request's start and the end of the request before it. */
  turn?: { start: number; previousEnd: number | undefined };
};

/**
 * The custom entry a session saves for a request that left no entry of its
 * own: a summary whose history call went through before a later call failed,
 * which Pi saves no compaction for.
 */
export const REQUEST_END_ENTRY = "fm-request-end";

/** One model request the session's runtime sent (`observeRequests`). */
export type ObservedRequest = {
  /** Its place among the session's requests, from 0. */
  seq: number;
  /** The cache lifetime for the retention it sent, as `cacheLifetimeMs` reads it. */
  lifetimeMs: number | "off" | undefined;
  /** Set on a call a summary made, as opposed to a turn or a cache warm. */
  summary?: true;
  /**
   * Set when Pi's output clamp sent it less output than it asked, for lack of
   * room in the context window: a length stop on it is the context limit.
   */
  trimmed?: true;
  /** The output allowance it asked for, before Pi's clamp. */
  maxTokens?: number;
  /** Set when it failed once the provider timeout it was sent with had passed. */
  timedOut?: true;
  /** Set when it failed as too large for the model's context window. */
  overflowed?: true;
  /** When it ended (epoch ms), once it did. */
  endedAt?: number;
  /** Its final message, once it ended; what its provider reported is `reportedCountsOf` it. */
  message?: unknown;
};

type TimedAssistant = {
  role?: unknown;
  timestamp?: unknown;
  durationMs?: unknown;
  stopReason?: unknown;
};

/**
 * A request the provider failed or the app cut is not the previous request a
 * pause is measured from: the retry after it reads what the pause left.
 */
function failedRequest(message: unknown): boolean {
  const stop = (message as TimedAssistant | undefined)?.stopReason;
  return stop === "error" || stop === "aborted";
}

/**
 * When a saved entry's model request finished, or undefined for an entry that
 * is no finished request. A summary and a cache warm are requests too; the
 * entry's own stamp is when it was saved, as the request finished.
 */
function requestEnd(entry: unknown): number | undefined {
  const saved = entry as { type?: unknown; timestamp?: unknown; message?: TimedAssistant } | null;
  const stamp = typeof saved?.timestamp === "string" ? Date.parse(saved.timestamp) : Number.NaN;
  if (saved?.type === "compaction" || saved?.type === "usage")
    return Number.isNaN(stamp) ? undefined : stamp;
  const kept = saved as { type?: unknown; customType?: unknown; data?: { endedAt?: unknown } };
  if (kept?.type === "custom" && kept.customType === REQUEST_END_ENTRY)
    return typeof kept.data?.endedAt === "number" ? kept.data.endedAt : undefined;
  const message = saved?.type === "message" ? saved.message : undefined;
  if (message?.role !== "assistant" || failedRequest(message)) return undefined;
  if (typeof message.timestamp === "number" && typeof message.durationMs === "number")
    return message.timestamp + message.durationMs;
  return Number.isNaN(stamp) ? undefined : stamp;
}

/**
 * When the newest saved request that finished before `start` ended. Entries
 * are in the order saved, not finished: a failed summary's kept end is saved
 * after a newer cache warm's.
 */
function previousRequestEnd(entries: readonly unknown[], start: number): number | undefined {
  let newest: number | undefined;
  for (const entry of entries) {
    const end = requestEnd(entry);
    if (end !== undefined && end <= start && (newest === undefined || end > newest)) newest = end;
  }
  return newest;
}

/**
 * Whether a turn's cache read covered under half its prompt (input, cache
 * read and cache write), from the counts the provider reported; undefined
 * when a missing count could still change the answer. A protocol whose
 * prompt total holds its cache reads and writes (`promptTotal`) settles it
 * without a separate write count.
 */
function readUnderHalf(usage: FmUsage, promptTotal: number | undefined): boolean | undefined {
  if (usage.cacheRead === undefined) return undefined;
  if (promptTotal !== undefined) return usage.cacheRead * 2 < promptTotal;
  // Under half: the read is smaller than the rest of the prompt, whose known part is a floor.
  if (usage.cacheRead < (usage.input ?? 0) + (usage.cacheWrite ?? 0)) return true;
  return usage.input !== undefined && usage.cacheWrite !== undefined ? false : undefined;
}

/**
 * A turn request's facts (docs/usage.md, "What a request was"): how long the
 * conversation sat since its previous request ended, and whether the request
 * read the conversation again because the cache had lapsed.
 */
function turnRequest(
  message: unknown,
  usage: FmUsage,
  previousEnd: number | undefined,
  lifetimeMs: number | "off" | undefined,
): UsageRequest {
  const turn = withMeasured({ kind: "turn" as const }, message);
  const start = (message as { timestamp?: unknown } | null)?.timestamp;
  if (typeof start !== "number" || previousEnd === undefined || start < previousEnd) return turn;
  const pauseMs = start - previousEnd;
  if (lifetimeMs === "off") return { ...turn, pauseMs };
  const assumed = lifetimeMs === undefined ? { assumedLifetime: true as const } : {};
  // A pause the cache outlives is no re-read, whatever the counts.
  if (pauseMs <= (lifetimeMs ?? UNLISTED_CACHE_LIFETIME_MS))
    return { ...turn, pauseMs, reread: false, ...assumed };
  const underHalf = readUnderHalf(
    measuredUsage(message, usage),
    reportedCountsOf(message)?.promptTotal,
  );
  if (underHalf === undefined) return { ...turn, pauseMs };
  return { ...turn, pauseMs, reread: underHalf, ...assumed };
}

/**
 * A failed request the provider measured nothing for: refused before it
 * streamed, with Pi's initialized zero usage, or a custom connection's
 * attempt whose counts stayed unknown. It keeps its record as before, but no
 * request mark, so it takes no wake and is no turn of the conversation.
 */
function refused(usage: FmUsage, measured: readonly MeasuredCount[] | undefined): boolean {
  return (
    !measured?.length && !usage.input && !usage.output && !usage.cacheRead && !usage.cacheWrite
  );
}

/**
 * One subscription's completed housekeeping calls, never a replay of saved
 * history. With a clock, each request's usage says what the request was.
 */
export function piSessionEvents(
  taskId: string,
  provider?: () => string | undefined,
  clock?: PiRequestClock,
): (event: unknown) => SessionEvent[] {
  let compactionEnded = false;
  let running = false;
  // When the newest finished request ended, and that end as the current request began.
  let lastEnd: number | undefined;
  let endBeforeCurrent: number | undefined;
  // The first request the running summary made, by its place among the session's requests.
  let summaryFrom: number | undefined;
  // A request's end never moves the clock back: an older summary call that
  // ended before a newer warm is not the conversation's newest request.
  const advance = (end: number) => {
    lastEnd = lastEnd === undefined ? end : Math.max(lastEnd, end);
  };
  const marked = (event: unknown, events: SessionEvent[]): SessionEvent[] => {
    if (!clock) return events;
    const type = (event as { type?: unknown } | null)?.type;
    const assistant = (event as { message?: TimedAssistant } | null)?.message;
    if (assistant?.role === "assistant" && type === "message_start") {
      // Read before Pi saves this response, which would otherwise be its own predecessor.
      const start = typeof assistant.timestamp === "number" ? assistant.timestamp : Infinity;
      endBeforeCurrent = lastEnd ?? previousRequestEnd(clock.entries(), start);
      const shared = clock.shared?.();
      if (shared) shared.turn = { start, previousEnd: endBeforeCurrent };
    }
    if (type === "compaction_start") {
      summaryFrom = (clock.requests?.().at(-1)?.seq ?? -1) + 1;
      const shared = clock.shared?.();
      if (shared) shared.summaryFrom = summaryFrom;
    }
    if (assistant?.role === "assistant" && type === "message_end" && !failedRequest(assistant)) {
      lastEnd =
        typeof assistant.timestamp === "number" && typeof assistant.durationMs === "number"
          ? assistant.timestamp + assistant.durationMs
          : clock.now();
    }
    let summaryCalls: ObservedRequest[] | undefined;
    if (type === "compaction_end") {
      summaryCalls = takeSummaryCalls(event);
      // The newest summary call that went through is the conversation's newest
      // request, even when a later call of the same summary failed.
      const end = summaryCalls?.filter((call) => !failedRequest(call.message)).at(-1)?.endedAt;
      const compact = event as { aborted?: unknown; errorMessage?: unknown; result?: unknown };
      const saved = compact.result && !compact.aborted && !compact.errorMessage;
      if (end !== undefined) advance(end);
      else if (saved) advance(clock.now());
      // Pi saves no compaction for a summary that failed after a call went through.
      if (end !== undefined && !saved) clock.keepEnd?.(end);
    }
    // A summary or a cache warm the session saved is the conversation's newest request.
    if (type === "entry_appended") {
      const end = requestEnd((event as { entry?: unknown }).entry);
      if (end !== undefined) advance(end);
    }
    return events.map((seat) => {
      if (seat.type !== "turn_end") return markedSummary(seat);
      // A retried attempt's usage arrives without its message: a turn with no pause known.
      if ((event as { usageOnly?: unknown }).usageOnly === true) {
        if (!seat.usage) return seat;
        const measured = (event as { measured?: MeasuredCount[] }).measured;
        if (refused(seat.usage, measured))
          return { ...seat, usage: { ...seat.usage, measured: [] } };
        const request = {
          kind: "turn" as const,
          dropped: true as const,
          ...(measured ? { measured } : {}),
        };
        return { ...seat, usage: { ...seat.usage, request } };
      }
      const message = (event as { message?: unknown }).message;
      const start = (message as { timestamp?: unknown } | null)?.timestamp;
      const sent = clock
        .requests?.()
        .findLast(
          (request) =>
            (request.message as { timestamp?: unknown } | undefined)?.timestamp === start,
        );
      // A request that went through with no usage object at all had no
      // record before; it rides beside the usage, for Observe alone.
      const observed = !seat.usage && sent !== undefined && !failedRequest(message);
      const usage = seat.usage ?? (observed ? {} : undefined);
      if (!usage) return seat;
      if (failedRequest(message) && refused(usage, measuredCounts(message)))
        return { ...seat, usage: { ...usage, measured: [] } };
      // A listener subscribed after this request began takes its predecessor from the one it replaced.
      const handed = clock.shared?.().turn;
      const previousEnd =
        endBeforeCurrent ?? (handed && handed.start === start ? handed.previousEnd : undefined);
      const request = turnRequest(
        message,
        usage,
        previousEnd,
        sent ? sent.lifetimeMs : clock.cacheLifetimeMs(),
      );
      return observed
        ? { ...seat, observed: { request } }
        : { ...seat, usage: { ...usage, request } };
    });
    function markedSummary(seat: SessionEvent): SessionEvent {
      if (type !== "compaction_end" || seat.type !== "tool_end") return seat;
      const usage = summaryUsage(seat.usage, summaryCalls);
      if (!usage) return seat;
      const { measured, ...counts } = usage as FmUsage & { measured?: MeasuredCount[] };
      const request = { kind: "summary" as const, ...(measured ? { measured } : {}) };
      // Pi gave no combined result, so no accounting reader had a record.
      if (!seat.usage) return { ...seat, observed: { ...counts, request } };
      return { ...seat, usage: { ...counts, request } };
    }
  };
  /**
   * The calls the running summary made, by request identity: a cache warm Pi
   * sends while the summary runs shares the runtime but is no summary call.
   * Undefined when nothing observes the session's requests. The first
   * listener to read Pi's completion ends the summary for every listener, so
   * a later completion with no start of its own (an overflow recovery's)
   * never takes an earlier summary's calls again.
   */
  function takeSummaryCalls(event: unknown): ObservedRequest[] | undefined {
    const local = summaryFrom;
    summaryFrom = undefined;
    const shared = clock?.shared?.();
    const ended = shared?.summaryEnded;
    if (ended && ended.event === event) return ended.calls;
    const from = local ?? shared?.summaryFrom;
    const requests = clock?.requests?.();
    const calls =
      requests && from !== undefined
        ? requests.filter((request) => request.seq >= from && request.summary && request.message)
        : undefined;
    if (shared) {
      shared.summaryFrom = undefined;
      shared.summaryEnded = { event, calls };
    }
    return calls;
  }
  /**
   * A summary's usage. Pi's combined result stays the record's counts, as
   * Settings has always read them; each request it made, once, rides beside
   * it (`requests`) for Observe when Pi made several (a split summary, or a
   * retried call). When Pi leaves no combined result (a later call failed),
   * Settings had no record, so the calls that went through are Observe's alone.
   */
  function summaryUsage(
    combined: FmUsage | undefined,
    calls: readonly ObservedRequest[] | undefined,
  ): FmUsage | undefined {
    if (!calls?.length) return combined;
    const each = calls.flatMap((request) => {
      const failed = failedRequest(request.message);
      // A call that went through is a request even when its reply carried no counts.
      const usage = usageFromMessage(request.message) ?? (failed ? undefined : {});
      if (!usage || (failed && refused(usage, measuredCounts(request.message)))) return [];
      return [withMeasured(usage, request.message)];
    });
    if (!combined) return each.length ? { requests: each } : undefined;
    if (each.length === 0) return combined;
    if (each.length === 1) {
      const measured = (each[0] as { measured?: MeasuredCount[] }).measured;
      return measured ? ({ ...combined, measured } as FmUsage) : combined;
    }
    return { ...combined, requests: each };
  }
  return (event) => marked(event, translated(event));
  function translated(event: unknown): SessionEvent[] {
    const type = (event as { type?: unknown } | null)?.type;
    if (type === "agent_start") running = true;
    if (type === "agent_end") running = false;
    if (type === "compaction_start") compactionEnded = false;
    if (type === "compaction_end") {
      if (compactionEnded) return [];
      compactionEnded = true;
    }
    const events = seatEventsFromPiEvent(event, taskId, provider?.());
    if (!running) return events;
    // A fold inside the agent's run comes before its next model request
    // (Pi's threshold fold before the next response), so the turn goes on.
    // A fold after the run's last request comes after agent_end.
    return events.map((seat) =>
      seat.type === "context_compacted" ? { ...seat, turn: "goes-on" as const } : seat,
    );
  }
}

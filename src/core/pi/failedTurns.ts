import { type AssistantMessage, isContextOverflow } from "@earendil-works/pi-ai";
import { isCustomApiProvider } from "@shared/customApi";
import { outputCapErrorMessage } from "../session/bounds";
import { measuredCounts, type ObservedRequest, usageFromMessage } from "./piEvents";
import { rememberReportedCounts, reportedCountsOf } from "./usagePresence";

/**
 * How a rolling Pi session's failed turns reach its owner: a failed reply's
 * thinking is dropped (`stripFailedThinking`), a turn the host cut
 * carries the cut's words (`rewriteTimedOutTurn`), a reply cut short never
 * stands as an answer (`cutShortTurn`), and an attempt Pi recovers inside
 * the same prompt is held until Pi decides (`holdingRecoverableAttempt`).
 */

/**
 * Drop thinking blocks from assistant messages that ended in error or
 * abort. Pi's transformMessages skips those messages when building the
 * next provider request, but convertToLlm (compaction) does not, and a
 * resumed JSONL still has the blob. Stripping the live session state (and
 * the same walk on resume) is what stops a 280k thinking runaway from
 * becoming the next turn's 174k input.
 */
export function stripFailedThinking(messages: unknown): void {
  if (!Array.isArray(messages)) return;
  for (const message of messages) {
    if (!message || typeof message !== "object") continue;
    const typed = message as { role?: unknown; stopReason?: unknown; content?: unknown };
    if (typed.role !== "assistant") continue;
    if (typed.stopReason !== "error" && typed.stopReason !== "aborted") continue;
    if (!Array.isArray(typed.content)) continue;
    typed.content = typed.content.filter((block) => {
      if (!block || typeof block !== "object") return true;
      return (block as { type?: unknown }).type !== "thinking";
    });
  }
}

/**
 * Rewrite the turn_end of a turn an `abort(failure)` cut as a provider error
 * carrying that failure, so the feed and card fire with the cut's words. A
 * cut mid-reply ends the turn aborted; one that lands between turns (after a
 * tool ran, or at the model-turn cap) ends the next request in Pi's own
 * error ("This operation was aborted") - either way the cut is why.
 */
export function rewriteTimedOutTurn(event: unknown, cut: boolean, errorMessage: string): unknown {
  if (!cut || !event || typeof event !== "object") return event;
  const typed = event as { type?: unknown; message?: unknown };
  if (typed.type !== "turn_end") return event;
  if (!typed.message || typeof typed.message !== "object") {
    return {
      ...typed,
      message: { stopReason: "error", errorMessage },
    };
  }
  const message = typed.message as { stopReason?: unknown; errorMessage?: unknown };
  const stopped =
    message.stopReason === "aborted" ||
    message.stopReason === "error" ||
    message.stopReason === undefined;
  if (!stopped) return event;
  const rewritten = { ...message, stopReason: "error", errorMessage };
  // The copy keeps what the provider reported, so a count it left out stays unmeasured.
  const reported = reportedCountsOf(message);
  if (reported) rememberReportedCounts(rewritten, reported);
  return { ...typed, message: rewritten };
}

/**
 * The failure a reply cut for lack of room becomes. Pi's `isContextOverflow`
 * reads it as the context limit, so the turn is held while Pi summarizes and
 * retries, as a provider's own overflow error is.
 */
// i18n-exempt: a turn's failure text; a person reads the catalog's conversation-full line or the first mate's recovery note for it
export const ROOM_CUT_TEXT =
  "The reply was cut short because this request exceeds the context window.";

/** The failed turns `cutShortTurn` made of a reply cut at its whole allowance, held as an overflow is. */
const cappedTurns = new WeakSet<object>();

/**
 * A turn whose reply stopped for length never ends with its cut words as
 * its answer. On a request Pi's clamp trimmed for lack of room
 * (`ObservedRequest.trimmed`) it ends as the context limit, carrying
 * `ROOM_CUT_TEXT`; a custom connection raises the same limit itself
 * (`readCustomApiWithPi`). On a request with its whole allowance it ends as
 * a failed turn naming that allowance (`outputCapErrorMessage`), as the
 * Claude seat's does, unless the reply called a tool: Pi fails those calls
 * back to the model and the turn goes on. Either copy of the turn_end
 * carries none of the cut words; Pi's own message is not touched, so its
 * summary and retry run as before. The turn's request is the one whose
 * final message is this turn's, found by its timestamp; any other event
 * passes as it came.
 */
export function cutShortTurn(event: unknown, requests: readonly ObservedRequest[]): unknown {
  if (!event || typeof event !== "object") return event;
  const typed = event as { type?: unknown; message?: unknown };
  if (typed.type !== "turn_end" || !typed.message || typeof typed.message !== "object") {
    return event;
  }
  const message = typed.message as {
    stopReason?: unknown;
    timestamp?: unknown;
    content?: unknown;
    provider?: unknown;
    usage?: { output?: unknown };
  };
  if (message.stopReason !== "length") return event;
  const request = requests.findLast(
    (sent) =>
      sent.summary !== true &&
      (sent.message as { timestamp?: unknown } | undefined)?.timestamp === message.timestamp,
  );
  let rewritten: object;
  if (request?.trimmed) {
    rewritten = { ...message, stopReason: "error", errorMessage: ROOM_CUT_TEXT, content: [] };
  } else {
    // `failToolCallsFromTruncatedMessage` answers each call with an error the model reads next.
    if (Array.isArray(message.content) && message.content.some(isToolCall)) return event;
    // A custom connection's full-length reply is kept (`readCustomApiWithPi`, INF-202).
    if (typeof message.provider === "string" && isCustomApiProvider(message.provider)) return event;
    const output = message.usage?.output;
    const allowance = request?.maxTokens ?? (typeof output === "number" ? output : 0);
    rewritten = {
      ...message,
      stopReason: "error",
      errorMessage: outputCapErrorMessage(allowance),
      content: [],
    };
    cappedTurns.add(rewritten);
  }
  // The copy keeps what the provider reported, so the attempt's usage is still measured.
  const reported = reportedCountsOf(message);
  if (reported) rememberReportedCounts(rewritten, reported);
  return { ...typed, message: rewritten };
}

function isToolCall(part: unknown): boolean {
  return Boolean(
    part && typeof part === "object" && (part as { type?: unknown }).type === "toolCall",
  );
}

export function eventType(event: unknown): string | undefined {
  if (!event || typeof event !== "object") return undefined;
  const type = (event as { type?: unknown }).type;
  return typeof type === "string" ? type : undefined;
}

/**
 * An attempt Pi retries inside the same prompt is not a failed turn.
 *
 * Overflow: Pi compacts and retries once. A custom connection raises that
 * overflow when the server says the request does not fit, or when Pi trimmed
 * the reply and the cut answer cannot stand; on every other Pi connection,
 * `cutShortTurn` raises it for a reply Pi trimmed for room that stopped for
 * length. A reply `cutShortTurn` failed at its whole allowance is held the
 * same way, since Pi summarizes and retries a length stop short of the
 * model's own allowance too. The failed turn_end waits until
 * compaction ends. It is dropped when that compaction will retry, and
 * delivered when Pi moves on without one (nothing to compact, a failed or
 * cancelled compaction, or a second overflow after the one retry).
 *
 * Any other provider error: Pi emits the failed turn_end, then agent_end
 * with willRetry, and retries inside the same prompt. The turn_end waits.
 * It is dropped when that retry succeeds, delivered when Pi will not retry
 * or the retry is cancelled, and delivered if the prompt settles while it
 * is still held. A later attempt supersedes the one being held.
 * Dropping keeps the attempt's measured usage and suppresses only its
 * failure and closing text.
 */
export function holdingRecoverableAttempt(
  deliver: (event: unknown) => void,
): (event: unknown) => void {
  let heldOverflow: unknown;
  let heldRetry: unknown;
  return (event) => {
    const type = eventType(event);
    if (heldOverflow !== undefined && type === "compaction_end") {
      const end = event as { willRetry?: unknown; errorMessage?: unknown };
      if (end.willRetry !== true || end.errorMessage) deliver(heldOverflow);
      else preserveMeasuredUsage(deliver, heldOverflow);
      heldOverflow = undefined;
    } else if (
      heldOverflow !== undefined &&
      (type === "message_start" || type === "turn_end" || type === "agent_settled")
    ) {
      deliver(heldOverflow);
      heldOverflow = undefined;
    }
    if (heldRetry !== undefined && type === "agent_end") {
      if ((event as { willRetry?: unknown }).willRetry !== true) {
        deliver(heldRetry);
        heldRetry = undefined;
      }
    } else if (heldRetry !== undefined && type === "auto_retry_end") {
      if ((event as { success?: unknown }).success !== true) deliver(heldRetry);
      else preserveMeasuredUsage(deliver, heldRetry);
      heldRetry = undefined;
    } else if (heldRetry !== undefined && (type === "turn_end" || type === "agent_settled")) {
      // A later attempt replaces the one held. The prompt ending still
      // delivers it: a failure must not vanish because its decision never came.
      if (type === "agent_settled") deliver(heldRetry);
      else preserveMeasuredUsage(deliver, heldRetry);
      heldRetry = undefined;
    }
    if (isOverflowTurnEnd(event) || isCappedTurnEnd(event)) {
      heldOverflow = event;
      return;
    }
    if (isRetriedErrorTurnEnd(event)) {
      heldRetry = event;
      return;
    }
    deliver(event);
  };
}

/**
 * The dropped attempt's measured usage, and nothing else. The usage is the
 * one already read from the attempt, provider included, so a custom request
 * with unknown counts keeps its empty record. The translator does not read
 * it again. No failure, no closing text.
 */
function preserveMeasuredUsage(deliver: (event: unknown) => void, event: unknown): void {
  const message = (event as { message?: unknown }).message;
  const usage = usageFromMessage(message);
  if (!usage) return;
  const measured = measuredCounts(message);
  deliver({ type: "turn_end", usageOnly: true, usage, ...(measured ? { measured } : {}) });
}

/** A provider-error turn_end that is not an overflow Pi recovers by compacting. */
function isRetriedErrorTurnEnd(event: unknown): boolean {
  if (!isFailedTurnEnd(event) || isOverflowTurnEnd(event)) return false;
  return (event as { message: { stopReason?: unknown } }).message.stopReason === "error";
}

function isOverflowTurnEnd(event: unknown): boolean {
  if (!isFailedTurnEnd(event)) return false;
  const message = (event as { message: AssistantMessage }).message;
  return (
    message.stopReason === "error" &&
    typeof message.errorMessage === "string" &&
    isContextOverflow(message)
  );
}

function isCappedTurnEnd(event: unknown): boolean {
  const message = (event as { type?: unknown; message?: unknown } | null)?.message;
  return eventType(event) === "turn_end" && typeof message === "object" && message !== null
    ? cappedTurns.has(message)
    : false;
}

export function isFailedTurnEnd(event: unknown): boolean {
  if (!event || typeof event !== "object") return false;
  const typed = event as { type?: unknown; message?: { stopReason?: unknown } };
  if (typed.type !== "turn_end" || !typed.message || typeof typed.message !== "object") {
    return false;
  }
  return typed.message.stopReason === "error" || typed.message.stopReason === "aborted";
}

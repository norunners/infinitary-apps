import {
  type AssistantMessage,
  createAssistantMessageEventStream,
  isContextOverflow,
} from "@earendil-works/pi-ai";
import { isMessageTooBig } from "@shared/plainProblem";
import type { ObservedRequest } from "./piEvents";
import type { ModelRuntime } from "./types";

/**
 * A rolling Pi session's summaries (issue #984). Pi summarizes a
 * conversation in one request that carries all of it, so that request gets
 * room of its own: the model's own output allowance, never the seat's
 * per-reply cap, and a provider timeout long enough to read a nearly full
 * window and write the summary. A summary that still could not be written
 * at the limit - too large for the window, cut short for room, or out of
 * time - ends the conversation: every later request it would send, summary
 * or reply, is answered at once as the context limit without reaching the
 * provider, so its owner opens a fresh conversation instead of paying for
 * the same failed summary on every turn.
 */

/**
 * The provider timeout a summary request is sent with: the ten minutes the
 * OpenAI and Anthropic SDKs default to. Pi forwards a timeout to most
 * providers as a limit on silence (time to the first response, or between
 * stream events), so this is the longest a summary may go without a word.
 * It replaces the reply's timeout, which is shorter: the first mate's 180
 * seconds, or Pi's five-minute default for a crewmate.
 */
export const SUMMARY_TIMEOUT_MS = 10 * 60_000;

/**
 * What every request of a conversation whose summary failed at the limit is
 * answered with. Pi's `isContextOverflow` reads it as the context limit, so
 * the turn ends as one and its owner's recovery opens a fresh conversation.
 */
// i18n-exempt: a turn's failure text; a person reads the catalog's conversation-full line or the first mate's recovery note for it
export const SUMMARY_FAILED_TEXT =
  "This conversation could not be summarized, and the next request exceeds the context window.";

/**
 * A summary call that could not be written at the limit: refused as too
 * large, failed once its timeout had passed, or stopped for length after
 * Pi's clamp trimmed its allowance for room. Another try sends the same
 * request again, with the conversation only longer.
 */
export function summaryAtLimit(request: ObservedRequest): boolean {
  if (request.summary !== true) return false;
  if (request.timedOut || request.overflowed) return true;
  const stopReason = (request.message as { stopReason?: unknown } | undefined)?.stopReason;
  return request.trimmed === true && stopReason === "length";
}

/**
 * A failed request the provider refused as too large: Pi's overflow reading,
 * and a request too big for the Codex client's connection, which it misses.
 */
export function failedTooLarge(message: AssistantMessage): boolean {
  return (
    message.stopReason === "error" &&
    (isContextOverflow(message) || isMessageTooBig(message.errorMessage ?? ""))
  );
}

/** A failed request that ended once the timeout it was sent with had passed. */
export function failedOutOfTime(
  message: Pick<AssistantMessage, "stopReason">,
  elapsedMs: number,
  timeoutMs: number | undefined,
): boolean {
  return message.stopReason === "error" && (timeoutMs ?? 0) > 0 && elapsedMs >= (timeoutMs ?? 0);
}

export type SummaryGuard = {
  runtime: ModelRuntime;
  /**
   * The conversation's summary failed at the limit: refuse every later
   * request, or only later summaries while `early` runs.
   */
  stop(): void;
  /**
   * Run the summary written before a prompt that already fits. One that
   * fails at the limit refuses every later summary at once but not the
   * prompt's own requests, since the prompt fits without it; true when it
   * did, so its owner stops the conversation before the next prompt.
   */
  early(run: () => Promise<unknown>): Promise<boolean>;
};

/**
 * A runtime whose summary requests get their own room, and which refuses
 * every request once `stop` is called, or once a summary call ran out of
 * time or was refused as too large: Pi retries a timed-out call three more
 * times with the same conversation, which would hold a crewmate for four
 * whole timeouts before it gives up. Pi's `completeSummarization` is the one
 * path every summary call takes and the only sender of retention `none`, as
 * `observeRequests` reads it.
 */
export function guardSummaries(
  runtime: ModelRuntime,
  timeoutMs: number = SUMMARY_TIMEOUT_MS,
): SummaryGuard {
  let stopped = false;
  let summariesStopped = false;
  let inEarly = false;
  const stop = () => {
    if (inEarly) summariesStopped = true;
    else stopped = true;
  };
  const stream: ModelRuntime["streamSimple"] = (model, context, options) => {
    if (stopped) return refused(model);
    if (options?.cacheRetention !== "none") return runtime.streamSimple(model, context, options);
    if (summariesStopped) return refused(model);
    // The session's model carries the seat's per-reply cap (`boundedModel`); the catalog's does not.
    const own = runtime.getModel(model.provider, model.id)?.maxTokens ?? 0;
    const asked = options.maxTokens ?? model.maxTokens;
    const sent = { ...options, timeoutMs };
    const sentAt = Date.now();
    const source = runtime.streamSimple(model, context, {
      ...sent,
      ...(own > asked ? { maxTokens: own } : {}),
    });
    // Registered before Pi awaits the result, so a retry Pi schedules after it is refused.
    void source.result().then(
      (message) => {
        if (
          failedTooLarge(message) ||
          failedOutOfTime(message, Date.now() - sentAt, sent.timeoutMs)
        )
          stop();
      },
      () => {},
    );
    return source;
  };
  const wrapped = new Proxy(runtime, {
    get(target, property) {
      if (property === "streamSimple") return stream;
      if (property === "completeSimple")
        return (...args: Parameters<typeof stream>) => stream(...args).result();
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return {
    runtime: wrapped,
    stop,
    early: async (run) => {
      inEarly = true;
      try {
        await run();
      } catch {
        // A failed summary before a prompt that fits fails nothing; whether it was at the limit is the answer.
      } finally {
        inEarly = false;
      }
      return summariesStopped;
    },
  };
}

function refused(model: Parameters<ModelRuntime["streamSimple"]>[0]) {
  const stream = createAssistantMessageEventStream();
  const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const message: AssistantMessage = {
    role: "assistant",
    content: [],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: { ...zero, totalTokens: 0, cost: { ...zero, total: 0 } },
    stopReason: "error",
    errorMessage: SUMMARY_FAILED_TEXT,
    timestamp: Date.now(),
  };
  stream.push({ type: "error", reason: "error", error: message });
  return stream;
}

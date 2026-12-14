import type { CacheRetention, Model } from "@earendil-works/pi-ai";
import { clampMaxTokensToContext } from "@earendil-works/pi-ai/api/simple-options";
import { getProviderEnvValue } from "@earendil-works/pi-ai/utils/provider-env";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import {
  customDefaultCacheRetention,
  customProtocolSchema,
  isCustomApiProvider,
} from "@shared/customApi";
import { customCacheRetention } from "./customCompaction";
import type { ObservedRequest } from "./piEvents";
import { failedOutOfTime, failedTooLarge } from "./summaryLimit";
import type { ModelRuntime } from "./types";
import {
  readReportedCounts,
  readsCounts,
  rememberReportedCounts,
  reportedCounts,
  reportedCountsOf,
} from "./usagePresence";

/**
 * The retention a request sends, resolved as Pi's adapters resolve it: the
 * request's own tier, else `PI_CACHE_RETENTION=long`, else short. A custom
 * connection sends the retention its file states, else its protocol's
 * default, whatever Pi asked for.
 */
export function sentRetention(
  model: Pick<Model<string>, "provider" | "id" | "api">,
  options:
    | { cacheRetention?: CacheRetention; env?: Parameters<typeof getProviderEnvValue>[1] }
    | undefined,
): CacheRetention {
  if (isCustomApiProvider(model.provider)) {
    // A connection with no stated retention sends its protocol's default, as customApiPi does.
    const protocol = customProtocolSchema.safeParse(model.api);
    return (
      customCacheRetention(model.provider, model.id) ??
      (protocol.success ? customDefaultCacheRetention(protocol.data) : "short")
    );
  }
  if (options?.cacheRetention) return options.cacheRetention;
  return getProviderEnvValue("PI_CACHE_RETENTION", options?.env) === "long" ? "long" : "short";
}

/**
 * How long the ChatGPT sign-in keeps a conversation's cached prefix, which
 * its models' catalog leaves out. Measured on a Pro plan with GPT-6.2 Sol:
 * a prefix read back after four or six minutes always hit, one of two missed
 * at eight, all hit from twelve to thirty, one of two at forty-five and at
 * sixty, and none at ninety or later. Five minutes is the span the cache was
 * always there for, so a pause past it is judged by the counts. The
 * sign-in refuses `prompt_cache_retention` and `prompt_cache_options` and
 * Pi's Codex driver sends neither, so short and long retention keep the same
 * cache; only `none`, which sends no cache key, keeps none.
 */
export const CHATGPT_SIGN_IN_CACHE_LIFETIME_MS = 5 * 60_000;

/** The model's cache lifetime for a retention; `off` when the request asks for none. */
export function retentionLifetimeMs(
  model: Pick<Model<string>, "promptCache" | "provider">,
  retention: CacheRetention,
): number | "off" | undefined {
  if (retention === "none") return "off";
  const seconds = model.promptCache?.[retention];
  if (seconds !== undefined) return seconds * 1000;
  return model.provider === "openai-codex" ? CHATGPT_SIGN_IN_CACHE_LIFETIME_MS : undefined;
}

const KEPT_REQUESTS = 32;

/**
 * Every model request a session's runtime sends - its turns, the calls a
 * summary makes and its cache warms - with the retention it sent, the counts
 * the provider's raw stream named, and its final message once it ends
 * (docs/usage.md, "What a request was").
 */
export function observeRequests(
  runtime: ModelRuntime,
  customSummaryBudget?: () => number | undefined,
): {
  runtime: ModelRuntime;
  requests: readonly ObservedRequest[];
} {
  const requests: ObservedRequest[] = [];
  let sent = 0;
  const observe = (...[model, context, options]: Parameters<ModelRuntime["streamSimple"]>) => {
    const counts = readsCounts(model.api) ? reportedCounts() : undefined;
    let forwarded = false;
    // Pi's completeSummarization alone requests retention "none"; turns
    // and cache warms never name it in the request options.
    const summary = options?.cacheRetention === "none";
    const request: ObservedRequest = {
      seq: sent++,
      lifetimeMs: retentionLifetimeMs(model, sentRetention(model, options)),
      ...(summary ? { summary: true } : {}),
    };
    // The clamp Pi's adapters apply to every request's output allowance (`buildBaseOptions`), on
    // the transcript Pi's runtime hands them, its instructions included.
    const asked = options?.maxTokens ?? model.maxTokens;
    if (asked > 0) request.maxTokens = asked;
    if (asked > 0 && clampMaxTokensToContext(model, normalizeContext(context), asked) < asked)
      request.trimmed = true;
    const sentAt = Date.now();
    requests.push(request);
    // Only the newest requests are read: the turn that just ended, or the calls of the summary running.
    if (requests.length > KEPT_REQUESTS) requests.shift();
    const source = runtime.streamSimple(model, context, {
      ...options,
      onProviderStreamEvent: async (data, served) => {
        forwarded = true;
        if (counts) readReportedCounts(model.api, data, counts);
        await options?.onProviderStreamEvent?.(data, served);
      },
    });
    // Registered before Pi awaits the result, so the request is complete when
    // Pi's own continuation (a turn's end, a summary's next call) runs.
    void source.result().then(
      (message) => {
        request.endedAt = Date.now();
        if (failedOutOfTime(message, request.endedAt - sentAt, options?.timeoutMs))
          request.timedOut = true;
        if (failedTooLarge(message)) request.overflowed = true;
        // A stream the app owns (a custom connection, a local model) states its
        // own counts; a provider that forwards no raw events leaves Pi's usage as reported.
        const reported = reportedCountsOf(message) ?? (forwarded ? counts : undefined);
        if (reported) rememberReportedCounts(message, reported);
        // Only what the ledger reads, never the reply's content.
        const kept = {
          role: message.role,
          provider: message.provider,
          timestamp: message.timestamp,
          stopReason: message.stopReason,
          usage: message.usage,
          ...(message.diagnostics ? { diagnostics: message.diagnostics } : {}),
        };
        if (reported) rememberReportedCounts(kept, reported);
        request.message = kept;
      },
      () => {},
    );
    return { source, request };
  };
  const send: ModelRuntime["streamSimple"] = (...args) => observe(...args).source;
  const stream: ModelRuntime["streamSimple"] = (model, context, options) => {
    const budget =
      options?.cacheRetention === "none" && isCustomApiProvider(model.provider)
        ? customSummaryBudget?.()
        : undefined;
    // `guardSummaries` raises a summary's request limit above the seat's per-reply copy of the model.
    if (budget === undefined || budget >= (options?.maxTokens ?? model.maxTokens))
      return send(model, context, options);

    const { source: first, request } = observe(model, context, { ...options, maxTokens: budget });
    // Pi rejects a length-stopped summary. Keep both requests in the ledger,
    // but give Pi only the selected response, never the discarded partial summary.
    let selected: Promise<typeof first> | undefined;
    const response = () =>
      (selected ??= first.result().then((message) =>
        // A larger limit fits no prompt the window refused and wakes no silent server
        // (docs/firstmate-runaway-hardening.md), so those two end with the capped attempt.
        (message.stopReason === "length" || message.stopReason === "error") &&
        !request.overflowed &&
        !request.timedOut &&
        !options?.signal?.aborted
          ? send(model, context, options)
          : first,
      ));
    return new Proxy(first, {
      get(target, property) {
        if (property === "result") return async () => (await response()).result();
        if (property === Symbol.asyncIterator)
          return async function* () {
            yield* await response();
          };
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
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
  return { runtime: wrapped, requests };
}

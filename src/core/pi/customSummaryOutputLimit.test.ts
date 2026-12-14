import {
  createAssistantMessageEventStream,
  type Model,
  normalizeContext,
} from "@earendil-works/pi-ai";
import { streamSimple as streamCompletions } from "@earendil-works/pi-ai/api/openai-completions";
import { expect, it } from "vitest";
import { CustomApiError } from "./customApiPolicy";
import { customApiStream } from "./customApiStream";
import type { CustomApiTransport } from "./customApiTransport";
import { observeRequests } from "./requestObserver";
import { guardSummaries } from "./summaryLimit";
import type { ModelRuntime } from "./types";

const model: Model<"openai-completions"> = {
  id: "summary-48k",
  name: "48k Chat model",
  api: "openai-completions",
  provider: "openai",
  baseUrl: "http://127.0.0.1:9/v1",
  reasoning: true,
  input: ["text"],
  contextWindow: 49_152,
  maxTokens: 8_192,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

const context = normalizeContext({
  messages: [
    { role: "user", content: "Summarize the meeting notes about the release.", timestamp: 0 },
  ],
});

const partial = "The release is ready, but";
const complete = "The release is ready after the migration check passes.";

type Finish = "stop" | "length" | "refused" | "too-large";

function chatServer(
  first: Finish,
  second: Finish,
  cancel?: AbortController,
  catalog: Model<"openai-completions"> = model,
) {
  const limits: number[] = [];
  let finish: Finish = first;
  const reply = (body: string) => {
    const sent = JSON.parse(body);
    const limit = sent.max_completion_tokens ?? sent.max_tokens;
    limits.push(limit);
    finish = limits.length === 1 ? first : second;
    // A capped max_tokens below the thinking budget, which Anthropic-style servers refuse.
    if (finish === "refused")
      return Response.json(
        { error: { message: "max_tokens must be greater than thinking.budget_tokens" } },
        { status: 400 },
      );
    if (finish === "too-large")
      return Response.json(
        { error: { message: "Request exceeds the context window." } },
        { status: 400 },
      );
    const frames = [
      {
        choices: [
          {
            index: 0,
            delta: { role: "assistant", content: finish === "length" ? partial : complete },
          },
        ],
      },
      { choices: [{ index: 0, delta: {}, finish_reason: finish }] },
      {
        choices: [],
        usage: {
          prompt_tokens: 12_000,
          completion_tokens: finish === "length" ? limit : Math.min(limit, 3_500),
        },
      },
    ];
    const stream = frames
      .map(
        (frame) =>
          `data: ${JSON.stringify({ id: "chatcmpl-summary", model: model.id, ...frame })}\n\n`,
      )
      .join("");
    return new Response(`${stream}data: [DONE]\n\n`, {
      headers: { "content-type": "text/event-stream" },
    });
  };
  const transport: CustomApiTransport = {
    request: async (_operation, body) => {
      const response = reply(body ?? "");
      // The real transport reads an overflow from the error reply (`customApiTransport.ts`).
      if (finish === "too-large") throw new CustomApiError("context-limit", response.status);
      return response;
    },
    assertSafeOutput: () => {
      if (limits.length === 1) cancel?.abort();
    },
    close: () => undefined,
  };
  const custom = customApiStream(async () => ({
    transport,
    release: () => undefined,
    generation: {
      protocol: "openai-completions",
      model: model.id,
      limits: { context: catalog.contextWindow, output: catalog.maxTokens },
      storage: { kind: "no-store" },
    },
  }));
  const runtime = {
    getModel: (provider: string, id: string) =>
      id === catalog.id ? { ...catalog, provider } : undefined,
    streamSimple: (served, sent, options) =>
      served.provider === model.provider
        ? streamCompletions(model, normalizeContext(sent), {
            ...options,
            apiKey: "scratch",
            fetch: async (_url, request) => reply(String(request?.body)),
          })
        : custom(served, normalizeContext(sent), options),
  } satisfies Pick<ModelRuntime, "streamSimple" | "getModel">;
  return { limits, runtime: runtime as ModelRuntime };
}

// docs/custom-api.md: try the reserved output budget first
// for a custom summary; if the cap cuts the summary short or the attempt fails, try
// once at the normal model limit so the cap cannot prevent that attempt. A capped attempt
// refused as too large ends there (docs/firstmate-runaway-hardening.md, "A summary that
// cannot be written at the limit").
it("keeps summary retries within the chosen request policy", async () => {
  const budgets = [
    { available: undefined, customLimit: 8_192 },
    { available: 1, customLimit: 1 },
    { available: 3_072, customLimit: 3_072 },
    { available: 8_192, customLimit: 8_192 },
    { available: 16_384, customLimit: 8_192 },
  ];
  for (const { available, customLimit } of budgets) {
    for (const provider of ["fm-custom-0123456789abcdef", "openai"]) {
      for (const summary of [false, true]) {
        const firstLimit = provider !== "openai" && summary ? customLimit : 8_192;
        for (const first of ["stop", "length", "refused", "too-large"] as const) {
          for (const second of ["stop", "length", "refused", "too-large"] as const) {
            const { limits, runtime } = chatServer(first, second);
            const observed = observeRequests(runtime, () => available);
            const options = summary ? { cacheRetention: "none" as const } : undefined;
            const source = observed.runtime.streamSimple({ ...model, provider }, context, options);
            const result = await source.result();
            const retried = (first === "length" || first === "refused") && firstLimit !== 8_192;
            const expected = retried ? second : first;
            const reasons = {
              stop: "stop",
              length: "length",
              refused: "error",
              "too-large": "error",
            };
            const caseName = `${provider} ${summary ? "summary" : "turn"}, ${available}: ${first}, ${second}`;
            expect(limits, caseName).toEqual(retried ? [firstLimit, 8_192] : [firstLimit]);
            expect(result.stopReason, caseName).toBe(reasons[expected]);
            expect(observed.requests, caseName).toHaveLength(retried ? 2 : 1);
            for (const [index, finish] of (retried ? [first, second] : [first]).entries()) {
              const request = observed.requests[index];
              expect(request?.summary, caseName).toBe(options ? true : undefined);
              expect(request?.message, caseName).toMatchObject({ stopReason: reasons[finish] });
            }
            if (retried && expected === "stop") {
              const text = [];
              for await (const event of source) {
                if (event.type === "text_delta") text.push(event.delta);
              }
              expect(result.content).toEqual([{ type: "text", text: complete }]);
              expect(text.join("")).toBe(complete);
              expect(limits).toEqual([firstLimit, 8_192]);
            }
          }
        }
      }
    }
  }
});

it("does not start the fallback after the caller cancels the capped summary", async () => {
  // docs/custom-api.md: saving room never restarts a summary the person cancelled.
  const cancel = new AbortController();
  const { limits, runtime } = chatServer("length", "stop", cancel);
  const observed = observeRequests(runtime, () => 3_072);
  await observed.runtime.completeSimple(
    { ...model, provider: "fm-custom-0123456789abcdef" },
    context,
    {
      cacheRetention: "none",
      signal: cancel.signal,
    },
  );
  expect(limits).toEqual([3_072]);
  expect(observed.requests).toMatchObject([{ message: { stopReason: "length" } }]);
});

it("caps a summary below the raised limit the summary guard asks for", async () => {
  // `guardSummaries` raises a summary to the connection's own output limit
  // while the first mate's session model carries the seat's 8,192-token per-reply copy.
  const catalog = { ...model, maxTokens: 32_768 };
  const { runtime } = chatServer("length", "stop", undefined, catalog);
  const observed = observeRequests(runtime, () => 12_000);
  const guard = guardSummaries(observed.runtime);
  const seat = { ...model, provider: "fm-custom-0123456789abcdef", maxTokens: 8_192 };
  const result = await guard.runtime
    .streamSimple(seat, context, { cacheRetention: "none" })
    .result();
  expect(result.stopReason).toBe("stop");
  expect(observed.requests.map((request) => request.maxTokens)).toEqual([12_000, 32_768]);
});

it("ends with a capped summary that ran out of time, with no second request", async () => {
  // docs/firstmate-runaway-hardening.md: no request follows a summary call that ran out of time.
  let sent = 0;
  const silent = {
    streamSimple: (served, _context, options) => {
      sent++;
      const stream = createAssistantMessageEventStream();
      setTimeout(
        () => {
          const message = {
            role: "assistant" as const,
            content: [],
            api: served.api,
            provider: served.provider,
            model: served.id,
            usage: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 0,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            stopReason: "error" as const,
            errorMessage: "Request timed out.",
            timestamp: Date.now(),
          };
          stream.push({ type: "error", reason: "error", error: message });
        },
        (options?.timeoutMs ?? 0) + 5,
      );
      return stream;
    },
  } satisfies Pick<ModelRuntime, "streamSimple">;
  const observed = observeRequests(silent as ModelRuntime, () => 3_072);
  const result = await observed.runtime
    .streamSimple({ ...model, provider: "fm-custom-0123456789abcdef" }, context, {
      cacheRetention: "none",
      timeoutMs: 20,
    })
    .result();
  expect(result.stopReason).toBe("error");
  expect(sent).toBe(1);
  expect(observed.requests).toMatchObject([{ maxTokens: 3_072, timedOut: true }]);
});

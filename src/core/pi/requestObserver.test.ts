import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AssistantMessage,
  type Context,
  createAssistantMessageEventStream,
  type Model,
  normalizeContext,
} from "@earendil-works/pi-ai";
import { streamSimple as streamCompletions } from "@earendil-works/pi-ai/api/openai-completions";
import { afterEach, describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { UsageStore } from "../storage/usageStore";
import { customApiStream } from "./customApiStream";
import type { CustomApiTransport } from "./customApiTransport";
import { setCustomCacheRetention } from "./customCompaction";
import { holdingRecoverableAttempt, rewriteTimedOutTurn } from "./failedTurns";
import { type PiSessionShared, piSessionEvents, REQUEST_END_ENTRY } from "./piEvents";
import { observeRequests, retentionLifetimeMs } from "./requestObserver";
import type { ModelRuntime } from "./types";
import { rememberReportedCounts, type UsageCount } from "./usagePresence";

/**
 * The captain's ask: long crewmate sessions pay again to re-read their
 * conversation. The ledger judges a turn after a pause from the counts the
 * provider reported and the cache retention the request sent, and records
 * each model request a summary made.
 */
describe("the requests a session's runtime sent", () => {
  const MINUTE = 60_000;
  const model: Model<"openai-completions"> = {
    id: "scratch-model",
    name: "Scratch model",
    api: "openai-completions",
    provider: "scratch",
    baseUrl: "http://127.0.0.1:9/v1",
    reasoning: false,
    input: ["text"],
    contextWindow: 200_000,
    maxTokens: 4_000,
    cost: { input: 1, output: 4, cacheRead: 0.1, cacheWrite: 1 },
    promptCache: { short: 300, long: 3_600 },
  };
  const context: Context = { messages: [{ role: "user", content: "go on", timestamp: 0 }] };

  /**
   * A local stand-in for an OpenAI-compatible server: one streamed reply whose
   * final chunk carries these usage fields (none when undefined), after any
   * earlier usage snapshots.
   */
  function server(usage: object | undefined, snapshots: object[] = []): ModelRuntime {
    const body = [
      { choices: [{ index: 0, delta: { role: "assistant", content: "Done." } }] },
      ...snapshots.map((snapshot) => ({ choices: [], usage: snapshot })),
      { choices: [{ index: 0, delta: {}, finish_reason: "stop" }], ...(usage ? { usage } : {}) },
    ]
      .map((chunk) => `data: ${JSON.stringify({ id: "r", model: model.id, ...chunk })}\n\n`)
      .join("");
    const fetch = async () =>
      new Response(`${body}data: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    return {
      streamSimple: (served, sent, options) =>
        streamCompletions(served as Model<"openai-completions">, normalizeContext(sent), {
          ...options,
          apiKey: "scratch",
          fetch,
        }),
    } as ModelRuntime;
  }

  /**
   * A turn that went through 12 minutes before the reply `runtime` sends,
   * on a session whose clock lists the short five-minute tier; the reply's mark.
   */
  async function afterTwelveMinutes(
    runtime: ModelRuntime,
    env?: Record<string, string>,
    served: Model<"openai-completions"> = model,
  ) {
    return (await turnAfterTwelveMinutes(runtime, env, served)).request;
  }

  /**
   * As `afterTwelveMinutes`, with the ledger row it leaves (the figures
   * Settings reads and the counts the provider measured) and Observe's
   * account of the record.
   */
  async function turnAfterTwelveMinutes(
    runtime: ModelRuntime,
    env?: Record<string, string>,
    served: Model<"openai-completions"> = model,
    cut?: string,
  ) {
    const observed = observeRequests(runtime);
    const message = await observed.runtime
      .streamSimple(served, context, env ? { env } : {})
      .result();
    // A cut mid-reply ends it aborted; the session rewrites that turn's end as the cut's error.
    if (cut) message.stopReason = "aborted";
    const translate = piSessionEvents("task", () => served.provider, {
      cacheLifetimeMs: () => 5 * MINUTE,
      entries: () => [],
      now: () => message.timestamp,
      requests: () => observed.requests,
    });
    const earlier = {
      role: "assistant",
      timestamp: message.timestamp - 12 * MINUTE - 2_000,
      durationMs: 2_000,
      stopReason: "stop",
      usage: message.usage,
    };
    translate({ type: "message_start", message: earlier });
    translate({ type: "message_end", message: earlier });
    translate({ type: "turn_end", message: earlier, toolResults: [] });
    translate({ type: "message_start", message });
    translate({ type: "message_end", message });
    const end = { type: "turn_end", message, toolResults: [] };
    const ended = translate(cut ? rewriteTimedOutTurn(end, true, cut) : end);
    const usage = ended.find((event) => event.type === "turn_end")?.usage;
    const db = openInMemoryDatabase();
    const store = new UsageStore(db);
    if (usage) store.record({ taskId: "long-task", model: served, at: Date.now(), usage });
    const row = db
      .prepare(
        "SELECT input, cache_read AS cacheRead, cost, measured_counts AS measured FROM usage_events",
      )
      .get() as {
      input: number | null;
      cacheRead: number | null;
      cost: number | null;
      measured: string | null;
    };
    const observe = store.requestsOf("long-task", 1)?.kinds[0];
    return { request: usage?.request, row, observe };
  }

  it("leaves a re-read open when the provider omitted its cache count, and calls it one when it reported zero", async () => {
    // Pi writes zero for both; only the raw reply says which one the provider measured.
    expect(
      await afterTwelveMinutes(server({ prompt_tokens: 150_000, completion_tokens: 600 })),
    ).toEqual({ kind: "turn", measured: ["input", "output"], pauseMs: 12 * MINUTE });
    expect(
      await afterTwelveMinutes(
        server({
          prompt_tokens: 150_000,
          completion_tokens: 600,
          prompt_tokens_details: { cached_tokens: 0 },
        }),
      ),
    ).toEqual({
      kind: "turn",
      measured: ["input", "output", "cacheRead"],
      pauseMs: 12 * MINUTE,
      reread: true,
    });
  });

  it("measures the pause against the tier the request sent when PI_CACHE_RETENTION asks for the long one", async () => {
    const measuredMiss = server({
      prompt_tokens: 150_000,
      completion_tokens: 600,
      prompt_tokens_details: { cached_tokens: 0 },
    });
    // The model lists a one-hour long tier, so a 12-minute pause leaves the cache standing.
    expect(await afterTwelveMinutes(measuredMiss, { PI_CACHE_RETENTION: "long" })).toMatchObject({
      kind: "turn",
      pauseMs: 12 * MINUTE,
      reread: false,
    });
  });

  it("keeps the figures Settings reads and records which counts the provider measured", async () => {
    // A priced model: Settings has always read Pi's zero for both replies.
    const omitted = await turnAfterTwelveMinutes(
      server({ prompt_tokens: 150_000, completion_tokens: 600 }),
    );
    expect(omitted.row).toMatchObject({ input: 150_000, cacheRead: 0, measured: "input,output" });
    expect(omitted.observe).toMatchObject({ cacheRead: 0, reported: { input: 1, cacheRead: 0 } });
    const zero = await turnAfterTwelveMinutes(
      server({
        prompt_tokens: 150_000,
        completion_tokens: 600,
        prompt_tokens_details: { cached_tokens: 0 },
      }),
    );
    expect(zero.row).toMatchObject({
      input: 150_000,
      cacheRead: 0,
      measured: "input,output,cacheRead",
    });
    expect(zero.observe).toMatchObject({ cacheRead: 0, reported: { input: 1, cacheRead: 1 } });
  });

  it("records a reply that carried no counts as one turn, none of its counts measured", async () => {
    const silent = await turnAfterTwelveMinutes(server(undefined));
    expect(silent.request).toEqual({ kind: "turn", measured: [], pauseMs: 12 * MINUTE });
    // Pi's Chat Completions adapter starts usage at zero, so the record Settings
    // always had stays, with its figures (a zero estimate is no price), beside no measured count.
    expect(silent.row).toEqual({ input: 0, cacheRead: 0, cost: null, measured: "" });
    expect(silent.observe).toMatchObject({
      records: 1,
      reported: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    });
  });

  it("reads only the usage snapshot Pi kept, never a cache count an earlier one named", async () => {
    // Pi replaces the usage with each snapshot; the last one left the cache count out.
    const replaced = await turnAfterTwelveMinutes(
      server({ prompt_tokens: 150_000, completion_tokens: 600 }, [
        {
          prompt_tokens: 150_000,
          completion_tokens: 0,
          prompt_tokens_details: { cached_tokens: 140_000 },
        },
      ]),
    );
    expect(replaced.request).toEqual({
      kind: "turn",
      measured: ["input", "output"],
      pauseMs: 12 * MINUTE,
    });
  });

  it("keeps what the provider measured when a cut rewrites the partial reply's end", async () => {
    const partial = await turnAfterTwelveMinutes(
      server({ prompt_tokens: 150_000, completion_tokens: 600 }),
      undefined,
      model,
      "The turn ran past its time limit.",
    );
    expect(partial.request).toEqual({
      kind: "turn",
      measured: ["input", "output"],
      pauseMs: 12 * MINUTE,
    });
  });

  it("names what a dropped attempt's provider measured when Pi retries it", async () => {
    const observed = observeRequests(server({ prompt_tokens: 150_000, completion_tokens: 0 }));
    const attempt = await observed.runtime.streamSimple(model, context, {}).result();
    // The same reply, failed by the provider after its counts arrived.
    attempt.stopReason = "error";
    attempt.errorMessage = "The provider is overloaded.";
    const delivered: Array<{ usageOnly?: boolean; measured?: unknown }> = [];
    const hold = holdingRecoverableAttempt((event) => delivered.push(event as never));
    hold({ type: "turn_end", message: attempt, toolResults: [] });
    hold({ type: "auto_retry_start", attempt: 1 });
    hold({ type: "auto_retry_end", attempt: 1, success: true });
    expect(delivered.find((event) => event.usageOnly)?.measured).toEqual(["input", "output"]);
  });

  it("judges the read against the prompt total the protocol reports, cache writes inside it", async () => {
    const cached = (read: number) =>
      afterTwelveMinutes(
        server({
          prompt_tokens: 150_000,
          completion_tokens: 600,
          prompt_tokens_details: { cached_tokens: read },
        }),
      );
    // OpenAI's prompt_tokens holds the reads and any writes, so no write count is needed.
    expect(await cached(100_000)).toMatchObject({ pauseMs: 12 * MINUTE, reread: false });
    expect(await cached(75_000)).toMatchObject({ pauseMs: 12 * MINUTE, reread: false });
    expect(await cached(74_999)).toMatchObject({ pauseMs: 12 * MINUTE, reread: true });
  });

  it("counts only the cache field the protocol's adapter reads", async () => {
    // Mistral names its cache read num_cached_tokens; Pi's Chat Completions adapter ignores it.
    const other = await turnAfterTwelveMinutes(
      server({ prompt_tokens: 150_000, completion_tokens: 600, num_cached_tokens: 0 }),
    );
    expect(other.request).toEqual({
      kind: "turn",
      measured: ["input", "output"],
      pauseMs: 12 * MINUTE,
    });
    expect(other.observe).toMatchObject({ reported: { cacheRead: 0 } });
  });

  describe("a custom connection with no listed price or lifetime", () => {
    const custom: Model<"openai-completions"> = {
      ...model,
      provider: "fm-custom-0123456789abcdef",
      cost: {
        input: Number.NaN,
        output: Number.NaN,
        cacheRead: Number.NaN,
        cacheWrite: Number.NaN,
      },
      promptCache: undefined,
    };
    const counts = {
      prompt_tokens: 150_000,
      completion_tokens: 600,
      prompt_tokens_details: { cached_tokens: 0 },
    };

    /**
     * A connection whose server streams these frames, sending `retention`
     * (its protocol's default, none, when unset), registered as its account
     * owner registers it.
     */
    function connection(frames: object[], retention?: "long") {
      setCustomCacheRetention(custom.provider, retention ? [[custom.id, retention]] : []);
      const body = frames
        .map((chunk) => `data: ${JSON.stringify({ id: "r", model: custom.id, ...chunk })}\n\n`)
        .join("");
      const transport: CustomApiTransport = {
        request: async () =>
          new Response(`${body}data: [DONE]\n\n`, {
            headers: { "Content-Type": "text/event-stream" },
          }),
        assertSafeOutput: () => undefined,
        close: () => undefined,
      };
      return {
        streamSimple: customApiStream(async () => ({
          transport,
          release: () => undefined,
          generation: {
            protocol: "openai-completions",
            model: custom.id,
            limits: { context: 200_000, output: 4_000 },
            storage: { kind: "no-store" },
            // A profile whose catalog entry allows Pi's long cache, as a saved connection captures it.
            ...(retention
              ? {
                  cacheRetention: retention,
                  capabilities: {
                    profile: "scratch/cached-model",
                    reasoning: false,
                    compat: { maxTokensField: "max_tokens" },
                    cacheRetentions: ["none", "long"],
                  },
                }
              : {}),
          },
        })),
      } as unknown as ModelRuntime;
    }
    const usageChunk = [
      { choices: [{ index: 0, delta: { role: "assistant", content: "Done." } }] },
      { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
      { choices: [], usage: counts },
    ];
    afterEach(() => setCustomCacheRetention(custom.provider, []));

    it("calls a cached connection's reported zero cache read a possible re-read, its cost unknown", async () => {
      const turn = await turnAfterTwelveMinutes(connection(usageChunk, "long"), undefined, custom);
      expect(turn.request).toEqual({
        kind: "turn",
        measured: ["input", "output", "cacheRead"],
        pauseMs: 12 * MINUTE,
        reread: true,
        assumedLifetime: true,
      });
      // Settings keeps leaving an unpriced zero out; Observe counts it as measured.
      expect(turn.row).toEqual({
        input: 150_000,
        cacheRead: null,
        cost: null,
        measured: "input,output,cacheRead",
      });
      expect(turn.observe).toMatchObject({ cacheRead: 0, reported: { cacheRead: 1 } });
    });

    it("judges no re-read on a connection that sends no cache", async () => {
      const turn = await turnAfterTwelveMinutes(connection(usageChunk), undefined, custom);
      expect(turn.request).toEqual({
        kind: "turn",
        measured: ["input", "output", "cacheRead"],
        pauseMs: 12 * MINUTE,
      });
    });

    it("leaves usage inside a choice unknown to the session's figures and to the ledger", async () => {
      const observed = observeRequests(
        connection(
          [
            { choices: [{ index: 0, delta: { role: "assistant", content: "Done." } }] },
            { choices: [{ index: 0, delta: {}, finish_reason: "stop", usage: counts }] },
          ],
          "long",
        ),
      );
      const reply = await observed.runtime.streamSimple(custom, context, {}).result();
      // As before the ledger's reading: no count known, so Pi estimates the context and the price stays unknown.
      expect(reply.usage).toMatchObject({ input: 0, output: 0, totalTokens: 0 });
      expect(reply.usage.cost.total).toBeNaN();
      const turn = await turnAfterTwelveMinutes(
        connection(
          [
            { choices: [{ index: 0, delta: { role: "assistant", content: "Done." } }] },
            { choices: [{ index: 0, delta: {}, finish_reason: "stop", usage: counts }] },
          ],
          "long",
        ),
        undefined,
        custom,
      );
      expect(turn.request).toEqual({ kind: "turn", measured: [], pauseMs: 12 * MINUTE });
    });
  });

  it("gives a request the provider refused before streaming no request mark, its record kept", async () => {
    const refusing = {
      streamSimple: (served, sent, options) =>
        streamCompletions(served as Model<"openai-completions">, normalizeContext(sent), {
          ...options,
          apiKey: "scratch",
          fetch: async () =>
            new Response(JSON.stringify({ error: { message: "Invalid API key." } }), {
              status: 401,
              headers: { "content-type": "application/json" },
            }),
        }),
    } as ModelRuntime;
    const observed = observeRequests(refusing);
    const message = await observed.runtime.streamSimple(model, context, {}).result();
    expect(message.stopReason).toBe("error");
    const translate = piSessionEvents("task", () => model.provider, {
      cacheLifetimeMs: () => 5 * MINUTE,
      entries: () => [],
      now: () => message.timestamp,
      requests: () => observed.requests,
    });
    translate({ type: "message_start", message });
    translate({ type: "message_end", message });
    const ended = translate({ type: "turn_end", message, toolResults: [] });
    const usage = ended.find((event) => event.type === "turn_end")?.usage;
    // Settings records the refusal's zero counts as it always has, with no request mark.
    expect(usage).toBeDefined();
    expect(usage?.request).toBeUndefined();
    // The same refusal as an attempt Pi retried keeps its record and no mark too.
    const delivered: unknown[] = [];
    const hold = holdingRecoverableAttempt((event) => delivered.push(event));
    hold({ type: "turn_end", message, toolResults: [] });
    hold({ type: "auto_retry_start", attempt: 1 });
    hold({ type: "auto_retry_end", attempt: 1, success: true });
    const dropped = delivered.flatMap((event) => translate(event));
    const record = dropped.find((event) => event.type === "turn_end")?.usage;
    expect(record).toBeDefined();
    expect(record?.request).toBeUndefined();
    // Observe counts none of the refusals' initialized zeros as measured.
    const store = new UsageStore(openInMemoryDatabase());
    for (const counts of [usage, record])
      if (counts) store.record({ taskId: "refused", model, at: Date.now(), usage: counts });
    expect(store.requestsOf("refused", 2)?.kinds).toMatchObject([
      {
        kind: "unmarked",
        records: 2,
        reported: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ]);
  });

  describe("a summary Pi made in two calls", () => {
    const usage = (input: number, output: number) => ({
      input,
      output,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: input + output,
      cost: {
        input: input / 1e6,
        output: (output * 4) / 1e6,
        cacheRead: 0,
        cacheWrite: 0,
        total: input / 1e6 + (output * 4) / 1e6,
      },
    });
    /** A reply whose provider reported `measured`, as the protocol reader would note it. */
    const reply = (
      counts: AssistantMessage["usage"],
      stopReason: "stop" | "error",
      measured?: UsageCount[],
    ) => {
      const message = {
        role: "assistant",
        content: [],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: {
          ...counts,
          cost: { ...counts.cost, total: counts.cost.input + counts.cost.output },
        },
        stopReason,
        timestamp: Date.now(),
      } as AssistantMessage;
      if (measured) rememberReportedCounts(message, { present: new Set(measured) });
      return message;
    };

    type Call = { reply: AssistantMessage; warm?: "finished" | "running" };

    /**
     * A stand-in runtime answering each call in turn, as Pi's compaction awaits
     * its calls with Pi's summary options (retention "none"). A cache warm
     * (a turn's options with one output token) can run beside them, finished
     * before the next call or still running when the summary ends. Returns the
     * ledger's rows for the summary and the pause of the turn after it.
     */
    async function summarize(
      calls: Call[],
      failed: boolean,
      options: { handoff?: true; warmSavedAfterFirst?: true } = {},
    ) {
      const queue = [...calls];
      const observed = observeRequests({
        streamSimple: () => {
          const stream = createAssistantMessageEventStream();
          const call = queue.shift() as Call;
          if (call.warm !== "running") queueMicrotask(() => stream.end(call.reply));
          return stream;
        },
      } as unknown as ModelRuntime);
      // The session's saved entries, and the summary its subscriptions share, as session.ts keeps them.
      const saved: unknown[] = [];
      const shared: PiSessionShared = {};
      const clock = {
        cacheLifetimeMs: () => 5 * MINUTE,
        entries: () => saved,
        now: Date.now,
        requests: () => observed.requests,
        shared: () => shared,
        keepEnd: (endedAt: number) =>
          saved.push({ type: "custom", customType: REQUEST_END_ENTRY, data: { endedAt } }),
      };
      const first = piSessionEvents("task", () => model.provider, clock);
      // A disposed crewmate's closing listener subscribes while the summary runs.
      const closing = piSessionEvents("task", () => model.provider, clock);
      let translate = first;
      const before = {
        role: "assistant",
        timestamp: Date.now() - 20 * MINUTE,
        durationMs: 1_000,
        stopReason: "stop",
      };
      translate({ type: "message_end", message: before });
      translate({ type: "compaction_start", reason: "threshold" });
      for (const call of calls) {
        const sent = observed.runtime.streamSimple(
          model,
          context,
          call.warm ? { maxTokens: 1, maxRetries: 0 } : { cacheRetention: "none" },
        );
        if (call.warm === "running") continue;
        await sent.result();
        await new Promise((resolve) => setTimeout(resolve, 5));
        // A cache warm Pi saved after the first call, so before the summary's kept end.
        if (options.warmSavedAfterFirst && saved.length === 0)
          saved.push({ type: "usage", timestamp: new Date(Date.now()).toISOString() });
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      if (options.handoff) translate = closing;
      const ended = translate(
        failed
          ? { type: "compaction_end", reason: "threshold", aborted: false, errorMessage: "failed" }
          : {
              type: "compaction_end",
              reason: "threshold",
              aborted: false,
              // Pi's combined result for both calls.
              result: { usage: usage(102_000, 3_800) },
            },
      );
      await new Promise((resolve) => setTimeout(resolve, 5));
      const toolEnd = ended.find((event) => event.type === "tool_end");
      const db = openInMemoryDatabase();
      const store = new UsageStore(db);
      if (toolEnd?.type === "tool_end" && toolEnd.usage)
        store.record({ taskId: "long-task", model, at: Date.now(), usage: toolEnd.usage });
      if (toolEnd?.type === "tool_end" && toolEnd.observed)
        store.record({
          taskId: "long-task",
          model,
          at: Date.now(),
          usage: toolEnd.observed,
          observed: true,
        });
      const rows = db
        .prepare("SELECT input, output, request_kind AS kind FROM usage_events ORDER BY id")
        .all();
      // The dollar parts Settings splits a priced record's cost into.
      const parts = db
        .prepare("SELECT cost_input AS input, cost_output AS output FROM usage_events ORDER BY id")
        .all();
      const stored = (
        db
          .prepare(
            "SELECT request_calls AS calls FROM usage_events WHERE request_calls IS NOT NULL",
          )
          .all() as {
          calls: string;
        }[]
      ).flatMap((row) => JSON.parse(row.calls));
      const records = db.prepare("SELECT COUNT(*) AS records FROM usage_events").get() as {
        records: number;
      };
      const each = store
        .requestsOf("long-task", records.records)
        ?.kinds.map(({ kind, records, input, output }) => ({ kind, records, input, output }));
      const next = {
        role: "assistant",
        timestamp: Date.now(),
        stopReason: "stop",
        usage: reply(usage(1_000, 10), "stop").usage,
      };
      translate({ type: "message_start", message: next });
      const turn = translate({ type: "turn_end", message: next, toolResults: [] });
      const request = turn.find((event) => event.type === "turn_end")?.usage?.request;
      // The same turn in the conversation reopened from its saved entries.
      const reopened = piSessionEvents("task", () => model.provider, {
        ...clock,
        requests: () => [],
      });
      reopened({ type: "message_start", message: next });
      const again = reopened({ type: "turn_end", message: next, toolResults: [] });
      const reopenedRequest = again.find((event) => event.type === "turn_end")?.usage?.request;
      return {
        rows,
        parts,
        stored,
        calls: each,
        request,
        reopenedRequest,
        nextStart: next.timestamp,
        saved,
        closing,
      };
    }

    it("keeps Pi's combined result as the one record Settings counts, and each call for Observe", async () => {
      const { rows, parts, stored, calls } = await summarize(
        [
          { reply: reply(usage(90_000, 3_000), "stop", ["input", "output", "cacheRead"]) },
          { reply: reply(usage(12_000, 800), "stop", ["input", "output"]) },
        ],
        false,
      );
      expect(rows).toEqual([{ input: 102_000, output: 3_800, kind: "summary" }]);
      // Pi's combined result at $1 and $4 per million: 102,000 in and 3,800 out.
      expect(parts).toEqual([{ input: 0.102, output: 0.0152 }]);
      // Each call keeps its own counts and what its provider measured, and nothing else.
      expect(stored).toMatchObject([
        { input: 90_000, output: 3_000, measured: "input,output,cacheRead" },
        { input: 12_000, output: 800, measured: "input,output" },
      ]);
      expect(stored).toHaveLength(2);
      expect(calls).toEqual([{ kind: "summary", records: 2, input: 102_000, output: 3_800 }]);
    });

    it("keeps the first call for Observe alone when the second fails, and measures the next pause from its end", async () => {
      const { rows, calls, request } = await summarize(
        [{ reply: reply(usage(90_000, 3_000), "stop") }, { reply: reply(usage(0, 0), "error") }],
        true,
      );
      // Pi gave no combined result, so Settings, reporting and cost limits had no record.
      expect(rows).toEqual([]);
      expect(calls).toEqual([{ kind: "summary", records: 1, input: 90_000, output: 3_000 }]);
      // The turn before the summary ended 20 minutes earlier; the first call ended just now.
      const pauseMs = (request as { pauseMs?: number } | undefined)?.pauseMs;
      expect(pauseMs).toBeGreaterThanOrEqual(0);
      expect(pauseMs).toBeLessThan(MINUTE);
    });

    it("measures a reopened conversation's next pause from the first call's end when the second fails", async () => {
      const { reopenedRequest } = await summarize(
        [{ reply: reply(usage(90_000, 3_000), "stop") }, { reply: reply(usage(0, 0), "error") }],
        true,
      );
      // Pi saved no compaction; without the kept end the turn 20 minutes earlier would be the last.
      const pauseMs = (reopenedRequest as { pauseMs?: number } | undefined)?.pauseMs;
      expect(pauseMs).toBeGreaterThanOrEqual(0);
      expect(pauseMs).toBeLessThan(MINUTE);
    });

    it("measures a reopened conversation from a cache warm saved before the failed summary's kept end", async () => {
      const { reopenedRequest, nextStart, saved } = await summarize(
        [{ reply: reply(usage(90_000, 3_000), "stop") }, { reply: reply(usage(0, 0), "error") }],
        true,
        { warmSavedAfterFirst: true },
      );
      // Saved in this order: the warm, then the first call's older end.
      expect(saved.map((entry) => (entry as { type: string }).type)).toEqual(["usage", "custom"]);
      const warmEnd = Date.parse((saved[0] as { timestamp: string }).timestamp);
      expect((reopenedRequest as { pauseMs?: number } | undefined)?.pauseMs).toBe(
        nextStart - warmEnd,
      );
    });

    it("never gives an earlier summary's calls to a later completion with no start of its own", async () => {
      const { closing, saved } = await summarize(
        [{ reply: reply(usage(90_000, 3_000), "stop") }, { reply: reply(usage(0, 0), "error") }],
        true,
      );
      // Pi's overflow recovery reports a failed completion it sent no start for.
      const recovery = closing({
        type: "compaction_end",
        reason: "overflow",
        aborted: false,
        errorMessage: "failed",
      });
      const end = recovery.find((event) => event.type === "tool_end");
      expect(end?.type === "tool_end" && (end.usage ?? end.observed)).toBeFalsy();
      expect(saved).toHaveLength(1);
    });

    it("records the summary once through a listener that subscribed while it ran", async () => {
      const { rows, stored, calls } = await summarize(
        [
          { reply: reply(usage(90_000, 3_000), "stop", ["input", "output"]) },
          { reply: reply(usage(12_000, 800), "stop", ["input", "output"]) },
        ],
        false,
        { handoff: true },
      );
      expect(rows).toEqual([{ input: 102_000, output: 3_800, kind: "summary" }]);
      expect(stored).toMatchObject([
        { input: 90_000, output: 3_000 },
        { input: 12_000, output: 800 },
      ]);
      expect(stored).toHaveLength(2);
      expect(calls).toEqual([{ kind: "summary", records: 2, input: 102_000, output: 3_800 }]);
    });

    it("counts a failed call whose provider reported zero counts, never one it refused", async () => {
      const { rows, calls } = await summarize(
        [
          { reply: reply(usage(90_000, 3_000), "stop") },
          { reply: reply(usage(0, 0), "error", ["input", "output"]) },
        ],
        true,
      );
      expect(rows).toEqual([]);
      expect(calls).toEqual([{ kind: "summary", records: 2, input: 90_000, output: 3_000 }]);
    });

    it("keeps a summary call that went through with no counts for Observe alone when the next call fails", async () => {
      const silent = {
        ...reply(usage(0, 0), "stop"),
        usage: undefined,
      } as unknown as AssistantMessage;
      const { rows, calls } = await summarize(
        [{ reply: silent }, { reply: reply(usage(0, 0), "error") }],
        true,
      );
      expect(rows).toEqual([]);
      expect(calls).toEqual([{ kind: "summary", records: 1, input: 0, output: 0 }]);
    });

    it("leaves out a cache warm that finished between the summary's calls", async () => {
      const { rows, calls } = await summarize(
        [
          { reply: reply(usage(90_000, 3_000), "stop") },
          { reply: reply(usage(150_000, 1), "stop"), warm: "finished" },
          { reply: reply(usage(12_000, 800), "stop") },
        ],
        false,
      );
      expect(rows).toEqual([{ input: 102_000, output: 3_800, kind: "summary" }]);
      expect(calls).toEqual([{ kind: "summary", records: 2, input: 102_000, output: 3_800 }]);
    });

    it("ends the summary while a cache warm is still running", async () => {
      const { rows, calls } = await summarize(
        [
          { reply: reply(usage(90_000, 3_000), "stop") },
          { reply: reply(usage(150_000, 1), "stop"), warm: "running" },
          { reply: reply(usage(12_000, 800), "stop") },
        ],
        false,
      );
      expect(rows).toEqual([{ input: 102_000, output: 3_800, kind: "summary" }]);
      expect(calls).toEqual([{ kind: "summary", records: 2, input: 102_000, output: 3_800 }]);
    });
  });
});

/**
 * The ChatGPT sign-in's catalog lists no cache lifetime. Its cache was
 * measured on the sign-in itself (part 3 of the plan behind the captain's
 * ask that long crewmate sessions pay again to re-read their conversation):
 * a re-read there is judged against what was measured, not an assumption.
 */
describe("the ChatGPT sign-in's cache lifetime", () => {
  const catalog: Model<string>[] = JSON.parse(
    readFileSync(join(__dirname, "fixtures", "pidevOpenAiCodexCatalog.json"), "utf8"),
  );
  const sol = catalog.find((entry) => entry.id === "gpt-6.2-sol");

  it("is five minutes whatever retention Pi asks for, and none for a summary", () => {
    if (!sol) throw new Error("the catalog fixture lost gpt-6.2-sol");
    expect(sol.promptCache).toBeUndefined();
    expect(retentionLifetimeMs(sol, "short")).toBe(300_000);
    expect(retentionLifetimeMs(sol, "long")).toBe(300_000);
    expect(retentionLifetimeMs(sol, "none")).toBe("off");
  });

  it("is still unlisted for another provider whose catalog lists none", () => {
    if (!sol) throw new Error("the catalog fixture lost gpt-6.2-sol");
    expect(retentionLifetimeMs({ ...sol, provider: "openai" }, "short")).toBeUndefined();
  });
});

import { PROGRESS_TOOL_NAMES, UNSTATED_TURN_ERROR } from "@shared/events";
import { describe, expect, it } from "vitest";
import {
  fmEventsFromPiEvent,
  type ObservedRequest,
  type PiSessionShared,
  piSessionEvents,
  seatEventsFromPiEvent,
  usageFromMessage,
} from "./piEvents";

describe("fmEventsFromPiEvent", () => {
  it("maps tool execution start and end", () => {
    expect(
      fmEventsFromPiEvent(
        { type: "tool_execution_start", toolCallId: "c1", toolName: "bash", args: {} },
        "t1",
      ),
    ).toEqual([{ type: "tool_start", taskId: "t1", callId: "c1", toolName: "bash" }]);
    expect(
      fmEventsFromPiEvent(
        { type: "tool_execution_end", toolCallId: "c1", toolName: "bash", isError: true },
        "t1",
      ),
    ).toEqual([{ type: "tool_end", taskId: "t1", callId: "c1", toolName: "bash", isError: true }]);
  });

  // A model writing one long tool call is at work, so the quiet check does not
  // count it as silence (INF-7440, failure A).
  it("reads a tool call's arguments streaming in as the model at work, without the arguments", () => {
    const delta = {
      type: "message_update",
      assistantMessageEvent: {
        type: "toolcall_delta",
        contentIndex: 0,
        delta: '{"text":"F1 ',
        partial: {},
      },
    };
    expect(fmEventsFromPiEvent(delta, "review")).toEqual([
      { type: "thinking_delta", taskId: "review", text: "" },
    ]);
  });

  it("extracts usage on turn end for burn tracking", () => {
    const events = fmEventsFromPiEvent(
      {
        type: "turn_end",
        message: {
          usage: { input: 100, output: 20, cacheRead: 5, cacheWrite: 1, cost: { total: 0.01 } },
        },
      },
      "t1",
    );
    expect(events).toEqual([
      {
        type: "turn_end",
        taskId: "t1",
        usage: {
          input: 100,
          output: 20,
          cacheRead: 5,
          cacheWrite: 1,
          cost: 0.01,
          costSource: "listed-prices",
        },
      },
    ]);
  });

  it("keeps the estimate by category where the model's listed prices split it", () => {
    const [event] = fmEventsFromPiEvent(
      {
        type: "turn_end",
        message: {
          usage: {
            input: 1000,
            output: 100,
            cacheRead: 0,
            cacheWrite: 0,
            cost: { input: 0.003, output: 0.0015, cacheRead: 0, cacheWrite: 0, total: 0.0045 },
          },
        },
      },
      "t1",
    );
    expect(event).toMatchObject({
      usage: {
        cost: 0.0045,
        costSource: "listed-prices",
        costParts: { input: 0.003, output: 0.0015, cacheRead: 0, cacheWrite: 0 },
      },
    });
  });

  it("records no cost for a model with no listed prices, rather than calling its tokens free", () => {
    const [event] = fmEventsFromPiEvent(
      {
        type: "turn_end",
        message: {
          usage: {
            input: 400,
            output: 30,
            cacheRead: 0,
            cacheWrite: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
        },
      },
      "t1",
    );
    expect(event).toEqual({
      type: "turn_end",
      taskId: "t1",
      usage: { input: 400, output: 30, cacheRead: 0, cacheWrite: 0 },
    });
  });

  it("surfaces a provider-failed turn as turn_failed beside turn_end", () => {
    const events = fmEventsFromPiEvent(
      {
        type: "turn_end",
        message: {
          role: "assistant",
          stopReason: "error",
          errorMessage: "Error Code null: Internal error during token generation",
        },
      },
      "t1",
    );
    expect(events).toEqual([
      {
        type: "turn_failed",
        taskId: "t1",
        error: "Error Code null: Internal error during token generation",
      },
      { type: "turn_end", taskId: "t1" },
    ]);
  });

  // INF-443 piece 1: xAI's refusal for spent credits is a typed cut-off the
  // host holds the sign-in on; the same words from another provider are not.
  it("types xAI's 402 as a spent allowance with no reset, and no other provider's", () => {
    const refused = {
      type: "turn_end",
      message: {
        role: "assistant",
        stopReason: "error",
        errorMessage:
          "xai API error (402): Your team has either used all available credits or reached its monthly spending limit.",
      },
    };
    expect(fmEventsFromPiEvent(refused, "t1", "xai")[0]).toEqual({
      type: "turn_failed",
      taskId: "t1",
      error: expect.stringContaining("(402)"),
      cutOff: { class: "no_headroom" },
    });
    expect(fmEventsFromPiEvent(refused, "t1", "openrouter")[0]).not.toHaveProperty("cutOff");
    expect(fmEventsFromPiEvent(refused, "t1")[0]).not.toHaveProperty("cutOff");
    // The session path reads the provider when the turn ends.
    const translate = piSessionEvents("t1", () => "xai");
    expect(translate(refused)[0]).toMatchObject({ cutOff: { class: "no_headroom" } });
  });

  // Issue #703: the Codex client's connection refused a 145-million-character
  // request in these words, and the outage retry sent it again and again.
  it("marks a request too big for the provider's connection as the context limit", () => {
    const tooBig = {
      type: "turn_end",
      message: {
        role: "assistant",
        stopReason: "error",
        errorMessage: "WebSocket closed 1009 message too big",
      },
    };
    expect(fmEventsFromPiEvent(tooBig, "t1", "openai-codex")[0]).toEqual({
      type: "turn_failed",
      taskId: "t1",
      error: "WebSocket closed 1009 message too big",
      contextOverflow: true,
    });
  });

  it("does not fabricate turn_failed for clean or aborted turns", () => {
    expect(
      fmEventsFromPiEvent({ type: "turn_end", message: { stopReason: "stop" } }, "t1"),
    ).toEqual([{ type: "turn_end", taskId: "t1" }]);
    expect(
      fmEventsFromPiEvent({ type: "turn_end", message: { stopReason: "aborted" } }, "t1"),
    ).toEqual([{ type: "turn_end", taskId: "t1" }]);
  });

  it("gives a message-less provider error a fallback text", () => {
    const events = fmEventsFromPiEvent(
      { type: "turn_end", message: { stopReason: "error" } },
      "t1",
    );
    expect(events[0]).toEqual({
      type: "turn_failed",
      taskId: "t1",
      error: "The provider returned an error.",
    });
  });

  it("surfaces compaction and retry as pseudo-tools", () => {
    expect(fmEventsFromPiEvent({ type: "compaction_start", reason: "auto" }, "t1")).toEqual([
      { type: "tool_start", taskId: "t1", callId: "t1:compaction", toolName: "compact_context" },
    ]);
    expect(
      fmEventsFromPiEvent({ type: "auto_retry_end", attempt: 2, success: false }, "t1"),
    ).toEqual([
      { type: "tool_end", taskId: "t1", callId: "t1:retry:2", toolName: "retry", isError: true },
    ]);
  });

  it("drops garbage and unknown events", () => {
    expect(fmEventsFromPiEvent(null, "t1")).toEqual([]);
    expect(fmEventsFromPiEvent("nope", "t1")).toEqual([]);
    expect(fmEventsFromPiEvent({ type: 42 }, "t1")).toEqual([]);
    expect(fmEventsFromPiEvent({ type: "agent_start" }, "t1")).toEqual([]);
  });
});

describe("usageFromMessage", () => {
  it("retains custom requests with unknown counts without manufacturing zeroes", () => {
    for (const stopReason of ["stop", "toolUse", "error", "aborted"]) {
      const message = {
        provider: "fm-custom-0123456789abcdef",
        stopReason,
        usage: { input: Number.NaN, output: Number.NaN, cost: { total: Number.NaN } },
      };
      expect(usageFromMessage(message)).toEqual({});
      expect(fmEventsFromPiEvent({ type: "turn_end", message }, "task")).toContainEqual({
        type: "turn_end",
        taskId: "task",
        usage: {},
      });
    }
    expect(
      usageFromMessage({
        provider: "fm-custom-0123456789abcdef",
        usage: { input: 0, output: 0, cost: { total: Number.NaN } },
      }),
    ).toEqual({});
    expect(usageFromMessage({ provider: "openai", usage: { input: Number.NaN } })).toBeUndefined();
  });
});

describe("INF-1117: compaction invalidates context-scoped facts", () => {
  it("reports successful compaction, not cancellation or failure", () => {
    expect(
      seatEventsFromPiEvent({ type: "compaction_end", aborted: false }, "firstmate"),
    ).toContainEqual({ type: "context_compacted" });
    // Overflow recovery retries the request: the turn goes on after the fold.
    expect(
      seatEventsFromPiEvent(
        { type: "compaction_end", aborted: false, willRetry: true },
        "firstmate",
      ),
    ).toContainEqual({ type: "context_compacted", turn: "goes-on" });
    for (const end of [{ aborted: true }, { errorMessage: "Summary failed" }]) {
      expect(
        seatEventsFromPiEvent({ type: "compaction_end", ...end }, "firstmate"),
      ).not.toContainEqual({ type: "context_compacted" });
    }
  });
});

describe("seatEventsFromPiEvent (the Pi side of the seat seam)", () => {
  it("closes a failed turn_end as turn_failed, then turn_end, then turn_closed", () => {
    expect(
      seatEventsFromPiEvent(
        {
          type: "turn_end",
          message: {
            role: "assistant",
            stopReason: "error",
            errorMessage: "429 rate limited",
            content: [{ type: "text", text: "partial" }],
          },
        },
        "firstmate",
      ),
    ).toEqual([
      { type: "turn_failed", taskId: "firstmate", error: "429 rate limited" },
      { type: "turn_end", taskId: "firstmate" },
      { type: "turn_closed", text: "partial" },
    ]);
  });

  it("words a failure the provider left unstated", () => {
    expect(
      seatEventsFromPiEvent(
        { type: "turn_end", message: { stopReason: "error", errorMessage: "", content: [] } },
        "firstmate",
      ),
    ).toEqual([
      { type: "turn_failed", taskId: "firstmate", error: UNSTATED_TURN_ERROR },
      { type: "turn_end", taskId: "firstmate" },
      { type: "turn_closed" },
    ]);
  });

  it("carries the turn's usage and its closing text, joined and trimmed", () => {
    expect(
      seatEventsFromPiEvent(
        {
          type: "turn_end",
          message: {
            role: "assistant",
            stopReason: "stop",
            usage: { input: 10, output: 2 },
            content: [
              { type: "thinking", thinking: "hidden" },
              { type: "text", text: "Done." },
              { type: "text", text: "" },
              { type: "text", text: "Two tasks queued. " },
            ],
          },
        },
        "firstmate",
      ),
    ).toEqual([
      { type: "turn_end", taskId: "firstmate", usage: { input: 10, output: 2 } },
      { type: "turn_closed", text: "Done.\nTwo tasks queued." },
    ]);
  });

  it("says a model request started when the model's reply begins, or a compaction asks for its summary", () => {
    expect(
      seatEventsFromPiEvent({ type: "message_start", message: { role: "assistant" } }, "firstmate"),
    ).toEqual([{ type: "request_started" }]);
    expect(
      seatEventsFromPiEvent({ type: "compaction_start", reason: "threshold" }, "firstmate"),
    ).toEqual([
      { type: "request_started" },
      {
        type: "tool_start",
        taskId: "firstmate",
        callId: "firstmate:compaction",
        toolName: PROGRESS_TOOL_NAMES[0],
      },
    ]);
    // A user message (the prompt, or a steer taken in) is not a model request.
    expect(
      seatEventsFromPiEvent({ type: "message_start", message: { role: "user" } }, "firstmate"),
    ).toEqual([]);
  });

  it("closes a turn that said nothing with no text", () => {
    expect(
      seatEventsFromPiEvent({ type: "turn_end", message: { content: [] } }, "firstmate"),
    ).toEqual([{ type: "turn_end", taskId: "firstmate" }, { type: "turn_closed" }]);
  });

  it("adds nothing to events that close no turn", () => {
    expect(
      seatEventsFromPiEvent(
        { type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "hi" } },
        "firstmate",
      ),
    ).toEqual([{ type: "assistant_delta", taskId: "firstmate", text: "hi" }]);
    expect(seatEventsFromPiEvent({ type: "agent_start" }, "firstmate")).toEqual([]);
    expect(seatEventsFromPiEvent(null, "firstmate")).toEqual([]);
  });
});

describe("completed context shortening usage", () => {
  const usage = {
    input: 100,
    output: 20,
    cacheRead: 30,
    cacheWrite: 4,
    cost: { input: 0.1, output: 0.2, cacheRead: 0.03, cacheWrite: 0.04, total: 0.37 },
  };
  it.each(["manual", "threshold", "overflow"])(
    "preserves %s usage without closing a turn",
    (reason) => {
      const translate = piSessionEvents("task");
      translate({ type: "compaction_start", reason });
      const end = {
        type: "compaction_end",
        reason,
        result: { usage },
        aborted: false,
        willRetry: reason === "overflow",
      };
      expect(translate(end)).toEqual([
        {
          type: "tool_end",
          taskId: "task",
          callId: "task:compaction",
          toolName: PROGRESS_TOOL_NAMES[0],
          isError: false,
          usage: {
            input: 100,
            output: 20,
            cacheRead: 30,
            cacheWrite: 4,
            cost: 0.37,
            costSource: "listed-prices",
            costParts: { input: 0.1, output: 0.2, cacheRead: 0.03, cacheWrite: 0.04 },
          },
        },
        // Only overflow recovery retries the request after the fold.
        { type: "context_compacted", ...(reason === "overflow" ? { turn: "goes-on" } : {}) },
      ]);
      expect(translate({ ...end })).toEqual([]);
      translate({ type: "compaction_start", reason });
      expect(translate({ ...end })).toHaveLength(2);
    },
  );
  it.each([{ aborted: true }, { errorMessage: "failed" }, { result: undefined }, { result: {} }])(
    "does not invent usage for %j",
    (fields) => {
      const events = piSessionEvents("task")({
        type: "compaction_end",
        result: { usage },
        ...fields,
      });
      expect(events).toHaveLength("aborted" in fields || "errorMessage" in fields ? 1 : 2);
      if (!("aborted" in fields) && !("errorMessage" in fields))
        expect(events[1]).toEqual({ type: "context_compacted" });
      expect(events[0]).not.toHaveProperty("usage");
    },
  );
});

/**
 * The captain's ask: long crewmate sessions pay again to re-read their
 * conversation. The usage ledger marks each Pi request as a turn or a
 * summary, and a turn as a re-read after a pause when its cache read covers
 * under half its prompt and the conversation's previous request ended more
 * than the model's cache lifetime earlier.
 */
describe("what each Pi request was", () => {
  const MINUTE = 60_000;
  const START = Date.UTC(2026, 10, 29, 18, 0, 0);
  /** Usage as Pi reports it: counts beside the price it worked out from them. */
  const pi = (counts: {
    input: number;
    output: number;
    cacheRead?: number;
    cacheWrite?: number;
  }) => ({
    cacheWrite: 0,
    ...counts,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  });
  // A long crewmate conversation of about 150,000 tokens.
  const warm = pi({ input: 1_800, output: 640, cacheRead: 148_200 });
  const cold = pi({ input: 150_000, output: 610, cacheRead: 0 });

  /** A conversation on a model that lists a five-minute cache lifetime, unless told otherwise. */
  function conversation(
    options: {
      lifetimeMs?: number | "off" | "unlisted";
      saved?: unknown[];
      requests?: ObservedRequest[];
    } = {},
  ) {
    const lifetimeMs = options.lifetimeMs ?? 5 * MINUTE;
    let now = START;
    const saved = options.saved ?? [];
    const translate = piSessionEvents("task", () => "openai-codex", {
      cacheLifetimeMs: () => (lifetimeMs === "unlisted" ? undefined : lifetimeMs),
      entries: () => saved,
      now: () => now,
      ...(options.requests ? { requests: () => options.requests ?? [] } : {}),
    });
    /** One model request that starts `at` and answers in two seconds; its turn's usage. */
    const request = (at: number, usage: object, stopReason = "stop") => {
      now = at;
      const message = { role: "assistant", timestamp: at, durationMs: 2_000, stopReason, usage };
      translate({ type: "message_start", message: { role: "assistant", timestamp: at } });
      now = at + 2_000;
      translate({ type: "message_end", message });
      const ended = translate({ type: "turn_end", message, toolResults: [] });
      return ended.find((event) => event.type === "turn_end")?.usage?.request;
    };
    const at = (time: number) => {
      now = time;
    };
    return { translate, request, at };
  }

  /** A session entry as Pi saves it, stamped when it was written. */
  const entry = (time: number, fields: object) => ({
    id: String(time),
    parentId: null,
    timestamp: new Date(time).toISOString(),
    ...fields,
  });

  it("marks a turn after a pause longer than the cache lifetime that read under half its prompt as a re-read", () => {
    const { request } = conversation();
    expect(request(START, warm)).toEqual({ kind: "turn" });
    // Checks finished 12 minutes after the run's last request ended.
    expect(request(START + 2_000 + 12 * MINUTE, cold)).toEqual({
      kind: "turn",
      pauseMs: 12 * MINUTE,
      reread: true,
    });
  });

  it("does not call a turn the cache served a re-read, however long the pause", () => {
    const { request } = conversation();
    request(START, warm);
    expect(request(START + 2_000 + 12 * MINUTE, warm)).toEqual({
      kind: "turn",
      pauseMs: 12 * MINUTE,
      reread: false,
    });
  });

  it("calls a read just under half its prompt a re-read, and exactly half not", () => {
    const { request } = conversation();
    request(START, warm);
    // 74,999 of 150,000 prompt tokens came from the cache.
    expect(
      request(START + 2_000 + 12 * MINUTE, pi({ input: 75_001, output: 600, cacheRead: 74_999 })),
    ).toMatchObject({ reread: true });
    expect(
      request(START + 4_000 + 24 * MINUTE, pi({ input: 75_000, output: 600, cacheRead: 75_000 })),
    ).toMatchObject({ reread: false });
  });

  it("does not call a cold turn inside the cache lifetime a re-read, nor one paused exactly the lifetime", () => {
    const { request } = conversation();
    request(START, warm);
    expect(request(START + 2_000 + 3 * MINUTE, cold)).toEqual({
      kind: "turn",
      pauseMs: 3 * MINUTE,
      reread: false,
    });
    expect(request(START + 4_000 + 8 * MINUTE, cold)).toEqual({
      kind: "turn",
      pauseMs: 5 * MINUTE,
      reread: false,
    });
  });

  it("measures the pause against the model's listed lifetime", () => {
    const listed = conversation({ lifetimeMs: 60 * MINUTE });
    listed.request(START, warm);
    expect(listed.request(START + 2_000 + 12 * MINUTE, cold)).toEqual({
      kind: "turn",
      pauseMs: 12 * MINUTE,
      reread: false,
    });
  });

  it("calls a re-read judged against an assumed five minutes, when the model lists no lifetime, possible", () => {
    const unlisted = conversation({ lifetimeMs: "unlisted" });
    unlisted.request(START, warm);
    expect(unlisted.request(START + 2_000 + 5 * MINUTE + 1_000, cold)).toEqual({
      kind: "turn",
      pauseMs: 5 * MINUTE + 1_000,
      reread: true,
      assumedLifetime: true,
    });
    expect(unlisted.request(START + 4_000 + 6 * MINUTE, cold)).toEqual({
      kind: "turn",
      pauseMs: MINUTE - 1_000,
      reread: false,
      assumedLifetime: true,
    });
  });

  it("calls no turn a re-read when the requests ask for no cache", () => {
    const { request } = conversation({ lifetimeMs: "off" });
    request(START, warm);
    expect(request(START + 2_000 + 12 * MINUTE, cold)).toEqual({
      kind: "turn",
      pauseMs: 12 * MINUTE,
    });
  });

  it("leaves a re-read open when the provider reported no cache read", () => {
    const { request } = conversation();
    request(START, warm);
    // A custom connection's reply that volunteers no cache count.
    const unreported = { input: 150_000, output: 610, cost: { total: Number.NaN } };
    expect(request(START + 2_000 + 12 * MINUTE, unreported)).toEqual({
      kind: "turn",
      pauseMs: 12 * MINUTE,
    });
  });

  it("decides a re-read from partial counts when the missing ones cannot change it", () => {
    const { request } = conversation();
    request(START, warm);
    // 20 tokens read from the cache against 60 written: under half, whatever the input was.
    const partial = { output: 600, cacheRead: 20, cacheWrite: 60, cost: { total: Number.NaN } };
    expect(request(START + 2_000 + 12 * MINUTE, partial)).toEqual({
      kind: "turn",
      pauseMs: 12 * MINUTE,
      reread: true,
    });
    // Inside the lifetime no count matters.
    const unreported = { input: 150_000, output: 610, cost: { total: Number.NaN } };
    expect(request(START + 4_000 + 15 * MINUTE, unreported)).toEqual({
      kind: "turn",
      pauseMs: 3 * MINUTE,
      reread: false,
    });
  });

  it("does not measure a reopened conversation's turn from its own response, saved before its end", () => {
    const saved: unknown[] = [
      entry(START - 20 * MINUTE + 4_000, {
        type: "message",
        message: {
          role: "assistant",
          timestamp: START - 20 * MINUTE,
          durationMs: 4_000,
          stopReason: "stop",
        },
      }),
    ];
    const { translate } = conversation({ saved });
    const message = {
      role: "assistant",
      timestamp: START,
      durationMs: 0,
      stopReason: "stop",
      usage: cold,
    };
    translate({ type: "message_start", message: { role: "assistant", timestamp: START } });
    // Pi saves the response as it ends; a zero-length response ends where it began.
    saved.push(entry(START, { type: "message", message }));
    translate({ type: "message_end", message });
    const ended = translate({ type: "turn_end", message, toolResults: [] });
    expect(ended.find((event) => event.type === "turn_end")?.usage?.request).toEqual({
      kind: "turn",
      pauseMs: 20 * MINUTE - 4_000,
      reread: true,
    });
  });

  it("measures a reopened conversation's first turn from its newest saved request", () => {
    const saved = [
      entry(START - 30 * MINUTE, {
        type: "message",
        message: { role: "user", timestamp: START - 30 * MINUTE },
      }),
      entry(START - 20 * MINUTE + 4_000, {
        type: "message",
        message: {
          role: "assistant",
          timestamp: START - 20 * MINUTE,
          durationMs: 4_000,
          stopReason: "stop",
        },
      }),
    ];
    const { request } = conversation({ saved });
    expect(request(START, cold)).toEqual({
      kind: "turn",
      pauseMs: 20 * MINUTE - 4_000,
      reread: true,
    });
  });

  it("measures a reopened conversation from a saved summary or cache warm newer than its last turn", () => {
    const saved = [
      entry(START - 30 * MINUTE + 2_000, {
        type: "message",
        message: {
          role: "assistant",
          timestamp: START - 30 * MINUTE,
          durationMs: 2_000,
          stopReason: "stop",
        },
      }),
      entry(START - 3 * MINUTE, { type: "usage", kind: "cache_warm", usage: {} }),
    ];
    const { request } = conversation({ saved });
    expect(request(START, cold)).toEqual({ kind: "turn", pauseMs: 3 * MINUTE, reread: false });
  });

  it("measures the turn after a summary from the summary's end", () => {
    const { translate, request, at } = conversation();
    request(START, warm);
    translate({ type: "compaction_start", reason: "threshold" });
    at(START + 10 * MINUTE);
    translate({
      type: "compaction_end",
      reason: "threshold",
      aborted: false,
      result: { usage: { input: 96_000, output: 4_000, cacheRead: 0, cacheWrite: 0 } },
    });
    expect(request(START + 11 * MINUTE, cold)).toEqual({
      kind: "turn",
      pauseMs: MINUTE,
      reread: false,
    });
  });

  it("carries a turn's pause to a listener that subscribed after the request began", () => {
    const shared: PiSessionShared = {};
    const clock = {
      cacheLifetimeMs: () => 5 * MINUTE,
      entries: () => [],
      now: () => START,
      shared: () => shared,
    };
    const first = piSessionEvents("task", () => "openai-codex", clock);
    const earlier = { role: "assistant", timestamp: START, durationMs: 2_000, stopReason: "stop" };
    first({ type: "message_start", message: earlier });
    first({ type: "message_end", message: earlier });
    const at = START + 2_000 + 12 * MINUTE;
    const cold = {
      role: "assistant",
      timestamp: at,
      durationMs: 2_000,
      stopReason: "toolUse",
      usage: { input: 150_000, output: 600, cacheRead: 0, cacheWrite: 0 },
    };
    first({ type: "message_start", message: { role: "assistant", timestamp: at } });
    // As a disposed crewmate hands over while the reply's tool runs: the closing listener takes the turn's end.
    const closing = piSessionEvents("task", () => "openai-codex", clock);
    closing({ type: "message_end", message: cold });
    const ended = closing({ type: "turn_end", message: cold, toolResults: [] });
    expect(ended.find((event) => event.type === "turn_end")?.usage?.request).toMatchObject({
      kind: "turn",
      pauseMs: 12 * MINUTE,
    });
  });

  it("keeps a request that went through with no usage at all as a turn for Observe alone, and no refused one", () => {
    const calls: ObservedRequest[] = [];
    const { translate } = conversation({ requests: calls });
    const silent = { role: "assistant", timestamp: START, durationMs: 2_000, stopReason: "stop" };
    calls.push({ seq: 0, lifetimeMs: 5 * MINUTE, endedAt: START + 2_000, message: silent });
    translate({ type: "message_start", message: silent });
    translate({ type: "message_end", message: silent });
    const ended = translate({ type: "turn_end", message: silent, toolResults: [] });
    // Settings had no record for it; Observe counts it.
    const end = ended.find((event) => event.type === "turn_end");
    expect(end?.type === "turn_end" && end.usage).toBeUndefined();
    expect(end?.type === "turn_end" && end.observed).toEqual({ request: { kind: "turn" } });
    // A request refused before the provider counted anything stays unrecorded.
    const refused = {
      role: "assistant",
      timestamp: START + MINUTE,
      stopReason: "error",
      errorMessage: "The provider refused the request.",
    };
    calls.push({ seq: 1, lifetimeMs: 5 * MINUTE, endedAt: START + MINUTE, message: refused });
    const failed = translate({ type: "turn_end", message: refused, toolResults: [] });
    expect(failed.find((event) => event.type === "turn_end")?.usage).toBeUndefined();
  });

  it("keeps a newer cache warm's end when the summary's older call is the one that went through", () => {
    const calls: ObservedRequest[] = [];
    const { translate, request, at } = conversation({ requests: calls });
    request(START, warm);
    translate({ type: "compaction_start", reason: "threshold" });
    // The history call ends at 10 minutes, a cache warm is saved at 20, and the prefix call fails.
    calls.push({
      seq: 0,
      lifetimeMs: "off",
      summary: true,
      endedAt: START + 10 * MINUTE,
      message: {
        role: "assistant",
        stopReason: "stop",
        usage: pi({ input: 90_000, output: 3_000 }),
      },
    });
    translate({
      type: "entry_appended",
      entry: entry(START + 20 * MINUTE, { type: "usage", kind: "cache_warm", usage: {} }),
    });
    calls.push({
      seq: 1,
      lifetimeMs: "off",
      summary: true,
      endedAt: START + 21 * MINUTE,
      message: { role: "assistant", stopReason: "error", usage: pi({ input: 0, output: 0 }) },
    });
    at(START + 21 * MINUTE);
    translate({
      type: "compaction_end",
      reason: "threshold",
      aborted: false,
      errorMessage: "The summary could not be made.",
    });
    expect(request(START + 22 * MINUTE, cold)).toEqual({
      kind: "turn",
      pauseMs: 2 * MINUTE,
      reread: false,
    });
  });

  it("measures a retried request from the last one that went through, not the failed attempt", () => {
    const { request } = conversation();
    request(START, warm);
    request(START + 2_000 + 12 * MINUTE, { input: 0, output: 0 }, "error");
    expect(request(START + 2_000 + 12 * MINUTE + 4_000, cold)).toEqual({
      kind: "turn",
      pauseMs: 12 * MINUTE + 4_000,
      reread: true,
    });
  });

  it("marks an attempt the provider failed and Pi retried as a dropped turn", () => {
    const { translate } = conversation();
    const ended = translate({
      type: "turn_end",
      usageOnly: true,
      usage: { input: 150_000, output: 0, provider: "openai-codex" },
    });
    expect(ended.find((event) => event.type === "turn_end")?.usage?.request).toEqual({
      kind: "turn",
      dropped: true,
    });
    // The holder names the counts the dropped attempt's provider measured.
    const measured = translate({
      type: "turn_end",
      usageOnly: true,
      usage: { input: 150_000, output: 0, cacheRead: 0, provider: "openai-codex" },
      measured: ["input", "output"],
    });
    expect(measured.find((event) => event.type === "turn_end")?.usage?.request).toEqual({
      kind: "turn",
      dropped: true,
      measured: ["input", "output"],
    });
  });

  it("marks a finished summary as a summary", () => {
    const { translate } = conversation();
    translate({ type: "compaction_start", reason: "threshold" });
    const ended = translate({
      type: "compaction_end",
      reason: "threshold",
      aborted: false,
      result: { usage: { input: 96_000, output: 4_000, cacheRead: 0, cacheWrite: 0 } },
    });
    expect(ended[0]).toMatchObject({ type: "tool_end", usage: { request: { kind: "summary" } } });
  });
});

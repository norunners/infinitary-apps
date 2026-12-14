/**
 * E of the issue #984 plan: a summary request runs past the 180-second
 * provider timeout a first mate's reply is sent with, and past the seat's
 * 8,192-token reply cap; and D's stop: once a conversation's summary failed
 * at the limit, nothing more it sends reaches the provider. The guard over
 * a real Pi runtime for the Codex service, on its loopback stand-in.
 */
import { join } from "node:path";
import { type AssistantMessage, isContextOverflow, type Model } from "@earendil-works/pi-ai";
import { afterEach, expect, it } from "vitest";
import {
  type CodexAnswer,
  type CodexRequest,
  type CodexStandIn,
  codexStandInRuntime,
  startCodexStandIn,
} from "../../../tests/helpers/codexDialect";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { FIRSTMATE_MAX_OUTPUT_TOKENS } from "../orchestrator/seat";
import { catalogRefreshesSettled } from "./modelRuntime";
import { PI_PROVIDER_TIMEOUT_MS } from "./session";
import { guardSummaries } from "./summaryLimit";
import type { ModelRuntime } from "./types";

const PROVIDER = "fm-codex-standin";
const MODEL = "gpt-6.1-sol";

let service: CodexStandIn | undefined;
afterEach(async () => {
  await catalogRefreshesSettled();
  await service?.close();
  service = undefined;
});

type Sent = Parameters<ModelRuntime["streamSimple"]>[2];

/** The real runtime, with the options each request reached it with written down. */
async function runtime(
  answer: (request: CodexRequest) => CodexAnswer = (request) => ({
    text: request.summary ? "## Goal\nKeep the crew moving." : "Aye.",
    stop: "complete",
  }),
): Promise<{ runtime: ModelRuntime; sent: Sent[]; model: Model<string> }> {
  service = await startCodexStandIn(answer);
  const root = scratchDir("infinitary-pi-summary-limit-");
  const real = await codexStandInRuntime(service.url, join(root, "store"), PROVIDER, MODEL);
  const sent: Sent[] = [];
  const recorded = new Proxy(real, {
    get(target, property) {
      if (property === "streamSimple")
        return (...args: Parameters<ModelRuntime["streamSimple"]>) => {
          sent.push(args[2]);
          return target.streamSimple(...args);
        };
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const model = real.getModel(PROVIDER, MODEL);
  if (!model) throw new Error("The stand-in runtime has no model.");
  return { runtime: recorded, sent, model };
}

const context = {
  systemPrompt: "Summarize.",
  messages: [{ role: "user" as const, content: "The crew read the status.", timestamp: 0 }],
};

it("sends a summary with the model's own allowance and ten minutes of timeout, and a reply as it came", async () => {
  const { runtime: inner, sent, model } = await runtime();
  const guard = guardSummaries(inner);
  // The seat's model, as `boundedModel` caps it for every reply.
  const seat = { ...model, maxTokens: FIRSTMATE_MAX_OUTPUT_TOKENS };
  await guard.runtime
    .streamSimple(seat, context, { cacheRetention: "none", timeoutMs: PI_PROVIDER_TIMEOUT_MS })
    .result();
  await guard.runtime.streamSimple(seat, context, { timeoutMs: PI_PROVIDER_TIMEOUT_MS }).result();

  expect(sent.map((options) => [options?.maxTokens, options?.timeoutMs])).toEqual([
    [model.maxTokens, 600_000],
    [undefined, 180_000],
  ]);
  expect(model.maxTokens).toBeGreaterThan(FIRSTMATE_MAX_OUTPUT_TOKENS);
  expect(service?.requests.map((request) => request.maxOutputTokens)).toEqual([
    model.maxTokens,
    FIRSTMATE_MAX_OUTPUT_TOKENS,
  ]);
});

it("answers every request as the context limit, without sending it, once stopped", async () => {
  const { runtime: inner, model } = await runtime();
  const guard = guardSummaries(inner);
  guard.stop();
  const summary = await guard.runtime
    .streamSimple(model, context, { cacheRetention: "none" })
    .result();
  const reply = await guard.runtime.streamSimple(model, context, {}).result();

  for (const answer of [summary, reply]) {
    expect(answer.stopReason).toBe("error");
    expect(isContextOverflow(answer)).toBe(true);
  }
  expect(service?.requests).toEqual([]);
});

it("stops by itself once a summary runs out of time, so Pi's retry of it is never sent", async () => {
  const { runtime: inner, model } = await runtime((request) =>
    request.summary ? { silent: true } : { text: "Aye.", stop: "complete" },
  );
  const guard = guardSummaries(inner, 200);
  const first = await guard.runtime
    .streamSimple(model, context, { cacheRetention: "none" })
    .result();
  const retry = await guard.runtime
    .streamSimple(model, context, { cacheRetention: "none" })
    .result();

  expect(first.stopReason).toBe("error");
  expect(isContextOverflow(first)).toBe(false);
  expect(isContextOverflow(retry)).toBe(true);
  expect(service?.requests.map((request) => request.summary)).toEqual([true]);
});

it("refuses only later summaries while an early summary that failed at the limit runs, and says so", async () => {
  // The first request, the summary, is refused as too large; the reply after it is answered.
  const { runtime: inner, model } = await runtime((request) =>
    service?.requests[0] === request
      ? {
          refused: {
            status: 400,
            message: "Your input exceeds the context window of this model.",
          },
        }
      : { text: "Aye.", stop: "complete" },
  );
  const guard = guardSummaries(inner);
  let retry: AssistantMessage | undefined;
  const atLimit = await guard.early(async () => {
    await guard.runtime.streamSimple(model, context, { cacheRetention: "none" }).result();
    retry = await guard.runtime.streamSimple(model, context, { cacheRetention: "none" }).result();
  });
  const reply = await guard.runtime.streamSimple(model, context, {}).result();
  const later = await guard.runtime
    .streamSimple(model, context, { cacheRetention: "none" })
    .result();

  expect(atLimit).toBe(true);
  expect(retry && isContextOverflow(retry)).toBe(true);
  expect(isContextOverflow(later)).toBe(true);
  expect([reply.stopReason, reply.errorMessage]).toEqual(["stop", undefined]);
  // The summary and the reply reached the service; the retry and the later summary did not.
  expect(service?.requests).toHaveLength(2);
});

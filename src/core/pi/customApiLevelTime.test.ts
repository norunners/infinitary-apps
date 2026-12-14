// Intent: outside issue #352, claim 4, reproduced by INF-9893's lab, and the
// approved plan part level-check-time (INF-9929). A Claude profile with five
// reasoning levels sent 11 check requests under one 60-second bound and timed
// out after 10 on a gateway taking 6 s each; a gateway that sends its end
// event and keeps the connection open held a check until its bound; and the
// picture request's made-up tool turn was refused by a gateway that requires
// signed thinking. Every wait here is on a fake clock.
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  startTimedGateway,
  type TimedGatewayOptions,
} from "../../../tests/helpers/timedClaudeGateway";
import { type CustomConnectionCandidate, checkCustomApiModel } from "./customApiCheck";
import { customCapabilities, customPiModel } from "./customApiModels";
import { CustomApiError } from "./customApiPolicy";
import { customApiStream } from "./customApiStream";

const BASE = "http://127.0.0.1:9/v1";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

function candidate(
  protocol: CustomConnectionCandidate["protocol"],
  model: string,
  extra: Partial<CustomConnectionCandidate> = {},
): CustomConnectionCandidate {
  return {
    protocol,
    model,
    baseUrl: BASE,
    mode: "local",
    credential: { kind: "bearer", key: "lab-key-not-a-real-key-0123456789" },
    credentialRevision: "lab-revision",
    limits: { context: 200_000, output: 32_000 },
    storage: { kind: "no-store" },
    ...extra,
  };
}
const opus = () =>
  candidate("anthropic-messages", "claude-opus-5-5", {
    capabilities: customCapabilities(
      "anthropic-messages",
      "anthropic/claude-opus-5-5",
      undefined,
      BASE,
    ),
  });

/** Runs work on the fake clock until it settles; `ms` is the clock time it took. */
async function settle<T>(work: Promise<T>) {
  const started = Date.now();
  let outcome: { value?: T; error?: unknown; ms?: number } | undefined;
  work.then(
    (value) => {
      outcome = { value, ms: Date.now() - started };
    },
    (error: unknown) => {
      outcome = { error, ms: Date.now() - started };
    },
  );
  for (let step = 0; !outcome && step < 2_000; step++) await vi.advanceTimersToNextTimerAsync();
  if (!outcome) throw new Error("the work never settled");
  return outcome;
}

function check(subject: CustomConnectionCandidate, options: TimedGatewayOptions) {
  const gateway = startTimedGateway(options);
  return { gateway, run: settle(checkCustomApiModel(subject, undefined, () => gateway.transport)) };
}

describe("#352 claim 4: each reasoning level gets its own check time", () => {
  it("saves a five-level Claude profile on a gateway taking 6 s per request", async () => {
    const { gateway, run } = check(opus(), { protocol: "anthropic-messages", latencyMs: 6_000 });
    const { value, error, ms } = await run;
    expect(error).toBeUndefined();
    expect(value?.readsPictures).toBe(true);
    // Two requests at each of five levels, then the picture: 11 at 6 s each.
    expect(gateway.requests).toHaveLength(11);
    expect(ms).toBe(66_000);
  });

  it("names the level whose own time ran out, after the levels before it passed", async () => {
    // Low and Medium answer in 6 s each; the server stops answering at High's first request.
    const { gateway, run } = check(opus(), {
      protocol: "anthropic-messages",
      latencyMs: 6_000,
      stallFrom: 5,
    });
    const { error, ms } = await run;
    expect(error).toBeInstanceOf(CustomApiError);
    expect(error).toMatchObject({
      category: "timeout",
      timedOutAt: { level: "high", reached: 3, levels: 5 },
    });
    expect(gateway.requests).toHaveLength(5);
    expect(ms).toBe(4 * 6_000 + 60_000);
  });

  it("gives the picture request its own minute after each level nearly filled its own", async () => {
    // Each of the ten text requests takes just under half a minute; the picture request never answers.
    const { gateway, run } = check(opus(), {
      protocol: "anthropic-messages",
      latencyMs: 29_999,
      stallFrom: 11,
    });
    const { value, error, ms } = await run;
    expect(error).toBeUndefined();
    expect(value?.readsPictures).toBe(false);
    expect(gateway.requests).toHaveLength(11);
    expect(ms).toBe(10 * 29_999 + 60_000);
  });

  it("checks every listed level Find finds inside Find's shared total", async () => {
    const listed = ["low", "medium", "high", "xhigh", "max"] as const;
    const { gateway, run } = check(
      candidate("anthropic-messages", "claude-gateway-model", {
        findReasoning: true,
        listedLevels: listed,
      }),
      { protocol: "anthropic-messages", latencyMs: 6_000 },
    );
    const { value, error } = await run;
    expect(error).toBeUndefined();
    expect(value?.discoveredReasoning).toMatchObject({ discovered: "messages" });
    expect(value?.discoveredReasoning?.refused).toBeUndefined();
    // The first reply, the High probe, two requests at each listed level and the picture.
    expect(gateway.requests).toHaveLength(13);
  });
});

describe("#352 claim 4: a reply ends at its end event when the gateway keeps the connection open", () => {
  for (const protocol of ["openai-completions", "anthropic-messages"] as const)
    it(`saves on ${protocol} without waiting for the connection to close`, async () => {
      const { gateway, run } = check(candidate(protocol, "claude-gateway-model"), {
        protocol,
        keepsOpen: true,
      });
      const { error, ms } = await run;
      expect(error).toBeUndefined();
      expect(ms).toBe(0);
      // Each of the three replies was let go once its end event arrived.
      expect(gateway.released()).toBe(3);
    });

  for (const protocol of ["openai-completions", "anthropic-messages"] as const)
    it(`ends a real turn's reply on ${protocol} at its end event`, async () => {
      const gateway = startTimedGateway({ protocol, keepsOpen: true });
      const generation = {
        protocol,
        model: "claude-gateway-model",
        limits: { context: 200_000, output: 32_000 },
        storage: { kind: "no-store" as const },
      };
      const stream = customApiStream(async () => ({
        transport: gateway.transport,
        release: () => undefined,
        generation,
      }));
      const model = customPiModel(generation);
      const context = normalizeContext({
        systemPrompt: "Answer the person.",
        messages: [{ role: "user", content: "Run the connection check.", timestamp: 0 }],
        tools: [
          {
            name: "firstmate_echo",
            description: "Echo.",
            parameters: { type: "object", properties: {} } as never,
          },
        ],
      });
      const { value, ms } = await settle(stream(model, context, {}).result());
      expect(value?.errorMessage).toBeUndefined();
      expect(value?.stopReason).toBe("toolUse");
      expect(ms).toBe(0);
      expect(gateway.released()).toBe(1);
    });
});

describe("#352 claim 4: the picture request replays the model's own first reply", () => {
  for (const protocol of ["openai-completions", "anthropic-messages"] as const)
    it(`reads the picture through a ${protocol} gateway that requires signed thinking`, async () => {
      const { gateway, run } = check(candidate(protocol, "claude-gateway-model"), {
        protocol,
        thinksByDefault: true,
      });
      const { value, error } = await run;
      expect(error).toBeUndefined();
      expect(gateway.refusals).toEqual([]);
      expect(value?.readsPictures).toBe(true);
      expect(value?.reasonsOnItsOwn).toBe(true);
    });
});

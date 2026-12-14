import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { customModelInputSchema } from "@shared/customApi";
import { describe, expect, it } from "vitest";
import {
  chatFrame,
  customChatCall,
  customChatText,
  customResponsesText,
} from "../../../tests/helpers/customApiDialect";
import { checkCustomApiModel, customModelFingerprint } from "./customApiCheck";
import { readCustomApiFile } from "./customApiFile";
import { customStatedCapabilities } from "./customApiModels";
import { generateCustomApi } from "./customApiProtocol";
import type { CustomApiTransport } from "./customApiTransport";

const token = "FIRSTMATE_CUSTOM_API_OK";
const levels = {
  off: null,
  minimal: null,
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: null,
  max: null,
};
const perLevel = Object.fromEntries(
  ["low", "medium", "high"].map((level) => [level, { thinking_config: { thinking_level: level } }]),
);
const gemini = {
  id: "gemini-model",
  reasoning: true,
  thinkingLevelMap: levels,
  compat: { supportsReasoningEffort: false, maxTokensField: "max_completion_tokens" },
  samplingParamsByThinkingLevel: perLevel,
};
const read = (api: string, model: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  readCustomApiFile(
    JSON.stringify({
      providers: {
        litellm: { baseUrl: "https://proxy.example.com/v1", api, models: [model], ...extra },
      },
    }),
  ).connections[0];

describe("a connection file's maxTokensField and sampling parameters", () => {
  it("keeps Pi's maxTokensField and per-level fields on a Chat model that reasons", () => {
    const connection = read("openai-completions", gemini);
    expect(connection?.warnings).toEqual([]);
    expect(connection?.definition?.models[0]).toMatchObject({
      statedReasoning: { compat: { supportsReasoningEffort: false } },
      requestFields: {
        maxTokensField: "max_completion_tokens",
        samplingParamsByThinkingLevel: perLevel,
      },
    });
  });

  it("keeps maxTokensField and samplingParams on a Chat model with no reasoning", () => {
    const connection = read("openai-completions", {
      id: "plain",
      compat: { maxTokensField: "max_completion_tokens" },
      samplingParams: { top_p: 0.9 },
    });
    expect(connection?.warnings).toEqual([]);
    expect(connection?.definition?.models[0]?.requestFields).toEqual({
      maxTokensField: "max_completion_tokens",
      samplingParams: { top_p: 0.9 },
    });
  });

  it("keeps samplingParams on Responses but says maxTokensField is unused there", () => {
    const connection = read("openai-responses", {
      id: "r",
      compat: { maxTokensField: "max_tokens" },
      samplingParams: { top_p: 0.9 },
    });
    expect(connection?.warnings).toEqual([
      { kind: "unused", key: "compat.maxTokensField", model: "r" },
    ]);
    expect(connection?.definition?.models[0]?.requestFields).toEqual({
      samplingParams: { top_p: 0.9 },
    });
  });

  it("still says Messages ignores sampling parameters", () => {
    const connection = read("anthropic-messages", { id: "m", samplingParams: { top_p: 0.9 } });
    expect(connection?.warnings).toEqual([{ kind: "sampling", key: "samplingParams", model: "m" }]);
    expect(connection?.definition?.models[0]?.requestFields).toBeUndefined();
  });

  it("drops the keys the request policy owns and names each one", () => {
    const connection = read("openai-completions", {
      id: "c",
      samplingParams: { messages: [], top_p: 0.5, max_tokens: 1 },
      samplingParamsByThinkingLevel: { high: { tools: [], top_k: 4 } },
    });
    expect(connection?.warnings).toEqual([
      { kind: "unused", key: "samplingParams.messages", model: "c" },
      { kind: "unused", key: "samplingParams.max_tokens", model: "c" },
      { kind: "unused", key: "samplingParamsByThinkingLevel.high.tools", model: "c" },
    ]);
    expect(connection?.definition?.models[0]?.requestFields).toEqual({
      samplingParams: { top_p: 0.5 },
      samplingParamsByThinkingLevel: { high: { top_k: 4 } },
    });
  });

  it.each([
    ["prompt", "in place of the conversation"],
    ["prompt_cache_retention", "over the person's cache choice"],
    ["prompt_cache_options", "over the person's cache choice"],
  ])("drops %s, which a gateway would honor %s", (key) => {
    const connection = read("openai-responses", {
      id: "r",
      samplingParams: { [key]: "24h", top_p: 0.5 },
      samplingParamsByThinkingLevel: { low: { [key]: "x" } },
    });
    expect(connection?.warnings).toEqual([
      { kind: "unused", key: `samplingParams.${key}`, model: "r" },
      { kind: "unused", key: `samplingParamsByThinkingLevel.low.${key}`, model: "r" },
    ]);
    expect(connection?.definition?.models[0]?.requestFields).toEqual({
      samplingParams: { top_p: 0.5 },
    });
  });

  it("refuses a maxTokensField Pi does not know", () => {
    expect(
      read("openai-completions", { id: "c", compat: { maxTokensField: "limit" } })?.refused,
    ).toBe("invalid");
  });
});

describe("the import check and the request fields", () => {
  function candidate() {
    const stated = read("openai-completions", gemini)?.definition?.models[0];
    if (!stated?.statedReasoning || !stated.requestFields) throw new Error("Expected the model");
    return {
      protocol: "openai-completions",
      model: stated.id,
      baseUrl: "https://proxy.example.com/v1",
      mode: "public",
      credential: { kind: "bearer", key: "synthetic-key" },
      credentialRevision: "test-revision",
      limits: { context: 32_768, output: 4_096 },
      storage: { kind: "no-store" },
      textOnly: true,
      capabilities: customStatedCapabilities("openai-completions", stated.statedReasoning),
      requestFields: stated.requestFields,
    } as const;
  }

  function gateway(callId?: string) {
    const requests: Record<string, unknown>[] = [];
    const makeTransport = (): CustomApiTransport => ({
      async request(operation, raw) {
        if (operation !== "chat/completions" || !raw) throw new Error("Expected Chat request");
        const body = JSON.parse(raw);
        requests.push(body);
        if (body.reasoning_effort !== undefined)
          return new Response("reasoning_effort is not supported", { status: 400 });
        const reply = JSON.stringify(body.messages).includes('"role":"tool"')
          ? customChatText(token)
          : customChatCall("firstmate_echo", JSON.stringify({ text: token }), callId);
        return new Response(chatFrame({ reasoning_content: "thinking" }) + reply, {
          headers: { "Content-Type": "text/event-stream" },
        });
      },
      assertSafeOutput() {},
      close() {},
    });
    return { requests, makeTransport };
  }

  it("passes a gateway that refuses reasoning_effort, sending each level's own field and the named limit", async () => {
    const { requests, makeTransport } = gateway();
    const proof = await checkCustomApiModel(candidate(), undefined, makeTransport);
    expect(proof.fingerprint).toBe(customModelFingerprint(candidate()));
    expect(requests.every((body) => body.reasoning_effort === undefined)).toBe(true);
    expect(new Set(requests.map((body) => JSON.stringify(body.thinking_config)))).toEqual(
      new Set(Object.values(perLevel).map((fields) => JSON.stringify(fields.thinking_config))),
    );
    expect(requests.every((body) => typeof body.max_completion_tokens === "number")).toBe(true);
    expect(requests.some((body) => body.max_tokens !== undefined)).toBe(false);
  });

  it("passes when the gateway signs the tool call id, and replays that id unchanged", async () => {
    const signed = `call_1514954686452964344__thought__${"AY89a1/Ccpp30me8mb+S0Wb7Lsdt36FkK5b4otJI1p4lMsQ".repeat(14)}A=`;
    const { requests, makeTransport } = gateway(signed);
    await checkCustomApiModel(candidate(), undefined, makeTransport);
    const replayed = requests
      .flatMap((body) => body.messages as { role: string; tool_call_id?: string }[])
      .filter((message) => message.role === "tool");
    expect(replayed.length).toBeGreaterThan(0);
    expect(replayed.every((message) => message.tool_call_id === signed)).toBe(true);
  });

  it("passes a signed tool call id whose signature is 6,700 characters, as a long crewmate session returns", async () => {
    const signed = `call_1514954686452964344__thought__${"AY89a1/Ccpp30me8mb+S0Wb7Lsdt36FkK5b4otJI1p4lMsQ".repeat(139)}A=`;
    expect(signed.length - "call_1514954686452964344__thought__".length).toBeGreaterThan(6000);
    const { requests, makeTransport } = gateway(signed);
    await checkCustomApiModel(candidate(), undefined, makeTransport);
    const replayed = requests
      .flatMap((body) => body.messages as { role: string; tool_call_id?: string }[])
      .filter((message) => message.role === "tool");
    expect(replayed.length).toBeGreaterThan(0);
    expect(replayed.every((message) => message.tool_call_id === signed)).toBe(true);
  });

  it.each([
    ["longer than 65536 characters", `call_1__thought__${"A".repeat(65537)}`],
    ["holding a space", "call_1__thought__AAAA BBBB"],
    ["holding a quote", 'call_1__thought__AAAA"BBBB'],
  ])("still refuses a thought-signed tool call id %s", async (_name, bad) => {
    const { makeTransport } = gateway(bad);
    await expect(checkCustomApiModel(candidate(), undefined, makeTransport)).rejects.toMatchObject({
      category: "incompatible",
    });
  });

  it("changes the fingerprint when a request field changes", () => {
    const kept = candidate();
    const changed = {
      ...kept,
      requestFields: { ...kept.requestFields, maxTokensField: "max_tokens" as const },
    };
    expect(customModelFingerprint(changed)).not.toBe(customModelFingerprint(kept));
    const { requestFields: _none, ...bare } = kept;
    expect(customModelFingerprint(bare)).not.toBe(customModelFingerprint(kept));
  });
});

describe("prompt_cache_options in a saved connection", () => {
  // A connection file could set it through sampling fields before the reader
  // dropped it; such a saved model must keep loading and never send it.
  const saved = {
    samplingParams: { prompt_cache_options: { mode: "explicit" }, top_p: 0.5 },
    samplingParamsByThinkingLevel: { low: { prompt_cache_options: { ttl: "24h" } } },
  };

  it("still loads a saved model whose sampling fields carry it", () => {
    const parsed = customModelInputSchema.safeParse({
      id: "r",
      context: 32_768,
      output: 4_096,
      requestFields: saved,
    });
    expect(parsed.success).toBe(true);
  });

  it.each([
    ["openai-responses", "responses"],
    ["openai-completions", "chat/completions"],
  ] as const)("leaves it out of the %s request it sends", async (protocol, operation) => {
    const bodies: Record<string, unknown>[] = [];
    const transport: CustomApiTransport = {
      async request(sent, raw) {
        if (sent !== operation || !raw) throw new Error(`Expected a ${operation} request`);
        const body = JSON.parse(raw);
        bodies.push(body);
        return new Response(
          protocol === "openai-responses" ? customResponsesText(token) : customChatText(token),
          { headers: { "Content-Type": "text/event-stream" } },
        );
      },
      assertSafeOutput() {},
      close() {},
    };
    await generateCustomApi(transport, {
      protocol,
      model: "r",
      limits: { context: 32_768, output: 4_096 },
      storage: { kind: "no-store" },
      requestFields: saved,
      context: normalizeContext({
        systemPrompt: "Synthetic instructions.",
        messages: [{ role: "user", content: "Synthetic request.", timestamp: 0 }],
      }),
    });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]?.top_p).toBe(0.5);
    expect(bodies[0]).not.toHaveProperty("prompt_cache_options");
  });
});

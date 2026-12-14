import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { Type } from "typebox";
import { expect, it } from "vitest";
import { customChatCall } from "../../../tests/helpers/customApiDialect";
import { customPiModel, customStatedCapabilities } from "./customApiModels";
import { type CustomGeneration, generateCustomApi } from "./customApiProtocol";
import { piCardWriter } from "./piCardWriter";

// The card-header plan distinguishes an applied level on a custom connection from a model-managed one.
it("reads the effort actually sent for a custom card call and ignores the selected level on a fallback", async () => {
  const protocol = "openai-completions";
  const configured = customStatedCapabilities(protocol, { thinkingLevelMap: { medium: "low" } });
  for (const capabilities of [configured, undefined]) {
    const input: CustomGeneration = {
      protocol,
      model: "qwen3:4b",
      limits: { context: 32_768, output: 4096 },
      storage: { kind: "no-store" },
      reasoning: "medium",
      capabilities,
      context: normalizeContext({
        messages: [{ role: "user", content: "Which repo holds the panels plan?", timestamp: 0 }],
        tools: [
          {
            name: "emit_card",
            description: "Show a card",
            parameters: Type.Object({ title: Type.String() }),
          },
        ],
      }),
    };
    const sent: unknown[] = [];
    const reply = await generateCustomApi(
      {
        async request(_, body) {
          if (!body) throw new Error("No generation body");
          sent.push(JSON.parse(body).reasoning_effort);
          return new Response(
            customChatCall("emit_card", '{"title":"The panels plan is already in your project"}'),
            { headers: { "Content-Type": "text/event-stream" } },
          );
        },
        assertSafeOutput() {},
        close() {},
      },
      input,
    );
    const model = customPiModel(input);
    const catalog = {
      getModel: (_provider: string, id: string) => (id === model.id ? model : undefined),
    };
    expect(sent).toEqual([capabilities ? "low" : undefined]);
    expect(piCardWriter(reply, catalog, undefined, false)).toEqual({
      model: "qwen3:4b",
      modelEffort: capabilities ? "low" : "default",
    });
    expect(
      piCardWriter(
        { ...reply, responseModel: "qwen3:8b" },
        catalog,
        { provider: reply.provider, model: reply.model, level: "medium" },
        false,
      ),
    ).toEqual({ model: "qwen3:8b" });
    expect(
      piCardWriter({ ...reply, providerThinkingLevel: "high" }, catalog, undefined, false)
        ?.modelEffort,
    ).toBe("high");
    expect(
      piCardWriter(
        reply,
        { getModel: () => ({ ...model, baseUrl: "http://127.0.0.1:11434/v1" }) },
        undefined,
        true,
      )?.modelEffort,
    ).toBe(capabilities ? "low" : undefined);
  }
});

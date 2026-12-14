import { afterEach, describe, expect, it } from "vitest";
import {
  type LitellmGateway,
  type LitellmGatewayOptions,
  startLitellmGateway,
} from "../../../tests/helpers/litellmClaudeGateway";
import {
  type StrictMessagesOptions,
  type StrictMessagesServer,
  startStrictMessages,
} from "../../../tests/helpers/strictClaudeMessages";
import { type CustomConnectionCandidate, checkCustomApiModel } from "./customApiCheck";
import { customCapabilities, customCapabilityProfiles } from "./customApiModels";
import { CustomApiError } from "./customApiPolicy";

/**
 * Outside issue #328, reproduced by INF-9830's lab, and #352's claims 3 and 5,
 * reproduced by INF-9893's lab: a Claude reasoning profile would not save on
 * Anthropic or on a strict gateway in front of Claude. On Messages, Pi's
 * profiles for the newest Claude models asked for per-message effort and
 * system markers behind a beta header the connection never forwards; on Chat,
 * Claude's only profiles are OpenRouter's, which sent OpenRouter's own
 * top-level `reasoning` object to a gateway that is not OpenRouter.
 */

const servers: (StrictMessagesServer | LitellmGateway)[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});
async function messagesServer(options: StrictMessagesOptions = {}) {
  const server = await startStrictMessages(options);
  servers.push(server);
  return server;
}
async function chatGateway(options: LitellmGatewayOptions) {
  const gateway = await startLitellmGateway(options);
  servers.push(gateway);
  return gateway;
}

function candidate(
  protocol: CustomConnectionCandidate["protocol"],
  baseUrl: string,
  model: string,
  extra: Partial<CustomConnectionCandidate> = {},
): CustomConnectionCandidate {
  return {
    protocol,
    model,
    baseUrl,
    mode: "local",
    credential: { kind: "bearer", key: "lab-key-not-a-real-key-0123456789" },
    credentialRevision: "lab-revision",
    limits: { context: 200_000, output: 32_000 },
    storage: { kind: "no-store" },
    ...extra,
  };
}
function profiled(
  protocol: CustomConnectionCandidate["protocol"],
  baseUrl: string,
  model: string,
  profile: string,
  cacheRetention: "none" | "short" = "none",
) {
  return candidate(protocol, baseUrl, model, {
    cacheRetention,
    capabilities: customCapabilities(protocol, profile, undefined, baseUrl),
  });
}
const generations = (server: StrictMessagesServer) =>
  server.requests.filter(({ path }) => path.startsWith("/v1/messages"));
const chats = (gateway: LitellmGateway) =>
  gateway.requests.filter(({ path }) => path === "/v1/chat/completions");

describe("INF-9830 lab: a Claude reasoning profile on Anthropic Messages", () => {
  for (const cache of ["short", "none"] as const)
    it(`saves Opus 5.5 with its profile and ${cache} cache, sending each level as top-level effort`, async () => {
      const server = await messagesServer();
      await checkCustomApiModel(
        profiled(
          "anthropic-messages",
          server.baseUrl,
          "claude-opus-5-5",
          "anthropic/claude-opus-5-5",
          cache,
        ),
      );
      const sent = generations(server);
      expect(server.refusals).toEqual([]);
      // Two requests at each of the profile's five levels, then the picture request.
      expect(
        sent.map(
          ({ body }) => (body.output_config as { effort?: string } | undefined)?.effort ?? null,
        ),
      ).toEqual([
        "low",
        "low",
        "medium",
        "medium",
        "high",
        "high",
        "xhigh",
        "xhigh",
        "max",
        "max",
        null,
      ]);
      for (const { beta, body } of sent) {
        expect(beta).toBeUndefined();
        const messages = body.messages as Record<string, unknown>[];
        expect(
          messages.every((message) => Object.keys(message).sort().join() === "content,role"),
        ).toBe(true);
      }
    });

  it("saves each Anthropic profile the form offers", async () => {
    const saved: Record<string, boolean> = {};
    const ids = customCapabilityProfiles()
      .filter(
        ({ protocol, id }) => protocol === "anthropic-messages" && id.startsWith("anthropic/"),
      )
      .map(({ id }) => id.slice("anthropic/".length));
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      const server = await messagesServer();
      saved[id] = await checkCustomApiModel(
        profiled("anthropic-messages", server.baseUrl, id, `anthropic/${id}`, "short"),
      ).then(
        () => true,
        () => false,
      );
    }
    expect(Object.entries(saved).filter(([, passed]) => !passed)).toEqual([]);
  });

  it("saves Model's own with no output_config at all", async () => {
    const server = await messagesServer();
    await checkCustomApiModel(
      candidate("anthropic-messages", server.baseUrl, "claude-opus-5-5", {
        cacheRetention: "short",
      }),
    );
    expect(
      generations(server).some(({ body }) => JSON.stringify(body).includes("output_config")),
    ).toBe(false);
  });
});

describe("INF-9893 lab, claim 3: a Claude reasoning profile on Chat through a strict gateway", () => {
  it("sends the OpenRouter profile's levels as reasoning_effort to an address that is not OpenRouter's", async () => {
    const gateway = await chatGateway({ strict: true });
    await checkCustomApiModel(
      profiled(
        "openai-completions",
        gateway.baseUrl,
        "claude-opus-4-8",
        "openrouter/anthropic/claude-opus-4.8:batch",
      ),
    );
    expect(gateway.refusals).toEqual([]);
    const sent = chats(gateway);
    expect(sent.some(({ body }) => "reasoning" in body)).toBe(false);
    expect(sent.map(({ body }) => body.reasoning_effort ?? null)).toEqual([
      "low",
      "low",
      "medium",
      "medium",
      "high",
      "high",
      "xhigh",
      "xhigh",
      "max",
      "max",
      // The picture request sends no level, so the profile's Off.
      "none",
    ]);
  });

  it("keeps OpenRouter's own reasoning object for OpenRouter's address", () => {
    const profile = "openrouter/anthropic/claude-opus-4.8:batch";
    expect(
      customCapabilities("openai-completions", profile, undefined, "https://openrouter.ai/api/v1")
        .compat,
    ).toMatchObject({ thinkingFormat: "openrouter" });
    expect(
      customCapabilities("openai-completions", profile, undefined, "https://llm.example.com/v1")
        .compat,
    ).toMatchObject({ thinkingFormat: "openai", supportsReasoningEffort: true });
  });

  it("still saves a typed line with Find when checking on the same gateway", async () => {
    const gateway = await chatGateway({ strict: true });
    const proof = await checkCustomApiModel(
      candidate("openai-completions", gateway.baseUrl, "claude-opus-4-8", { findReasoning: true }),
    );
    expect(proof.discoveredReasoning?.discovered).toBe("effort");
  });
});

describe("INF-9893 lab, claim 5: the newest Claude profiles against a strict gateway", () => {
  for (const [protocol, profile, model] of [
    ["openai-completions", "openrouter/anthropic/claude-fable-5.2:batch", "claude-fable-5-2"],
    ["anthropic-messages", "anthropic/claude-fable-5-2", "claude-fable-5-2"],
    ["openai-completions", "openrouter/anthropic/claude-opus-5.5:batch", "claude-opus-5-5"],
    ["anthropic-messages", "anthropic/claude-opus-5-5", "claude-opus-5-5"],
  ] as const)
    it(`saves ${profile}`, async () => {
      const server =
        protocol === "anthropic-messages"
          ? await messagesServer()
          : await chatGateway({ strict: true });
      await checkCustomApiModel(profiled(protocol, server.baseUrl, model, profile));
      expect(server.refusals).toEqual([]);
    });
});

describe("a profile whose settings the server refuses", () => {
  const refusal = async (check: Promise<unknown>) => {
    const error = await check.then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(CustomApiError);
    return error as CustomApiError;
  };

  it("asks once more without reasoning and cache, and says the profile's settings were refused", async () => {
    const server = await messagesServer({ refuses: ["thinking", "output_config"] });
    const error = await refusal(
      checkCustomApiModel(
        profiled(
          "anthropic-messages",
          server.baseUrl,
          "claude-opus-4-8",
          "anthropic/claude-opus-4-8",
          "short",
        ),
      ),
    );
    expect(error).toMatchObject({
      category: "server",
      status: 400,
      reason: "thinking: Extra inputs are not permitted",
      settingsRefused: true,
    });
    const [first, second, ...rest] = generations(server);
    expect(rest).toEqual([]);
    expect(JSON.stringify(first?.body)).toContain("cache_control");
    expect(Object.keys(second?.body ?? {})).not.toContain("thinking");
    expect(JSON.stringify(second?.body)).not.toContain("cache_control");
  });

  it("leaves a refusal of the plain request as it was", async () => {
    const gateway = await chatGateway({ strict: true, refuses: ["messages"] });
    const error = await refusal(
      checkCustomApiModel(
        profiled(
          "openai-completions",
          gateway.baseUrl,
          "claude-opus-4-8",
          "openrouter/anthropic/claude-opus-4.8:batch",
        ),
      ),
    );
    expect(error).toMatchObject({ category: "server", status: 400 });
    expect(error.settingsRefused).toBeUndefined();
    expect(chats(gateway)).toHaveLength(2);
  });

  it("asks nothing more for a line with no profile", async () => {
    const gateway = await chatGateway({ strict: true, refuses: ["messages"] });
    const error = await refusal(
      checkCustomApiModel(candidate("openai-completions", gateway.baseUrl, "claude-opus-4-8")),
    );
    expect(error.settingsRefused).toBeUndefined();
    expect(chats(gateway)).toHaveLength(1);
  });
});

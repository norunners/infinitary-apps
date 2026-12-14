import { afterEach, describe, expect, it } from "vitest";
import {
  type LitellmGateway,
  type LitellmGatewayOptions,
  replayedToolTurns,
  startLitellmGateway,
} from "../../../tests/helpers/litellmClaudeGateway";
import { checkCustomApiModel } from "./customApiCheck";

/**
 * Outside issue #352, claim 7, reproduced by INF-9893's lab: a Chat
 * Completions connection to a LiteLLM gateway in front of Claude, for a model
 * that thinks by default with no reasoning profile (Model's own). Claude
 * refuses a tool turn sent back without its signed thinking blocks, so Save's
 * check failed on its second request and real tool turns failed the same way.
 */

const gateways: LitellmGateway[] = [];
afterEach(async () => {
  await Promise.all(gateways.splice(0).map((gateway) => gateway.close()));
});
async function gateway(options: LitellmGatewayOptions) {
  const started = await startLitellmGateway(options);
  gateways.push(started);
  return started;
}

function candidate(baseUrl: string) {
  return {
    protocol: "openai-completions",
    model: "claude-opus-4-8",
    baseUrl,
    mode: "local",
    credential: { kind: "bearer", key: "lab-key-not-a-real-key-0123456789" },
    credentialRevision: "lab-revision",
    limits: { context: 200_000, output: 32_000 },
    storage: { kind: "no-store" },
  } as const;
}

describe("INF-9893 lab case 7: a model that reasons on its own, with no profile", () => {
  it("passes Save's check on Chat through a gateway that requires the signed thinking back", async () => {
    const lab = await gateway({ thinksByDefault: true });
    // The check throws unless its text request and the tool turn after it were answered.
    const proof = await checkCustomApiModel(candidate(lab.baseUrl));
    expect(proof.reasonsOnItsOwn).toBe(true);
    const [first, second] = lab.requests.filter(({ path }) => path === "/v1/chat/completions");
    expect(replayedToolTurns(first?.body ?? {})).toEqual([]);
    const [turn] = replayedToolTurns(second?.body ?? {});
    expect(turn?.thinking_blocks).toEqual(lab.issued.get(1));
    expect(turn?.reasoning_content).toBe("The check asks me to call the echo tool.");
  });

  it("sends a server that sends no thinking blocks the same reasoning_content and no new field", async () => {
    const plain = await gateway({ thinksByDefault: true, noThinkingBlocks: true });
    await checkCustomApiModel(candidate(plain.baseUrl));
    const [, second] = plain.requests.filter(({ path }) => path === "/v1/chat/completions");
    const turns = replayedToolTurns(second?.body ?? {});
    expect(turns).toHaveLength(1);
    expect(turns[0]).not.toHaveProperty("thinking_blocks");
    expect(turns[0]?.reasoning_content).toBe("The check asks me to call the echo tool.");
    for (const { body } of plain.requests)
      expect(JSON.stringify(body)).not.toContain("thinking_blocks");
  });
});

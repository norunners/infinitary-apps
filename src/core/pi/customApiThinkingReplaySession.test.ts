import { join } from "node:path";
import { Type } from "typebox";
import { afterEach, describe, expect, it } from "vitest";
import {
  type LitellmGateway,
  replayedToolTurns,
  startLitellmGateway,
} from "../../../tests/helpers/litellmClaudeGateway";
import type { SessionEvent } from "../session/session";
import { boundTool } from "../session/tools";
import { input, vault } from "./customApiAccountsFixture";
import { createPiSessionFactory } from "./session";

/**
 * Outside issue #352, claim 7: on a Chat connection to a LiteLLM gateway in
 * front of Claude that thinks by default, every tool turn of a rolling session
 * must send Claude's signed thinking back, or the gateway refuses the request
 * after the tool and the turn fails.
 */

const gateways: LitellmGateway[] = [];
afterEach(async () => {
  await Promise.all(gateways.splice(0).map((gateway) => gateway.close()));
});

describe("a rolling session on that connection", () => {
  it("sends each tool turn's signed and redacted thinking back, after reopening its record too", async () => {
    const lab = await startLitellmGateway({
      thinksByDefault: true,
      redacted: true,
      reply: (body) => {
        const last = body.messages?.at(-1);
        return last?.role === "tool"
          ? { text: "Done." }
          : { call: { name: "session_echo", args: JSON.stringify({ text: "session-value" }) } };
      },
    });
    gateways.push(lab);
    const world = vault();
    const draft = world.vault.customPrepare({
      ...input(lab.baseUrl, "openai-completions"),
      models: [{ id: "claude-opus-4-8", context: 200_000, output: 32_000 }],
    });
    await world.vault.customCheck(draft.draftId ?? "", "claude-opus-4-8");
    const account = await world.vault.customSave(draft.draftId ?? "", false);
    const runtime = await world.vault.runtimeFor(account.id);
    const factory = createPiSessionFactory({ agentDir: join(world.paths.userData, "agent") });
    const echoed: string[] = [];
    const open = (resume?: ReturnType<Awaited<ReturnType<typeof factory.open>>["resume"]>) =>
      factory.open({
        machine: "local",
        owner: "synthetic-session",
        cwd: world.paths.userData,
        binding: { backend: "pi", accountId: account.id, runtime },
        model: { provider: account.providerId, id: "claude-opus-4-8" },
        thinking: { level: "off" },
        instructions: { base: "Synthetic session instruction" },
        builtins: "none",
        tools: [
          boundTool({
            name: "session_echo",
            label: "Synthetic echo",
            description: "Echo a synthetic value in memory",
            parameters: Type.Object({ text: Type.String() }),
            run: ({ text }) => {
              echoed.push(text);
              return { text };
            },
          }),
        ],
        shape: {
          turns: "rolling",
          record: { dir: join(world.paths.userData, "sessions"), ...(resume ? { resume } : {}) },
        },
      });
    const events: SessionEvent[] = [];
    const checkRequests = lab.requests.length;
    const checkRefusals = lab.refusals.length;
    const session = await open();
    session.subscribe((event) => events.push(event));
    await session.prompt("Synthetic tool work");
    const resume = session.resume();
    session.dispose();
    await session.closed();
    const reopened = await open(resume);
    reopened.subscribe((event) => events.push(event));
    try {
      await reopened.prompt("Synthetic tool work after reopening");
      expect(echoed).toEqual(["session-value", "session-value"]);
      expect(events.filter((event) => event.type === "turn_failed")).toEqual([]);
      expect(lab.refusals.slice(checkRefusals)).toEqual([]);
      const work = lab.requests.slice(checkRequests).map(({ body }) => replayedToolTurns(body));
      // Call, answer after the tool, then the same after reopening the record.
      expect(work).toHaveLength(4);
      const calls = [...lab.issued.keys()].slice(-4);
      const firstCall = lab.issued.get(calls[0] ?? 0);
      const secondCall = lab.issued.get(calls[2] ?? 0);
      expect(firstCall?.map((block) => block.type)).toEqual(["thinking", "redacted_thinking"]);
      expect(work[1]?.map((turn) => turn.thinking_blocks)).toEqual([firstCall]);
      expect(work[2]?.map((turn) => turn.thinking_blocks)).toEqual([firstCall]);
      expect(work[3]?.map((turn) => turn.thinking_blocks)).toEqual([firstCall, secondCall]);
    } finally {
      reopened.dispose();
      await reopened.closed();
    }
  });
});

import {
  type AssistantMessage,
  type Context,
  type Model,
  normalizeContext,
} from "@earendil-works/pi-ai";
import { stream as streamCompletions } from "@earendil-works/pi-ai/api/openai-completions";
import { describe, expect, it } from "vitest";
import { chatFrame } from "../../../tests/helpers/customApiDialect";

/**
 * Outside issue #352: a LiteLLM gateway in front of Claude returns Claude's
 * thinking as `reasoning_content` plus `thinking_blocks` with signatures, and
 * refuses a tool turn sent back without those blocks. Pi's Chat adapter, as
 * patched (patches/@earendil-works__pi-ai@1.10.0.patch), keeps the blocks and
 * sends them back unchanged, only to a server that sent them.
 *
 * The streamed shape is LiteLLM's own (litellm/llms/anthropic/chat/handler.py,
 * `_content_block_delta_helper`): each thinking_delta is one entry with its
 * text and the block's index, the signature_delta an entry with `thinking: ""`
 * and the signature, and a redacted block arrives whole with its data.
 */

type Block =
  | { type: "thinking"; thinking: string; signature: string }
  | { type: "redacted_thinking"; data: string };

const model: Model<"openai-completions"> = {
  id: "claude-opus-4-8",
  name: "claude-opus-4-8",
  api: "openai-completions",
  provider: "fm-custom-gateway",
  baseUrl: "http://127.0.0.1:9/v1",
  reasoning: false,
  input: ["text"],
  contextWindow: 200_000,
  maxTokens: 32_000,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const user = { role: "user" as const, content: "Echo the check text.", timestamp: 0 };

function sse(deltas: object[]): string {
  return `${deltas.map((delta) => chatFrame(delta)).join("")}${chatFrame({}, "tool_calls")}data: [DONE]\n\n`;
}

const toolCall = {
  tool_calls: [
    {
      index: 0,
      id: "call_1",
      type: "function",
      function: { name: "firstmate_echo", arguments: '{"text":"OK"}' },
    },
  ],
};

/** Sends one request with these reply deltas; the request body Pi sent and the message it read. */
async function exchange(context: Context, deltas: object[]) {
  const bodies: Record<string, unknown>[] = [];
  const fetch = async (_url: unknown, init?: { body?: unknown }) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(sse(deltas), { headers: { "content-type": "text/event-stream" } });
  };
  const message = await streamCompletions(model, normalizeContext(context), {
    apiKey: "lab-key",
    fetch: fetch as typeof globalThis.fetch,
  }).result();
  return { body: bodies[0] ?? {}, message };
}

/**
 * The assistant message Pi sends back after the reply to `deltas` called a
 * tool, with the reply first saved and read as a session record stores it.
 */
async function replayed(deltas: object[]): Promise<Record<string, unknown>> {
  const first = await exchange({ messages: [user] }, [...deltas, toolCall]);
  expect(first.message.stopReason).toBe("toolUse");
  const saved = JSON.parse(JSON.stringify(first.message)) as AssistantMessage;
  const next = await exchange(
    {
      messages: [
        user,
        saved,
        {
          role: "toolResult",
          toolCallId: "call_1",
          toolName: "firstmate_echo",
          content: [{ type: "text", text: "OK" }],
          isError: false,
          timestamp: 0,
        },
      ],
    },
    [{ content: "OK" }],
  );
  const messages = next.body.messages as Record<string, unknown>[];
  const assistant = messages.find((message) => message.role === "assistant");
  if (!assistant) throw new Error("The replay sent no assistant message");
  return assistant;
}

/** A block as LiteLLM streams it: thinking in pieces then its signature, or redacted whole. */
function streamed(block: Block, index: number, pieces: number): object[] {
  if (block.type === "redacted_thinking") return [{ thinking_blocks: [{ ...block, index }] }];
  const size = Math.ceil(block.thinking.length / pieces) || 1;
  const parts: string[] = [];
  for (let at = 0; at < block.thinking.length; at += size)
    parts.push(block.thinking.slice(at, at + size));
  return [
    ...parts.map((piece) => ({
      reasoning_content: piece,
      thinking_blocks: [{ type: "thinking", thinking: piece, index }],
    })),
    {
      reasoning_content: "",
      thinking_blocks: [{ type: "thinking", thinking: "", signature: block.signature, index }],
    },
  ];
}

/** A block in one entry, text and signature together, as a gateway sends a whole block. */
function whole(block: Block, index: number): object[] {
  return block.type === "redacted_thinking"
    ? [{ thinking_blocks: [{ ...block, index }] }]
    : [{ reasoning_content: block.thinking, thinking_blocks: [{ ...block, index }] }];
}

describe("Claude's signed thinking through a LiteLLM Chat gateway", () => {
  it("sends back the streamed signed and redacted blocks unchanged beside reasoning_content", async () => {
    const assistant = await replayed([
      ...streamed(
        {
          type: "thinking",
          thinking: "The check asks me to call the echo tool.",
          signature: "EqQBCkYIBxgCKkB",
        },
        0,
        3,
      ),
      ...streamed({ type: "redacted_thinking", data: "EmwKAhgBEgy3va3pzix" }, 1, 1),
    ]);
    expect(assistant.thinking_blocks).toEqual([
      {
        type: "thinking",
        thinking: "The check asks me to call the echo tool.",
        signature: "EqQBCkYIBxgCKkB",
      },
      { type: "redacted_thinking", data: "EmwKAhgBEgy3va3pzix" },
    ]);
    expect(assistant.reasoning_content).toBe("The check asks me to call the echo tool.");
  });

  it("sends back a whole block that came in one entry", async () => {
    const assistant = await replayed([
      {
        role: "assistant",
        reasoning_content: "The check asks me to call the echo tool.",
        thinking_blocks: [
          {
            type: "thinking",
            thinking: "The check asks me to call the echo tool.",
            signature: "sig-1",
          },
        ],
      },
    ]);
    expect(assistant.thinking_blocks).toEqual([
      {
        type: "thinking",
        thinking: "The check asks me to call the echo tool.",
        signature: "sig-1",
      },
    ]);
  });

  it("adds no thinking_blocks for a server that sends only reasoning_content", async () => {
    const assistant = await replayed([
      { reasoning_content: "I should echo " },
      { reasoning_content: "the check text." },
    ]);
    expect(assistant).not.toHaveProperty("thinking_blocks");
    expect(assistant.reasoning_content).toBe("I should echo the check text.");
  });

  it("does not send back thinking the server never signed", async () => {
    const assistant = await replayed([
      ...streamed({ type: "thinking", thinking: "Signed part.", signature: "sig-a" }, 0, 2),
      {
        reasoning_content: " Cut off.",
        thinking_blocks: [{ type: "thinking", thinking: " Cut off.", index: 1 }],
      },
    ]);
    expect(assistant.thinking_blocks).toEqual([
      { type: "thinking", thinking: "Signed part.", signature: "sig-a" },
    ]);
    expect(assistant.reasoning_content).toBe("Signed part. Cut off.");
  });

  /**
   * Formal verification, bounded check. Rule: every thinking block the server
   * sent, signed or redacted, streamed or whole, comes back on that assistant
   * message equal and in the same order, and a message gets thinking_blocks
   * only when the server sent some. Every sequence of up to three blocks of
   * four shapes, run on the real patched adapter; the expected answer is the
   * generated blocks themselves.
   */
  it("gives back every sequence of up to three blocks as the server sent them", async () => {
    const shapes = ["streamed", "streamed-one-piece", "whole", "redacted"] as const;
    const sequences: (typeof shapes)[number][][] = [[]];
    for (let length = 1; length <= 3; length++)
      for (const prefix of sequences.filter((sequence) => sequence.length === length - 1))
        for (const shape of shapes) sequences.push([...prefix, shape]);
    let cases = 0;
    for (const sequence of sequences) {
      const sent: Block[] = [];
      const deltas: object[] = [{ reasoning_content: "Lead ü 思考 \n" }];
      for (const [index, shape] of sequence.entries()) {
        const text = `Block ${index} "quoted" ü 思考 \\ \n line`;
        const block: Block =
          shape === "redacted"
            ? { type: "redacted_thinking", data: `opaque+${index}/==` }
            : { type: "thinking", thinking: text, signature: `sig-${index}-${shape}` };
        sent.push(block);
        if (shape === "streamed") deltas.push(...streamed(block, index, 4));
        else if (shape === "streamed-one-piece") deltas.push(...streamed(block, index, 1));
        else deltas.push(...whole(block, index));
      }
      const assistant = await replayed(deltas);
      if (sent.length === 0) expect(assistant).not.toHaveProperty("thinking_blocks");
      else expect(assistant.thinking_blocks, sequence.join(", ")).toEqual(sent);
      cases++;
    }
    expect(cases).toBe(1 + 4 + 16 + 64);
  });
});

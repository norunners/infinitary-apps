import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { chatFrame } from "./customApiDialect";

/**
 * A LiteLLM-style Chat Completions gateway in front of Claude with thinking on
 * (outside issue #352). Claude refuses an assistant turn with a tool call that
 * does not start with the signed thinking block it was given; LiteLLM rebuilds
 * that block from the `thinking_blocks` field of the Chat assistant message,
 * and answers "messages.N.content.0.type: Expected `thinking` or
 * `redacted_thinking`, but found `tool_use`" when it is missing.
 *
 * Streamed replies take the shape LiteLLM's own source gives them
 * (litellm/llms/anthropic/chat/handler.py, `_content_block_delta_helper`):
 * each thinking_delta becomes one `thinking_blocks` entry with its text and the
 * block's `index` beside the same text as `reasoning_content`; the
 * signature_delta becomes an entry with `thinking: ""` and the signature; a
 * redacted_thinking block arrives whole with its `data`.
 */
export type LitellmGatewayOptions = {
  /** Claude thinks with no reasoning field in the request (the model's own setting). */
  thinksByDefault?: boolean;
  /** A vLLM-style server: reasoning_content only, no thinking_blocks, no replay rule. */
  noThinkingBlocks?: boolean;
  /** Streams a redacted_thinking block after the signed one. */
  redacted?: boolean;
  /**
   * Passes every top-level field OpenAI's format does not name through to
   * Claude's own request, where Anthropic's validator refuses a key it does not
   * know with "<key>: Extra inputs are not permitted", as INF-9893's lab found
   * a company gateway in front of Claude on Bedrock doing. Absent, the gateway
   * drops such fields.
   */
  strict?: boolean;
  /** Top-level fields refused as unknown even where `strict` would map them. */
  refuses?: readonly string[];
  /**
   * The reply to a request that is not Save's check. Absent, every request is
   * answered as Save's check is: a firstmate_echo call, then the check text.
   */
  reply?: (body: ChatBody) => { call: { name: string; args: string } } | { text: string };
};

export type ChatBody = { messages?: ChatMessage[]; [key: string]: unknown };
export type ChatMessage = {
  role: string;
  content?: unknown;
  tool_calls?: unknown[];
  thinking_blocks?: { type: string; thinking?: string; signature?: string; data?: string }[];
  [key: string]: unknown;
};

/** The fields LiteLLM maps from OpenAI's Chat format; with `strict`, every other one reaches Claude. */
const OPENAI_FIELDS = new Set([
  "model",
  "messages",
  "stream",
  "stream_options",
  "max_tokens",
  "max_completion_tokens",
  "tools",
  "tool_choice",
  "temperature",
  "top_p",
  "stop",
  "n",
  "user",
  "reasoning_effort",
  "parallel_tool_calls",
]);
/** What Claude's own request takes, so a strict gateway passes it through unrefused. */
const CLAUDE_FIELDS = new Set(["system", "thinking", "output_config", "metadata", "top_k"]);

export const CHECK_TEXT = "FIRSTMATE_CUSTOM_API_OK";
export const THOUGHT_PIECES = ["The check asks me ", "to call the echo tool."] as const;

export const REPLAY_REFUSAL = (index: number) =>
  `messages.${index}.content.0.type: Expected \`thinking\` or \`redacted_thinking\`, but found \`tool_use\`. When \`thinking\` is enabled, a final \`assistant\` message must start with a thinking block.`;

export type LitellmGateway = {
  baseUrl: string;
  requests: { path: string; body: ChatBody }[];
  /** Every refusal the gateway answered, in order. */
  refusals: string[];
  /** The blocks the gateway streamed, by the request number that streamed them. */
  issued: Map<number, NonNullable<ChatMessage["thinking_blocks"]>>;
  close: () => Promise<void>;
};

export async function startLitellmGateway(
  options: LitellmGatewayOptions = {},
): Promise<LitellmGateway> {
  const requests: LitellmGateway["requests"] = [];
  const refusals: string[] = [];
  const issued: LitellmGateway["issued"] = new Map();
  // Claude checks a signature against the thinking it signed.
  const signed = new Map<string, string>();
  const redactedData = new Set<string>();
  let n = 0;

  const refuse = (res: ServerResponse, message: string) => {
    refusals.push(message);
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { type: "invalid_request_error", message } }));
  };

  const replayFault = (list: ChatMessage[]): number | undefined => {
    for (const [index, message] of list.entries()) {
      if (message.role !== "assistant" || !message.tool_calls?.length) continue;
      const blocks = message.thinking_blocks ?? [];
      const first = blocks[0];
      if (first?.type !== "thinking" || !first.signature) return index;
      for (const block of blocks) {
        if (block.type === "thinking") {
          if (!block.signature || signed.get(block.signature) !== block.thinking) return index;
        } else if (block.type === "redacted_thinking") {
          if (!block.data || !redactedData.has(block.data)) return index;
        } else return index;
      }
    }
    return undefined;
  };

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const body: ChatBody = raw ? JSON.parse(raw) : {};
      requests.push({ path: req.url ?? "", body });
      if (req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [] }));
        return;
      }
      if (req.url !== "/v1/chat/completions") {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "no route" } }));
        return;
      }
      const unknown = Object.keys(body).find(
        (key) =>
          options.refuses?.includes(key) ||
          (options.strict && !OPENAI_FIELDS.has(key) && !CLAUDE_FIELDS.has(key)),
      );
      if (unknown) return refuse(res, `${unknown}: Extra inputs are not permitted`);
      const id = ++n;
      const effort = body.reasoning_effort;
      const thinks = effort ? effort !== "none" : Boolean(options.thinksByDefault);
      const list = body.messages ?? [];
      if (thinks && !options.noThinkingBlocks) {
        const fault = replayFault(list);
        if (fault !== undefined) return refuse(res, REPLAY_REFUSAL(fault));
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const frame = (delta: object, finish: string | null = null) =>
        res.write(chatFrame(delta, finish));
      if (thinks) {
        const signature = `sig-${id}-${"x".repeat(24)}`;
        const thought = THOUGHT_PIECES.join("");
        const blocks: NonNullable<ChatMessage["thinking_blocks"]> = [
          { type: "thinking", thinking: thought, signature },
        ];
        signed.set(signature, thought);
        for (const piece of THOUGHT_PIECES)
          frame(
            options.noThinkingBlocks
              ? { reasoning_content: piece }
              : {
                  reasoning_content: piece,
                  thinking_blocks: [{ type: "thinking", thinking: piece, index: 0 }],
                },
          );
        if (!options.noThinkingBlocks) {
          frame({
            reasoning_content: "",
            thinking_blocks: [{ type: "thinking", thinking: "", signature, index: 0 }],
          });
          if (options.redacted) {
            const data = `redacted-${id}-opaque`;
            redactedData.add(data);
            blocks.push({ type: "redacted_thinking", data });
            frame({ thinking_blocks: [{ type: "redacted_thinking", data, index: 1 }] });
          }
          issued.set(id, blocks);
        }
      }
      const reply = decide(body, options);
      if ("call" in reply) {
        frame({
          tool_calls: [
            {
              index: 0,
              id: `call_${id}`,
              type: "function",
              function: { name: reply.call.name, arguments: reply.call.args },
            },
          ],
        });
        frame({}, "tool_calls");
      } else {
        frame({ content: reply.text });
        frame({}, "stop");
      }
      res.write(
        `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 12, total_tokens: 132 } })}\n\n`,
      );
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    refusals,
    issued,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

function decide(
  body: ChatBody,
  options: LitellmGatewayOptions,
): { call: { name: string; args: string } } | { text: string } {
  const text = JSON.stringify(body.messages ?? []);
  if (text.includes("synthetic API connection check") || !options.reply) {
    if (text.includes("image_url")) return { text: "unknown" };
    if (text.includes('"role":"tool"')) return { text: CHECK_TEXT };
    return { call: { name: "firstmate_echo", args: JSON.stringify({ text: CHECK_TEXT }) } };
  }
  return options.reply(body);
}

/** The assistant messages of a request that carry a tool call. */
export function replayedToolTurns(body: ChatBody): ChatMessage[] {
  return (body.messages ?? []).filter(
    (message) => message.role === "assistant" && (message.tool_calls?.length ?? 0) > 0,
  );
}

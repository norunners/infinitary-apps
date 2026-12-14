import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  beginAnthropicStream,
  finishAnthropicStream,
  writeAnthropicError,
  writeAnthropicEvent,
  writeAnthropicText,
  writeAnthropicToolUse,
} from "./anthropicDialect";

/**
 * An Anthropic Messages server as strict as Anthropic's own validator, or a
 * gateway that passes Messages straight through to it (outside issues #328
 * and #352): a key the request shape does not know is refused with
 * "<path>: Extra inputs are not permitted". A field gated behind a beta, such
 * as a message's own `output_config` or adaptive thinking's `block_binding`,
 * is refused unless the request's `anthropic-beta` header names that beta.
 * With thinking on, an assistant turn with a tool call must start with the
 * signed thinking block it was given.
 */
export type StrictMessagesOptions = {
  /** Top-level fields refused as unknown, such as a gateway that takes no reasoning setting. */
  refuses?: readonly string[];
};

const TOP_LEVEL = new Set([
  "model",
  "messages",
  "system",
  "max_tokens",
  "stream",
  "tools",
  "tool_choice",
  "thinking",
  "output_config",
  "metadata",
  "temperature",
  "top_k",
  "top_p",
  "stop_sequences",
  "service_tier",
]);
/** Pi's own pairing of field and beta (anthropic-messages.js, getBetaFeatures and buildParams). */
const MID_CONVERSATION_BETA = "mid-conversation-output-config-2026-07-01";
const BINDING_BETA = "thinking-binding-controls-2026-08-01";

export const STRICT_CHECK_TEXT = "FIRSTMATE_CUSTOM_API_OK";
export const STRICT_THOUGHT = "The check asks me to call the echo tool.";

export type StrictMessagesRequest = {
  path: string;
  beta: string | undefined;
  body: Record<string, unknown>;
};
export type StrictMessagesServer = {
  baseUrl: string;
  requests: StrictMessagesRequest[];
  /** Every refusal the server answered, in order. */
  refusals: string[];
  close: () => Promise<void>;
};

export async function startStrictMessages(
  options: StrictMessagesOptions = {},
): Promise<StrictMessagesServer> {
  const requests: StrictMessagesRequest[] = [];
  const refusals: string[] = [];
  const signed = new Set<string>();
  const refused = new Set(options.refuses ?? []);
  let n = 0;
  const refuse = (res: ServerResponse, message: string) => {
    refusals.push(message);
    writeAnthropicError(res, 400, { type: "invalid_request_error", message });
  };
  const fault = (body: Record<string, unknown>, betas: Set<string>): string | undefined => {
    for (const key of Object.keys(body))
      if (!TOP_LEVEL.has(key) || refused.has(key)) return `${key}: Extra inputs are not permitted`;
    const messages = (body.messages ?? []) as Record<string, unknown>[];
    for (const [index, message] of messages.entries())
      for (const key of Object.keys(message)) {
        if (key === "role" || key === "content") continue;
        if (key === "output_config" && betas.has(MID_CONVERSATION_BETA)) continue;
        return `messages.${index}.${key}: Extra inputs are not permitted`;
      }
    const thinking = body.thinking as Record<string, unknown> | undefined;
    if (thinking?.block_binding !== undefined && !betas.has(BINDING_BETA))
      return `thinking.${String(thinking.type)}.block_binding: Extra inputs are not permitted`;
    if (!thinking || thinking.type === "disabled") return undefined;
    for (const [index, message] of messages.entries()) {
      if (message.role !== "assistant" || !Array.isArray(message.content)) continue;
      const parts = message.content as { type?: string; signature?: string }[];
      if (!parts.some((part) => part.type === "tool_use")) continue;
      const first = parts[0];
      if (first?.type !== "thinking" || !signed.has(first.signature ?? ""))
        return `messages.${index}.content.0.type: Expected \`thinking\` or \`redacted_thinking\`, but found \`tool_use\`. When \`thinking\` is enabled, a final \`assistant\` message must start with a thinking block.`;
    }
    return undefined;
  };
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
    const beta = req.headers["anthropic-beta"] as string | undefined;
    requests.push({ path: req.url ?? "", beta, body });
    if (req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [] }));
      return;
    }
    if (!req.url?.startsWith("/v1/messages")) {
      writeAnthropicError(res, 404, { type: "not_found_error", message: "no route" });
      return;
    }
    const betas = new Set((beta ?? "").split(",").map((name) => name.trim()));
    const refusal = fault(body, betas);
    if (refusal) return refuse(res, refusal);
    const id = ++n;
    beginAnthropicStream(res, 30, id);
    let index = 0;
    const thinking = body.thinking as { type?: string } | undefined;
    if (thinking && thinking.type !== "disabled") {
      const signature = `sig-${id}-${"x".repeat(24)}`;
      signed.add(signature);
      writeAnthropicEvent(res, "content_block_start", {
        type: "content_block_start",
        index,
        content_block: { type: "thinking", thinking: "", signature: "" },
      });
      writeAnthropicEvent(res, "content_block_delta", {
        type: "content_block_delta",
        index,
        delta: { type: "thinking_delta", thinking: STRICT_THOUGHT },
      });
      writeAnthropicEvent(res, "content_block_delta", {
        type: "content_block_delta",
        index,
        delta: { type: "signature_delta", signature },
      });
      writeAnthropicEvent(res, "content_block_stop", { type: "content_block_stop", index });
      index++;
    }
    const transcript = JSON.stringify(body.messages ?? []);
    if (transcript.includes('"tool_result"')) {
      writeAnthropicText(
        res,
        index,
        transcript.includes('"type":"image"') ? "47" : STRICT_CHECK_TEXT,
      );
      finishAnthropicStream(res, "end_turn", 8);
      return;
    }
    writeAnthropicToolUse(res, index, {
      id: `toolu_${id}`,
      name: "firstmate_echo",
      args: { text: STRICT_CHECK_TEXT },
    });
    finishAnthropicStream(res, "tool_use", 8);
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    refusals,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

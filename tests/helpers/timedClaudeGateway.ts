import { CustomApiError } from "../../src/core/pi/customApiPolicy";
import type { CustomApiTransport } from "../../src/core/pi/customApiTransport";
import { chatFrame } from "./customApiDialect";

/**
 * A gateway in front of Claude, as INF-9893's lab stood one in for outside
 * issue #352, answered in memory through the check's transport seam so a test
 * drives its time with a fake clock. It speaks Anthropic Messages or a
 * LiteLLM-style Chat Completions, thinks when a request turns thinking on (or
 * always, with `thinksByDefault`), and like Claude refuses a tool turn that
 * does not start with a thinking block it signed while thinking is on.
 */
export type TimedGatewayOptions = {
  protocol: "anthropic-messages" | "openai-completions";
  /** Every generation request waits this long, on the clock, before the server answers. */
  latencyMs?: number;
  /** From this generation request on, counting from one, the server never answers. */
  stallFrom?: number;
  /**
   * The server sends its end event (Chat's finish reason and usage with no
   * `[DONE]`, Messages' `message_stop`) and then keeps the connection open.
   */
  keepsOpen?: boolean;
  /** From this generation request on, headers come and then the reply never ends or says it ended. */
  hangsFrom?: number;
  /** Claude thinks with no reasoning setting in the request (a model's own default). */
  thinksByDefault?: boolean;
};

export type TimedGateway = {
  transport: CustomApiTransport;
  /** Every generation request, with the clock's time it arrived. */
  requests: { body: Record<string, unknown>; at: number }[];
  /** Every refusal the gateway answered, in order. */
  refusals: string[];
  /** Replies the server kept open that the reader let go of before the transport closed. */
  released: () => number;
};

const CHECK_TEXT = "FIRSTMATE_CUSTOM_API_OK";
const THOUGHT = "The check asks me to call the echo tool.";
export const SIGNED_REPLAY_REFUSAL = (index: number) =>
  `messages.${index}.content.0.type: Expected \`thinking\` or \`redacted_thinking\`, but found \`tool_use\`. When \`thinking\` is enabled, a final \`assistant\` message must start with a thinking block.`;

export function startTimedGateway(options: TimedGatewayOptions): TimedGateway {
  const requests: TimedGateway["requests"] = [];
  const refusals: string[] = [];
  const signed = new Set<string>();
  const live = new Set<ReadableStreamDefaultController<Uint8Array>>();
  let n = 0;
  let released = 0;
  const encoder = new TextEncoder();

  const thinks = (body: Record<string, unknown>) => {
    if (options.protocol === "openai-completions") {
      const effort = body.reasoning_effort;
      return effort ? effort !== "none" : Boolean(options.thinksByDefault);
    }
    const thinking = body.thinking as { type?: string } | undefined;
    return thinking ? thinking.type !== "disabled" : Boolean(options.thinksByDefault);
  };
  const replayFault = (body: Record<string, unknown>): number | undefined => {
    const messages = (body.messages ?? []) as Record<string, unknown>[];
    for (const [index, message] of messages.entries()) {
      if (message.role !== "assistant") continue;
      if (options.protocol === "openai-completions") {
        if (!(message.tool_calls as unknown[] | undefined)?.length) continue;
        const first = (message.thinking_blocks as { signature?: string }[] | undefined)?.[0];
        if (!signed.has(first?.signature ?? "")) return index;
        continue;
      }
      const parts = Array.isArray(message.content)
        ? (message.content as { type?: string; signature?: string }[])
        : [];
      if (!parts.some((part) => part.type === "tool_use")) continue;
      if (parts[0]?.type !== "thinking" || !signed.has(parts[0].signature ?? "")) return index;
    }
    return undefined;
  };

  /** The reply's frames, its end event last. */
  const reply = (body: Record<string, unknown>, id: number): string[] => {
    const transcript = JSON.stringify(body.messages ?? []);
    const chat = options.protocol === "openai-completions";
    const afterTool = chat
      ? transcript.includes('"role":"tool"')
      : transcript.includes('"tool_result"');
    const picture = chat ? transcript.includes("image_url") : transcript.includes('"type":"image"');
    const signature = `sig-${id}-${"x".repeat(24)}`;
    const thinking = thinks(body);
    if (thinking) signed.add(signature);
    if (chat) {
      const frames: string[] = [];
      if (thinking)
        frames.push(
          chatFrame({
            reasoning_content: THOUGHT,
            thinking_blocks: [{ type: "thinking", thinking: THOUGHT, index: 0 }],
          }),
          chatFrame({
            reasoning_content: "",
            thinking_blocks: [{ type: "thinking", thinking: "", signature, index: 0 }],
          }),
        );
      if (afterTool)
        frames.push(chatFrame({ content: picture ? "47" : CHECK_TEXT }), chatFrame({}, "stop"));
      else
        frames.push(
          chatFrame({
            tool_calls: [
              {
                index: 0,
                id: `call_${id}`,
                type: "function",
                function: {
                  name: "firstmate_echo",
                  arguments: JSON.stringify({ text: CHECK_TEXT }),
                },
              },
            ],
          }),
          chatFrame({}, "tool_calls"),
        );
      frames.push(
        `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 12, total_tokens: 132 } })}\n\n`,
      );
      if (!options.keepsOpen) frames.push("data: [DONE]\n\n");
      return frames;
    }
    const event = (name: string, data: Record<string, unknown>) =>
      `event: ${name}\ndata: ${JSON.stringify({ type: name, ...data })}\n\n`;
    const frames = [
      event("message_start", {
        message: {
          id: `msg_${id}`,
          type: "message",
          role: "assistant",
          model: body.model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 120, output_tokens: 1 },
        },
      }),
    ];
    let index = 0;
    if (thinking) {
      frames.push(
        event("content_block_start", {
          index,
          content_block: { type: "thinking", thinking: "", signature: "" },
        }),
        event("content_block_delta", {
          index,
          delta: { type: "thinking_delta", thinking: THOUGHT },
        }),
        event("content_block_delta", { index, delta: { type: "signature_delta", signature } }),
        event("content_block_stop", { index }),
      );
      index++;
    }
    if (afterTool)
      frames.push(
        event("content_block_start", { index, content_block: { type: "text", text: "" } }),
        event("content_block_delta", {
          index,
          delta: { type: "text_delta", text: picture ? "47" : CHECK_TEXT },
        }),
        event("content_block_stop", { index }),
      );
    else
      frames.push(
        event("content_block_start", {
          index,
          content_block: { type: "tool_use", id: `toolu_${id}`, name: "firstmate_echo", input: {} },
        }),
        event("content_block_delta", {
          index,
          delta: { type: "input_json_delta", partial_json: JSON.stringify({ text: CHECK_TEXT }) },
        }),
        event("content_block_stop", { index }),
      );
    frames.push(
      event("message_delta", {
        delta: { stop_reason: afterTool ? "end_turn" : "tool_use", stop_sequence: null },
        usage: { output_tokens: 12 },
      }),
      event("message_stop", {}),
    );
    return frames;
  };

  const request: CustomApiTransport["request"] = (operation, body, signal) =>
    new Promise<Response>((accept, reject) => {
      if (operation === "models" || body === undefined) {
        accept(
          new Response(JSON.stringify({ data: [] }), {
            headers: { "content-type": "application/json" },
          }),
        );
        return;
      }
      const parsed = JSON.parse(body) as Record<string, unknown>;
      const id = ++n;
      requests.push({ body: parsed, at: Date.now() });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const abort = () => {
        clearTimeout(timer);
        reject(new CustomApiError("cancelled"));
      };
      if (signal?.aborted) return abort();
      signal?.addEventListener("abort", abort, { once: true });
      if (options.stallFrom !== undefined && id >= options.stallFrom) return;
      timer = setTimeout(() => {
        signal?.removeEventListener("abort", abort);
        const fault = thinks(parsed) ? replayFault(parsed) : undefined;
        if (fault !== undefined) {
          const message = SIGNED_REPLAY_REFUSAL(fault);
          refusals.push(message);
          reject(new CustomApiError("server", 400, undefined, undefined, message));
          return;
        }
        const hangs = options.hangsFrom !== undefined && id >= options.hangsFrom;
        const frames = hangs ? reply(parsed, id).slice(0, 1) : reply(parsed, id);
        const open = hangs || options.keepsOpen;
        let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
        const stop = () => {
          if (!controller || !live.has(controller)) return;
          live.delete(controller);
          controller.error(new CustomApiError("cancelled"));
        };
        const stream = new ReadableStream<Uint8Array>({
          start(stream) {
            controller = stream;
            for (const frame of frames) stream.enqueue(encoder.encode(frame));
            if (open) {
              live.add(stream);
              signal?.addEventListener("abort", stop, { once: true });
            } else stream.close();
          },
          cancel() {
            if (controller && live.delete(controller)) released++;
          },
        });
        accept(new Response(stream, { headers: { "content-type": "text/event-stream" } }));
      }, options.latencyMs ?? 0);
    });

  return {
    transport: {
      request,
      assertSafeOutput: () => undefined,
      close: () => {
        for (const controller of live) controller.error(new CustomApiError("closed"));
        live.clear();
      },
    },
    requests,
    refusals,
    released: () => released,
  };
}

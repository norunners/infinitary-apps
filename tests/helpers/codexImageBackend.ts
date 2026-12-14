import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { WebSocketServer } from "ws";
import type { GenerateImageInput } from "../../src/core/image/imageService";
import { createModelRuntime } from "../../src/core/pi/modelRuntime";
import { scratchDir } from "./scratchDirs";

/**
 * A local stand-in for the Codex backend's Responses socket, answering in
 * the event shapes the Responses API streams for the hosted image tool: an
 * `image_generation_call` item whose `result` is the picture as base64, and
 * the tool's own tokens in `response.tool_usage.image_gen`, apart from the
 * turn's. The runtime it gives is a Codex account's, pointed at it.
 */

export type CodexRequest = Record<string, unknown>;
export type CodexReply =
  | { kind: "call"; args: GenerateImageInput }
  | { kind: "picture"; png: Buffer }
  | { kind: "fail"; code: string }
  | { kind: "done" };

/** The Codex backend's socket, answering each request by what it is; `onClose` gets its stop. */
export async function codexImageBackend(
  reply: (request: CodexRequest, index: number) => CodexReply,
  onClose: (close: () => Promise<void>) => void,
) {
  const requests: CodexRequest[] = [];
  const server = createServer((_req, res) => res.writeHead(404).end());
  const sockets = new WebSocketServer({ server });
  sockets.on("connection", (socket) =>
    socket.on("message", (data) => {
      const request = JSON.parse(String(data)) as CodexRequest;
      requests.push(request);
      const n = requests.length;
      const id = `resp_${n}`;
      const answer = reply(request, n);
      const send = (event: object) => socket.send(JSON.stringify(event));
      send({ type: "response.created", response: { id, status: "in_progress" } });
      if (answer.kind === "fail") {
        send({
          type: "response.failed",
          response: {
            id,
            status: "failed",
            error: { code: answer.code, message: "The request was not completed." },
          },
        });
        return;
      }
      const output: object[] = [];
      if (answer.kind === "call") {
        const item = {
          type: "function_call",
          id: `fc_${n}`,
          call_id: `call_${n}`,
          name: "generate_image",
          arguments: JSON.stringify(answer.args),
          status: "completed",
        };
        send({
          type: "response.output_item.added",
          output_index: 0,
          item: { ...item, arguments: "" },
        });
        send({ type: "response.output_item.done", output_index: 0, item });
        output.push(item);
      }
      if (answer.kind === "picture") {
        const call = {
          type: "image_generation_call",
          id: `ig_${n}`,
          status: "completed",
          background: "transparent",
          output_format: "png",
          quality: "medium",
          size: "1024x1024",
          revised_prompt: "A small fox sprite on a transparent background.",
          result: answer.png.toString("base64"),
        };
        send({
          type: "response.output_item.added",
          output_index: 0,
          item: { type: "image_generation_call", id: call.id, status: "in_progress" },
        });
        send({
          type: "response.image_generation_call.in_progress",
          output_index: 0,
          item_id: call.id,
        });
        send({
          type: "response.image_generation_call.generating",
          output_index: 0,
          item_id: call.id,
        });
        send({
          type: "response.image_generation_call.completed",
          output_index: 0,
          item_id: call.id,
        });
        send({ type: "response.output_item.done", output_index: 0, item: call });
        output.push(call);
      }
      if (answer.kind === "done") {
        const message = {
          type: "message",
          id: `msg_${n}`,
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text: "Done.", annotations: [] }],
        };
        send({
          type: "response.output_item.added",
          output_index: 0,
          item: { ...message, content: [] },
        });
        send({
          type: "response.output_text.delta",
          output_index: 0,
          item_id: message.id,
          content_index: 0,
          delta: "Done.",
        });
        send({ type: "response.output_item.done", output_index: 0, item: message });
        output.push(message);
      }
      send({
        type: "response.completed",
        response: {
          id,
          status: "completed",
          output,
          usage:
            answer.kind === "picture"
              ? {
                  input_tokens: 900,
                  output_tokens: 60,
                  output_tokens_details: { reasoning_tokens: 8 },
                }
              : { input_tokens: 30_000, output_tokens: 40 },
          // The Responses API reports the image tool's own tokens apart from the turn's.
          ...(answer.kind === "picture"
            ? {
                tool_usage: {
                  image_gen: {
                    input_tokens: 70,
                    input_tokens_details: { image_tokens: 0, text_tokens: 70 },
                    output_tokens: 1400,
                    output_tokens_details: { image_tokens: 1300, text_tokens: 100 },
                    total_tokens: 1470,
                  },
                },
              }
            : {}),
        },
      });
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onClose(async () => {
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
    await new Promise((resolve) => server.close(resolve));
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const store = join(scratchDir("codex-image-"), "store");
  mkdirSync(store, { recursive: true });
  // The service reads the account from the sign-in's claims; this one is made up.
  const claims = { "https://api.openai.com/auth": { chatgpt_account_id: "account-1" } };
  const signIn = `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.c2lnbmVk`;
  writeFileSync(
    join(store, "models.json"),
    JSON.stringify({ providers: { "openai-codex": { baseUrl: url, apiKey: signIn } } }),
  );
  const runtime = await createModelRuntime({
    authPath: join(store, "auth.json"),
    modelsPath: join(store, "models.json"),
    catalogBaseUrl: url,
  });
  return { requests, runtime };
}

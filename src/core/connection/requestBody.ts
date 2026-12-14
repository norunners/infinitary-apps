import type { IncomingMessage } from "node:http";
import { PAIR_BODY_MAX_BYTES } from "@shared/connection";

/**
 * A request's body as text, read without iterating, so a body that grows
 * past the cap without a length (chunked) is answered 413 (null) rather
 * than reset; undefined when the request failed.
 */
export function readBody(request: IncomingMessage): Promise<string | null | undefined> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      if (size > PAIR_BODY_MAX_BYTES) return;
      size += chunk.length;
      if (size > PAIR_BODY_MAX_BYTES) resolve(null);
      else chunks.push(chunk);
    });
    request.once("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.once("error", () => resolve(undefined));
  });
}

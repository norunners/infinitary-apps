import { createHash, type Hash } from "node:crypto";
import { open } from "node:fs/promises";
import { PLACED_COPY_CHUNK_BYTES } from "@shared/work";

/** How much of a file's end the home remembers, to tell a file that only grew from one written anew. */
const TAIL_BYTES = 4096;

/**
 * What a copy holds of one plain file: its size and hash, its last bytes,
 * and the hash's state at its end, so what the file adds later is hashed
 * alone, never the whole file again. The state is only ever copied, never
 * finished.
 */
export type Known = { size: number; sha256: string; tail: Buffer; hash: Hash };

/** A file's end after `chunk`, kept apart from the buffer it came in. */
export function tailAfter(tail: Buffer, chunk: Buffer): Buffer {
  return Buffer.from(Buffer.concat([tail, chunk.subarray(-TAIL_BYTES)]).subarray(-TAIL_BYTES));
}

export function knownOf(data: Buffer): Known {
  const hash = createHash("sha256").update(data);
  return {
    size: data.length,
    sha256: hash.copy().digest("hex"),
    tail: tailAfter(Buffer.alloc(0), data),
    hash,
  };
}

/** A plain file read in pieces, so a long one never holds up the home's turn. */
export async function knownFile(abs: string): Promise<Known> {
  const hash = createHash("sha256");
  const handle = await open(abs, "r");
  let size = 0;
  let tail: Buffer = Buffer.alloc(0);
  try {
    const buffer = Buffer.alloc(PLACED_COPY_CHUNK_BYTES);
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, size);
      if (bytesRead === 0) break;
      const chunk = buffer.subarray(0, bytesRead);
      hash.update(chunk);
      tail = tailAfter(tail, chunk);
      size += bytesRead;
    }
  } finally {
    await handle.close();
  }
  return { size, sha256: hash.copy().digest("hex"), tail, hash };
}

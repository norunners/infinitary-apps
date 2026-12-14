import { createHash, type Hash } from "node:crypto";
import { type FileHandle, open } from "node:fs/promises";
import { PLACED_COPY_CHUNK_BYTES } from "@shared/work";

/** How much of a file's end is remembered, to tell a file that only grew from one written anew. */
const TAIL_BYTES = 4096;

/**
 * How many endings the home keeps at once. Each holds up to `TAIL_BYTES`
 * and a hash's state, so a record of millions of files keeps a few
 * megabytes of them; only a file being added to needs its own.
 */
export const ENDINGS_KEPT = 1024;

/** What a copy holds of one plain file, or what the home last read of it: its size and hash. */
export type Known = { size: number; sha256: string };

/**
 * Where a file's content ends: its last bytes, and the hash's state at its
 * end, so what the file adds later is hashed alone. The state is only ever
 * copied, never finished.
 */
type Ending = Known & { tail: Buffer; hash: Hash };

/** A file's end after `chunk`, kept apart from the buffer it came in. */
function tailAfter(tail: Buffer, chunk: Buffer): Buffer {
  return Buffer.from(Buffer.concat([tail, chunk.subarray(-TAIL_BYTES)]).subarray(-TAIL_BYTES));
}

function endingOf(data: Buffer): Ending {
  const hash = createHash("sha256").update(data);
  return {
    size: data.length,
    sha256: hash.copy().digest("hex"),
    tail: tailAfter(Buffer.alloc(0), data),
    hash,
  };
}

/** A file read in pieces up to `size`, or to its end, so a long one never holds up the home's turn. */
async function endingRead(handle: FileHandle, size = Number.POSITIVE_INFINITY): Promise<Ending> {
  const hash = createHash("sha256");
  let tail: Buffer = Buffer.alloc(0);
  let offset = 0;
  const buffer = Buffer.alloc(Math.min(PLACED_COPY_CHUNK_BYTES, size));
  while (offset < size) {
    const { bytesRead } = await handle.read(
      buffer,
      0,
      Math.min(buffer.length, size - offset),
      offset,
    );
    if (bytesRead === 0) break;
    const chunk = buffer.subarray(0, bytesRead);
    hash.update(chunk);
    tail = tailAfter(tail, chunk);
    offset += bytesRead;
  }
  return { size: offset, sha256: hash.copy().digest("hex"), tail, hash };
}

function knownOnly({ size, sha256 }: Known): Known {
  return { size, sha256 };
}

export function knownOf(data: Buffer): Known {
  return { size: data.length, sha256: createHash("sha256").update(data).digest("hex") };
}

export async function knownFile(abs: string): Promise<Known> {
  const handle = await open(abs, "r");
  try {
    return knownOnly(await endingRead(handle));
  } finally {
    await handle.close();
  }
}

/**
 * The endings of the file contents the home read or saw grow most
 * recently, by their hash, so every copy that holds the same content
 * shares one. A copy's own record of each file is its size and hash alone
 * (`Known`): a record of a million files would otherwise hold gigabytes of
 * last bytes and hash states, one for each file and copy.
 */
export class Endings {
  private readonly byHash = new Map<string, Ending>();

  /** What `data` is, its ending kept. */
  of(data: Buffer): Known {
    return this.keep(endingOf(data));
  }

  /** What the file at `abs` is, read in pieces, its ending kept. */
  async ofFile(abs: string): Promise<Known> {
    const handle = await open(abs, "r");
    try {
      return this.keep(await endingRead(handle));
    } finally {
      await handle.close();
    }
  }

  /**
   * What a file that only grew added since the content `before` names, now
   * `size` long; null when it was written anew. Its remembered last bytes
   * must still be there. With no ending kept for `before`, the file's start
   * is read and hashed once more and must be `before` whole, so a file the
   * home has not read since a full copy is still told by what it added. A
   * file that cannot be read answers null too, and crosses whole or gone.
   */
  async grown(
    abs: string,
    before: Known,
    size: number,
  ): Promise<{ added: Buffer; known: Known } | null> {
    let handle: FileHandle;
    try {
      handle = await open(abs, "r");
    } catch {
      return null;
    }
    try {
      const kept = this.byHash.get(before.sha256);
      const ending = kept?.size === before.size ? kept : await endingRead(handle, before.size);
      if (ending.size !== before.size || ending.sha256 !== before.sha256) return null;
      const from = before.size - ending.tail.length;
      const buffer = Buffer.alloc(size - from);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, from);
      if (bytesRead !== buffer.length) return null;
      if (!buffer.subarray(0, ending.tail.length).equals(ending.tail)) return null;
      // Kept again, so a copy still at `before` reads only what was added too.
      this.keep(ending);
      const added = buffer.subarray(ending.tail.length);
      const hash = ending.hash.copy().update(added);
      const known = this.keep({
        size,
        sha256: hash.copy().digest("hex"),
        tail: tailAfter(ending.tail, added),
        hash,
      });
      return { added, known };
    } catch {
      return null;
    } finally {
      await handle.close();
    }
  }

  /** Keeps `ending` as the newest, dropping the oldest past `ENDINGS_KEPT`; answers what it is without it. */
  private keep(ending: Ending): Known {
    this.byHash.delete(ending.sha256);
    this.byHash.set(ending.sha256, ending);
    if (this.byHash.size > ENDINGS_KEPT) {
      const oldest = this.byHash.keys().next();
      if (!oldest.done) this.byHash.delete(oldest.value);
    }
    return knownOnly(ending);
  }
}

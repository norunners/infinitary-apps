import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, readSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { promisify } from "node:util";
import { deflate, inflate } from "node:zlib";
import {
  type HomeMoveManifest,
  type HomeMoveManifestHead,
  homeMoveManifestHeadSchema,
  homeMoveManifestSchema,
  type RecordFile,
  recordFileSchema,
} from "@shared/homeMove";
import { PLACED_COPY_CHUNK_BYTES } from "@shared/work";
import Database from "better-sqlite3";
import { WALK_SLICE_MS } from "./record";

/** The most bytes one order of a move's copy carries before compression (`inf:home:pack`). */
export const PACK_BYTES = PLACED_COPY_CHUNK_BYTES;

const deflateAsync = promisify(deflate);
const inflateAsync = promisify(inflate);

export function sha256Of(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * An order's bytes as they cross: compressed with deflate at its fastest
 * level when that makes them smaller, which most of a record's text does,
 * and as they are otherwise, such as a photo or an archive.
 */
export async function packBytes(raw: Buffer): Promise<{ deflated: boolean; data: string }> {
  const squeezed = await deflateAsync(raw, { level: 1 });
  return squeezed.length < raw.length
    ? { deflated: true, data: squeezed.toString("base64") }
    : { deflated: false, data: raw.toString("base64") };
}

/**
 * An order's bytes as they arrived, inflated when `deflated`. Inflating
 * stops past `PACK_BYTES`, so an order cannot make the destination hold
 * more than one order's worth, whatever its compressed bytes say.
 */
export async function unpackBytes(order: { deflated: boolean; data: string }): Promise<Buffer> {
  const bytes = Buffer.from(order.data, "base64");
  if (!order.deflated) return bytes;
  try {
    return await inflateAsync(bytes, { maxOutputLength: PACK_BYTES });
  } catch {
    throw new Error("The move's bytes did not arrive whole.");
  }
}

/**
 * Splits a pack's bytes into its files, each checked against its size and
 * SHA-256: answers the files' bytes in order, or throws naming the first
 * file that did not arrive whole, so nothing of a damaged pack is kept.
 */
export function splitPack(files: readonly RecordFile[], bytes: Buffer): Buffer[] {
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total !== bytes.length) throw new Error("The move's bytes did not arrive whole.");
  const parts: Buffer[] = [];
  let at = 0;
  for (const file of files) {
    const part = bytes.subarray(at, at + file.size);
    at += file.size;
    if (sha256Of(part) !== file.sha256) throw new Error(`${file.path} did not arrive whole.`);
    parts.push(part);
  }
  return parts;
}

/**
 * Orders on their way at once, at most `limit`: `run` waits for a free
 * place before it starts a task, so the copy reads ahead of the destination
 * by no more than that. The first task that fails is answered by the next
 * `run` and by `drain`, and nothing more starts after it.
 */
export class Inflight {
  private readonly running = new Set<Promise<void>>();
  private failure: { caught: unknown } | null = null;

  constructor(private readonly limit: number) {}

  async run(task: () => Promise<void>): Promise<void> {
    while (this.running.size >= this.limit) await Promise.race(this.running);
    this.check();
    const started: Promise<void> = task()
      .catch((caught: unknown) => {
        this.failure ??= { caught };
      })
      .finally(() => this.running.delete(started));
    this.running.add(started);
  }

  async drain(): Promise<void> {
    while (this.running.size) await Promise.race(this.running);
    this.check();
  }

  /** Waits for every task on its way to end, whatever it answers. */
  async settle(): Promise<void> {
    while (this.running.size) await Promise.race(this.running);
  }

  private check(): void {
    if (this.failure) throw this.failure.caught;
  }
}

/**
 * Gives the turn back after every `WALK_SLICE_MS` of work, so a loop over a
 * record of many files never holds up the connection the move runs on.
 */
export function turnTaker(sliceMs = WALK_SLICE_MS): () => Promise<void> {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < sliceMs) return;
    await new Promise((resolve) => setImmediate(resolve));
    since = performance.now();
  };
}

/** A file's lines, read a megabyte at a time, so a manifest of a million files is never held whole. */
export function* readLines(file: string): Generator<string> {
  const fd = openSync(file, "r");
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    // A character of several bytes may straddle two reads; the decoder holds its first bytes back until the rest arrive.
    const decoder = new StringDecoder("utf8");
    let rest = "";
    for (;;) {
      const read = readSync(fd, buffer, 0, buffer.length, null);
      if (read === 0) break;
      const text = rest + decoder.write(buffer.subarray(0, read));
      const lines = text.split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) if (line) yield line;
    }
    rest += decoder.end();
    if (rest) yield rest;
  } finally {
    closeSync(fd);
  }
}

/** A move's manifest as the destination reads it: its head, and its files one at a time. */
export type ManifestReader = {
  head: HomeMoveManifestHead;
  files: () => Iterable<RecordFile>;
};

/**
 * The manifest in `linesFile`, as a move sends it, or in `wholeFile`, as a
 * takeover lays it out; null when neither is there.
 */
export function readManifest(linesFile: string, wholeFile: string): ManifestReader | null {
  if (existsSync(linesFile)) {
    const lines = readLines(linesFile);
    let first: IteratorResult<string>;
    try {
      first = lines.next();
    } finally {
      // Ends the read here, so the manifest's descriptor closes before its folder may be removed.
      lines.return(undefined);
    }
    if (first.done) throw new Error("The move's list of files did not arrive whole.");
    const head = homeMoveManifestHeadSchema.parse(JSON.parse(first.value));
    return {
      head,
      files: function* () {
        const lines = readLines(linesFile);
        lines.next();
        for (const line of lines) yield recordFileSchema.parse(JSON.parse(line));
      },
    };
  }
  if (!existsSync(wholeFile)) return null;
  const whole: HomeMoveManifest = homeMoveManifestSchema.parse(
    JSON.parse(readFileSync(wholeFile, "utf8")),
  );
  const { files, ...head } = whole;
  return { head, files: () => files.values() };
}

/** One file of the record as the old home's list keeps it for a pass. */
export type ListedFile = {
  path: string;
  abs: string;
  size: number;
  database: boolean;
  /** What it crossed as, while its size and time stayed what they were then. */
  crossed: { size: number; sha256: string } | null;
};

/**
 * The old home's list of the record for one move, in a small SQLite file in
 * the move's folder, so a record of a million files is never held in memory
 * (docs/devices.md, "What crosses"). Each pass walks the record into it; a
 * file whose size and time are those it last crossed at keeps what it
 * crossed as, and a file not walked in this pass is in neither its sending
 * nor its manifest.
 */
export class MoveList {
  private readonly db: Database.Database;
  private pass = 0;
  private walked: { path: string; abs: string; size: number; mtimeMs: number; db: number }[] = [];

  constructor(file: string) {
    this.db = new Database(file);
    // i18n-exempt: SQL, never shown
    this.db.pragma("journal_mode = OFF");
    // i18n-exempt: SQL, never shown
    this.db.pragma("synchronous = OFF");
    this.db.exec(
      // i18n-exempt: SQL, never shown
      `CREATE TABLE IF NOT EXISTS files (
        path TEXT PRIMARY KEY, abs TEXT NOT NULL, size INTEGER NOT NULL, mtime REAL NOT NULL,
        db INTEGER NOT NULL, pass INTEGER NOT NULL, crossed_size INTEGER, crossed_sha TEXT)`,
    );
  }

  /** Starts a walk of the record. */
  startPass(): void {
    this.flush();
    this.pass += 1;
  }

  add(entry: { path: string; abs: string; size: number; mtimeMs: number; database: boolean }) {
    this.walked.push({
      path: entry.path,
      abs: entry.abs,
      size: entry.size,
      mtimeMs: entry.mtimeMs,
      db: entry.database ? 1 : 0,
    });
    if (this.walked.length >= 1000) this.flush();
  }

  /** The bytes this pass walked. */
  total(): number {
    this.flush();
    const row = this.db
      // i18n-exempt: SQL, never shown
      .prepare("SELECT COALESCE(SUM(size), 0) AS total FROM files WHERE pass = ?")
      .get(this.pass) as { total: number };
    return row.total;
  }

  /** This pass's files in the order walked, read a page at a time. */
  *files(): Generator<ListedFile> {
    this.flush();
    const page = this.db.prepare(
      // i18n-exempt: SQL, never shown
      "SELECT rowid, path, abs, size, db, crossed_size, crossed_sha FROM files WHERE pass = ? AND rowid > ? ORDER BY rowid LIMIT 512",
    );
    let after = 0;
    for (;;) {
      const rows = page.all(this.pass, after) as {
        rowid: number;
        path: string;
        abs: string;
        size: number;
        db: number;
        crossed_size: number | null;
        crossed_sha: string | null;
      }[];
      if (!rows.length) return;
      for (const row of rows) {
        after = row.rowid;
        yield {
          path: row.path,
          abs: row.abs,
          size: row.size,
          database: row.db === 1,
          crossed:
            row.crossed_sha !== null && row.crossed_size !== null
              ? { size: row.crossed_size, sha256: row.crossed_sha }
              : null,
        };
      }
    }
  }

  /** What `path` crossed as: the size and SHA-256 of the bytes that crossed. */
  crossed(path: string, crossed: { size: number; sha256: string }): void {
    this.db
      // i18n-exempt: SQL, never shown
      .prepare("UPDATE files SET crossed_size = ?, crossed_sha = ? WHERE path = ?")
      .run(crossed.size, crossed.sha256, path);
  }

  close(): void {
    this.db.close();
  }

  private flush(): void {
    if (!this.walked.length) return;
    // A file that changed since it last crossed loses what it crossed as.
    const upsert = this.db.prepare(
      // i18n-exempt: SQL, never shown
      `INSERT INTO files (path, abs, size, mtime, db, pass) VALUES (@path, @abs, @size, @mtimeMs, @db, @pass)
       ON CONFLICT (path) DO UPDATE SET
         crossed_size = CASE WHEN files.size = excluded.size AND files.mtime = excluded.mtime THEN files.crossed_size END,
         crossed_sha = CASE WHEN files.size = excluded.size AND files.mtime = excluded.mtime THEN files.crossed_sha END,
         abs = excluded.abs, size = excluded.size, mtime = excluded.mtime, db = excluded.db, pass = excluded.pass`,
    );
    const walked = this.walked;
    this.walked = [];
    this.db.transaction(() => {
      for (const entry of walked) upsert.run({ ...entry, pass: this.pass });
    })();
  }
}

/**
 * What the destination kept whole of a move, by path, in a small SQLite file
 * in the move's folder: each file's size and the SHA-256 it was checked
 * against as it arrived. The arrive compares the manifest with it instead of
 * reading the whole record again during the stop.
 *
 * Neither the files nor this list are flushed to disk as they are written,
 * so a note is trusted only by the process that wrote it (`run`): after a
 * restart, such as a power cut that lost bytes the note says were written,
 * the arrive reads each file again.
 */
export class ReceivedList {
  private readonly db: Database.Database;

  constructor(
    file: string,
    private readonly run: string,
  ) {
    this.db = new Database(file);
    // i18n-exempt: SQL, never shown
    this.db.pragma("journal_mode = WAL");
    // i18n-exempt: SQL, never shown
    this.db.pragma("synchronous = OFF");
    this.db.exec(
      // i18n-exempt: SQL, never shown
      "CREATE TABLE IF NOT EXISTS received (path TEXT PRIMARY KEY, size INTEGER NOT NULL, sha256 TEXT NOT NULL, run TEXT NOT NULL)",
    );
  }

  /** Forgets files about to be written again, so one cut short is never taken as whole. */
  forget(paths: readonly string[]): void {
    // i18n-exempt: SQL, never shown
    const drop = this.db.prepare("DELETE FROM received WHERE path = ?");
    this.db.transaction(() => {
      for (const path of paths) drop.run(path);
    })();
  }

  keep(files: readonly RecordFile[]): void {
    const put = this.db.prepare(
      // i18n-exempt: SQL, never shown
      "INSERT OR REPLACE INTO received (path, size, sha256, run) VALUES (@path, @size, @sha256, @run)",
    );
    this.db.transaction(() => {
      for (const file of files)
        put.run({ path: file.path, size: file.size, sha256: file.sha256, run: this.run });
    })();
  }

  /** Whether `file` arrived whole with this size and hash, noted by this process. */
  holds(file: RecordFile): boolean {
    const row = this.db
      // i18n-exempt: SQL, never shown
      .prepare("SELECT size, sha256, run FROM received WHERE path = ?")
      .get(file.path) as { size: number; sha256: string; run: string } | undefined;
    return (
      row !== undefined &&
      row.run === this.run &&
      row.size === file.size &&
      row.sha256 === file.sha256
    );
  }

  close(): void {
    this.db.close();
  }
}

/** The bytes a move's `ReceivedList` in `file` notes as arrived whole; 0 for none or one that cannot be read. */
export function receivedBytes(file: string): number {
  if (!existsSync(file)) return 0;
  try {
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      const row = db
        // i18n-exempt: SQL, never shown
        .prepare("SELECT COALESCE(SUM(size), 0) AS bytes FROM received")
        .get() as { bytes: number };
      return row.bytes;
    } finally {
      db.close();
    }
  } catch {
    return 0;
  }
}

import { createHash } from "node:crypto";
import { closeSync, constants, mkdirSync, openSync, rmSync, writeSync } from "node:fs";
import { copyFile, open, readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  FILES_PER_ORDER,
  HOME_HOLDS_ORDER,
  HOME_MOVE_MANIFEST_LINES,
  HOME_MOVE_ORDERS_IN_FLIGHT,
  HOME_PACK_ORDER,
  type HomeMoveManifestHead,
  type HomeMoveProgress,
  homeMoveOrders,
  type RecordFile,
} from "@shared/homeMove";
import Database from "better-sqlite3";
import { DeviceOutOfReachError } from "../connection/connection";
import { Cancelled, type Running } from "./outgoingRun";
import { Inflight, type ListedFile, type MoveList, PACK_BYTES, packBytes, sha256Of } from "./packs";
import { COPY_ONLY_ROOTS, hashFile, walkRecordInTurns } from "./record";
import { HOME_MOVE_WORDS } from "./words";

/** The size and hash of the bytes a file crossed as. */
type Crossed = { size: number; sha256: string };

const PIECE = PACK_BYTES;

/** How many small files are read at once ahead of their pack: each read waits on the disk, not the processor. */
const READ_AHEAD = 32;

/** How often the walk says its count at most: millions of files take minutes, and a still line reads as stuck. */
const LISTING_SAY_MS = 1_000;

type RecordHost = {
  userData: string;
  claudeDir: string | null;
  stagingDir: string;
  walkSliceMs?: number;
};

type RecordControls = {
  clock: () => number;
  say: (
    running: Running,
    stage: HomeMoveProgress["stage"],
    text: string,
    done?: number,
    total?: number,
  ) => void;
  ask: (running: Running, channel: string, args: unknown) => Promise<unknown>;
};

export class OutgoingRecord {
  constructor(
    private readonly host: RecordHost,
    private readonly controls: RecordControls,
  ) {}

  /**
   * The record as it stands, each file that changed since it last crossed
   * (docs/devices.md, "What crosses"). Small files cross many to an order,
   * each read once and hashed from the bytes that cross; a larger file
   * crosses in pieces from a clone of its own, and a database from its own
   * consistent copy. Up to `HOME_MOVE_ORDERS_IN_FLIGHT` orders are on their
   * way at once. The list keeps the size and hash of the bytes that crossed,
   * never the walk's size of a file that grew since.
   */
  async sendRecord(running: Running, list: MoveList, final: boolean): Promise<void> {
    const stage = final ? "stopping" : "copying";
    list.startPass();
    running.steps.listed(0, final);
    this.controls.say(running, stage, HOME_MOVE_WORDS.listing(running.name));
    let found = 0;
    let listedAt = this.controls.clock();
    await walkRecordInTurns(
      this.host.userData,
      this.host.claudeDir,
      (entry) => {
        if (COPY_ONLY_ROOTS.includes(entry.path)) return;
        list.add(entry);
        found += 1;
        if (this.controls.clock() - listedAt < LISTING_SAY_MS) return;
        listedAt = this.controls.clock();
        running.steps.listed(found, final);
        this.controls.say(running, stage, HOME_MOVE_WORDS.listing(running.name, found));
      },
      this.walkOptions(),
    );
    running.steps.listed(found, final);
    const total = list.total();
    let done = 0;
    let said = -1;
    const say = () => {
      said = done;
      running.steps.copied(Math.min(done, total), total, final);
      this.controls.say(
        running,
        stage,
        HOME_MOVE_WORDS.copying(running.name),
        Math.min(done, total),
        total,
      );
    };
    // Said before the first order crosses, which can take a while on a
    // large record, so the listing's last count never stands in for the copy.
    say();
    const orders = new Inflight(HOME_MOVE_ORDERS_IN_FLIGHT);
    // Before the stop, a file that fails to cross, such as one removed since
    // the walk or one the destination refused, crosses at the stop instead;
    // a computer gone out of reach pauses the copy in `ask`, and a Cancel stops it.
    const tolerate = async (task: () => Promise<void>) => {
      try {
        await task();
      } catch (caught) {
        if (final || caught instanceof DeviceOutOfReachError || caught instanceof Cancelled)
          throw caught;
      }
    };
    let pack: { file: ListedFile; bytes: Buffer }[] = [];
    let packed = 0;
    const sendPack = async () => {
      const files = pack;
      pack = [];
      packed = 0;
      if (!files.length) return;
      await orders.run(() =>
        tolerate(async () => {
          let listed: RecordFile[] = files.map(({ file, bytes }) => ({
            path: file.path,
            size: bytes.length,
            sha256: sha256Of(bytes),
          }));
          let sending = files;
          if (running.reuse && !final) {
            // What the destination holds already, from an earlier move, crosses no more.
            const lacking = new Set(await this.lacks(running, listed));
            listed.forEach((held, index) => {
              if (lacking.has(index)) return;
              list.crossed(held.path, held);
              done += (files[index] as (typeof files)[number]).file.size;
            });
            sending = files.filter((_, index) => lacking.has(index));
            listed = listed.filter((_, index) => lacking.has(index));
          }
          if (listed.length) {
            const raw = Buffer.concat(sending.map(({ bytes }) => bytes));
            await this.order(running, { files: listed, ...(await packBytes(raw)) });
            for (const crossed of listed) list.crossed(crossed.path, crossed);
            for (const { file } of sending) done += file.size;
          }
          say();
        }),
      );
    };
    const sendWhole = (file: ListedFile, read: () => Promise<{ abs: string; done: () => void }>) =>
      orders.run(() =>
        tolerate(async () => {
          const copy = await read();
          try {
            const sent = (bytes: number) => {
              done += bytes;
              say();
            };
            // A database's copy is taken now, so no earlier move holds its bytes.
            const crossed = file.database
              ? await this.sendFile(running, file.path, copy.abs, sent)
              : await this.sendOrTake(running, file.path, copy.abs, sent, final);
            list.crossed(file.path, crossed);
          } finally {
            copy.done();
          }
        }),
      );
    // Small files are read a few at a time ahead of the pack they join, in the order walked.
    const reading: { file: ListedFile; read: Promise<{ bytes: Buffer } | { caught: unknown }> }[] =
      [];
    const packNext = async () => {
      const { file, read } = reading.shift() as (typeof reading)[number];
      const got = await read;
      if ("caught" in got) {
        if (final) throw got.caught;
        return;
      }
      const { bytes } = got;
      if (bytes.length >= PIECE) {
        // It grew past a pack since the walk: it crosses in pieces, as read.
        await sendWhole(file, async () => this.keptCopy(running, file, bytes));
        return;
      }
      if (packed + bytes.length > PIECE || pack.length >= FILES_PER_ORDER) await sendPack();
      pack.push({ file, bytes });
      packed += bytes.length;
    };
    try {
      await this.sendListed(running, list, final, {
        skip: (file) => {
          done += file.size;
        },
        sendWhole,
        read: (file) => {
          reading.push({
            file,
            read: readFile(file.abs).then(
              (bytes) => ({ bytes }),
              (caught: unknown) => ({ caught }),
            ),
          });
          return reading.length >= READ_AHEAD ? packNext() : Promise.resolve();
        },
      });
      while (reading.length) await packNext();
      await sendPack();
      await orders.drain();
    } catch (caught) {
      // The orders still on their way end before the move's folder goes.
      await orders.settle();
      throw caught;
    }
    if (said !== done) say();
  }

  /** Hands each file of this pass to its way across, in the order walked. */
  private async sendListed(
    running: Running,
    list: MoveList,
    final: boolean,
    ways: {
      skip: (file: ListedFile) => void;
      sendWhole: (
        file: ListedFile,
        read: () => Promise<{ abs: string; done: () => void }>,
      ) => Promise<void>;
      read: (file: ListedFile) => Promise<void>;
    },
  ): Promise<void> {
    const { skip, sendWhole } = ways;
    for (const file of list.files()) {
      if (!final && running.cancelled) throw new Cancelled();
      if (file.crossed && !file.database) {
        skip(file);
        continue;
      }
      if (file.database) {
        await sendWhole(file, async () => this.databaseCopy(running, file));
        continue;
      }
      if (file.size >= PIECE) {
        await sendWhole(file, async () => this.cloneOf(running, file));
        continue;
      }
      await ways.read(file);
    }
  }

  private copyOf(running: Running, path: string): string {
    const copy = join(this.host.stagingDir, running.move, "copies", ...path.split("/"));
    mkdirSync(dirname(copy), { recursive: true, mode: 0o700 });
    rmSync(copy, { force: true });
    return copy;
  }

  /** A database's own consistent copy, taken with SQLite's backup, gone once it crossed. */
  private async databaseCopy(
    running: Running,
    file: ListedFile,
  ): Promise<{ abs: string; done: () => void }> {
    const copy = this.copyOf(running, file.path);
    const db = new Database(file.abs, { readonly: true, fileMustExist: true });
    try {
      await db.backup(copy);
    } finally {
      db.close();
    }
    return { abs: copy, done: () => rmSync(copy, { force: true }) };
  }

  /**
   * A large file's clone, where the disk can clone, copied where not, so a
   * file the first mate or the connection still writes cannot change between
   * its size, its pieces and its hash; gone once it crossed.
   */
  private async cloneOf(
    running: Running,
    file: ListedFile,
  ): Promise<{ abs: string; done: () => void }> {
    const copy = this.copyOf(running, file.path);
    await copyFile(file.abs, copy, constants.COPYFILE_FICLONE);
    return { abs: copy, done: () => rmSync(copy, { force: true }) };
  }

  /** Bytes already read, kept as a file of the move's own while they cross in pieces. */
  private async keptCopy(
    running: Running,
    file: ListedFile,
    bytes: Buffer,
  ): Promise<{ abs: string; done: () => void }> {
    const copy = this.copyOf(running, file.path);
    const fd = openSync(copy, "w", 0o600);
    try {
      writeSync(fd, bytes);
    } finally {
      closeSync(fd);
    }
    return { abs: copy, done: () => rmSync(copy, { force: true }) };
  }

  /**
   * The manifest, written a line at a time from the list and sent last: its
   * head, then each file the stop's walk found, as it crossed. Answers its
   * SHA-256, which the arrive checks.
   */
  async sendManifest(
    running: Running,
    head: HomeMoveManifestHead,
    list: MoveList,
  ): Promise<string> {
    const file = join(this.host.stagingDir, running.move, "manifest.jsonl");
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const fd = openSync(file, "w", 0o600);
    try {
      writeSync(fd, `${JSON.stringify(head)}\n`);
      let lines: string[] = [];
      for (const listed of list.files()) {
        const crossed = listed.crossed as NonNullable<ListedFile["crossed"]>;
        lines.push(JSON.stringify({ path: listed.path, ...crossed } satisfies RecordFile));
        if (lines.length >= 1000) {
          writeSync(fd, `${lines.join("\n")}\n`);
          lines = [];
        }
      }
      if (lines.length) writeSync(fd, `${lines.join("\n")}\n`);
    } finally {
      closeSync(fd);
    }
    return (await this.sendFile(running, HOME_MOVE_MANIFEST_LINES, file)).sha256;
  }

  /** One order of the move's copy (`ask`). */
  private async order(
    running: Running,
    order: {
      files?: RecordFile[];
      piece?: { path: string; size: number; offset: number; sha256?: string };
      deflated: boolean;
      data: string;
    },
  ): Promise<void> {
    await this.controls.ask(running, HOME_PACK_ORDER, [{ move: running.move, ...order }]);
  }

  /**
   * Which of these files the destination lacks for this move, by their place
   * in the list; every one, when it could not say, so they cross now rather
   * than wait for the stop.
   */
  private async lacks(running: Running, files: RecordFile[]): Promise<number[]> {
    try {
      const answer = await this.controls.ask(running, HOME_HOLDS_ORDER, [
        { move: running.move, files },
      ]);
      return homeMoveOrders[HOME_HOLDS_ORDER].response.parse(answer).lacks;
    } catch (caught) {
      if (caught instanceof Cancelled) throw caught;
      return files.map((_, index) => index);
    }
  }

  /**
   * One file, taken from what an earlier unfinished move left on the
   * destination when it holds the same bytes there, and sent otherwise.
   * The file is the move's own, which nothing writes while it crosses.
   */
  async sendOrTake(
    running: Running,
    path: string,
    abs: string,
    sent: (bytes: number) => void = () => {},
    final = false,
  ): Promise<Crossed> {
    if (running.reuse && !final) {
      const file = { path, size: (await stat(abs)).size, sha256: await hashFile(abs) };
      if ((await this.lacks(running, [file])).length === 0) {
        sent(file.size);
        return { size: file.size, sha256: file.sha256 };
      }
    }
    return this.sendFile(running, path, abs, sent);
  }

  /**
   * One file in pieces, read once and hashed as it is read, its hash on the
   * piece that ends it. The file is the move's own, which nothing writes
   * while it crosses. Answers its size and hash.
   */
  private async sendFile(
    running: Running,
    path: string,
    abs: string,
    sent: (bytes: number) => void = () => {},
  ): Promise<Crossed> {
    const handle = await open(abs, "r");
    const hash = createHash("sha256");
    try {
      const { size } = await handle.stat();
      let offset = 0;
      for (;;) {
        const buffer = Buffer.alloc(Math.min(PIECE, size - offset));
        const { bytesRead } = buffer.length
          ? await handle.read(buffer, 0, buffer.length, offset)
          : { bytesRead: 0 };
        if (bytesRead === 0 && offset < size)
          throw new Error(`${path} was cut short as it crossed.`);
        const bytes = buffer.subarray(0, bytesRead);
        hash.update(bytes);
        const last = bytesRead === 0 || offset + bytesRead >= size;
        const sha256 = last ? hash.copy().digest("hex") : undefined;
        await this.order(running, {
          piece: { path, size, offset, ...(sha256 ? { sha256 } : {}) },
          ...(await packBytes(bytes)),
        });
        sent(bytesRead);
        offset += bytesRead;
        if (last) return { size, sha256: sha256 as string };
      }
    } finally {
      await handle.close();
    }
  }

  private walkOptions(): { sliceMs?: number } {
    return this.host.walkSliceMs !== undefined ? { sliceMs: this.host.walkSliceMs } : {};
  }
}

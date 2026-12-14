import { randomUUID } from "node:crypto";
import { constants, mkdirSync, rmSync } from "node:fs";
import { copyFile, open, readFile } from "node:fs/promises";
import { join } from "node:path";
import { HOME_MOVE_ORDERS_IN_FLIGHT } from "@shared/homeMove";
import {
  STANDBY_FILES_PER_ORDER,
  STANDBY_PACK_ORDER,
  STANDBY_PIECE_ORDER,
  type StandbyFile,
  standbyOrders,
} from "@shared/standby";
import { Inflight, PACK_BYTES, packBytes } from "../homeMove/packs";
import { type Known, knownFile, knownOf } from "./known";

/** One file of a full copy: where the home reads it, and what the copy is told it is. */
export type CopyFile = StandbyFile & { abs: string; database: boolean; known?: Known };

/**
 * Sends the files a copy lacks for a full copy (docs/devices.md, "A full
 * copy"), as a move sends its record: small files many to an order with
 * `inf:standby:pack`, each with its size and SHA-256, a larger one in
 * pieces, the bytes compressed, and up to `HOME_MOVE_ORDERS_IN_FLIGHT`
 * orders on their way at once. A copy whose version lacks
 * `standby-copy-packs` takes each file as its own blob with
 * `inf:standby:piece`, still several files on their way at once.
 *
 * Each file's size, hash and `known` become those of the bytes that
 * crossed, read once: a small file from one read, a larger one from its
 * clone, which nothing writes while it crosses. A file gone since it was
 * listed crosses empty, as the stream's next change of it then says.
 */
export class CopySender {
  private readonly orders = new Inflight(HOME_MOVE_ORDERS_IN_FLIGHT);
  private pack: { file: CopyFile; bytes: Buffer }[] = [];
  private packed = 0;

  constructor(
    private readonly way: {
      ask: (channel: string, args: unknown) => Promise<unknown>;
      /** The copy's version lists `standby-copy-packs`. */
      packs: boolean;
      /** The full copy's own folder, removed with it, where a larger file's clone waits while it crosses. */
      dir: string;
      /** A file the copy now holds as a blob. */
      crossed: (file: CopyFile) => void;
    },
  ) {}

  async send(file: CopyFile): Promise<void> {
    if (file.database) {
      // A database's copy is the full copy's own, which nothing writes.
      if (file.size >= PACK_BYTES) return this.whole(file, async () => ({ abs: file.abs }));
      return this.small(file, await readFile(file.abs));
    }
    if (file.size >= PACK_BYTES)
      return this.whole(file, async () => {
        const own = join(this.way.dir, "clones", randomUUID());
        mkdirSync(join(this.way.dir, "clones"), { recursive: true, mode: 0o700 });
        try {
          await copyFile(file.abs, own, constants.COPYFILE_FICLONE);
        } catch {
          return { abs: null };
        }
        return { abs: own, done: () => rmSync(own, { force: true }) };
      });
    let bytes: Buffer;
    try {
      bytes = await readFile(file.abs);
    } catch {
      bytes = Buffer.alloc(0);
    }
    return this.small(file, bytes);
  }

  /** Sends what is left, and answers once every order is answered; throws the first that failed. */
  async finish(): Promise<void> {
    await this.sendPack();
    await this.orders.drain();
  }

  /** Waits for every order on its way to end, so the full copy's folder can go. */
  settle(): Promise<void> {
    return this.orders.settle();
  }

  private async small(file: CopyFile, bytes: Buffer): Promise<void> {
    crossedAs(file, knownOf(bytes));
    if (bytes.length >= PACK_BYTES || !this.way.packs) {
      // Grown past a pack since it was listed, or a copy from before packs: a blob of its own.
      await this.orders.run(async () => {
        await this.pieces(file, async (offset, length) => bytes.subarray(offset, offset + length));
        this.way.crossed(file);
      });
      return;
    }
    if (this.packed + bytes.length > PACK_BYTES || this.pack.length >= STANDBY_FILES_PER_ORDER)
      await this.sendPack();
    this.pack.push({ file, bytes });
    this.packed += bytes.length;
  }

  private async sendPack(): Promise<void> {
    const pack = this.pack;
    this.pack = [];
    this.packed = 0;
    if (!pack.length) return;
    await this.orders.run(async () => {
      const raw = Buffer.concat(pack.map(({ bytes }) => bytes));
      standbyOrders[STANDBY_PACK_ORDER].response.parse(
        await this.way.ask(STANDBY_PACK_ORDER, [
          {
            files: pack.map(({ file }) => ({
              path: file.path,
              size: file.size,
              sha256: file.sha256,
            })),
            ...(await packBytes(raw)),
          },
        ]),
      );
      for (const { file } of pack) this.way.crossed(file);
    });
  }

  /** A larger file from a copy of its own, its pieces one after another in one place of the window. */
  private async whole(
    file: CopyFile,
    own: () => Promise<{ abs: string | null; done?: () => void }>,
  ): Promise<void> {
    await this.orders.run(async () => {
      const copy = await own();
      if (copy.abs === null) {
        crossedAs(file, knownOf(Buffer.alloc(0)));
        await this.pieces(file, async () => Buffer.alloc(0));
        this.way.crossed(file);
        return;
      }
      try {
        crossedAs(file, await knownFile(copy.abs));
        const handle = await open(copy.abs, "r");
        try {
          await this.pieces(file, async (offset, length) => {
            const buffer = Buffer.alloc(length);
            const { bytesRead } = await handle.read(buffer, 0, length, offset);
            return buffer.subarray(0, bytesRead);
          });
        } finally {
          await handle.close();
        }
      } finally {
        copy.done?.();
      }
      this.way.crossed(file);
    });
  }

  /** One blob in pieces, in order, until the copy says it is whole. */
  private async pieces(
    file: CopyFile,
    read: (offset: number, length: number) => Promise<Buffer>,
  ): Promise<void> {
    const { sha256, size } = file;
    let offset = 0;
    do {
      const bytes = await read(offset, Math.min(PACK_BYTES, size - offset));
      let complete: boolean;
      if (this.way.packs)
        complete =
          standbyOrders[STANDBY_PACK_ORDER].response.parse(
            await this.way.ask(STANDBY_PACK_ORDER, [
              { piece: { sha256, size, offset }, ...(await packBytes(bytes)) },
            ]),
          ).kept > 0;
      else
        complete = standbyOrders[STANDBY_PIECE_ORDER].response.parse(
          await this.way.ask(STANDBY_PIECE_ORDER, [
            { sha256, size, offset, data: bytes.toString("base64") },
          ]),
        ).complete;
      offset += bytes.length;
      if (complete || bytes.length === 0) return;
    } while (offset < size);
  }
}

/**
 * A database's changes cross as pages or whole, never as what it added, so
 * it keeps no `known`. A file that crossed as the home listed it keeps the
 * home's own entry, so a record of millions of files holds one of each.
 */
function crossedAs(file: CopyFile, known: Known): void {
  if (!file.database && (file.known?.size !== known.size || file.known.sha256 !== known.sha256))
    file.known = known;
  file.size = known.size;
  file.sha256 = known.sha256;
}

import { randomBytes } from "node:crypto";
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import { CARD_FILE_PIECE_BYTES, type CardFilePiece } from "@shared/cardFiles";
import type { PanelKeptFile } from "@shared/personal/contracts";
import { PANEL_KEPT_FILE_ID } from "@shared/personal/keptFiles";
import {
  VIEWABLE_HEAD_BYTES,
  VIEWABLE_KINDS,
  type ViewableKind,
  viewableType,
  withinViewLimit,
} from "@shared/viewableFiles";
import { z } from "zod";
import { isProtectedFile, setAsideThrough } from "../files/fileReach";
import { FileRefusal, sameFile } from "../files/setAside";
import type { HostChildSpawner } from "../host";
import { HANDOVER_FILE_BYTES, sha256OfFile } from "../tasks/handoverFiles";

/**
 * The files a panel's `server.ts` keeps for its pages to show in the app's
 * own viewer (docs/personal-panels.md, "Files a panel shows"). This is their
 * one writer: each panel's copies live in a folder of its own under
 * `userData/panel-files/`, each named by its sha256, with one index naming
 * them, and every write to a panel's folder waits for the one before it.
 *
 * A keep copies the very file it looked at, set aside as the files command
 * sets one aside (`setAsideFile`): in a process of its own, because this one
 * holds the app's databases and closing any handle to one of their files
 * drops this process's locks on it. The copy, never the file named, is then
 * judged: its own first bytes, never its name, must say a kind the viewer
 * shows, and its hash names it, so what is kept is what was judged. A file
 * may hold secrets: nothing here reads its content into words or a log, or
 * names more than its name and size.
 */

/** The most one panel's kept files may hold together; a keep past it lets the oldest go first. */
export const PANEL_KEPT_FILES_MAX_BYTES = 2 * 1024 * 1024 * 1024;

/** The most one kept file may be: the most a card's file may be. */
export const PANEL_KEPT_FILE_MAX_BYTES = HANDOVER_FILE_BYTES;

const NAME_MAX = 255;
const INDEX = "kept.json";

const entrySchema = z.strictObject({
  id: z.string().regex(PANEL_KEPT_FILE_ID),
  name: z.string().min(1).max(NAME_MAX),
  size: z.number().int().positive(),
  kind: z.enum(VIEWABLE_KINDS),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
type Entry = z.infer<typeof entrySchema>;
const indexSchema = z.array(entrySchema);

export type PanelKeptFilesOptions = {
  /** `userData/panel-files`. */
  root: string;
  /** The app's own sign-ins and keys on this computer (`protectedPlaces`), never kept. */
  protectedPlaces: readonly string[];
  /**
   * Starts the process each file is copied in (`FileReachOptions.setAsideProcess`);
   * absent only in a test whose process holds no lock on the files it keeps.
   */
  setAsideProcess?: HostChildSpawner;
  /** Lowered only by a test, which cannot write gigabytes. */
  maxBytes?: number;
  maxFileBytes?: number;
};

/** A panel's folder: its store slice, spelled so any slice is one folder name. */
function folderName(slice: string): string {
  return encodeURIComponent(slice).replaceAll(".", "%2E");
}

function shownName(path: string, asked: string | undefined): string {
  const name = (asked ?? basename(path)).trim();
  if (
    name.length === 0 ||
    name.length > NAME_MAX ||
    name === "." ||
    name === ".." ||
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
    /[\\/\u0000-\u001f\u007f]/.test(name)
  )
    throw new Error(
      `Not kept: "${name.slice(0, 64)}" is not a file name; give a name of 1 to ${NAME_MAX} characters with no slash.`,
    );
  return name;
}

export class PanelKeptFiles {
  /** Each panel's writes, one after another: the last one queued, by slice. */
  private readonly writes = new Map<string, Promise<unknown>>();
  private readonly maxBytes: number;
  private readonly maxFileBytes: number;

  constructor(private readonly options: PanelKeptFilesOptions) {
    this.maxBytes = options.maxBytes ?? PANEL_KEPT_FILES_MAX_BYTES;
    this.maxFileBytes = options.maxFileBytes ?? PANEL_KEPT_FILE_MAX_BYTES;
  }

  /**
   * Keeps a copy of the file at `path` for the panel whose store slice is
   * `slice`, named `name` or its own name, and answers what shows it.
   */
  async keep(slice: string, path: string, name?: string): Promise<PanelKeptFile> {
    if (typeof path !== "string" || !isAbsolute(path))
      throw new Error("Not kept: name the file by its absolute path on this computer.");
    const shown = shownName(path, name);
    const looked = await lstat(path).catch(() => undefined);
    if (!looked) throw new Error(`Not kept: there is no file at ${path}.`);
    if (looked.isSymbolicLink())
      throw new Error(`Not kept: ${path} is a link; keep the file it points to by its own path.`);
    if (looked.isDirectory())
      throw new Error(`Not kept: ${path} is a folder; keep one file at a time.`);
    if (!looked.isFile()) throw new Error(`Not kept: ${path} is not a file.`);
    if (await isProtectedFile(path, this.options.protectedPlaces))
      throw new Error(
        `Not kept: ${path} holds the app's own sign-ins or keys, which a panel never keeps.`,
      );
    if (looked.size === 0)
      throw new Error(`Not kept: ${path} is empty, so there is nothing to show.`);
    if (looked.size > this.maxFileBytes)
      throw new Error(`Not kept: ${path} is larger than 1 GB, the most one kept file may be.`);
    // A folder above it may be a link: the copy is bound to the file it reaches,
    // which must be the very file looked at, so a link swapped in since is refused.
    const file = await realpath(path).catch(() => undefined);
    const checked = file ? await lstat(file).catch(() => undefined) : undefined;
    if (!file || !checked || !sameFile(checked, looked))
      throw new Error(`Not kept: ${path} changed while it was looked at; keep it again.`);
    return this.serial(slice, () =>
      this.copyIn(slice, { path, file, checked: { dev: checked.dev, ino: checked.ino } }, shown),
    );
  }

  /**
   * One piece of a file `slice`'s panel kept, as a card file's piece is
   * read (`inf:cards:file`): only a file in that panel's own index.
   */
  async piece(slice: string, id: string, offset: number): Promise<CardFilePiece> {
    const entry = PANEL_KEPT_FILE_ID.test(id)
      ? (await this.index(slice)).find((kept) => kept.id === id)
      : undefined;
    if (!entry) throw new Error("That file is not one this panel kept.");
    if (!Number.isInteger(offset) || offset < 0 || offset >= entry.size)
      throw new Error("That is not a piece of the file.");
    const handle = await open(join(this.folder(slice), `${entry.sha256}.file`), "r");
    try {
      const data = Buffer.alloc(Math.min(CARD_FILE_PIECE_BYTES, entry.size - offset));
      const { bytesRead } = await handle.read(data, 0, data.length, offset);
      return {
        name: entry.name,
        bytes: entry.size,
        sha256: entry.sha256,
        offset,
        data: data.subarray(0, bytesRead).toString("base64"),
      };
    } finally {
      await handle.close();
    }
  }

  /** What `slice`'s panel keeps now, oldest first. */
  async list(slice: string): Promise<PanelKeptFile[]> {
    return (await this.index(slice)).map(({ id, name, size, kind }) => ({ id, name, size, kind }));
  }

  /** The panel was removed, or its draft ended: every copy it kept goes. */
  clear(slice: string): Promise<void> {
    return this.serial(slice, () => rm(this.folder(slice), { recursive: true, force: true }));
  }

  /** Every copy of each panel whose store slice `which` picks goes, as a draft's when the app starts. */
  async clearWhere(which: (slice: string) => boolean): Promise<void> {
    const names = await readdir(this.options.root).catch(() => [] as string[]);
    for (const name of names) {
      let slice: string;
      try {
        slice = decodeURIComponent(name);
      } catch {
        continue;
      }
      if (which(slice)) await this.clear(slice);
    }
  }

  /** The Settings purge: every panel's copies go. */
  async purge(): Promise<void> {
    await Promise.allSettled([...this.writes.values()]);
    await rm(this.options.root, { recursive: true, force: true });
  }

  private folder(slice: string): string {
    return join(this.options.root, folderName(slice));
  }

  private serial<T>(slice: string, write: () => Promise<T>): Promise<T> {
    const before = this.writes.get(slice) ?? Promise.resolve();
    const run = before.then(write, write);
    const settled = run.catch(() => {});
    this.writes.set(slice, settled);
    void settled.then(() => {
      if (this.writes.get(slice) === settled) this.writes.delete(slice);
    });
    return run;
  }

  /**
   * The panel's index: empty only when there is none or it does not parse.
   * Any other read error throws, since a keep rewrites the folder from it
   * and would otherwise let every copy go.
   */
  private async index(slice: string): Promise<Entry[]> {
    let raw: string;
    try {
      raw = await readFile(join(this.folder(slice), INDEX), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    try {
      return indexSchema.parse(JSON.parse(raw));
    } catch {
      return [];
    }
  }

  /**
   * The copy, set aside from the file checked; then judged and hashed from
   * the copy itself, its index updated with the oldest let go past the cap,
   * and anything in the folder the index does not name let go. A refused or
   * failed copy leaves nothing behind.
   */
  private async copyIn(
    slice: string,
    order: { path: string; file: string; checked: { dev: number; ino: number } },
    name: string,
  ): Promise<PanelKeptFile> {
    const { path } = order;
    const dir = this.folder(slice);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const part = join(dir, `${randomBytes(8).toString("hex")}.part`);
    let kept: { size: number; kind: ViewableKind; sha256: string };
    try {
      await setAsideThrough(this.options.setAsideProcess, { ...order, to: part });
      kept = await this.judged(path, part);
    } catch (error) {
      await rm(part, { force: true });
      if (error instanceof FileRefusal) throw new Error(`Not kept: ${error.message}`);
      throw error;
    }
    const { size, kind, sha256 } = kept;
    const id = sha256.slice(0, 32);
    await rename(part, join(dir, `${sha256}.file`));
    const entry: Entry = { id, name, size, kind, sha256 };
    const entries = [...(await this.index(slice)).filter((other) => other.id !== id), entry];
    let total = entries.reduce((sum, other) => sum + other.size, 0);
    while (total > this.maxBytes && entries.length > 1) {
      const oldest = entries.shift() as Entry;
      total -= oldest.size;
    }
    const index = join(dir, INDEX);
    const next = `${index}.${randomBytes(4).toString("hex")}.next`;
    await writeFile(next, JSON.stringify(entries), { mode: 0o600 });
    await rename(next, index);
    const named = new Set([INDEX, ...entries.map((other) => `${other.sha256}.file`)]);
    for (const other of await readdir(dir)) {
      if (!named.has(other)) await rm(join(dir, other), { force: true });
    }
    return { id, name, size, kind };
  }

  /** What the copy at `copy` is by its own bytes, or why it is not kept. */
  private async judged(
    path: string,
    copy: string,
  ): Promise<{ size: number; kind: ViewableKind; sha256: string }> {
    const handle = await open(copy, "r");
    let size: number;
    let head: Buffer;
    try {
      size = (await handle.stat()).size;
      head = Buffer.alloc(VIEWABLE_HEAD_BYTES);
      const { bytesRead } = await handle.read(head, 0, head.length, 0);
      head = head.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
    if (size === 0) throw new Error(`Not kept: ${path} is empty, so there is nothing to show.`);
    if (size > this.maxFileBytes)
      throw new Error(`Not kept: ${path} is larger than 1 GB, the most one kept file may be.`);
    const type = viewableType(head);
    if (!type)
      throw new Error(
        `Not kept: ${path} is not a kind the app's viewer shows by its own bytes: a PDF, a video (MP4, MOV, M4V, WebM), a picture (PNG, JPEG, WebP, GIF) or a sound (MP3, M4A, WAV).`,
      );
    if (!withinViewLimit(type.kind, size))
      throw new Error(
        `Not kept: ${path} is a PDF larger than 256 MB, the most the app's viewer shows.`,
      );
    return { size, kind: type.kind, sha256: await sha256OfFile(copy) };
  }
}

import {
  closeSync,
  fstatSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

/**
 * One append-only JSON-lines file that a quit or crash may cut mid-line:
 * the one writer of the home's ledger for a conversation on another
 * computer (`PlacedLedger`) and of that computer's own orders
 * (`PlacedTasks`). That computer's outbox is only read through it: its
 * own thread writes it (`OutboxWriter`).
 *
 * - A line is one JSON value; a line that does not parse is one a stop cut
 *   short, and is read as absent.
 * - An append after a cut line starts on a fresh line, so the new line is
 *   never glued onto the cut one and lost with it at the next read.
 * - An append is synced to disk before it returns, so a line read as kept
 *   is one a power loss keeps too.
 */
export class AppendLog {
  /** This log's own last append ended its line, so only a file another run left can end cut. */
  private ended = false;

  constructor(
    readonly file: string,
    /** The file's permissions when this log creates it. */
    private readonly mode = 0o600,
  ) {}

  /** Each whole line that `parse` accepts, oldest first; a missing file holds none. */
  read<T>(parse: (value: unknown) => T | undefined): T[] {
    let text: string;
    try {
      text = readFileSync(this.file, "utf8");
    } catch (error) {
      // Only a missing file holds no lines. Read as empty, an unreadable one
      // would answer as if nothing were kept and append to lines never read.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const values: T[] = [];
    for (const line of text.split("\n")) {
      if (!line) continue;
      let value: T | undefined;
      try {
        value = parse(JSON.parse(line));
      } catch {
        value = undefined;
      }
      if (value !== undefined) values.push(value);
    }
    return values;
  }

  /** Appends each value as its own line, synced before it returns. */
  append(values: readonly unknown[]): void {
    if (values.length === 0) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const fd = openSync(this.file, "a+", this.mode);
    try {
      const lines = values.map((value) => `${JSON.stringify(value)}\n`).join("");
      writeFileSync(fd, `${!this.ended && endsCut(fd) ? "\n" : ""}${lines}`);
      fsyncSync(fd);
      this.ended = true;
    } finally {
      closeSync(fd);
    }
  }
}

/** Whether the file's last byte ends a line short of its newline: a stop cut it. */
function endsCut(fd: number): boolean {
  const { size } = fstatSync(fd);
  if (size === 0) return false;
  const last = Buffer.alloc(1);
  readSync(fd, last, 0, 1, size - 1);
  return last[0] !== 0x0a;
}

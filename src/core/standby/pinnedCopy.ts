import { writeFileSync } from "node:fs";
import Database from "better-sqlite3";

/**
 * How much of a database a full copy copies in one turn: about 6 ms of the
 * home's turn on a Mac at SQLite's usual 4 KiB page.
 */
export const COPY_BYTES_PER_TURN = 4 * 1024 * 1024;

/**
 * A reader of a database whose read starts now and holds until it closes:
 * whatever is written after, it reads the database as of this turn. SQLite
 * starts a read at its first statement, not at BEGIN.
 */
export function pinRead(abs: string): Database.Database {
  const reader = new Database(abs, { readonly: true, fileMustExist: true });
  try {
    reader.exec("BEGIN");
    // i18n-exempt: SQL, never shown
    reader.prepare("SELECT count(*) FROM sqlite_master").pluck().get();
    return reader;
  } catch (error) {
    reader.close();
    throw error;
  }
}

/**
 * A pinned reader's database copied page by page to `to`, a few megabytes
 * a turn, never whole in memory: `serialize` asks SQLite for the whole
 * database in one allocation, which it refuses past SQLITE_MAX_ALLOCATION_SIZE,
 * just under 2 GiB, as "Out of memory". The backup reads through the pinned
 * read, so the home's writes meanwhile, through its own connections, neither
 * reach the copy nor start the backup over.
 */
export async function copyPinned(
  reader: Database.Database,
  to: string,
  bytesPerTurn = COPY_BYTES_PER_TURN,
): Promise<void> {
  const pageSize = Number(reader.pragma("page_size", { simple: true })) || 4096;
  const pages = Math.max(1, Math.floor(bytesPerTurn / pageSize));
  // SQLite keeps an existing file's mode, and gives its journal the same.
  writeFileSync(to, "", { mode: 0o600 });
  await reader.backup(to, { progress: () => pages });
}

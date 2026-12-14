import { constants, copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { copyPinned, pinRead } from "./pinnedCopy";

/**
 * The rule (INF-13021; docs/devices.md, "A full copy"): a database copied
 * from a read pinned in one turn holds exactly what the database held in
 * that turn, wherever between the copy's turns the home saves.
 *
 * A bounded check on real SQLite: a database the copy takes several turns
 * over, and every subset of the places a save can fall - right after the
 * pin, and after each of the copy's turns - as the places the home saves,
 * each with and without a checkpoint after the save, as the stream folds
 * the log back. The expected bytes are SQLite's own reading of the
 * database just before the pin (`serialize`, through a read of its own),
 * which the copy never uses. The copy here moves
 * `BYTES_PER_TURN` a turn, not the stream's 4 MB, so a small database
 * gives as many turns at a fraction of the time.
 */

const BYTES_PER_TURN = 64 * 1024;

/**
 * The places a save can fall: right after the pin, then after each of the
 * copy's turns but the last, which ends it. The template takes six turns,
 * one that starts the copy and one per `BYTES_PER_TURN`, and each case
 * checks it did.
 */
const PLACES = 6;

let template = "";

beforeAll(() => {
  template = join(scratchDir("infinitary-pinned-copy-template-"), "firstmate.db");
  const db = new Database(template);
  db.pragma("journal_mode = WAL");
  db.exec("CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT, status TEXT, body TEXT)");
  const add = db.prepare("INSERT INTO tasks (title, status, body) VALUES (?, ?, ?)");
  db.transaction(() => {
    for (let index = 0; index < 1_500; index++)
      add.run(
        `Task ${index}`,
        index % 3 ? "done" : "queued",
        `Read src/core/standby/stream.ts and ran the standby tests, turn ${index}; ${index * 7} passed.`.repeat(
          2,
        ),
      );
  })();
  db.pragma("wal_checkpoint(TRUNCATE)");
  db.close();
});

/** SQLite's change counter and the version it is valid for (header bytes 24-27 and 92-95), which a backup moves on. */
function withoutCounters(bytes: Buffer): Buffer {
  const out = Buffer.from(bytes);
  out.fill(0, 24, 28);
  out.fill(0, 92, 96);
  return out;
}

/**
 * One case: the home saves at each place `saves` names, 0 right after the
 * pin and k after the copy's k-th turn.
 */
async function copyWhileSaving(
  saves: ReadonlySet<number>,
  checkpoint: boolean,
): Promise<{ expected: Buffer; copied: Buffer; places: number }> {
  const dir = scratchDir("infinitary-pinned-copy-");
  const file = join(dir, "firstmate.db");
  copyFileSync(template, file, constants.COPYFILE_FICLONE);
  const writer = new Database(file);
  writer.pragma("journal_mode = WAL");
  // The stream folds the log back itself, right after reading it.
  writer.pragma("wal_autocheckpoint = 0");
  let place = 0;
  const saveHere = () => {
    if (saves.has(place)) {
      writer.transaction(() => {
        writer
          .prepare("UPDATE tasks SET status = ? WHERE id % 40 = ?")
          .run(`saved at ${place}`, place % 40);
        writer.prepare("DELETE FROM tasks WHERE id = ?").run(1 + place * 199);
        writer
          .prepare("INSERT INTO tasks (title, status, body) VALUES (?, ?, ?)")
          .run(`Task saved at ${place}`, "queued", "A task the first mate saved meanwhile.");
        writer.exec(`CREATE TABLE IF NOT EXISTS saved_at_${place} (id INTEGER PRIMARY KEY)`);
      })();
      if (checkpoint) writer.pragma("wal_checkpoint(PASSIVE)");
    }
    place += 1;
  };
  // SQLite's own reading of the database as of the pin, through a read of
  // its own: nothing saves between it and the pin.
  const oracle = new Database(file, { readonly: true });
  let expected: Buffer;
  try {
    expected = oracle.serialize();
  } finally {
    oracle.close();
  }
  // After each of the copy's turns, in that turn, before the next.
  const backup = Database.prototype.backup;
  const steps = vi.spyOn(Database.prototype, "backup").mockImplementation(function (
    this: Database.Database,
    to,
    options,
  ) {
    const turn = options?.progress;
    if (!turn) throw new Error("the copy names how many pages each turn copies");
    return backup.call(this, to, {
      progress: (progress) => {
        saveHere();
        return turn(progress);
      },
    });
  });
  const reader = pinRead(file);
  try {
    saveHere();
    const to = join(dir, "copy.db");
    await copyPinned(reader, to, BYTES_PER_TURN);
    return { expected, copied: readFileSync(to), places: place };
  } finally {
    steps.mockRestore();
    reader.close();
    writer.close();
  }
}

/** Every subset of the places 0 to `count - 1`. */
function everySubset(count: number): Set<number>[] {
  const subsets: Set<number>[] = [];
  for (let mask = 0; mask < 2 ** count; mask++)
    subsets.push(new Set([...Array(count).keys()].filter((at) => (mask & (1 << at)) !== 0)));
  return subsets;
}

describe("a copy from a pinned read holds the database as of its pin", () => {
  for (const checkpoint of [false, true])
    for (const saves of everySubset(PLACES))
      it(`saving at ${[...saves].join(", ") || "no place"}${checkpoint ? ", each save folded back" : ""}`, async () => {
        const { expected, copied, places } = await copyWhileSaving(saves, checkpoint);
        expect(places).toBe(PLACES);
        expect(withoutCounters(copied).equals(withoutCounters(expected))).toBe(true);
      });
});

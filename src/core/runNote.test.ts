/**
 * INF-9988 part 6, the crash breaker (docs/inbox.md, "A turn the app stops
 * under twice"): each process notes that it started and clears the note when
 * it stops in order, so its next start knows the last run ended unexpectedly.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { beginRunNote, RUN_NOTE_FILE } from "./runNote";

describe("the run note", () => {
  it("reads a clean end after a run that stopped in order, and an unexpected one after a run that did not", () => {
    const dir = scratchDir("infinitary-run-note-");
    const first = beginRunNote(dir);
    // The folder's first run: nothing ran before it.
    expect(first.endedUnexpectedly).toBe(false);
    first.end();
    expect(existsSync(join(dir, RUN_NOTE_FILE))).toBe(false);

    const crashed = beginRunNote(dir);
    expect(crashed.endedUnexpectedly).toBe(false);
    // This run never ends in order: a kill leaves its note behind.
    const after = beginRunNote(dir);
    expect(after.endedUnexpectedly).toBe(true);
    // Its own note is written again, so its own crash is read the same way.
    expect(beginRunNote(dir).endedUnexpectedly).toBe(true);
  });

  it("reads a clean end where the note cannot be written", () => {
    // A data folder path that runs through a file: nothing can be written there.
    const file = join(scratchDir("infinitary-run-note-blocked-"), "not-a-folder");
    writeFileSync(file, "");
    const lines: string[] = [];
    const note = beginRunNote(join(file, "work"), { log: (line) => lines.push(line) });
    expect(note.endedUnexpectedly).toBe(false);
    note.end();
    expect(lines).toEqual([expect.stringContaining("could not write the run note")]);
  });

  it("reads a clean end, and starts, where the note left behind cannot be removed", () => {
    // Something already at the note's path that a plain remove refuses, as a
    // file another program holds open refuses one on Windows.
    const dir = scratchDir("infinitary-run-note-stuck-");
    mkdirSync(join(dir, RUN_NOTE_FILE));
    const lines: string[] = [];
    const note = beginRunNote(dir, { log: (line) => lines.push(line) });
    expect(note.endedUnexpectedly).toBe(false);
    note.end();
    expect(lines).toEqual([expect.stringContaining("could not replace the run note")]);
  });
});

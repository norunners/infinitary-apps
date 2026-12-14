import { closeSync, openSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";

/** The note's file, in the data folder of the process that writes it. */
export const RUN_NOTE_FILE = "run-note.json";

export type RunNote = {
  /**
   * The last run in this folder ended without stopping in order: a crash,
   * a kill or a power loss left its note behind (docs/inbox.md, "A turn the
   * app stops under twice").
   */
  endedUnexpectedly: boolean;
  /** This run stops in order: the next start reads a clean end. Safe to call twice. */
  end: () => void;
};

/**
 * Notes that a process started, in its own data folder, and tells whether the
 * previous run there stopped in order (docs/inbox.md, "A turn the app stops
 * under twice"). The home's `createServices` and the work mode's
 * `startHelper` each call it once, before anything they hold can deliver a
 * turn, and call `end` once what they hold has let go, so the note means the
 * same on every computer. Each data folder has one process at a time (the
 * single-instance lock, `running.lock`), so the note has one writer.
 *
 * The note is written exclusively, so a start that finds one already there
 * knows the last run never removed it; it is then rewritten for this run.
 * A folder the note cannot be written in reads as a clean end: the breaker
 * it feeds only ever holds work, so a missing fact keeps today's rule.
 */
export function beginRunNote(
  dir: string,
  options: { log?: (line: string) => void; pid?: number; now?: () => number } = {},
): RunNote {
  const path = join(dir, RUN_NOTE_FILE);
  const body = `${JSON.stringify({ pid: options.pid ?? process.pid, startedAt: (options.now ?? Date.now)() })}\n`;
  let endedUnexpectedly = false;
  let written = false;
  for (let attempt = 0; attempt < 2 && !written; attempt += 1) {
    try {
      const fd = openSync(path, "wx", 0o600);
      try {
        writeSync(fd, body);
      } finally {
        closeSync(fd);
      }
      written = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        // i18n-exempt: a log line, never shown
        options.log?.(`could not write the run note: ${(error as Error).message}`);
        break;
      }
      try {
        rmSync(path, { force: true });
      } catch (removing) {
        // Such as a note another program holds open on Windows: like a note
        // that cannot be written, it reads as a clean end.
        // i18n-exempt: a log line, never shown
        options.log?.(`could not replace the run note: ${(removing as Error).message}`);
        break;
      }
      endedUnexpectedly = true;
    }
  }
  let ended = !written;
  return {
    endedUnexpectedly,
    end: () => {
      if (ended) return;
      ended = true;
      try {
        rmSync(path, { force: true });
      } catch (error) {
        // i18n-exempt: a log line, never shown
        options.log?.(`could not remove the run note: ${(error as Error).message}`);
      }
    },
  };
}

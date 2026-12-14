import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  LOAD_ENDINGS,
  type LoadDemand,
  type LoadEndedRun,
  type LoadEnding,
  loadDemandSchema,
} from "@shared/load";
import { z } from "zod";

/** Runs that left the line and that no home has kept yet sit beside its saved holds. */
export const ENDED_FILE = "ended.json";
/**
 * The most ended runs a line keeps for its home: a home that never keeps
 * them, such as one on an older app, would otherwise grow the file for good.
 * The oldest drop first.
 */
export const ENDED_KEPT_MAX = 1000;
/** The most ended runs one answer to the home carries, oldest first; the rest wait for later answers. */
export const ENDED_PER_ANSWER = 100;

const endedSchema = z.object({
  id: z.string().uuid(),
  taskId: z.string().min(1),
  how: z.enum(LOAD_ENDINGS),
  demand: loadDemandSchema,
  peakBytes: z.number().int().nonnegative().optional(),
  readings: z.number().int().nonnegative(),
  joined: z.number().int().nonnegative().optional(),
  admitted: z.number().int().nonnegative().optional(),
  /** When it left the line, on this computer's wall clock, as `joined` and `admitted` are. */
  ended: z.number().int().nonnegative(),
});
/** A run that left its line, on that computer's wall clock, until its home keeps it. */
export type LineEnded = z.infer<typeof endedSchema>;

/**
 * What a line keeps of a hold as it leaves: never its command, arguments,
 * environment or process, and its admission only when its wrapper was told
 * to start (`ran`): an admission no wrapper collected never ran.
 */
export function lineEndedOf(
  held: {
    id: string;
    taskId: string;
    demand: LoadDemand;
    joined?: number;
    admitted?: number;
  },
  how: LoadEnding,
  ran: boolean,
  peak: { peakBytes?: number; readings?: number },
  ended: number,
): LineEnded {
  return {
    id: held.id,
    taskId: held.taskId,
    how,
    demand: held.demand,
    ...(peak.peakBytes === undefined ? {} : { peakBytes: peak.peakBytes }),
    readings: peak.readings ?? 0,
    ...(held.joined === undefined ? {} : { joined: held.joined }),
    ...(ran && held.admitted !== undefined ? { admitted: held.admitted } : {}),
    ended,
  };
}

/**
 * The one builder of a run that left its line, on every computer the home's
 * own included (docs/heavy-runs.md, "A run that ended"): what the line kept,
 * as lengths on its own wall clock read at `now`, so the home places it on
 * its own clock without comparing the two (`keptLoadRunOf`). A clock set
 * back reads as no time, never less.
 */
export function endedRunOf(ended: LineEnded, now: number): LoadEndedRun {
  const span = (from: number | undefined, to: number) =>
    from === undefined ? undefined : Math.max(0, to - from);
  const waitedMs = span(ended.joined, ended.admitted ?? ended.ended);
  const ranMs = span(ended.admitted, ended.ended);
  return {
    id: ended.id,
    taskId: ended.taskId,
    how: ended.how,
    demand: ended.demand,
    ...(ended.peakBytes === undefined ? {} : { peakBytes: ended.peakBytes }),
    readings: ended.readings,
    endedAgoMs: Math.max(0, now - ended.ended),
    ...(waitedMs === undefined ? {} : { waitedMs }),
    ...(ranMs === undefined ? {} : { ranMs }),
  };
}

/**
 * A line's runs that left it, oldest first, saved in `file` until its home
 * keeps them, so a run that ended before a restart or while the home was out
 * of reach still reaches it. Saving is best-effort, like the journal: the
 * saved holds stay the truth for admission, and a failed save keeps the list
 * in memory for the next one. A list that cannot be read starts empty, and
 * the runs in it read Nothing recorded at the home.
 */
export class EndedRuns {
  private list: LineEnded[];

  constructor(private readonly file: string) {
    this.list = EndedRuns.load(file);
  }

  add(ended: readonly LineEnded[]): void {
    if (ended.length === 0) return;
    this.list = [...this.list, ...ended].slice(-ENDED_KEPT_MAX);
    this.save();
  }

  /** The oldest `ENDED_PER_ANSWER`, each built by `endedRunOf` at `now`. */
  read(now: number): LoadEndedRun[] {
    return this.list.slice(0, ENDED_PER_ANSWER).map((ended) => endedRunOf(ended, now));
  }

  /** The home kept these: they leave the list for good. */
  kept(ids: readonly string[]): void {
    if (ids.length === 0) return;
    const kept = new Set(ids);
    const left = this.list.filter((ended) => !kept.has(ended.id));
    if (left.length === this.list.length) return;
    this.list = left;
    this.save();
  }

  private static load(file: string): LineEnded[] {
    try {
      const rows = z.array(z.unknown()).parse(JSON.parse(readFileSync(file, "utf8")));
      return rows.flatMap((row) => {
        const ended = endedSchema.safeParse(row);
        return ended.success ? [ended.data] : [];
      });
    } catch {
      return [];
    }
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      const temporary = `${this.file}.new`;
      writeFileSync(temporary, JSON.stringify(this.list), { mode: 0o600 });
      renameSync(temporary, this.file);
    } catch {
      // Kept in memory; the next change to the list saves it again.
    }
  }
}

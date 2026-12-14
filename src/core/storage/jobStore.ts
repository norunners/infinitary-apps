import { z } from "zod";
import type { JobRow, JobRowStore } from "../session/conversationRules";
import type { AppDatabase } from "./db";

/**
 * The home's job rows (`jobs`, R2; `JobRowStore`): a row from a background
 * job's start, or from when a Claude client first named its background
 * task, until its owner's lane holds its end. The app's quit marks each
 * row it kills and leaves it, so rows left at boot are the honest record:
 * a marked one the quit stopped; an unmarked one was still running when
 * the app ended without its quit (a crash, a force quit), and since jobs
 * run detached, its command may have run on. The one writer of the table;
 * the live processes are the job manager's.
 */

const keptExitSchema = z.object({
  exitCode: z.number().int().nullable(),
  durationMs: z.number().nonnegative(),
  tail: z.string(),
  interrupted: z.literal("client").optional(),
  stopped: z.literal("owner").optional(),
});

type Row = {
  id: string;
  owner_id: string;
  command: string;
  started_at: number;
  stopped_by_quit: number;
  stopped_at: number | null;
  exit: string | null;
};

export class JobStore implements JobRowStore {
  constructor(private readonly db: AppDatabase) {}

  rows(): JobRow[] {
    const rows = this.db
      .prepare(
        "SELECT id, owner_id, command, started_at, stopped_by_quit, stopped_at, exit FROM jobs ORDER BY started_at",
      )
      .all() as Row[];
    return rows.map((row) => {
      const exit = row.exit === null ? undefined : keptExitSchema.safeParse(JSON.parse(row.exit));
      // A row marked before the stop time was kept reads as stopped at its start.
      const stoppedAt = row.stopped_by_quit === 1 ? (row.stopped_at ?? row.started_at) : undefined;
      return {
        id: row.id,
        ownerId: row.owner_id,
        command: row.command,
        startedAt: row.started_at,
        ...(stoppedAt !== undefined ? { stoppedAt } : {}),
        ...(exit?.success ? { exit: exit.data } : {}),
      };
    });
  }

  keep(row: JobRow): void {
    this.db
      .prepare(
        `INSERT INTO jobs (id, owner_id, command, started_at, stopped_by_quit, stopped_at, exit)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET owner_id = excluded.owner_id, command = excluded.command,
           started_at = excluded.started_at, stopped_by_quit = excluded.stopped_by_quit,
           stopped_at = excluded.stopped_at, exit = excluded.exit`,
      )
      .run(
        row.id,
        row.ownerId,
        row.command,
        row.startedAt,
        row.stoppedAt === undefined ? 0 : 1,
        row.stoppedAt ?? null,
        row.exit ? JSON.stringify(row.exit) : null,
      );
  }

  /** The quit has sent this job its kill: the next boot names it as stopped. */
  markStopped(id: string, _ownerId: string, at: number): void {
    this.db.prepare("UPDATE jobs SET stopped_by_quit = 1, stopped_at = ? WHERE id = ?").run(at, id);
  }

  forget(id: string, _ownerId: string): void {
    this.db.prepare("DELETE FROM jobs WHERE id = ?").run(id);
  }

  /** A row's change and the lane row its end becomes commit together. */
  atomically<T>(run: () => T): T {
    return this.db.transaction(run)();
  }
}

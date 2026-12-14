import {
  type BatchesView,
  type BatchHoldRow,
  batchHoldFactsOf,
  batchHoldState,
} from "@shared/batches";

/** A held batch that nothing moves, as the first mate hears it (docs/forge.md, "A held batch"). */
export type StalledBatch = {
  repoId: string;
  head: string;
  /** The checks its hold names now. */
  checks: string[];
  /** Its recorded repair as the board lists it: open and not started, or active and not working. */
  repair: { taskId: string; key: string | null; status: string; activity: string | null };
};

/**
 * Held batches that read `stalled` under the stuck rule the Batches panel
 * and Settings draw (`batchHoldState`), from the same `batches.list` answer
 * and board rows. A version counts only once it read stalled on two looks
 * in a row: a repair's crewmate between its turn's end and the wait it
 * declares, or a check the host has queued but the pass has not read yet,
 * reads stalled for a moment and moves again, and a wake about that moment
 * would spend the version's one telling on nothing.
 */
export class StalledBatches {
  /** Each project's held version that read stalled on the last look. */
  private readonly seen = new Map<string, string>();

  /** `board` is read at most once, and only while some held batch has a repair. */
  look(view: BatchesView, board: () => readonly BatchHoldRow[] | null): StalledBatch[] {
    const found: StalledBatch[] = [];
    let read: { rows: readonly BatchHoldRow[] | null } | undefined;
    const rowsOf = () => {
      read ??= { rows: board() };
      return read.rows;
    };
    const now = new Map<string, string>();
    for (const repo of view.repos) {
      const open = repo.open;
      const hold = open?.hold;
      const repair = open?.repair;
      const head = open?.head;
      if (!open || !head || !hold || !repair) continue;
      const rows = rowsOf();
      if (batchHoldState(batchHoldFactsOf(open, hold, rows)) !== "stalled") continue;
      now.set(repo.repoId, head);
      if (this.seen.get(repo.repoId) !== head) continue;
      const row = rows?.find((task) => task.id === repair.taskId);
      found.push({
        repoId: repo.repoId,
        head,
        checks: hold.checks,
        repair: {
          taskId: repair.taskId,
          key: repair.key,
          status: row?.status ?? "open",
          activity: row?.activity ?? null,
        },
      });
    }
    this.seen.clear();
    for (const [repoId, head] of now) this.seen.set(repoId, head);
    return found;
  }
}

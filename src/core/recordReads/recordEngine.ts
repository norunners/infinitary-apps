import { PlacedWorkScores } from "../routing/placedWork";
import { CostLimitStore } from "../storage/costLimitStore";
import type { AppDatabase } from "../storage/db";
import { WARM_TABLE_COLUMNS, type WarmableTable } from "../storage/queryIndexes";
import { registerTaskSearch, selectClosedTasks, selectTasks } from "../storage/taskSelection";
import { RECORDED_USAGE_NAMES, UsageStore } from "../storage/usageStore";
import { usageWrapped } from "../storage/usageWrapped";
import type { RecordAnswer, RecordChild, RecordParent, RecordRead } from "./protocol";

/** Owns the reader's scoring state and one committed work snapshot per incoming batch. */
export class RecordReadEngine {
  private readonly scores: PlacedWorkScores;
  private prices: Record<string, number> = {};
  private readonly observations = new Map<string, string>();
  private readonly usage: UsageStore;
  private readonly costLimits: CostLimitStore;

  constructor(private readonly db: AppDatabase) {
    registerTaskSearch(db);
    this.usage = new UsageStore(db, { folds: false });
    this.costLimits = new CostLimitStore(db);
    this.scores = new PlacedWorkScores(db, {
      getAllowancePrices: () => ({ ...this.prices }),
      setAllowancePrices: (next) => {
        this.prices = next;
      },
    });
  }

  batch(reads: Extract<RecordParent, { type: "batch" }>["reads"]): RecordChild[] {
    try {
      return this.db.transaction(() => {
        for (const { request } of reads) {
          if (request.kind !== "placed") continue;
          this.prices = { ...request.input.prices, ...this.prices };
          for (const observation of request.input.observations) {
            // Callers replay current readings so a restarted reader can seed itself.
            // Equal replays must not repeat learning's usage queries per start.
            const value = JSON.stringify(observation.snapshot);
            if (this.observations.get(observation.source) === value) continue;
            this.scores.observe(observation.source, observation.snapshot);
            this.observations.set(observation.source, value);
          }
        }
        const placed = reads.find(
          (read) => read.request.kind === "placed" && read.request.input.rows.length > 0,
        );
        const data =
          placed?.request.kind === "placed"
            ? this.scores.data(placed.request.input.now)
            : undefined;
        return reads.map(({ id, request }): RecordChild => {
          try {
            return { type: "answer", id, answer: this.answer(request, data) };
          } catch (error) {
            return { type: "error", id, message: String(error) };
          }
        });
      })();
    } catch (error) {
      return reads.map(({ id }): RecordChild => ({ type: "error", id, message: String(error) }));
    }
  }

  private answer(
    request: RecordRead,
    data: ReturnType<PlacedWorkScores["data"]> | undefined,
  ): RecordAnswer {
    switch (request.kind) {
      case "tasks":
        return selectTasks(this.db, request.input);
      case "closed":
        return selectClosedTasks(this.db, request.input);
      case "placed":
        return {
          data: data
            ? this.scores.preparedCharges(request.input.rows, data, request.input.source)
            : { work: [], samples: [], charges: {} },
          prices: this.prices,
        };
      case "usageSummary":
        return this.usage.summary(request.input.query, {
          now: request.input.now,
          names: RECORDED_USAGE_NAMES,
        });
      case "usageTasks":
        return this.usage.tasks(request.input.query, { now: request.input.now });
      case "usageTaskCosts":
        return this.usage.taskCosts(request.input.query, { now: request.input.now });
      case "usageWrapped":
        return usageWrapped(this.usage, request.input.query, {
          now: request.input.now,
          names: RECORDED_USAGE_NAMES,
        });
      case "costLimitRecent":
        return this.costLimits.recent(request.input.limitUsd, request.input.since);
      case "warmTable":
        return warmTableChunk(
          this.db,
          request.input.table,
          request.input.afterRowid,
          request.input.limit,
        );
    }
  }
}

/**
 * Reads one rowid-bounded slice of `table` (including its payload column when
 * indexed expressions decode JSON) so the OS page cache holds the table before
 * the main connection runs `CREATE INDEX` (INF-9443, INF-9464).
 */
function warmTableChunk(
  db: AppDatabase,
  table: WarmableTable,
  afterRowid: number,
  limit: number,
): { nextRowid: number | null } {
  const column = WARM_TABLE_COLUMNS[table];
  if (!column) return { nextRowid: null };
  // i18n-exempt: SQL, never shown to a person
  const sql =
    column === "rowid"
      ? `SELECT MAX(rowid) AS nextRowid FROM (
           SELECT rowid FROM ${table} WHERE rowid > ? ORDER BY rowid LIMIT ?
         )`
      : `SELECT MAX(rowid) AS nextRowid, SUM(length(${column})) AS warmed FROM (
           SELECT rowid, ${column} FROM ${table} WHERE rowid > ? ORDER BY rowid LIMIT ?
         )`;
  const row = db.prepare(sql).get(afterRowid, limit) as { nextRowid: number | null } | undefined;
  return { nextRowid: row?.nextRowid ?? null };
}

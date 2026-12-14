import type { AppDatabase } from "./db";

/**
 * A finished task's time, kept (docs/task-record.md): one row per task and
 * lane, written at each close from the read the Timeline tab draws. Empty on
 * every existing install: a task closed before it keeps no row.
 * `TaskService` is the only writer; `v_task_time_v1` reads it. Dropping the
 * published views first (docs/ui-plugins.md), then the table, reverses it
 * (docs/saved-data-compatibility.md).
 */
export function addTaskTimeTotals(db: AppDatabase): void {
  // i18n-exempt: SQL, never shown
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_time_totals (
      task_id TEXT NOT NULL,
      lane TEXT NOT NULL,
      total_ms INTEGER NOT NULL,
      from_at INTEGER NOT NULL,
      to_at INTEGER NOT NULL,
      PRIMARY KEY (task_id, lane)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS task_time_totals_to ON task_time_totals (to_at);
  `);
}

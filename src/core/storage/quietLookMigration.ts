import { addColumn } from "./addColumn";
import type { AppDatabase } from "./db";

/**
 * What the quiet look reads (docs/report-sort.md, "The quiet look"): per
 * recorded request, the lifetime of its newest prompt cache write, when the
 * home heard it begin, and the lane row of the look whose turn made it. Null
 * on every earlier row, which no look reads as warm. `UsageStore` is the
 * only writer; dropping the three columns reverses it
 * (docs/saved-data-compatibility.md).
 */
export function addQuietLookFacts(db: AppDatabase): void {
  addColumn(db, "usage_events", "cache_lifetime", "TEXT");
  addColumn(db, "usage_events", "request_started_at", "INTEGER");
  addColumn(db, "usage_events", "quiet_look", "INTEGER");
}

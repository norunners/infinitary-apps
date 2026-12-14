import { RUN_EVENT } from "./runTasks";
import { STOP_LINE } from "./taskStopLine";

/** Every note `savedOriginOf` or `savedRunOf` (taskOrigin.ts) answers for. */
// i18n-exempt: SQL, never shown to a person
const ORIGIN_LINE = `(${RUN_EVENT}) OR (kind = 'note'
  AND CASE WHEN json_valid(data_json) THEN json_type(data_json, '$.origin') = 'object' END)`;

// One predicate for the compaction reads and their partial index. Keep
// provenance and replay journals out of the candidate index altogether,
// rather than re-reading their payloads on every over-cap timeline write.
// Keep out the lines a once-per-stay guard reads back too: a card's raised
// line (`cardRaisedAt`) and a line that stopped or started the task
// (`latestStopLine`). Past about 500 lines compaction never folds, every
// other line is folded in the write that adds it, so a folded guard line
// read as never written: the standing-still card came back every minute and
// the captain's stop was lost (#1110). STOP_LINE is NULL for a note or
// status line with no valid data, hence the coalesce: such a line still folds.
// Keep out the note that saved where the task's work came from
// (`savedOriginOf`) and every note naming the automation run it came from
// (`savedRunOf`): written once, near the start, they would fold first, and a
// long task of an automation's run would then serve no rule, so its report's
// notes would be refused and the run's history would lose it (INF-12513).
// Concerned events are excluded separately: another table owns that fact.
export const COMPACTION_CANDIDATE = `kind NOT IN ('decided', 'steered', 'interrupted', 'report', 'card_resolved', 'briefed', 'card_raised')
  AND CASE WHEN json_valid(data_json) THEN coalesce(json_extract(data_json, '$.journal'), 0) ELSE 0 END != 1
  AND coalesce((${STOP_LINE}), 0) = 0
  AND coalesce((${ORIGIN_LINE}), 0) = 0`;

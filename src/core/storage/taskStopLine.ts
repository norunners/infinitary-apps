/**
 * A line that stopped or started a task (`TaskEventStore.latestStopLine`).
 * The `task_events_stop_line` index repeats this text as its filter, and
 * SQLite uses a partial index only for a query holding that same term.
 * Compaction's candidate predicate leaves these lines out with the same
 * text, so the captain's stop is never folded away (#1110). It lives apart
 * from the event store because that store imports the compaction predicate.
 */
// i18n-exempt: SQL, never shown to a person
export const STOP_LINE = `kind IN ('note', 'status') AND CASE WHEN json_valid(data_json) THEN
  json_type(data_json, '$.backlog') IS NOT NULL
  OR json_type(data_json, '$.startPolicy') IS NOT NULL
  OR json_type(data_json, '$.changes.startPolicy') IS NOT NULL
  OR json_type(data_json, '$.captainStop') IS NOT NULL
END`;

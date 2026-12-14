/**
 * The walks ledger of the statement check (statementCheck.ts; docs/testing.md,
 * "The statement check"). It only shrinks: an entry leaves when its walk is
 * fixed, and the check fails while a ledgered statement no longer makes the
 * walks written here. A new entry is a move its pull request explains, as a
 * moved replay number is.
 */

/**
 * Tables that do not grow with the saved record, each with the code that
 * keeps them small. Every other table grows, a new one included.
 */
export const BOUNDED_TABLES: Record<string, string> = {
  schema_migrations: "one row per migration this build knows",
  activity_events: "ActivityStore.record keeps the newest RETAINED lines",
  quota_snapshots: "QuotaSnapshotStore.record keeps the newest QUOTA_SNAPSHOTS_KEPT",
  inbox: "InboxStore.ack deletes each delivered row; only waiting deliveries stay",
  inbox_acks: "InboxStore.ack deletes the acknowledgements older than INBOX_DEDUPE_WINDOW_MS",
  schedule_runs:
    "ScheduleStore.trim keeps each schedule's settled runs to 30 days and RUN_RETENTION_CAP",
  ask_thread_carries:
    "filled once by its migration with the messages open at the update to one thread per message; nothing adds a row after",
  card_drafts:
    "rows only for open cards: its triggers delete a card's rows when the card is resolved or removed",
};

/**
 * Code whose statements run once per saved record, never again as it grows:
 * `path function`, as the call stack names it. A statement prepared under
 * one of these is not planned.
 */
export const ONE_TIME_CALLERS: Record<string, string> = {
  "src/core/storage/db.ts migrate": "each migration runs once, when the record reaches its version",
  "src/core/storage/cardMigrations.ts addAskFileReceipts":
    "runs once, inside the migration that adds card_messages.files_json, which a test also calls alone",
  "src/core/storage/planChainTicks.ts stampPlanChainTicks":
    "runs once, as the migration that carries plan chains saved before the careful review ticks, which a test also calls alone",
  "src/core/storage/knowledgeStore.ts migrate":
    "each knowledge migration runs once, when the collection reaches its version",
  "src/core/folderMove/rewrite.ts rewriteDatabases":
    "the one-time folder move rewrites and counts every table of its staged copy",
  "src/core/folderMove/taskFolders.ts repairMovedTaskFolders":
    "runs at an open only after a folder move, and rewrites nothing once the rows name the new folder",
  "src/core/tasks/taskArchive.ts TaskArchive.purge": "the D-13 purge deletes every task at once",
  "src/core/homeMove/handOver.ts handOverWork":
    "runs once per move, when a first mate arrives over a computer's work service and takes its tasks over",
  "src/core/knowledge/directions.ts StandingDirections.carry":
    "carries the older record's standing directions into the knowledge collection once, then removes the old tables",
};

/**
 * Statements allowed to walk or sort a growing table, keyed by their text
 * with whitespace collapsed: the walks their plan makes, in plan order, and
 * why the walk is acceptable.
 */
export const WALKS: Record<string, { walks: string[]; reason: string }> = {
  "SELECT COUNT(*) AS n FROM changes WHERE json_extract(receipt_json, '$.outcome') = 'merged' AND (@from IS NULL OR COALESCE(json_extract(receipt_json, '$.at'), updated_at) >= @from)":
    {
      walks: ["SCAN changes"],
      reason:
        "Usage's Wrapped counts merged changes when Wrapped opens and every ten minutes while it is open: one row per change, and the merge's date lives only in the receipt",
    },
  "WITH gaps AS ( SELECT provider, model, at - LAG(at) OVER (PARTITION BY task_id ORDER BY at, id) AS gap FROM usage_events WHERE @from IS NULL OR at >= @from ) SELECT provider, model, SUM(MIN(gap, @cap)) AS ms FROM gaps WHERE gap IS NOT NULL GROUP BY provider, model":
    {
      walks: ["SCAN usage_events USING INDEX usage_events_task", "USE TEMP B-TREE FOR GROUP BY"],
      reason:
        "Usage's Wrapped crew time, read in the record process when Wrapped opens and every ten minutes while it is open: the time between a task's responses is in no daily total, so it reads each ledger record of the period once, in the task index's order",
    },
  "SELECT MAX(n) AS peak FROM ( SELECT COUNT(DISTINCT e.task_id) AS n FROM usage_events e JOIN tasks t ON t.id = e.task_id WHERE e.task_id <> @firstmate AND (@from IS NULL OR e.at >= @from) GROUP BY e.at / CAST(@window AS INTEGER) )":
    {
      walks: [
        "SCAN e USING COVERING INDEX usage_events_task",
        "USE TEMP B-TREE FOR GROUP BY",
        "USE TEMP B-TREE FOR count(DISTINCT)",
      ],
      reason:
        "Usage's Wrapped peak crew, read in the record process when Wrapped opens and every ten minutes while it is open: which tasks answered in the same five minutes is in no daily total, so it reads each ledger record of the period once from the covering index",
    },
  "WITH RECURSIVE facts AS ( SELECT t.id, t.parent_id, t.project_id, p.name AS project, t.status, t.kind AS task_kind, t.assignee, t.started_at, t.closed_at, CASE WHEN json_extract(c.value_json, '$.deliverable') = 'operation' THEN 'operation' ELSE json_extract(r.value_json, '$.kind') END AS work_kind FROM tasks t LEFT JOIN projects p ON p.id = t.project_id LEFT JOIN task_contracts c ON c.task_id = t.id LEFT JOIN task_routing_requests r ON r.task_id = t.id ), reviewing(id) AS ( SELECT id FROM facts WHERE work_kind = 'review' UNION SELECT f.id FROM facts f JOIN reviewing ON f.parent_id = reviewing.id ), finished AS ( SELECT * FROM facts WHERE status = 'done' AND task_kind <> 'operation' AND assignee IS NOT NULL AND started_at IS NOT NULL AND closed_at IS NOT NULL AND (@reach IS NULL OR closed_at >= @reach) AND id NOT IN (SELECT id FROM reviewing) ), counted(id, owner) AS ( SELECT id, id FROM finished UNION SELECT f.id, counted.owner FROM facts f JOIN counted ON f.parent_id = counted.id WHERE counted.id <> counted.owner OR f.work_kind = 'review' ), spent AS ( SELECT counted.owner, SUM(d.counted) AS counted, SUM(d.input + d.output + d.cache_read + d.cache_write) AS tokens, SUM(d.cost) AS cost FROM counted JOIN usage_days d ON d.task_id = counted.id GROUP BY counted.owner ) SELECT finished.closed_at, finished.project_id, finished.project, finished.work_kind, spent.counted, spent.tokens, spent.cost FROM finished LEFT JOIN spent ON spent.owner = finished.id ORDER BY finished.closed_at, finished.id":
    {
      walks: ["SCAN t", "USE TEMP B-TREE FOR GROUP BY", "USE TEMP B-TREE FOR ORDER BY"],
      reason:
        "Usage's Cost per task, read when the captain opens Settings, Usage: it walks the tasks once to find reviews and what sits under them, a kind only the saved shape holds, and sums the daily totals, never every ledger record (usageDays.ts)",
    },
  "WITH placed AS ( SELECT d.*, CASE WHEN d.task_id = @firstmate THEN 'firstmate' WHEN t.id IS NOT NULL THEN 'task' ELSE 'other' END AS kind, t.id AS known_task FROM usage_days d LEFT JOIN tasks t ON t.id = d.task_id WHERE @since IS NULL OR d.day >= @since ) SELECT day, provider, model, model_source, cost_source, kind, known_task AS task_id, COALESCE(SUM(records), 0) AS records, COALESCE(SUM(counted), 0) AS counted, COALESCE(SUM(reported_input), 0) AS reported_input, COALESCE(SUM(reported_output), 0) AS reported_output, COALESCE(SUM(reported_cache_read), 0) AS reported_cache_read, COALESCE(SUM(reported_cache_write), 0) AS reported_cache_write, COALESCE(SUM(input), 0) AS input, COALESCE(SUM(output), 0) AS output, COALESCE(SUM(cache_read), 0) AS cache_read, COALESCE(SUM(cache_write), 0) AS cache_write, SUM(cost) AS cost, COALESCE(SUM(priced), 0) AS priced, SUM(cost_input) AS cost_input, SUM(cost_output) AS cost_output, SUM(cost_cache_read) AS cost_cache_read, SUM(cost_cache_write) AS cost_cache_write, COALESCE(SUM(split), 0) AS split, COALESCE(SUM(cost_reported_input), 0) AS cost_reported_input, COALESCE(SUM(cost_reported_output), 0) AS cost_reported_output, COALESCE(SUM(cost_reported_cache_read), 0) AS cost_reported_cache_read, COALESCE(SUM(cost_reported_cache_write), 0) AS cost_reported_cache_write FROM placed WHERE @scope = 'all' OR kind = @scope GROUP BY day, provider, model, model_source, cost_source, kind, known_task":
    {
      walks: ["SCAN d USING INDEX usage_days_day", "USE TEMP B-TREE FOR GROUP BY"],
      reason:
        "the usage totals, read when the captain opens Settings, Usage: one row per day, task and model, never every ledger record (usageDays.ts)",
    },
  "SELECT task_id, provider, model, COALESCE(SUM(records), 0) AS records, COALESCE(SUM(counted), 0) AS counted, COALESCE(SUM(reported_input), 0) AS reported_input, COALESCE(SUM(reported_output), 0) AS reported_output, COALESCE(SUM(reported_cache_read), 0) AS reported_cache_read, COALESCE(SUM(reported_cache_write), 0) AS reported_cache_write, COALESCE(SUM(input), 0) AS input, COALESCE(SUM(output), 0) AS output, COALESCE(SUM(cache_read), 0) AS cache_read, COALESCE(SUM(cache_write), 0) AS cache_write, SUM(cost) AS cost, COALESCE(SUM(priced), 0) AS priced, SUM(cost_input) AS cost_input, SUM(cost_output) AS cost_output, SUM(cost_cache_read) AS cost_cache_read, SUM(cost_cache_write) AS cost_cache_write, COALESCE(SUM(split), 0) AS split, COALESCE(SUM(cost_reported_input), 0) AS cost_reported_input, COALESCE(SUM(cost_reported_output), 0) AS cost_reported_output, COALESCE(SUM(cost_reported_cache_read), 0) AS cost_reported_cache_read, COALESCE(SUM(cost_reported_cache_write), 0) AS cost_reported_cache_write, MAX(last_at) AS last_at, MIN(first_at) AS first_at, CASE WHEN SUM(model_source IS NULL) > 0 THEN 'historical' WHEN SUM(model_source = 'requested') > 0 THEN 'requested' ELSE 'served' END AS attribution FROM usage_days GROUP BY task_id, provider, model ORDER BY task_id, provider, model":
    {
      walks: ["SCAN usage_days USING INDEX usage_days_key"],
      reason:
        "the usage totals' per-model rows, read by Observe and Settings, Usage: one row per day, task and model (usageDays.ts)",
    },
  "WITH recorded AS ( SELECT d.* FROM usage_days d JOIN tasks t ON t.id = d.task_id WHERE d.task_id <> @firstmate AND (@since IS NULL OR d.day >= @since) ) SELECT COUNT(DISTINCT task_id) AS matching FROM recorded":
    {
      walks: ["SCAN d USING COVERING INDEX usage_days_key"],
      reason:
        "the usage totals' per-task count, read when the captain opens Settings, Usage: one row per day, task and model (usageDays.ts)",
    },
  "WITH recorded AS ( SELECT d.* FROM usage_days d JOIN tasks t ON t.id = d.task_id WHERE d.task_id <> @firstmate AND (@since IS NULL OR d.day >= @since) ), summed AS ( SELECT task_id, COALESCE(SUM(records), 0) AS records, COALESCE(SUM(counted), 0) AS counted, COALESCE(SUM(reported_input), 0) AS reported_input, COALESCE(SUM(reported_output), 0) AS reported_output, COALESCE(SUM(reported_cache_read), 0) AS reported_cache_read, COALESCE(SUM(reported_cache_write), 0) AS reported_cache_write, COALESCE(SUM(input), 0) AS input, COALESCE(SUM(output), 0) AS output, COALESCE(SUM(cache_read), 0) AS cache_read, COALESCE(SUM(cache_write), 0) AS cache_write, SUM(cost) AS cost, COALESCE(SUM(priced), 0) AS priced, SUM(cost_input) AS cost_input, SUM(cost_output) AS cost_output, SUM(cost_cache_read) AS cost_cache_read, SUM(cost_cache_write) AS cost_cache_write, COALESCE(SUM(split), 0) AS split, COALESCE(SUM(cost_reported_input), 0) AS cost_reported_input, COALESCE(SUM(cost_reported_output), 0) AS cost_reported_output, COALESCE(SUM(cost_reported_cache_read), 0) AS cost_reported_cache_read, COALESCE(SUM(cost_reported_cache_write), 0) AS cost_reported_cache_write FROM recorded GROUP BY task_id ) SELECT summed.*, t.key, t.title, t.created_at, p.name AS project FROM summed JOIN tasks t ON t.id = summed.task_id LEFT JOIN projects p ON p.id = t.project_id ORDER BY t.created_at DESC, t.id DESC LIMIT @limit":
    {
      walks: ["SCAN d USING INDEX usage_days_key", "USE TEMP B-TREE FOR ORDER BY"],
      reason:
        "the usage totals' per-task rows, read when the captain opens Settings, Usage: one row per day, task and model (usageDays.ts)",
    },
  "WITH recorded AS ( SELECT d.* FROM usage_days d JOIN tasks t ON t.id = d.task_id WHERE d.task_id <> @firstmate AND (@since IS NULL OR d.day >= @since) ), summed AS ( SELECT task_id, COALESCE(SUM(records), 0) AS records, COALESCE(SUM(counted), 0) AS counted, COALESCE(SUM(reported_input), 0) AS reported_input, COALESCE(SUM(reported_output), 0) AS reported_output, COALESCE(SUM(reported_cache_read), 0) AS reported_cache_read, COALESCE(SUM(reported_cache_write), 0) AS reported_cache_write, COALESCE(SUM(input), 0) AS input, COALESCE(SUM(output), 0) AS output, COALESCE(SUM(cache_read), 0) AS cache_read, COALESCE(SUM(cache_write), 0) AS cache_write, SUM(cost) AS cost, COALESCE(SUM(priced), 0) AS priced, SUM(cost_input) AS cost_input, SUM(cost_output) AS cost_output, SUM(cost_cache_read) AS cost_cache_read, SUM(cost_cache_write) AS cost_cache_write, COALESCE(SUM(split), 0) AS split, COALESCE(SUM(cost_reported_input), 0) AS cost_reported_input, COALESCE(SUM(cost_reported_output), 0) AS cost_reported_output, COALESCE(SUM(cost_reported_cache_read), 0) AS cost_reported_cache_read, COALESCE(SUM(cost_reported_cache_write), 0) AS cost_reported_cache_write FROM recorded GROUP BY task_id ) SELECT summed.*, t.key, t.title, t.created_at, p.name AS project FROM summed JOIN tasks t ON t.id = summed.task_id LEFT JOIN projects p ON p.id = t.project_id ORDER BY summed.cost DESC, t.created_at DESC, t.id DESC LIMIT @limit":
    {
      walks: ["SCAN d USING INDEX usage_days_key", "USE TEMP B-TREE FOR ORDER BY"],
      reason:
        "the usage totals' per-task cost order sorts matching daily aggregates before the page limit, one row per day, task and model (usageDays.ts)",
    },
  "SELECT DISTINCT extension_id FROM plugin_kv ORDER BY extension_id": {
    walks: ["SCAN plugin_kv USING COVERING INDEX sqlite_autoindex_plugin_kv_1"],
    reason: "one row per key a personal panel saves, read when the panels' data is listed",
  },
  "SELECT * FROM plugins WHERE installed_at IS NOT NULL ORDER BY id": {
    walks: ["SCAN plugins USING INDEX sqlite_autoindex_plugins_1"],
    reason: "one row per personal panel the captain installs",
  },
  "SELECT * FROM plugins WHERE pending_json IS NOT NULL ORDER BY id": {
    walks: ["SCAN plugins USING INDEX sqlite_autoindex_plugins_1"],
    reason: "one row per personal panel the captain installs",
  },
  "SELECT account_id, window_id, status, utilization, resets_at, overage_status, overage_reason, using_overage, at FROM pushed_quota":
    {
      walks: ["SCAN pushed_quota"],
      reason: "one row per account and allowance window",
    },
  "SELECT id FROM captain_asks ORDER BY at DESC, rowid DESC LIMIT 1": {
    walks: ["SCAN captain_asks USING INDEX captain_asks_at"],
    reason: "reads the newest message through captain_asks_at and stops at its LIMIT",
  },
  "SELECT * FROM captain_asks ORDER BY at DESC, rowid DESC LIMIT ?": {
    walks: ["SCAN captain_asks USING INDEX captain_asks_at"],
    reason:
      "reads the newest FIRSTMATE_ASK_LOOKBACK messages through captain_asks_at and stops at its LIMIT (AskStore.latestForFirstmate)",
  },
  "SELECT * FROM captain_asks ORDER BY at, rowid": {
    walks: ["SCAN captain_asks USING INDEX captain_asks_at"],
    reason: "every message, oldest first, for tests and the offline scripts (AskStore.list)",
  },
  "SELECT namespace FROM card_capture_epochs ORDER BY capture_version LIMIT 1": {
    walks: ["SCAN card_capture_epochs"],
    reason: "one row per capture version the installation ran, read once at start",
  },
  "SELECT 1 FROM cards LIMIT 1": {
    walks: ["SCAN cards USING COVERING INDEX cards_resolved_at"],
    reason: "reads one row and stops at its LIMIT (CardStore.hasHistory)",
  },
  "SELECT * FROM changes ORDER BY created_at, id": {
    walks: ["SCAN changes", "USE TEMP B-TREE FOR ORDER BY"],
    reason: "every change, for the task export and import (ChangeStore.list)",
  },
  "SELECT * FROM change_versions ORDER BY change_id, seq": {
    walks: ["SCAN change_versions USING INDEX sqlite_autoindex_change_versions_1"],
    reason: "every change version, for the task export and import (ChangeStore.list)",
  },
  "SELECT id, owner_id, command, started_at, stopped_by_quit, stopped_at, exit FROM jobs ORDER BY started_at":
    {
      walks: ["SCAN jobs", "USE TEMP B-TREE FOR ORDER BY"],
      reason:
        "the job rows a previous process left, read once at start; each row goes once its end is told (JobEnds.recover)",
    },
  "SELECT d.id, d.scope, d.text, d.origin, d.revision, d.retired, d.created_at AS createdAt, d.updated_at AS updatedAt, h.revision AS marked, h.heard AS heard, u.task_id AS untilTask, u.task_key AS untilKey FROM directions d LEFT JOIN direction_heard h ON h.id = d.id AND h.revision = d.revision LEFT JOIN direction_until u ON u.id = d.id AND u.revision = d.revision ORDER BY d.created_at, d.id":
    {
      walks: ["SCAN d USING INDEX sqlite_autoindex_directions_1", "USE TEMP B-TREE FOR ORDER BY"],
      reason: "one row per standing direction the captain keeps",
    },
  "SELECT * FROM projects ORDER BY created_at, id": {
    walks: ["SCAN projects", "USE TEMP B-TREE FOR ORDER BY"],
    reason: "one row per project the captain adds",
  },
  "SELECT key FROM projects": {
    walks: ["SCAN projects USING COVERING INDEX sqlite_autoindex_projects_2"],
    reason: "one row per project the captain adds",
  },
  "SELECT p.name, p.archived_at, q.name AS combined FROM projects p LEFT JOIN projects q ON q.id = p.combined_into WHERE UPPER(p.key) = ?":
    {
      walks: ["SCAN p"],
      reason: "one row per project the captain adds",
    },
  "SELECT * FROM schedules ORDER BY created_at": {
    walks: ["SCAN schedules", "USE TEMP B-TREE FOR ORDER BY"],
    reason: "one row per schedule the captain sets",
  },
  "SELECT * FROM task_delivery_evidence": {
    walks: ["SCAN task_delivery_evidence"],
    reason:
      "reads a saved database's delivery evidence once, for the offline scripts that read a saved record",
  },
  "SELECT * FROM task_permissions": {
    walks: ["SCAN task_permissions"],
    reason:
      "reads a saved database's permissions once, for the offline scripts that read a saved record",
  },
  "SELECT event_id, task_id, relation, via FROM task_event_concerns ORDER BY event_id, task_id": {
    walks: ["SCAN task_event_concerns USING INDEX sqlite_autoindex_task_event_concerns_1"],
    reason: "every concern row, for the task export (TaskEventStore.listAllConcerns)",
  },
  "SELECT e.*, CASE WHEN json_type(parent_program.value_json, '$.program') = 'object' THEN t.parent_id WHEN json_type(own_program.value_json, '$.program') = 'object' THEN t.id END AS program_id FROM task_events e CROSS JOIN tasks t ON t.id = e.task_id LEFT JOIN task_programs parent_program ON parent_program.task_id = t.parent_id LEFT JOIN task_programs own_program ON own_program.task_id = t.id WHERE e.feed = 1 ORDER BY e.at DESC, e.id DESC":
    {
      walks: ["SCAN e USING INDEX task_events_feed"],
      reason:
        "walks the feed-worthy events newest first through the partial task_events_feed index and stops once it holds the feed's groups; it runs only when the kept view goes stale, and later reads fold in only the events written since (feedProjection.ts, INF-2971)",
    },
  "SELECT * FROM cards WHERE ended_json IS NOT NULL ORDER BY created_at": {
    walks: ["SCAN cards USING INDEX cards_ended"],
    reason:
      "walks only the partial cards_ended index, which holds the cards ended while the captain had seen them and not yet closed; read once at start (EndedCards.restore, INF-3071)",
  },
  "SELECT * FROM cards WHERE put_off_json IS NOT NULL ORDER BY created_at": {
    walks: ["SCAN cards USING INDEX cards_put_off"],
    reason:
      "walks only the partial cards_put_off index, which holds the closed cards the captain put off until a task's close, a time, an event or their word; read when a put-off's rule runs, the captain raises one, a task closes, a task's witnesses are gathered, or once a next-move pass that has a part to read (PutOffs, INF-3846 piece 3)",
  },
  "SELECT task_id FROM task_execution WHERE json_extract(placement_json, '$.reservation') = 'pending'":
    {
      walks: ["SCAN task_execution USING INDEX task_execution_pending_placement"],
      reason:
        "walks only the partial task_execution_pending_placement index, which holds the pending placements",
    },
  "SELECT p.task_id FROM task_permissions p WHERE p.captain_action_json IS NOT NULL AND EXISTS ( SELECT 1 FROM json_each( CASE WHEN json_valid(p.captain_action_json) THEN p.captain_action_json ELSE '{}' END, '$.requirements' ) r WHERE json_extract(r.value, '$.source') = ? OR json_extract(r.value, '$.action.sharedId') IN (SELECT value FROM json_each(?)) )":
    {
      walks: ["SCAN p USING INDEX task_permissions_captain_action"],
      reason:
        "walks only the partial task_permissions_captain_action index, which holds the tasks filed for a required action (67 of 7,847 on the captain's record), and returns only those naming this source or shared action; read when a merged close or a card activates its required actions (TaskDeliveries.activateRequiredActions, INF-4224)",
    },
  "SELECT * FROM task_links ORDER BY created_at, from_id, to_id": {
    walks: ["SCAN task_links", "USE TEMP B-TREE FOR ORDER BY"],
    reason:
      "every link, for a builder that resolves them in one pass (TaskService.graph.allLinks); links grow with tasks, so the scale check counts it",
  },
  "SELECT task_id, kind, ref FROM task_references": {
    walks: ["SCAN task_references"],
    reason:
      "reads a saved database's references once, for the offline scripts that read a saved record",
  },
  "SELECT * FROM task_policies": {
    walks: ["SCAN task_policies"],
    reason:
      "reads a saved database's policies once, for the offline scripts that read a saved record",
  },
  "UPDATE tasks SET activity = 'interrupted', updated_at = ? WHERE status = 'active' AND activity IN ('running', 'starting') AND id NOT IN (SELECT task_id FROM task_execution WHERE device_id IS NOT NULL)":
    {
      walks: ["SCAN task_execution"],
      reason: "marks the work a previous process left running, once at start",
    },
  "SELECT * FROM task_records": {
    walks: ["SCAN t"],
    reason: "the whole task list (TaskService.list), whose many readers the scale check counts",
  },
  "SELECT * FROM tasks": {
    walks: ["SCAN tasks"],
    reason: "the whole task list (TaskService.list), whose many readers the scale check counts",
  },
  "SELECT COUNT(*) AS n FROM tasks WHERE key IS NULL OR project_id IS NULL OR updated_at IS NULL": {
    walks: ["SCAN tasks USING INDEX tasks_missing_invariants"],
    reason:
      "the boot check of the record's invariants, once at start; its partial index holds only the rows that break one",
  },
  "SELECT id, status FROM tasks WHERE typeof(status) = 'text'": {
    walks: ["SCAN tasks USING COVERING INDEX tasks_status_reads"],
    reason:
      "the task protocol's status of every task, once at start (TaskProtocol), read from the narrow covering index, never the rows",
  },
  "SELECT id FROM tasks WHERE workspace_state = 'present'": {
    walks: ["SCAN tasks USING INDEX tasks_workspace_present"],
    reason:
      "the fleet hygiene pass's tasks still holding a working copy; its partial index holds only those rows",
  },
  "SELECT id, name, path, setup_kind, kind, origin, forge_kind, forge_host, delivery, autonomy, rigor, runs_on, placement_requirements_json, scope, contribution_json, batch_json, no_checks_json, batch_gap_minutes, contributor_disclosure, file_settings_json, review_gate_json, decision_cards, working_branch FROM repos ORDER BY added_at":
    {
      walks: ["SCAN repos", "USE TEMP B-TREE FOR ORDER BY"],
      reason: "one row per project the captain adds",
    },
  "SELECT 1 FROM repos WHERE kind != 'personal' LIMIT 1": {
    walks: ["SCAN repos"],
    reason:
      "stops at its first row: the personal workspace is at most one row before it, and repos holds one row per project the captain adds",
  },
  "SELECT t.*, (SELECT COUNT(*) FROM task_tags x WHERE x.tag_id = t.id AND x.state = 'on') AS carried FROM project_tags t":
    {
      walks: ["SCAN t"],
      reason:
        "every project's tags with how many tasks carry each (ProjectTagStore.views): one row per tag the captain adds, each count read from the task_tags_tag index alone, which holds each row's state",
    },
  "SELECT 1 FROM task_tags LIMIT 1": {
    walks: ["SCAN task_tags USING COVERING INDEX task_tags_tag"],
    reason:
      "reads one row and stops at its LIMIT, until a first tag is carried (TaskTagStore.viewsOf); nothing asks again after one is",
  },
  "SELECT id, origin FROM repos WHERE forge_kind = 'git' OR forge_kind IS NULL": {
    walks: ["SCAN repos"],
    reason: "one row per project the captain adds",
  },
  "SELECT id, name, path, setup_kind, kind, origin, forge_kind, forge_host, delivery, autonomy, rigor, runs_on, placement_requirements_json, scope, contribution_json, batch_json, no_checks_json, batch_gap_minutes, contributor_disclosure, file_settings_json, review_gate_json, decision_cards, working_branch FROM repos WHERE origin = ? AND kind = 'project'":
    {
      walks: ["SCAN repos"],
      reason: "one row per project the captain adds",
    },
  "SELECT id, name, path, setup_kind, kind, origin, forge_kind, forge_host, delivery, autonomy, rigor, runs_on, placement_requirements_json, scope, contribution_json, batch_json, no_checks_json, batch_gap_minutes, contributor_disclosure, file_settings_json, review_gate_json, decision_cards, working_branch FROM repos WHERE name = ?":
    {
      walks: ["SCAN repos"],
      reason: "one row per project the captain adds",
    },
  "SELECT id, name, path, setup_kind, kind, origin, forge_kind, forge_host, delivery, autonomy, rigor, runs_on, placement_requirements_json, scope, contribution_json, batch_json, no_checks_json, batch_gap_minutes, contributor_disclosure, file_settings_json, review_gate_json, decision_cards, working_branch FROM repos WHERE origin = ? AND setup_kind = 'clone'":
    {
      walks: ["SCAN repos"],
      reason: "one row per project the captain adds",
    },
  "SELECT 1 FROM repos WHERE name = ?": {
    walks: ["SCAN repos"],
    reason: "one row per project the captain adds",
  },
  "SELECT task_id, tag_id FROM ( SELECT t.id AS task_id, p.id AS tag_id, t.created_at AS created_at FROM tasks t INDEXED BY tasks_created_at JOIN project_tags p ON p.project_id = t.project_id LEFT JOIN task_tags x ON x.task_id = t.id AND x.tag_id = p.id WHERE t.created_at > @since AND t.created_at >= p.created_at AND x.task_id IS NULL UNION SELECT t.id, p.id, t.created_at FROM task_tags x JOIN tasks t ON t.id = x.task_id JOIN project_tags p ON p.id = x.tag_id AND p.project_id = t.project_id WHERE x.set_by = 'decision' AND x.revision IS NULL ) WHERE task_id NOT IN (SELECT value FROM json_each(@skip)) ORDER BY created_at DESC, task_id LIMIT 1000":
    {
      walks: [
        "USE TEMP B-TREE FOR ORDER BY",
        "SCAN x USING INDEX task_tags_unjudged",
        "USE TEMP B-TREE FOR ORDER BY",
        "USE TEMP B-TREE FOR ORDER BY",
      ],
      reason:
        "automatic tagging's next task (tagWork.ts): the scan reads only the partial index of the decision model's rows waiting to be asked again, which each answer empties, and the sorts order only the rows the two halves sought",
    },
};

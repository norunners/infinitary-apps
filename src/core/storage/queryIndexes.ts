import { performance } from "node:perf_hooks";
import type { AppDatabase } from "./db";
import {
  clearPendingQueryIndexes,
  hasQueryIndex,
  indexedBy,
  markQueryIndexReady,
  setPendingQueryIndexes,
} from "./indexReadiness";
import { RUN_EVENT, RUN_NUMBER, RUN_RULE } from "./runTasks";

export { hasQueryIndex, indexedBy };

import { UNFILED_CHAIN, UNRESOLVED_SEND } from "./taskDeliveryStore";
import { COMPACTION_CANDIDATE } from "./taskEventCompaction";
import { ORIGIN_EVENT } from "./taskEventStore";
import { EVERY_STATUS, MISSING_INVARIANTS } from "./taskInvariants";
import { STOP_LINE } from "./taskStopLine";

/**
 * The tables optional query indexes span, paired with the column whose pages
 * a background pre-warm reads so a cold-disk index build does not block the
 * main thread on 4 KB page reads (INF-9443, INF-9464).
 */
export const WARM_TABLE_COLUMNS = {
  usage_events: "rowid",
  tasks: "rowid",
  task_permissions: "override_json",
  task_events: "data_json",
  task_references: "rowid",
  decisions: "rowid",
  schedule_runs: "rowid",
  task_tags: "rowid",
  captain_asks: "rowid",
  card_observations: "rowid",
  cards: "rowid",
  card_messages: "rowid",
  task_placement_requests: "value_json",
} as const;

export type WarmableTable = keyof typeof WARM_TABLE_COLUMNS;

export type QueryIndexDefinition = {
  readonly name: string;
  readonly table: WarmableTable;
  /** Canonical `CREATE INDEX <name> ON ...` statement without `IF NOT EXISTS` or trailing `;`. */
  readonly sql: string;
};

export type PendingQueryIndexes = {
  readonly create: readonly QueryIndexDefinition[];
  readonly drop: readonly string[];
};

const WARM_CHUNK_ROWS = 25_000;

const OBSOLETE_QUERY_INDEXES = ["task_contracts_issue"] as const;

/**
 * An optional query index adds no saved-data format or migration version.
 * The task ones keep a read of the live set, or of what closed this week,
 * from scanning a long record's closed rows on every crew event. The
 * event one seeks the tasks a message or a card names (`taskIdsWithRef`,
 * `latestTaskForRef`), which the open messages read before and after
 * every first mate turn, instead of walking every task event (INF-2059).
 * The rest keep a read the statement check found walking a growing table
 * from doing so (docs/testing.md, "The statement check"): the deferred
 * reference from a task to its specification, checked on each
 * specification write; the answer-delivery check's messages by state, and
 * the newest message, read around each first mate turn; recently resolved
 * cards and recent card threads, read into each turn's context; and the
 * tasks holding a computer move, which the ready sweep seeks each minute
 * instead of reading every task (docs/testing.md, "The scale check"), and
 * the tasks that start at a prerequisite's approval, which the ready list
 * seeks the same way (docs/task-graph.md, "A part that starts at approval").
 * The outside-issue index an older build made is dropped: nothing seeks a
 * task by a saved issue link any more, and an older build makes it again.
 * The permission index seeks only recorded overrides for each load round,
 * never the permission-bearing history that has no override, and the
 * unresolved-send index only the approval records holding a merge whose
 * outcome was never read back, which every merge send and the minute pass
 * read, closed tasks included (INF-5193). The unfiled-chain index holds
 * only the plans whose declared chain was neither filed nor reminded,
 * which the gate sweep's reminder seeks (`listUnfiledPlans`), never every
 * finished task by status.
 * The required-action index seeks the rows holding a required-action
 * record, which a merged close matches its own requirements against
 * instead of composing every task (INF-4224).
 * Captain-click context seeks that actor's recent events, not every
 * crewmate's progress in the same time window (INF-2284).
 * The first launch's crew facts seek a task by kind and status instead of
 * composing every task at each boot and task close (INF-2338).
 * The roster's restart read names the restart-outcome index (INDEXED BY in
 * `latestRestartObservation`), so a database this block has not reached
 * refuses that read rather than walking every note of a running task
 * (INF-2341). The origin read names the origin index the same way, so the
 * open-message walk reads a task's asks and origin notes, never the rest
 * of its history (`listOriginEvents`, INF-6434). The escalation read names
 * the escalation index, whose rows are the stronger-model moves alone: left
 * to choose, SQLite seeks every event of the task's kinds index, and the
 * open-message walk asks it of every task it reaches (`escalationRefs`).
 * The reference index seeks the tasks whose basis, retry or branch names
 * a task by its trimmed, upper-cased name, which the answer-delivery sweep
 * reads for every task a message covers (INF-2971).
 * The present-workspace index seeks the closed tasks whose working copy
 * a work computer's roster may no longer hold, read at each of its
 * contacts instead of composing every task (INF-3040).
 * The routing-model index seeks each model's newest chosen routing row,
 * which a start reads for the models that take turns (INF-3782).
 * The branch index seeks the task that saved a branch name, which a start
 * reads for each name it tries for a new task's branch.
 * The status index covers each task's close, id and status, which the
 * first mate's start reads for every task, for the task board and the
 * passes over closed tasks' files, so those reads never walk the long rows
 * of a record not yet in the system's cache; it is partial so those reads
 * alone use it (taskInvariants.ts). The
 * invariants index holds only the rows missing a key, project or update
 * time, which the start's record check counts without reading every row.
 * The conversation's read (conversationRead.ts) pages the captain's own
 * card presses by time, and seeks the message that names a line typed
 * under a card, instead of walking every observation or every message.
 * Automatic tagging seeks the tasks filed since its start mark, which it
 * moves up to the newest task whenever nothing is owed, and the
 * decision model's rows waiting to be asked again (tagWork.ts), at each
 * task filed, moved or reworded, instead of walking every task.
 * The run indexes seek the tasks one automation run started by the run
 * their notes name, and a task's run notes in order, which a rule's round
 * reads for each Build row a standing answer files, instead of building
 * every task and reading every timeline (`runTaskIds`, INF-8306 part 1).
 * The waiting-run index holds only the automation deliveries still
 * waiting, which the minute tick and each rule's due check read, and the
 * run-inbox index seeks the run a served inbox row carries, which each
 * first mate turn's end reads for every row it served (`noteDecision`).
 * Both name their index with `INDEXED BY`: without them each read walked
 * every kept run, and a run's columns sit after its long prompt, so the
 * walk read every prompt from disk (INF-11576).
 *
 * `openCheckedDatabase(..., { deferQueryIndexes: true })` leaves missing or
 * changed indexes for `schedulePendingQueryIndexes` after the core runs, so
 * a first start after an update never stalls database open scanning history
 * from disk (INF-9443, INF-9464).
 */
// i18n-exempt: SQL, never shown to a person
export const QUERY_INDEXES: readonly QueryIndexDefinition[] = [
  {
    name: "usage_events_account_at",
    table: "usage_events",
    sql: "CREATE INDEX usage_events_account_at ON usage_events (account_id, at)",
  },
  {
    name: "tasks_status",
    table: "tasks",
    sql: "CREATE INDEX tasks_status ON tasks (status)",
  },
  {
    name: "tasks_kind_status",
    table: "tasks",
    sql: "CREATE INDEX tasks_kind_status ON tasks (kind, status)",
  },
  {
    name: "task_permissions_override",
    table: "task_permissions",
    sql: "CREATE INDEX task_permissions_override ON task_permissions (override_json) WHERE override_json IS NOT NULL",
  },
  {
    name: "task_permissions_captain_action",
    table: "task_permissions",
    sql: "CREATE INDEX task_permissions_captain_action ON task_permissions (task_id) WHERE captain_action_json IS NOT NULL",
  },
  {
    name: "tasks_parent_status",
    table: "tasks",
    sql: "CREATE INDEX tasks_parent_status ON tasks (parent_id, status)",
  },
  {
    name: "tasks_closed_at",
    table: "tasks",
    sql: "CREATE INDEX tasks_closed_at ON tasks (closed_at)",
  },
  {
    name: "tasks_workspace_present",
    table: "tasks",
    sql: "CREATE INDEX tasks_workspace_present ON tasks (closed_at) WHERE workspace_state = 'present'",
  },
  {
    name: "task_events_ref",
    table: "task_events",
    sql: "CREATE INDEX task_events_ref ON task_events (kind, ref) WHERE ref IS NOT NULL",
  },
  {
    name: "task_references_name",
    table: "task_references",
    sql: "CREATE INDEX task_references_name ON task_references (kind, upper(trim(ref)))",
  },
  {
    name: "task_events_compaction",
    table: "task_events",
    sql: `CREATE INDEX task_events_compaction ON task_events (task_id, at) WHERE ${COMPACTION_CANDIDATE}`,
  },
  {
    name: "task_events_actor_at",
    table: "task_events",
    sql: "CREATE INDEX task_events_actor_at ON task_events (actor, at DESC, id DESC)",
  },
  {
    name: "decisions_sort_recent",
    table: "decisions",
    sql: "CREATE INDEX decisions_sort_recent ON decisions (kind, id DESC) WHERE kind = 'sort'",
  },
  {
    name: "decisions_chosen_task_at",
    table: "decisions",
    sql: "CREATE INDEX decisions_chosen_task_at ON decisions (kind, task_id, at DESC, id DESC) WHERE provider IS NOT NULL",
  },
  {
    name: "decisions_account_pick",
    table: "decisions",
    sql: "CREATE INDEX decisions_account_pick ON decisions (account_id, at DESC) WHERE kind = 'account'",
  },
  {
    name: "decisions_routing_model_recent",
    table: "decisions",
    sql: "CREATE INDEX decisions_routing_model_recent ON decisions (provider, model, id DESC) WHERE kind = 'routing' AND provider IS NOT NULL",
  },
  {
    name: "task_events_task_kind_at",
    table: "task_events",
    sql: "CREATE INDEX task_events_task_kind_at ON task_events (task_id, kind, at DESC, id DESC)",
  },
  {
    name: "task_events_escalated",
    table: "task_events",
    sql: "CREATE INDEX task_events_escalated ON task_events (task_id, at, id) WHERE kind = 'escalated'",
  },
  {
    name: "task_events_firstmate_action",
    table: "task_events",
    sql: "CREATE INDEX task_events_firstmate_action ON task_events (task_id, at, id) WHERE actor = 'firstmate' AND kind <> 'decided'",
  },
  {
    name: "task_events_restart_outcome",
    table: "task_events",
    sql: `CREATE INDEX task_events_restart_outcome ON task_events (task_id, at DESC, id DESC)
      WHERE kind = 'note'
      AND CASE WHEN json_valid(data_json) THEN json_type(data_json, '$.restartOutcome') END = 'object'`,
  },
  {
    name: "task_events_origin",
    table: "task_events",
    sql: `CREATE INDEX task_events_origin ON task_events (task_id, at, id) WHERE ${ORIGIN_EVENT}`,
  },
  {
    name: "task_events_stop_line",
    table: "task_events",
    sql: `CREATE INDEX task_events_stop_line ON task_events (task_id, at DESC, id DESC) WHERE ${STOP_LINE}`,
  },
  {
    name: "task_events_run",
    table: "task_events",
    sql: `CREATE INDEX task_events_run ON task_events (${RUN_RULE}, ${RUN_NUMBER}, task_id) WHERE ${RUN_EVENT}`,
  },
  {
    name: "task_events_run_order",
    table: "task_events",
    sql: `CREATE INDEX task_events_run_order ON task_events (task_id, at, id) WHERE ${RUN_EVENT}`,
  },
  {
    name: "schedule_runs_last_fire",
    table: "schedule_runs",
    sql: "CREATE INDEX schedule_runs_last_fire ON schedule_runs (schedule_id, id DESC, fired_at)",
  },
  {
    name: "schedule_runs_waiting",
    table: "schedule_runs",
    sql: "CREATE INDEX schedule_runs_waiting ON schedule_runs (schedule_id, id) WHERE delivery = 'waiting'",
  },
  {
    name: "schedule_runs_inbox",
    table: "schedule_runs",
    sql: "CREATE INDEX schedule_runs_inbox ON schedule_runs (inbox_id) WHERE inbox_id IS NOT NULL",
  },
  {
    name: "task_events_leftovers",
    table: "task_events",
    sql: `CREATE INDEX task_events_leftovers ON task_events (
      json_extract(data_json, '$.leftoversComputerId'), at, id
    ) WHERE kind = 'note'
      AND CASE WHEN json_valid(data_json) THEN json_extract(data_json, '$.leftoversUnresolved') END = 1`,
  },
  {
    name: "task_permissions_unresolved_send",
    table: "task_permissions",
    sql: `CREATE INDEX task_permissions_unresolved_send ON task_permissions ((${UNRESOLVED_SEND}), task_id) WHERE (${UNRESOLVED_SEND}) = 1`,
  },
  {
    name: "task_permissions_unfiled_chain",
    table: "task_permissions",
    sql: `CREATE INDEX task_permissions_unfiled_chain ON task_permissions ((${UNFILED_CHAIN}), task_id) WHERE (${UNFILED_CHAIN}) = 1`,
  },
  {
    name: "tasks_specification",
    table: "tasks",
    sql: "CREATE INDEX tasks_specification ON tasks (specification_id)",
  },
  {
    name: "tasks_branch",
    table: "tasks",
    sql: "CREATE INDEX tasks_branch ON tasks (branch)",
  },
  {
    name: "tasks_created_at",
    table: "tasks",
    sql: "CREATE INDEX tasks_created_at ON tasks (created_at)",
  },
  {
    name: "task_tags_unjudged",
    table: "task_tags",
    sql: "CREATE INDEX task_tags_unjudged ON task_tags (task_id) WHERE set_by = 'decision' AND revision IS NULL",
  },
  {
    name: "tasks_status_reads",
    table: "tasks",
    sql: `CREATE INDEX tasks_status_reads ON tasks (closed_at, id, status) WHERE ${EVERY_STATUS}`,
  },
  {
    name: "tasks_missing_invariants",
    table: "tasks",
    sql: `CREATE INDEX tasks_missing_invariants ON tasks (id) WHERE ${MISSING_INVARIANTS}`,
  },
  {
    name: "captain_asks_at",
    table: "captain_asks",
    sql: "CREATE INDEX captain_asks_at ON captain_asks (at)",
  },
  {
    name: "captain_asks_turn",
    table: "captain_asks",
    sql: "CREATE INDEX captain_asks_turn ON captain_asks (turn_state, at)",
  },
  {
    name: "captain_asks_delivery",
    table: "captain_asks",
    sql: "CREATE INDEX captain_asks_delivery ON captain_asks (delivery, at)",
  },
  {
    name: "captain_asks_continues",
    table: "captain_asks",
    sql: "CREATE INDEX captain_asks_continues ON captain_asks (continues, at)",
  },
  {
    name: "captain_asks_unanswered",
    table: "captain_asks",
    sql: "CREATE INDEX captain_asks_unanswered ON captain_asks (followed, answered_at, at)",
  },
  {
    name: "captain_asks_typed",
    table: "captain_asks",
    sql: "CREATE INDEX captain_asks_typed ON captain_asks (typed_card_id, typed_line) WHERE typed_card_id IS NOT NULL",
  },
  {
    name: "card_observations_captain_actions",
    table: "card_observations",
    sql: "CREATE INDEX card_observations_captain_actions ON card_observations (recorded_at) WHERE kind = 'action' AND actor = 'captain'",
  },
  {
    name: "cards_resolved_at",
    table: "cards",
    sql: "CREATE INDEX cards_resolved_at ON cards (resolved_at)",
  },
  {
    name: "card_messages_at",
    table: "card_messages",
    sql: "CREATE INDEX card_messages_at ON card_messages (at)",
  },
  {
    name: "task_placement_requests_computer_move",
    table: "task_placement_requests",
    sql: "CREATE INDEX task_placement_requests_computer_move ON task_placement_requests (json_type(value_json, '$.computer_move'))",
  },
  {
    name: "task_placement_requests_start_at_approval",
    table: "task_placement_requests",
    sql: "CREATE INDEX task_placement_requests_start_at_approval ON task_placement_requests (json_type(value_json, '$.start_at_approval'))",
  },
  {
    name: "task_placement_requests_side_effect",
    table: "task_placement_requests",
    sql: "CREATE INDEX task_placement_requests_side_effect ON task_placement_requests (json_type(value_json, '$.side_effect'))",
  },
];

function normalizeIndexSql(sql: string): string {
  return sql.replace(/\s+/g, " ").trim();
}

function existingIndexes(db: AppDatabase): Map<string, string | null> {
  // i18n-exempt: SQL, never shown to a person
  const rows = db.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'index'").all() as {
    name: string;
    sql: string | null;
  }[];
  return new Map(rows.map((row) => [row.name, row.sql]));
}

/**
 * Lists every optional query index that is missing or whose SQL differs from
 * its current definition, plus any obsolete index still present.
 */
export function findPendingQueryIndexes(db: AppDatabase): PendingQueryIndexes {
  const existing = existingIndexes(db);
  const create: QueryIndexDefinition[] = [];
  for (const def of QUERY_INDEXES) {
    const current = existing.get(def.name);
    if (!current || normalizeIndexSql(current) !== normalizeIndexSql(def.sql)) {
      create.push(def);
    }
  }
  const drop = OBSOLETE_QUERY_INDEXES.filter((name) => existing.has(name));
  return { create, drop };
}

/**
 * Records which query indexes are missing or outdated on a deferred-index open
 * so `indexedBy` omits `INDEXED BY` for only those indexes until built.
 */
export function markDeferredQueryIndexes(db: AppDatabase): PendingQueryIndexes {
  const pending = findPendingQueryIndexes(db);
  setPendingQueryIndexes(
    db,
    pending.create.map((def) => def.name),
  );
  return pending;
}

/** Drops any outdated copy of `def.name`, builds the current index, and marks it ready. */
export function applyQueryIndex(db: AppDatabase, def: QueryIndexDefinition): void {
  // i18n-exempt: SQL, never shown to a person
  db.exec(`DROP INDEX IF EXISTS ${def.name}`);
  db.exec(def.sql);
  markQueryIndexReady(db, def.name);
}

/** Synchronously creates or rebuilds every pending query index and drops obsolete ones. */
export function createQueryIndexes(db: AppDatabase): void {
  const pending = findPendingQueryIndexes(db);
  for (const def of pending.create) {
    applyQueryIndex(db, def);
  }
  for (const name of pending.drop) {
    // i18n-exempt: SQL, never shown to a person
    db.exec(`DROP INDEX IF EXISTS ${name}`);
  }
  clearPendingQueryIndexes(db);
}

export type SchedulePendingQueryIndexesOptions = {
  db: AppDatabase;
  pending?: PendingQueryIndexes;
  /** Reads a table in chunks in a separate read-only process so pages are warm before `CREATE INDEX`. */
  warmTable?: (table: WarmableTable, afterRowid: number, limit: number) => Promise<number | null>;
  log?: (line: string) => void;
};

/**
 * Builds new or changed query indexes after the core starts running, yielding
 * between steps and optionally warming each table's pages first from a
 * read-only process so `CREATE INDEX` does not stall the main thread on disk.
 * Returns a cancel function for core disposal.
 */
export function schedulePendingQueryIndexes(
  options: SchedulePendingQueryIndexesOptions,
): () => void {
  const { db, warmTable, log } = options;
  const pending = options.pending ?? findPendingQueryIndexes(db);
  if (pending.create.length === 0 && pending.drop.length === 0) {
    clearPendingQueryIndexes(db);
    return () => {};
  }

  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const nextTurn = (): Promise<boolean> =>
    new Promise((resolve) => {
      if (cancelled) {
        resolve(false);
        return;
      }
      timer = setTimeout(() => {
        timer = undefined;
        resolve(!cancelled && db.open);
      }, 0);
    });

  void (async () => {
    if (!(await nextTurn())) return;

    let warmMs = 0;
    let warmed = false;
    if (warmTable && pending.create.length > 0) {
      const tables = [...new Set(pending.create.map((def) => def.table))];
      const warmStart = performance.now();
      for (const table of tables) {
        let afterRowid = 0;
        while (!cancelled && db.open) {
          let nextRowid: number | null;
          try {
            nextRowid = await warmTable(table, afterRowid, WARM_CHUNK_ROWS);
          } catch {
            // Warming is an optimization; fall through to building the index.
            break;
          }
          warmed = true;
          if (nextRowid === null || nextRowid <= afterRowid) break;
          afterRowid = nextRowid;
          if (!(await nextTurn())) return;
        }
        if (cancelled || !db.open) return;
      }
      warmMs = Math.round(performance.now() - warmStart);
    }

    const buildStart = performance.now();
    const built: string[] = [];
    for (const def of pending.create) {
      if (!(await nextTurn())) return;
      try {
        applyQueryIndex(db, def);
        built.push(def.name);
      } catch (error) {
        log?.(`[start] deferred query index ${def.name} failed: ${String(error)}`);
      }
    }
    for (const name of pending.drop) {
      if (!(await nextTurn())) return;
      try {
        // i18n-exempt: SQL, never shown to a person
        db.exec(`DROP INDEX IF EXISTS ${name}`);
      } catch (error) {
        log?.(`[start] deferred drop index ${name} failed: ${String(error)}`);
      }
    }
    const buildMs = Math.round(performance.now() - buildStart);
    if (built.length > 0) {
      const warmPart = warmed ? `warmed ${warmMs} ms, ` : "";
      log?.(`[start] deferred query indexes (${built.join(", ")}): ${warmPart}built ${buildMs} ms`);
    }
  })();

  return () => {
    cancelled = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
}

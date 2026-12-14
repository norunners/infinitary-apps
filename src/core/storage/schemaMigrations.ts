import { forgeOf } from "@shared/forge";
import { addColumn } from "./addColumn";
import type { AppDatabase } from "./db";

export function addPluginKind(db: AppDatabase): void {
  addColumn(db, "plugins", "kind", "TEXT NOT NULL DEFAULT 'panel'");
}

export function addHousekeepingIndexes(db: AppDatabase): void {
  db.exec(`
    CREATE INDEX IF NOT EXISTS cards_task_id ON cards(task_id);
    CREATE INDEX IF NOT EXISTS task_events_feed ON task_events(at DESC, id DESC) WHERE feed = 1;
  `);
}

export function migrateRepoForge(db: AppDatabase): void {
  addColumn(db, "repos", "forge_kind", "TEXT");
  addColumn(db, "repos", "forge_host", "TEXT");
  db.exec(`
    CREATE TABLE IF NOT EXISTS forge_backfill (
      repo_id TEXT PRIMARY KEY,
      origin TEXT,
      forge_kind TEXT NOT NULL,
      forge_host TEXT,
      migrated_at INTEGER NOT NULL
    );
  `);
  const rows = db.prepare("SELECT id, origin FROM repos WHERE forge_kind IS NULL").all() as {
    id: string;
    origin: string | null;
  }[];
  const stamp = db.prepare("UPDATE repos SET forge_kind = ?, forge_host = ? WHERE id = ?");
  const log = db.prepare(
    "INSERT OR REPLACE INTO forge_backfill (repo_id, origin, forge_kind, forge_host, migrated_at) VALUES (?, ?, ?, ?, ?)",
  );
  const now = Date.now();
  for (const row of rows) {
    const where = forgeOf(row.origin);
    stamp.run(where.kind, where.host, row.id);
    log.run(row.id, row.origin, where.kind, where.host, now);
  }
}

export function migrateWorkShape(db: AppDatabase): void {
  addColumn(db, "tasks", "shape_json", "TEXT");
  addColumn(db, "routing_decisions", "rule", "TEXT");
}

export function migrateRoutingServed(db: AppDatabase): void {
  addColumn(db, "routing_decisions", "served", "TEXT");
}

export function migrateDecisionLedger(db: AppDatabase): void {
  db.exec(`
    CREATE TABLE decisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      task_id TEXT NOT NULL,
      at INTEGER NOT NULL,
      rule TEXT,
      reasons_json TEXT,
      provider TEXT,
      model TEXT,
      bucket TEXT,
      served TEXT,
      account_id TEXT,
      wake TEXT,
      facts_json TEXT,
      wake_kind TEXT,
      verdict TEXT,
      summary TEXT,
      card_id TEXT,
      prompt_sha TEXT,
      tools_sha TEXT,
      steered INTEGER,
      missed_escalation INTEGER,
      missed_note TEXT,
      missed_at INTEGER
    );
    INSERT INTO decisions
      (id, kind, task_id, at, rule, model, wake, wake_kind, verdict, summary, card_id,
       prompt_sha, tools_sha, steered, missed_escalation, missed_note, missed_at)
      SELECT id, 'sort', task_id, at,
        CASE WHEN substr(model, 1, 5) = 'rule:' THEN substr(model, 6) END,
        CASE WHEN substr(model, 1, 5) = 'rule:' THEN NULL ELSE model END,
        wake, wake_kind, verdict, summary, card_id,
        prompt_sha, tools_sha, steered, missed_escalation, missed_note, missed_at
      FROM supervision_outcomes ORDER BY id;
    INSERT INTO decisions (kind, task_id, at, rule, reasons_json, provider, model, bucket, served)
      SELECT 'routing', task_id, at, rule, reasons_json, provider, model, bucket, served
      FROM routing_decisions ORDER BY id;
    INSERT INTO decisions (kind, task_id, at, reasons_json, provider, account_id)
      SELECT 'account', task_id, at, reasons_json, provider, account_id
      FROM account_decisions ORDER BY id;
    DROP TABLE supervision_outcomes;
    DROP TABLE routing_decisions;
    DROP TABLE account_decisions;
    CREATE INDEX decisions_kind_task ON decisions (kind, task_id, at);
  `);
}

export function migrateRepoRigor(db: AppDatabase): void {
  addColumn(db, "repos", "rigor", "TEXT");
}

export function migrateRepoKind(db: AppDatabase): void {
  addColumn(db, "repos", "kind", "TEXT NOT NULL DEFAULT 'project'");
  db.exec("UPDATE repos SET kind = 'personal', delivery = 'local-only' WHERE delivery = 'live'");
}

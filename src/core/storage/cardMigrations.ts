import { sentFilesOf } from "@shared/attachments";
import { LEGACY_CLOSE_CONTROL_IDS } from "@shared/cardLeave";
import type { CardAction } from "@shared/cards";
import { migrateLegacyActions } from "@shared/legacyCardActions";
import { addColumn } from "./addColumn";
import type { AppDatabase } from "./db";
import { askFiles } from "./sentFiles";
import { askPictures } from "./sentPictureRead";

/**
 * The card record's migrations that need code: one card shape with effects,
 * who answers a reply under a card, and the shared cards' contributions.
 * Each is a step of the ledger (migrations.ts) and runs once, by its number.
 */

/** The ids the host used for its own cards before P1 stamped an author. */
const HOST_CARD_ID_PATTERNS = [
  "card-auth-%",
  "card-fm-auth",
  "card-fm-no-headroom",
  "card-fm-flagship-move",
  "card-fm-quiet",
  "card-fm-turn-failure",
  "card-voice-%",
  "card-gate-%",
  "card-highwait-%",
  "card-quiet-%",
  "%-settle-failed",
];

export function migrateCardEffects(db: AppDatabase): void {
  db.exec(`
    ALTER TABLE cards ADD COLUMN author TEXT NOT NULL DEFAULT 'crewmate';
    CREATE TABLE card_effect_backfill (
      card_id TEXT PRIMARY KEY,
      actions_json TEXT NOT NULL,
      migrated_at INTEGER NOT NULL
    );
  `);
  const hostMatch = HOST_CARD_ID_PATTERNS.map(() => "id LIKE ?").join(" OR ");
  db.prepare(`UPDATE cards SET author = 'host' WHERE ${hostMatch}`).run(...HOST_CARD_ID_PATTERNS);
  db.prepare(
    "UPDATE cards SET author = 'firstmate' WHERE author = 'crewmate' AND id LIKE 'card-fm-%'",
  ).run();
  const open = db
    .prepare("SELECT id, actions_json FROM cards WHERE resolved_at IS NULL ORDER BY created_at, id")
    .all() as { id: string; actions_json: string }[];
  const log = db.prepare(
    "INSERT INTO card_effect_backfill (card_id, actions_json, migrated_at) VALUES (?, ?, ?)",
  );
  const rewrite = db.prepare("UPDATE cards SET actions_json = ? WHERE id = ?");
  const now = Date.now();
  for (const row of open) {
    let actions: CardAction[];
    try {
      const parsed = JSON.parse(row.actions_json) as unknown;
      if (!Array.isArray(parsed)) continue;
      actions = parsed as CardAction[];
    } catch {
      continue;
    }
    const migrated = JSON.stringify(migrateLegacyActions(actions));
    if (migrated === row.actions_json) continue;
    log.run(row.id, row.actions_json, now);
    rewrite.run(migrated, row.id);
  }
}

/**
 * One merge effect (INF-2744): every open card's settle merge and
 * `request_merge` become the merge they meant, each recorded in
 * `card_effect_backfill` first unless an earlier rewrite already kept it.
 */
export function migrateOneMergeEffect(db: AppDatabase): void {
  const open = db
    .prepare("SELECT id, actions_json FROM cards WHERE resolved_at IS NULL ORDER BY created_at, id")
    .all() as { id: string; actions_json: string }[];
  const log = db.prepare(
    "INSERT OR IGNORE INTO card_effect_backfill (card_id, actions_json, migrated_at) VALUES (?, ?, ?)",
  );
  const rewrite = db.prepare("UPDATE cards SET actions_json = ? WHERE id = ?");
  const now = Date.now();
  for (const row of open) {
    let actions: CardAction[];
    try {
      const parsed = JSON.parse(row.actions_json) as unknown;
      if (!Array.isArray(parsed)) continue;
      actions = parsed as CardAction[];
    } catch {
      continue;
    }
    const migrated = JSON.stringify(migrateLegacyActions(actions));
    if (migrated === row.actions_json) continue;
    log.run(row.id, row.actions_json, now);
    rewrite.run(migrated, row.id);
  }
}

/**
 * INF-3108 piece 1: the 0.6.4 upgrade (`migrateOneMergeEffect`) re-ran the
 * old mapping over every open card, which then still dropped the close
 * controls (`LEGACY_CLOSE_CONTROL_IDS`: Not now, Keep, Dismiss) as
 * duplicates of a × the corner no longer was, so those cards lost their
 * only way out. Each open card whose saved actions are still exactly what
 * that upgrade wrote from its backup in `card_effect_backfill` gets the
 * dropped buttons back, as the replies they were. A card its author has
 * revised since, or one closed since, is left alone. Reversible: each
 * restored card's actions before the restore are kept in
 * `card_close_control_restore`; a run over a reversed database keeps the
 * first record of each card.
 */
export function restoreCloseControls(db: AppDatabase): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS card_close_control_restore (
      card_id TEXT PRIMARY KEY,
      actions_json TEXT NOT NULL,
      restored_at INTEGER NOT NULL
    );
  `);
  const rows = db
    .prepare(
      `SELECT c.id, c.actions_json, b.actions_json AS backup
         FROM card_effect_backfill b JOIN cards c ON c.id = b.card_id
         WHERE c.resolved_at IS NULL ORDER BY c.created_at, c.id`,
    )
    .all() as { id: string; actions_json: string; backup: string }[];
  const log = db.prepare(
    "INSERT OR IGNORE INTO card_close_control_restore (card_id, actions_json, restored_at) VALUES (?, ?, ?)",
  );
  const rewrite = db.prepare("UPDATE cards SET actions_json = ? WHERE id = ?");
  const now = Date.now();
  for (const row of rows) {
    let backup: CardAction[];
    try {
      const parsed = JSON.parse(row.backup) as unknown;
      if (!Array.isArray(parsed)) continue;
      backup = parsed as CardAction[];
    } catch {
      continue;
    }
    const restored = migrateLegacyActions(backup);
    // What the older mapping wrote: the same, without the close controls.
    const upgraded = restored.filter(
      (action) => action.effect || !LEGACY_CLOSE_CONTROL_IDS.has(action.id),
    );
    if (upgraded.length === restored.length) continue;
    if (JSON.stringify(upgraded) !== row.actions_json) continue;
    log.run(row.id, row.actions_json, now);
    rewrite.run(JSON.stringify(restored), row.id);
  }
}

export function addCardAnswerer(db: AppDatabase): void {
  addColumn(db, "cards", "answered_by", "TEXT");
}

/** The after-merge steps a merge card draws from its saved story (INF-2796). */
export function addCardAfterMerge(db: AppDatabase): void {
  addColumn(db, "cards", "after_merge_json", "TEXT");
}

/**
 * The files for the captain a card holds by reference (docs/card-authoring.md,
 * "Files for the captain"): name, size, sha256 and where the kept copy is,
 * never the bytes. Dropping the column reverses it.
 */
export function addCardFiles(db: AppDatabase): void {
  addColumn(db, "cards", "files_json", "TEXT");
}

/**
 * The live reads and views a crewmate's card declared (docs/ui-plugins.md,
 * "A card's reads"), as `{ reads, sql }`: null on every existing card, which
 * draws as it always did. `CardStore` is the only writer; no published view
 * reads it. Dropping the column reverses it.
 */
export function addCardLiveReads(db: AppDatabase): void {
  addColumn(db, "cards", "live_reads_json", "TEXT");
}

/** Older card versions have no recorded writer; the migration does not infer one from the current card. */
export function addCardWriterColumns(db: AppDatabase): void {
  addColumn(db, "cards", "model_effort", "TEXT");
  addColumn(db, "card_revisions", "model", "TEXT");
  addColumn(db, "card_revisions", "model_effort", "TEXT");
}

/**
 * Shared cards (INF-2225, docs/card-threads.md "Shared cards"): who actually
 * wrote a thread line on a card that is not theirs, which captain message a
 * final answer ends, a closed card's dated clarification, the response a
 * card answer carries, and each contribution's operation identity with the
 * result it returned, so a repeated operation answers that result again.
 * A column today's thread writer names may already be there, lent to an
 * older profile, so each is added only when missing.
 */
export function addCardContributions(db: AppDatabase): void {
  addColumn(db, "card_messages", "contributor_json", "TEXT");
  addColumn(db, "card_messages", "answers_message", "INTEGER");
  addColumn(db, "card_messages", "clarification", "INTEGER");
  addColumn(db, "card_messages", "response_id", "TEXT");
  db.exec(`
    CREATE INDEX card_messages_answers ON card_messages (card_id, answers_message)
      WHERE answers_message IS NOT NULL;
    CREATE TABLE card_contributions (
      operation_id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      actor TEXT NOT NULL,
      task_id TEXT,
      reason TEXT,
      at INTEGER NOT NULL,
      result_json TEXT NOT NULL
    );
    CREATE INDEX card_contributions_card ON card_contributions (card_id, at);
    ALTER TABLE crew_responses ADD COLUMN card_message_id INTEGER;
  `);
}

/**
 * INF-2730: an author's interim line once kept the captain message it named
 * as its answer, though the line ended nothing, so the author's real answer
 * was saved as a comment and the question waited for good. Each line the
 * card evidence recorded as interim (its `message_ref` observation) answers
 * nothing again; a real answer, and a comment that answered nothing, stay
 * as they are, so a card that was waiting still waits for its next answer.
 */
export function clearInterimAnswers(db: AppDatabase): void {
  db.exec(`
    UPDATE card_messages SET answers_message = NULL
      WHERE answers_message IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM card_observations o
            WHERE o.card_id = card_messages.card_id
              AND o.message_id = card_messages.id
              AND o.kind = 'message_ref'
              AND json_extract(o.payload_json, '$.interim') = 1
        );
  `);
}

/**
 * Pictures you sent (docs/composer.md, "Pictures you sent"): a line
 * typed under a card keeps the references of its pictures' kept copies.
 * A line typed under the first mate's own card before this was also saved
 * as a message that names it (`typed_card_id`, `typed_line`), and that
 * message kept the references, so the line takes them from it. A reply to a
 * crewmate saved before has no record naming its copy and keeps none.
 */
export function addCardMessagePictures(db: AppDatabase): void {
  addColumn(db, "card_messages", "attachments_json", "TEXT");
  const rows = db
    .prepare(
      // i18n-exempt: SQL, never shown to a person
      `SELECT typed_card_id, typed_line, images_json FROM captain_asks
        WHERE typed_card_id IS NOT NULL AND typed_line IS NOT NULL AND images_json IS NOT NULL`,
    )
    .all() as { typed_card_id: string; typed_line: number; images_json: string }[];
  const link = db.prepare(
    // i18n-exempt: SQL, never shown to a person
    `UPDATE card_messages SET attachments_json = ?
      WHERE id = ? AND card_id = ? AND who = 'captain' AND attachments_json IS NULL`,
  );
  for (const row of rows) {
    const refs = askPictures(row.images_json);
    if (refs.length) link.run(JSON.stringify(refs), row.typed_line, row.typed_card_id);
  }
}

/**
 * Files you sent (docs/composer.md, "Files you sent"): a line typed under a
 * card keeps its text files' names and sizes, never where their copies live,
 * so its thread draws a row for each in place of the preview its author read. An older line typed
 * under the first mate's own card takes them from the message that names it,
 * as its pictures do; an older reply to a crewmate keeps none.
 */
export function addCardMessageFiles(db: AppDatabase): void {
  addColumn(db, "card_messages", "files_json", "TEXT");
  const rows = db
    .prepare(
      // i18n-exempt: SQL, never shown to a person
      `SELECT typed_card_id, typed_line, images_json FROM captain_asks
        WHERE typed_card_id IS NOT NULL AND typed_line IS NOT NULL AND images_json IS NOT NULL`,
    )
    .all() as { typed_card_id: string; typed_line: number; images_json: string }[];
  const link = db.prepare(
    // i18n-exempt: SQL, never shown to a person
    `UPDATE card_messages SET files_json = ?
      WHERE id = ? AND card_id = ? AND who = 'captain' AND files_json IS NULL`,
  );
  for (const row of rows) {
    const files = sentFilesOf(askFiles(row.images_json));
    if (files) link.run(JSON.stringify(files), row.typed_line, row.typed_card_id);
  }
  addAskFileReceipts(db);
}

/**
 * A message that sent text files before the receipt was kept gets one from
 * the words the captain typed, so every reader of its text (Edited, Ask
 * again, the notice, a task's excerpt) shows their words and the files'
 * names, never the preview the first mate read. A message whose words were
 * never kept takes an empty receipt, which shows the files' names alone.
 */
function addAskFileReceipts(db: AppDatabase): void {
  const rows = db
    .prepare(
      // i18n-exempt: SQL, never shown to a person
      `SELECT a.id, a.images_json, a.delivery_facts,
         COALESCE(a.captain_text, (SELECT m.captain_text FROM card_messages AS m
           WHERE m.id = a.typed_line AND m.card_id = a.typed_card_id AND m.who = 'captain')) AS typed
       FROM captain_asks AS a WHERE a.images_json IS NOT NULL`,
    )
    .all() as {
    id: string;
    images_json: string;
    delivery_facts: string | null;
    typed: string | null;
  }[];
  const keep = db.prepare(
    // i18n-exempt: SQL, never shown to a person
    "UPDATE captain_asks SET delivery_facts = ? WHERE id = ?",
  );
  for (const row of rows) {
    if (!askFiles(row.images_json).length) continue;
    const facts = savedFacts(row.delivery_facts);
    if (facts === null || typeof facts.receipt === "string") continue;
    keep.run(JSON.stringify({ entries: [], ...facts, receipt: row.typed ?? "" }), row.id);
  }
}

/** The saved facts as written, or null when they do not read as an object. */
function savedFacts(json: string | null): Record<string, unknown> | null {
  if (!json) return {};
  try {
    const parsed: unknown = JSON.parse(json);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

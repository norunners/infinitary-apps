import type { AppDatabase } from "./db";
import { prepared } from "./statements";
import type { TaskEventActor } from "./taskEventStore";

/**
 * Typed edges between tasks (task-system design section 4.3). `blocks`:
 * `to` does not start until `from` is done, and does not close while
 * `from` is open or active (INF-3167).
 * `holdsMerge` records that the writer promised the close hold, as a
 * `blocks_me` filing does (INF-416 piece E); it is kept as history and no
 * reader branches on it. `related` is informational;
 * `discovered-from` is provenance with no readiness effect; `replaced-by`:
 * `to` does `from`'s work now (FI3-1189's rule 1), with no readiness effect
 * of its own; writing it moves `from`'s live waits to `to` (INF-1826). P0
 * carries the after-task wait on `blocks`; the full graph (cycle refusal,
 * parents, the ready query) is P2.
 */

export type TaskLinkType = "blocks" | "related" | "discovered-from" | "replaced-by";

export type TaskLink = {
  fromId: string;
  toId: string;
  type: TaskLinkType;
  actor: TaskEventActor;
  createdAt: number;
  /**
   * Whether the writer promised the close hold; history only, since every
   * blocks edge holds the waiter's close. False on every other type.
   */
  holdsMerge: boolean;
};

type Row = {
  from_id: string;
  to_id: string;
  type: TaskLinkType;
  actor: TaskEventActor;
  created_at: number;
  holds_merge: number;
};

function fromRow(row: Row): TaskLink {
  return {
    fromId: row.from_id,
    toId: row.to_id,
    type: row.type,
    actor: row.actor,
    createdAt: row.created_at,
    holdsMerge: row.holds_merge === 1,
  };
}

export class TaskLinkStore {
  constructor(private readonly db: AppDatabase) {}

  /**
   * Idempotent: the same edge twice is one row. A repeat that promises a
   * merge hold sets the mark; a repeat never clears one. Returns whether
   * the edge was new.
   */
  insert(link: TaskLink): boolean {
    const result = this.db
      .prepare(
        "INSERT OR IGNORE INTO task_links (from_id, to_id, type, actor, created_at, holds_merge) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(link.fromId, link.toId, link.type, link.actor, link.createdAt, link.holdsMerge ? 1 : 0);
    if (result.changes === 0 && link.holdsMerge) {
      this.db
        .prepare(
          "UPDATE task_links SET holds_merge = 1 WHERE from_id = ? AND to_id = ? AND type = ? AND holds_merge = 0",
        )
        .run(link.fromId, link.toId, link.type);
    }
    return result.changes === 1;
  }

  delete(fromId: string, toId: string, type: TaskLinkType): boolean {
    const result = this.db
      .prepare("DELETE FROM task_links WHERE from_id = ? AND to_id = ? AND type = ?")
      .run(fromId, toId, type);
    return result.changes === 1;
  }

  /**
   * `listTo` of each of these tasks in one read, each list in the same
   * order: ties on time keep the order the links were written in.
   */
  listToEach(toIds: readonly string[]): Map<string, TaskLink[]> {
    const byTask = new Map<string, TaskLink[]>(toIds.map((id) => [id, []]));
    if (toIds.length === 0) return byTask;
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT * FROM task_links WHERE to_id IN (SELECT value FROM json_each(?)) ORDER BY created_at, type, rowid",
    ).all(JSON.stringify(toIds)) as Row[];
    for (const link of rows.map(fromRow)) byTask.get(link.toId)?.push(link);
    return byTask;
  }

  /** `listFrom` of each of these tasks with one type, in one read, each list in the same order. */
  listFromEach(fromIds: readonly string[], type: TaskLinkType): Map<string, TaskLink[]> {
    const byTask = new Map<string, TaskLink[]>(fromIds.map((id) => [id, []]));
    if (fromIds.length === 0) return byTask;
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT * FROM task_links WHERE from_id IN (SELECT value FROM json_each(?)) AND type = ? ORDER BY created_at, to_id, type",
    ).all(JSON.stringify(fromIds), type) as Row[];
    for (const link of rows.map(fromRow)) byTask.get(link.fromId)?.push(link);
    return byTask;
  }

  /**
   * Edges pointing at a task (its blockers, for type blocks). Links made in
   * the same millisecond keep the order the `task_links_to` index gave them
   * (type, then rowid), as `listFrom`'s keep the primary key's (to_id, type):
   * readers such as the report's waiting list show that order, and the
   * batched reads above must give the same.
   */
  listTo(toId: string, type?: TaskLinkType): TaskLink[] {
    const rows = (
      type
        ? prepared(
            this.db,
            "SELECT * FROM task_links WHERE to_id = ? AND type = ? ORDER BY created_at, type, rowid",
          ).all(toId, type)
        : prepared(
            this.db,
            "SELECT * FROM task_links WHERE to_id = ? ORDER BY created_at, type, rowid",
          ).all(toId)
    ) as Row[];
    return rows.map(fromRow);
  }

  /**
   * Edges leaving a task (what it blocks, for type blocks). Compiled once, as
   * `listTo` is: a tasks listing reads it several times for every row (INF-3412).
   */
  listFrom(fromId: string, type?: TaskLinkType): TaskLink[] {
    const rows = (
      type
        ? prepared(
            this.db,
            "SELECT * FROM task_links WHERE from_id = ? AND type = ? ORDER BY created_at, to_id, type",
          ).all(fromId, type)
        : prepared(
            this.db,
            "SELECT * FROM task_links WHERE from_id = ? ORDER BY created_at, to_id, type",
          ).all(fromId)
    ) as Row[];
    return rows.map(fromRow);
  }

  /** Every edge, oldest first (the board builder resolves them in one pass). */
  listAll(): TaskLink[] {
    const rows = this.db
      .prepare("SELECT * FROM task_links ORDER BY created_at, from_id, to_id")
      .all() as Row[];
    return rows.map(fromRow);
  }

  /** Every edge from or to one of these tasks, oldest first, as `listAll` orders them. */
  listTouching(ids: readonly string[]): TaskLink[] {
    if (ids.length === 0) return [];
    const json = JSON.stringify(ids);
    const rows = prepared(
      this.db,
      `SELECT * FROM task_links
       WHERE from_id IN (SELECT value FROM json_each(?))
          OR to_id IN (SELECT value FROM json_each(?))
       ORDER BY created_at, from_id, to_id`,
    ).all(json, json) as Row[];
    return rows.map(fromRow);
  }

  deleteFor(taskId: string): void {
    this.db.prepare("DELETE FROM task_links WHERE from_id = ? OR to_id = ?").run(taskId, taskId);
  }

  deleteAll(): void {
    this.db.prepare("DELETE FROM task_links").run();
  }
}

import type Database from "better-sqlite3";
import { expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { automationRulesOf } from "../automationViews";
import { Scheduler } from "../orchestrator/scheduler";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { ScheduleStore } from "./scheduleStore";
import { TaskEventStore } from "./taskEventStore";

function seekPlans<T>(db: Database.Database, table: string, read: () => T) {
  const prototype = Object.getPrototypeOf(db.prepare("SELECT 1")) as {
    get(this: { source: string }, ...args: unknown[]): unknown;
    all(this: { source: string }, ...args: unknown[]): unknown[];
  };
  const queries: { sql: string; args: unknown[] }[] = [];
  const { get, all } = prototype;
  const getSpy = vi.spyOn(prototype, "get").mockImplementation(function (
    this: { source: string },
    ...args
  ) {
    queries.push({ sql: this.source, args });
    return get.apply(this, args);
  });
  const allSpy = vi.spyOn(prototype, "all").mockImplementation(function (
    this: { source: string },
    ...args
  ) {
    queries.push({ sql: this.source, args });
    return all.apply(this, args);
  });
  let result: T;
  try {
    result = read();
  } finally {
    getSpy.mockRestore();
    allSpy.mockRestore();
  }
  return {
    result,
    plans: queries
      .filter(({ sql }) => sql.includes(`FROM ${table} `))
      .map(({ sql, args }) =>
        (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as { detail: string }[]).map(
          ({ detail }) => detail,
        ),
      ),
  };
}

// INF-8155: the repeated Automation list needs one timestamp, not the rule's run history.
it("reads the last recorded fire without sorting or loading the run bodies", () => {
  const db = freshDatabase();
  try {
    const store = new ScheduleStore(db);
    const now = Date.parse("2026-12-01T12:00:00Z");
    const scheduler = new Scheduler({
      store,
      now: () => now,
      notify: () => {},
      broadcastEvent: () => {},
    });
    const rule = scheduler.create(
      { kind: "every", minutes: 30 },
      "Review new project issues",
      true,
    );
    const noRuns = scheduler.create({ kind: "every", minutes: 30 }, "Summarize open reviews", true);
    const lastRecorded = now + 25_000;
    for (const [plannedAt, firedAt] of [
      [now, now + 30_000],
      [now + 1_000, lastRecorded],
    ] as const) {
      store.recordFire(
        {
          scheduleId: rule.id,
          revision: rule.revision,
          plannedAt,
          firedAt,
          catchUp: false,
          missed: 0,
          prompt: rule.prompt,
        },
        { state: "enabled", nextFire: now + 1_800_000 },
        now,
        () => null,
      );
    }
    const { result, plans } = seekPlans(db, "schedule_runs", () =>
      automationRulesOf({ scheduler }),
    );
    expect(result.map(({ id, lastFired }) => [id, lastFired])).toEqual([
      [rule.id, lastRecorded],
      [noRuns.id, null],
    ]);
    expect(plans).toEqual(
      Array.from({ length: 2 }, () => [
        expect.stringMatching(/^SEARCH schedule_runs USING COVERING INDEX .* \(schedule_id=\?\)$/),
      ]),
    );
  } finally {
    db.close();
  }
});

// INF-11576: the minute tick's waiting runs and a first mate turn's served inbox
// rows must seek their runs, not read every kept run and its prompt.
it("seeks waiting runs and a served inbox row's run through their own indexes", () => {
  const db = freshDatabase();
  try {
    const store = new ScheduleStore(db);
    const now = Date.parse("2026-12-01T12:00:00Z");
    const scheduler = new Scheduler({
      store,
      now: () => now,
      notify: () => {},
      broadcastEvent: () => {},
    });
    const rule = scheduler.create(
      { kind: "every", minutes: 30 },
      "Review new project issues",
      true,
    );
    const fire = (plannedAt: number, inboxId: number): number => {
      let runId = 0;
      store.recordFire(
        {
          scheduleId: rule.id,
          revision: rule.revision,
          plannedAt,
          firedAt: plannedAt + 400,
          catchUp: false,
          missed: 0,
          prompt: rule.prompt,
        },
        { state: "enabled", nextFire: plannedAt + 1_800_000 },
        now,
        (id) => {
          runId = id;
          return inboxId;
        },
      );
      return runId;
    };
    const handled = fire(now - 1_800_000, 41);
    store.settle(handled, { delivery: "handled", at: now - 1_700_000, tasks: [], cards: [] });
    const waiting = fire(now, 42);
    const { result, plans } = seekPlans(db, "schedule_runs", () => [
      store.waiting().map(({ id }) => id),
      store.waiting(rule.id).map(({ id }) => id),
      store.runByInbox(41)?.id,
      store.runByInbox(42)?.id,
      // A served captain message carries no run.
      store.runByInbox(43),
    ]);
    expect(result).toEqual([[waiting], [waiting], handled, waiting, undefined]);
    expect(plans).toEqual([
      ["SCAN schedule_runs USING INDEX schedule_runs_waiting", "USE TEMP B-TREE FOR ORDER BY"],
      ["SEARCH schedule_runs USING INDEX schedule_runs_waiting (schedule_id=?)"],
      ...Array.from({ length: 3 }, () => [
        "SEARCH schedule_runs USING INDEX schedule_runs_inbox (inbox_id=?)",
      ]),
    ]);
  } finally {
    db.close();
  }
});

// INF-8155: idle reconcile must seek stop lines, not walk an on-request task's timeline.
it("checks for a captain stop through only the stop-line index", () => {
  const db = freshDatabase();
  try {
    const at = Date.parse("2026-12-01T12:00:00Z");
    const tasks = new TaskService({ db, now: () => at });
    const events = new TaskEventStore(db);
    const task = seedTask(tasks, {
      id: "release-notes",
      title: "Review the release notes",
      status: "queued",
      startPolicy: "on-request",
    });
    const idleRead = () => [
      tasks.starts.stoppedByCaptain(task),
      tasks.starts.latestStopAt(task.id),
    ];
    const { result, plans } = seekPlans(db, "task_events", idleRead);
    expect(result).toEqual([false, undefined]);
    expect(plans).toEqual(
      Array.from({ length: 2 }, () => [
        "SEARCH task_events USING INDEX task_events_stop_line (task_id=?)",
      ]),
    );
    tasks.starts.declareCaptainStop(task.id, "firstmate");
    tasks.note(task.id, "Reviewed the release draft.", { actor: "crewmate", news: false });
    expect(idleRead()).toEqual([true, at]);
    events.insert({
      taskId: task.id,
      at,
      actor: "firstmate",
      kind: "status",
      text: "The start failed; try again on request.",
      data: { startPolicy: "on-request" },
    });
    expect(idleRead()).toEqual([false, at]);
  } finally {
    db.close();
  }
});

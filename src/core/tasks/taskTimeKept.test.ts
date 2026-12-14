import {
  TASK_TIME_LANES,
  TASK_TIME_RECORDS,
  type TaskTime,
  type TaskTimeLane,
  type TimeRecordSpan,
  taskTimeOf,
} from "@shared/taskTime";
import { describe, expect, it } from "vitest";
import { type AppDatabase, openInMemoryDatabase } from "../storage/db";
import type { TaskRecord } from "../storage/taskRecords";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";
import { taskTimeFrom } from "./taskTimeRead";

// The plan for outside request #457, part time-across-tasks: when a task
// closes, the record keeps the whole of its time and each lane's minutes
// once, from the read its Timeline tab draws, and publishes them as
// v_task_time_v1, one row per task and lane. A task closed before keeps no
// row, and nothing is guessed for it.

const T0 = Date.parse("2026-11-02T17:00:00.000Z");
const MIN = 60_000;
const at = (minutes: number) => T0 + minutes * MIN;

type Row = { key: string; lane: TaskTimeLane; minutes: number; whole_minutes: number };

function world() {
  const db = openInMemoryDatabase();
  let clock = T0;
  const tasks = new TaskService({ db, strict: true, now: () => clock });
  return {
    db,
    tasks,
    setClock: (minutes: number) => (clock = at(minutes)),
  };
}

/** The view's rows for one task, by lane. */
function keptOf(db: AppDatabase, taskId: string): Map<TaskTimeLane, Row> {
  const rows = db
    .prepare("SELECT key, lane, minutes, whole_minutes FROM v_task_time_v1 WHERE task_id = ?")
    .all(taskId) as Row[];
  const byLane = new Map<TaskTimeLane, Row>();
  for (const row of rows) {
    expect(byLane.has(row.lane), `${row.lane} once`).toBe(false);
    byLane.set(row.lane, row);
  }
  return byLane;
}

const minutesOf = (kept: Map<TaskTimeLane, Row>) =>
  Object.fromEntries([...kept].map(([lane, row]) => [lane, row.minutes]));

/** Part 1's own read over the task's own timeline, with one crewmate turn from 5 to 30 minutes. */
const readWithTurn =
  (tasks: TaskService) =>
  (record: TaskRecord): TaskTime =>
    taskTimeFrom({
      record,
      events: tasks.timeline(record.id),
      children: tasks.graph.children(record.id),
      observations: [],
      turns: [{ from: at(5), to: at(30) }],
      runs: [],
      runningTurnFrom: null,
      now: at(1_000),
    });

describe("a finished task's time, kept", () => {
  it("keeps the whole and every lane's minutes at the close, one row per lane", () => {
    const { db, tasks, setClock } = world();
    const read = readWithTurn(tasks);
    let reads = 0;
    tasks.keepTimeAtClose((record) => {
      reads += 1;
      return read(record);
    });
    const task = seedTask(tasks, { id: "harbour", title: "Chart the harbour", status: "queued" });
    setClock(5);
    tasks.starts.dispatch(task.id, {
      workspace: { repoDir: "", worktreeDir: "", branch: "" },
      accountId: null,
      assignee: "crewmate 7",
    });
    expect(keptOf(db, task.id).size).toBe(0);
    setClock(95);
    tasks.close(task.id, { status: "done", reason: "finished", actor: "captain" });

    const kept = keptOf(db, task.id);
    expect([...kept.keys()].sort()).toEqual([...TASK_TIME_LANES].sort());
    // Waiting to start 0-5, the turn 5-30, and nothing recorded 30-95.
    expect(minutesOf(kept)).toEqual({
      working: 25,
      checks: 0,
      review: 0,
      "waiting-on-you": 0,
      "waiting-in-line": 5,
      merging: 0,
      "nothing-recorded": 65,
    });
    for (const row of kept.values())
      expect(row).toMatchObject({ key: task.key, whole_minutes: 95 });
    expect(reads).toBe(1);
    // A later write on the closed task reads and keeps nothing more.
    setClock(200);
    tasks.note(task.id, "A line after the close", { news: false });
    expect(reads).toBe(1);
  });

  it("keeps nothing for a task closed before, and fills nothing in afterwards", () => {
    const { db, tasks, setClock } = world();
    const earlier = seedTask(tasks, { id: "earlier", title: "Earlier work", status: "queued" });
    setClock(40);
    tasks.close(earlier.id, { status: "done", reason: "finished", actor: "host" });
    tasks.keepTimeAtClose(readWithTurn(tasks));
    setClock(60);
    tasks.note(earlier.id, "Read again after the reader exists", { news: false });
    expect(keptOf(db, earlier.id).size).toBe(0);
    expect(db.prepare("SELECT COUNT(*) AS n FROM task_time_totals").get()).toEqual({ n: 0 });
  });

  it("keeps only the newest close's totals for a task that closes again", () => {
    const { db, tasks, setClock } = world();
    tasks.keepTimeAtClose(readWithTurn(tasks));
    const stream = seedTask(tasks, { id: "stream", title: "Secrets", status: "queued" });
    setClock(40);
    tasks.close(stream.id, {
      status: "done",
      reason: "finished",
      actor: "host",
      data: { container: true },
    });
    expect(keptOf(db, stream.id).get("nothing-recorded")?.whole_minutes).toBe(40);
    // A part filed under the closed container opens it again.
    setClock(50);
    seedTask(tasks, {
      id: "part",
      title: "Rotate the keys",
      parentId: stream.id,
      status: "queued",
    });
    expect(tasks.get(stream.id)?.status).toBe("open");
    setClock(80);
    tasks.close("part", { status: "dropped", reason: "cancelled", actor: "captain" });
    tasks.close(stream.id, { status: "done", reason: "finished", actor: "host" });

    const kept = keptOf(db, stream.id);
    expect(kept.size).toBe(TASK_TIME_LANES.length);
    expect(kept.get("waiting-in-line")).toMatchObject({ minutes: 80, whole_minutes: 80 });
  });

  it("closes the task and keeps nothing when the read fails", () => {
    const { db, tasks, setClock } = world();
    tasks.keepTimeAtClose(() => {
      throw new Error("the sessions could not be read");
    });
    const task = seedTask(tasks, { id: "lost", title: "Lost sessions", status: "queued" });
    setClock(10);
    tasks.close(task.id, { status: "done", reason: "finished", actor: "host" });
    expect(tasks.get(task.id)?.status).toBe("done");
    expect(keptOf(db, task.id).size).toBe(0);
  });

  it("goes with the task when the record is purged", () => {
    const { db, tasks, setClock } = world();
    tasks.keepTimeAtClose(readWithTurn(tasks));
    const task = seedTask(tasks, { id: "gone", title: "Gone", status: "queued" });
    setClock(10);
    tasks.close(task.id, { status: "done", reason: "finished", actor: "host" });
    expect(keptOf(db, task.id).size).toBe(TASK_TIME_LANES.length);
    tasks.archive.purge();
    expect(db.prepare("SELECT COUNT(*) AS n FROM task_time_totals").get()).toEqual({ n: 0 });
  });
});

/** A deterministic generator (mulberry32), so every run tries the same cases. */
function generator(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

// Formal verification, the read-back rule: for every task closed with the
// keeper in place, v_task_time_v1 gives back exactly the time read at its
// newest close - one row per lane, each lane's minutes its total, and the
// whole created to closed. Property test, seed 457: totals are milliseconds,
// unbounded, so no bounded check reaches them.
describe("v_task_time_v1 gives back what each close kept", () => {
  it("for 200 generated tasks, each closed one to three times", () => {
    const random = generator(457);
    const pick = (n: number) => Math.floor(random() * n);
    const { db, tasks, setClock } = world();
    let reads: { id: string; time: TaskTime }[] = [];
    let records: TimeRecordSpan[] = [];
    tasks.keepTimeAtClose((record) => {
      const time = taskTimeOf({
        from: record.createdAt,
        to: record.closedAt ?? record.createdAt,
        open: false,
        records,
      });
      reads.push({ id: record.id, time });
      return time;
    });
    for (let n = 0; n < 200; n += 1) {
      const start = n * 2_000;
      setClock(start);
      // Up to eight spans of any kind, some still running, some past a close, any to the millisecond.
      records = Array.from({ length: pick(9) }, () => {
        const from = at(start) + pick(1_200 * MIN);
        return {
          record: TASK_TIME_RECORDS[pick(TASK_TIME_RECORDS.length)] ?? "crew-turn",
          from,
          to: random() < 0.2 ? null : from + pick(400 * MIN),
        };
      });
      reads = [];
      const id = `case-${n}`;
      seedTask(tasks, { id, title: `Case ${n}`, status: "queued" });
      const closes = 1 + pick(3);
      for (let close = 0; close < closes; close += 1) {
        const opens = start + close * 600;
        if (close > 0) {
          // A part filed under the closed container opens it again.
          setClock(opens);
          const part = `${id}-part-${close}`;
          seedTask(tasks, { id: part, title: "Part", parentId: id, status: "queued" });
          tasks.close(part, { status: "dropped", reason: "cancelled", actor: "host" });
        }
        setClock(opens + 1 + pick(500));
        tasks.close(id, {
          status: "done",
          reason: "finished",
          actor: "host",
          data: { container: true },
        });
      }
      const own = reads.filter((read) => read.id === id);
      expect(own, id).toHaveLength(closes);
      const newest = own.at(-1)?.time;
      expect(newest, id).toBeDefined();
      const kept = keptOf(db, id);
      expect(kept.size, id).toBe(TASK_TIME_LANES.length);
      for (const lane of newest?.lanes ?? [])
        expect(kept.get(lane.lane)?.minutes, `${id} ${lane.lane}`).toBe(lane.totalMs / MIN);
      for (const row of kept.values())
        expect(row.whole_minutes, id).toBe(((newest?.to ?? 0) - (newest?.from ?? 0)) / MIN);
    }
  });
});

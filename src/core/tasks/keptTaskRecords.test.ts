import { copyFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { openDatabase } from "../storage/db";
import { KEPT_CLOSED, KeptTaskRecords } from "../storage/keptTaskRecords";
import { type TaskRecord, type TaskStatus, TaskStore } from "../storage/taskRecords";
import { seedProject } from "../workspace/seedProject";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";
import type { TaskWriter } from "./taskWriter";

/**
 * The kept copy's rule (docs/task-record.md, "The kept copy"; INF-8306's
 * approved plan, part 2): a task record read at any moment equals a fresh
 * build of that task's saved rows at that moment, delivery facts included.
 * Checked across seeded sequences of real TaskService writes, a write
 * another connection commits, a refused write and a reset, each followed by
 * reads of every kind compared with a store that keeps nothing.
 */

const SEED = 8306;
const SEQUENCES = 30;
const STEPS = 60;

/** A small deterministic generator (mulberry32): the same seed gives the same sequences. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (below: number) => Math.floor(next() * below),
    pick: <T>(items: readonly T[]): T | undefined =>
      items.length === 0 ? undefined : items[Math.floor(next() * items.length)],
  };
}

/** A record as a reader sees it: every field, its delivery facts composed. */
function seen(record: TaskRecord | undefined): unknown {
  return record === undefined ? undefined : JSON.parse(JSON.stringify(record));
}

const opened: Database.Database[] = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
});

/** A migrated saved record, copied for each sequence: migrating one takes about 0.3 s. */
let migrated: string | undefined;

function record() {
  if (!migrated) {
    const template = scratchDir("kept-task-records-template-");
    openDatabase(template).close();
    migrated = join(template, "firstmate.db");
  }
  const dir = scratchDir("kept-task-records-");
  copyFileSync(migrated, join(dir, "firstmate.db"));
  const db = openDatabase(dir);
  // Another connection to the same saved record, as a journey ages a fact in a running app's database.
  const other = new Database(join(dir, "firstmate.db"));
  opened.push(other, db);
  seedProject(db, {
    id: "r1",
    name: "gauge",
    path: "/work/gauge",
    delivery: "direct-pr",
    addedAt: 1,
  });
  let now = Date.UTC(2026, 11, 2, 17, 0, 0);
  const tasks = new TaskService({
    db,
    strict: true,
    repos: { get: (id) => (id === "r1" ? { delivery: "direct-pr" as const } : undefined) },
    now: () => (now += 1_000),
  });
  const store = (tasks as unknown as { writer: TaskWriter }).writer.store;
  /** Every task id this record has held, so reads also ask for tasks a reset removed. */
  const held = new Set<string>();
  return { db, other, tasks, store, fresh: new TaskStore(db), held };
}

type Fixture = ReturnType<typeof record>;

const STATUSES: TaskStatus[] = ["open", "active", "done", "dropped"];

/** Every read kind the kept copy serves, each compared with the same read of a store that keeps nothing. */
function checkReads(
  { tasks, store, fresh, held }: Fixture,
  random: ReturnType<typeof generator>,
  where: string,
): void {
  for (const task of fresh.list()) held.add(task.id);
  const ids = [...held];
  const some = ids.filter(() => random.next() < 0.4);
  const one = random.pick(ids) ?? "none";
  const statuses = STATUSES.filter(() => random.next() < 0.5);
  const reads: [string, () => unknown, () => unknown][] = [
    ["get", () => seen(tasks.get(one)), () => seen(fresh.get(one))],
    [
      "byKey",
      () => seen(tasks.byKey(fresh.get(one)?.key ?? "NONE-1")),
      () => seen(fresh.byKey(fresh.get(one)?.key ?? "NONE-1")),
    ],
    [
      "listLive",
      () => tasks.listLive().map(seen),
      () => fresh.listByStatus("open", "active").map(seen),
    ],
    ["listOpen", () => tasks.listOpen().map(seen), () => fresh.listByStatus("open").map(seen)],
    [
      "listActive",
      () => tasks.listActive().map(seen),
      () => fresh.listByStatus("active").map(seen),
    ],
    [
      "listByStatus",
      () => store.listByStatus(...statuses).map(seen),
      () => fresh.listByStatus(...statuses).map(seen),
    ],
    ["getMany", () => tasks.getMany(some).map(seen), () => fresh.getMany(some).map(seen)],
    [
      "getAmong",
      () => store.getAmong(some, statuses).map(seen).sort(byId),
      () => fresh.getAmong(some, statuses).map(seen).sort(byId),
    ],
    [
      "listChildren",
      () => tasks.graph.children(one).map(seen),
      () => fresh.listChildren(one).map(seen),
    ],
    [
      "listLiveChildren",
      () => tasks.graph.openChildren(one).map(seen),
      () => fresh.listLiveChildren(one).map(seen),
    ],
    ["list", () => tasks.list().map(seen), () => fresh.list().map(seen)],
  ];
  const chosen = reads.filter(() => random.next() < 0.6);
  const run = () => {
    for (const [name, kept, built] of chosen) expect(kept(), `${where}: ${name}`).toEqual(built());
  };
  // Reads share one synchronous projection on the board's and the passes' paths.
  if (random.next() < 0.3) tasks.readProjection(run);
  else run();
}

function byId(a: unknown, b: unknown): number {
  return String((a as { id: string }).id).localeCompare(String((b as { id: string }).id));
}

class RolledBack extends Error {}

/** One generated write, of one of the kinds that change what a record reads. */
function write(fixture: Fixture, random: ReturnType<typeof generator>, step: number): string {
  const { tasks, other, fresh } = fixture;
  const all = fresh.list();
  const live = all.filter((task) => task.status === "open" || task.status === "active");
  const any = random.pick(all);
  const target = random.pick(live);
  const roll = random.int(16);
  try {
    if (roll === 0 || all.length < 3) {
      const id = `task-${step}-${random.int(1_000)}`;
      const parent = random.next() < 0.4 ? random.pick(all)?.id : undefined;
      tasks.create({
        id,
        title: `Fix the gauge reading ${step}`,
        prompt: "p",
        repoId: random.next() < 0.7 ? "r1" : null,
        parentId: parent ?? null,
        status: random.next() < 0.5 ? "active" : "open",
      });
      return "spawn";
    }
    if (!any) return "nothing";
    switch (roll) {
      case 1:
        tasks.updateFields(
          any.id,
          { title: `Read the gauge ${step}`, priority: random.int(4) },
          "firstmate",
        );
        return "patch";
      case 2:
        seedDelivery(tasks, any.id, {
          mode: "direct-pr",
          prNumber: random.int(50),
          headSha: String(random.int(10)).repeat(40),
        });
        return "delivery";
      case 3:
        if (!target) return "nothing";
        tasks.close(target.id, {
          status: random.next() < 0.5 ? "done" : "dropped",
          reason: random.next() < 0.5 ? "merged" : "cancelled",
          actor: "host",
        });
        return "close";
      case 4: {
        const to = random.pick(all);
        if (!to || to.id === any.id) return "nothing";
        if (random.next() < 0.6)
          tasks.graph.link(any.id, to.id, "blocks", "firstmate", random.next() < 0.5);
        else tasks.graph.unlink(any.id, to.id, "blocks", "firstmate");
        return "relationship";
      }
      case 5:
        tasks.note(any.id, `The gauge read ${random.int(100)}`, { news: random.next() < 0.5 });
        return "event";
      case 6:
        if (!target) return "nothing";
        if (random.next() < 0.5) tasks.turns.setActivity(target.id, "running");
        else tasks.turns.markIdle(target.id);
        return "execution";
      case 7:
        if (!target) return "nothing";
        tasks.turns.recordReport(target.id, { text: `Found ${random.int(9)} readings.` });
        return "report";
      case 8:
        other
          .prepare("UPDATE tasks SET title = ?, priority = ? WHERE id = ?")
          .run(`Set by another connection ${step}`, random.int(4), any.id);
        return "other connection";
      case 9:
        // A refused write: its patch rolls back with it, so nothing it read may be kept.
        tasks.updateFields(
          any.id,
          { title: `Never saved ${step}`, basis: "NOPE-404" },
          "firstmate",
        );
        return "refused";
      case 10:
        if (random.next() < 0.5) tasks.refreshPresentation(live.map((task) => task.id));
        else tasks.invalidatePresentation();
        return "presentation";
      case 11: {
        const parent = random.pick(all);
        if (!parent || parent.id === any.id) return "nothing";
        tasks.updateFields(any.id, { parent: parent.key }, "firstmate");
        return "parent";
      }
      case 12: {
        // A basis lives in the task's references, written past `TaskStore.update`.
        const basis = random.pick(all);
        if (!basis || basis.id === any.id) return "nothing";
        tasks.updateFields(any.id, { basis: random.next() < 0.8 ? basis.key : "" }, "firstmate");
        return "basis";
      }
      case 13:
        // A caller's transaction around a task write rolls back after reading what it wrote.
        try {
          fixture.db.transaction(() => {
            tasks.updateFields(any.id, { title: `Rolled back ${step}` }, "firstmate");
            tasks.get(any.id);
            tasks.listLive();
            tasks.graph.children(any.parentId ?? any.id);
            throw new RolledBack();
          })();
        } catch (caught) {
          if (!(caught instanceof RolledBack)) throw caught;
        }
        return "rolled back";
      case 14:
        // A spawn that never ran is erased: its change names the task as removed.
        tasks.archive.discardFailedSpawn(any.id);
        return "removed";
      default:
        if (random.next() < 0.15) {
          tasks.archive.purge();
          return "reset";
        }
        return "nothing";
    }
  } catch {
    // A refusal (a closed task's spec, a cycle, an unknown basis) rolls its write back.
    return "refusal";
  }
}

describe("the kept task records", () => {
  it("reads every task as a fresh build of its saved rows, across seeded sequences of writes", () => {
    const random = generator(SEED);
    const kinds = new Map<string, number>();
    let reads = 0;
    for (let sequence = 0; sequence < SEQUENCES; sequence += 1) {
      const fixture = record();
      for (let step = 0; step < STEPS; step += 1) {
        // Reads first, so the kept copy holds records the write may change.
        checkReads(fixture, random, `seed ${SEED}, sequence ${sequence}, before step ${step}`);
        const kind = write(fixture, random, step);
        kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
        checkReads(
          fixture,
          random,
          `seed ${SEED}, sequence ${sequence}, after ${kind} at step ${step}`,
        );
        reads += 2;
      }
      fixture.db.close();
      fixture.other.close();
      opened.splice(0);
    }
    // Every write kind ran, so the rule was checked against each one's drop.
    for (const kind of [
      "spawn",
      "patch",
      "delivery",
      "close",
      "relationship",
      "event",
      "execution",
      "report",
      "other connection",
      "presentation",
      "parent",
      "basis",
      "rolled back",
      "removed",
      "reset",
    ])
      expect(kinds.get(kind) ?? 0, kind).toBeGreaterThan(0);
    expect(kinds.get("refusal") ?? 0).toBeGreaterThan(0);
    console.info(
      JSON.stringify({
        intent: "INF-8306 kept equals fresh",
        seed: SEED,
        sequences: SEQUENCES,
        steps: STEPS,
        readRounds: reads,
        writes: Object.fromEntries(kinds),
      }),
    );
  });

  it("freezes a kept record in strict mode, so a caller that changes one fails", () => {
    const { tasks } = record();
    tasks.create({ id: "gauge", title: "Fix the gauge", prompt: "p", repoId: "r1" });
    seedDelivery(tasks, "gauge", { mode: "direct-pr", prNumber: 7, headSha: "a".repeat(40) });
    const kept = tasks.get("gauge");
    if (!kept) throw new Error("the created task is missing");
    expect(() => {
      kept.title = "Changed by a reader";
    }).toThrow(TypeError);
    expect(() => {
      kept.delivery = null;
    }).toThrow(TypeError);
    expect(() => {
      if (kept.delivery) kept.delivery.prNumber = 8;
    }).toThrow(TypeError);
    expect(tasks.get("gauge")).toMatchObject({ title: "Fix the gauge", delivery: { prNumber: 7 } });
  });

  it(`keeps the ${KEPT_CLOSED} most recently read closed tasks beside every live one`, () => {
    const { db } = record();
    const kept = new KeptTaskRecords(db);
    expect(kept.current()).toBe(true);
    const task = (id: string, status: TaskStatus) => ({ id, status }) as TaskRecord;
    kept.keep(task("live", "active"), false);
    for (let n = 0; n <= KEPT_CLOSED; n += 1) {
      kept.keep(task(`closed-${n}`, "done"), false);
      // Read again, the first closed task stays the most recently read.
      if (n === KEPT_CLOSED - 1) kept.get("closed-0");
    }
    expect(kept.get("live")?.id).toBe("live");
    expect(kept.get("closed-0")?.id).toBe("closed-0");
    expect(kept.get("closed-1")).toBeUndefined();
    expect(kept.get(`closed-${KEPT_CLOSED}`)?.id).toBe(`closed-${KEPT_CLOSED}`);
  });

  // INF-12444's approved plan, part kept-closed: the idle pass reads each
  // open waiting task's merged blocker every minute, and with more of them
  // than the closed bound each pass rebuilt every one from SQLite.
  it(`keeps every merged blocker the idle pass reads, past ${KEPT_CLOSED} of them`, () => {
    const { db, tasks } = record();
    const waiters = KEPT_CLOSED + 44;
    db.transaction(() => {
      for (let n = 0; n < waiters; n += 1) {
        seedTask(tasks, {
          id: `fix-${n}`,
          title: `Fix ${n}`,
          status: "queued",
          startPolicy: "on-request",
        });
        tasks.close(`fix-${n}`, { status: "done", reason: "merged", actor: "host" });
        seedTask(tasks, {
          id: `wait-${n}`,
          title: `Wait on issue ${n}`,
          status: "queued",
          startPolicy: "on-request",
          blockedBy: [`fix-${n}`],
        });
      }
    })();
    // As the idle pass reads: the open list, then each waiter's merged waits.
    const pass = () => {
      const merged = new Map<string, TaskRecord>();
      for (const waiter of tasks.listOpen()) {
        for (const blocker of tasks.graph.mergedWaits(waiter)) merged.set(blocker.id, blocker);
      }
      return merged;
    };
    const first = pass();
    expect(first.size).toBe(waiters);
    const second = pass();
    // A blocker built again from its rows is a new object; a kept one is the same.
    const rebuilt = [...second]
      .filter(([id, blocker]) => first.get(id) !== blocker)
      .map(([id]) => id);
    expect(rebuilt).toEqual([]);
  });
});

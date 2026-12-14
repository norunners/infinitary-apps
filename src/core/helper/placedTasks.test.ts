import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { PlacedTasks } from "./placedTasks";

// The resource sample reads the open tasks from memory, not from every
// task folder's state on each sample (INF-9323's plan, part
// open-tasks-in-memory).
describe("PlacedTasks open tasks", () => {
  const state = { turn: 3, seq: 41, kept: 41 };

  it("leaves out a task once its conversation is saved closed", () => {
    const tasks = new PlacedTasks(scratchDir("placed-open-close-"));
    tasks.writeState("a1b2c3d4", { ...state, closed: false });
    tasks.writeState("e5f6a7b8", { ...state, closed: false });
    expect(tasks.open()).toEqual(["a1b2c3d4", "e5f6a7b8"]);

    tasks.writeState("a1b2c3d4", { ...state, closed: true });

    expect(tasks.open()).toEqual(["e5f6a7b8"]);
  });

  it("adds a task whose folder it makes after the first read, and drops a removed one", () => {
    const tasks = new PlacedTasks(scratchDir("placed-open-new-"));
    tasks.writeState("a1b2c3d4", { ...state, closed: false });
    expect(tasks.open()).toEqual(["a1b2c3d4"]);

    tasks.ensure("c9d0e1f2");
    expect(tasks.open()).toEqual(["a1b2c3d4", "c9d0e1f2"]);

    tasks.remove("a1b2c3d4");
    expect(tasks.open()).toEqual(["c9d0e1f2"]);
  });

  it("keeps a closed task out when its folder is written again, until its folder is removed", () => {
    const tasks = new PlacedTasks(scratchDir("placed-open-closed-"));
    tasks.writeState("a1b2c3d4", { ...state, closed: true });
    expect(tasks.open()).toEqual([]);

    tasks.ensure("a1b2c3d4");
    tasks.applied("a1b2c3d4", "order-1", { ok: true });
    expect(tasks.open()).toEqual([]);

    tasks.remove("a1b2c3d4");
    tasks.ensure("a1b2c3d4");
    expect(tasks.open()).toEqual(["a1b2c3d4"]);
  });

  it("rebuilds the open tasks from the folders at a restart", () => {
    const dataDir = scratchDir("placed-open-restart-");
    const before = new PlacedTasks(dataDir);
    before.writeState("a1b2c3d4", { ...state, closed: true });
    before.writeState("e5f6a7b8", { ...state, closed: false });
    before.ensure("c9d0e1f2");
    expect(before.open()).toEqual(["c9d0e1f2", "e5f6a7b8"]);
    // Another run's writes after this one first read: only a restart sees them.
    writeFileSync(
      join(before.folders("e5f6a7b8").root, "state.json"),
      `${JSON.stringify({ ...state, closed: true })}\n`,
    );

    const after = new PlacedTasks(dataDir);

    expect(after.open()).toEqual(["c9d0e1f2"]);
  });
});

// The rule: after any order of making a task's folder, saving its state
// (never reopening a closed one), removing it, the first read and a
// restart, the open tasks are exactly the task folders on disk whose saved
// state is not closed. Writing an order into a folder (`applied`) makes the
// folder by the same path a save does, and syncs each line to disk, which
// costs milliseconds; the closed-task example above covers it.
describe("PlacedTasks open tasks, every order of events", () => {
  const TASKS = ["a1b2c3d4", "e5f6a7b8"] as const;
  type Task = (typeof TASKS)[number];
  type Step =
    | { kind: "ensure" | "save-open" | "save-closed" | "remove"; task: Task }
    | { kind: "read" }
    | { kind: "restart" };
  const STEPS: Step[] = [
    ...TASKS.flatMap((task) =>
      (["ensure", "save-open", "save-closed", "remove"] as const).map((kind) => ({
        kind,
        task,
      })),
    ),
    { kind: "read" },
    { kind: "restart" },
  ];
  const BOUND = 3;
  const state = { turn: 1, seq: 1, kept: 1 };

  it(`keeps the open tasks equal to the folders not saved closed, for every order of up to ${BOUND} steps over two tasks`, () => {
    const root = scratchDir("placed-open-orders-");
    let cases = 0;
    const run = (steps: Step[]) => {
      const dataDir = join(root, String(cases++));
      let tasks = new PlacedTasks(dataDir);
      // The test's own record of each task: whether its folder is there, and whether saved closed.
      const folder = new Map<Task, boolean>();
      const closed = new Map<Task, boolean>();
      for (const step of steps) {
        if (step.kind === "read") tasks.open();
        else if (step.kind === "restart") tasks = new PlacedTasks(dataDir);
        else if (step.kind === "ensure") {
          tasks.ensure(step.task);
          folder.set(step.task, true);
        } else if (step.kind === "save-open") {
          tasks.writeState(step.task, { ...state, closed: false });
          folder.set(step.task, true);
        } else if (step.kind === "save-closed") {
          tasks.writeState(step.task, { ...state, closed: true });
          folder.set(step.task, true);
          closed.set(step.task, true);
        } else {
          tasks.remove(step.task);
          folder.set(step.task, false);
          closed.set(step.task, false);
        }
      }
      const expected = TASKS.filter((task) => folder.get(task) && !closed.get(task));
      expect(
        tasks.open(),
        steps.map((step) => ("task" in step ? `${step.kind} ${step.task}` : step.kind)).join(", "),
      ).toEqual(expected);
    };
    const extend = (steps: Step[], closedNow: Set<Task>) => {
      const last = steps.at(-1)?.kind;
      // The check itself reads, so an order ending in a read is the same case as one without it.
      if (last !== "read") run(steps);
      if (steps.length === BOUND) return;
      for (const step of STEPS) {
        // A closed conversation opens no more: no save reopens it while its folder stays.
        if (step.kind === "save-open" && closedNow.has(step.task)) continue;
        // A restart before anything, and a second read or restart in a row, change nothing.
        if (step.kind === "restart" && (last === undefined || last === "restart")) continue;
        if (step.kind === "read" && last === "read") continue;
        // The two tasks are interchangeable: each order counts once, with the first task first.
        if ("task" in step && step.task === TASKS[1] && !steps.some((done) => "task" in done))
          continue;
        const next = new Set(closedNow);
        if (step.kind === "save-closed") next.add(step.task);
        if (step.kind === "remove") next.delete(step.task);
        extend([...steps, step], next);
      }
    };
    extend([], new Set());
    expect(cases).toBe(416);
  });
});

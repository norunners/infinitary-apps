import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { type LoadRun, loadRunWords } from "@shared/load";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  JOURNAL_FILE,
  type LoadClaimAnswer,
  type LoadJobs,
  type LoadJournalEntry,
  LoadLine,
} from "./loadLine";
import { loadLargeWords } from "./loadWords";
import { type ProcessReading, processesFromPs } from "./processResources";

// Which waiting run the line starts next: priority, task holding, join time and the 5-minute passing
// window (docs/heavy-runs.md, "Capacity and pressure"). The reading is the plan's worked
// 14-core Mac case that loadLine.test.ts also reads.
const reading: Extract<ResourceObservation, { status: "sampled" }> = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 0 },
  memory: {
    totalBytes: 24 * 1024 ** 3,
    freeBytes: 16 * 1024 ** 3,
    availableBytes: 16 * 1024 ** 3,
    memoryPressure: "normal",
  },
};
const lines: LoadLine[] = [];
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
});
function rowAt(rows: ProcessReading[], index: number): ProcessReading {
  const row = rows[index];
  if (!row) throw new Error("The recorded process identity is missing");
  return row;
}
/** A claim these tests expect a hold for: a readable table checked the caller. */
async function held(answer: Promise<LoadClaimAnswer>): Promise<LoadRun> {
  const run = await answer;
  if (!run.id) throw new Error("The claim was answered without a hold");
  return run;
}
const wall = Date.parse("2026-11-03T22:41:00-08:00");
const table = (text: string) => processesFromPs(text) ?? [];
function line(
  rows: () => ProcessReading[],
  jobs?: LoadJobs,
  now = () => 0,
  folder = scratchDir("unused-line-"),
  priority?: (taskId: string) => number | undefined,
) {
  const created = new LoadLine({
    stateFile: join(folder, "holds.json"),
    now,
    wallClock: () => wall,
    processes: async () => rows(),
    groupExists: () => true,
    ...(jobs ? { jobs } : {}),
    ...(priority ? { priority } : {}),
  });
  lines.push(created);
  const journal = (): LoadJournalEntry[] =>
    readFileSync(join(folder, JOURNAL_FILE), "utf8")
      .trim()
      .split("\n")
      .map((text) => JSON.parse(text));
  return { line: created, journal, folder };
}
const gib = 1024 ** 3;
const busy = { ...reading, cpu: { ...reading.cpu, idleFraction: 9.5 / 14 } };

describe("the line's order", () => {
  const minute = 60_000;
  // Recorded Mac rows: a crewmate's wrapper (parent 4210) leading each run's group.
  const leader = (pid: number) =>
    table(`  ${pid - 1}  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
${pid}  ${pid - 1}  ${pid} 0:00.03  3100 Tue Nov  3 21:25:10 2026
`);
  const without = (rows: ProcessReading[], pid: number) =>
    rows.filter((row) => row.group !== pid && row.pid !== pid - 1);

  it("releases a saved waiting run too big for its computer and refuses its next claim", async () => {
    const rows = leader(4403);
    const folder = scratchDir("too-big-line-");
    const group = rowAt(rows, 1);
    const demand = { cpu: 1, memoryBytes: 22 * gib };
    // Saved by a version that let it wait: 22 GiB is above 24 GiB less the 2.4 GiB margin.
    writeFileSync(
      join(folder, "holds.json"),
      JSON.stringify([
        {
          id: "3f6c1d2e-8a4b-4c5d-9e7f-1a2b3c4d5e6f",
          taskId: "INF-6381",
          demand,
          pid: group.pid,
          started: group.started,
          state: "waiting",
        },
      ]),
    );
    const f = line(
      () => rows,
      undefined,
      () => 0,
      folder,
    );
    expect(f.line.snapshot().runs).toHaveLength(1);
    f.line.observe(busy, rows);
    expect(f.line.snapshot().runs).toEqual([]);
    await expect(f.line.forTask("INF-6381").claim({ pid: group.pid, demand })).rejects.toThrow(
      "Declare at most 22118 MiB",
    );
    expect(f.journal()).toMatchObject([
      {
        event: "release",
        why: "it left the line: it declares more memory than this computer can ever give one run",
      },
      { event: "refuse", demand, why: expect.stringContaining("more than this computer") },
    ]);
  });

  it("lets a run that fits pass the first in line only during its first 5 minutes and journals the rule", async () => {
    let rows = [...leader(4302), ...leader(4403), ...leader(4503), ...leader(4603)];
    const clock = { now: 0 };
    const f = line(
      () => rows,
      undefined,
      () => clock.now,
    );
    f.line.observe(busy, rows);
    // 7.6 processors to give: A takes 4, so B's 6 does not fit and C's 2 does.
    const a = { pid: 4302, demand: { cpu: 4, memoryBytes: 2 * gib } };
    const b = { pid: 4403, demand: { cpu: 6, memoryBytes: 4 * gib } };
    const c = { pid: 4503, demand: { cpu: 2, memoryBytes: gib } };
    const d = { pid: 4603, demand: { cpu: 1, memoryBytes: gib } };
    expect((await f.line.forTask("A").claim(a)).state).toBe("running");
    const front = await f.line.forTask("B").claim(b);
    expect(front).toMatchObject({ state: "waiting", reason: "capacity", ahead: 0 });
    expect(
      f.journal().filter((entry) => entry.event === "blocked" && entry.taskId === "B"),
    ).toMatchObject([{ event: "blocked", passing: "window" }]);

    // A memory warning still starts nothing, not even a run that fits, and omits passing.
    f.line.observe({ ...busy, memory: { ...busy.memory, memoryPressure: "warning" } }, rows);
    expect(await f.line.forTask("C").claim(c)).toMatchObject({
      state: "waiting",
      reason: "pressure",
    });
    const pressureBlock = f
      .journal()
      .filter((entry) => entry.event === "blocked" && entry.taskId === "B")
      .at(-1);
    expect(pressureBlock).toMatchObject({ capacity: null, pressure: "warning" });
    expect(pressureBlock?.passing).toBeUndefined();

    clock.now = 4 * minute;
    f.line.observe(busy, rows);
    expect(f.line.snapshot().runs.map((run) => [run.taskId, run.state])).toEqual([
      ["A", "running"],
      ["B", "waiting"],
      ["C", "running"],
    ]);
    expect(
      f.journal().find((entry) => entry.event === "admit" && entry.taskId === "C"),
    ).toMatchObject({
      basis: "capacity",
      passed: front.id,
    });

    // After the 5-minute window, D fits the 1.6 processors left but waits behind B,
    // and B's blocked journal line records the closed passing rule once.
    clock.now = 5 * minute;
    f.line.observe(busy, rows);
    f.line.observe(busy, rows);
    expect(
      f
        .journal()
        .filter(
          (entry) =>
            entry.event === "blocked" && entry.taskId === "B" && entry.passing === "closed",
        ),
    ).toHaveLength(1);
    expect(await f.line.forTask("D").claim(d)).toMatchObject({
      state: "waiting",
      reason: "line",
      ahead: 1,
    });
    // A and C finish: B starts alone, then D fits beside it.
    rows = without(without(rows, 4302), 4503);
    f.line.observe(busy, rows);
    expect(f.line.snapshot().runs.map((run) => [run.taskId, run.state])).toEqual([
      ["B", "running"],
      ["D", "running"],
    ]);
  });

  it("starts the first in line under a stream of small runs once its window and the passed runs end", async () => {
    // The plan's model: A (4 processors) runs 5 minutes, B (6) waits, and a
    // 1-processor run that lasts 3 minutes arrives every minute.
    const smallRuns = 30;
    let rows = [...leader(4302), ...leader(4403)];
    for (let k = 0; k < smallRuns; k++) rows.push(...leader(5002 + 10 * k));
    const clock = { now: 0 };
    const f = line(
      () => rows,
      undefined,
      () => clock.now,
    );
    f.line.observe(busy, rows);
    await f.line.forTask("A").claim({ pid: 4302, demand: { cpu: 4, memoryBytes: 2 * gib } });
    await f.line.forTask("B").claim({ pid: 4403, demand: { cpu: 6, memoryBytes: 4 * gib } });
    // When each small run started, by its group.
    const running = new Map<number, number>();
    let started: number | undefined;
    let passed = 0;
    for (let at = 0; at < smallRuns && started === undefined; at++) {
      clock.now = at * minute;
      if (at === 5) rows = without(rows, 4302);
      for (const [pid, since] of running)
        if (at - since >= 3) {
          rows = without(rows, pid);
          running.delete(pid);
        }
      f.line.observe(busy, rows);
      const pid = 5002 + 10 * at;
      await f.line.forTask(`small-${pid}`).claim({ pid, demand: { cpu: 1, memoryBytes: gib / 4 } });
      const runs = f.line.snapshot().runs;
      if (runs.some((run) => run.taskId === "B" && run.state === "running")) started = at;
      for (const run of runs) {
        if (run.state !== "running" || started !== undefined) continue;
        const small = Number(run.taskId.slice("small-".length));
        if (
          run.taskId.startsWith("small-") &&
          !running.has(small) &&
          rows.some((row) => row.pid === small)
        ) {
          running.set(small, at);
          passed++;
        }
      }
    }
    expect(passed).toBeGreaterThan(0);
    expect(started).toBeDefined();
    expect(started).toBeLessThanOrEqual(5 + 3);
  });

  // INF-10591, the captain's plan and passing answer: waiting runs start by their task's
  // priority, then join time, and "only runs of its own priority pass it, for 5 minutes as now".
  it("starts a more urgent run that joined later first, and lets only runs of its priority pass it", async () => {
    let rows = [
      ...leader(4302),
      ...leader(4403),
      ...leader(4503),
      ...leader(4603),
      ...leader(4703),
    ];
    const priorities = new Map([
      ["C", 0],
      ["D", 3],
      ["E", 0],
    ]);
    const f = line(
      () => rows,
      undefined,
      () => 0,
      undefined,
      (taskId) => priorities.get(taskId),
    );
    f.line.observe(busy, rows);
    // 7.6 processors to give: A takes 4, leaving 3.6, so neither 6-processor run fits.
    expect(
      (await f.line.forTask("A").claim({ pid: 4302, demand: { cpu: 4, memoryBytes: gib } })).state,
    ).toBe("running");
    const b = await held(
      f.line.forTask("B").claim({ pid: 4403, demand: { cpu: 6, memoryBytes: gib } }),
    );
    expect(b).toMatchObject({ state: "waiting", ahead: 0, reason: "capacity" });
    expect(b.priority).toBeUndefined();
    const c = await held(
      f.line.forTask("C").claim({ pid: 4503, demand: { cpu: 6, memoryBytes: gib } }),
    );
    expect(c).toMatchObject({ state: "waiting", ahead: 0, reason: "capacity", priority: 0 });
    // The record's Run row says so first; a normal run's line says nothing of priority.
    expect(loadRunWords(c, "Mac mini")).toMatch(
      new RegExp(`^Waiting in line to run on Mac mini · ${m.uiTaskResourceRunUrgent()} · `),
    );
    expect(loadRunWords(b, "Mac mini")).not.toContain(m.uiTaskResourceRunUrgent());
    expect(f.line.snapshot().runs.find((run) => run.taskId === "B")).toMatchObject({
      ahead: 1,
      reason: "line",
    });
    // D fits the 3.6 processors left, but it is less urgent than C, first in line.
    expect(
      await f.line.forTask("D").claim({ pid: 4603, demand: { cpu: 1, memoryBytes: gib } }),
    ).toMatchObject({ state: "waiting", ahead: 2, reason: "line", priority: 3 });
    // E is as urgent as C and fits: it passes C inside C's window.
    expect(
      (await f.line.forTask("E").claim({ pid: 4703, demand: { cpu: 2, memoryBytes: gib } })).state,
    ).toBe("running");
    expect(f.journal().filter((entry) => entry.taskId === "C")).toMatchObject([
      { event: "wait", priority: 0, ahead: 0 },
      { event: "blocked", priority: 0, passing: "window" },
    ]);
    expect(
      f.journal().find((entry) => entry.event === "admit" && entry.taskId === "E"),
    ).toMatchObject({ priority: 0, basis: "capacity", passed: c.id });
    expect(
      f.journal().find((entry) => entry.event === "wait" && entry.taskId === "B")?.priority,
    ).toBeUndefined();

    // A and E finish: C starts alone, then B is first and D, less urgent, never passes it.
    rows = without(without(rows, 4302), 4703);
    f.line.observe(busy, rows);
    expect(
      f.line.snapshot().runs.map((run) => [run.taskId, run.state, run.ahead, run.reason]),
    ).toEqual([
      ["B", "waiting", 0, "capacity"],
      ["C", "running", 0, undefined],
      ["D", "waiting", 1, "line"],
    ]);
  });

  // INF-11418, the captain's "Least-held first".
  it("starts the run whose task holds the least memory first, and lets only such a run pass the first in line", async () => {
    let rows = [
      ...leader(4302),
      ...leader(4403),
      ...leader(4503),
      ...leader(4603),
      ...leader(4703),
    ];
    const f = line(
      () => rows,
      undefined,
      () => 0,
    );
    f.line.observe(busy, rows);
    // 7.6 processors to give: the lab's first run takes 2, leaving 5.6.
    expect(
      (await f.line.forTask("lab").claim({ pid: 4302, demand: { cpu: 2, memoryBytes: 4 * gib } }))
        .state,
    ).toBe("running");
    const b = await held(
      f.line.forTask("B").claim({ pid: 4403, demand: { cpu: 6, memoryBytes: gib } }),
    );
    expect(b).toMatchObject({ state: "waiting", ahead: 0, reason: "capacity" });
    // The lab's second run fits inside B's window, but the lab holds 4 GiB and B nothing.
    const second = await held(
      f.line.forTask("lab").claim({ pid: 4503, demand: { cpu: 1, memoryBytes: gib } }),
    );
    expect(second).toMatchObject({ state: "waiting", ahead: 1, reason: "line" });
    // C holds nothing, as B does, so it passes B.
    expect(
      (await f.line.forTask("C").claim({ pid: 4603, demand: { cpu: 1, memoryBytes: gib } })).state,
    ).toBe("running");
    expect(
      f.journal().find((entry) => entry.event === "admit" && entry.taskId === "C"),
    ).toMatchObject({ basis: "capacity", passed: b.id });
    // D joined after the lab's second run, and goes ahead of it: D's task holds nothing.
    await f.line.forTask("D").claim({ pid: 4703, demand: { cpu: 6, memoryBytes: gib } });
    expect(
      f.line
        .snapshot()
        .runs.filter((run) => run.state === "waiting")
        .map((run) => [run.taskId, run.ahead]),
    ).toEqual([
      ["B", 0],
      ["lab", 2],
      ["D", 1],
    ]);

    // The lab's first run and C end: the lab holds nothing, so its second run is back in
    // its arrival place, ahead of D, and starts beside B.
    rows = without(without(rows, 4302), 4603);
    f.line.observe(busy, rows);
    expect(f.line.snapshot().runs.map((run) => [run.taskId, run.state])).toEqual([
      ["B", "running"],
      ["lab", "running"],
      ["D", "waiting"],
    ]);
    expect(
      f.journal().find((entry) => entry.event === "admit" && entry.hold === second.id)?.passed,
    ).toBeUndefined();
  });

  // docs/heavy-runs.md, "Capacity and pressure": after a restart every run that could have
  // been first in line counts as past its window. A restored line knows only declarations,
  // while the line before it ranked tasks by measured memory.
  it("gives no new window after a restart to a run that was first in line by measured memory", async () => {
    // The X task's first run declares 2 GiB but its program holds 6 GiB.
    const heavy = table(`  4301  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
 4302  4301  4302 0:00.03  6291456 Tue Nov  3 21:25:10 2026
`);
    const rows = [...heavy, ...leader(4403), ...leader(4503), ...leader(4603), ...leader(4703)];
    const folder = scratchDir("restart-holdings-line-");
    const before = line(
      () => rows,
      undefined,
      () => 0,
      folder,
    );
    before.line.observe(busy, rows);
    // 7.6 processors to give: X1 and Y1 take 2 each, so the 6 X2 and Y2 ask for do not fit.
    await before.line.forTask("X").claim({ pid: 4302, demand: { cpu: 2, memoryBytes: 2 * gib } });
    await before.line.forTask("Y").claim({ pid: 4403, demand: { cpu: 2, memoryBytes: 4 * gib } });
    before.line.observe(busy, rows);
    await before.line.forTask("X").claim({ pid: 4503, demand: { cpu: 6, memoryBytes: gib } });
    await before.line.forTask("Y").claim({ pid: 4603, demand: { cpu: 6, memoryBytes: gib } });
    // X holds 6 GiB measured and Y 4 GiB, so Y2 is first in line though X2 joined first.
    expect(
      before.line
        .snapshot()
        .runs.filter((run) => run.state === "waiting")
        .map((run) => [run.taskId, run.ahead]),
    ).toEqual([
      ["X", 1],
      ["Y", 0],
    ]);
    before.line.dispose();

    const after = line(
      () => rows,
      undefined,
      () => 0,
      folder,
    );
    after.line.observe(busy, rows);
    // Y3 holds as little as Y2's task and fits, but Y2's window ended with the restart.
    expect(
      await after.line.forTask("Y").claim({ pid: 4703, demand: { cpu: 1, memoryBytes: gib } }),
    ).toMatchObject({ state: "waiting", reason: "line" });
  });

  // INF-11418, the captain's "P90 of all memory usage reads so far": a run's holding is the
  // larger of its declaration and the 90th percentile of its readings, so once a run has
  // ten readings one high reading moves no run in line.
  it("ranks a task by the 90th percentile of its runs' memory readings, not the latest or highest", async () => {
    const sized = (pid: number, kb: number) =>
      table(`  ${pid - 1}  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
 ${pid}  ${pid - 1}  ${pid} 0:00.03  ${kb} Tue Nov  3 21:25:10 2026
`);
    const gibKb = 1024 ** 2;
    let rows = [
      ...sized(4302, 2 * gibKb),
      ...sized(4403, 1.5 * gibKb),
      ...leader(4503),
      ...leader(4603),
    ];
    const f = line(
      () => rows,
      undefined,
      () => 0,
    );
    f.line.observe(busy, rows);
    // 7.6 processors to give: X1 and Y1 take 2 each, so the 6 X2 and Y2 ask for do not fit.
    await f.line.forTask("X").claim({ pid: 4302, demand: { cpu: 2, memoryBytes: gib } });
    await f.line.forTask("Y").claim({ pid: 4403, demand: { cpu: 2, memoryBytes: gib } });
    await f.line.forTask("X").claim({ pid: 4503, demand: { cpu: 6, memoryBytes: gib } });
    await f.line.forTask("Y").claim({ pid: 4603, demand: { cpu: 6, memoryBytes: gib } });
    const waiting = () =>
      f.line
        .snapshot()
        .runs.filter((run) => run.state === "waiting")
        .map((run) => [run.taskId, run.ahead]);
    // Nineteen readings: X holds 2 GiB and Y 1.5 GiB, so Y2 goes ahead of X2, which joined first.
    for (let reading = 0; reading < 19; reading++) f.line.observe(busy, rows);
    expect(waiting()).toEqual([
      ["X", 1],
      ["Y", 0],
    ]);
    // One reading of 8 GiB is Y's latest and highest, but not its 90th percentile of 20.
    rows = [...without(rows, 4403), ...sized(4403, 8 * gibKb)];
    f.line.observe(busy, rows);
    expect(waiting()).toEqual([
      ["X", 1],
      ["Y", 0],
    ]);
    // A reading with no process table measures nothing and moves nothing.
    f.line.observe(busy, null);
    expect(waiting()).toEqual([
      ["X", 1],
      ["Y", 0],
    ]);
  });

  it("keeps a first run's used window when a more urgent run puts it back, and never moves a running run", async () => {
    let rows = [
      ...leader(4302),
      ...leader(4403),
      ...leader(4503),
      ...leader(4603),
      ...leader(4703),
    ];
    const clock = { now: 0 };
    const priorities = new Map([["C", 0]]);
    const f = line(
      () => rows,
      undefined,
      () => clock.now,
      undefined,
      (taskId) => priorities.get(taskId),
    );
    f.line.observe(busy, rows);
    await f.line.forTask("A").claim({ pid: 4302, demand: { cpu: 4, memoryBytes: gib } });
    const b = await held(
      f.line.forTask("B").claim({ pid: 4403, demand: { cpu: 6, memoryBytes: gib } }),
    );
    // B is first for 3 minutes, then C, more urgent, joins ahead of it.
    clock.now = 3 * minute;
    f.line.observe(busy, rows);
    expect(
      await f.line.forTask("C").claim({ pid: 4503, demand: { cpu: 6, memoryBytes: gib } }),
    ).toMatchObject({ state: "waiting", ahead: 0 });
    // At 4 minutes A finishes and C starts alone; B is first again with 2 minutes of window left.
    clock.now = 4 * minute;
    rows = without(rows, 4302);
    f.line.observe(busy, rows);
    expect(f.line.snapshot().runs.map((run) => [run.taskId, run.state])).toEqual([
      ["B", "waiting"],
      ["C", "running"],
    ]);
    // C's wrapper asks again and is told to start, so its admission never lapses.
    expect(
      (await f.line.forTask("C").claim({ pid: 4503, demand: { cpu: 6, memoryBytes: gib } })).state,
    ).toBe("running");
    // 1.6 processors beside C. At 5 minutes 30 seconds F fits and passes B.
    clock.now = 5 * minute + 30_000;
    f.line.observe(busy, rows);
    expect(
      (await f.line.forTask("F").claim({ pid: 4603, demand: { cpu: 1, memoryBytes: gib } })).state,
    ).toBe("running");
    expect(
      f.journal().find((entry) => entry.event === "admit" && entry.taskId === "F"),
    ).toMatchObject({ passed: b.id });
    // At 6 minutes B's window is used up, 3 minutes then 2, so G fits the 0.6 left and waits.
    clock.now = 6 * minute;
    f.line.observe(busy, rows);
    expect(
      await f.line.forTask("G").claim({ pid: 4703, demand: { cpu: 0.5, memoryBytes: gib } }),
    ).toMatchObject({ state: "waiting", ahead: 1, reason: "line" });

    // C falls to low and G rises to urgent: C keeps running, and G is first and starts.
    priorities.set("C", 3);
    priorities.set("G", 0);
    f.line.reconsider();
    expect(f.line.snapshot().runs.map((run) => [run.taskId, run.state, run.priority])).toEqual([
      ["B", "waiting", undefined],
      ["C", "running", 3],
      ["F", "running", undefined],
      ["G", "running", 0],
    ]);
  });

  // Formal verification (INF-9271, INF-10591): seeded property check of the line's ordering
  // rules over generated sequences of arrivals with generated task priorities, completions,
  // clock steps, pressure readings, priority changes and restarts, against the real LoadLine.
  // 1. A run never starts while a more urgent run that joined before that start waits in line.
  // 2. A run passes the first in line only if it is as urgent, fits, and the first in line's
  //    5 minutes as first, counted without the time a more urgent run held it back, are not over.
  // 3. A priority change never stops, pauses or puts back a running run.
  it("obeys the priority order and the 5-minute passing rule across generated sequences of arrivals, priorities, clocks, pressure and restarts", async () => {
    const fiveMinutesMs = 5 * 60_000;
    const seed = 20261205;
    const cases = Number(process.env.LOAD_LINE_PROPERTY_CASES ?? 120);
    let state = seed >>> 0;
    const next = (): number => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;

    const idleChoices = [0, 0.25, 0.5, 0.7, 0.9] as const;
    const cpuChoices = [1, 2, 3, 4, 6, 8] as const;
    const memChoices = [0.25 * gib, gib, 2 * gib, 4 * gib, 8 * gib] as const;
    // Most tasks keep the default; the rest spread over the other three.
    const priorityChoices = [0, 1, 2, 2, 2, 3] as const;

    for (let c = 0; c < cases; c++) {
      const folder = scratchDir(`prop-order-${c}-`);
      const clock = { now: 0 };
      let rows: ProcessReading[] = [];
      // The task record: what the line reads on every pass.
      const priorities = new Map<string, number>();
      const priorityOf = (taskId: string) => priorities.get(taskId) ?? 2;
      const open = () =>
        line(
          () => rows,
          undefined,
          () => clock.now,
          folder,
          (taskId) => priorities.get(taskId),
        );
      let activeLine = open();
      let currentObs = { ...busy, cpu: { ...busy.cpu, idleFraction: pick(idleChoices) } };
      let obsAt = clock.now;
      activeLine.line.observe(currentObs, rows);

      // Independent oracle state derived only from observed queue transitions.
      // These wrappers never ask again after their first claim, so an admission
      // that claim did not answer lapses after two minutes, and a lapsed run is
      // out of line until a restart (docs/heavy-runs.md, "Asking and running").
      const lapsed = new Set<string>();
      const inLine = (run: LoadRun) => run.state === "waiting" && !lapsed.has(run.id);
      // The oracle's own order: most urgent first, then the saved (arrival) order.
      const ranked = (runs: readonly LoadRun[]) =>
        runs
          .map((run, index) => ({ run, index }))
          .filter(({ run }) => inLine(run))
          .sort((a, b) => priorityOf(a.run.taskId) - priorityOf(b.run.taskId) || a.index - b.index)
          .map(({ run }) => run);
      let frontId: string | undefined;
      let frontSince = 0;
      // Window time used by runs a more urgent run put back while they were first.
      const used = new Map<string, number>();
      let nextPid = 6002;
      const pidByTask = new Map<string, number>();

      const syncFront = (runs: readonly LoadRun[]) => {
        const order = ranked(runs);
        const waiting = new Set(order.map((run) => run.id));
        for (const id of used.keys()) if (!waiting.has(id)) used.delete(id);
        const first = order[0];
        if (first?.id === frontId) return;
        if (frontId !== undefined && waiting.has(frontId))
          used.set(frontId, clock.now - frontSince);
        if (!first) {
          frontId = undefined;
          frontSince = 0;
          return;
        }
        frontId = first.id;
        frontSince = clock.now - (used.get(first.id) ?? 0);
        used.delete(first.id);
      };
      const windowSince = (id: string, prevFrontId: string | undefined, prevSince: number) =>
        prevFrontId === id ? prevSince : clock.now - (used.get(id) ?? 0);

      const readJournal = (): LoadJournalEntry[] => {
        try {
          return activeLine.journal();
        } catch {
          return [];
        }
      };
      const freshReading = (pressureShare: number) => {
        const pressure =
          next() < pressureShare ? (next() < 0.5 ? "warning" : "critical") : ("normal" as const);
        currentObs = {
          ...busy,
          cpu: { ...busy.cpu, idleFraction: pick(idleChoices) },
          memory: { ...busy.memory, memoryPressure: pressure },
        };
        obsAt = clock.now;
      };

      for (let step = 0; step < 16; step++) {
        let beforeRuns = activeLine.line.snapshot().runs;
        let beforeJournalLen = readJournal().length;
        let prevFrontId = frontId;
        let prevFrontSince = frontSince;

        // Choose a clock delta, frequently targeting the exact 5-minute boundary.
        const deltaKind = Math.floor(next() * 6);
        let delta = 0;
        if (deltaKind === 1) delta = 30_000;
        else if (deltaKind === 2) delta = 2 * minute;
        else if (deltaKind === 3 && prevFrontId && Number.isFinite(prevFrontSince))
          delta = Math.max(0, prevFrontSince + fiveMinutesMs - 1 - clock.now);
        else if (deltaKind === 4 && prevFrontId && Number.isFinite(prevFrontSince))
          delta = Math.max(0, prevFrontSince + fiveMinutesMs - clock.now);
        else if (deltaKind === 5) delta = 5 * minute + 1_000;
        clock.now += delta;

        const action = Math.floor(next() * 11);
        let changedPriority = false;
        let runningBeforeChange: string[] = [];

        if (action < 4) {
          // New run arrives, for a task of a generated priority, under a fresh or current reading.
          const refreshed = next() < 0.7;
          if (refreshed) freshReading(0.15);
          const pid = nextPid;
          nextPid += 10;
          const taskId = `t-${c}-${step}`;
          pidByTask.set(taskId, pid);
          priorities.set(taskId, pick(priorityChoices));
          rows = [...rows, ...leader(pid)];
          if (refreshed) activeLine.line.observe(currentObs, rows);
          await activeLine.line.forTask(taskId).claim({
            pid,
            demand: { cpu: pick(cpuChoices), memoryBytes: pick(memChoices) },
          });
        } else if (action < 6 && beforeRuns.length > 0) {
          // An existing run finishes (its process group exits).
          const ending = pick(beforeRuns);
          const pid = pidByTask.get(ending.taskId);
          if (pid !== undefined) rows = without(rows, pid);
          freshReading(0.15);
          activeLine.line.observe(currentObs, rows);
        } else if (action < 8) {
          // Fresh observation arrives with varied room or pressure.
          freshReading(0.2);
          activeLine.line.observe(currentObs, rows);
        } else if (action < 10 && beforeRuns.length > 0) {
          // A task's priority changes in the record, running or waiting, and the home reconsiders.
          // A pass first settles what the clock step alone does, such as a lapse.
          activeLine.line.reconsider();
          for (const entry of readJournal().slice(beforeJournalLen))
            if (entry.event === "lapse" && entry.hold) lapsed.add(entry.hold);
          beforeRuns = activeLine.line.snapshot().runs;
          beforeJournalLen = readJournal().length;
          syncFront(beforeRuns);
          prevFrontId = frontId;
          prevFrontSince = frontSince;
          runningBeforeChange = beforeRuns
            .filter((run) => run.state === "running")
            .map((run) => run.id);
          const changing = pick(beforeRuns);
          priorities.set(changing.taskId, pick([0, 1, 2, 3] as const));
          changedPriority = true;
          activeLine.line.reconsider();
        } else if (beforeRuns.some(inLine)) {
          // Restart LoadLine on the same holds file. Every run that could have been first,
          // the first waiting run of each priority, has no passing window left.
          activeLine.line.dispose();
          lapsed.clear();
          activeLine = open();
          const restored = activeLine.line.snapshot().runs;
          used.clear();
          const levels = new Set<number>();
          for (const run of restored) {
            if (run.state !== "waiting" || levels.has(priorityOf(run.taskId))) continue;
            levels.add(priorityOf(run.taskId));
            used.set(run.id, Infinity);
          }
          frontId = undefined;
          syncFront(restored);
          prevFrontId = frontId;
          prevFrontSince = frontSince;
          currentObs = {
            ...busy,
            cpu: { ...busy.cpu, idleFraction: pick(idleChoices) },
            memory: { ...busy.memory, memoryPressure: "normal" },
          };
          obsAt = clock.now;
          activeLine.line.observe(currentObs, rows);
          beforeRuns = restored;
        }

        const afterRuns = activeLine.line.snapshot().runs;
        const afterJournal = readJournal();
        const newEntries = afterJournal.slice(beforeJournalLen);
        for (const entry of newEntries)
          if (entry.event === "lapse" && entry.hold) lapsed.add(entry.hold);
        const beforeWaiting = ranked(beforeRuns);
        const beforeRunningCount = beforeRuns.filter((run) => run.state === "running").length;
        const newAdmits = newEntries.filter((entry) => entry.event === "admit");

        // Pressure or a stale reading admits nothing.
        const freshNormal =
          clock.now - obsAt <= 30_000 && currentObs.memory.memoryPressure === "normal";
        if (!freshNormal) expect(newAdmits).toHaveLength(0);

        // Rule 1: no start while a more urgent run that joined before it waits in line.
        const stillWaiting = afterRuns.filter(inLine);
        newEntries.forEach((entry, at) => {
          if (entry.event !== "admit") return;
          const priority = priorityOf(entry.taskId);
          expect(entry.priority ?? 2).toBe(priority);
          for (const run of stillWaiting) {
            const joinedAt = newEntries.findIndex(
              (other) => other.event === "wait" && other.hold === run.id,
            );
            if (joinedAt >= 0 && joinedAt > at) continue;
            expect(priorityOf(run.taskId)).toBeGreaterThanOrEqual(priority);
          }
        });

        // Rule 2: each pass is by a run as urgent as the first in line it passed, inside that run's window.
        for (const admit of newAdmits) {
          if (admit.passed === undefined) continue;
          const passed = [...beforeRuns, ...afterRuns].find((run) => run.id === admit.passed);
          expect(passed).toBeDefined();
          if (!passed) continue;
          expect(priorityOf(passed.taskId)).toBe(priorityOf(admit.taskId));
          expect(admit.basis).toBe("capacity");
          const since = windowSince(passed.id, prevFrontId, prevFrontSince);
          expect(clock.now - since).toBeLessThan(fiveMinutesMs);
          expect(beforeRunningCount > 0 || newAdmits.length > 1).toBe(true);
        }
        const afterWaitingFront = ranked(afterRuns)[0];
        if (afterWaitingFront) {
          const since = windowSince(afterWaitingFront.id, prevFrontId, prevFrontSince);
          const windowOpen = clock.now - since < fiveMinutesMs;
          // A run ranked behind a first in line that was already waiting starts only as its pass.
          const frontPriorIdx = beforeWaiting.findIndex((run) => run.id === afterWaitingFront.id);
          if (frontPriorIdx >= 0) {
            const behindPrior = new Set(beforeWaiting.slice(frontPriorIdx + 1).map((r) => r.id));
            for (const admit of newAdmits) {
              if (admit.hold && behindPrior.has(admit.hold)) {
                expect(windowOpen).toBe(true);
                expect(admit.passed).toBe(afterWaitingFront.id);
              }
            }
          }

          // The journal's blocked line records the exact passing rule.
          const lastBlocked = [...afterJournal]
            .reverse()
            .find((entry) => entry.event === "blocked" && entry.hold === afterWaitingFront.id);
          if (lastBlocked) {
            if (lastBlocked.capacity === null) {
              expect(lastBlocked.passing).toBeUndefined();
            } else if (freshNormal) {
              expect(lastBlocked.passing).toBe(windowOpen ? "window" : "closed");
            }
          }
        }

        // Rule 3: a priority change leaves every running run running, with nothing released.
        if (changedPriority) {
          const runningAfter = new Set(
            afterRuns.filter((run) => run.state === "running").map((run) => run.id),
          );
          for (const id of runningBeforeChange) expect(runningAfter.has(id)).toBe(true);
          expect(
            newEntries.filter((entry) => entry.event === "release" || entry.event === "lapse"),
          ).toEqual([]);
        }

        syncFront(afterRuns);
      }
    }
  });

  it("counts only runs waiting before it, and the first in line carries the room it waits for", async () => {
    let rows = [...leader(4302), ...leader(4403), ...leader(4503), ...leader(4603)];
    const f = line(() => rows);
    f.line.observe(busy, rows);
    await f.line.forTask("A").claim({ pid: 4302, demand: { cpu: 3, memoryBytes: gib } });
    // The lone-run rule started A; with 7.6 to give, B's 3 fits beside it.
    await f.line.forTask("B").claim({ pid: 4403, demand: { cpu: 3, memoryBytes: gib } });
    // B's program exits, leaving a recorded helper in its group.
    rows = [
      ...rows.filter((row) => row.pid !== 4403),
      ...table("19260     1  4403 0:00.04  7980 Tue Nov  3 16:31:44 2026"),
    ];
    f.line.observe(busy, rows);
    const c = await held(
      f.line.forTask("C").claim({ pid: 4503, demand: { cpu: 6, memoryBytes: gib } }),
    );
    const d = await held(
      f.line.forTask("D").claim({ pid: 4603, demand: { cpu: 5, memoryBytes: gib } }),
    );
    expect(c).toMatchObject({ state: "waiting", ahead: 0, reason: "capacity" });
    expect(d).toMatchObject({ state: "waiting", ahead: 1, reason: "line" });
    expect(d.free).toBeUndefined();
    const free = c.free;
    if (!free) throw new Error("The first in line carries no room");
    // A's uncovered start is charged; B's exited program reserves nothing more.
    expect(free.cpu).toBe(4.6);
    expect(loadRunWords(c, "Mac mini")).toContain(
      m.uiTaskResourceRunFree({
        processors: 4.6,
        memory: formatNumber(free.memoryBytes / gib, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }),
      }),
    );
  });

  // INF-10863, the captain's pick: "the line warns a run whose ask fits only a nearly
  // empty computer, so its crewmate can ask less". On the 14-processor, 24 GiB reading an
  // empty computer gives one run 11.2 processors and 23,192,823,398 bytes (24 GiB less 10 percent).
  it("names the empty computer's room to a waiting run that asks more than half of it", async () => {
    const rows = [...leader(4302), ...leader(4403), ...leader(4503), ...leader(4603)];
    const f = line(() => rows);
    f.line.observe(busy, rows);
    const a = await held(
      f.line.forTask("A").claim({ pid: 4302, demand: { cpu: 10, memoryBytes: gib } }),
    );
    const b = await held(
      f.line.forTask("B").claim({ pid: 4403, demand: { cpu: 10, memoryBytes: gib } }),
    );
    const c = await held(
      f.line.forTask("C").claim({ pid: 4503, demand: { cpu: 5, memoryBytes: 12 * gib } }),
    );
    const d = await held(
      f.line.forTask("D").claim({ pid: 4603, demand: { cpu: 5, memoryBytes: 10 * gib } }),
    );
    // The lone-run rule started A, so its answer carries no warning.
    expect(a).toMatchObject({ state: "running" });
    expect(a).not.toHaveProperty("large");
    expect(b).toMatchObject({ state: "waiting", large: { cpu: 11.2 } });
    expect(c).toMatchObject({ state: "waiting", large: { memoryBytes: 23_192_823_398 } });
    expect(c).not.toHaveProperty("large.cpu");
    expect(d.state).toBe("waiting");
    expect(d).not.toHaveProperty("large");
  });

  it("tells the crewmate what its large ask costs and how to ask less", () => {
    const hold = "3f6c1d2e-8a4b-4c5d-9e7f-1a2b3c4d5e6f";
    expect(loadLargeWords(hold, { cpu: 10, memoryBytes: gib }, { cpu: 11.2 })).toBe(
      "This run asks for 10 of the 11.2 processors this computer gives one run with nothing else running. That is more than half, so it starts only when the line is nearly empty, and once it has been first in line for 5 minutes no run behind it starts. If the program can do its work with less, cancel it with infinitary-load-axi cancel 3f6c1d2e-8a4b-4c5d-9e7f-1a2b3c4d5e6f and run it again asking for less; it joins the end of the line.",
    );
    expect(
      loadLargeWords(
        hold,
        { cpu: 10, memoryBytes: 12 * gib },
        { cpu: 11.2, memoryBytes: 23_192_823_398 },
      ),
    ).toContain("asks for 10 of the 11.2 processors and 12288 of the 22118 MiB of memory this");
  });

  // INF-11418, the captain's "Least-held first": within one priority, a run starts ahead of
  // a run that ranks before it - its task holding less memory, or as little and joined
  // earlier - only as a pass of the first in line, by a run whose task holds no more than
  // the first in line's task.
  it("starts runs least-held first and passes the first in line only for a task holding no more, across generated arrivals, ends, readings and clocks", async () => {
    const seed = 20261210;
    const cases = Number(process.env.LOAD_LINE_PROPERTY_CASES ?? 120);
    let state = seed >>> 0;
    const next = (): number => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
    const cpuChoices = [1, 1, 2, 3, 4, 6] as const;
    const memChoices = [0.5 * gib, gib, 2_576_980_378, 4 * gib] as const;
    // Most groups use less than they declared, as the journal saw; some use more (3 GiB).
    const residentKbChoices = [3100, 3100, 3100, 3 * 1024 ** 2] as const;
    const idleChoices = [0.25, 0.5, 0.7, 0.9] as const;
    const deltas = [0, 0, 30_000, 2 * minute, 5 * minute + 1_000] as const;
    // A group whose leader's resident memory is `kb`, started by a wrapper of the crewmate's shell.
    const group = (pid: number, kb: number) =>
      table(`  ${pid - 1}  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
${pid}  ${pid - 1}  ${pid} 0:00.03  ${kb} Tue Nov  3 21:25:10 2026
`);
    let passes = 0;
    let passesChecked = 0;

    for (let c = 0; c < cases; c++) {
      const clock = { now: 0 };
      let rows: ProcessReading[] = [];
      const tasks = ["lab", "t1", "t2", "t3"].map((name) => `${name}-${c}`);
      const priorities = new Map(tasks.map((task) => [task, pick([1, 2, 2, 2] as const)]));
      const f = line(
        () => rows,
        undefined,
        () => clock.now,
        scratchDir(`least-held-${c}-`),
        (taskId) => priorities.get(taskId),
      );
      const reading = () => ({ ...busy, cpu: { ...busy.cpu, idleFraction: pick(idleChoices) } });
      const pidOf = new Map<string, number>();
      const kbOf = new Map<number, number>();
      // The resident memory each running run's group showed at each reading the line took.
      const reads = new Map<string, number[]>();
      const observe = () => {
        const running = f.line.snapshot().runs.filter((run) => run.state === "running");
        f.line.observe(reading(), rows);
        for (const run of running) {
          const pid = pidOf.get(run.id);
          const kb = pid === undefined ? undefined : kbOf.get(pid);
          if (kb !== undefined) reads.set(run.id, [...(reads.get(run.id) ?? []), kb * 1024]);
        }
      };
      // Nearest rank: the least reading at or above nine in ten of them.
      const p90 = (values: number[]) =>
        [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.9) - 1] ?? 0;
      observe();
      // No journal line yet is no file yet.
      const journal = (): LoadJournalEntry[] => {
        try {
          return f.journal();
        } catch {
          return [];
        }
      };
      const lapsed = new Set<string>();
      let nextPid = 7002;

      for (let step = 0; step < 18; step++) {
        clock.now += pick(deltas);
        const before = journal().length;
        const runs = f.line.snapshot().runs;
        const running = runs.filter((run) => run.state === "running");
        const action = next();
        if (action < 0.55) {
          // A run joins for one of four tasks, so a task often asks again while it runs.
          const pid = nextPid;
          nextPid += 10;
          const kb = pick(residentKbChoices);
          kbOf.set(pid, kb);
          rows = [...rows, ...group(pid, kb)];
          const run = await f.line
            .forTask(pick(tasks))
            .claim({ pid, demand: { cpu: pick(cpuChoices), memoryBytes: pick(memChoices) } });
          if (run.id) pidOf.set(run.id, pid);
        } else if (action < 0.8 && running.length > 0) {
          const ending = pick(running);
          const pid = pidOf.get(ending.id);
          if (pid !== undefined) rows = without(rows, pid);
          observe();
        } else {
          // A running group's memory moves, as a run's does between readings.
          const moving = running.length > 0 && next() < 0.5 ? pick(running) : undefined;
          const pid = moving ? pidOf.get(moving.id) : undefined;
          if (pid !== undefined) {
            const kb = pick(residentKbChoices);
            kbOf.set(pid, kb);
            rows = [...without(rows, pid), ...group(pid, kb)];
          }
          observe();
        }

        const after = f.line.snapshot().runs;
        const entries = journal().slice(before);
        for (const entry of entries)
          if (entry.event === "lapse" && entry.hold) lapsed.add(entry.hold);
        const admits = entries.filter((entry) => entry.event === "admit");
        const admitted = new Set(admits.map((entry) => entry.hold));
        // The line as this step's one pass found it: its starts not yet made.
        const atPass = after.map((run) =>
          admitted.has(run.id) ? { ...run, state: "waiting" as const } : run,
        );
        const holding = new Map<string, number>();
        for (const run of atPass) {
          if (run.state !== "running") continue;
          const bytes = Math.max(run.demand.memoryBytes, p90(reads.get(run.id) ?? []));
          holding.set(run.taskId, (holding.get(run.taskId) ?? 0) + bytes);
        }
        const order = atPass
          .map((run, index) => ({ run, index }))
          .filter(({ run }) => run.state === "waiting" && !lapsed.has(run.id))
          .sort(
            (a, b) =>
              (priorities.get(a.run.taskId) ?? 2) - (priorities.get(b.run.taskId) ?? 2) ||
              (holding.get(a.run.taskId) ?? 0) - (holding.get(b.run.taskId) ?? 0) ||
              a.index - b.index,
          )
          .map(({ run }) => run);
        const frontAt = order.findIndex((run) => !admitted.has(run.id));
        const front = frontAt < 0 ? undefined : order[frontAt];
        let last = -1;
        for (const entry of admits) {
          const at = order.findIndex((run) => run.id === entry.hold);
          const run = order[at];
          expect(run).toBeDefined();
          if (!run) continue;
          // The pass starts runs in its order.
          expect(at).toBeGreaterThan(last);
          last = at;
          if (front && at > frontAt) {
            passes++;
            expect(entry.passed).toBe(front.id);
            expect(priorities.get(run.taskId)).toBe(priorities.get(front.taskId));
            expect(holding.get(run.taskId) ?? 0).toBeLessThanOrEqual(
              holding.get(front.taskId) ?? 0,
            );
            if ((holding.get(front.taskId) ?? 0) > 0) passesChecked++;
          } else expect(entry.passed).toBeUndefined();
          holding.set(run.taskId, (holding.get(run.taskId) ?? 0) + run.demand.memoryBytes);
        }
      }
    }
    // The generated cases reach passes, including ones where the first in line's task holds memory.
    expect(passes).toBeGreaterThan(0);
    expect(passesChecked).toBeGreaterThan(0);
  });

  // INF-8949 fix 5, chosen by the captain: "keep a dropped wait's place for 2 minutes".
  // A crewmate's shell time limit stops a waiting wrapper; the run asked again rejoins.
  describe("a dropped wait's place", () => {
    const joinedAt = Date.parse("2026-12-04T11:00:00Z");
    function kept() {
      let rows = [...leader(4302), ...leader(4403), ...leader(4503)];
      const clock = { now: 0 };
      const folder = scratchDir("kept-place-");
      const created = new LoadLine({
        stateFile: join(folder, "holds.json"),
        now: () => clock.now,
        wallClock: () => joinedAt + clock.now,
        processes: async () => rows,
        groupExists: () => true,
      });
      lines.push(created);
      const pass = (ms: number) => {
        clock.now += ms;
        created.observe(busy, rows);
      };
      const set = (next: ProcessReading[]) => {
        rows = next;
      };
      return { line: created, rows: () => rows, set, pass, folder };
    }
    const b = { cpu: 6, memoryBytes: 4 * gib };

    it("rejoins at its old place and wait when its task asks again within 2 minutes", async () => {
      const f = kept();
      f.pass(0);
      // 7.6 processors to give: A takes 4, so B's 6 waits, and C's 6 waits behind it.
      await f.line.forTask("A").claim({ pid: 4302, demand: { cpu: 4, memoryBytes: gib } });
      expect(await f.line.forTask("B").claim({ pid: 4403, demand: b })).toMatchObject({
        state: "waiting",
        ahead: 0,
      });
      f.pass(minute);
      expect(
        await f.line.forTask("C").claim({ pid: 4503, demand: { cpu: 6, memoryBytes: gib } }),
      ).toMatchObject({ state: "waiting", ahead: 1 });

      // B's wrapper is stopped, and C moves up.
      f.set(without(f.rows(), 4403));
      f.pass(30_000);
      expect(f.line.snapshot().runs.map((run) => [run.taskId, run.ahead])).toEqual([
        ["A", 0],
        ["C", 0],
      ]);

      // Asked again 1 minute 59 seconds after it left, B is first again and has waited since it first joined.
      f.set([...f.rows(), ...leader(4406)]);
      f.pass(minute + 59_000);
      expect(await f.line.forTask("B").claim({ pid: 4406, demand: b })).toMatchObject({
        state: "waiting",
        ahead: 0,
        ageMs: 3 * minute + 29_000,
      });
      expect(f.line.snapshot().runs.map((run) => [run.taskId, run.ahead])).toEqual([
        ["A", 0],
        ["B", 0],
        ["C", 1],
      ]);
    });

    it("is gone after 2 minutes, and never taken by another declaration", async () => {
      const f = kept();
      f.pass(0);
      await f.line.forTask("A").claim({ pid: 4302, demand: { cpu: 4, memoryBytes: gib } });
      await f.line.forTask("B").claim({ pid: 4403, demand: b });
      f.pass(minute);
      await f.line.forTask("C").claim({ pid: 4503, demand: { cpu: 6, memoryBytes: gib } });
      f.set(without(f.rows(), 4403));
      f.pass(0);

      // Another declaration from B's task joins at the back and leaves the place kept.
      f.set([...f.rows(), ...leader(4406)]);
      expect(
        await f.line.forTask("B").claim({ pid: 4406, demand: { cpu: 5, memoryBytes: 4 * gib } }),
      ).toMatchObject({ state: "waiting", ahead: 1, ageMs: 0 });
      f.set(without(f.rows(), 4406));
      f.pass(2 * minute);

      // Two minutes after it left, B's own declaration joins at the back too.
      f.set([...f.rows(), ...leader(4409)]);
      expect(await f.line.forTask("B").claim({ pid: 4409, demand: b })).toMatchObject({
        state: "waiting",
        ahead: 1,
        ageMs: 0,
      });
      expect(f.line.snapshot().runs.map((run) => run.taskId)).toEqual(["A", "C", "B"]);
    });
  });
});

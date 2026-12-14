import { join } from "node:path";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { LoadLine } from "./loadLine";
import { type ProcessReading, processesFromPs } from "./processResources";

// INF-10198 finding 2, the captain's pick to build it: crewmates stopped their own heavy runs
// with pkill on command text and ended other tasks' runs. Two rules follow from it, each
// checked here on the real LoadLine with its process table and group signals stood in:
// only the task that owns a run can cancel it or see it, and a cancelled run keeps no place
// in the line whatever order its group's end, the sampler's pass and its wrapper's held
// claim come in (docs/heavy-runs.md, "Cancelling a run").
// Fixture: recorded Mac ps rows, a crewmate's wrapper (parent 4210) leading each run's group,
// and the 14-processor reading with 9.5 idle, so a 4-processor run starts and 6-processor
// runs wait behind it.

const gib = 1024 ** 3;
const reading: ResourceObservation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 9.5 / 14 },
  memory: {
    totalBytes: 24 * gib,
    freeBytes: 16 * gib,
    availableBytes: 16 * gib,
    memoryPressure: "normal",
  },
};
const leader = (pid: number): ProcessReading[] =>
  processesFromPs(`  ${pid - 1}  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
  ${pid}  ${pid - 1}  ${pid} 0:00.03  3100 Tue Nov  3 21:25:10 2026
`) ?? [];
const small = { cpu: 4, memoryBytes: gib };
const large = { cpu: 6, memoryBytes: 4 * gib };

const lines: LoadLine[] = [];
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
  vi.useRealTimers();
});

type Signal = "SIGTERM" | "SIGKILL";

/**
 * A line over the given groups. A signal ends its group at once unless `survives` names it;
 * the sampler's table changes only on `pass`, so a claim between them reads the table from
 * before the signal, as the app's sampler does.
 */
function setup(pids: number[], survives: (pid: number, signal: Signal) => boolean = () => false) {
  let rows = pids.flatMap(leader);
  const live = new Set(pids);
  const signals: [number, Signal][] = [];
  const clock = { now: 0 };
  let onSignal: (() => void) | undefined;
  const line = new LoadLine({
    stateFile: join(scratchDir("load-cancel-"), "holds.json"),
    now: () => clock.now,
    wallClock: () => clock.now,
    processes: async () => rows,
    groupExists: (pid) => live.has(pid),
    stopGroup: (pid, signal) => {
      signals.push([pid, signal]);
      if (survives(pid, signal)) return;
      live.delete(pid);
      rows = rows.filter((row) => row.group !== pid && row.pid !== pid - 1);
      onSignal?.();
    },
  });
  lines.push(line);
  const pass = (ms = 0) => {
    clock.now += ms;
    line.observe(reading, rows);
  };
  const add = (pid: number) => {
    rows = [...rows, ...leader(pid)];
    live.add(pid);
  };
  pass();
  return {
    line,
    signals,
    pass,
    add,
    replace: (next: ProcessReading[]) => {
      rows = next;
    },
    whenSignalled: (run: () => void) => {
      onSignal = run;
    },
  };
}

describe("who may cancel or list a run", () => {
  // Rule: only the task that owns a run can cancel it or see it listed, whichever task asks
  // and whichever hold id it names. Bounded check: every asking task among three (one with a
  // running run, one with two waiting runs, one with none) against every hold id in the line
  // and one the line never gave, 12 cases on a fresh line each.
  const owners = { A: [4302], B: [4403, 4503], C: [] as number[] };
  const askers = Object.keys(owners) as (keyof typeof owners)[];

  async function filled() {
    const f = setup([4302, 4403, 4503]);
    const ids = new Map<number, string>();
    for (const asker of askers)
      for (const pid of owners[asker]) {
        const run = await f.line
          .forTask(asker)
          .claim({ pid, demand: pid === 4302 ? small : large });
        if (!run.id) throw new Error("each run holds a place");
        ids.set(pid, run.id);
      }
    return { ...f, ids };
  }

  it("lists to each task exactly its own runs", async () => {
    const f = await filled();
    for (const asker of askers)
      expect(f.line.forTask(asker).groups()).toEqual(
        owners[asker].map((pid) => ({
          id: f.ids.get(pid),
          state: pid === 4302 ? "running" : "waiting",
          pid,
        })),
      );
  });

  const holds = [4302, 4403, 4503, 0];
  for (const asker of askers)
    for (const target of holds)
      it(`task ${asker} naming ${target ? `the run of group ${target}` : "an unknown hold"}`, async () => {
        const f = await filled();
        const hold = target ? (f.ids.get(target) ?? "") : "hold-the-line-never-gave";
        const before = f.line.snapshot().runs.map((run) => run.id);
        const owns = (owners[asker] as number[]).includes(target);
        const answer = f.line.forTask(asker).cancel(hold);
        if (!owns) {
          await expect(answer).rejects.toThrow(
            `This task has no run ${hold} in this computer's line`,
          );
          expect(f.signals).toEqual([]);
          expect(f.line.snapshot().runs.map((run) => run.id)).toEqual(before);
          return;
        }
        expect(await answer).toEqual({
          id: hold,
          state: target === 4302 ? "running" : "waiting",
          signal: "TERM",
        });
        expect(f.signals).toEqual([[target, "SIGTERM"]]);
        expect(f.line.snapshot().runs.map((run) => run.id)).toEqual(
          before.filter((id) => id !== hold),
        );
      });
});

describe("a cancelled run keeps no place", () => {
  // Rule: a waiting run its task cancelled keeps no place in the line, and its ended wrapper
  // cannot join it again, whatever order its group's end, the sampler's pass and the
  // wrapper's held claim come in. Bounded check: the sampler's pass during the signal's
  // grace, after the cancel answers, or not before the task asks again, each with and
  // without a held claim waiting: 6 orders. A task asking again with the same declaration
  // from a new group joins behind the run that joined a minute after the cancelled one, with
  // no time waited; a kept place would put it in front with its earlier wait.
  const when = ["during the grace", "after the answer", "not before the task asks again"];
  for (const passAt of when)
    for (const heldClaim of [true, false])
      it(`with the sampler's pass ${passAt}, ${heldClaim ? "with" : "without"} a held claim`, async () => {
        const f = setup([4302, 4403, 4503]);
        await f.line.forTask("A").claim({ pid: 4302, demand: small });
        const cancelled = await f.line.forTask("B").claim({ pid: 4403, demand: large });
        f.pass(60_000);
        await f.line.forTask("C").claim({ pid: 4503, demand: large });
        if (!cancelled.id) throw new Error("the run holds a place");
        const held = heldClaim
          ? f.line.forTask("B").claim({ pid: 4403, demand: large }, {})
          : undefined;
        const heldEnded = held?.then(
          () => "joined again",
          (error: Error) => error.message,
        );
        if (passAt === "during the grace") f.whenSignalled(() => f.pass());

        expect(await f.line.forTask("B").cancel(cancelled.id)).toMatchObject({
          state: "waiting",
          signal: "TERM",
        });
        // A wrapper the table still lists, as on Windows where the waiting wrapper outlives
        // the termination and asks again, reads why it may not join.
        if (heldEnded)
          expect(await heldEnded).toBe(
            passAt === "during the grace"
              ? "The run's process is not running; nothing started."
              : "This task cancelled the run while it waited in line, so it left the line; its program never started.",
          );
        if (passAt === "after the answer") f.pass();
        expect(f.line.snapshot().runs.map((run) => run.taskId)).toEqual(["A", "C"]);

        f.add(4406);
        expect(await f.line.forTask("B").claim({ pid: 4406, demand: large })).toMatchObject({
          state: "waiting",
          ahead: 1,
          ageMs: 0,
        });
        expect(f.line.snapshot().runs.map((run) => run.taskId)).toEqual(["A", "C", "B"]);
      });
});

describe("a group a termination signal does not end", () => {
  it("takes a kill signal after the grace, and says so", async () => {
    vi.useFakeTimers();
    const f = setup([4302], (_pid, signal) => signal === "SIGTERM");
    const run = await f.line.forTask("A").claim({ pid: 4302, demand: small });
    if (!run.id) throw new Error("the run holds a place");
    const answer = f.line.forTask("A").cancel(run.id);
    await vi.advanceTimersByTimeAsync(4_900);
    expect(f.signals).toEqual([[4302, "SIGTERM"]]);
    await vi.advanceTimersByTimeAsync(200);
    expect(await answer).toEqual({ id: run.id, state: "running", signal: "KILL" });
    expect(f.signals).toEqual([
      [4302, "SIGTERM"],
      [4302, "SIGKILL"],
    ]);
    expect(f.line.snapshot().runs).toEqual([]);
  });

  it("keeps a run whose group outlives the kill signal, and says it has not ended", async () => {
    vi.useFakeTimers();
    const f = setup([4302], () => true);
    const run = await f.line.forTask("A").claim({ pid: 4302, demand: small });
    if (!run.id) throw new Error("the run holds a place");
    const answer = f.line.forTask("A").cancel(run.id);
    const refused = expect(answer).rejects.toThrow(
      `The run ${run.id} took a kill signal and its group has not ended yet`,
    );
    await vi.advanceTimersByTimeAsync(7_200);
    await refused;
    expect(f.line.snapshot().runs.map((each) => each.id)).toEqual([run.id]);
  });
});

describe("a run that ends while its cancel looks", () => {
  it("says the run already ended and signals nothing", async () => {
    let rows = [...leader(4302)];
    const listing = deferred<ProcessReading[]>();
    const signals: unknown[] = [];
    let cancelling = false;
    const line = new LoadLine({
      stateFile: join(scratchDir("load-cancel-ended-"), "holds.json"),
      now: () => 0,
      wallClock: () => 0,
      processes: async () => (cancelling ? listing.promise : rows),
      groupExists: () => true,
      stopGroup: (...signal) => signals.push(signal),
    });
    lines.push(line);
    line.observe(reading, rows);
    const run = await line.forTask("A").claim({ pid: 4302, demand: small });
    if (!run.id) throw new Error("the run holds a place");
    cancelling = true;
    const answer = line.forTask("A").cancel(run.id);
    rows = [];
    line.observe(reading, rows);
    listing.resolve(rows);
    await expect(answer).rejects.toThrow(
      `The run ${run.id} has already ended; nothing was stopped.`,
    );
    expect(signals).toEqual([]);
  });

  it("never signals a group whose number another program now leads", async () => {
    const f = setup([4302]);
    const run = await f.line.forTask("A").claim({ pid: 4302, demand: small });
    if (!run.id) throw new Error("the run holds a place");
    // The same number, led by a program born an hour later: recorded Mac ps metadata.
    const reused =
      processesFromPs(`  4301  4210  4210 0:00.02  2800 Tue Nov  3 22:25:10 2026
  4302  4301  4302 0:00.03  3100 Tue Nov  3 22:25:10 2026
`) ?? [];
    f.replace(reused);
    expect(await f.line.forTask("A").cancel(run.id)).toEqual({
      id: run.id,
      state: "running",
      signal: "none",
    });
    expect(f.signals).toEqual([]);
  });
});

// #1139: a run's group can be left holding only zombies, exited processes whose parent
// outside the group never reaps them. Signal zero reads such a group as living (a Mac
// answers EPERM, Linux success), a Mac refuses any other signal to it with EPERM, and no
// signal ends it, so the cancel took a kill signal and then refused, keeping the run.
// Rule: a cancel signals a run's group only while a process in it lives, and the run leaves
// the line once none does, whether exited processes stay in the group or not.
// The kernel stand-in answers signals as the reproduction recorded on a Mac and on Linux;
// rows are recorded Mac ps metadata in that reproduction's shape: the wrapper 8290 leads
// nothing, its program leads group 8291, and the keeper 8288 outside the group started the
// group's other processes and never reaps them.
describe("a group left holding only exited processes (#1139)", () => {
  type Kernel = "mac" | "linux";
  const rows = (text: string) => processesFromPs(text) ?? [];
  const caller = rows(`  8290  8280  8280 0:00.02  2800 Sun Dec 13 11:28:26 2026 S
  8288  8280  8280 0:00.01  4096 Sun Dec 13 11:28:25 2026 S`);
  const leaders = {
    absent: [],
    living: rows("  8291  8290  8291 0:00.03 16064 Sun Dec 13 11:28:27 2026 S"),
    exited: rows("  8291  8290  8291 0:00.00     0 Sun Dec 13 11:28:27 2026 Z"),
  };
  const living = rows(`  8294  8288  8291 0:00.03 16064 Sun Dec 13 11:28:27 2026 S
  8295  8288  8291 0:00.01  7980 Sun Dec 13 11:28:28 2026 S`);
  const exited = rows(`  8297  8288  8291 0:00.00     0 Sun Dec 13 11:28:28 2026 Z
  8298  8288  8291 0:00.00     0 Sun Dec 13 11:28:29 2026 Z`);

  function kernel(on: Kernel, start: ProcessReading[]) {
    let table = start;
    const signals: [number, Signal][] = [];
    const inGroup = (group: number) => table.filter((row) => row.group === group);
    const line = new LoadLine({
      stateFile: join(scratchDir("load-cancel-zombies-"), "holds.json"),
      now: () => 0,
      wallClock: () => 0,
      processes: async () => table,
      groupExists: (group) => inGroup(group).length > 0,
      stopGroup: (group, signal) => {
        const members = inGroup(group);
        if (!members.length) return;
        if (on === "mac" && members.every((row) => row.exited))
          throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
        signals.push([group, signal]);
        // A signalled process dies; the wrapper reaps its program, the keeper reaps nothing.
        table = table.flatMap((row) =>
          row.group !== group || row.exited
            ? [row]
            : row.parent === 8288
              ? [{ ...row, exited: true }]
              : [],
        );
      },
    });
    lines.push(line);
    return { line, signals, replace: (next: ProcessReading[]) => (table = next) };
  }

  async function cancelled(
    on: Kernel,
    leader: keyof typeof leaders,
    [kept, zombies]: [number, number],
  ) {
    vi.useFakeTimers();
    const f = kernel(on, [...caller, ...leaders.living]);
    f.line.observe(reading, [...caller, ...leaders.living]);
    const run = await f.line.forTask("A").claim({ pid: 8291, demand: small });
    if (!run.id) throw new Error("the run holds a place");
    // The table changes after the sampler's pass, as when the program ends between passes.
    f.replace([
      ...caller,
      ...leaders[leader],
      ...living.slice(0, kept),
      ...exited.slice(0, zombies),
    ]);
    const answer = f.line.forTask("A").cancel(run.id);
    const settled = answer.then(
      (value) => value,
      (error: Error) => error.message,
    );
    await vi.advanceTimersByTimeAsync(7_500);
    return { run, answer: await settled, signals: f.signals, line: f.line };
  }

  const groups: [living: number, exited: number][] = [
    [0, 0],
    [1, 0],
    [0, 1],
    [2, 0],
    [1, 1],
    [0, 2],
  ];
  it("signals a group only while a process in it lives, and the run leaves, on a Mac and on Linux", async () => {
    let cases = 0;
    for (const on of ["mac", "linux"] as const)
      for (const leader of Object.keys(leaders) as (keyof typeof leaders)[])
        for (const group of groups) {
          const named = `${on}, ${leader} leader, ${group[0]} living and ${group[1]} exited`;
          const lives = leader === "living" || group[0] > 0;
          const { run, answer, signals, line } = await cancelled(on, leader, group);
          expect(answer, named).toEqual({
            id: run.id,
            state: "running",
            signal: lives ? "TERM" : "none",
          });
          expect(signals, named).toEqual(lives ? [[8291, "SIGTERM"]] : []);
          expect(line.snapshot().runs, named).toEqual([]);
          vi.useRealTimers();
          cases++;
        }
    expect(cases).toBe(36);
  });

  it("still refuses a group a Mac will not signal while a process in it lives", async () => {
    // Another user's living process in the group answers EPERM too; that one still runs.
    const theirs = rows("  8299     1  8291 0:00.01  2048 Sun Dec 13 11:28:30 2026 S");
    const line = new LoadLine({
      stateFile: join(scratchDir("load-cancel-theirs-"), "holds.json"),
      now: () => 0,
      wallClock: () => 0,
      processes: async () => [...caller, ...leaders.exited, ...exited, ...theirs],
      groupExists: () => true,
      stopGroup: () => {
        throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
      },
    });
    lines.push(line);
    line.observe(reading, [...caller, ...leaders.living]);
    const mine = await line.forTask("A").claim({ pid: 8291, demand: small });
    if (!mine.id) throw new Error("the run holds a place");
    await expect(line.forTask("A").cancel(mine.id)).rejects.toThrow("kill EPERM");
    expect(line.snapshot().runs.map((each) => each.id)).toEqual([mine.id]);
  });
});

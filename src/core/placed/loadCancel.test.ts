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

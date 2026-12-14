import { join } from "node:path";
import type { LoadRun } from "@shared/load";
import type { ComputerResourcesView, ResourceObservation } from "@shared/resources";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { TypedWake } from "../orchestrator/wakes";
import { LoadLine } from "./loadLine";
import { type ProcessReading, processesFromPs } from "./processResources";
import { QuietRun } from "./quietRun";

// INF-11418, the captain's "Least-held first and the stuck-run wake": a run that uses
// almost no processor for 10 minutes while others wait wakes its crewmate with what it
// holds and how many wait (docs/heavy-runs.md, "A quiet run"). The reading is the 14-core
// Mac case the line's other tests read.
const reading: Extract<ResourceObservation, { status: "sampled" }> = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 9.5 / 14 },
  memory: {
    totalBytes: 24 * 1024 ** 3,
    freeBytes: 16 * 1024 ** 3,
    availableBytes: 16 * 1024 ** 3,
    memoryPressure: "normal",
  },
};
const gib = 1024 ** 3;
const minute = 60_000;
const lines: LoadLine[] = [];
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
});

/** A recorded Mac group: the crewmate's wrapper (parent 4210) and its program, with its processor time. */
function group(pid: number, cpuTime: string): ProcessReading[] {
  return (
    processesFromPs(`  ${pid - 1}  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
${pid}  ${pid - 1}  ${pid} ${cpuTime}  3100 Tue Nov  3 21:25:10 2026
`) ?? []
  );
}

function fixture() {
  const clock = { now: 0 };
  let rows: ProcessReading[] = [];
  const line = new LoadLine({
    stateFile: join(scratchDir("quiet-line-"), "holds.json"),
    now: () => clock.now,
    wallClock: () => Date.parse("2026-12-09T21:00:00-08:00") + clock.now,
    processes: async () => rows,
    groupExists: () => true,
  });
  lines.push(line);
  return {
    clock,
    line,
    set: (next: ProcessReading[]) => {
      rows = next;
    },
    observe: (at: number) => {
      clock.now = at;
      line.observe(reading, rows);
    },
    run: (taskId: string): LoadRun => {
      const run = line.snapshot().runs.find((each) => each.taskId === taskId);
      if (!run) throw new Error(`No run of ${taskId}`);
      return run;
    },
  };
}

describe("a quiet heavy run", () => {
  it("counts how long a running run's processes used almost no processor, and starts again when they work", async () => {
    const f = fixture();
    f.set(group(5102, "0:00.03"));
    f.observe(0);
    await f.line.forTask("lab").claim({ pid: 5102, demand: { cpu: 1, memoryBytes: 2 * gib } });
    f.observe(2_000);
    expect(f.run("lab")).toMatchObject({ state: "running" });
    expect(f.run("lab").quietMs).toBeUndefined();
    // A second of processor time in two seconds: the program works, and its stretch begins.
    f.set(group(5102, "0:01.03"));
    f.observe(4_000);
    expect(f.run("lab").quietMs).toBe(0);
    // Two seconds of processor time over ten minutes is under 5% of one processor.
    f.set(group(5102, "0:03.03"));
    f.observe(4_000 + 10 * minute);
    expect(f.run("lab").quietMs).toBe(10 * minute);
    // A minute of processor time over the next two minutes is half a processor: it works.
    f.set(group(5102, "1:03.03"));
    f.observe(4_000 + 12 * minute);
    expect(f.run("lab").quietMs).toBe(0);
  });

  // A stretch lives in memory: after a restart, or a table it could not read, the line
  // first reads a run that may have stopped working long before.
  it("counts a run quiet from the first table that shows it already used seconds of processor time", async () => {
    const f = fixture();
    f.set(group(5102, "0:12.40"));
    f.observe(0);
    await f.line.forTask("lab").claim({ pid: 5102, demand: { cpu: 1, memoryBytes: 2 * gib } });
    f.observe(2_000);
    expect(f.run("lab").quietMs).toBe(0);
    f.observe(2_000 + 10 * minute);
    expect(f.run("lab").quietMs).toBe(10 * minute);
  });

  it("has no quiet stretch while a process's processor time cannot be read", async () => {
    const f = fixture();
    const unread = (cpuTime: string) =>
      group(5102, cpuTime).map(({ cpuMs: _cpuMs, ...row }) => row);
    f.set(group(5102, "0:00.03"));
    f.observe(0);
    await f.line.forTask("lab").claim({ pid: 5102, demand: { cpu: 1, memoryBytes: 2 * gib } });
    f.set(unread("0:00.03"));
    f.observe(2_000);
    f.observe(2_000 + 10 * minute);
    expect(f.run("lab").quietMs).toBeUndefined();
  });

  it("wakes the run's crewmate once, with what it holds and how many wait, only while another run waits", async () => {
    const f = fixture();
    const steered: [string, TypedWake][] = [];
    const quiet = new QuietRun({
      open: (taskId) => taskId === "lab",
      woken: () => false,
      steer: (taskId, wake) => steered.push([taskId, wake]),
    });
    const view = (): ComputerResourcesView => ({
      computers: [
        {
          computerId: "mac-mini",
          label: "Mac mini",
          reading: { status: "fresh", observation: reading, ageMs: 0 },
          load: { status: "fresh", ...f.line.snapshot() },
        },
      ],
    });
    f.set(group(5102, "0:00.03"));
    f.observe(0);
    await f.line.forTask("lab").claim({ pid: 5102, demand: { cpu: 1, memoryBytes: 2 * gib } });
    f.observe(2_000);
    f.set(group(5102, "0:01.03"));
    f.observe(4_000);
    // Quiet for 10 minutes with nothing waiting: nobody waits on its room.
    f.observe(4_000 + 10 * minute);
    quiet.observe(view());
    expect(steered).toEqual([]);

    // A run that needs more processors than are left joins and waits.
    f.set([...group(5102, "0:01.03"), ...group(5203, "0:00.03")]);
    const waiting = await f.line
      .forTask("other")
      .claim({ pid: 5203, demand: { cpu: 7, memoryBytes: gib } });
    expect(waiting.state).toBe("waiting");
    quiet.observe(view());
    quiet.observe(view());
    const lab = f.run("lab");
    expect(steered).toEqual([
      [
        "lab",
        {
          once: `heavy-run-quiet:mac-mini:${lab.id}`,
          facts: {
            kind: "heavy-run-quiet",
            label: "Mac mini",
            hold: lab.id,
            demand: { cpu: 1, memoryBytes: 2 * gib },
            quietMs: 10 * minute,
            runningMs: 10 * minute + 4_000,
            waiting: 1,
          },
        },
      ],
    ]);
  });

  it("tells nothing for a run of a closed task, or one its lane already heard", async () => {
    const f = fixture();
    const steered: string[] = [];
    const heard = new Set<string>();
    const quiet = new QuietRun({
      open: (taskId) => taskId !== "closed",
      woken: (_taskId, once) => heard.has(once),
      steer: (taskId) => steered.push(taskId),
    });
    f.set([...group(5102, "0:00.03"), ...group(5203, "0:00.03"), ...group(5304, "0:00.03")]);
    f.observe(0);
    await f.line.forTask("closed").claim({ pid: 5102, demand: { cpu: 1, memoryBytes: gib } });
    const told = await f.line
      .forTask("told")
      .claim({ pid: 5203, demand: { cpu: 1, memoryBytes: gib } });
    await f.line.forTask("other").claim({ pid: 5304, demand: { cpu: 7, memoryBytes: gib } });
    f.observe(2_000);
    f.set([...group(5102, "0:01.03"), ...group(5203, "0:01.03"), ...group(5304, "0:00.03")]);
    f.observe(4_000);
    f.observe(4_000 + 10 * minute);
    expect(f.run("told").quietMs).toBe(10 * minute);
    heard.add(`heavy-run-quiet:home:${told.id}`);
    quiet.observe({
      computers: [
        {
          computerId: null,
          label: "This computer",
          reading: { status: "fresh", observation: reading, ageMs: 0 },
          load: { status: "fresh", ...f.line.snapshot() },
        },
      ],
    });
    expect(steered).toEqual([]);
  });

  // INF-11500: most runs place themselves, holding their place with `cat` while the work
  // runs in another process group, so the held group never works.
  it("never counts a run quiet whose own group has not been seen working", async () => {
    const f = fixture();
    const steered: string[] = [];
    const quiet = new QuietRun({
      open: () => true,
      woken: () => false,
      steer: (taskId) => steered.push(taskId),
    });
    // 0.41 s in all: what a placeholder hold's wrapper had used after waiting 45 minutes.
    f.set([...group(5102, "0:00.41"), ...group(5203, "0:00.03")]);
    f.observe(0);
    await f.line.forTask("placed").claim({ pid: 5102, demand: { cpu: 2, memoryBytes: 2 * gib } });
    const other = await f.line
      .forTask("other")
      .claim({ pid: 5203, demand: { cpu: 7, memoryBytes: gib } });
    expect(other.state).toBe("waiting");
    for (const at of [2_000, 4_000, 15 * minute, 30 * minute]) f.observe(at);
    expect(f.run("placed").quietMs).toBeUndefined();
    quiet.observe({
      computers: [
        {
          computerId: null,
          label: "This computer",
          reading: { status: "fresh", observation: reading, ageMs: 0 },
          load: { status: "fresh", ...f.line.snapshot() },
        },
      ],
    });
    expect(steered).toEqual([]);
  });
});

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { keptLoadRunOf } from "../tasks/keptLoadRuns";
import { ComputerLoads } from "./computerLoads";
import {
  ENDED_FILE,
  ENDED_KEPT_MAX,
  ENDED_PER_ANSWER,
  EndedRuns,
  type LineEnded,
} from "./loadEnded";
import { LoadLine, workLoadLine } from "./loadLine";
import { type ProcessReading, processesFromPs } from "./processResources";

// The plan for outside request #457, part heavy-runs-kept: when a run ends,
// the computer that owns the line sends its typed facts (task, joined,
// admitted, ended, how it ended, declared processors and memory, peak
// memory) to the first mate's computer, keeping no command, arguments or
// environment. Checked on the real line with its process table and group
// signals stood in (docs/heavy-runs.md, "A run that ended").
// Fixture: recorded Mac ps rows, a crewmate's wrapper (parent 4210) leading
// each run's group, and a 14-processor, 24 GiB reading with 9.5 idle, so a
// 4-processor run starts and a 6-processor run waits behind it.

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
// 9:41 PM on November 3, 2026, on the line's own wall clock.
const WALL = Date.parse("2026-11-04T05:41:00Z");

const lines: LoadLine[] = [];
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
});

function setup(pids: number[], folder = scratchDir("load-ended-")) {
  let rows = pids.flatMap(leader);
  const live = new Set(pids);
  const clock = { now: 0 };
  const options = {
    stateFile: join(folder, "holds.json"),
    now: () => clock.now,
    wallClock: () => WALL + clock.now,
    processes: async () => rows,
    groupExists: (pid: number) => live.has(pid),
    stopGroup: (pid: number) => {
      live.delete(pid);
      rows = rows.filter((row) => row.group !== pid && row.pid !== pid - 1);
    },
  };
  const line = new LoadLine(options);
  lines.push(line);
  const pass = (ms = 0) => {
    clock.now += ms;
    line.observe(reading, rows);
  };
  /** The group ends by itself, as when its program exits. */
  const end = (pid: number) => {
    live.delete(pid);
    rows = rows.filter((row) => row.group !== pid && row.pid !== pid - 1);
  };
  pass();
  return { line, pass, end, clock, folder, options };
}

describe("a run that ended", () => {
  it("keeps how each run left, its declaration and its times as lengths on the line's own clock", async () => {
    const f = setup([4302, 4403, 4504]);
    const ran = await f.line.forTask("INF-2413").claim({ pid: 4302, demand: small });
    expect(ran.state).toBe("running");
    f.pass(1_000);
    const waited = await f.line.forTask("INF-2225").claim({ pid: 4403, demand: large });
    expect(waited.state).toBe("waiting");
    const cancelled = await f.line.forTask("INF-2226").claim({ pid: 4504, demand: large });
    expect(cancelled.state).toBe("waiting");
    // 90 seconds on: the waiting run is cancelled by its task.
    f.pass(90_000);
    await f.line.forTask("INF-2226").cancel(cancelled.id as string);
    // Another minute: the running run's program ends, and with it its group.
    f.pass(60_000);
    f.end(4302);
    f.pass();
    // The waiting run starts once the room is back, runs 2 minutes, and ends.
    expect(f.line.snapshot().runs).toMatchObject([{ taskId: "INF-2225", state: "running" }]);
    // Its wrapper's next claim collects the admission.
    await f.line.forTask("INF-2225").claim({ pid: 4403, demand: large });
    f.pass(120_000);
    f.end(4403);
    f.pass();
    // Read 30 seconds after the last one left.
    f.pass(30_000);
    expect(f.line.endedRuns()).toEqual([
      {
        id: cancelled.id,
        taskId: "INF-2226",
        how: "cancelled",
        demand: large,
        readings: 0,
        endedAgoMs: 210_000,
        waitedMs: 90_000,
      },
      {
        id: ran.id,
        taskId: "INF-2413",
        how: "released",
        demand: small,
        readings: expect.any(Number),
        endedAgoMs: 150_000,
        waitedMs: 0,
        ranMs: 151_000,
        peakBytes: expect.any(Number),
      },
      {
        id: waited.id,
        taskId: "INF-2225",
        how: "released",
        demand: large,
        readings: expect.any(Number),
        endedAgoMs: 30_000,
        waitedMs: 150_000,
        ranMs: 120_000,
        peakBytes: expect.any(Number),
      },
    ]);
    // Nothing names how it ran: no command, arguments, environment or process.
    const saved = readFileSync(join(f.folder, ENDED_FILE), "utf8");
    for (const word of ["pid", "started", "command", "args", "env", "caller", "launch"])
      expect(saved).not.toContain(`"${word}"`);
  });

  it("names a run whose admission lapsed uncollected lapsed, with no time running", async () => {
    const f = setup([4302, 4403]);
    expect((await f.line.forTask("front").claim({ pid: 4302, demand: small })).state).toBe(
      "running",
    );
    const lapsed = await f.line.forTask("INF-2225").claim({ pid: 4403, demand: large });
    f.pass(30_000);
    f.end(4302);
    f.pass();
    // Admitted, but no claim collects it for two minutes, then its group ends.
    f.pass(150_000);
    f.end(4403);
    f.pass();
    expect(f.line.endedRuns()).toMatchObject([
      { taskId: "front", how: "released" },
      { id: lapsed.id, how: "lapsed", waitedMs: 180_000, endedAgoMs: 0 },
    ]);
    expect(f.line.endedRuns()[1]).not.toHaveProperty("ranMs");
  });

  it("names a run admitted but never collected by its wrapper left when its group ends, with no time running", async () => {
    const f = setup([4302, 4403]);
    expect((await f.line.forTask("front").claim({ pid: 4302, demand: small })).state).toBe(
      "running",
    );
    const never = await f.line.forTask("INF-2225").claim({ pid: 4403, demand: large });
    f.pass(30_000);
    f.end(4302);
    f.pass();
    expect(f.line.snapshot().runs).toMatchObject([{ taskId: "INF-2225", state: "running" }]);
    // Admitted, and its group ends 20 seconds later, before any claim collects it.
    f.pass(20_000);
    f.end(4403);
    f.pass();
    expect(f.line.endedRuns()).toMatchObject([
      { taskId: "front", how: "released" },
      { id: never.id, how: "left", waitedMs: 50_000, endedAgoMs: 0 },
    ]);
    expect(f.line.endedRuns()[1]).not.toHaveProperty("ranMs");
  });

  it("names a waiting run whose caller ended left, and one too big for its computer refused", async () => {
    const f = setup([4302, 4403]);
    expect((await f.line.forTask("front").claim({ pid: 4302, demand: small })).state).toBe(
      "running",
    );
    const left = await f.line.forTask("INF-2225").claim({ pid: 4403, demand: large });
    f.pass(5_000);
    // The wrapper's shell ends: the line's next pass reads its group gone while it waited.
    f.end(4403);
    f.pass();
    const refusedFolder = scratchDir("load-ended-refused-");
    const group = leader(4505)[1];
    if (!group) throw new Error("The recorded process identity is missing");
    // Saved by a version that let it wait: 22 GiB is above 24 GiB less the 2.4 GiB margin.
    const id = "3f6c1d2e-8a4b-4c5d-9e7f-1a2b3c4d5e6f";
    writeFileSync(
      join(refusedFolder, "holds.json"),
      JSON.stringify([
        {
          id,
          taskId: "INF-6381",
          demand: { cpu: 1, memoryBytes: 22 * gib },
          pid: group.pid,
          started: group.started,
          state: "waiting",
          joined: WALL,
        },
      ]),
    );
    const g = setup([4505], refusedFolder);
    expect(f.line.endedRuns()).toMatchObject([{ id: left.id, how: "left", waitedMs: 5_000 }]);
    expect(g.line.endedRuns()).toMatchObject([{ id, how: "refused", waitedMs: 0 }]);
    expect(g.line.endedRuns()[0]).not.toHaveProperty("ranMs");
  });

  it("keeps ended runs across a restart until the home names them kept, through the load order", async () => {
    const f = setup([4302]);
    const run = await f.line.forTask("INF-2413").claim({ pid: 4302, demand: small });
    f.pass(10_000);
    f.end(4302);
    f.pass();
    f.line.dispose();
    // The app restarts: a new line over the same folder answers the home's order.
    const { line, answer } = workLoadLine({ ...f.options, wallClock: () => WALL + 70_000 });
    lines.push(line);
    // An older home's order carries no endedKept: it is answered no runs, every time.
    expect(answer([{ overrides: [] }])).not.toHaveProperty("ended");
    // A newer home's first order names nothing kept yet, and the run is answered.
    expect(answer([{ overrides: [], endedKept: [] }]).ended).toMatchObject([
      { id: run.id, how: "released", endedAgoMs: 60_000 },
    ]);
    expect(answer([{ overrides: [], endedKept: [] }]).ended).toHaveLength(1);
    expect(answer([{ overrides: [], endedKept: [run.id as string] }]).ended).toEqual([]);
    expect(JSON.parse(readFileSync(join(f.folder, ENDED_FILE), "utf8"))).toEqual([]);
  });
});

describe("the first mate's own line", () => {
  it("hands its ended runs to the same keeper on each pass, and keeps one the keeper failed on", async () => {
    const f = setup([4302]);
    const run = await f.line.forTask("INF-2413").claim({ pid: 4302, demand: small });
    f.pass(10_000);
    f.end(4302);
    f.pass();
    const heard: { computer: string | null; ids: string[]; at: number }[] = [];
    let failing = true;
    const loads = new ComputerLoads({
      local: f.line,
      work: {
        ask: async () => ({ runs: [] }),
        inReach: () => false,
        takesCurrentWork: () => false,
        onWorkDevice: () => () => {},
      },
      overrides: () => [],
      moving: () => [],
      wallClock: () => WALL + 20_000,
      ended: (computer, runs, at) => {
        heard.push({ computer, ids: runs.map((each) => each.id), at });
        if (failing) throw new Error("The task record could not be written");
        return runs.map((each) => each.id);
      },
    });
    await loads.refresh(null);
    expect(f.line.endedRuns().map((each) => each.id)).toEqual([run.id]);
    failing = false;
    await loads.refresh(null);
    expect(heard).toEqual([
      { computer: null, ids: [run.id], at: WALL + 20_000 },
      { computer: null, ids: [run.id], at: WALL + 20_000 },
    ]);
    expect(f.line.endedRuns()).toEqual([]);
    loads.dispose();
  });
});

describe("the ended runs a line keeps for its home", () => {
  const ended = (index: number): LineEnded => ({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    taskId: "INF-7001",
    how: "released",
    demand: small,
    readings: 3,
    joined: WALL + index,
    admitted: WALL + index,
    ended: WALL + index,
  });

  it("keeps the newest ENDED_KEPT_MAX for a home that never keeps them, and answers the oldest ENDED_PER_ANSWER", () => {
    const file = join(scratchDir("load-ended-bound-"), ENDED_FILE);
    const list = new EndedRuns(file);
    list.add(Array.from({ length: ENDED_KEPT_MAX + 5 }, (_, index) => ended(index)));
    const answered = new EndedRuns(file).read(WALL);
    expect(answered).toHaveLength(ENDED_PER_ANSWER);
    // The five oldest dropped: the list starts at the sixth.
    expect(answered[0]?.id).toBe(ended(5).id);
    expect(JSON.parse(readFileSync(file, "utf8"))).toHaveLength(ENDED_KEPT_MAX);
  });

  it("answers a clock set back as no time rather than less", () => {
    const list = new EndedRuns(join(scratchDir("load-ended-clock-"), ENDED_FILE));
    list.add([{ ...ended(0), joined: WALL + 5_000, admitted: WALL + 2_000, ended: WALL + 9_000 }]);
    expect(list.read(WALL)).toMatchObject([{ endedAgoMs: 0, waitedMs: 0, ranMs: 7_000 }]);
  });
});

describe("the home's clock", () => {
  it("places an ended run back from when the answer arrived", () => {
    const at = Date.parse("2026-11-04T06:00:00Z");
    expect(
      keptLoadRunOf(
        {
          id: "3f6c1d2e-8a4b-4c5d-9e7f-1a2b3c4d5e6f",
          taskId: "INF-2225",
          how: "released",
          demand: large,
          peakBytes: 512 * 1024 ** 2,
          readings: 4,
          endedAgoMs: 30_000,
          waitedMs: 150_000,
          ranMs: 120_000,
        },
        "mac-mini",
        at,
      ),
    ).toEqual({
      id: "3f6c1d2e-8a4b-4c5d-9e7f-1a2b3c4d5e6f",
      computer: "mac-mini",
      how: "released",
      demand: large,
      peakBytes: 512 * 1024 ** 2,
      readings: 4,
      ended: Date.parse("2026-11-04T05:59:30Z"),
      admitted: Date.parse("2026-11-04T05:57:30Z"),
      joined: Date.parse("2026-11-04T05:55:00Z"),
    });
  });
});

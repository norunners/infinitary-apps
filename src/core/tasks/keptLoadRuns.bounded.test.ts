import { join } from "node:path";
import type { ResourceObservation } from "@shared/resources";
import { afterAll, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ComputerLoads } from "../placed/computerLoads";
import { workLoadLine } from "../placed/loadLine";
import { type ProcessReading, processesFromPs } from "../placed/processResources";
import { openInMemoryDatabase } from "../storage/db";
import { keptLoadRunInEvent, keptLoadRunOf } from "./keptLoadRuns";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";

// The plan for outside request #457, part heavy-runs-kept: "When a run ends,
// the computer that ran it sends its typed facts once to the first mate's
// computer", and "a repeated or late report is kept once". The rule, in one
// sentence: every heavy run that ends on a computer that runs work is kept on
// its task exactly once, and never twice at any moment, whatever order runs
// ending, the home's orders, lost orders, lost answers and restarts of either
// side come in (docs/heavy-runs.md, "A run that ended").
//
// A bounded check: every sequence of those six steps up to BOUND long, each on
// the real load line, the real home receiver and the real task writer, with
// only the link between the two computers stood in. After the sequence, the
// link delivers two orders, as the two-second rounds do once in reach.
// A bounded check rather than a spec check, though the rule is about orders:
// every order up to BOUND runs on the real line, receiver and task writer, so
// no written copy of the design stands between the check and the code.
// Fixture: recorded Mac ps rows, a wrapper (parent 4210) leading each run's
// group, and a 14-processor, 24 GiB reading.

const BOUND = 5;
const STEPS = [
  /** A run starts on the computer and its group ends. */
  "run-ends",
  /** The home's order reaches the computer and its answer comes back. */
  "order",
  /** The order never reaches the computer. */
  "order-lost",
  /** The computer answers, and the answer never reaches the home. */
  "answer-lost",
  /** The computer's app restarts: a new line over the same saved files. */
  "computer-restarts",
  /** The home's app restarts: a new receiver, remembering nothing it sent. */
  "home-restarts",
] as const;
type Step = (typeof STEPS)[number];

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
const WALL = Date.parse("2026-11-04T05:41:00Z");
const COMPUTER = "mac-mini";

function* sequences(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const shorter of sequences(length - 1)) for (const step of STEPS) yield [...shorter, step];
}

/** Plays one sequence; answers each ended run's count on its task after every step and at the end. */
async function play(tasks: TaskService, sequence: readonly Step[], index: number) {
  const task = seedTask(tasks, {
    id: `task-${index}`,
    title: "Chart the harbour",
    intent: { goal: "Chart the harbour.", userWords: "Chart the harbour for me." },
    status: "idle",
  });
  const folder = scratchDir("kept-load-runs-");
  let rows: ProcessReading[] = [];
  const live = new Set<number>();
  let clock = 0;
  const options = {
    stateFile: join(folder, "holds.json"),
    now: () => clock,
    wallClock: () => WALL + clock,
    processes: async () => rows,
    groupExists: (pid: number) => live.has(pid),
  };
  let computer = workLoadLine(options);
  let link: "deliver" | "order-lost" | "answer-lost" = "deliver";
  const work = {
    ask: async (_id: string, _channel: string, args: unknown) => {
      if (link === "order-lost") throw new Error("The order never arrived");
      const answer = computer.answer(args);
      if (link === "answer-lost") throw new Error("The answer never arrived");
      return answer;
    },
    inReach: () => true,
    takesCurrentWork: () => true,
    onWorkDevice: () => () => {},
  };
  const receiver = () =>
    new ComputerLoads({
      local: { snapshot: () => ({ runs: [] }), reconsider: () => {}, taskIds: () => [] },
      work,
      overrides: () => [],
      moving: () => [],
      wallClock: () => WALL + clock,
      ended: (computerId, runs, at) =>
        tasks.keepLoadRuns(
          runs.map((run) => ({ taskId: run.taskId, run: keptLoadRunOf(run, computerId, at) })),
        ),
    });
  let home = receiver();
  const ended: string[] = [];
  const counts = () => {
    const kept = tasks.timeline(task.id).flatMap((event) => {
      const run = keptLoadRunInEvent(event);
      return run ? [run.id] : [];
    });
    return ended.map((id) => kept.filter((each) => each === id).length);
  };
  const order = async (how: typeof link) => {
    link = how;
    await home.refresh(COMPUTER);
  };
  const seen: number[][] = [];
  for (const step of sequence) {
    clock += 2_000;
    if (step === "run-ends") {
      const pid = 5_000 + 2 * ended.length;
      rows = [...rows, ...leader(pid)];
      live.add(pid);
      computer.line.observe(reading, rows);
      const run = await computer.line
        .forTask(task.id)
        .claim({ pid, demand: { cpu: 1, memoryBytes: gib } });
      if (run.state !== "running" || !run.id) throw new Error("The run did not start");
      ended.push(run.id);
      clock += 1_000;
      live.delete(pid);
      rows = rows.filter((row) => row.group !== pid && row.pid !== pid - 1);
      computer.line.observe(reading, rows);
    } else if (step === "order" || step === "order-lost" || step === "answer-lost")
      await order(step === "order" ? "deliver" : step);
    else if (step === "computer-restarts") {
      computer.line.dispose();
      computer = workLoadLine(options);
    } else {
      home.dispose();
      home = receiver();
    }
    seen.push(counts());
  }
  await order("deliver");
  await order("deliver");
  const settled = counts();
  const unsent = computer.line.endedRuns().length;
  computer.line.dispose();
  home.dispose();
  return { seen, settled, unsent, ended: ended.length };
}

/** Checks one sequence: never kept twice at any step, kept exactly once after it. */
async function check(tasks: TaskService, sequence: readonly Step[], index: number) {
  const { seen, settled, unsent, ended } = await play(tasks, sequence, index);
  const where = sequence.join(", ");
  for (const counts of seen)
    expect(
      counts.every((count) => count <= 1),
      `kept twice in: ${where}`,
    ).toBe(true);
  expect(settled, `not kept exactly once in: ${where}`).toEqual(settled.map(() => 1));
  expect(unsent, `still answered after it was kept in: ${where}`).toBe(0);
  return ended;
}

// Split by the first three steps, so each test checks 43 sequences within the
// unit cohort's own time limit (docs/test-cohorts.md).
describe(`every heavy run that ends on a computer is kept on its task exactly once, in every order of its six steps up to ${BOUND} long`, () => {
  const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true });
  let index = 0;
  let runs = 0;
  afterAll(() => {
    // 1 + 6 + 36 + 216 + 1296 + 7776 sequences, with every run that ended among them.
    expect(index).toBe(9331);
    expect(runs).toBeGreaterThan(0);
  });

  it("with fewer than three steps", async () => {
    for (let length = 0; length < 3; length += 1)
      for (const sequence of sequences(length)) runs += await check(tasks, sequence, index++);
  });

  for (const start of sequences(3))
    it(`starting ${start.join(", ")}`, async () => {
      for (let length = 0; length <= BOUND - 3; length += 1)
        for (const rest of sequences(length))
          runs += await check(tasks, [...start, ...rest], index++);
    });
});

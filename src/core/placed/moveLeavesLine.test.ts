import { join } from "node:path";
import { LOAD_ORDER, loadOrders } from "@shared/load";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, expect, it } from "vitest";
import { z } from "zod";
import { freshDatabase } from "../../../tests/helpers/database";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ComputerMoveEligibility } from "../orchestrator/computerMoveEligibility";
import type { CrewSupervisorOptions } from "../orchestrator/crewSupervisorOptions";
import { movingOffLine } from "../tasks/movingOffLine";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { ComputerLoads } from "./computerLoads";
import { workLoadLine } from "./loadLine";
import { processesFromPs } from "./processResources";

// The captain's approved plan for long heavy-run line waits, part 3, which takes over
// INF-7904's step 3 check: a task whose only command waits in its computer's line moves
// once the line refuses that command, while a running run still holds the move.
// Fixture: the recorded 14-core, 24 GB Mac reading and ps rows loadLine.test.ts uses,
// a real line on the computer the task leaves, the home's real load reader and its
// saved task records. The work computer answers the order through the line its helper
// runs (workLoadLine, src/core/helper/run.ts).
const gib = 1024 ** 3;
const busy: Extract<ResourceObservation, { status: "sampled" }> = {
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
const rows =
  processesFromPs(`  4301  4210  4210 0:00.02  2800 Tue Nov  3 21:20:01 2026
  4302  4301  4302 0:00.04  3120 Tue Nov  3 21:20:01 2026
  4402  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
  4403  4402  4403 0:00.03  3100 Tue Nov  3 21:25:10 2026
`) ?? [];
const running = { pid: 4302, demand: { cpu: 8, memoryBytes: 8 * gib } };
const waiting = { pid: 4403, demand: { cpu: 6, memoryBytes: 10 * gib } };

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function world() {
  const db = freshDatabase();
  const tasks = new TaskService({ db });
  for (const id of ["front", "leaving"])
    seedTask(tasks, { id, title: "Run the journey suite", status: "running", deviceId: "air" });
  const { line, answer } = workLoadLine({
    stateFile: join(scratchDir("move-leaves-line-"), "holds.json"),
    now: () => 0,
    processes: async () => rows,
    groupExists: () => true,
  });
  line.observe(busy, rows);
  // The connection delivers orders in the order they were sent; `hold` keeps them
  // on their way, unapplied, until `release`.
  let delivered: Promise<unknown> = Promise.resolve();
  let gate: Promise<void> | undefined;
  let open = () => {};
  // The next order is lost on its way and never reaches that computer's line.
  let losing = false;
  const loads = new ComputerLoads({
    local: { snapshot: () => ({ runs: [] }), reconsider: () => {}, taskIds: () => [] },
    work: {
      ask: (_computer, channel, args) => {
        expect(channel).toBe(LOAD_ORDER);
        const held = gate;
        const lost = losing;
        losing = false;
        const applied = delivered
          .then(() => held)
          .then(() => {
            if (lost) throw new Error("Load reading unavailable");
            return answer(args);
          });
        delivered = applied.catch(() => undefined);
        return applied;
      },
      inReach: () => true,
      takesCurrentWork: () => true,
      onWorkDevice: () => () => {},
    },
    overrides: () => [],
    moving: (computer) => movingOffLine(tasks, computer),
  });
  cleanups.push(() => {
    loads.dispose();
    line.dispose();
    db.close();
  });
  const eligibility = new ComputerMoveEligibility(
    {
      tasks,
      // The home's composition (homeCrew.ts): the task's jobs, none here, or its runs in its computer's line.
      hasRunningJobs: (taskId: string) =>
        loads.hasTask(taskId, tasks.get(taskId)?.deviceId ?? null),
      machines: { ready: () => true },
    } as unknown as CrewSupervisorOptions,
    {
      now: () => 0,
      runtime: () => undefined,
      isPersonalTask: () => false,
      clientJobStart: () => undefined,
      clientTaskCount: () => 0,
      modelName: () => "",
      beingUpdated: () => false,
      waitsOnAwaySource: () => false,
      isCrossing: () => false,
      laneHeld: () => false,
      switchingModel: () => false,
    },
  );
  const ask = (taskId: string) =>
    tasks.placement.setComputerMove(taskId, {
      from: "air",
      to: "this-mac",
      by: "captain",
      at: 1,
      phase: "waiting",
    });
  expect((await line.forTask("front").claim(running)).state).toBe("running");
  expect((await line.forTask("leaving").claim(waiting)).state).toBe("waiting");
  await loads.refresh("air");
  const hold = () => {
    const opened = deferred<void>();
    gate = opened.promise;
    open = () => {
      gate = undefined;
      opened.resolve();
    };
  };
  return {
    tasks,
    line,
    loads,
    eligibility,
    ask,
    answer,
    hold,
    release: () => open(),
    lose: () => {
      losing = true;
    },
  };
}

it("moves a task whose only command waits in line once its next claim is refused", async () => {
  const w = await world();
  expect(w.eligibility.pauseBlockers("leaving")).toEqual(["the commands it started finish"]);
  w.ask("leaving");
  await w.loads.resend("air");
  await expect(w.line.forTask("leaving").claim(waiting)).rejects.toThrow(
    "This task is moving to another computer",
  );
  await w.loads.resend("air");
  expect(w.eligibility.pauseBlockers("leaving")).toEqual([]);
});

it("refuses the next claim once the order naming the move is applied, behind a round already on its way", async () => {
  const w = await world();
  w.hold();
  const before = w.loads.refresh("air");
  w.ask("leaving");
  let applied = false;
  const told = w.loads.resend("air").then((kept) => {
    applied = kept;
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(applied).toBe(false);
  // Until the order arrives, that line still follows the old list.
  expect(await w.line.forTask("leaving").claim(waiting)).toMatchObject({ state: "waiting" });
  w.release();
  await Promise.all([before, told]);
  expect(applied).toBe(true);
  await expect(w.line.forTask("leaving").claim(waiting)).rejects.toThrow("moving");
});

it("lets the next claim in once the order ending the move is applied, behind a round still naming it", async () => {
  const w = await world();
  w.ask("leaving");
  await w.loads.resend("air");
  w.hold();
  const before = w.loads.refresh("air");
  w.tasks.placement.setComputerMove("leaving", null);
  let applied = false;
  const told = w.loads.resend("air").then((kept) => {
    applied = kept;
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(applied).toBe(false);
  await expect(w.line.forTask("leaving").claim(waiting)).rejects.toThrow("moving");
  w.release();
  await Promise.all([before, told]);
  expect(applied).toBe(true);
  expect(await w.line.forTask("leaving").claim(waiting)).toMatchObject({ state: "waiting" });
});

it("refuses a cancelled task's run until a later order arrives when the cancel's order is lost", async () => {
  const w = await world();
  w.ask("leaving");
  await w.loads.resend("air");
  w.tasks.placement.setComputerMove("leaving", null);
  w.lose();
  expect(await w.loads.resend("air")).toBe(false);
  await expect(w.line.forTask("leaving").claim(waiting)).rejects.toThrow("moving");
  // The next round of the two-second feed carries the cancel.
  await w.loads.refresh("air");
  expect(await w.line.forTask("leaving").claim(waiting)).toMatchObject({ state: "waiting" });
});

it("still waits for a moving task's run that is already running", async () => {
  const w = await world();
  w.ask("front");
  await w.loads.resend("air");
  expect(await w.line.forTask("front").claim(running)).toMatchObject({ state: "running" });
  expect(w.eligibility.pauseBlockers("front")).toEqual(["the commands it started finish"]);
});

it("lets the task's claims into the line again once its move is cancelled", async () => {
  const w = await world();
  w.ask("leaving");
  await w.loads.resend("air");
  await expect(w.line.forTask("leaving").claim(waiting)).rejects.toThrow("moving");
  w.tasks.placement.setComputerMove("leaving", null);
  await w.loads.resend("air");
  expect(await w.line.forTask("leaving").claim(waiting)).toMatchObject({ state: "waiting" });
});

it("refuses nothing for an order from a home that sends no moving list", async () => {
  const w = await world();
  w.ask("leaving");
  await w.loads.resend("air");
  await expect(w.line.forTask("leaving").claim(waiting)).rejects.toThrow("moving");
  w.answer([{ overrides: [] }]);
  expect(await w.line.forTask("leaving").claim(waiting)).toMatchObject({ state: "waiting" });
});

it("is read by a computer built before the moving list, which keeps its line as it was", async () => {
  const w = await world();
  w.ask("leaving");
  // The order's request as computers without load-moving.md parse it.
  const older = z.tuple([z.object({ overrides: z.array(z.string().min(1)) })]);
  let sent: unknown;
  const loads = new ComputerLoads({
    local: { snapshot: () => ({ runs: [] }), reconsider: () => {}, taskIds: () => [] },
    work: {
      ask: async (_computer, _channel, args) => {
        expect(args).toEqual([{ overrides: [], moving: ["leaving"] }]);
        sent = older.parse(args);
        return w.line.snapshot();
      },
      inReach: () => true,
      takesCurrentWork: () => true,
      onWorkDevice: () => () => {},
    },
    overrides: () => [],
    moving: (computer) => movingOffLine(w.tasks, computer),
  });
  await loads.resend("air");
  expect(sent).toEqual([{ overrides: [] }]);
  expect(loads.read("air")).toMatchObject({ status: "fresh" });
  loads.dispose();
});

// INF-10198 finding 1: INF-10094's move waited on its review INF-10165 while its
// computer's line refused the builder's runs as moving three times. A move that
// waits for the task's own open review leaves its runs in the line until the
// review closes; then the line refuses them as it does for any move.
it("keeps a moving task's runs in the line while its own review is open", async () => {
  const w = await world();
  const review = seedTask(w.tasks, {
    id: "review",
    title: "Review the journey suite fix",
    parentId: "leaving",
    status: "running",
    deviceId: "air",
    shape: { kind: "review" },
  });
  w.ask("leaving");
  await w.loads.resend("air");
  expect(await w.line.forTask("leaving").claim(waiting)).toMatchObject({ state: "waiting" });
  expect(w.eligibility.pauseBlockers("leaving")).toContain("its independent review finishes");
  w.tasks.close(review.id, { status: "dropped", reason: "cancelled", actor: "host" });
  await w.loads.resend("air");
  await expect(w.line.forTask("leaving").claim(waiting)).rejects.toThrow("moving");
});

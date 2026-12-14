import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type LoadRun, loadRunWords } from "@shared/load";
import { RESOURCE_MAX_AGE_MS, type ResourceObservation } from "@shared/resources";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ComputerLoads } from "./computerLoads";
import {
  JOURNAL_FILE,
  JOURNAL_MAX_BYTES,
  type LoadClaimAnswer,
  type LoadJobs,
  type LoadJournalEntry,
  LoadLine,
} from "./loadLine";
import { type ProcessReading, processesFromPs } from "./processResources";

// INF-1685 accepted direction A: the plan's worked 14-core case and its busy
// lone-run rule. Identities are recorded Mac metadata from processResources.test.ts.
// The line owns admission; exercise its public claims and observed process windows,
// including two runs belonging to one task, rather than substituting task totals.
const identities =
  processesFromPs(`  118 1 118 1:17.87 45040 Tue Oct 27 11:03:36 2026
  119 1 119 0:01.46 6320 Tue Oct 27 11:03:36 2026
`) ?? [];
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
function addWork(rows: ProcessReading[], cores: number, elapsedMs: number) {
  const row = rowAt(rows, 0);
  if (row.cpuMs === undefined) throw new Error("The recorded CPU counter is missing");
  rows[0] = { ...row, cpuMs: row.cpuMs + cores * elapsedMs };
}
function setup() {
  const rows: ProcessReading[] = identities.map((row) => ({ ...row }));
  const clock = { now: 0 };
  const line = new LoadLine({
    stateFile: join(scratchDir("cpu-line-"), "holds.json"),
    now: () => clock.now,
    processes: async () => rows,
    groupExists: () => true,
  });
  lines.push(line);
  const claim = (index: number, cpu = 4, memoryBytes = 1024 ** 3) =>
    held(
      line
        .forTask("same-task")
        .claim({ pid: rowAt(rows, index).pid, demand: { cpu, memoryBytes } }),
    );
  const receipt = async (hold: string, index = 0) => {
    const leader = rowAt(rows, index);
    // Recorded child metadata, placed under the admitted leader for this fixture.
    const child = rowAt(processesFromPs("1 0 1 2:01.03 23008 Tue Oct 27 11:03:29 2026") ?? [], 0);
    rows.push({ ...child, group: leader.pid, parent: leader.pid });
    const input = { hold, pid: leader.pid, payload: child.pid, started: child.started };
    await line.forTask("same-task").receipt(input);
    return input;
  };
  let sequence = 0;
  const sample = (start: number, end: number, idle = 9.5 / 14, epoch = reading.epoch) => {
    clock.now = end;
    line.observe(
      {
        ...reading,
        epoch,
        sequence: ++sequence,
        sampleMs: end - start,
        cpu: { ...reading.cpu, idleFraction: idle },
      },
      rows,
      end,
      undefined,
      { epoch, start, end },
    );
  };
  return { line, rows, claim, clock, receipt, sample };
}

// INF-2186: a posture witness needs live command ids, never a capacity sample.
it("reads declared task ids without checking capacity or sampling resources", async () => {
  const f = setup();
  await f.claim(0);
  const capacity = vi.spyOn(f.line as unknown as { capacity(): unknown }, "capacity");
  try {
    for (let row = 0; row < 40; row += 1) expect(f.line.taskIds()).toEqual(["same-task"]);
    expect(capacity).not.toHaveBeenCalled();
    f.line.snapshot();
    expect(capacity).toHaveBeenCalled();
  } finally {
    capacity.mockRestore();
  }
});

// INF-1978: an unavailable OS reading is not evidence that a waiting group ended.
// Recorded identities above drive the same public claim boundary as native wrappers.
describe("queued identity checks", () => {
  it("retains the same hold and queue position, but never grants on an unreadable table", async () => {
    let rows: ProcessReading[] | null = identities;
    const stateFile = join(scratchDir("identity-line-"), "holds.json");
    const line = new LoadLine({
      stateFile,
      processes: async () => rows,
      groupExists: () => true,
      // A still wall clock: these answers are compared whole, and a run's age is not their subject.
      wallClock: () => 0,
    });
    lines.push(line);
    const input = { pid: rowAt(identities, 0).pid, demand: { cpu: 4, memoryBytes: 1024 ** 3 } };
    const task = line.forTask("queued");
    const first = await task.claim(input);
    const following = line.forTask("following");
    const next = { ...input, pid: rowAt(identities, 1).pid };
    const second = await following.claim(next);
    const saved = readFileSync(stateFile, "utf8");
    rows = null;
    expect(await task.claim(input)).toEqual({ ...first, reason: "unavailable" });
    expect(await following.claim(next)).toEqual({ ...second, reason: "unavailable" });
    expect(readFileSync(stateFile, "utf8")).toBe(saved);
    expect(line.snapshot().runs.map((run) => run.taskId)).toEqual(["queued", "following"]);
    line.observe(reading, null);
    expect(line.snapshot().runs[0]?.state).toBe("running");
    expect(await task.claim(input)).toEqual({ ...first, reason: "unavailable" });
    rows = identities;
    expect(await task.claim(input)).toEqual({ ...first, state: "running", reason: undefined });
  });

  // Re-typed for INF-3192 (INF-3188's reproduction): while simulators booted, the
  // process table read ran out its time limit and first claims were refused, so
  // their runs ended. An unreadable table proves nothing about a caller, so a
  // claim it cannot check waits and asks again, granting nothing; only a readable
  // table that lacks the caller is still refused.
  it("answers a claim it cannot check on an unreadable table with a wait that grants nothing", async () => {
    let rows: ProcessReading[] | null = identities;
    const line = new LoadLine({
      stateFile: join(scratchDir("identity-refusal-"), "holds.json"),
      processes: async () => rows,
      groupExists: () => true,
      // A still wall clock: these answers are compared whole, and a run's age is not their subject.
      wallClock: () => 0,
    });
    lines.push(line);
    const input = { pid: rowAt(identities, 0).pid, demand: { cpu: 4, memoryBytes: 1024 ** 3 } };
    const task = line.forTask("queued");
    const kept = await task.claim(input);
    rows = null;
    const unread = { state: "waiting", reason: "unavailable" };
    // The verified caller keeps its place.
    expect(await task.claim(input)).toMatchObject({ ...unread, id: kept.id });
    for (const claim of [
      () => line.forTask("other").claim(input),
      () => task.claim({ ...input, pid: rowAt(identities, 1).pid }),
      () => task.claim({ ...input, demand: { ...input.demand, cpu: 5 } }),
      () => task.claim({ ...input, demand: { ...input.demand, memoryBytes: 2 * 1024 ** 3 } }),
      () => task.claim({ ...input, parent: kept.id }),
    ]) {
      const answer = await claim();
      expect(answer).toMatchObject(unread);
      expect(answer.id).toBeUndefined();
    }
    expect(line.snapshot().runs).toEqual([kept]);
    await expect(task.claim({ ...input, pid: 0 })).rejects.toThrow(
      "The run has no process identity.",
    );
    rows = identities.slice(1); // A readable table proves the original caller is missing.
    await expect(task.claim(input)).rejects.toThrow(
      "The run's process is not running; nothing started.",
    );
    rows = identities;
    await expect(task.claim({ ...input, demand: { ...input.demand, cpu: 5 } })).rejects.toThrow(
      "This process group already declared a different hold.",
    );
    expect(line.snapshot().runs).toEqual([kept]);
  });
});

describe("accepted counted-once admission", () => {
  // Re-typed for INF-2165 direction A (captain approved): a lone run is judged
  // against installed memory less the margin, not today's free reading, but
  // still needs a fresh reading and normal pressure.
  it("starts a lone run at zero idle and no free memory, but still requires a fresh reading and normal pressure", async () => {
    const { line, claim, clock } = setup();
    expect((await claim(0)).reason).toBe("unavailable");
    const empty = { ...reading, memory: { ...reading.memory, availableBytes: 0 } };
    line.observe({ ...empty, memory: { ...empty.memory, memoryPressure: "warning" } }, null);
    expect(line.snapshot().runs[0]?.reason).toBe("pressure");
    line.observe({ ...empty, memory: { ...empty.memory, memoryPressure: "critical" } }, null);
    expect(line.snapshot().runs[0]?.reason).toBe("pressure");
    // A reading taken longer ago than the freshness allowance starts nothing.
    clock.now = RESOURCE_MAX_AGE_MS + 1;
    line.observe(empty, null, 0);
    expect(line.snapshot().runs[0]).toMatchObject({ state: "waiting", reason: "unavailable" });
    line.observe(empty, null, clock.now);
    expect(line.snapshot().runs[0]?.state).toBe("running");
    expect((await claim(1)).state).toBe("waiting");
    console.info("Lone-run proof", JSON.stringify(line.snapshot()));
  });

  // INF-2165's worked case: the MacBook's 24 GB with 5.4 GB free admits a lone 4 GB run.
  // Re-typed for INF-6381 (captain approved): an ask above installed memory less the
  // 10 percent margin could never start and held the line behind it, so it is refused.
  it("judges a lone run's memory ask against installed memory less the margin", async () => {
    const { line, claim } = setup();
    const macBook = { ...reading, memory: { ...reading.memory, availableBytes: 5.4 * 1024 ** 3 } };
    line.observe(macBook, null);
    expect((await claim(0, 4, 4 * 1024 ** 3)).state).toBe("running");
    const other = setup();
    other.line.observe(reading, null);
    const total = reading.memory.totalBytes;
    const most = Math.floor(total * 0.9);
    await expect(other.claim(0, 1, most + 1024 ** 2)).rejects.toThrow(
      `Declare at most ${Math.floor(most / 1024 ** 2)} MiB`,
    );
    expect(other.line.snapshot().runs).toEqual([]);
    expect((await other.claim(0, 1, most)).state).toBe("running");
  });

  // INF-2165's worked case: a 4 GB run using its 4 GB with 4.0 GB free admits a 1 GB run,
  // because the reading already lacks the running group's resident memory.
  it("counts a running run's memory once, and reserves an unmeasured run's declaration", async () => {
    const { line, rows, claim } = setup();
    line.observe(reading, rows);
    expect((await claim(0, 1, 4 * 1024 ** 3)).state).toBe("running");
    // Idle processors leave room, so only memory decides the second run.
    const four = {
      ...reading,
      cpu: { ...reading.cpu, idleFraction: 1 },
      memory: { ...reading.memory, availableBytes: 4 * 1024 ** 3 },
    };
    // No process table: nothing measured, so nothing is added back and the 1 GB run waits.
    line.observe(four, null);
    expect(await claim(1, 1)).toMatchObject({ state: "waiting", reason: "capacity" });
    rows[0] = { ...rowAt(rows, 0), residentBytes: 4 * 1024 ** 3 };
    line.observe(four, rows);
    expect(line.snapshot().runs[1]?.state).toBe("running");
    console.info("Memory counted-once proof", JSON.stringify(line.snapshot()));
  });

  // INF-7518: a local model's memory can sit outside the run's process group (a model
  // server such as Ollama's) or in GPU-only buffers, so the reading counts it as used
  // while the group's resident memory stays near zero. It is the run's declared memory
  // in use and is counted once, against that declaration and never beyond it.
  it("counts a running run's model memory once when it sits outside the run's process group", async () => {
    const { line, rows, claim } = setup();
    const idle = { ...reading, cpu: { ...reading.cpu, idleFraction: 1 } };
    const used = (gib: number) => ({
      ...idle,
      memory: { ...idle.memory, availableBytes: (24 - gib) * 1024 ** 3 },
    });
    line.observe(used(8), rows);
    expect((await claim(0, 1, 10 * 1024 ** 3)).state).toBe("running");
    // 24 GiB less the 2.4 GiB margin, 8 GiB used and the 10 GiB declaration leaves 3.6 GiB.
    // Outside memory past the declaration is someone else's: 12 GiB more leaves 1.6 GiB.
    line.observe(used(20), rows);
    expect(await claim(1, 1, 2 * 1024 ** 3)).toMatchObject({
      state: "waiting",
      reason: "capacity",
    });
    // The model settles at 6 GiB, all inside its declaration: 3.6 GiB is free again.
    line.observe(used(14), rows);
    expect(line.snapshot().runs[1]?.state).toBe("running");
  });

  // INF-2228 approval explicitly replaces this obsolete persistent-CPU policy expectation.
  it("admits a second busy run after launch coverage, and debits that start on unchanged readings", async () => {
    const { line, rows, claim, clock, receipt, sample } = setup();
    line.observe(reading, null);
    const first = await claim(0);
    const window = { first: rows.map((row) => ({ ...row })), elapsedMs: 2000 };
    addWork(rows, 4, window.elapsedMs);
    clock.now = 1;
    await receipt(first.id);
    sample(2, 2002);
    expect((await claim(1)).state).toBe("running");
    // The next start still costs four processors. A new request cannot spend
    // that same 7.6-processor budget again via claim, timer or reconsideration.
    const third = rowAt(rows, 2);
    rows[2] = { ...third, group: third.pid }; // the same recorded identity is now an independent group
    const input = { pid: third.pid, demand: { cpu: 4, memoryBytes: 1024 ** 3 } };
    const queued = line.forTask("third");
    expect((await queued.claim(input)).state).toBe("waiting");
    line.reconsider();
    expect((await queued.claim(input)).state).toBe("waiting");
    console.info(
      "Measured busy admission and durable startup debit",
      JSON.stringify(line.snapshot()),
    );
  });

  // INF-2228 approved retyping: group CPU counters no longer create capacity or
  // a persistent maximum charge. A trustworthy aggregate interval is sufficient.
  it("uses observed idle without a busy-group add-back or per-group CPU requirement", async () => {
    const { line, claim, clock, receipt, sample, rows } = setup();
    line.observe(reading, null);
    const first = await claim(0);
    clock.now = 1;
    await receipt(first.id);
    for (const row of rows) delete row.cpuMs;
    // Old rule: 80% of (6 + 8), minus 8 = 3.2. New rule: 80% of 6 = 4.8.
    sample(2, 2002, 6 / 14);
    expect((await claim(1)).state).toBe("running");
    console.info("Aggregate-only admission", JSON.stringify(line.snapshot()));
  });
});

// Captain's approved INF-2228 plan: startup evidence, interval identity and
// restart boundaries own CPU coverage; memory and the living-group count do not change.
describe("verified processor startup coverage", () => {
  it("keeps a delayed or unconfirmed launch charged through duplicate claims and quiet readings", async () => {
    const { line, claim, sample } = setup();
    line.observe(reading, null);
    const first = await claim(0, 8);
    sample(1, 2001);
    expect((await claim(0, 8)).id).toBe(first.id);
    expect((await claim(1)).state).toBe("waiting");
    sample(2001, 4001);
    line.reconsider();
    expect(line.snapshot().runs[1]?.state).toBe("waiting");
  });

  it("does not mistake an overlapping interval, reused endpoint or older reply for coverage", async () => {
    const { line, claim, receipt, clock, sample, rows } = setup();
    line.observe(reading, null);
    const first = await claim(0, 8);
    sample(0, 2000);
    await receipt(first.id);
    sample(1000, 3000); // request completed after verification, aggregate began before it
    expect((await claim(1)).state).toBe("waiting");
    const repeated = {
      ...reading,
      sequence: 99,
      sampleMs: 500,
      cpu: { ...reading.cpu, idleFraction: 1 },
    };
    line.observe(repeated, rows, clock.now, undefined, {
      epoch: reading.epoch,
      start: 2500,
      end: 3000,
    });
    expect(line.snapshot().runs[1]?.state).toBe("waiting");
    line.observe({ ...repeated, sequence: 1 }, rows, clock.now, undefined, {
      epoch: reading.epoch,
      start: 2100,
      end: 2900,
    });
    expect(line.snapshot().runs[1]?.state).toBe("waiting");
    sample(3000, 5000);
    expect(line.snapshot().runs[1]?.state).toBe("running");
    console.info(
      "Post-launch interval boundary",
      JSON.stringify({ verifiedAt: 2000, covered: [3000, 5000], runs: line.snapshot().runs }),
    );
  });

  it("requires fresh coverage for a new sampler lifetime and refuses stale aggregate capacity", async () => {
    const { line, claim, receipt, sample, clock, rows } = setup();
    line.observe(reading, null);
    const first = await claim(0, 8);
    await receipt(first.id);
    sample(1, 2001);
    const otherEpoch = "773c6625-5bc8-46e5-8a4b-71a4c0554ac3";
    sample(2001, 4001, 9.5 / 14, otherEpoch); // new lifetime first observed, charge restored
    expect((await claim(1)).state).toBe("waiting");
    sample(4002, 6002, 9.5 / 14, otherEpoch);
    expect(line.snapshot().runs[1]?.state).toBe("running");
    clock.now += RESOURCE_MAX_AGE_MS + 1;
    // A late reply from the retired sampler cannot refresh capacity.
    sample(6002, clock.now, 1);
    expect(line.snapshot().runs).toHaveLength(2);
    const third = rowAt(rows, 2);
    rows[2] = { ...third, group: third.pid };
    expect(
      await line
        .forTask("stale")
        .claim({ pid: third.pid, demand: { cpu: 1, memoryBytes: 1024 ** 3 } }),
    ).toMatchObject({ state: "waiting", reason: "unavailable" });
  });

  it("saves launch evidence before acknowledgment, keeps duplicates stable and refuses mismatched or reused identities", async () => {
    const { line, claim, receipt, rows } = setup();
    line.observe(reading, null);
    const first = await claim(0);
    const input = await receipt(first.id);
    const task = line.forTask("same-task");
    await expect(task.receipt(input)).resolves.toBeUndefined();
    await expect(line.forTask("other").receipt(input)).rejects.toThrow("living admitted group");
    await expect(task.receipt({ ...input, hold: "another hold" })).rejects.toThrow(
      "living admitted group",
    );
    await expect(task.receipt({ ...input, started: rowAt(rows, 0).started })).rejects.toThrow(
      "living admitted group",
    );
    await expect(task.receipt(input, () => false)).rejects.toThrow("no longer");
    rows.pop();
    await expect(task.receipt(input)).rejects.toThrow("living admitted group");
    rows.push({ ...rowAt(rows, 1), pid: input.payload, group: input.pid });
    await expect(task.receipt(input)).rejects.toThrow("living admitted group");
  });

  it("keeps memory and pressure decisions unchanged after CPU coverage, and counts covered living groups", async () => {
    const { line, claim, receipt, clock, sample, rows } = setup();
    line.observe(reading, rows);
    const first = await claim(0, 8, 4 * 1024 ** 3);
    await receipt(first.id);
    sample(1, 2001);
    const memory = { ...reading.memory, availableBytes: 4 * 1024 ** 3 };
    const read = {
      ...reading,
      sequence: 3,
      cpu: { ...reading.cpu, idleFraction: 9.5 / 14 },
      memory,
    };
    clock.now = 4002;
    // Unknown resident memory reserves the full declaration, even after CPU coverage.
    line.observe(read, null, clock.now, undefined, {
      epoch: reading.epoch,
      start: 2002,
      end: clock.now,
    });
    expect((await claim(1, 1)).state).toBe("waiting");
    rows[0] = { ...rowAt(rows, 0), residentBytes: 4 * 1024 ** 3 };
    line.observe({ ...read, memory: { ...memory, memoryPressure: "warning" } }, rows);
    expect(line.snapshot().runs[1]?.reason).toBe("pressure");
    line.observe(read, rows);
    expect(line.snapshot().runs[1]?.state).toBe("running");
    console.info("Unchanged memory after processor coverage", JSON.stringify(line.snapshot()));
  });

  it("refuses a receipt for an exited payload or a reused supervisor without reviving the hold", async () => {
    const { line, claim, receipt, rows } = setup();
    line.observe(reading, rows);
    const first = await claim(0);
    const input = await receipt(first.id);
    const task = line.forTask("same-task");
    const child = rowAt(rows, 2);
    rows[2] = { ...child, exited: true };
    await expect(task.receipt(input)).rejects.toThrow("living admitted group");
    rows[2] = child;
    rows[0] = { ...rowAt(rows, 0), started: child.started };
    await expect(task.receipt(input)).rejects.toThrow("living admitted group");
    line.observe(reading, rows);
    await expect(task.receipt(input)).rejects.toThrow("living admitted group");
    expect(line.snapshot().runs).toEqual([]);
  });

  it("restores living verified groups with new coverage, while legacy holds retain their declarations", async () => {
    const dir = scratchDir("startup-restart-");
    const stateFile = join(dir, "holds.json");
    let now = 0;
    const rows = identities.map((row) => ({ ...row }));
    const options = {
      stateFile,
      now: () => now,
      processes: async () => rows,
      groupExists: () => true,
    };
    let line = new LoadLine(options);
    lines.push(line);
    line.observe(reading, rows);
    const input = { pid: rowAt(rows, 0).pid, demand: { cpu: 8, memoryBytes: 1024 ** 3 } };
    const first = await held(line.forTask("restart").claim(input));
    const child = { ...rowAt(rows, 1), parent: input.pid, group: input.pid };
    rows[1] = child;
    await line
      .forTask("restart")
      .receipt({ hold: first.id, pid: input.pid, payload: child.pid, started: child.started });
    const saved = readFileSync(stateFile, "utf8");
    expect(JSON.parse(saved)[0].launch).toEqual({ pid: child.pid, started: child.started });
    line.dispose();
    now = 0; // deliberately a different monotonic origin
    line = new LoadLine(options);
    lines.push(line);
    const nextRow = rowAt(processesFromPs("1 0 1 2:01.03 23008 Tue Oct 27 11:03:29 2026") ?? [], 0);
    rows.push(nextRow);
    const next = { pid: nextRow.pid, demand: { cpu: 4, memoryBytes: 1024 ** 3 } };
    line.observe({ ...reading, cpu: { ...reading.cpu, idleFraction: 9.5 / 14 } }, rows);
    expect((await line.forTask("next").claim(next)).state).toBe("waiting");
    now = 2001;
    line.observe(
      { ...reading, sampleMs: 2000, sequence: 2, cpu: { ...reading.cpu, idleFraction: 9.5 / 14 } },
      rows,
      now,
      undefined,
      { epoch: reading.epoch, start: 1, end: now },
    );
    expect(line.snapshot().runs[1]?.state).toBe("running");
    line.dispose();
    // Older saved shape deliberately has no launch field: never infer it from running state.
    const legacy = JSON.parse(saved);
    delete legacy[0].launch;
    writeFileSync(stateFile, JSON.stringify(legacy));
    line = new LoadLine(options);
    lines.push(line);
    now = 4002;
    line.observe(
      { ...reading, sequence: 3, sampleMs: 2000, cpu: { ...reading.cpu, idleFraction: 9.5 / 14 } },
      rows,
      now,
      undefined,
      { epoch: reading.epoch, start: 2002, end: now },
    );
    expect((await line.forTask("next").claim(next)).state).toBe("waiting");
    console.info("Restart and legacy startup accounting", JSON.stringify(line.snapshot()));
  });

  it("rechecks revocation after an interrupted live-identity read before saving a receipt", async () => {
    const stateFile = join(scratchDir("receipt-revocation-"), "holds.json");
    const entered = deferred<void>();
    const released = deferred<void>();
    const rows = identities.map((row) => ({ ...row }));
    let blocked = false;
    let permitted = true;
    const line = new LoadLine({
      stateFile,
      groupExists: () => true,
      processes: async () => {
        if (blocked) {
          entered.resolve();
          await released.promise;
        }
        return rows;
      },
    });
    lines.push(line);
    line.observe(reading, rows);
    const leader = rowAt(rows, 0);
    const child = rowAt(rows, 1);
    const task = line.forTask("revoked");
    const first = await held(
      task.claim({ pid: leader.pid, demand: { cpu: 8, memoryBytes: 1024 ** 3 } }),
    );
    rows[1] = { ...child, group: leader.pid };
    blocked = true;
    const receipt = task.receipt(
      { hold: first.id, pid: leader.pid, payload: child.pid, started: child.started },
      () => permitted,
    );
    await entered.promise;
    permitted = false;
    released.resolve();
    await expect(receipt).rejects.toThrow("no longer");
    expect(JSON.parse(readFileSync(stateFile, "utf8"))[0].launch).toBeUndefined();
  });

  it("never acknowledges a receipt whose durable write failed", async () => {
    const dir = scratchDir("receipt-store-failure-");
    const parent = join(dir, "state");
    const stateFile = join(parent, "holds.json");
    const rows = identities.map((row) => ({ ...row }));
    const line = new LoadLine({ stateFile, processes: async () => rows, groupExists: () => true });
    lines.push(line);
    line.observe(reading, rows);
    const leader = rowAt(rows, 0);
    const first = await held(
      line.forTask("store").claim({ pid: leader.pid, demand: { cpu: 8, memoryBytes: 1024 ** 3 } }),
    );
    const child = rowAt(rows, 1);
    rows[1] = { ...child, group: leader.pid };
    renameSync(parent, join(dir, "saved"));
    // Replace the parent folder with a file, using disposable data only.
    writeFileSync(parent, "not a folder");
    await expect(
      line
        .forTask("store")
        .receipt({ hold: first.id, pid: leader.pid, payload: child.pid, started: child.started }),
    ).rejects.toThrow();
    expect(
      JSON.parse(readFileSync(join(dir, "saved", "holds.json"), "utf8"))[0].launch,
    ).toBeUndefined();
  });
});

// INF-2570 direction 1, approved by the captain: "Free what nothing uses ... make
// reservations end with their programs and add the line's journal". The rows are
// Mac ps metadata in the recorded format above; pid 19260 is the 7.8 MB helper that
// kept INF-2413's 8-processor, 7.8 GiB reservation booked for six hours.
describe("reservations that nothing uses", () => {
  const wall = Date.parse("2026-11-03T22:41:00-08:00");
  const table = (text: string) => processesFromPs(text) ?? [];
  function line(
    rows: () => ProcessReading[],
    jobs?: LoadJobs,
    now = () => 0,
    folder = scratchDir("unused-line-"),
  ) {
    const created = new LoadLine({
      stateFile: join(folder, "holds.json"),
      now,
      wallClock: () => wall,
      processes: async () => rows(),
      groupExists: () => true,
      ...(jobs ? { jobs } : {}),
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

  it("drops an exited program's reservation to what its leftover processes use", async () => {
    let rows = table(`  4301  4210  4210 0:00.02  2800 Tue Nov  3 16:25:01 2026
  4302  4301  4302 0:00.04  3120 Tue Nov  3 16:25:01 2026
  4402  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
  4403  4402  4403 0:00.03  3100 Tue Nov  3 21:25:10 2026
`);
    const f = line(() => rows);
    f.line.observe(busy, rows);
    const first = await f.line
      .forTask("INF-2413")
      .claim({ pid: 4302, demand: { cpu: 8, memoryBytes: 8 * gib } });
    expect(first.state).toBe("running");
    const second = { pid: 4403, demand: { cpu: 6, memoryBytes: 10 * gib } };
    expect((await f.line.forTask("INF-2225").claim(second)).state).toBe("waiting");

    // The program and its supervisor exit; only the test's helper is left in the group.
    rows = [
      ...rows.filter((row) => row.pid !== 4302),
      ...table("19260     1  4302 0:00.04  7980 Tue Nov  3 16:31:44 2026"),
    ];
    f.line.observe(busy, rows);
    const runs = f.line.snapshot().runs;
    expect(runs.find((run) => run.id === first.id)?.state).toBe("running");
    expect(runs.find((run) => run.taskId === "INF-2225")?.state).toBe("running");
    const journal = f.journal();
    expect(journal.find((entry) => entry.event === "exited")).toMatchObject({
      hold: first.id,
      taskId: "INF-2413",
      residentBytes: 7980 * 1024,
    });
    expect(journal.filter((entry) => entry.event === "release")).toEqual([]);

    // The helper ends too: the hold is released, once.
    rows = rows.filter((row) => row.pid !== 19260);
    f.line.observe(busy, rows);
    expect(f.line.snapshot().runs.map((run) => run.taskId)).toEqual(["INF-2225"]);
    expect(f.journal().filter((entry) => entry.event === "release")).toMatchObject([
      { hold: first.id, why: "its process group ended" },
    ]);
  });

  it("removes a waiter whose caller ended and refuses its next claim", async () => {
    let rows = table(`  4301  4210  4210 0:00.02  2800 Tue Nov  3 21:20:01 2026
  4302  4301  4302 0:00.04  3120 Tue Nov  3 21:20:01 2026
  4402  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
  4403  4402  4403 0:00.03  3100 Tue Nov  3 21:25:10 2026
  4502  4210  4210 0:00.02  2800 Tue Nov  3 21:31:40 2026
  4503  4502  4503 0:00.03  3100 Tue Nov  3 21:31:40 2026
`);
    const f = line(() => rows);
    f.line.observe(busy, rows);
    const front = await f.line
      .forTask("running")
      .claim({ pid: 4302, demand: { cpu: 8, memoryBytes: 8 * gib } });
    const orphan = { pid: 4403, demand: { cpu: 6, memoryBytes: 10 * gib } };
    const behind = { pid: 4503, demand: { cpu: 2, memoryBytes: 10 * gib } };
    expect((await f.line.forTask("INF-2225").claim(orphan)).state).toBe("waiting");
    expect((await f.line.forTask("behind").claim(behind)).ahead).toBe(1);

    // The crewmate's shell ends: both outer wrappers are gone and the system adopts the leaders.
    const adopted = (pid: number) => (row: ProcessReading) =>
      row.pid === pid ? { ...row, parent: 1 } : row;
    rows = rows
      .filter((row) => row.pid !== 4301 && row.pid !== 4402)
      .map(adopted(4302))
      .map(adopted(4403));
    f.line.observe(busy, rows);
    // A running group keeps its hold whatever became of its caller; the waiter leaves.
    expect(f.line.snapshot().runs).toMatchObject([
      { id: front.id, state: "running" },
      { taskId: "behind", state: "waiting", ahead: 0 },
    ]);
    await expect(f.line.forTask("INF-2225").claim(orphan)).rejects.toThrow("caller has ended");
    expect(f.line.snapshot().runs.map((run) => run.taskId)).toEqual(["running", "behind"]);
    const journal = f.journal();
    expect(journal.filter((entry) => entry.taskId === "INF-2225")).toMatchObject([
      { event: "wait", ahead: 0 },
      { event: "blocked", running: 1 },
      { event: "release", why: "it left the line: its caller ended" },
      { event: "refuse", why: expect.stringContaining("caller has ended") },
    ]);
  });

  it("on Windows, removes a waiter whose wrapper's named caller ended", async () => {
    // INF-4253: Git Bash starts a heavy run's leader with no parent Windows can
    // name, so the wrapper names the shell that ran it. Rows are shaped like
    // the Windows live proof's: crewmate shell 15884 ran two wrappers, 16340
    // and 16388, whose leaders 16020 and 16412 read no parent.
    const birth = (n: number) => `win:1340774113061${n}`;
    const win = (pid: number, parent: number): ProcessReading => ({
      pid,
      parent,
      group: 0,
      started: birth(pid),
      residentBytes: 3_000_000,
    });
    let rows = [
      win(15884, 11208),
      win(16340, 15884),
      win(16020, 0),
      win(16388, 15884),
      win(16412, 0),
    ];
    const led: number[] = [];
    const jobs: LoadJobs = {
      lead: (pid, started) => {
        led.push(pid);
        return started;
      },
      adopt: () => true,
    };
    const f = line(() => rows, jobs);
    f.line.observe(busy, rows);
    const front = await f.line
      .forTask("running")
      .claim({ pid: 16020, caller: 16340, demand: { cpu: 8, memoryBytes: 8 * gib } });
    expect(front.state).toBe("running");
    const waiter = { pid: 16412, caller: 16388, demand: { cpu: 6, memoryBytes: 10 * gib } };
    expect((await f.line.forTask("INF-4253").claim(waiter)).state).toBe("waiting");
    expect(led).toEqual([16020, 16412]);

    // While the named caller runs, a leader with no parent keeps its place.
    f.line.observe(busy, rows);
    expect(f.line.snapshot().runs.map((run) => run.taskId)).toEqual(["running", "INF-4253"]);

    // The command is stopped: its wrapper 16388 ends, and the waiter leaves.
    rows = rows.filter((row) => row.pid !== 16388);
    f.line.observe(busy, rows);
    expect(f.line.snapshot().runs.map((run) => run.taskId)).toEqual(["running"]);
    expect(f.journal().filter((entry) => entry.taskId === "INF-4253")).toMatchObject([
      { event: "wait" },
      { event: "blocked" },
      { event: "release", why: "it left the line: its caller ended" },
    ]);
  });

  // INF-12524: the sampler reads its process table, then working folders and memory, and only
  // then hands the line that reading, so a wrapper that started and was admitted in between is
  // missing from it. The line dropped the hold, the program ran with nothing reserved, and the
  // local Mac journey launcher's nested setup was refused after its build.
  it("keeps a run admitted after its reading began, and its nested claim rides it", async () => {
    const shell = table(`  4210  4100  4210 0:00.30  5100 Tue Nov  3 21:19:40 2026
`);
    // The outer wrapper 4301, its group's leader 4302 (the supervisor), the payload 4400
    // and the payload's nested wrapper 4420, all in the group 4302 leads.
    const run = table(`  4301  4210  4210 0:00.02  2800 Tue Nov  3 21:20:01 2026
  4302  4301  4302 0:00.04  3120 Tue Nov  3 21:20:01 2026
  4400  4302  4302 0:01.10 90000 Tue Nov  3 21:20:01 2026
  4420  4400  4302 0:00.02  2900 Tue Nov  3 21:20:37 2026
`);
    const clock = { now: 0 };
    let rows = [...shell, ...run.slice(0, 2)];
    const f = line(
      () => rows,
      undefined,
      () => clock.now,
    );
    f.line.observe(busy, shell, 0);
    // The sampler's next reading begins at 1,000 ms and reads a table without the wrapper.
    const began = 1_000;
    clock.now = 1_500;
    const outer = await f.line
      .forTask("INF-12270")
      .claim({ pid: 4302, demand: { cpu: 2, memoryBytes: 7 * gib } });
    expect(outer.state).toBe("running");
    clock.now = 1_800;
    f.line.observe(busy, shell, began);
    expect(f.line.snapshot().runs).toMatchObject([{ id: outer.id, state: "running" }]);
    expect(
      f.journal().filter((entry) => entry.event === "release" || entry.event === "exited"),
    ).toEqual([]);

    // The build ends and the nested journey setup asks inside the same group.
    rows = [...shell, ...run];
    clock.now = 37_000;
    f.line.observe(busy, rows, 35_000);
    expect(
      await f.line.forTask("INF-12270").claim({
        pid: 4420,
        demand: { cpu: 2, memoryBytes: 3.5 * gib },
        parent: outer.id,
      }),
    ).toMatchObject({ id: outer.id, state: "running" });

    // A reading that began after the wrapper asked still releases a group that ended.
    rows = shell;
    clock.now = 40_000;
    f.line.observe(busy, rows, 39_000);
    expect(f.line.snapshot().runs).toEqual([]);
    expect(f.journal().filter((entry) => entry.event === "release")).toMatchObject([
      { hold: outer.id, why: "its process group ended" },
    ]);
  });

  it("journals each admission and block with the capacity it compared against", async () => {
    const rows = table(`  4301  4210  4210 0:00.02  2800 Tue Nov  3 21:20:01 2026
  4302  4301  4302 0:00.04  3120 Tue Nov  3 21:20:01 2026
  4402  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
  4403  4402  4403 0:00.03  3100 Tue Nov  3 21:25:10 2026
`);
    const f = line(() => rows);
    f.line.observe(busy, rows);
    const front = await f.line
      .forTask("front")
      .claim({ pid: 4302, demand: { cpu: 8, memoryBytes: 8 * gib } });
    const next = { pid: 4403, demand: { cpu: 6, memoryBytes: 10 * gib } };
    await f.line.forTask("next").claim(next);
    // Repeated passes with nothing new add no lines.
    f.line.observe(busy, rows);
    await f.line.forTask("next").claim(next);
    f.line.observe({ ...busy, memory: { ...busy.memory, memoryPressure: "warning" } }, rows);
    const journal = f.journal();
    expect(journal.every((entry) => entry.at === new Date(wall).toISOString())).toBe(true);
    expect(journal.map((entry) => [entry.event, entry.taskId])).toEqual([
      ["wait", "front"],
      ["admit", "front"],
      ["wait", "next"],
      ["blocked", "next"],
      ["blocked", "next"],
    ]);
    const [, admitted, , blocked, pressured] = journal;
    expect(admitted).toMatchObject({ hold: front.id, basis: "installed", running: 0 });
    expect(admitted?.capacity?.memoryBytes).toBeGreaterThanOrEqual(8 * gib);
    expect(blocked).toMatchObject({ demand: next.demand, running: 1, pressure: "normal" });
    expect(blocked?.capacity?.memoryBytes).toBeLessThan(next.demand.memoryBytes);
    expect(pressured).toMatchObject({ capacity: null, pressure: "warning" });
  });

  it("keeps the journal's newest lines within its size", async () => {
    const rows = table(`  4301  4210  4210 0:00.02  2800 Tue Nov  3 21:20:01 2026
  4302  4301  4302 0:00.04  3120 Tue Nov  3 21:20:01 2026
`);
    const f = line(() => rows);
    const old = `${JSON.stringify({ at: "2026-11-01T00:00:00.000Z", event: "wait", taskId: "old" })}\n`;
    writeFileSync(
      join(f.folder, JOURNAL_FILE),
      old.repeat(Math.ceil(JOURNAL_MAX_BYTES / old.length)),
    );
    await f.line.forTask("new").claim({ pid: 4302, demand: { cpu: 2, memoryBytes: gib } });
    const text = readFileSync(join(f.folder, JOURNAL_FILE), "utf8");
    expect(text.length).toBeLessThan(JOURNAL_MAX_BYTES);
    // With no reading yet, the new run is journaled waiting and blocked on an unread capacity.
    expect(f.journal().filter((entry) => entry.taskId === "new")).toMatchObject([
      { event: "wait" },
      { event: "blocked", capacity: null },
    ]);
    expect(f.journal()[0]).toMatchObject({ taskId: "old" });
  });

  // INF-6381 and INF-9271, the captain's answers: a run too big for its computer is
  // refused, a run that fits may pass the first in line during its first 5 minutes of
  // waiting (INF-9271, the captain's 5 minutes), the pressure stop stays, and
  // "ahead" counts only runs waiting before it.
});

// INF-7916 part 1 (INF-7904's step 4a): a waiting run says how long it has waited,
// counted on the computer that owns the line from the join time it saved.
describe("how long a run has waited", () => {
  const minute = 60_000;
  // A wall-clock reading from the field: 9:59 PM on Nov 29, 2026, Pacific time.
  const joinedAt = Date.parse("2026-11-30T05:59:00Z");
  function waiting(stateFile: string, wall: { now: number }) {
    const line = new LoadLine({
      stateFile,
      processes: async () => identities,
      groupExists: () => true,
      wallClock: () => wall.now,
    });
    lines.push(line);
    return line;
  }
  const input = { pid: rowAt(identities, 0).pid, demand: { cpu: 4, memoryBytes: 1024 ** 3 } };

  it("says a run that waited 76 minutes waited 76 minutes", async () => {
    const wall = { now: joinedAt };
    const line = waiting(join(scratchDir("waited-"), "holds.json"), wall);
    // No reading has come, so the run waits.
    const run = await held(line.forTask("INF-7904").claim(input));
    expect(run).toMatchObject({ state: "waiting", ageMs: 0 });
    wall.now = joinedAt + 76 * minute + 30_000;
    const later = line.snapshot().runs[0];
    if (!later) throw new Error("The waiting run left the line");
    expect(later.ageMs).toBe(76 * minute + 30_000);
    expect(loadRunWords(later, "Mac mini")).toBe(
      "Waiting in line to run on Mac mini · waited 76 minutes · readings unavailable · 4 processors · 1.00 GB declared",
    );
    expect(loadRunWords({ ...later, ageMs: 59_999 }, "Mac mini")).toContain(
      "waited under a minute",
    );
  });

  it("reaches the home with the owner's age, whatever the home's own clock reads", async () => {
    const wall = { now: joinedAt };
    const owner = waiting(join(scratchDir("waited-owner-"), "holds.json"), wall);
    await owner.forTask("INF-7904").claim(input);
    wall.now = joinedAt + 76 * minute;
    // The home's clock reads only 3 minutes after the join: a home-clock count would say 3.
    vi.useFakeTimers({ now: joinedAt + 3 * minute });
    const home = new ComputerLoads({
      local: { snapshot: () => ({ runs: [] }), taskIds: () => [], reconsider: () => {} },
      overrides: () => [],
      moving: () => [],
      work: {
        ask: async () => owner.snapshot(),
        inReach: () => true,
        takesCurrentWork: () => true,
        onWorkDevice: () => () => {},
      },
    });
    try {
      await home.refresh("mini");
      const run = home.waitingRun("INF-7904", "mini");
      expect(run?.ageMs).toBe(76 * minute);
      expect(home.waitingRun("INF-7904", null)).toBeUndefined();
    } finally {
      home.dispose();
      vi.useRealTimers();
    }
  });

  it("keeps the join time it saved across a restart", async () => {
    const stateFile = join(scratchDir("waited-restart-"), "holds.json");
    const wall = { now: joinedAt };
    const first = waiting(stateFile, wall);
    await first.forTask("INF-7904").claim(input);
    expect(JSON.parse(readFileSync(stateFile, "utf8"))[0].joined).toBe(joinedAt);
    first.dispose();
    wall.now = joinedAt + 76 * minute;
    const restarted = waiting(stateFile, wall);
    expect(restarted.snapshot().runs[0]?.ageMs).toBe(76 * minute);
    // Its next claim keeps the run's place and its wait.
    expect(await restarted.forTask("INF-7904").claim(input)).toMatchObject({
      state: "waiting",
      ageMs: 76 * minute,
    });
  });

  it("gives a hold saved before join times the first time it is read, saved once", async () => {
    const stateFile = join(scratchDir("waited-legacy-"), "holds.json");
    const wall = { now: joinedAt };
    const first = waiting(stateFile, wall);
    await first.forTask("INF-7904").claim(input);
    first.dispose();
    // The shape older code saved: no join time.
    const legacy = JSON.parse(readFileSync(stateFile, "utf8"));
    delete legacy[0].joined;
    writeFileSync(stateFile, JSON.stringify(legacy));
    const readAt = joinedAt + 20 * minute;
    wall.now = readAt;
    const upgraded = waiting(stateFile, wall);
    expect(upgraded.snapshot().runs[0]?.ageMs).toBe(0);
    expect(JSON.parse(readFileSync(stateFile, "utf8"))[0].joined).toBe(readAt);
    upgraded.dispose();
    wall.now = readAt + 5 * minute;
    const again = waiting(stateFile, wall);
    expect(again.snapshot().runs[0]?.ageMs).toBe(5 * minute);
    expect(JSON.parse(readFileSync(stateFile, "utf8"))[0].joined).toBe(readAt);
  });

  it("still shows restored holds when their join time cannot be saved, and saves it with the next change", async () => {
    const stateFile = join(scratchDir("waited-unwritable-"), "holds.json");
    const wall = { now: joinedAt };
    const first = waiting(stateFile, wall);
    await first.forTask("INF-7904").claim(input);
    first.dispose();
    const legacy = JSON.parse(readFileSync(stateFile, "utf8"));
    delete legacy[0].joined;
    writeFileSync(stateFile, JSON.stringify(legacy));
    const readAt = joinedAt + 20 * minute;
    wall.now = readAt;
    chmodSync(dirname(stateFile), 0o500);
    let restored: LoadLine;
    try {
      restored = waiting(stateFile, wall);
      expect(restored.snapshot().runs.map((run) => [run.taskId, run.state, run.ageMs])).toEqual([
        ["INF-7904", "waiting", 0],
      ]);
      expect(JSON.parse(readFileSync(stateFile, "utf8"))[0].joined).toBeUndefined();
    } finally {
      chmodSync(dirname(stateFile), 0o700);
    }
    wall.now = readAt + 5 * minute;
    await restored.forTask("INF-7905").claim({ ...input, pid: rowAt(identities, 1).pid });
    expect(JSON.parse(readFileSync(stateFile, "utf8"))[0].joined).toBe(readAt);
    expect(restored.snapshot().runs[0]?.ageMs).toBe(5 * minute);
  });
});

// The captain's approved plan for long heavy-run line waits, part 3: while a task's
// move waits for its safe pause, the line it leaves takes out its waiting runs and
// refuses their claims; a running run keeps its place, and a cancel lets claims in.
// Recorded Mac ps rows: three wrappers, each its own group under one shell.
describe("a task that moves", () => {
  const gib = 1024 ** 3;
  const busy = { ...reading, cpu: { ...reading.cpu, idleFraction: 9.5 / 14 } };
  const rows =
    processesFromPs(`  4301  4210  4210 0:00.02  2800 Tue Nov  3 21:20:01 2026
  4302  4301  4302 0:00.04  3120 Tue Nov  3 21:20:01 2026
  4402  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
  4403  4402  4403 0:00.03  3100 Tue Nov  3 21:25:10 2026
  4502  4210  4210 0:00.02  2800 Tue Nov  3 21:31:40 2026
  4503  4502  4503 0:00.03  3100 Tue Nov  3 21:31:40 2026
`) ?? [];
  const run = { pid: 4302, demand: { cpu: 8, memoryBytes: 8 * gib } };
  const waits = { pid: 4403, demand: { cpu: 6, memoryBytes: 10 * gib } };
  const behind = { pid: 4503, demand: { cpu: 2, memoryBytes: 10 * gib } };
  const words =
    "This task is moving to another computer, so this run left the line before it started; nothing ran. End this turn and run it again once the task continues there.";

  function movingLine(folder = scratchDir("moving-line-"), observed = true) {
    const moving = new Set<string>();
    // `reading` runs while the table is read, as a move asked meanwhile would.
    const table: { rows: ProcessReading[] | null; reading?: () => void } = { rows };
    const line = new LoadLine({
      stateFile: join(folder, "holds.json"),
      now: () => 0,
      processes: async () => {
        table.reading?.();
        return table.rows;
      },
      groupExists: () => true,
      moving: (taskId) => moving.has(taskId),
    });
    lines.push(line);
    if (observed) line.observe(busy, rows);
    const journal = (): LoadJournalEntry[] =>
      readFileSync(join(folder, JOURNAL_FILE), "utf8")
        .trim()
        .split("\n")
        .map((text) => JSON.parse(text));
    return { line, moving, journal, table, folder };
  }

  it("takes a moving task's waiting run out at the next pass and refuses its next claim", async () => {
    const f = movingLine();
    const front = await held(f.line.forTask("front").claim(run));
    expect(front.state).toBe("running");
    expect((await f.line.forTask("moving").claim(waits)).state).toBe("waiting");
    expect((await f.line.forTask("behind").claim(behind)).ahead).toBe(1);

    f.moving.add("moving");
    f.line.reconsider();
    expect(f.line.snapshot().runs).toMatchObject([
      { taskId: "front", state: "running" },
      { taskId: "behind", state: "waiting", ahead: 0 },
    ]);
    expect(f.line.taskIds()).not.toContain("moving");
    await expect(f.line.forTask("moving").claim(waits)).rejects.toThrow(words);
    expect(f.line.taskIds()).toEqual(["front", "behind"]);
    expect(f.journal().filter((entry) => entry.taskId === "moving")).toMatchObject([
      { event: "wait" },
      { event: "blocked" },
      { event: "release", why: "it left the line: its task is moving to another computer" },
      { event: "refuse", why: words },
    ]);
  });

  it("refuses a moving task's first claim before it joins the line", async () => {
    const f = movingLine();
    f.moving.add("moving");
    await expect(f.line.forTask("moving").claim(waits)).rejects.toThrow(words);
    expect(f.line.snapshot().runs).toEqual([]);
  });

  it("keeps a moving task's running run in its place", async () => {
    const f = movingLine();
    const front = await held(f.line.forTask("moving").claim(run));
    f.moving.add("moving");
    f.line.reconsider();
    expect(await f.line.forTask("moving").claim(run)).toMatchObject({
      id: front.id,
      state: "running",
    });
    expect(f.line.taskIds()).toEqual(["moving"]);
  });

  it("lets a task's claims into the line again once its move is cancelled", async () => {
    const f = movingLine();
    await held(f.line.forTask("front").claim(run));
    f.moving.add("moving");
    await expect(f.line.forTask("moving").claim(waits)).rejects.toThrow(words);
    f.moving.delete("moving");
    expect(await f.line.forTask("moving").claim(waits)).toMatchObject({
      taskId: "moving",
      state: "waiting",
      ahead: 0,
    });
  });

  it("takes out a run admission reserved before its wrapper was told, and refuses that wrapper", async () => {
    const f = movingLine(scratchDir("moving-line-"), false);
    // No reading yet: the run waits; the next reading admits it before its wrapper asks again.
    expect((await f.line.forTask("moving").claim(waits)).state).toBe("waiting");
    f.line.observe(busy, rows);
    expect(f.line.snapshot().runs).toMatchObject([{ taskId: "moving", state: "running" }]);
    f.moving.add("moving");
    await expect(f.line.forTask("moving").claim(waits)).rejects.toThrow(words);
    expect(f.line.snapshot().runs).toEqual([]);
  });

  it("refuses a moving task's claim on an unreadable process table instead of keeping it waiting", async () => {
    const f = movingLine();
    await held(f.line.forTask("front").claim(run));
    expect((await f.line.forTask("moving").claim(waits)).state).toBe("waiting");
    f.table.rows = null;
    f.moving.add("moving");
    await expect(f.line.forTask("moving").claim(waits)).rejects.toThrow(words);
    expect(f.line.taskIds()).toEqual(["front"]);
  });

  it("refuses a claim whose task's move arrives while an unreadable table is read", async () => {
    const f = movingLine();
    await held(f.line.forTask("front").claim(run));
    expect((await f.line.forTask("moving").claim(waits)).state).toBe("waiting");
    f.table.rows = null;
    // The sampler's reading lists no table either, so the claim reads one (INF-8835).
    f.line.observe(busy, null);
    f.table.reading = () => f.moving.add("moving");
    // The waiting run's own claim, and a new run's first claim.
    await expect(f.line.forTask("moving").claim(waits)).rejects.toThrow(words);
    await expect(f.line.forTask("moving").claim(behind)).rejects.toThrow(words);
    expect(f.line.taskIds()).toEqual(["front"]);
  });

  it("keeps a running run restored after a restart, whose wrapper may already have started it", async () => {
    const f = movingLine();
    const front = await held(f.line.forTask("moving").claim(run));
    f.line.dispose();
    const again = movingLine(f.folder);
    again.moving.add("moving");
    again.line.reconsider();
    expect(await again.line.forTask("moving").claim(run)).toMatchObject({
      id: front.id,
      state: "running",
    });
  });
});

// INF-8835: 34 waiting runs asking every two seconds, each ask a command process
// and a full process listing, spent about four processors the line then lacked.
// A waiting run's repeated claim is kept until its run changes, and a caller the
// sampler's newest table lists is verified from that table without another listing.
// Fixture: the recorded identities above as the sampler's table, and the busy reading
// (no idle processors), so the second run waits behind the first.
describe("held claims", () => {
  const gib = 1024 ** 3;
  function heldLine(claimHoldMs?: number) {
    const rows: ProcessReading[] = identities.map((row) => ({ ...row }));
    const listings = { count: 0 };
    const line = new LoadLine({
      stateFile: join(scratchDir("held-claims-"), "holds.json"),
      now: () => 0,
      wallClock: () => 0,
      processes: async () => {
        listings.count++;
        return rows;
      },
      groupExists: () => true,
      ...(claimHoldMs === undefined ? {} : { claimHoldMs }),
    });
    lines.push(line);
    line.observe(reading, rows);
    const front = { pid: rowAt(rows, 0).pid, demand: { cpu: 4, memoryBytes: gib } };
    const waiter = { pid: rowAt(rows, 1).pid, demand: { cpu: 4, memoryBytes: gib } };
    return { line, rows, listings, front, waiter };
  }
  /** Whether `claim` is still unanswered after a tenth of a second. */
  async function unanswered(claim: Promise<unknown>): Promise<boolean> {
    const pending = Symbol("pending");
    const raced = await Promise.race([
      claim,
      new Promise((resolve) => setTimeout(() => resolve(pending), 100)),
    ]);
    return raced === pending;
  }

  it("keeps a waiting run's repeated claim until its run starts, verified from the sampler's table", async () => {
    const f = heldLine();
    expect((await f.line.forTask("front").claim(f.front, {})).state).toBe("running");
    // The first claim answers at once, so the wrapper shows where its run waits.
    expect(await f.line.forTask("waiting").claim(f.waiter, {})).toMatchObject({
      state: "waiting",
      ahead: 0,
      reason: "capacity",
    });
    const repeated = f.line.forTask("waiting").claim(f.waiter, {});
    expect(await unanswered(repeated)).toBe(true);
    // The front run's group ends: the next reading lists only the waiter, which starts.
    f.rows.splice(0, 1);
    f.line.observe(reading, f.rows);
    expect(await repeated).toMatchObject({ state: "running", taskId: "waiting" });
    expect(f.listings.count).toBe(0);
  });

  it("answers a held claim as soon as its reason changes", async () => {
    const f = heldLine();
    await f.line.forTask("front").claim(f.front, {});
    await f.line.forTask("waiting").claim(f.waiter, {});
    const repeated = f.line.forTask("waiting").claim(f.waiter, {});
    expect(await unanswered(repeated)).toBe(true);
    f.line.observe(
      { ...reading, memory: { ...reading.memory, memoryPressure: "warning" } },
      f.rows,
    );
    expect(await repeated).toMatchObject({ state: "waiting", reason: "pressure" });
  });

  it("answers a held claim unchanged when its hold time passes, and never after its key ends", async () => {
    const f = heldLine(200);
    await f.line.forTask("front").claim(f.front, {});
    await f.line.forTask("waiting").claim(f.waiter, {});
    expect(await f.line.forTask("waiting").claim(f.waiter, {})).toMatchObject({
      state: "waiting",
      ahead: 0,
      reason: "capacity",
    });
    // A revoked key: the wait ends at once with what the claim first found.
    const ended = new AbortController();
    const revoked = f.line.forTask("waiting").claim(f.waiter, { signal: ended.signal });
    ended.abort();
    expect(await revoked).toMatchObject({ state: "waiting", reason: "capacity" });
    // A task whose command is gone when the wait ends is told nothing it could start.
    await expect(
      f.line.forTask("waiting").claim(f.waiter, { permitted: () => false }),
    ).rejects.toThrow("This task no longer has a load command.");
  });

  it("lists the process table for a caller the sampler's table does not yet list", async () => {
    const f = heldLine();
    f.line.observe(reading, f.rows.slice(1));
    expect((await f.line.forTask("front").claim(f.front, {})).state).toBe("running");
    expect(f.listings.count).toBe(1);
  });
});

// #1139: a heavy run's group can end holding only zombies, exited processes whose parent
// outside the group has not reaped them. Nothing in such a group runs, so the line releases
// its hold; a running run whose program ended while living processes stay says how many.
// Rows are recorded Mac ps metadata (`pid ppid pgid time rss lstart stat`) from that
// reproduction; each zombie's parent is the keeper outside the group that never reaps it.
describe("a group left holding only exited processes (#1139)", () => {
  const mib = 1024 ** 2;
  const born = "Sun Dec 13 11:28:27 2026";
  const rows = (text: string) => processesFromPs(text) ?? [];
  const caller = rows(`  8290  8280  8280 0:00.02  2800 Sun Dec 13 11:28:26 2026 S`);
  const leaders = {
    absent: [],
    living: rows(`  8291  8290  8291 0:00.03 16064 ${born} S`),
    exited: rows(`  8291  8290  8291 0:00.00     0 ${born} Z`),
    reused: rows(`  8291  8290  8291 0:00.01  2800 Sun Dec 13 11:41:02 2026 S`),
  };
  const living = rows(`  8294  8291  8291 0:00.03 16064 Sun Dec 13 11:28:27 2026 S
  8295  8291  8291 0:00.01  7980 Sun Dec 13 11:28:28 2026 S`);
  const exited = rows(`  8297  8288  8291 0:00.00     0 Sun Dec 13 11:28:28 2026 Z
  8298  8288  8291 0:00.00     0 Sun Dec 13 11:28:29 2026 Z`);
  const groups: [living: number, exited: number][] = [
    [0, 0],
    [1, 0],
    [0, 1],
    [2, 0],
    [1, 1],
    [0, 2],
  ];
  const states = ["running", "waiting"] as const;
  const demand = { cpu: 3, memoryBytes: 4000 * mib };

  async function observed(
    leader: keyof typeof leaders,
    [kept, zombies]: [number, number],
    state: (typeof states)[number],
  ) {
    let table = [...caller, ...leaders.living];
    const folder = scratchDir("zombie-group-");
    const line = new LoadLine({
      stateFile: join(folder, "holds.json"),
      processes: async () => table,
      groupExists: () => true,
    });
    lines.push(line);
    // A warning pressure reading keeps a claim waiting; a normal one admits a lone run.
    const now: ResourceObservation =
      state === "running"
        ? reading
        : { ...reading, memory: { ...reading.memory, memoryPressure: "warning" } };
    line.observe(now, table);
    const run = await held(line.forTask("INF-1139").claim({ pid: 8291, demand }));
    expect(run.state).toBe(state);
    table = [...caller, ...leaders[leader], ...living.slice(0, kept), ...exited.slice(0, zombies)];
    line.observe(now, table);
    const journal = readFileSync(join(folder, JOURNAL_FILE), "utf8");
    return { run, runs: line.snapshot().runs, journal };
  }

  it("releases a run whose group holds only exited processes, in every leader and group state", async () => {
    let cases = 0;
    for (const leader of Object.keys(leaders) as (keyof typeof leaders)[])
      for (const group of groups)
        for (const state of states) {
          const { run, runs, journal } = await observed(leader, group, state);
          const named = `${leader} leader, ${group[0]} living and ${group[1]} exited, ${state}`;
          const stays = leader !== "reused" && (leader === "living" || group[0] > 0);
          const now = runs.find((row) => row.id === run.id);
          if (!stays) {
            expect(now, named).toBeUndefined();
            expect(journal, named).toContain('its process group ended"');
          } else {
            expect(now?.state, named).toBe(state);
            const left = state === "running" && leader !== "living" ? group[0] : undefined;
            expect(now?.processesLeft, named).toBe(left);
          }
          cases++;
        }
    expect(cases).toBe(48);
  });

  it("names how many processes a running run's ended program left", async () => {
    const one = await observed("exited", [1, 1], "running");
    const two = await observed("absent", [2, 0], "running");
    expect(loadRunWords(one.runs[0] as LoadRun, "Mac mini")).toBe(
      "Program ended on Mac mini · 1 process left · 3 processors · 3.91 GB declared",
    );
    expect(loadRunWords(two.runs[0] as LoadRun, "Mac mini")).toBe(
      "Program ended on Mac mini · 2 processes left · 3 processors · 3.91 GB declared",
    );
  });
});

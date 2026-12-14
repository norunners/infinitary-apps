import { join } from "node:path";
import type { ResourceMemory, ResourceObservation } from "@shared/resources";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type LoadClaimAnswer, LoadLine } from "./loadLine";
import type { ProcessReading } from "./processResources";
import { windowsBirth } from "./windowsProcesses";

/**
 * Outside request #698: on a Windows PC whose work runs in WSL 2, a check that
 * fits stayed queued beside a running WSL run, because the machine's file
 * cache counted as used and the run's memory counted again in its declaration.
 * Readings are the hosted Windows lab's (4 processors, 15.995 GiB installed,
 * a 7.754 GiB Alpine machine) in GiB to three places; run A declares 2048 MiB
 * and its Git Bash and wsl.exe measure 0.061 GiB, B's 0.05 GiB.
 */
const gib = (value: number) => Math.round(value * 1024 ** 3);
const MIB = 1024 ** 2;
const A_PID = 5100;
const B_PID = 6800;

type Lab = { windowsAvailable: number; resident: number; linux?: [number, number] };

/** The retained machine before A, idle, as the line reads it while it holds nothing. */
const IDLE: Lab = { windowsAvailable: 4.572, resident: 7.557 };
/** A just started: Linux still uses 0.476 GiB of the 7.557 GiB working set. */
const A_STARTED: Lab = { windowsAvailable: 4.572, resident: 7.557, linux: [7.754, 7.278] };
/** B's ask beside A, which uses 1,800 MiB inside the machine. */
const B_ASKS: Lab = { windowsAvailable: 4.373, resident: 7.912, linux: [7.754, 5.534] };

function memory(lab: Lab, withLinux = true): ResourceMemory {
  const linux = withLinux ? lab.linux : undefined;
  return {
    totalBytes: gib(15.995),
    freeBytes: gib(lab.windowsAvailable),
    availableBytes: gib(lab.windowsAvailable),
    wslMachine: {
      residentBytes: gib(lab.resident),
      ...(linux ? { totalBytes: gib(linux[0]), availableBytes: gib(linux[1]) } : {}),
    },
  };
}

const lines: LoadLine[] = [];
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
});

function setup() {
  // Each run's leader leads its own job, as the app's Windows jobs make it.
  const rows: ProcessReading[] = [
    {
      pid: A_PID,
      parent: 0,
      group: A_PID,
      started: windowsBirth(134_100_000_000_000_000n),
      residentBytes: gib(0.061),
    },
    {
      pid: B_PID,
      parent: 0,
      group: B_PID,
      started: windowsBirth(134_100_000_010_000_000n),
      residentBytes: gib(0.05),
    },
  ];
  const line = new LoadLine({
    stateFile: join(scratchDir("wsl-line-"), "holds.json"),
    now: () => 0,
    processes: async () => rows,
    groupExists: () => true,
  });
  lines.push(line);
  let sequence = 0;
  const observe = (lab: Lab, withLinux = true) => {
    const observation: ResourceObservation = {
      epoch: "0b6f3c1e-58d2-4a7e-9c41-7e2d5a90f3b8",
      sequence: ++sequence,
      status: "sampled",
      sampleMs: 2000,
      cpu: { logicalCpus: 4, idleFraction: 0.828 },
      memory: memory(lab, withLinux),
    };
    line.observe(observation, rows);
  };
  const claim = (taskId: string, pid: number, memoryMiB: number): Promise<LoadClaimAnswer> =>
    line.forTask(taskId).claim({ pid, demand: { cpu: 1, memoryBytes: memoryMiB * MIB } });
  return { line, observe, claim };
}

describe("a heavy run beside a WSL run on Windows (#698)", () => {
  it("starts B's 1,418 MiB beside A once the machine's cache counts as available", async () => {
    const { observe, claim } = setup();
    observe(IDLE);
    expect((await claim("a", A_PID, 2048)).state).toBe("running");
    observe(A_STARTED);
    observe(B_ASKS);
    expect((await claim("b", B_PID, 1418)).state).toBe("running");
  });

  it("keeps B waiting with under 1 GiB free when the reading has no Linux figures, as before", async () => {
    const { observe, claim } = setup();
    observe(IDLE);
    expect((await claim("a", A_PID, 2048)).state).toBe("running");
    observe(A_STARTED, false);
    observe(B_ASKS, false);
    const b = await claim("b", B_PID, 1418);
    if (b.state !== "waiting" || b.reason !== "capacity")
      throw new Error("B was expected to wait for room");
    expect(b.free?.memoryBytes).toBeLessThan(gib(1));
  });

  it("credits A's growth inside the machine from the first reading with Linux's figures", async () => {
    // Room at B's ask: 9.907 available, less the 1.5995 margin, A's 1.939 unmeasured
    // declaration and B's own 0.05, plus A's growth of 1.746 since A_STARTED: 8.064.
    // Taken from IDLE's Windows-only figure instead, the baseline is 11.36 and no
    // growth is ever credited, which leaves 6.32: a 7,168 MiB ask fits only with it.
    const { observe, claim } = setup();
    observe(IDLE);
    expect((await claim("a", A_PID, 2048)).state).toBe("running");
    observe(A_STARTED);
    observe(B_ASKS);
    expect((await claim("b", B_PID, 7168)).state).toBe("running");
  });
});

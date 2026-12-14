import { join } from "node:path";
import type { ResourceMemory } from "@shared/resources";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { LoadLine } from "./loadLine";
import { memoryUsedBytes } from "./memoryUsed";
import type { ProcessReading } from "./processResources";
import { windowsBirth } from "./windowsProcesses";

/**
 * Outside request #698, bounded checks of two rules its plan wrote down, run on
 * the real memoryUsedBytes and LoadLine over every case of the named grids
 * (the third, the gated read, is in src/main/host/resourceMemory.test.ts). Machine sizes are the hosted Windows lab's, in GiB.
 */
const GIB = 1024 ** 3;
const INSTALLED = 16 * GIB;
const steps = (from: number, to: number, by: number) =>
  Array.from({ length: Math.round((to - from) / by) + 1 }, (_, index) => from + index * by);

describe("rule 1: the WSL 2 machine hands back only what Linux counts available", () => {
  it("keeps available between Windows' figure and the smaller of installed memory and Windows' figure plus Linux's available, over every case of the grid", () => {
    // Every Windows available 0..16 by 1, working set 0..8 by 0.5, Linux total 2..8 by 2,
    // Linux available 0..total by 0.5: 17 × 17 × 4 × up to 17 cases.
    let cases = 0;
    for (const windows of steps(0, 16, 1))
      for (const resident of steps(0, 8, 0.5))
        for (const linuxTotal of steps(2, 8, 2))
          for (const linuxAvailable of steps(0, linuxTotal, 0.5)) {
            const memory: ResourceMemory = {
              totalBytes: INSTALLED,
              freeBytes: windows * GIB,
              availableBytes: windows * GIB,
              wslMachine: {
                residentBytes: resident * GIB,
                totalBytes: linuxTotal * GIB,
                availableBytes: linuxAvailable * GIB,
              },
            };
            const available = INSTALLED - (memoryUsedBytes(memory) ?? Number.NaN);
            const linuxUsed = linuxTotal - linuxAvailable;
            expect(available).toBeGreaterThanOrEqual(windows * GIB);
            expect(available).toBeLessThanOrEqual(
              Math.min(INSTALLED, (windows + linuxAvailable) * GIB),
            );
            // Only the working set past what Linux uses is handed back.
            expect(available - windows * GIB).toBeLessThanOrEqual(
              Math.max(0, resident - linuxUsed) * GIB,
            );
            cases++;
          }
    expect(cases).toBe(17 * 17 * (5 + 9 + 13 + 17));
  });
});

const lines: LoadLine[] = [];
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
});

type Machine = { windows: number; resident: number; linuxAvailable: number };
const LINUX_TOTAL = 7.754;
/** A fresh machine grows for A's use; a grown one hands A cache it already holds. */
const FRESH = (grown: number): Machine => ({
  windows: 11.104 - grown,
  resident: 0.735 + grown,
  linuxAvailable: 7.363 - grown,
});
const RETAINED = (grown: number): Machine => ({
  windows: 4.572,
  resident: 7.557,
  linuxAvailable: 7.278 - grown,
});

/** The memory B sees free beside A after A grew `grown` GiB inside the machine. */
async function roomBeside(shape: (grown: number) => Machine, grown: number): Promise<number> {
  const gib = (value: number) => Math.round(value * GIB);
  const rows: ProcessReading[] = [
    { pid: 5100, parent: 0, group: 5100, started: windowsBirth(1n), residentBytes: gib(0.061) },
    { pid: 6800, parent: 0, group: 6800, started: windowsBirth(2n), residentBytes: gib(0.05) },
  ];
  const line = new LoadLine({
    stateFile: join(scratchDir("wsl-rules-"), "holds.json"),
    now: () => 0,
    processes: async () => rows,
    groupExists: () => true,
  });
  lines.push(line);
  let sequence = 0;
  const observe = (machine: Machine, withLinux: boolean) =>
    line.observe(
      {
        epoch: "5a1d7e02-3c4b-4f8e-a6d9-0e7b2c91f4a3",
        sequence: ++sequence,
        status: "sampled",
        sampleMs: 2000,
        cpu: { logicalCpus: 4, idleFraction: 0.9 },
        memory: {
          totalBytes: gib(15.995),
          freeBytes: gib(machine.windows),
          availableBytes: gib(machine.windows),
          wslMachine: {
            residentBytes: gib(machine.resident),
            ...(withLinux
              ? { totalBytes: gib(LINUX_TOTAL), availableBytes: gib(machine.linuxAvailable) }
              : {}),
          },
        },
      },
      rows,
    );
  // A is admitted from the reading taken while the line held nothing, without Linux's figures.
  observe(shape(0), false);
  await line.forTask("a").claim({ pid: 5100, demand: { cpu: 1, memoryBytes: 2 * GIB } });
  observe(shape(0), true);
  observe(shape(grown), true);
  const b = await line.forTask("b").claim({ pid: 6800, demand: { cpu: 1, memoryBytes: 14 * GIB } });
  if (b.state !== "waiting" || b.reason === "unavailable" || !b.free)
    throw new Error("B was expected to wait and see the room");
  return b.free.memoryBytes;
}

describe("rule 2: a running run's memory reduces the line's room once", () => {
  it("leaves B's room unchanged while A grows within its declaration, on a fresh or a grown machine", async () => {
    // A declares 2 GiB and measures 0.061 outside the machine, so it may grow 1.939 GiB inside.
    for (const [name, shape] of [
      ["fresh", FRESH],
      ["retained", RETAINED],
    ] as const) {
      const start = await roomBeside(shape, 0);
      for (const grown of steps(0, 1.9, 0.1)) {
        const room = await roomBeside(shape, grown);
        // Each GiB figure rounds to a byte, so a few bytes of difference are rounding.
        expect(Math.abs(room - start), `${name} machine, A grown ${grown} GiB`).toBeLessThan(8);
      }
    }
  });
});

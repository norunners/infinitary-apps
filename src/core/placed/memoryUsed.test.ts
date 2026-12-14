import type { ResourceMemory } from "@shared/resources";
import { describe, expect, it } from "vitest";
import { ComputerResources } from "./computerResources";
import { memoryUsedBytes } from "./memoryUsed";
import type { WorkDevices } from "./workDevices";

/**
 * INF-396, the plan the captain approved: one memory-used figure, by
 * Automatic's rule, and nothing counts as free once macOS warns. The pages
 * are the real 11:32:53 PM MacBook reading (16,384-byte pages).
 */
const PAGE = 16_384;
const INSTALLED = 25_769_803_776;
const pages = {
  free: 12_451,
  speculative: 3_279,
  inactive: 553_947,
  purgeable: 23_061,
  fileBacked: 353_399,
};

function macBook(pressure?: "normal" | "warning" | "critical"): ResourceMemory {
  return {
    totalBytes: INSTALLED,
    freeBytes: pages.free * PAGE,
    speculativeBytes: pages.speculative * PAGE,
    inactiveBytes: pages.inactive * PAGE,
    purgeableBytes: pages.purgeable * PAGE,
    fileBackedBytes: pages.fileBacked * PAGE,
    ...(pressure === undefined ? {} : { memoryPressure: pressure }),
  };
}

describe("memoryUsedBytes on the 11:32:53 PM MacBook reading", () => {
  it("counts 16,436,215,808 bytes used at normal pressure", () => {
    expect(memoryUsedBytes(macBook("normal"))).toBe(16_436_215_808);
  });

  it("counts every installed byte used when macOS warns or is critical", () => {
    expect(memoryUsedBytes(macBook("warning"))).toBe(INSTALLED);
    expect(memoryUsedBytes(macBook("critical"))).toBe(INSTALLED);
  });

  it("counts free, purgeable and file-backed bytes as free when pressure is absent", () => {
    expect(memoryUsedBytes(macBook())).toBe(19_397_885_952);
  });
});

describe("memoryUsedBytes tells Linux from a Mac by the reading's own fields", () => {
  it("counts a Linux reading as installed memory minus its available estimate", () => {
    expect(
      memoryUsedBytes({
        totalBytes: 8 * 1024 ** 3,
        freeBytes: 1 * 1024 ** 3,
        availableBytes: 3 * 1024 ** 3,
      }),
    ).toBe(5 * 1024 ** 3);
  });

  it("has no figure when the reading is neither Linux nor a Mac", () => {
    expect(
      memoryUsedBytes({ totalBytes: 8 * 1024 ** 3, freeBytes: 1 * 1024 ** 3 }),
    ).toBeUndefined();
  });
});

describe("ComputerResources.read stamps the figure on a fresh reading", () => {
  it("attaches the same figure the core function works out for that sample", async () => {
    const memory = macBook("normal");
    const resources = new ComputerResources({
      local: {
        read: async () => ({
          epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
          sequence: 1,
          status: "sampled",
          sampleMs: 250,
          cpu: { logicalCpus: 10, idleFraction: 0.4 },
          memory,
        }),
      },
      work: {
        ask: () => Promise.reject(new Error("No other computer is paired.")),
        inReach: () => false,
        version: () => undefined,
        onWorkDevice: () => () => {},
      } as unknown as WorkDevices,
      now: () => 1_000,
    });
    const reading = await resources.refresh(null);
    expect(reading).toMatchObject({
      status: "fresh",
      memoryUsedBytes: memoryUsedBytes(memory),
    });
    resources.dispose();
  });
});

/**
 * Outside request #698: on a Windows PC whose work runs in WSL 2, checks stayed
 * queued while the computer sat idle, because the WSL 2 machine's file cache
 * counted as used. Readings are the hosted Windows lab's on a 4-processor,
 * 15.995 GiB runner with a 7.754 GiB Alpine machine, in GiB to three places.
 */
const gib = (value: number) => Math.round(value * 1024 ** 3);
const WINDOWS_INSTALLED = gib(15.995);

function windowsReading(input: {
  windowsAvailable: number;
  resident: number;
  linux?: { total: number; available: number };
}): ResourceMemory {
  return {
    totalBytes: WINDOWS_INSTALLED,
    freeBytes: gib(input.windowsAvailable),
    availableBytes: gib(input.windowsAvailable),
    wslMachine: {
      residentBytes: gib(input.resident),
      ...(input.linux
        ? { totalBytes: gib(input.linux.total), availableBytes: gib(input.linux.available) }
        : {}),
    },
  };
}

describe("memoryUsedBytes on a Windows reading with a WSL 2 machine (#698)", () => {
  it("counts the grown machine's cache that Linux counts available as available", () => {
    // After reading 6,766 MiB of files inside, idle: Linux uses 0.476 GiB of a 7.557 GiB working set.
    const grown = windowsReading({
      windowsAvailable: 4.572,
      resident: 7.557,
      linux: { total: 7.754, available: 7.278 },
    });
    expect(memoryUsedBytes(grown)).toBe(
      WINDOWS_INSTALLED - gib(4.572) - (gib(7.557) - (gib(7.754) - gib(7.278))),
    );
    expect(memoryUsedBytes(grown)).toBeLessThan(WINDOWS_INSTALLED - gib(4.572 + 7.08));
  });

  it("hands back no more than Linux counts available", () => {
    // B's ask beside A: Linux uses 2.220 GiB, so 5.692 GiB of the working set is past it, but only 5.534 is available.
    const busy = windowsReading({
      windowsAvailable: 4.373,
      resident: 7.912,
      linux: { total: 7.754, available: 5.534 },
    });
    expect(memoryUsedBytes(busy)).toBe(WINDOWS_INSTALLED - gib(4.373) - gib(5.534));
  });

  it("adds nothing for a machine Windows trimmed below what Linux uses", () => {
    const trimmed = windowsReading({
      windowsAvailable: 11.82,
      resident: 0.2,
      linux: { total: 7.754, available: 7.395 },
    });
    expect(memoryUsedBytes(trimmed)).toBe(WINDOWS_INSTALLED - gib(11.82));
  });

  it("never counts more than installed memory as available", () => {
    const full = windowsReading({
      windowsAvailable: 12,
      resident: 7.557,
      linux: { total: 7.754, available: 7.278 },
    });
    expect(memoryUsedBytes(full)).toBe(0);
  });

  it("keeps Windows' own figure without Linux's figures", () => {
    const unread = windowsReading({ windowsAvailable: 4.572, resident: 7.557 });
    expect(memoryUsedBytes(unread)).toBe(WINDOWS_INSTALLED - gib(4.572));
  });

  it("keeps Windows' own figure when Linux reports Windows' memory, as WSL 1 does", () => {
    const wsl1 = windowsReading({
      windowsAvailable: 4.572,
      resident: 7.557,
      linux: { total: 15.995, available: 7.278 },
    });
    expect(memoryUsedBytes(wsl1)).toBe(WINDOWS_INSTALLED - gib(4.572));
  });
});

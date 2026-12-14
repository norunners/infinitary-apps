import { describe, expect, it } from "vitest";
import {
  linuxFiguresFromMeminfo,
  macPagesFromVmStat,
  macPressureFromSysctl,
  memoryPressureStandIn,
  runningDistributionName,
  type WslExec,
  withMacMemoryFacts,
  wslMachineBelowInstalled,
  wslMachineFrom,
  wslText,
} from "./resourceMemory";

/**
 * INF-213: the 4:10:05 PM vm_stat of this MacBook, page size 16 KiB as vm_stat
 * prints it. The saved sample omitted that header line; the parser reads it.
 */
const MACBOOK_VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                    15979.
Pages active:                                 566399.
Pages inactive:                               553134.
Pages speculative:                             13408.
Pages wired down:                             223532.
Pages purgeable:                               18976.
File-backed pages:                            265899.
`;

const electron = {
  totalBytes: 24 * 1024 ** 3,
  freeBytes: 15_979 * 16_384,
  purgeableBytes: 18_976 * 16_384,
  fileBackedBytes: 265_899 * 16_384,
};

describe("macOS memory facts from the real 4:10:05 PM reading", () => {
  it("reads inactive and speculative pages, and keeps Electron's facts when the system read fails", () => {
    expect(macPagesFromVmStat(MACBOOK_VM_STAT)).toEqual({
      inactiveBytes: 553_134 * 16_384,
      speculativeBytes: 13_408 * 16_384,
    });
    expect(macPressureFromSysctl("1\n")).toBe("normal");
    expect(macPressureFromSysctl("2")).toBe("warning");
    expect(macPressureFromSysctl("4")).toBe("critical");
    expect(macPressureFromSysctl("8")).toBe("critical");
    expect(withMacMemoryFacts(electron, null)).toEqual(electron);
    expect(
      withMacMemoryFacts(electron, {
        inactiveBytes: 553_134 * 16_384,
        speculativeBytes: 13_408 * 16_384,
        memoryPressure: "normal",
      }).inactiveBytes,
    ).toBe(553_134 * 16_384);
  });
});

// Intent: INF-2108. A journey on a loaded Mac reads the level its launch
// stands in, never that Mac's own, which woke its first mate mid-test.
describe("a stood-in memory pressure level", () => {
  it("replaces macOS's level in a development run, and never in a packaged build", () => {
    const env = { INFINITARY_MEMORY_PRESSURE: "normal" };
    expect(memoryPressureStandIn(env, false)).toBe("normal");
    expect(memoryPressureStandIn({ INFINITARY_MEMORY_PRESSURE: " warning\n" }, false)).toBe(
      "warning",
    );
    expect(memoryPressureStandIn(env, true)).toBeUndefined();
    expect(memoryPressureStandIn({}, false)).toBeUndefined();
    expect(memoryPressureStandIn({ INFINITARY_MEMORY_PRESSURE: "2" }, false)).toBeUndefined();
  });
});

/**
 * Outside request #698: on a Windows home, the WSL 2 machine's Linux figures.
 * The /proc/meminfo is the hosted Windows lab's fresh Alpine machine, read
 * with `wsl.exe -d lab -u root -e cat /proc/meminfo`.
 */
const ALPINE_MEMINFO = `MemTotal:        8131120 kB
MemFree:         7629684 kB
MemAvailable:    7730372 kB
Buffers:           37356 kB
Cached:           203584 kB
SwapCached:            0 kB
Active:            47952 kB
Inactive:         201396 kB
Active(anon):       2908 kB
Inactive(anon):     9036 kB
Active(file):      45044 kB
Inactive(file):   192360 kB
Unevictable:           0 kB
Mlocked:               0 kB
SwapTotal:       2097152 kB
SwapFree:        2097152 kB
Dirty:                 0 kB
Writeback:             0 kB
AnonPages:          8568 kB
Mapped:            15720 kB
Shmem:              3444 kB
KReclaimable:       7192 kB
Slab:              34264 kB
SReclaimable:       7192 kB
SUnreclaim:        27072 kB
KernelStack:        1872 kB
PageTables:         1468 kB
SecPageTables:         0 kB
NFS_Unstable:          0 kB
Bounce:                0 kB
WritebackTmp:          0 kB
CommitLimit:     6162712 kB
Committed_AS:      18880 kB
VmallocTotal:   34359738367 kB
VmallocUsed:       26932 kB
VmallocChunk:          0 kB
Percpu:             1072 kB
HardwareCorrupted:     0 kB
AnonHugePages:         0 kB
ShmemHugePages:        0 kB
ShmemPmdMapped:        0 kB
FileHugePages:         0 kB
FilePmdMapped:         0 kB
Balloon:               0 kB
HugePages_Total:       0
HugePages_Free:        0
HugePages_Rsvd:        0
HugePages_Surp:        0
Hugepagesize:       2048 kB
Hugetlb:               0 kB
DirectMap4k:       29696 kB
DirectMap2M:     4159488 kB
DirectMap1G:    13631488 kB
`;
const INSTALLED_WINDOWS = 17_174_302_720;

describe("the WSL 2 machine's Linux figures (#698)", () => {
  it("reads MemTotal and MemAvailable in bytes", () => {
    expect(linuxFiguresFromMeminfo(ALPINE_MEMINFO)).toEqual({
      totalBytes: 8_131_120 * 1024,
      availableBytes: 7_730_372 * 1024,
    });
  });

  it("has no figures when either line is missing", () => {
    expect(
      linuxFiguresFromMeminfo("MemTotal:        8131120 kB\nMemFree:         7629684 kB\n"),
    ).toBeNull();
  });

  it("names the first running distribution, in UTF-8 or the UTF-16 wsl.exe writes without WSL_UTF8", () => {
    // The hosted Windows lab's raw `wsl.exe --list --running --quiet` answers, with and without WSL_UTF8.
    expect(runningDistributionName(wslText(Buffer.from("6c61620d0a", "hex")))).toBe("lab");
    expect(runningDistributionName(wslText(Buffer.from("6c00610062000d000a00", "hex")))).toBe(
      "lab",
    );
    expect(runningDistributionName(wslText(Buffer.from("", "hex")))).toBeNull();
  });

  it("passes on no name that would read as a flag", () => {
    expect(runningDistributionName("--exec\r\n")).toBeNull();
  });
});

describe("the gated read inside the WSL 2 machine (#698)", () => {
  function recorder(answers: Record<string, string | null>) {
    const calls: string[][] = [];
    const exec: WslExec = async (args) => {
      calls.push([...args]);
      return answers[args[0] ?? ""] ?? null;
    };
    return { calls, exec };
  }
  const running = { "--list": "lab\r\n", "--distribution": ALPINE_MEMINFO };

  it("reads the first running distribution's memory while the line holds a run", async () => {
    const { calls, exec } = recorder(running);
    const machine = await wslMachineFrom({
      residentBytes: 8_114_165_350,
      lineHoldsRun: true,
      exec,
    });
    expect(calls).toEqual([
      ["--list", "--running", "--quiet"],
      ["--distribution", "lab", "--exec", "cat", "/proc/meminfo"],
    ]);
    expect(machine).toEqual({
      residentBytes: 8_114_165_350,
      totalBytes: 8_131_120 * 1024,
      availableBytes: 7_730_372 * 1024,
    });
  });

  it("runs no wsl.exe while the line holds nothing, so an idle machine can stop", async () => {
    const { calls, exec } = recorder(running);
    expect(
      await wslMachineFrom({ residentBytes: 8_114_165_350, lineHoldsRun: false, exec }),
    ).toEqual({
      residentBytes: 8_114_165_350,
    });
    expect(calls).toEqual([]);
  });

  it("runs no wsl.exe when the table lists no single vmmemWSL", async () => {
    const { calls, exec } = recorder(running);
    expect(
      await wslMachineFrom({ residentBytes: undefined, lineHoldsRun: true, exec }),
    ).toBeUndefined();
    expect(calls).toEqual([]);
  });

  it("starts no distribution when none is running", async () => {
    const { calls, exec } = recorder({ "--list": "" });
    expect(
      await wslMachineFrom({ residentBytes: 8_114_165_350, lineHoldsRun: true, exec }),
    ).toEqual({
      residentBytes: 8_114_165_350,
    });
    expect(calls).toEqual([["--list", "--running", "--quiet"]]);
  });

  it("keeps the working set and leaves Linux's figures out when the read fails", async () => {
    const { exec } = recorder({ "--list": "lab\r\n", "--distribution": null });
    expect(
      await wslMachineFrom({ residentBytes: 8_114_165_350, lineHoldsRun: true, exec }),
    ).toEqual({
      residentBytes: 8_114_165_350,
    });
  });

  it("drops Linux figures that are not below installed memory, as a WSL 1 distribution reads Windows' own", () => {
    const wsl1 = {
      residentBytes: 8_114_165_350,
      totalBytes: INSTALLED_WINDOWS,
      availableBytes: 7_730_372 * 1024,
    };
    expect(wslMachineBelowInstalled(wsl1, INSTALLED_WINDOWS)).toEqual({
      residentBytes: 8_114_165_350,
    });
    const wsl2 = { ...wsl1, totalBytes: 8_131_120 * 1024 };
    expect(wslMachineBelowInstalled(wsl2, INSTALLED_WINDOWS)).toEqual(wsl2);
  });
});

/** Outside request #698's third rule, a bounded check over every case below on the real gated read. */
const GIB = 1024 ** 3;
describe("rule 3: the app starts no wsl.exe while its line holds no run, and never starts a distribution", () => {
  it("calls wsl.exe only while the line holds a run and one vmmemWSL runs, and reads only a listed distribution", async () => {
    const lists = ["", "lab\r\n", "Ubuntu\r\nlab\r\n", "--exec\r\n"];
    for (const lineHoldsRun of [false, true])
      for (const residentBytes of [undefined, 8 * GIB])
        for (const listed of lists)
          for (const meminfo of [null, "MemTotal: 8131120 kB\nMemAvailable: 7730372 kB\n"]) {
            const calls: string[][] = [];
            const exec: WslExec = async (args) => {
              calls.push([...args]);
              return args[0] === "--list" ? listed : meminfo;
            };
            await wslMachineFrom({ residentBytes, lineHoldsRun, exec });
            if (!lineHoldsRun || residentBytes === undefined) {
              expect(calls).toEqual([]);
              continue;
            }
            expect(calls[0]).toEqual(["--list", "--running", "--quiet"]);
            const names = listed.split(/\r?\n/).filter(Boolean);
            for (const call of calls.slice(1)) {
              expect(call[0]).toBe("--distribution");
              expect(names).toContain(call[1]);
              expect(call[1]?.startsWith("-")).toBe(false);
            }
            expect(calls.length).toBeLessThanOrEqual(2);
          }
  });
});

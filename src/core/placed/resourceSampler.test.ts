import { mkdtempSync, rmSync } from "node:fs";
import type { CpuInfo } from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ResourceMemory } from "@shared/resources";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as platform from "../platform";
import { DISK_BRAKE_SCAN_MS } from "./diskBrakeWindow";
import { DiskPauses } from "./diskPauses";
import type { ProcessPass } from "./processResources";
import { type CpuWindow, type ProcessWindow, ResourceSampler } from "./resourceSampler";

/**
 * INF-213: the memory seam is asynchronous because a Mac sample reads vm_stat
 * and the pressure sysctl. The observation must carry what that promise returns.
 */
describe("ResourceSampler awaits the memory read", () => {
  it("reports the memory a promise returns", async () => {
    const memory: ResourceMemory = {
      totalBytes: 8 * 1024 ** 3,
      freeBytes: 2 * 1024 ** 3,
      availableBytes: 3 * 1024 ** 3,
    };
    let clock = 0;
    let idle = 10;
    const cpu = (): CpuInfo[] => [
      {
        model: "test",
        speed: 1,
        times: { user: 1, nice: 0, sys: 1, idle: idle++, irq: 0 },
      },
    ];
    let completeProbe: () => void = () => {};
    const pendingProbe = new Promise<undefined>((resolve) => {
      completeProbe = () => resolve(undefined);
    });
    const sampler = new ResourceSampler({
      memory: async () => memory,
      fseventsd: () => pendingProbe,
      cpus: cpu,
      now: () => clock,
      wait: async (ms) => {
        clock += ms;
      },
    });
    try {
      // INF-8106's daemon sensor is optional: a blocked probe must not hold the resource sample.
      expect(await sampler.read()).toMatchObject({ status: "sampled", memory });
    } finally {
      completeProbe();
    }
  });
});

/** INF-1685: cover every refresh interval, retaining the short window after a quiet spell.
 * The CPU delta is a recorded available core from placementCpu.ts (INF-1129).
 * A manual clock makes skipped windows and wrong reported spans deterministic.
 */
describe("accepted CPU refresh windows", () => {
  it("shares concurrent reads, reuses the completed endpoint, and resets after five seconds", async () => {
    let clock = 0;
    let reads = 0;
    const pauses: number[] = [];
    const intervals: CpuWindow[] = []; // INF-2228: expose actual reused CPU endpoints, not request start.

    const sampler = new ResourceSampler({
      observed: (observation, _processes, _started, _window, cpuWindow) => {
        if (observation.status === "sampled" && cpuWindow) intervals.push(cpuWindow);
      },
      memory: () => ({ totalBytes: 8 * 1024 ** 3, freeBytes: 3 * 1024 ** 3 }),
      cpus: () => {
        const n = ++reads;
        return [
          {
            model: "Recorded CPU",
            speed: 0,
            times: { user: n * 70, nice: 0, sys: n * 120, idle: n * 60, irq: 0 },
          },
        ];
      },
      now: () => clock,
      wait: async (ms) => {
        pauses.push(ms);
        clock += ms;
      },
    });
    const first = sampler.read();
    expect(sampler.read()).toBe(first);
    expect(await first).toMatchObject({ status: "sampled", sampleMs: 250 });
    expect(reads).toBe(2);
    clock += 1750;
    expect(await sampler.read()).toMatchObject({ status: "sampled", sampleMs: 1750 });
    expect(reads).toBe(3);
    clock += 5000;
    expect(await sampler.read()).toMatchObject({ status: "sampled", sampleMs: 5000 });
    expect(reads).toBe(4);
    clock += 5001;
    expect(await sampler.read()).toMatchObject({ status: "sampled", sampleMs: 250 });
    expect(reads).toBe(6);
    expect(pauses).toEqual([250, 250]);
    expect(intervals.map(({ start, end }) => [start, end])).toEqual([
      [0, 250],
      [250, 2000],
      [2000, 7000],
      [12001, 12251],
    ]);
    expect(new Set(intervals.map(({ epoch }) => epoch)).size).toBe(1);
  });

  it("finishes a too-short refresh and refuses reset counters or changed processor counts", async () => {
    let clock = 0;
    let count = 1;
    let reset = false;
    const sampler = new ResourceSampler({
      memory: () => ({ totalBytes: 8 * 1024 ** 3, freeBytes: 3 * 1024 ** 3 }),
      cpus: () =>
        Array.from({ length: count }, () => ({
          model: "Recorded CPU",
          speed: 0,
          times: {
            user: reset ? 0 : clock * 70,
            nice: 0,
            sys: 0,
            idle: reset ? 0 : clock * 60,
            irq: 0,
          },
        })),
      now: () => clock,
      wait: async (ms) => {
        clock += ms;
      },
    });
    expect(await sampler.read()).toMatchObject({ status: "sampled" });
    clock += 100;
    expect(await sampler.read()).toMatchObject({ status: "sampled", sampleMs: 250 });
    reset = true;
    clock += 1750;
    expect(await sampler.read()).toMatchObject({ status: "unknown", reason: "interrupted" });
    reset = false;
    count = 2;
    clock += 1750;
    expect(await sampler.read()).toMatchObject({ status: "unknown", reason: "interrupted" });
  });

  /**
   * A Mac run of processResources.integration.test.ts read an interrupted refresh: the
   * 69 ms wait that should finish its 250 ms window woke after 68.56 ms, leaving 249.62 ms.
   * Each wait here wakes half a millisecond early, as that one did. Fails when an early
   * wake of the finishing wait reads as an interrupted window.
   */
  it("finishes a window whose waits wake before their millisecond", async () => {
    let clock = 0;
    const pauses: number[] = [];
    const sampler = new ResourceSampler({
      memory: () => ({ totalBytes: 8 * 1024 ** 3, freeBytes: 3 * 1024 ** 3 }),
      cpus: () => [
        {
          model: "Recorded CPU",
          speed: 0,
          times: { user: clock * 70, nice: 0, sys: 0, idle: clock * 60, irq: 0 },
        },
      ],
      now: () => clock,
      wait: async (ms) => {
        pauses.push(ms);
        clock += ms - 0.5;
      },
    });
    const first = await sampler.read();
    expect(first).toMatchObject({ status: "sampled" });
    if (first.status === "sampled") expect(first.sampleMs).toBeGreaterThanOrEqual(250);
    expect(pauses).toEqual([250, 1]);
    pauses.length = 0;
    clock += 181.06;
    const refreshed = await sampler.read();
    expect(refreshed).toMatchObject({ status: "sampled" });
    if (refreshed.status === "sampled") expect(refreshed.sampleMs).toBeGreaterThanOrEqual(250);
    expect(pauses).toEqual([69, 1]);
  });
});

/**
 * The captain's ruling on the automatic file change service restart: while the
 * Computer cleanup runbook is off, a computer does not check fseventsd at all.
 */
describe("a read that skips the file change service", () => {
  it("neither probes it nor reports the last reading", async () => {
    let clock = 0;
    let probes = 0;
    const daemon = {
      pid: 4487,
      started: Date.parse("2026-11-23T20:00:00Z"),
      footprintBytes: 75 * 1024 ** 3,
      compressedBytes: 63 * 1024 ** 3,
      cpuPercent: 51,
    };
    const sampler = new ResourceSampler({
      memory: () => ({ totalBytes: 8 * 1024 ** 3, freeBytes: 3 * 1024 ** 3 }),
      fseventsd: async () => {
        probes++;
        return daemon;
      },
      cpus: () => [
        {
          model: "Recorded CPU",
          speed: 0,
          times: { user: clock, nice: 0, sys: clock, idle: clock, irq: 0 },
        },
      ],
      now: () => clock,
      wait: async (ms) => {
        clock += ms;
      },
    });
    expect(await sampler.read()).toMatchObject({ status: "sampled", fseventsd: daemon });
    expect(probes).toBe(1);
    clock += 10_000;
    const skipped = await sampler.read(undefined, { fseventsd: false });
    expect(skipped).toMatchObject({ status: "sampled" });
    expect(skipped).not.toHaveProperty("fseventsd");
    expect(probes).toBe(1);
  });
});

/**
 * The captain's choice on this change: the disk pause ships on a Mac, and stays
 * off on Linux until Linux has its own task.
 */
describe("which computers check writers at the disk floor", () => {
  const root = { path: "/work", location: { kind: "work-area" as const } };
  let dataDir: string | undefined;
  let sampler: ResourceSampler | undefined;

  afterEach(() => {
    sampler?.dispose();
    sampler = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    dataDir = undefined;
  });

  const task = {
    taskId: "task",
    root: "/tasks/task",
    temp: "/tasks/task/temp",
    evidence: "/tasks/task/evidence",
  };
  const taskFolders = [task.root, task.temp, task.evidence];

  /** The volume reads the brake makes by its own clock, with no reading asked of the sampler. */
  async function readsAfterOneScan(
    on: NodeJS.Platform,
    watchFirst = false,
    active: (typeof task)[] = [task],
  ): Promise<string[]> {
    vi.spyOn(platform, "hostPlatform").mockReturnValue(on);
    vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
    dataDir = mkdtempSync(join(tmpdir(), "inf-sampler-brake-"));
    const read: string[] = [];
    sampler = new ResourceSampler({
      disk: {
        roots: [root],
        tasks: () => active,
        pauses: new DiskPauses(dataDir),
        discovery: async (paths) => {
          read.push(...paths);
          return new Map(paths.map((path) => [path, null]));
        },
      },
    });
    if (watchFirst) await sampler.readDisk();
    await vi.advanceTimersByTimeAsync(DISK_BRAKE_SCAN_MS);
    return read;
  }

  it("a Mac reads its volumes once a scan is due", async () => {
    expect(await readsAfterOneScan("darwin")).toEqual(["/work", ...taskFolders]);
  });

  // INF-9323's approved plan, part disk-once-per-volume: the watch and the floor pause share one reader.
  it("a Mac's scan reuses what the disk watch's reading already found", async () => {
    expect(await readsAfterOneScan("darwin", true)).toEqual(["/work", ...taskFolders]);
  });

  it("a Mac with no task active here and no paused writer reads nothing for a scan", async () => {
    expect(await readsAfterOneScan("darwin", false, [])).toEqual([]);
  });

  it("a Linux computer never starts a scan", async () => {
    expect(await readsAfterOneScan("linux")).toEqual([]);
  });
});

/**
 * #740 (INF-10486): a shared process table pass may begin well after the
 * sample asked for it and end well before the sample hears back, so the
 * process window is measured from each pass's own begin and end. Fixture: two
 * passes of one real-shaped program whose processor time grew by 500 ms.
 */
describe("a process window measured from its passes", () => {
  it("runs from the first pass's end to the last's, with births compared to the first's start", async () => {
    let clock = 0;
    let reads = 0;
    const row = (cpuMs: number) => ({
      pid: 4173,
      parent: 4168,
      group: 4168,
      started: "linux:31750",
      bornMs: 1_796_687_217_880,
      cpuMs,
      residentBytes: 50136 * 1024,
    });
    // The first pass began 3 s after the sample asked, as one queued behind another does,
    // and the sample heard of each later than it ended: 0.4 s, then 1.9 s.
    const passes: ProcessPass[] = [
      { rows: [row(1310)], began: 3_000, ended: 3_100, beganWall: 1_796_687_300_000 },
      { rows: [row(1810)], began: 6_250, ended: 6_350, beganWall: 1_796_687_303_250 },
    ];
    const windows: (ProcessWindow | undefined)[] = [];
    const sampler = new ResourceSampler({
      memory: () => ({ totalBytes: 8 * 1024 ** 3, freeBytes: 3 * 1024 ** 3 }),
      cpus: () => [
        {
          model: "Recorded CPU",
          speed: 0,
          times: { user: ++reads * 70, nice: 0, sys: reads * 120, idle: reads * 60, irq: 0 },
        },
      ],
      processes: async () => {
        const pass = passes.shift();
        if (!pass) throw new Error("No pass left");
        clock = pass.ended + (passes.length ? 400 : 1_900);
        return pass;
      },
      now: () => clock,
      wait: async (ms) => {
        clock += ms;
      },
      observed: (_observation, _processes, _started, window) => windows.push(window),
    });
    const observation = await sampler.read();
    expect(windows[0]?.firstAt).toBe(1_796_687_300_000);
    expect(windows[0]?.elapsedMs).toBe(3_250);
    if (observation.status !== "sampled" || observation.processes?.status !== "sampled")
      throw new Error("Process observation unavailable");
    // 500 ms of processor time over the passes' 3.25 s.
    expect(observation.processes.other.cpuCores).toBeCloseTo(500 / 3_250, 10);
  });
});

import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import type { DiskTaskFolders } from "./diskFolders";
import { READ_VOLUME } from "./diskVolumeProbe";
import {
  DISCOVERY_STRANDED_LIMIT,
  DISK_RECHECK_MS,
  DiscoveryProbes,
  type DiskDiscovery,
  type DiskPath,
  DiskVolumeReader,
  type PathReading,
  pathAnswer,
} from "./diskVolumes";
import { diskPaths } from "./diskWatch";

/**
 * INF-9323's approved plan, part disk-once-per-volume: free space is read once per volume, a
 * missing folder is remembered, and between 30-second rechecks only a folder not yet placed on a
 * volume starts discovery.
 * These cases read a real folder tree. Discovery is the app's killable process in production;
 * here it is the same probe in a worker, which counts each batch it is asked for and its paths.
 * `blockAt` stands for a folder whose read never returns: the batch's answers stop before it, as
 * the app's process is ended at its time limit.
 */
function countedDiscovery() {
  const batches: string[][] = [];
  const control: { blockAt?: string } = {};
  let pending: Promise<unknown> = Promise.resolve();
  const discover = (paths: readonly string[]) => {
    batches.push([...paths]);
    const answered = new Promise<ReadonlyMap<string, PathReading>>((resolve) => {
      const answers = new Map<string, PathReading>();
      const worker = new Worker(READ_VOLUME, { eval: true, workerData: paths, env: hostEnv() });
      worker.on("message", (message: unknown) => {
        const answer = pathAnswer(message);
        if (answer) answers.set(answer[0], answer[1]);
      });
      worker.once("exit", () => {
        const stop = control.blockAt === undefined ? -1 : paths.indexOf(control.blockAt);
        resolve(
          stop < 0 ? answers : new Map([...answers].filter(([path]) => paths.indexOf(path) < stop)),
        );
      });
    });
    pending = answered;
    return answered;
  };
  return { discover, batches, control, settled: () => pending };
}

/** A discovery that rechecks with another, as the app's process discovery rechecks on a thread. */
function withRecheck(
  discovery: ReturnType<typeof countedDiscovery>,
  recheck: ReturnType<typeof countedDiscovery>,
): DiskDiscovery {
  return Object.assign((paths: readonly string[]) => discovery.discover(paths), {
    recheck: recheck.discover,
  });
}

/** Counts the threads a round starts besides discovery's own. */
function threadCounter() {
  let started = 0;
  const count = () => {
    started++;
  };
  subscribe("worker_threads", count);
  return {
    take: () => {
      const value = started;
      started = 0;
      return value;
    },
    stop: () => unsubscribe("worker_threads", count),
  };
}

function taskTree(
  root: string,
  count: number,
  made: readonly ("root" | "temp" | "evidence" | "work")[],
) {
  const tasks: DiskTaskFolders[] = [];
  for (let index = 0; index < count; index++) {
    const taskId = `task-${index}`;
    const folders = {
      taskId,
      root: join(root, "tasks", taskId),
      temp: join(root, "tasks", taskId, "temp"),
      evidence: join(root, "tasks", taskId, "evidence"),
      work: join(root, "worktrees", taskId),
    };
    for (const name of made) mkdirSync(folders[name], { recursive: true });
    tasks.push(folders);
  }
  return tasks;
}

describe("reading free space once per volume", () => {
  // Answers stay collectable for the round budget by performance.now. Holding that clock, and
  // only that clock, keeps a busy runner's pause from ageing an answer out, and lets a case move
  // past the recheck interval, while each round's own deadline still runs on real time.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["performance"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Reads until a round is complete, as the sampler does every two seconds. */
  async function settledRound(reader: DiskVolumeReader, paths: readonly DiskPath[]) {
    for (let round = 0; round < 20; round++) {
      const reading = await reader.read(paths);
      if (!reading.incomplete) return reading;
    }
    throw new Error("The reader never completed a round");
  }

  // INF-10094: a known volume is read again on one kept thread, so a round at rest starts none.
  it("40 open tasks on one volume start no discovery after the first round and one read a round", async () => {
    const home = scratchDir("infinitary-disk-once-");
    const roots: DiskPath[] = [{ path: home, location: { kind: "app-data" } }];
    const paths = diskPaths(roots, taskTree(home, 40, ["root", "temp", "evidence", "work"]));
    expect(paths).toHaveLength(161);
    const discovery = countedDiscovery();
    const reader = new DiskVolumeReader(discovery.discover);
    await reader.read(paths);
    await discovery.settled();
    expect(discovery.batches).toEqual([paths.map(({ path }) => path)]);
    const threads = threadCounter();
    const sent = vi.spyOn(Worker.prototype, "postMessage");
    try {
      for (let round = 0; round < 5; round++) {
        const reading = await settledRound(reader, paths);
        expect(reading.volumes).toEqual([
          expect.objectContaining({ location: { kind: "app-data" } }),
        ]);
        vi.advanceTimersByTime(2_000);
      }
      const reads = sent.mock.calls.length;
      expect(reads).toBeGreaterThanOrEqual(5);
      // One read per round for the one volume; a late answer can take one more round.
      expect(reads).toBeLessThanOrEqual(10);
      // The kept thread starts once in the process; an earlier case may have started it.
      expect(threads.take()).toBeLessThanOrEqual(1);
    } finally {
      sent.mockRestore();
      threads.stop();
    }
    expect(discovery.batches).toHaveLength(1);
  });

  it("remembers missing folders and finds one created there at the next recheck", async () => {
    const home = scratchDir("infinitary-disk-missing-");
    const tasks = taskTree(home, 15, ["root", "work"]);
    const firstTask = tasks[0];
    if (!firstTask) throw new Error("No task folders");
    const created: DiskPath = {
      path: firstTask.temp,
      location: { kind: "task-root", taskId: firstTask.taskId, root: "temp" },
    };
    const paths = [created, ...diskPaths([], tasks)];
    const discovery = countedDiscovery();
    const recheck = countedDiscovery();
    const reader = new DiskVolumeReader(withRecheck(discovery, recheck));
    await reader.read(paths);
    await discovery.settled();
    for (let round = 0; round < 5; round++) {
      vi.advanceTimersByTime(2_000);
      const reading = await settledRound(reader, paths);
      // The first listed folder is missing, so the volume carries the next one's location.
      expect(reading.volumes).toEqual([
        expect.objectContaining({
          location: { kind: "task-root", taskId: firstTask.taskId, root: "task" },
        }),
      ]);
    }
    expect(discovery.batches).toHaveLength(1);

    mkdirSync(created.path);
    vi.advanceTimersByTime(DISK_RECHECK_MS);
    await reader.read(paths);
    await recheck.settled();
    expect(recheck.batches).toHaveLength(1);
    expect(recheck.batches[0]).toContain(created.path);
    vi.advanceTimersByTime(2_000);
    const reading = await settledRound(reader, paths);
    expect(reading.volumes).toEqual([expect.objectContaining({ location: created.location })]);
    expect(discovery.batches).toHaveLength(1);
    expect(recheck.batches).toHaveLength(1);
  });

  /**
   * The approved plan for fewer and lighter processes at rest: the 30-second recheck started a
   * discovery process every time, a window left alone included. Folders that each answered
   * before are read again on a thread; discovery's process stays for a folder that never did.
   */
  it("rechecks folders that answered before on a thread and starts no discovery process", async () => {
    const home = scratchDir("infinitary-disk-recheck-");
    const paths = diskPaths([], taskTree(home, 3, ["root", "temp", "evidence", "work"]));
    const discovery = countedDiscovery();
    const recheck = countedDiscovery();
    const reader = new DiskVolumeReader(withRecheck(discovery, recheck));
    await reader.read(paths);
    await discovery.settled();
    await settledRound(reader, paths);
    for (let check = 0; check < 3; check++) {
      vi.advanceTimersByTime(DISK_RECHECK_MS);
      await reader.read(paths);
      await recheck.settled();
    }
    expect(discovery.batches).toHaveLength(1);
    expect(recheck.batches).toHaveLength(3);
    // The first folder is read on its own; every other folder is the recheck's.
    expect(recheck.batches[0]).toEqual(paths.slice(1).map(({ path }) => path));
    const fresh: DiskPath = { path: join(home, "fresh"), location: { kind: "work-area" } };
    mkdirSync(fresh.path);
    vi.advanceTimersByTime(DISK_RECHECK_MS);
    await reader.read([...paths, fresh]);
    await discovery.settled();
    expect(discovery.batches).toHaveLength(2);
    expect(discovery.batches[1]).toContain(fresh.path);
  });

  /**
   * INF-9469 keeps the phone test home off the host disk with a discovery that answers every
   * folder missing. Its 30-second rechecks went to a thread that read the host disk, and the
   * phone home then never let its process end, so every phone part passed and timed out.
   */
  it("rechecks with the discovery itself when it names no recheck of its own", async () => {
    const home = scratchDir("infinitary-disk-stand-in-");
    const paths = diskPaths([], taskTree(home, 2, ["root", "temp"]));
    const batches: string[][] = [];
    const reader = new DiskVolumeReader(async (asked) => {
      batches.push([...asked]);
      return new Map(asked.map((path) => [path, null]));
    });
    await reader.read(paths);
    vi.advanceTimersByTime(DISK_RECHECK_MS);
    const reading = await reader.read(paths);
    expect(batches).toEqual([paths.map(({ path }) => path), paths.map(({ path }) => path)]);
    expect(reading.volumes).toEqual([]);
  });

  it.skipIf(process.platform !== "darwin" && process.platform !== "linux")(
    "sends a folder on a volume not yet read to discovery and reports both volumes",
    async () => {
      const home = scratchDir("infinitary-disk-new-volume-");
      const paths = diskPaths([], taskTree(home, 10, ["root", "temp", "evidence", "work"]));
      const discovery = countedDiscovery();
      const reader = new DiskVolumeReader(discovery.discover);
      await reader.read(paths);
      await discovery.settled();
      await settledRound(reader, paths);
      // The device file system is another real mount on a Mac and on Linux.
      const other: DiskPath = { path: "/dev", location: { kind: "work-area" } };
      vi.advanceTimersByTime(2_000);
      await reader.read([...paths, other]);
      await discovery.settled();
      expect(discovery.batches.slice(1)).toEqual([["/dev"]]);
      vi.advanceTimersByTime(2_000);
      const reading = await settledRound(reader, [...paths, other]);
      expect(reading.volumes.map(({ location }) => location)).toEqual([
        paths[0]?.location,
        other.location,
      ]);
      expect(discovery.batches).toHaveLength(2);
    },
  );

  // A folder whose read never returns holds back only itself, never the folders listed after it.
  it.skipIf(process.platform !== "darwin" && process.platform !== "linux")(
    "holds back only the folder that blocks discovery and reads the folders after it",
    async () => {
      const home = scratchDir("infinitary-disk-blocked-");
      const tasks = taskTree(home, 2, ["root", "temp", "evidence", "work"]);
      const stuck: DiskPath = { path: join(home, "stuck"), location: { kind: "work-area" } };
      mkdirSync(stuck.path);
      const other: DiskPath = { path: "/dev", location: { kind: "app-data" } };
      const later = diskPaths([], tasks);
      const paths = [stuck, ...later, other];
      const discovery = countedDiscovery();
      discovery.control.blockAt = stuck.path;
      const reader = new DiskVolumeReader(discovery.discover);
      await reader.read(paths);
      await discovery.settled();
      vi.advanceTimersByTime(2_000);
      await reader.read(paths);
      await discovery.settled();
      expect(discovery.batches[1]).toEqual([...later, other].map(({ path }) => path));
      vi.advanceTimersByTime(2_000);
      let reading = await reader.read(paths);
      for (let round = 0; round < 20 && reading.volumes.length < 2; round++)
        reading = await reader.read(paths);
      // The volume reached only through a folder listed after the blocked one is watched.
      expect(reading.volumes.map(({ location }) => location)).toEqual([
        later[0]?.location,
        other.location,
      ]);
      // A reading stays unknown while a listed folder blocks.
      expect(reading.incomplete).toBe(true);
      expect(discovery.batches).toHaveLength(2);
      vi.advanceTimersByTime(DISK_RECHECK_MS);
      await reader.read(paths);
      await discovery.settled();
      expect(discovery.batches[2]?.at(-1)).toBe(stuck.path);
    },
  );

  it("shares one round between readers asking at the same moment", async () => {
    const home = scratchDir("infinitary-disk-shared-");
    const paths = diskPaths([], taskTree(home, 3, ["root"]));
    const discovery = countedDiscovery();
    const reader = new DiskVolumeReader(discovery.discover);
    const [watch, pause] = await Promise.all([reader.read(paths), reader.read(paths)]);
    expect(pause).toBe(watch);
    expect(discovery.batches).toHaveLength(1);
  });
});

describe("discovery probes stuck in a read", () => {
  // A folder whose read never returns keeps its probe alive past the kill; sending it again would
  // strand one more probe at every recheck until no discovery could start.
  it("send a stuck folder to no new probe while the one stuck on it lives", async () => {
    const home = scratchDir("infinitary-disk-stuck-");
    const stuck = join(home, "stuck");
    mkdirSync(stuck);
    const sent: string[][] = [];
    const probes = new DiscoveryProbes((paths, message, exited) => {
      sent.push([...paths]);
      const stop = paths.indexOf(stuck);
      const read = stop < 0 ? paths : paths.slice(0, stop);
      const worker = new Worker(READ_VOLUME, { eval: true, workerData: read, env: hostEnv() });
      worker.on("message", message);
      // A probe holding the stuck folder never exits, whatever it is asked.
      if (stop < 0) worker.once("exit", exited);
      return () => {};
    });
    expect(await probes.discover([stuck])).toEqual(new Map());
    for (let recheck = 0; recheck <= DISCOVERY_STRANDED_LIMIT; recheck++) {
      const folder = join(home, `task-${recheck}`);
      mkdirSync(folder);
      const answers = await probes.discover([stuck, folder]);
      expect(answers?.get(folder)).toMatchObject({ freeBytes: expect.any(Number) });
    }
    expect(sent.slice(1).every((paths) => !paths.includes(stuck))).toBe(true);
  });
});

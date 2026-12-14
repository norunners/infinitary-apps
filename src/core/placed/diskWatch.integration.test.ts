import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { once } from "node:events";
import { mkdir, open, stat, statfs, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { Worker } from "node:worker_threads";
import { expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import { diskFolders, readDiskFolderSizes } from "./diskFolders";
import { folderGrowth, openFileGrowth, ownedDiskFiles } from "./diskGrowth";
import { readDiskOpenFiles } from "./diskOpenFiles";
import { READ_VOLUME } from "./diskVolumeProbe";
import { type DiskDiscovery, DiskVolumeReader, type PathReading } from "./diskVolumes";
import { DiskWatch } from "./diskWatch";
import { ProcessAttribution, readProcesses, readProcessPass } from "./processResources";
import { ResourceSampler } from "./resourceSampler";
import { folderOwners, readWorkingFolders } from "./workingFolders";

/**
 * The reader stops waiting for a path at its 150 ms round deadline, and a busy runner can start a
 * probe worker slower than that. These cases test what the reader and the watch do with real
 * mount readings, not how fast a worker starts, so each reading comes from the reader's own probe,
 * awaited to its answer, and reaches the reader through its discovery seam.
 */
async function realMounts(paths: readonly string[]): Promise<DiskDiscovery> {
  const readings = new Map<string, PathReading>();
  for (const path of paths) {
    const probe = new Worker(READ_VOLUME, { eval: true, workerData: path, env: hostEnv() });
    const [reading] = await once(probe, "message");
    if (!reading) throw new Error(`The probe did not read ${path}`);
    readings.set(path, reading);
  }
  return async (asked) => new Map(asked.map((path) => [path, readings.get(path)]));
}

it("samples real work volumes without CPU or memory on an idle disk read", async () => {
  // The disk-watch review enables checks while idle without requiring a resource window.
  const root = scratchDir("infinitary-idle-disk-");
  const { blocks, bsize } = await statfs(root, { bigint: true });
  const discovery = await realMounts([root]);
  let resourceReads = 0;
  const sampler = new ResourceSampler({
    cpus: () => {
      resourceReads++;
      return [];
    },
    memory: () => {
      resourceReads++;
      return null;
    },
    disk: { roots: [{ path: root, location: { kind: "app-data" } }], tasks: () => [], discovery },
  });
  const reading = await sampler.readDisk();
  expect(reading?.disk).toMatchObject({
    incomplete: false,
    volumes: [{ totalBytes: Number(blocks * bsize), location: { kind: "app-data" } }],
  });
  expect(resourceReads).toBe(0);
});

it.skipIf(process.platform !== "darwin")(
  "collects native process identities only when idle Mac disk diagnosis needs them",
  async () => {
    // The approved idle check keeps outside-writer attribution but does not poll processes at rest.
    const root = scratchDir("infinitary-idle-writer-");
    const roots = [{ path: root, location: { kind: "app-data" as const } }];
    const space = await new DiskVolumeReader(await realMounts([root])).read(roots);
    expect(space.incomplete).toBe(false);
    const volume = space.volumes[0];
    if (!volume) throw new Error("Native scratch volume did not report");
    const gib = 1024 ** 3;
    const replay = vi.spyOn(DiskWatch.prototype, "space");
    replay
      .mockResolvedValueOnce({ ...space, volumes: [{ ...volume, freeBytes: 20 * gib }] })
      .mockResolvedValueOnce({ ...space, volumes: [{ ...volume, freeBytes: 19.75 * gib }] });
    let at = 0;
    const processes = vi.fn(readProcessPass);
    let fullReads = 0;
    const sampler = new ResourceSampler({
      now: () => at,
      processes,
      cpus: () => {
        fullReads++;
        return [];
      },
      memory: () => {
        fullReads++;
        return null;
      },
      disk: { roots, tasks: () => [] },
    });
    try {
      await sampler.readDisk();
      expect(processes).not.toHaveBeenCalled();
      at = 5_000;
      const low = await sampler.readDisk();
      expect(low?.disk.volumes[0]).toMatchObject({ state: "low", diagnosing: true });
      expect(processes).toHaveBeenCalledTimes(1);
      expect(fullReads).toBe(0);
    } finally {
      replay.mockRestore();
      await Promise.allSettled(processes.mock.results.map(({ value }) => value));
    }
  },
);

it("reports work locations on the same real filesystem once, in bytes", async () => {
  // INF-7973: paths on the same device are one observation, regardless of the folder's role.
  const root = scratchDir("infinitary-disk-volumes-");
  const work = join(root, "work");
  await mkdir(work);
  const metadata = await stat(root, { bigint: true });
  const identity = createHash("sha256")
    .update(`${metadata.dev}:${metadata.ino}:${metadata.birthtimeNs}`)
    .digest("hex");
  const before = await statfs(root, { bigint: true });
  const actual = await new DiskVolumeReader(await realMounts([root, work])).read([
    { path: root, location: { kind: "app-data" } },
    { path: work, location: { kind: "work-area" } },
    { path: root, location: { kind: "app-data" } },
  ]);
  const after = await statfs(root, { bigint: true });
  expect(actual).toEqual({
    incomplete: false,
    volumes: [
      {
        device: (await stat(work, { bigint: true })).dev,
        location: { kind: "app-data" },
        mountIdentity: expect.any(String),
        volumeIdentity: identity,
        totalBytes: Number(after.blocks * after.bsize),
        freeBytes: expect.any(Number),
      },
    ],
  });
  const free = [before, after].map(({ bavail, bsize }) => Number(bavail * bsize));
  // Other work can allocate blocks between the two native observations.
  const tolerance = 16 * 1024 * 1024;
  expect(actual.volumes[0]?.freeBytes).toBeGreaterThanOrEqual(Math.min(...free) - tolerance);
  expect(actual.volumes[0]?.freeBytes).toBeLessThanOrEqual(Math.max(...free) + tolerance);
});

it("delivers a real mount reading from the reader's own worker when its first answer misses the round", async () => {
  // INF-8438: the reader's worker can answer after its round's 150 ms deadline on a busy runner;
  // the next round still delivers that late answer.
  const root = scratchDir("infinitary-disk-late-answer-");
  const roots = [{ path: root, location: { kind: "app-data" as const } }];
  const metadata = await stat(root, { bigint: true });
  const identity = createHash("sha256")
    .update(`${metadata.dev}:${metadata.ino}:${metadata.birthtimeNs}`)
    .digest("hex");
  const workers: Worker[] = [];
  const started = (message: unknown) => workers.push((message as { worker: Worker }).worker);
  const reader = new DiskVolumeReader();
  // A late answer stays collectable for 150 ms by performance.now. Holding that clock, and only
  // that clock, keeps a runner's pause between the answer and the next round from ageing it out,
  // while the round's own deadline still runs on real time.
  vi.useFakeTimers({ toFake: ["performance"] });
  try {
    subscribe("worker_threads", started);
    const round = reader.read(roots);
    unsubscribe("worker_threads", started);
    const [worker] = workers;
    if (!worker || workers.length !== 1) throw new Error("The reader did not start one worker");
    const exited = once(worker, "exit");
    const first = await round;
    await exited;
    // A quiet runner answers within the first round; a busy one leaves it for the next.
    const delivered = first.incomplete ? await reader.read(roots) : first;
    expect(delivered).toMatchObject({
      incomplete: false,
      volumes: [{ device: metadata.dev, volumeIdentity: identity, location: roots[0]?.location }],
    });
  } finally {
    unsubscribe("worker_threads", started);
    vi.useRealTimers();
  }
});

// INF-10094: the disk is read every five seconds while the app rests, and starting a thread costs
// tens of milliseconds of processor time, so a known volume is read again on a kept thread; an idle
// thread holds about ten megabytes, so every reader in the process shares that one thread.
it("reads known volumes again on one thread every reader shares, starting none", async () => {
  const root = scratchDir("infinitary-disk-kept-thread-");
  const roots = [{ path: root, location: { kind: "app-data" as const } }];
  const device = (await stat(root, { bigint: true })).dev;
  const mounts = await realMounts([root]);
  const reader = new DiskVolumeReader(mounts);
  const other = new DiskVolumeReader(mounts);
  let threads = 0;
  const started = () => {
    threads += 1;
  };
  // The first reading of a known volume may start the kept thread, unless an earlier test did.
  // A busy runner can start that thread past the round's budget: the reader hands its late answer
  // to the next round, which completes without reading, and ends the late thread. So the thread is
  // kept only once a round completes right after another complete round, which leaves it no late
  // answer to take.
  expect((await reader.read(roots)).incomplete).toBe(false);
  let completeInARow = 1;
  await expect
    .poll(
      async () => {
        completeInARow = (await reader.read(roots)).incomplete ? 0 : completeInARow + 1;
        return completeInARow;
      },
      { timeout: 10_000 },
    )
    .toBeGreaterThanOrEqual(2);
  expect((await other.read(roots)).incomplete).toBe(false);
  subscribe("worker_threads", started);
  try {
    for (let round = 0; round < 5; round++)
      for (const each of [reader, other])
        expect(await each.read(roots)).toMatchObject({
          incomplete: false,
          volumes: [{ device, location: roots[0]?.location }],
        });
    expect(threads).toBe(0);
  } finally {
    unsubscribe("worker_threads", started);
  }
});

it("delivers a steady-low warning after the only work root disappears", async () => {
  // INF-7973: a steady-low disk warns even if the helper’s first answer never reaches the home.
  const root = scratchDir("infinitary-disk-disconnected-");
  const roots = [{ path: root, location: { kind: "app-data" as const } }];
  const watch = new DiskWatch({ roots, tasks: () => [], discovery: await realMounts([root]) });
  const native = await watch.space([]);
  const volume = native.volumes[0];
  if (!volume) throw new Error("The native work volume was not read");
  const low = 10 * 1024 ** 3;
  const processes = { processes: [], owners: new Map<number, string>() };
  watch.observe({ ...native, volumes: [{ ...volume, freeBytes: low }] }, [], 0, 1, processes);
  const absent = { volumes: [], incomplete: false };
  const reconnect = watch.observe(absent, [], 30_000, 2, processes);
  expect(reconnect.volumes).toMatchObject([
    { id: 1, state: "unknown", diagnosing: false, qualifying: { state: "low", freeBytes: low } },
  ]);
  watch.acknowledge({ epoch: "d46b67d1-a5e2-41a2-aec4-4373fbc33d9e", through: 2, volumes: [1] });
  expect(watch.observe(absent, [], 32_000, 3, processes).volumes).toEqual([]);
});

it("retains five minutes of rates and its cleanup selector across two roots on one filesystem", async () => {
  // INF-7973: history belongs to the filesystem; cleanup approval belongs to the original root.
  const root = scratchDir("infinitary-disk-root-switch-");
  const work = join(root, "work");
  await mkdir(work);
  const original = { path: root, location: { kind: "app-data" as const } };
  const alternate = { path: work, location: { kind: "work-area" as const } };
  const reader = new DiskVolumeReader(await realMounts([root, work]));
  const before = await reader.read([original]);
  const after = await reader.read([alternate]);
  const first = before.volumes[0];
  const second = after.volumes[0];
  if (!first || !second) throw new Error("The native roots were not read");
  const watch = new DiskWatch({ roots: [original, alternate], tasks: () => [] });
  const processes = { processes: [], owners: new Map<number, string>() };
  const gib = 1024 ** 3;
  for (let seconds = 0; seconds <= 300; seconds += 2)
    watch.observe(
      {
        ...before,
        volumes: [{ ...first, freeBytes: Math.round((220 - (3.5 * seconds) / 60) * gib) }],
      },
      [],
      seconds * 1000,
      seconds / 2 + 1,
      processes,
    );
  const switched = watch.observe(
    { ...after, volumes: [{ ...second, freeBytes: 202 * gib }] },
    [],
    302_000,
    152,
    processes,
  );
  expect(switched.volumes).toMatchObject([
    {
      id: 1,
      state: "filling",
      volumeIdentity: first.volumeIdentity,
      location: original.location,
      qualifying: { state: "filling", freeBytes: 202.5 * gib },
    },
  ]);
});

it.skipIf(process.platform !== "linux" && process.platform !== "darwin")(
  "keeps an undelivered warning separate when a different mounted filesystem reuses a device number",
  async () => {
    // INF-7973: replay a device-number collision with identities read from two real mounts.
    const root = scratchDir("infinitary-disk-replacement-");
    const original = { path: root, location: { kind: "app-data" as const } };
    const next = { path: "/dev", location: { kind: "work-area" as const } };
    const reader = new DiskVolumeReader(await realMounts([root, next.path]));
    const before = await reader.read([original]);
    const after = await reader.read([next]);
    const first = before.volumes[0];
    const second = after.volumes[0];
    if (!first || !second) throw new Error("The native mounts were not read");
    expect(second.device).not.toBe(first.device);
    const watch = new DiskWatch({ roots: [original, next], tasks: () => [] });
    const processes = { processes: [], owners: new Map<number, string>() };
    watch.observe(
      { ...before, volumes: [{ ...first, freeBytes: 10 * 1024 ** 3 }] },
      [],
      0,
      1,
      processes,
    );
    const reused = { ...after, volumes: [{ ...second, device: first.device }] };
    const mixed = watch.observe(
      { ...before, volumes: [{ ...first, freeBytes: 10 * 1024 ** 3 }, ...reused.volumes] },
      [],
      30_000,
      2,
      processes,
    );
    expect(mixed).toMatchObject({
      incomplete: true,
      volumes: [
        {
          id: 1,
          state: "unknown",
          growth: [],
          volumeIdentity: first.volumeIdentity,
          qualifying: { state: "low" },
        },
      ],
    });
    const reconnect = watch.observe(reused, [], 32_000, 3, processes);
    expect(reconnect.volumes).toMatchObject([
      { id: 2, volumeIdentity: second.volumeIdentity, location: next.location },
      {
        id: 1,
        volumeIdentity: first.volumeIdentity,
        location: original.location,
        qualifying: { state: "low" },
      },
    ]);
    watch.acknowledge({ epoch: "d46b67d1-a5e2-41a2-aec4-4373fbc33d9e", through: 3, volumes: [2] });
    expect(watch.observe(reused, [], 34_000, 4, processes).volumes.map(({ id }) => id)).toEqual([
      2, 1,
    ]);
  },
);

it.skipIf(process.platform !== "linux" && process.platform !== "darwin")(
  "attributes a bounded self-feeding file via real OS descriptors without sending process numbers or absolute paths",
  async () => {
    // INF-7973: a follower reads and writes the same log. The parent grants exactly one append.
    const root = scratchDir("infinitary-disk-follower-");
    const temp = join(root, "temp");
    await mkdir(temp);
    const path = join(temp, "output.log");
    const initial = "Saved build output\n";
    await writeFile(path, initial);
    const taskId = "release-notes";
    const child = spawn(
      process.execPath,
      [
        "-e",
        `
      const fs = require('node:fs');
      const path = process.argv[1];
      const from = fs.openSync(path, 'r');
      const to = fs.openSync(path, 'a');
      let appended = false;
      process.on('message', () => {
        if (appended) return;
        appended = true;
        const line = Buffer.alloc(fs.fstatSync(from).size);
        fs.readSync(from, line);
        fs.writeSync(to, line);
        process.send('appended');
      });
      process.send('open');
    `,
        path,
      ],
      { cwd: temp, env: hostEnv(), stdio: ["ignore", "ignore", "inherit", "ipc"] },
    );
    const opened = once(child, "message");
    const exited = once(child, "exit");
    const folders = await diskFolders([{ root, temp, evidence: join(root, "evidence"), taskId }]);
    const attribution = new ProcessAttribution();
    const frame = async (at: number, owned: boolean) => {
      const processes = await readProcesses();
      if (!processes || !child.pid)
        throw new Error("Native process table did not include the fixture");
      const raw = (await readDiskOpenFiles(processes)).filter((file) => file.pid === child.pid);
      const working = await readWorkingFolders([child.pid]);
      const owners =
        owned && working
          ? attribution.owners(
              processes,
              new Map(),
              new Map(),
              await folderOwners(working, [{ taskId, folders: [temp] }]),
            )
          : new Map();
      return { at, entries: ownedDiskFiles(raw, processes, owners, folders) };
    };
    try {
      expect((await opened)[0]).toBe("open");
      const before = await frame(0, true);
      const unownedBefore = await frame(0, false);
      const appended = once(child, "message");
      child.send("append");
      expect((await appended)[0]).toBe("appended");
      const after = await frame(30_000, true);
      const unownedAfter = await frame(30_000, false);
      const device = (await stat(path, { bigint: true })).dev;
      const program = basename(process.execPath);
      expect(openFileGrowth(before, after)).toEqual([
        {
          device,
          growth: {
            kind: "task-file",
            taskId,
            root: "temp",
            path: "output.log",
            program,
            sizeBytes: Buffer.byteLength(initial) * 2,
            growthBytesPerMinute: Buffer.byteLength(initial) * 2,
            readsItToo: true,
          },
        },
      ]);
      expect(openFileGrowth(unownedBefore, unownedAfter)).toEqual([
        {
          device,
          growth: {
            kind: "other-program",
            program,
            growthBytesPerMinute: Buffer.byteLength(initial) * 2,
          },
        },
      ]);
    } finally {
      if (child.connected) child.disconnect();
      await exited;
    }
  },
);

it.skipIf(process.platform !== "linux" && process.platform !== "darwin")(
  "names the follower of a log its shell also holds, reading it too",
  async () => {
    // INF-9163: the shell that redirected the output holds the log as well; the row names
    // the program below it, the one that relays the log into itself.
    const root = scratchDir("infinitary-disk-shared-");
    const temp = join(root, "temp");
    await mkdir(temp);
    const path = join(temp, "run.log");
    const taskId = "release-notes";
    const follower = `
      const fs = require('node:fs');
      const from = fs.openSync(process.argv[1], 'r');
      require('node:readline').createInterface({ input: process.stdin }).on('line', () => {
        const bytes = Buffer.alloc(4096, 48);
        fs.readSync(from, bytes, 0, Math.min(bytes.length, fs.fstatSync(from).size), 0);
        fs.writeSync(1, bytes);
        console.error('appended');
      });
      console.error('open');`;
    const output = await open(path, "w");
    // The trailing `:` keeps bash from replacing itself with the follower.
    const shell = spawn("/bin/bash", ["-c", '"$FOLLOWER_NODE" -e "$FOLLOWER" "$FOLLOWER_LOG"; :'], {
      cwd: temp,
      env: hostEnv({ FOLLOWER_NODE: process.execPath, FOLLOWER: follower, FOLLOWER_LOG: path }),
      stdio: ["pipe", output.fd, "pipe"],
    });
    await output.close();
    const { stdin, stderr } = shell;
    if (!stdin || !stderr) throw new Error("The shell's pipes did not open");
    const said = createInterface({ input: stderr });
    const hear = () => once(said, "line", { signal: AbortSignal.timeout(4000) });
    const exited = once(shell, "exit");
    const folders = await diskFolders([{ root, temp, evidence: join(root, "evidence"), taskId }]);
    const attribution = new ProcessAttribution();
    const frame = async (at: number) => {
      const processes = await readProcesses();
      if (!processes || !shell.pid)
        throw new Error("Native process table did not include the shell");
      const { ino } = await stat(path, { bigint: true });
      const raw = (await readDiskOpenFiles(processes)).filter((file) => file.inode === ino);
      const owners = attribution.owners(processes, new Map([[shell.pid, taskId]]));
      return { at, processes, entries: ownedDiskFiles(raw, processes, owners, folders) };
    };
    try {
      expect((await hear())[0]).toBe("open");
      const appended = hear();
      stdin.write("append\n");
      expect((await appended)[0]).toBe("appended");
      const before = await frame(0);
      const writers = new Set(before.entries.filter(({ write }) => write).map(({ pid }) => pid));
      expect(writers.size).toBe(2);
      const again = hear();
      stdin.write("append\n");
      expect((await again)[0]).toBe("appended");
      const after = await frame(30_000);
      expect(openFileGrowth(before, after)).toEqual([
        {
          device: (await stat(path, { bigint: true })).dev,
          growth: {
            kind: "task-file",
            taskId,
            root: "temp",
            path: "run.log",
            program: basename(process.execPath),
            sizeBytes: 8192,
            growthBytesPerMinute: 8192,
            readsItToo: true,
          },
        },
      ]);
    } finally {
      stdin.end();
      await exited;
    }
  },
);

it("names a task folder that grew after a writer closed its output", async () => {
  // INF-7973: Windows and otherwise unexplained growth use two actual folder measurements.
  const root = scratchDir("infinitary-disk-folder-");
  const temp = join(root, "temp");
  const evidence = join(root, "evidence");
  await Promise.all([mkdir(temp), mkdir(evidence)]);
  const taskId = "release-notes";
  const folders = await diskFolders([{ root, temp, evidence, taskId }]);
  const device = (await stat(temp, { bigint: true })).dev;
  const disk = new Set([device]);
  const before = await readDiskFolderSizes(folders, disk);
  const html = "<!doctype html><title>Release notes</title><h1>Release notes</h1>";
  await writeFile(join(temp, "release-notes.html"), html);
  const file = await stat(join(temp, "release-notes.html"), { bigint: true });
  const basis = process.platform === "win32" ? "logical" : "allocated";
  const bytes = basis === "logical" ? Buffer.byteLength(html) : Number(file.blocks * 512n);
  const after = await readDiskFolderSizes(folders, disk);
  expect(folderGrowth({ at: 0, entries: before }, { at: 60_000, entries: after })).toEqual([
    {
      device,
      growth: {
        kind: "task-folder",
        taskId,
        root: "temp",
        basis,
        sizeBytes: bytes,
        growthBytesPerMinute: bytes,
      },
    },
  ]);
});

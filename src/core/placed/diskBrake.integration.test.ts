// @vitest-environment node
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import type { ResourceObservation } from "@shared/resources";
import { beforeAll, describe, expect, it, test, vi } from "vitest";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AxiChannel } from "../axi/channel";
import { hostEnv } from "../hostEnv";
import { forkChildProcess } from "../sql/forkChildProcess";
import { sweepLeftovers } from "../tasks/leftoverPrograms";
import { DiskBrake } from "./diskBrake";
import { DiskPauses } from "./diskPauses";
import { LoadLine } from "./loadLine";
import { ProcessAttribution, type ProcessReading, readProcesses } from "./processResources";
import { processRoots } from "./processRoots";

// A close test below makes one process read fail; every other read is the real one.
vi.mock("./processResources", async (original) => {
  const real = await original<typeof import("./processResources")>();
  return { ...real, readProcesses: vi.fn(real.readProcesses) };
});

const runsHere = process.platform === "darwin";
const MIB = 1024 ** 2;
const FILE_FOLLOWER = `
  const fs = require('node:fs');
  const path = process.argv[1];
  const file = fs.openSync(path, 'a+');
  fs.writeSync(file, Buffer.alloc(1048576, 48));
  fs.fsyncSync(file);
  process.on('SIGTERM', () => {
    fs.writeFileSync(path + '.term', 'closed by SIGTERM');
    process.exit(0);
  });
  console.log('ready');
  require('node:readline').createInterface({ input: process.stdin }).on('line', (command) => {
    if (command === 'sparse') fs.ftruncateSync(file, fs.fstatSync(file).size + 1048576);
    else {
      const bytes = Buffer.alloc(1048576);
      fs.readSync(file, bytes, 0, bytes.length, 0);
      fs.writeSync(file, bytes);
    }
    console.log('appended');
  });`;

// INF-7973: a paused task writer survives a service restart and only the task's close ends it.
test.skipIf(!runsHere)(
  "pauses only a corroborated native writer, rearms after continuation, and closes through TERM",
  async () => {
    const dir = scratchDir("infinitary-disk-brake-");
    const root = join(dir, "task");
    const temp = join(root, "temp");
    mkdirSync(temp, { recursive: true });
    const device = statSync(temp, { bigint: true }).dev;
    const releases: (() => void)[] = [];
    const children: ReturnType<typeof spawn>[] = [];
    const hear = (lines: ReturnType<typeof createInterface>) =>
      once(lines, "line", { signal: AbortSignal.timeout(4000) });
    const start = async (name: string, owner?: string, protect = false, outside = false) => {
      const file = join(outside ? dir : temp, `${name}.log`);
      const child = spawn(process.execPath, ["-e", FILE_FOLLOWER, file], {
        cwd: temp,
        stdio: ["pipe", "pipe", "inherit"],
        env: hostEnv(),
      });
      children.push(child);
      const lines = createInterface({ input: child.stdout });
      await hear(lines);
      const pid = child.pid;
      if (!pid) throw new Error("The file follower did not start");
      if (owner) releases.push(processRoots.add(pid, owner, protect));
      return {
        pid,
        file,
        append: async (request = "append") => {
          const written = hear(lines);
          child.stdin.write(`${request}\n`);
          await written;
        },
      };
    };
    try {
      const writer = await start("build", "build-task");
      const peer = await start("package", "other-task");
      const burst = await start("linker", "build-task");
      const idle = await start("idle", "other-task");
      const model = await start("claude", "other-task", true);
      const unowned = await start("outside");
      const outside = await start("outside-task-root", "build-task", false, true);
      const sparse = await start("sparse", "build-task");
      const initialSparseBlocks = statSync(sparse.file).blocks;
      const ids = [
        writer.pid,
        peer.pid,
        burst.pid,
        idle.pid,
        model.pid,
        unowned.pid,
        outside.pid,
        sparse.pid,
      ];
      const tasks = () =>
        ["build-task", "other-task"].map((taskId) => ({
          taskId,
          root,
          temp,
          evidence: join(root, "evidence"),
        }));
      const pauses = new DiskPauses(dir);
      const pauseFile = join(dir, "disk", "paused.json");
      const mismatchedBirth = "replaced-task-writer";
      let beforeSignal: unknown;
      expect(
        await pauses.pause(
          {
            pid: writer.pid,
            started: mismatchedBirth,
            taskId: "build-task",
            program: "node",
            localFile: writer.file,
          },
          async (pid, started) => {
            beforeSignal = JSON.parse(readFileSync(pauseFile, "utf8")).records;
            const row = (await readProcesses())?.find((process) => process.pid === pid);
            return row?.started === started;
          },
        ),
      ).toBe(false);
      expect(beforeSignal).toEqual([
        expect.objectContaining({ pid: writer.pid, started: mismatchedBirth, confirmed: false }),
      ]);
      expect(JSON.parse(readFileSync(pauseFile, "utf8")).records).toEqual([]);
      const volume = (freeBytes: number) => ({
        device,
        mountIdentity: "disposable-work-volume",
        volumeIdentity: "0".repeat(64),
        freeBytes,
        totalBytes: 64 * MIB,
        location: { kind: "app-data" as const },
      });
      const stopReads: string[] = [];
      const brake = new DiskBrake({
        tasks,
        pauses,
        readStopVolume: async ({ path }) => {
          stopReads.push(path);
          return volume((stopReads.length === 1 ? 50 : 20) * MIB);
        },
      });
      const attribution = new ProcessAttribution();
      const source = async () => {
        const processes = (await readProcesses()) ?? [];
        return { processes, owners: attribution.owners(processes, processRoots.read()) };
      };
      const sample = (tick: number, freeBytes: number) =>
        brake.sample(tick * 15_000, { incomplete: false, volumes: [volume(freeBytes)] }, source);
      const stopped = async () =>
        (await readProcesses())
          ?.filter((row) => ids.includes(row.pid) && row.stopped)
          .map((row) => row.pid);
      for (let tick = 0; tick <= 9; tick++) {
        await writer.append();
        await peer.append();
        await model.append();
        await unowned.append();
        await outside.append();
        await sparse.append("sparse");
        if (tick === 2) await burst.append();
        await sample(tick, (32 - tick) * MIB);
        if (tick < 9) expect(pauses.observed()).toHaveLength(0);
      }
      expect(statSync(sparse.file).blocks).toBe(initialSparseBlocks);
      expect(pauses.observed()).toEqual([]);
      expect(await stopped()).toEqual([]);
      expect(stopReads).toHaveLength(1);
      expect([realpathSync(writer.file), realpathSync(peer.file)]).toContain(stopReads[0]);
      for (let tick = 10; tick <= 19; tick++) {
        await writer.append();
        await sample(tick, (51 - tick) * MIB);
        if (tick < 19) expect(pauses.observed()).toEqual([]);
      }
      const first = new DiskPauses(dir).observed();
      expect(first).toEqual([
        {
          id: expect.any(String),
          at: expect.any(Number),
          taskId: "build-task",
          program: "node",
          file: { path: "build.log", root: "temp" },
        },
      ]);
      await expect.poll(stopped).toEqual([writer.pid]);
      await sample(20, 50 * MIB);
      expect(await stopped()).toEqual([writer.pid]);
      process.kill(writer.pid, "SIGCONT");
      for (let tick = 21; tick <= 29; tick++) {
        await writer.append();
        await sample(tick, (68 - tick) * MIB);
        if (tick < 29) expect(pauses.observed()).toEqual(first);
      }
      const resumed = new DiskPauses(dir);
      const delivered = resumed.observed();
      expect(delivered.map(({ taskId }) => taskId)).toEqual(["build-task", "build-task"]);
      expect(new Set(delivered.map(({ id }) => id)).size).toBe(2);
      await expect.poll(stopped).toEqual([writer.pid]);
      const close = await sweepLeftovers({
        taskFolder: root,
        folders: [temp],
        endDiskPauses: () => resumed.end("build-task", 600),
      });
      expect(close.programs).toEqual([
        expect.objectContaining({ pid: writer.pid, outcome: "ended" }),
      ]);
      expect(readFileSync(`${writer.file}.term`, "utf8")).toBe("closed by SIGTERM");
      expect(
        (await readProcesses())?.some(({ pid, exited }) => pid === writer.pid && !exited),
      ).toBe(false);
      const afterClose = new DiskPauses(dir);
      expect(afterClose.needsReconcile()).toBe(false);
      expect(afterClose.observed()).toEqual(delivered);
      afterClose.acknowledge(delivered.map(({ id }) => id));
      expect(new DiskPauses(dir).observed()).toEqual([]);
    } finally {
      for (const release of releases) release();
      await Promise.all(
        children.map(async (child) => {
          if (child.exitCode !== null || child.signalCode !== null) return;
          const exit = once(child, "exit");
          child.kill("SIGKILL");
          await exit;
        }),
      );
    }
  },
  35_000,
);

// INF-7973: descriptor checks run on 15-second deadlines, not 15 seconds after discovery finishes.
test("brake deadlines do not drift with discovery latency", async () => {
  const dir = scratchDir("infinitary-disk-brake-clock-");
  // A computer with no task active here and no pause to reconcile reads nothing for a scan.
  const task = {
    taskId: "build-task",
    root: dir,
    temp: join(dir, "temp"),
    evidence: join(dir, "evidence"),
  };
  const brake = new DiskBrake({ tasks: () => [task], pauses: new DiskPauses(dir) });
  vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
  try {
    const started: number[] = [];
    brake.start(
      async () => {
        started.push(performance.now());
        await new Promise((resolve) => setTimeout(resolve, 300));
        return { volumes: [], incomplete: false };
      },
      { processes: [], owners: new Map() },
    );
    await vi.advanceTimersByTimeAsync(60_400);
    expect(started).toEqual([15_000, 30_000, 45_000, 60_000]);
    brake.dispose();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(started).toHaveLength(4);
  } finally {
    brake.dispose();
    vi.useRealTimers();
  }
});

async function follower(file: string, cwd: string) {
  const child = spawn(process.execPath, ["-e", FILE_FOLLOWER, file], {
    cwd,
    stdio: ["pipe", "pipe", "inherit"],
    env: hostEnv(),
  });
  const pid = child.pid;
  const end = async () => {
    if (!pid || child.exitCode !== null || child.signalCode !== null) return;
    const exit = once(child, "exit");
    child.kill("SIGKILL");
    await exit;
  };
  try {
    if (!pid) throw new Error("The file follower did not start");
    await once(createInterface({ input: child.stdout }), "line", {
      signal: AbortSignal.timeout(4000),
    });
  } catch (error) {
    await end();
    throw error;
  }
  return { pid, file, end };
}

const reading = async (pid: number) => (await readProcesses())?.find((row) => row.pid === pid);
const signalsTo = (pid: number, sent: { mock: { calls: readonly (readonly unknown[])[] } }) =>
  sent.mock.calls.filter(([target]) => target === pid).map(([, signal]) => signal);

// INF-7973: close checks a recorded writer's birth before it signals.
test.skipIf(!runsHere)(
  "close leaves alone a program that holds a paused writer's process number",
  async () => {
    const dir = scratchDir("infinitary-disk-pause-number-");
    const temp = join(dir, "task", "temp");
    mkdirSync(temp, { recursive: true });
    const other = await follower(join(temp, "package.log"), temp);
    const sent = vi.spyOn(process, "kill");
    try {
      const pauses = new DiskPauses(dir);
      // The record of an earlier writer whose process number `other` now holds.
      expect(
        await pauses.pause(
          {
            pid: other.pid,
            started: "Tue Dec  1 11:06:54 2026",
            taskId: "build-task",
            program: "node",
            localFile: other.file,
          },
          async () => true,
        ),
      ).toBe(true);
      process.kill(other.pid, "SIGCONT");
      sent.mockClear();
      expect(await pauses.end("build-task", 600)).toEqual([
        expect.objectContaining({ pid: other.pid, outcome: "gone" }),
      ]);
      expect(signalsTo(other.pid, sent)).toEqual([]);
      expect(existsSync(`${other.file}.term`)).toBe(false);
      const after = await reading(other.pid);
      expect(after && !after.exited && !after.stopped).toBe(true);
      expect(new DiskPauses(dir).needsReconcile()).toBe(false);
    } finally {
      sent.mockRestore();
      await other.end();
    }
  },
);

// INF-7973: a writer the close cannot verify is reported with the leftovers, and its record stays.
test.skipIf(!runsHere)(
  "a paused writer the close cannot verify is reported and stays recorded",
  async () => {
    const dir = scratchDir("infinitary-disk-pause-unread-");
    const root = join(dir, "task");
    const temp = join(root, "temp");
    mkdirSync(temp, { recursive: true });
    const real = await vi.importActual<typeof import("./processResources")>("./processResources");
    const writer = await follower(join(temp, "build.log"), temp);
    const sent = vi.spyOn(process, "kill");
    try {
      const started = (await reading(writer.pid))?.started;
      if (!started) throw new Error("The writer has no birth");
      const pauses = new DiskPauses(dir);
      expect(
        await pauses.pause(
          {
            pid: writer.pid,
            started,
            taskId: "build-task",
            program: "node",
            localFile: writer.file,
          },
          async () => true,
        ),
      ).toBe(true);
      vi.mocked(readProcesses).mockResolvedValue(null);
      sent.mockClear();
      const close = await sweepLeftovers({
        taskFolder: root,
        folders: [temp],
        endDiskPauses: () => pauses.end("build-task", 600),
      });
      vi.mocked(readProcesses).mockImplementation(real.readProcesses);
      expect(close.programs).toEqual([
        expect.objectContaining({ pid: writer.pid, outcome: "survived" }),
      ]);
      // A stopped program queues TERM without running its handler, so its receipt cannot show this.
      expect(signalsTo(writer.pid, sent)).toEqual([]);
      expect(existsSync(`${writer.file}.term`)).toBe(false);
      expect(await reading(writer.pid)).toMatchObject({ started, stopped: true });
      expect(new DiskPauses(dir).needsReconcile()).toBe(true);
    } finally {
      sent.mockRestore();
      vi.mocked(readProcesses).mockImplementation(real.readProcesses);
      await writer.end();
    }
  },
);

/**
 * INF-9163: the reported self-feeding log, held open by a load wrapper, its
 * supervisor, the payload shell and a follower. The follower writes one MiB to
 * its standard output, the log, per line on its input; with `reads` it relays
 * the log's own start, as `tail -f` relayed the reported log into itself.
 * It never writes unasked, so the disk holds only what the test requested.
 */
const SHARED_WRITER = `
  const fs = require('node:fs');
  const from = process.argv[2] === 'reads' ? fs.openSync(process.argv[1], 'r') : undefined;
  require('node:readline').createInterface({ input: process.stdin }).on('line', () => {
    const bytes = Buffer.alloc(1048576, 48);
    if (from !== undefined)
      fs.readSync(from, bytes, 0, Math.min(bytes.length, fs.fstatSync(from).size), 0);
    fs.writeSync(1, bytes);
    fs.fsyncSync(1);
  });`;
// The model client's stand-in runs the command as a crewmate's shell tool does: in zsh.
const CLIENT = `
  const shell = require('node:child_process').spawn('/bin/zsh', ['-c', process.env.SHARED_COMMAND], {
    stdio: 'inherit',
  });
  shell.on('exit', (code) => process.exit(code ?? 1));`;
// The trailing `:` keeps zsh and bash from replacing themselves with their last program.
const SHARED_COMMAND = `"$SHARED_LAUNCHER" run --processors 1 --memory-mib 64 -- /bin/bash -c '"$SHARED_NODE" -e "$SHARED_WRITER" "$SHARED_LOG" "$SHARED_MODE"; :' > "$SHARED_LOG" 2>&1; :`;

// The ordinary-use Mac reading recorded by SCR-380 (loadLine.integration.test.ts), so the line admits the run.
const QUIET_MAC: ResourceObservation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 250,
  cpu: { logicalCpus: 10, idleFraction: 0.77 },
  memory: {
    totalBytes: 25_165_824 * 1024,
    freeBytes: 356_672 * 1024,
    purgeableBytes: 335_184 * 1024,
    fileBackedBytes: 6_852_624 * 1024,
  },
};

const lsofHolders = async (path: string) => {
  const child = spawn("/usr/sbin/lsof", ["-t", path], { stdio: ["ignore", "pipe", "ignore"] });
  let text = "";
  child.stdout.on("data", (chunk) => {
    text += chunk;
  });
  await once(child, "exit");
  return text.split("\n").filter(Boolean).map(Number);
};

// Each case starts the task channel, the wrapper and its run, then takes 13 readings: about 6 s on a quiet Mac.
describe.skipIf(!runsHere)("a log its holders share", { timeout: 30_000 }, () => {
  const bin = resolve(__dirname, "../../../resources/axi-bin");
  let entry: string;
  beforeAll(async () => {
    entry = await bundleAxiProcess();
  }, 60_000);

  async function sharedLog(mode: "reads" | "writes", protect: boolean) {
    const dir = scratchDir("infinitary-disk-shared-");
    const root = join(dir, "task");
    const temp = join(root, "temp");
    mkdirSync(temp, { recursive: true });
    const log = join(temp, "run.log");
    const taskId = "build-task";
    const line = new LoadLine({ stateFile: join(dir, "load.json"), now: () => 0 });
    line.observe(QUIET_MAC, null);
    const channel = await AxiChannel.open({
      spawner: forkChildProcess(entry),
      binDir: bin,
      version: "9.9.9-test",
      keysDir: join(dir, "keys"),
    });
    const shell = channel.grant(taskId, { load: line.forTask(taskId) });
    const client = spawn(process.execPath, ["-e", CLIENT], {
      cwd: temp,
      stdio: ["pipe", "ignore", "inherit"],
      env: hostEnv({
        ...shell.env,
        SHARED_COMMAND,
        SHARED_LAUNCHER: join(bin, "infinitary-load-axi"),
        SHARED_NODE: process.execPath,
        SHARED_WRITER,
        SHARED_LOG: log,
        SHARED_MODE: mode,
      }),
    });
    const pid = client.pid;
    if (!pid) throw new Error("The client stand-in did not start");
    const release = processRoots.add(pid, taskId, protect);
    const end = async () => {
      release();
      // Every holder of the log, stopped or not, ends with the case.
      for (const holder of await lsofHolders(log)) {
        try {
          process.kill(holder, "SIGKILL");
        } catch (error) {
          // Killing the wrapper first lets its supervisor end the payload below it
          // before this loop reaches it; on GitHub's macos-15 that race lost often.
          if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
        }
      }
      if (client.exitCode === null && client.signalCode === null) {
        const exit = once(client, "exit");
        client.kill("SIGKILL");
        await exit;
      }
      channel.close();
      line.dispose();
    };
    try {
      await expect.poll(() => line.snapshot().runs.map((run) => run.state)).toEqual(["running"]);
      const size = () => statSync(log).size;
      const append = async () => {
        const before = size();
        client.stdin.write("append\n");
        await expect.poll(size).toBe(before + MIB);
      };
      await append();
      const device = statSync(temp, { bigint: true }).dev;
      const volume = (freeBytes: number) => ({
        device,
        mountIdentity: "disposable-work-volume",
        volumeIdentity: "0".repeat(64),
        freeBytes,
        totalBytes: 64 * MIB,
        location: { kind: "app-data" as const },
      });
      const pauses = new DiskPauses(dir);
      const brake = new DiskBrake({
        tasks: () => [{ taskId, root, temp, evidence: join(root, "evidence") }],
        pauses,
        readStopVolume: async () => volume(10 * MIB),
      });
      const attribution = new ProcessAttribution();
      const source = async () => {
        const processes = (await readProcesses()) ?? [];
        return {
          processes,
          owners: attribution.owners(processes, processRoots.read(), processRoots.readGroups()),
        };
      };
      return { log, size, append, pauses, brake, source, volume, client: pid, end };
    } catch (error) {
      await end();
      throw error;
    }
  }

  async function writerOf(log: string, wanted: (row: ProcessReading) => boolean) {
    const holders = await lsofHolders(log);
    return (await readProcesses())?.filter((row) => holders.includes(row.pid) && wanted(row));
  }

  it.each([
    ["the follower that relays it, under a model client", "reads", true],
    ["a writer that never reads it, under a task's own shell", "writes", false],
  ] as const)("pauses only %s, at the floor", async (_, mode, protect) => {
    const shared = await sharedLog(mode, protect);
    try {
      const holdersBefore = await writerOf(shared.log, () => true);
      // The wrapper's shell, its supervisor, the payload shell and the writer, under zsh.
      expect(holdersBefore?.length).toBeGreaterThanOrEqual(4);
      let pausedAt: number | undefined;
      for (let tick = 0; tick <= 12 && pausedAt === undefined; tick++) {
        await shared.append();
        await shared.brake.sample(
          tick * 15_000,
          { incomplete: false, volumes: [shared.volume((40 - tick) * MIB)] },
          shared.source,
        );
        if (shared.pauses.observed().length) pausedAt = tick;
      }
      // Two minutes of readings after the first fall, as for a lone writer.
      expect(pausedAt).toBe(9);
      expect(shared.pauses.observed()).toEqual([
        {
          id: expect.any(String),
          at: expect.any(Number),
          taskId: "build-task",
          program: "node",
          file: { root: "temp", path: "run.log" },
        },
      ]);
      const stopped = await writerOf(shared.log, (row) => !!row.stopped);
      const running = await writerOf(shared.log, (row) => !row.stopped && !row.exited);
      expect(stopped?.length).toBe(1);
      const writer = stopped?.[0];
      // Everything above the writer keeps running: the shells, the wrapper and its supervisor.
      expect(running?.length).toBe((holdersBefore?.length ?? 0) - 1);
      expect(running?.map(({ pid }) => pid)).not.toContain(shared.client);
      expect(writer?.parent).not.toBe(shared.client);
      // The writer is the bottom of the chain: no other holder runs below it.
      expect(writer?.pid).not.toBe(shared.client);
      expect(running?.some((row) => row.parent === writer?.pid)).toBe(false);
    } finally {
      await shared.end();
    }
  });

  it("never pauses a log a program no task owns also writes", async () => {
    const shared = await sharedLog("writes", false);
    // It holds the log open to write, as a program a person started could, and keeps it open.
    const holder = `require('node:fs').openSync(process.argv[1], 'a'); console.log('ready'); process.stdin.resume();`;
    const outsider = spawn(process.execPath, ["-e", holder, shared.log], {
      stdio: ["pipe", "pipe", "inherit"],
      env: hostEnv(),
    });
    try {
      await once(createInterface({ input: outsider.stdout }), "line", {
        signal: AbortSignal.timeout(4000),
      });
      for (let tick = 0; tick <= 12; tick++) {
        await shared.append();
        await shared.brake.sample(
          tick * 15_000,
          { incomplete: false, volumes: [shared.volume((40 - tick) * MIB)] },
          shared.source,
        );
      }
      expect(shared.pauses.observed()).toEqual([]);
      expect(await writerOf(shared.log, (row) => !!row.stopped)).toEqual([]);
    } finally {
      if (outsider.exitCode === null) {
        const exit = once(outsider, "exit");
        outsider.kill("SIGKILL");
        await exit;
      }
      await shared.end();
    }
  });
});

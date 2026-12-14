import { clearTimeout, setTimeout } from "node:timers";
import { Worker } from "node:worker_threads";
import type { DiskLocation } from "@shared/diskResources";
import { hostEnv } from "../hostEnv";
import { READ_VOLUME, READ_VOLUMES } from "./diskVolumeProbe";

export type VolumeSpace = {
  device: bigint;
  mountIdentity: string;
  volumeIdentity: string;
  freeBytes: number;
  totalBytes: number;
  location: DiskLocation;
};
export type VolumeRead = { volumes: VolumeSpace[]; incomplete: boolean };
export type DiskPath = { path: string; location: DiskLocation };
const DISK_READ_BUDGET_MS = 150;

/** A volume, `null` for a path that does not exist, `undefined` for no answer. */
export type PathReading = Omit<VolumeSpace, "location"> | null | undefined;
/**
 * Reads paths whose volume is not known yet, answering them in the order given within
 * `DISCOVERY_TIME_LIMIT_MS`; a path left out of the answer went unanswered. `undefined` means
 * no probe ran, so no path was tried.
 */
export type DiskDiscovery = ((
  paths: readonly string[],
) => Promise<ReadonlyMap<string, PathReading> | undefined>) & {
  /**
   * How folders that each answered before are read again every `DISK_RECHECK_MS`; without it the
   * discovery itself reads them, so a discovery that never reads the disk keeps rechecks off it too.
   */
  readonly recheck?: DiskDiscovery;
};

/** The discovery process's last message, after every path it could answer. */
export const DISCOVERY_DONE = "done";
/** How often missing folders, and folders that share another folder's volume, are read again. */
export const DISK_RECHECK_MS = 30_000;
const VOLUME_PROVEN_LIMIT = 32;
export const DISCOVERY_TIME_LIMIT_MS = 2_000;
/** A probe stuck in a read outlives its time limit; past this many, discovery waits for one to exit. */
export const DISCOVERY_STRANDED_LIMIT = 4;

export function pathAnswer(message: unknown): [string, PathReading] | undefined {
  if (!Array.isArray(message) || message.length !== 2 || typeof message[0] !== "string") return;
  const reading: unknown = message[1];
  if (reading === null || reading === undefined) return [message[0], reading];
  if (typeof reading !== "object" || typeof (reading as { device?: unknown }).device !== "bigint")
    return;
  return [message[0], reading as PathReading];
}

function readPath(path: string): Promise<PathReading> {
  return new Promise((resolve) => {
    const worker = new Worker(READ_VOLUME, { eval: true, workerData: path, env: hostEnv() });
    worker.unref();
    worker.once("message", resolve);
    worker.once("error", () => resolve(undefined));
    worker.once("exit", () => resolve(undefined));
  });
}

/** Starts one probe of `paths`, passing on each message and its exit; the answer stops it. */
export type DiscoveryStart = (
  paths: readonly string[],
  message: (message: unknown) => void,
  exited: () => void,
) => () => void;

/**
 * The discovery probes still alive. A probe past its time limit is asked to stop, and the path it
 * was stuck on goes to no other probe until it exits, so only different stuck paths take slots.
 */
export class DiscoveryProbes {
  private running = 0;
  private readonly held = new Set<string>();

  constructor(private readonly start: DiscoveryStart) {}

  readonly discover: DiskDiscovery = (paths) => {
    if (this.running >= DISCOVERY_STRANDED_LIMIT) return Promise.resolve(undefined);
    const sent = paths.filter((path) => !this.held.has(path));
    if (!sent.length) return Promise.resolve(new Map());
    this.running++;
    return new Promise((resolve) => {
      const answers = new Map<string, PathReading>();
      let stuck: string | undefined;
      let stop = () => {};
      const timer = setTimeout(() => {
        stuck = sent.find((path) => !answers.has(path));
        if (stuck) this.held.add(stuck);
        stop();
        resolve(new Map(answers));
      }, DISCOVERY_TIME_LIMIT_MS);
      timer.unref();
      const exited = () => {
        this.running--;
        if (stuck) this.held.delete(stuck);
        clearTimeout(timer);
        resolve(answers);
      };
      try {
        stop = this.start(
          sent,
          (message) => {
            const answer = pathAnswer(message);
            if (answer) answers.set(answer[0], answer[1]);
            if (message === DISCOVERY_DONE || answers.size >= sent.length) stop();
          },
          exited,
        );
      } catch {
        // No probe started, so no path was tried.
        this.running--;
        clearTimeout(timer);
        resolve(undefined);
      }
    });
  };
}

/**
 * The thread seam: a worker reads the list, and one blocked in a read cannot be stopped. It is the
 * default discovery without Electron, and the app's process discovery rechecks with it.
 */
export function threadDiscovery(): DiskDiscovery {
  return new DiscoveryProbes((paths, message, exited) => {
    const worker = new Worker(READ_VOLUME, { eval: true, workerData: paths, env: hostEnv() });
    worker.unref();
    worker.on("message", message);
    worker.once("exit", exited);
    return () => void worker.terminate();
  }).discover;
}

type VolumeRequest = { path: string; resolve: (reading: PathReading) => void };
type VolumeSlot = {
  thread: Worker;
  held: (VolumeRequest & { at: number; budget: ReturnType<typeof setTimeout> }) | null;
};

/**
 * One thread kept between rounds, reading known paths one at a time, so a
 * round at rest starts no thread: starting one costs tens of milliseconds of
 * processor time, and the disk is read every five seconds while the app
 * rests. A read that has not answered within a round's budget, as on a
 * mount that stopped answering, keeps its thread, and the reads after it go
 * to a fresh thread; a kept thread that answers late hands that answer on and
 * ends.
 */
class VolumeThread {
  private slot: VolumeSlot | null = null;
  private readonly queue: VolumeRequest[] = [];

  read(path: string): Promise<PathReading> {
    return new Promise((resolve) => {
      this.queue.push({ path, resolve });
      this.next();
    });
  }

  private next(): void {
    const held = this.slot?.held;
    if (held) {
      if (performance.now() - held.at <= DISK_READ_BUDGET_MS) return;
      this.slot = null;
    }
    const request = this.queue.shift();
    if (!request) return;
    const slot = this.slot ?? this.start();
    const budget = setTimeout(() => this.next(), DISK_READ_BUDGET_MS + 1);
    budget.unref();
    slot.held = { ...request, at: performance.now(), budget };
    slot.thread.postMessage(request.path);
  }

  private start(): VolumeSlot {
    const slot: VolumeSlot = {
      thread: new Worker(READ_VOLUMES, { eval: true, env: hostEnv() }),
      held: null,
    };
    slot.thread.unref();
    const answer = (reading: PathReading) => {
      const held = slot.held;
      slot.held = null;
      if (held) {
        clearTimeout(held.budget);
        held.resolve(reading);
      }
      if (this.slot !== slot) void slot.thread.terminate();
      this.next();
    };
    slot.thread.on("message", answer);
    const gone = () => {
      if (this.slot === slot) this.slot = null;
      answer(undefined);
    };
    slot.thread.once("error", gone);
    slot.thread.once("exit", gone);
    this.slot = slot;
    return slot;
  }
}

// Every reader in the process shares one kept thread, so a second reader adds
// no second idle thread of about ten megabytes.
const volumeThread = new VolumeThread();

type Placed = { device: bigint; mountIdentity: string };

/**
 * Reads free space once per volume. A folder another folder's reading placed on a volume reuses
 * that volume's reading; only one folder per volume, its first in the listed order, is read on a
 * thread each round. A folder not yet placed goes through the discovery seam, which the app gives
 * a killable process, in one batch at a time. A missing folder is remembered as missing; it and
 * every folder that is not read itself are read again every `DISK_RECHECK_MS`: by the discovery's
 * own `recheck` when each already answered, which the app's process discovery gives a thread,
 * since a recheck every 30 seconds would otherwise start a process at rest; a folder that never
 * answered, or blocked discovery, goes to discovery.
 */
export class DiskVolumeReader {
  /** Each listed folder's volume, as its own last reading gave it. */
  private readonly placed = new Map<string, Placed>();
  private readonly missing = new Set<string>();
  /**
   * Folders sent to discovery since the last recheck. Only the first one a discovery left
   * unanswered stays here until the recheck; the folders after it, and every folder of a discovery
   * that ran no probe, leave it and go again at the next reading.
   */
  private readonly tried = new Set<string>();
  /**
   * Discovery answers in order, so its first unanswered folder is the one that blocked it. That
   * folder waits for the recheck and goes last in it; the folders after it go again at once.
   */
  private readonly blocked = new Set<string>();
  /** Folders read on a thread, still running; a blocked one keeps its slot. */
  private readonly reading = new Set<string>();
  /** Answers, each usable by the next round within the budget, so a late answer still counts. */
  private readonly completed = new Map<string, { at: number; result: PathReading }>();
  private discovering = false;
  private checkedAt = Number.NEGATIVE_INFINITY;
  private round?: { key: string; promise: Promise<VolumeRead> };

  private readonly recheck: DiskDiscovery;

  constructor(private readonly discover: DiskDiscovery = threadDiscovery()) {
    this.recheck = discover.recheck ?? discover;
  }

  /** One folder read now on a thread of its own, unanswered past the round budget. */
  async readFresh(entry: DiskPath): Promise<VolumeSpace | undefined> {
    if (this.reading.has(entry.path)) return;
    this.reading.add(entry.path);
    const answer = readPath(entry.path)
      .catch(() => undefined)
      .finally(() => this.reading.delete(entry.path));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      answer,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), DISK_READ_BUDGET_MS);
      }),
    ]);
    clearTimeout(timer);
    return result ? { ...result, location: entry.location } : undefined;
  }

  /** Readers asking at the same moment for the same folders share one round. */
  async read(paths: readonly DiskPath[]): Promise<VolumeRead> {
    const key = JSON.stringify(paths);
    for (;;) {
      const round = this.round;
      if (!round) break;
      if (round.key === key) return round.promise;
      await round.promise.catch(() => undefined);
    }
    const promise = this.readRound(paths).finally(() => {
      if (this.round?.promise === promise) this.round = undefined;
    });
    this.round = { key, promise };
    return promise;
  }

  private answer(path: string, result: PathReading): void {
    this.completed.set(path, { at: performance.now(), result });
    if (result) {
      this.placed.set(path, { device: result.device, mountIdentity: result.mountIdentity });
      this.missing.delete(path);
    } else if (result === null) {
      this.placed.delete(path);
      this.missing.add(path);
    } else {
      this.placed.delete(path);
      this.missing.delete(path);
    }
  }

  private readOwn(path: string, expected: Placed): Promise<void> {
    this.reading.add(path);
    return volumeThread
      .read(path)
      .catch(() => undefined)
      .then((result) => {
        this.reading.delete(path);
        // A volume's first folder that moved, vanished or stopped answering leaves its
        // other folders' places unconfirmed until discovery reads them again.
        if (result?.mountIdentity !== expected.mountIdentity) this.checkedAt = -Infinity;
        this.answer(path, result);
      });
  }

  private runDiscovery(
    paths: readonly string[],
    discover: DiskDiscovery = this.discover,
  ): Promise<void> {
    this.discovering = true;
    for (const path of paths) this.tried.add(path);
    return discover(paths)
      .catch(() => undefined)
      .then((answers) => {
        if (!answers) {
          for (const path of paths) this.tried.delete(path);
          return;
        }
        let blocking = true;
        for (const path of paths) {
          if (answers.has(path)) {
            this.blocked.delete(path);
            this.answer(path, answers.get(path));
          } else if (blocking) {
            blocking = false;
            this.blocked.add(path);
          } else this.tried.delete(path);
        }
      })
      .finally(() => {
        this.discovering = false;
      });
  }

  private async readRound(paths: readonly DiskPath[]): Promise<VolumeRead> {
    const unique = new Map<string, DiskPath>();
    for (const entry of paths) if (!unique.has(entry.path)) unique.set(entry.path, entry);
    const ordered = [...unique.values()];
    for (const state of [this.placed, this.missing, this.tried, this.blocked])
      for (const path of state.keys()) if (!unique.has(path)) state.delete(path);
    const at = performance.now();
    for (const [path, reading] of this.completed)
      if (!unique.has(path) || at - reading.at > DISK_READ_BUDGET_MS) this.completed.delete(path);

    const first = new Map<string, string>();
    for (const { path } of ordered) {
      const placed = this.placed.get(path);
      if (placed && !first.has(placed.mountIdentity)) first.set(placed.mountIdentity, path);
    }
    const started: Promise<void>[] = [];
    for (const path of first.values()) {
      const placed = this.placed.get(path);
      if (!placed || this.completed.has(path) || this.reading.has(path)) continue;
      if (this.reading.size >= VOLUME_PROVEN_LIMIT) continue;
      started.push(this.readOwn(path, placed));
    }
    if (!this.discovering) {
      const due = at - this.checkedAt >= DISK_RECHECK_MS;
      if (due) {
        this.checkedAt = at;
        this.tried.clear();
      }
      const own = new Set(first.values());
      const lookup = ordered
        .map(({ path }) => path)
        .filter((path) =>
          due
            ? !own.has(path) && !this.completed.has(path)
            : !this.placed.has(path) && !this.missing.has(path) && !this.tried.has(path),
        );
      lookup.sort((a, b) => Number(this.blocked.has(a)) - Number(this.blocked.has(b)));
      // A folder that answered before is on a volume that answered, so a thread may read it
      // again; one that never answered, or blocked, still needs a process the watch can end.
      const answered = (path: string) =>
        (this.placed.has(path) || this.missing.has(path)) && !this.blocked.has(path);
      if (lookup.length && lookup.every(answered))
        started.push(this.runDiscovery(lookup, this.recheck));
      else if (lookup.length) started.push(this.runDiscovery(lookup));
    }
    if (started.length) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.allSettled(started),
        new Promise<void>((resolve) => {
          timer = setTimeout(() => resolve(undefined), DISK_READ_BUDGET_MS);
        }),
      ]);
      clearTimeout(timer);
    }

    const volumes = new Map<string, VolumeSpace>();
    let incomplete = false;
    for (const { path, location } of ordered) {
      let result = this.completed.get(path)?.result;
      if (result === undefined) {
        const placed = this.placed.get(path);
        const shared = placed && this.completed.get(first.get(placed.mountIdentity) ?? "")?.result;
        if (shared && shared.mountIdentity === placed.mountIdentity) result = shared;
        else if (this.missing.has(path)) result = null;
      }
      if (result === undefined) incomplete = true;
      else if (result && !volumes.has(result.mountIdentity))
        volumes.set(result.mountIdentity, { ...result, location });
    }
    for (const { path } of ordered) this.completed.delete(path);
    return { incomplete: incomplete || !volumes.size, volumes: [...volumes.values()] };
  }
}

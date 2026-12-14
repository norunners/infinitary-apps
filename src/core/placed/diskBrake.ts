import { realpath, stat } from "node:fs/promises";
import { relative, sep } from "node:path";
import type { Repeat } from "../restClock";
import { DISK_BRAKE_SCAN_MS, DiskBrakeWindow } from "./diskBrakeWindow";
import type { DiskProcessSource } from "./diskDiagnosis";
import { type DiskFolder, type DiskTaskFolders, diskFolders } from "./diskFolders";
import { type DiskFile, readDiskOpenFiles } from "./diskOpenFiles";
import type { DiskPauses } from "./diskPauses";
import { type DiskPath, DiskVolumeReader, type VolumeRead, type VolumeSpace } from "./diskVolumes";
import { deepestWriters } from "./diskWriters";
import { type ProcessReading, readProcesses } from "./processResources";
import { processRoots } from "./processRoots";
import { under } from "./workingFolders";

export type PauseRoots = {
  /** Programs that are never paused themselves: a model client, a page start's shell. */
  protectedRoots: ReadonlySet<number>;
  roots: ReadonlyMap<number, string>;
  groups: ReadonlyMap<number, unknown>;
  app: number;
};

/**
 * App infrastructure must not become stoppable by folder attribution, and a
 * protected root refuses only itself: a command a model client runs is paused
 * like any task program, the client never.
 */
export function eligibility(
  rows: readonly ProcessReading[],
  {
    protectedRoots = processRoots.protected(),
    roots = processRoots.read(),
    groups = processRoots.readGroups(),
    app = process.pid,
  }: Partial<PauseRoots> = {},
) {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const hostFamily = new Set([app]);
  for (
    let row = byPid.get(app);
    row && row.parent > 1 && !hostFamily.has(row.parent);
    row = byPid.get(row.parent)
  )
    hostFamily.add(row.parent);
  return (pid: number, started: string): boolean => {
    const row = byPid.get(pid);
    if (
      !row ||
      row.started !== started ||
      row.exited ||
      row.stopped ||
      pid <= 1 ||
      hostFamily.has(pid) ||
      protectedRoots.has(pid)
    )
      return false;
    let taskBranch = roots.has(pid) || groups.has(row.group);
    const seen = new Set<number>();
    for (
      let at: ProcessReading | undefined = row;
      at && !seen.has(at.pid);
      at = byPid.get(at.parent)
    ) {
      if (at.pid === app) return taskBranch;
      seen.add(at.pid);
      taskBranch ||= roots.has(at.pid);
    }
    return true;
  };
}

async function corroborate(file: DiskFile, taskId: string, folders: readonly DiskFolder[]) {
  const folder = folders.find(
    (root) =>
      root.taskId === taskId && root.device === file.device && under(file.path, [root.path]),
  );
  if (!folder) return;
  // The descriptor lists logical length on Mac. A path names its allocation only
  // if it still resolves to the same inode on the same mounted device.
  const resolved = await realpath(file.path).catch(() => undefined);
  if (!resolved || !under(resolved, [folder.path])) return;
  const meta = await stat(resolved, { bigint: true }).catch(() => undefined);
  if (!meta?.isFile() || meta.dev !== file.device || meta.ino !== file.inode) return;
  const allocatedBytes = Number(meta.blocks * 512n);
  if (!Number.isSafeInteger(allocatedBytes) || allocatedBytes < 0) return;
  return {
    allocatedBytes,
    root: folder.root,
    path: relative(folder.path, resolved).split(sep).join("/"),
  };
}

/** Repeats on deadlines `everyMs` apart, never anchored to when a run ends and never caught up with a burst. */
const onDeadlines: Repeat = (everyMs, run) => {
  let deadline = performance.now() + everyMs;
  let timer: ReturnType<typeof setTimeout>;
  const tick = () => {
    const at = performance.now();
    if (at < deadline) return schedule();
    deadline += (Math.floor((at - deadline) / everyMs) + 1) * everyMs;
    schedule();
    run();
  };
  const schedule = () => {
    timer = setTimeout(tick, Math.max(0, Math.ceil(deadline - performance.now())));
    timer.unref();
  };
  schedule();
  return () => clearTimeout(timer);
};

export class DiskBrake {
  private readonly window: DiskBrakeWindow;
  private readonly stopVolumeReader = new DiskVolumeReader();
  private stopClock = () => {};
  private generation = 0;
  private reading = false;
  private scanning = false;
  private ended = false;

  constructor(
    private readonly options: {
      pauses: DiskPauses;
      tasks: () => readonly DiskTaskFolders[];
      floorBytes?: number;
      readStopVolume?: (entry: DiskPath) => Promise<VolumeSpace | undefined>;
    },
  ) {
    this.window = new DiskBrakeWindow(options.floorBytes);
  }

  /**
   * Scans every `DISK_BRAKE_SCAN_MS` on `repeat`: the app's rest clock, or deadlines of its own
   * that never drift with how long a scan's reading takes.
   */
  start(
    space: () => Promise<VolumeRead>,
    source: DiskProcessSource,
    repeat: Repeat = onDeadlines,
  ): void {
    this.stopClock = repeat(DISK_BRAKE_SCAN_MS, () => {
      if (this.ended) return;
      const at = performance.now();
      const generation = ++this.generation;
      // Only an active task's writer is ever paused, and a pause already made is reconciled
      // with the process table: with neither, a scan finds nothing to do. The window drops
      // the history the gap leaves (`DISK_BRAKE_SCAN_GAP_MS`), so a task that starts gets a
      // fresh two-minute window.
      if (this.reading || !this.watching()) return;
      this.reading = true;
      void Promise.resolve()
        .then(space)
        .catch((): VolumeRead => ({ volumes: [], incomplete: true }))
        .then((reading) => {
          if (generation === this.generation) return this.sample(at, reading, source);
        })
        .finally(() => {
          this.reading = false;
        });
    });
  }

  private watching(): boolean {
    return this.options.tasks().length > 0 || this.options.pauses.needsReconcile();
  }

  dispose(): void {
    this.ended = true;
    this.stopClock();
  }

  async sample(at: number, space: VolumeRead, source: DiskProcessSource): Promise<void> {
    if (this.ended || this.scanning) return;
    const falling = this.window.falling(at, space.volumes);
    if (!falling.size) {
      this.window.observe(at, falling, [], new Map());
      if (!this.options.pauses.needsReconcile()) return;
    }
    this.scanning = true;
    const generation = this.generation;
    const current = () => !this.ended && generation === this.generation;
    try {
      const { processes, owners } = typeof source === "function" ? await source() : source;
      this.options.pauses.reconcile(processes.length ? processes : null);
      if (!falling.size || !current()) return;
      const tasks = this.options.tasks();
      const live = new Set(tasks.map(({ taskId }) => taskId));
      const owned = new Map<number, string>();
      for (const [pid, taskId] of owners) if (live.has(taskId)) owned.set(pid, taskId);
      const [folders, files] = await Promise.all([
        diskFolders(tasks),
        readDiskOpenFiles(processes, true),
      ]);
      const measured = await Promise.all(
        files.map(async (file) => {
          const taskId = owned.get(file.pid);
          if (!file.write || !falling.has(file.device) || !taskId) return file;
          const check = await corroborate(file, taskId, folders);
          return { ...file, allocatedBytes: check?.allocatedBytes };
        }),
      );
      if (!current()) return;
      const candidates = this.window.observe(at, falling, measured, owned);
      if (!candidates.length) return;
      const descriptors = await readDiskOpenFiles(processes, true);
      const mayPause = eligibility(processes);
      const births = new Map(processes.map((row) => [row.pid, row.started]));
      for (const candidate of candidates) {
        const { taskId, device, inode } = candidate;
        const qualifiedVolume = falling.get(device);
        if (!qualifiedVolume) continue;
        const holders = descriptors.filter(
          (file) => file.device === device && file.inode === inode,
        );
        const writers = holders.filter(({ write }) => write);
        if (
          !writers.length ||
          writers.some(({ pid }) => owned.get(pid) !== taskId) ||
          Math.max(...holders.map(({ sizeBytes }) => sizeBytes)) < candidate.sizeBytes
        )
          continue;
        const descriptor = writers.find(({ path }) => path === candidate.path);
        const check = descriptor && (await corroborate(descriptor, taskId, folders));
        if (!check || check.allocatedBytes < candidate.allocatedBytes || !current()) continue;
        const chosen = deepestWriters(
          writers.map(({ pid }) => pid),
          processes,
        )?.map((pid) => ({
          pid,
          started: births.get(pid) ?? "",
          program: writers.find((file) => file.pid === pid && file.program)?.program ?? "",
        }));
        if (
          !chosen?.length ||
          chosen.some(({ pid, started, program }) => !program || !mayPause(pid, started))
        )
          continue;
        let paused = false;
        for (const { pid, started, program } of chosen) {
          if (!this.options.tasks().some((task) => task.taskId === taskId) || !current()) break;
          const stopped = await this.options.pauses.pause(
            {
              pid,
              taskId,
              started,
              program: program.slice(0, 256),
              localFile: candidate.path,
              file: { root: check.root, path: check.path },
            },
            async () => {
              const entry = { path: candidate.path, location: qualifiedVolume.location };
              const latest = await (
                this.options.readStopVolume ?? ((path) => this.stopVolumeReader.readFresh(path))
              )(entry);
              // The scheduled readings establish the fall; the extra read must not show recovery.
              if (
                latest?.device !== qualifiedVolume.device ||
                latest.mountIdentity !== qualifiedVolume.mountIdentity ||
                latest.freeBytes > qualifiedVolume.freeBytes
              ) {
                falling.delete(qualifiedVolume.device);
                this.window.resetVolume(qualifiedVolume.device);
                return false;
              }
              if (!current()) return false;
              const rows = await readProcesses();
              return (
                !!rows &&
                current() &&
                this.options.tasks().some((task) => task.taskId === taskId) &&
                eligibility(rows)(pid, started)
              );
            },
          );
          paused ||= stopped;
          if (!falling.has(device)) break;
        }
        if (paused) this.window.resetFile(device, inode);
      }
    } catch {
      this.window.observe(at, new Map(), [], new Map());
    } finally {
      this.scanning = false;
    }
  }
}

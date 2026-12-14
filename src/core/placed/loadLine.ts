import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  LOAD_ORDER,
  type LoadDemand,
  type LoadEndedRun,
  type LoadEnding,
  type LoadRun,
  type LoadSnapshot,
  loadDemandSchema,
  loadOrders,
  loadPriority,
  NORMAL_PRIORITY,
} from "@shared/load";
import {
  RESOURCE_MAX_AGE_MS,
  RESOURCE_REFRESH_MS,
  type ResourceObservation,
} from "@shared/resources";
import { z } from "zod";
import { type StepRunner, unstepped } from "../freeze/passSteps";
import type { JobStop } from "../jobs/jobManager";
import { hostPlatform } from "../platform";
import { ENDED_FILE, EndedRuns, type LineEnded, lineEndedOf } from "./loadEnded";
import { type LoadJobs, loadGroupExists, stopLoadGroup } from "./loadGroup";
import { addReading, compareInLine, type InLine, taskHoldings } from "./loadOrder";
import {
  CANCEL_GRACE_MS,
  CANCELLED_WHY,
  type Held,
  heldSchema,
  type LoadCancel,
  type LoadPeak,
  type LoadReceipt,
  LoadRunCalls,
  PEAK_WAIT_MS,
} from "./loadRunCalls";
import { awaitsLinux, memoryUsedBytes } from "./memoryUsed";
import { type ProcessReading, readProcesses } from "./processResources";
import { processRoots } from "./processRoots";
import { nextQuietStretch, type QuietStretch } from "./quietStretch";
import { emptyCapacity, pressureBlocksAdmission, resourceCapacity } from "./resourceCapacity";
import type { CpuWindow, ProcessWindow } from "./resourceSampler";
import { windowsJobs } from "./windowsProcesses";

/** The journal keeps its newest lines within this size; the oldest half drops. */
export const JOURNAL_MAX_BYTES = 1024 * 1024;
/** The line's journal sits beside its saved holds. */
export const JOURNAL_FILE = "journal.jsonl";
/** The operating system's first process adopts a wrapper whose caller ended. */
const ADOPTER_PID = 1;
const CALLER_GONE = "The run's caller has ended, so the run left the line; nothing started.";
// i18n-exempt: a journal line for reading later, never shown in the window
const MOVING_WHY = "its task is moving to another computer";
const MIB = 1024 ** 2;
/**
 * How long a run that fits may start ahead of a bigger run first in line,
 * counted from when that run became first (INF-9271, the captain's 5 minutes).
 * After it nothing passes. Only a run of the first run's own priority whose
 * task holds no more passes it (INF-10591, the captain's "only runs of its own
 * priority pass it"; INF-11418); a first run that a run ranking before it put
 * back, more urgent or of a task holding less, keeps the window time it used.
 * In memory only: a restart never restarts a window.
 */
export const PASSING_WINDOW_MS = 5 * 60_000;
/**
 * How long a waiting run whose wrapper or caller ended keeps its place, so the
 * same task asking again with the same declaration rejoins where it was, such
 * as after its shell's time limit stopped the wait. In memory only.
 */
export const KEPT_PLACE_MS = 2 * 60_000;
/**
 * How long the line keeps a waiting run's repeated claim before answering it
 * unchanged (INF-8835). Waiting runs asked every two seconds, and each answer
 * cost a command process and a process listing: 34 waiting runs spent about
 * four processors, which the measured room then lacked. A held claim answers
 * as soon as its run starts, leaves, or moves in the line. It stays under the
 * channel's one-minute bound and the launcher's two-minute transport bound.
 */
export const CLAIM_HOLD_MS = 30_000;
/**
 * How long an admission no verified claim has collected counts as running.
 * Admission saves `running` before any wrapper hears it, and a wrapper that
 * never asks again, such as one behind a command channel that stopped
 * answering, would otherwise reserve its declaration for as long as its group
 * lives (INF-9225: four processors for 55 minutes). A working wrapper collects
 * within one claim: it asks every two seconds, and a claim ends within the
 * channel's one-minute bound. In memory only.
 */
export const UNCOLLECTED_MS = 2 * 60_000;
/**
 * How long a run that left the line keeps its measured peak for its wrapper
 * to read (`peak`), which asks as soon as its program ends. In memory only.
 */
export const ENDED_KEPT_MS = 2 * 60_000;

/** One journal line: what the line did, to which run, and what it compared against. */
export type LoadJournalEntry = {
  at: string;
  event: "wait" | "admit" | "blocked" | "exited" | "lapse" | "release" | "refuse" | "unread";
  taskId: string;
  hold?: string;
  demand?: LoadDemand;
  /** What the line had left to give when it compared, or null without a fresh normal reading. */
  capacity?: LoadDemand | null;
  /** installed: judged against installed memory with nothing running; override: a recorded override passed it. */
  basis?: "capacity" | "installed" | "override";
  /** Blocked front's passing rule: window while smaller runs may pass (PASSING_WINDOW_MS), closed after it. */
  passing?: "window" | "closed";
  pressure?: string;
  running?: number;
  ahead?: number;
  /** The run's task priority when it is not normal (2): 0 urgent, 1 high, 3 low. */
  priority?: number;
  /** A passing admission: the hold first in line that it started ahead of. */
  passed?: string;
  residentBytes?: number;
  /** A running hold's highest summed resident memory over the readings that measured it. */
  peakBytes?: number;
  /** How many readings measured the running hold; 0 when the run ended before the first. */
  readings?: number;
  why?: string;
};

/**
 * `caller` is the wrapper's own caller where the system cannot say who
 * started the leader: on Windows the leader's parent reads as none, so the
 * wrapper names the outer program it was started by (docs/heavy-runs.md, "On Windows").
 */
export type LoadClaim = { pid: number; demand: LoadDemand; parent?: string; caller?: number };
/**
 * A claim's answer: its run, or, when the process table could not be read
 * and the caller holds no verified place, a wait with no hold that the
 * wrapper answers by asking again (INF-3192). It grants nothing.
 */
export type LoadClaimAnswer =
  | (LoadRun & { large?: LoadLarge })
  | { id?: undefined; state: "waiting"; ahead: number; reason: "unavailable" };
/**
 * A waiting run whose ask is more than half of what this computer gives one
 * run with nothing else running (INF-10863): that room, for each amount the
 * ask takes over half of. Such a run starts only when the line is nearly
 * empty, and once its passing window ends nothing starts behind it, so its
 * wrapper warns the caller, who alone knows whether the run can use less.
 */
export type LoadLarge = { cpu?: number; memoryBytes?: number };
/**
 * What lets the line keep a repeated claim until its run changes: `signal`
 * ends the wait early, answering what the claim first found, and
 * `permitted` says whether the task still has its command once the wait ends.
 */
export type ClaimHold = { signal?: AbortSignal; permitted?: () => boolean };
/** A task's own run as its shell finds it: its hold, state and group leader's process number. */
export type LoadGroup = { id: string; state: "waiting" | "running"; pid: number };
export type TaskLoad = {
  receipt: (input: LoadReceipt, permitted?: () => boolean) => Promise<void>;
  claim: (input: LoadClaim, hold?: ClaimHold) => Promise<LoadClaimAnswer>;
  read: () => LoadSnapshot;
  groups: () => LoadGroup[];
  cancel: (hold: string) => Promise<LoadCancel>;
  /** The peak of this task's run whose recorded caller is this live process. */
  peak: (caller: number) => Promise<LoadPeak>;
  /**
   * Stops one of this task's own background jobs by its id
   * (`JobManager.stopOwned`), on the computer whose shell runs it; none
   * when the job is another task's or has ended. Absent where no job
   * manager runs this task's shell.
   */
  stopJob?: (jobId: string) => Promise<JobStop | undefined>;
};

export { type LoadJobs, loadGroupExists } from "./loadGroup";
export { CANCEL_GRACE_MS, type LoadCancel, type LoadPeak, type LoadReceipt, PEAK_WAIT_MS };

/**
 * One line on a work computer. The native wrapper is its own process-group
 * leader before it asks; admission execs the caller's program in that group.
 * The whole group, not the requesting shell or an HTTP connection, owns its
 * declared hold. Saved metadata lets living groups retain it after a restart.
 * No command, environment, process argument or credential is kept here.
 */
export class LoadLine {
  private held: Held[];
  private readonly roots = new Map<string, () => void>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private latest: { observation: ResourceObservation; at: number } | undefined;
  // Runtime coverage is never restored: monotonic boundaries belong to this host lifetime.
  private readonly verified = new Map<string, number>();
  private readonly covered = new Set<string>();
  private cpuEpoch: string | undefined;
  private cpuEnd = -Infinity;
  private cpuSequence = -Infinity;
  private readonly retiredEpochs = new Set<string>();
  private measuredMemory = new Map<string, number>();
  /** Whether the newest sampled reading came with a process table to measure groups by. */
  private memoryMeasured = false;
  /**
   * Memory counted as used outside every held group, read when each running run was
   * first seen running with a measured table. Insertion order is admission order.
   * Never restored: a run restored after a restart starts its baseline at its first reading.
   */
  private readonly baselines = new Map<string, number>();
  /**
   * Running holds whose admitted program has exited while other group members live on,
   * with how many living processes the newest readable table listed in each group.
   */
  private exited = new Map<string, number>();
  private readonly journaledExits = new Set<string>();
  /**
   * Each running hold's highest summed resident memory, how many readings measured it,
   * and those readings sorted. In memory only: after a restart a run counts from its first reading.
   */
  private readonly peaks = new Map<string, { bytes: number; readings: number; reads: number[] }>();
  /** Each running hold's quiet stretch; in memory only, so a restart starts each again. */
  private readonly quiet = new Map<string, QuietStretch>();
  /** Running holds that left the line, kept until `until` so their wrapper can read their peak. */
  private leftRuns: (LoadPeak & {
    taskId: string;
    caller?: { pid: number; started: string };
    until: number;
  })[] = [];
  /**
   * Groups that left because their caller ended or their task cancelled them,
   * with the refusal a later claim from one reads.
   */
  private readonly left = new Map<string, string>();
  /**
   * Places of waiting runs that left because their group or caller ended, until
   * `until` on this host lifetime's clock: their join time, and their passing
   * window's start when they had been first in line.
   */
  private kept: {
    taskId: string;
    demand: LoadDemand;
    joined?: number;
    since?: number;
    until: number;
  }[] = [];
  /**
   * Holds whose wrapper may have been told to start: a claim answered running,
   * or a running hold restored after a restart, which may have been answered
   * before it. Admission alone saves `running` before any wrapper hears it, so
   * a move still takes such a hold out of the line ("A task that moves").
   */
  private readonly granted = new Set<string>();
  /** When this host lifetime admitted each running hold that is not yet granted. */
  private readonly admittedAt = new Map<string, number>();
  /**
   * Holds whose admission lapsed uncollected: waiting in their place, which
   * admission and the line's front skip until their wrapper's next verified claim.
   */
  private readonly uncollected = new Set<string>();
  /** Holds their task is cancelling: whichever pass sees the group end first, it keeps no place. */
  private readonly cancelling = new Set<string>();
  /**
   * When each hold's wrapper last asked, on this host lifetime's clock. Its group was alive
   * then, so a process table whose reading began earlier proves nothing about its end: the
   * sampler hands the line a table only after reading folders and memory, so a wrapper can
   * start, ask and be admitted between that table's read and its arrival (INF-12524).
   */
  private readonly asked = new Map<string, number>();
  private blocked: string | undefined;
  /**
   * The run first in line and when its passing window started, on this host
   * lifetime's monotonic clock: when it became first, less the window time it
   * used before a more urgent run put it back.
   */
  private front: { id: string; since: number } | undefined;
  /**
   * Window time used by waiting runs that were first in line and are no longer,
   * because a more urgent run joined ahead of them or their priority fell.
   * Infinity is a window already over, as a restart leaves one.
   */
  private readonly used = new Map<string, number>();
  /** The restored waiting runs until priorities are known; idle: its task ran nothing then. */
  private restored: readonly { id: string; taskId: string; idle: boolean }[] | undefined;
  /** What the line had to give when it last compared the run first in line and it did not fit. */
  private room: { id: string; free: LoadDemand } | undefined;
  private failure: unknown;
  private stopped = false;
  /**
   * The sampler's newest process table and when its reading began, so a
   * claim verifies a caller it already lists without another listing.
   */
  private table: { rows: ProcessReading[]; at: number } | undefined;
  /** Held claims, each told when the line changes so it can see whether its run did. */
  private readonly listeners = new Set<() => void>();
  /** Runs that left the line, oldest first, until the home keeps them (`loadEnded.ts`). */
  private readonly unkept: EndedRuns;
  private readonly runCalls: LoadRunCalls;

  constructor(
    private readonly options: {
      stateFile: string;
      processes?: () => Promise<ProcessReading[] | null>;
      groupExists?: (group: number) => boolean;
      /**
       * Windows starts no group for the wrapper, so the line makes its asking
       * program lead a job (`WindowsJobs.lead`), answering its birth, and finds
       * a saved run's job again after a restart (`adopt`). Absent on other systems.
       */
      jobs?: LoadJobs;
      overridden?: (taskId: string) => boolean;
      /**
       * The task's priority, 0 urgent to 3 low, read on every pass: waiting runs
       * start by it, then by the memory their task holds, then by join time.
       * Unknown, or anything but 0 to 3, is normal (2).
       */
      priority?: (taskId: string) => number | undefined;
      /**
       * Whether the task's move off this computer waits for a safe pause: its
       * waiting runs leave the line and its claims are refused, so the command
       * holding the move ends. A running run keeps its place.
       */
      moving?: (taskId: string) => boolean;
      changed?: () => void;
      now?: () => number;
      /** Wall-clock time for journal lines and join times; admission keeps its monotonic clock. */
      wallClock?: () => number;
      journalFile?: string;
      /** Where the runs that left the line wait for the home to keep them (`ENDED_FILE` beside the holds). */
      endedFile?: string;
      /** How long a repeated claim waits for its run to change (`CLAIM_HOLD_MS`). */
      claimHoldMs?: number;
      /** Times each pass of its watch for the freeze recorder (`PassSteps.run`), tallied. */
      step?: StepRunner;
      /** Sends a cancelled run's whole group a signal (`stopLoadGroup`). */
      stopGroup?: (group: number, signal: "SIGTERM" | "SIGKILL") => void;
    },
  ) {
    try {
      this.held = z.array(heldSchema).parse(JSON.parse(readFileSync(options.stateFile, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") this.failure = error;
      this.held = [];
    }
    this.unkept = new EndedRuns(options.endedFile ?? join(dirname(options.stateFile), ENDED_FILE));
    this.runCalls = new LoadRunCalls({
      check: () => this.check(),
      now: () => this.now(),
      held: () => this.held,
      commit: (next, why, keep, ending) => this.commit(next, why, keep, ending),
      processes: () => (options.processes ?? readProcesses)(),
      rowsFor: (pid) => this.rowsFor(pid),
      groupExists: (group) => (options.groupExists ?? loadGroupExists)(group),
      stopGroup: () => options.stopGroup ?? stopLoadGroup(this.jobs()),
      cancelling: this.cancelling,
      left: this.left,
      peaks: this.peaks,
      verified: this.verified,
      leftRuns: () => this.leftRuns,
    });
    for (const held of this.held) {
      this.track(held);
      if (held.launch) this.verified.set(held.id, this.now());
      if (held.state === "running") this.granted.add(held.id);
    }
    // Saved once, so a later restart counts the same wait instead of starting it again.
    if (!this.failure && this.held.some((held) => held.joined === undefined)) {
      const joined = this.wallNow();
      const dated = this.held.map((held) =>
        held.joined === undefined ? { ...held, joined } : held,
      );
      try {
        this.commit(dated);
      } catch {
        // The join time is additive: a failed write leaves it for the next commit to
        // save, and the restored holds stay readable. Admission writes still fail closed.
        this.held = dated;
      }
    }
    const running = (taskId: string) =>
      this.held.some((run) => run.taskId === taskId && run.state === "running");
    this.restored = this.held
      .filter((held) => held.state === "waiting")
      .map((held) => ({ id: held.id, taskId: held.taskId, idle: !running(held.taskId) }));
    this.spendRestoredWindows();
    this.watch();
  }

  /**
   * The priorities this line reads are now its home's: a computer that runs work
   * ranks every run as normal until its home's first order names them, so the
   * restart rule runs again with the priorities it names, once.
   */
  prioritiesArrived(): void {
    if (!this.restored) return;
    this.spendRestoredWindows();
    this.restored = undefined;
  }

  /**
   * Any run that could have been first in line before the restart keeps no
   * window. Measured memory and exited programs are not saved, so within a
   * priority that is each task's first waiting run, up to the first of a task
   * that ran nothing, which held nothing and ranked ahead of every later run.
   * Picked among every restored run, even one that started or left since, so a
   * run that only became first after the restart keeps its window.
   */
  private spendRestoredWindows(): void {
    const settled = new Set<number>();
    const tasks = new Set<string>();
    for (const { id, taskId, idle } of this.restored ?? []) {
      const level = this.priorityOf(taskId);
      if (settled.has(level) || tasks.has(taskId)) continue;
      tasks.add(taskId);
      if (idle) settled.add(level);
      const held = this.held.find((other) => other.id === id);
      if (held?.state !== "waiting") continue;
      // markFront keeps the front's window as now less its start, so the front's start moves instead.
      if (this.front?.id === held.id) this.front = { id: held.id, since: -Infinity };
      else this.used.set(held.id, Infinity);
    }
    this.markFront();
  }

  get active(): boolean {
    return this.held.length > 0;
  }

  forTask(taskId: string): TaskLoad {
    return {
      claim: (input, hold) => this.claim(taskId, input, hold),
      receipt: (input, permitted) => this.runCalls.receipt(taskId, input, permitted),
      read: () => ({ runs: this.snapshot().runs.filter((run) => run.taskId === taskId) }),
      groups: () => {
        this.check();
        return this.held
          .filter((held) => held.taskId === taskId)
          .map((held) => ({ id: held.id, state: held.state, pid: held.pid }));
      },
      cancel: (hold) => this.runCalls.cancel(taskId, hold),
      peak: (caller) => this.runCalls.peak(taskId, caller),
    };
  }

  /** Reuses the sampler's completed reading and metadata; never starts another CPU window. */
  observe(
    observation: ResourceObservation,
    processes: ProcessReading[] | null,
    started = this.now(),
    _window?: ProcessWindow,
    cpuWindow?: CpuWindow,
  ): void {
    if (this.stopped || this.failure) return;
    // A repeated endpoint is not a new interval. Never let an old lifetime or
    // out-of-order reply replace current capacity or advance startup coverage.
    if (cpuWindow) {
      if (
        !Number.isFinite(cpuWindow.start) ||
        !Number.isFinite(cpuWindow.end) ||
        cpuWindow.start >= cpuWindow.end ||
        cpuWindow.end > this.now() ||
        (observation.status === "sampled" &&
          cpuWindow.end - cpuWindow.start !== observation.sampleMs)
      )
        return;
      if (cpuWindow.epoch !== observation.epoch || this.retiredEpochs.has(cpuWindow.epoch)) return;
      if (this.cpuEpoch !== cpuWindow.epoch) {
        if (this.cpuEpoch) {
          this.retiredEpochs.add(this.cpuEpoch);
          this.covered.clear();
          for (const id of this.verified.keys()) this.verified.set(id, this.now());
        }
        this.cpuEpoch = cpuWindow.epoch;
        this.cpuEnd = -Infinity;
        this.cpuSequence = -Infinity;
      }
      if (observation.sequence <= this.cpuSequence || cpuWindow.end <= this.cpuEnd) return;
      this.cpuEnd = cpuWindow.end;
      this.cpuSequence = observation.sequence;
    }
    this.latest = { observation, at: cpuWindow ? Math.min(started, cpuWindow.end) : started };
    // An unreadable table leaves no older one to verify callers by.
    this.table = processes ? { rows: processes, at: this.latest.at } : undefined;
    try {
      if (processes) {
        const byPid = new Map(processes.map((row) => [row.pid, row]));
        // A group whose every process has exited holds only zombies a parent outside it has
        // not reaped: nothing in it runs, so it has ended, however long that parent lives (#1139).
        const living = new Map<number, number>();
        for (const row of processes)
          if (!row.exited) living.set(row.group, (living.get(row.group) ?? 0) + 1);
        const tableAt = this.latest.at;
        const predates = (held: Held) => (this.asked.get(held.id) ?? -Infinity) > tableAt;
        this.commit(
          this.held.filter((held) => {
            if (predates(held)) return true;
            if (!living.has(held.pid)) return false;
            const leader = byPid.get(held.pid);
            // A reused group identifier is not the group this caller registered.
            return !leader || leader.group !== held.pid || leader.started === held.started;
          }),
        );
        // A waiter whose caller ended would start a run nobody reads (INF-2570).
        const orphaned = this.held.filter((held) => this.callerGone(held, byPid));
        for (const held of orphaned) this.left.set(`${held.pid}:${held.started}`, CALLER_GONE);
        if (orphaned.length)
          this.commit(
            this.held.filter((held) => !orphaned.includes(held)),
            "its caller ended",
          );
        for (const key of this.left.keys())
          if (!byPid.has(Number(key.slice(0, key.indexOf(":"))))) this.left.delete(key);
        this.exited = new Map(
          this.held
            .filter((held) => !predates(held) && this.programExited(held, byPid))
            .map((held) => [held.id, living.get(held.pid) ?? 0]),
        );
      }
      if (cpuWindow && observation.status === "sampled") {
        for (const held of this.held) {
          const verifiedAt = this.verified.get(held.id);
          if (held.launch && verifiedAt !== undefined && cpuWindow.start > verifiedAt)
            this.covered.add(held.id);
        }
      }
      this.measuredMemory.clear();
      this.memoryMeasured = !!processes && observation.status === "sampled";
      if (processes && observation.status === "sampled") {
        const owners = new Map(
          processes.flatMap((row) => {
            const held = this.held.find((held) => held.pid === row.group);
            return held ? [[row.pid, held.id] as const] : [];
          }),
        );
        // Resident memory is a reading of this table alone; processor use needs a window.
        for (const row of processes) {
          const id = owners.get(row.pid);
          if (id)
            this.measuredMemory.set(id, (this.measuredMemory.get(id) ?? 0) + row.residentBytes);
        }
        this.measureQuiet(processes, owners, this.latest.at);
        for (const held of this.held) {
          const bytes = this.measuredMemory.get(held.id);
          if (held.state !== "running" || this.uncollected.has(held.id) || bytes === undefined)
            continue;
          const peak = this.peaks.get(held.id) ?? { bytes: 0, readings: 0, reads: [] };
          peak.bytes = Math.max(peak.bytes, bytes);
          peak.readings++;
          addReading(peak.reads, bytes);
          this.peaks.set(held.id, peak);
        }
      }
      for (const held of this.held) {
        if (!this.exited.has(held.id) || this.journaledExits.has(held.id)) continue;
        this.journaledExits.add(held.id);
        this.journal({
          event: "exited",
          taskId: held.taskId,
          hold: held.id,
          demand: held.demand,
          residentBytes: this.measuredMemory.get(held.id) ?? 0,
          ...this.runCalls.peakFields(held),
          why: "its program exited; the reservation drops to what its processes use",
        });
      }
      this.admit();
    } catch (error) {
      // A failed declaration store must not turn the independent Use reading unknown.
      this.failure = error;
    }
    // A reading can change a waiting run's reason without changing the saved line.
    this.notify();
  }

  /** Moves each running hold's quiet stretch on by one process table (`nextQuietStretch`). */
  private measureQuiet(processes: ProcessReading[], owners: Map<number, string>, at: number): void {
    const groups = new Map<string, ProcessReading[]>();
    for (const row of processes) {
      const id = owners.get(row.pid);
      if (id) groups.set(id, [...(groups.get(id) ?? []), row]);
    }
    const live = new Set<string>();
    for (const held of this.held) {
      if (held.state !== "running" || this.exited.has(held.id)) continue;
      const next = nextQuietStretch(this.quiet.get(held.id), groups.get(held.id) ?? [], at);
      if (!next) continue;
      live.add(held.id);
      this.quiet.set(held.id, next);
    }
    for (const id of this.quiet.keys()) if (!live.has(id)) this.quiet.delete(id);
  }

  /** The home may refresh recorded overrides without collecting another resource sample. */
  reconsider(): void {
    if (this.stopped || this.failure) return;
    try {
      this.admit();
    } catch (error) {
      this.failure = error;
    }
    this.notify();
  }

  /** Live declared command groups, including ones awaiting admission; no resource sampling. */
  taskIds(): string[] {
    return [...new Set(this.held.map((held) => held.taskId))];
  }

  snapshot(): LoadSnapshot {
    this.check();
    const wall = this.wallNow();
    // A wall clock set back reads as no wait yet, never a negative one.
    const elapsed = (at: number) => Math.max(0, Math.floor(wall - at));
    const age = (held: Held) => (held.joined === undefined ? {} : { ageMs: elapsed(held.joined) });
    const unavailable = this.capacity();
    const memory = this.observation()?.value.memory;
    const priorities = this.priorities();
    const holdings = this.holdings();
    const order = this.ordered(priorities, holdings);
    const place = new Map(order.map((held, index) => [held.id, index]));
    const level = (held: Held) => {
      const priority = priorities.get(held.taskId) ?? NORMAL_PRIORITY;
      return priority === NORMAL_PRIORITY ? {} : { priority };
    };
    return {
      runs: this.held.map((held): LoadRun => {
        const quiet = this.quiet.get(held.id);
        if (held.state === "running") {
          const left = this.exited.get(held.id);
          return {
            id: held.id,
            taskId: held.taskId,
            demand: held.demand,
            state: held.state,
            ahead: 0,
            ...level(held),
            ...age(held),
            ...(held.admitted === undefined ? {} : { runningMs: elapsed(held.admitted) }),
            ...(quiet?.worked ? { quietMs: Math.floor(quiet.at - quiet.since) } : {}),
            ...(left ? { processesLeft: left } : {}),
          };
        }
        // Not in line until its wrapper asks again, so no run behind it counts it.
        if (this.uncollected.has(held.id))
          return {
            id: held.id,
            taskId: held.taskId,
            demand: held.demand,
            state: held.state,
            ahead: order.filter((other) => this.ranksBefore(other, held, priorities, holdings))
              .length,
            ...level(held),
            reason: "unavailable",
            ...age(held),
          };
        const ahead = place.get(held.id) ?? 0;
        const reason =
          memory && pressureBlocksAdmission(memory)
            ? "pressure"
            : unavailable === null
              ? "unavailable"
              : ahead > 0
                ? "line"
                : "capacity";
        return {
          id: held.id,
          taskId: held.taskId,
          demand: held.demand,
          state: held.state,
          ahead,
          ...level(held),
          reason,
          ...(reason === "capacity" && this.room?.id === held.id ? { free: this.room.free } : {}),
          ...age(held),
        };
      }),
    };
  }

  /** Stop observing only. Existing groups and their saved holds are untouched. */
  dispose(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    for (const release of this.roots.values()) release();
    this.roots.clear();
    this.notify();
  }

  private async claim(
    taskId: string,
    input: LoadClaim,
    hold?: ClaimHold,
  ): Promise<LoadClaimAnswer> {
    try {
      // A run's first claim answers at once, so its wrapper shows where it waits.
      const repeated = this.held.some(
        (held) => held.taskId === taskId && held.pid === input?.pid && held.state === "waiting",
      );
      const answer = await this.claimOnce(taskId, input);
      if (!hold || !repeated || !answer.id || answer.state !== "waiting") return this.told(answer);
      // An unverified caller's wait asks again on the reading cadence (INF-3192).
      if (answer.reason === "unavailable") return this.told(answer);
      await this.changeOf(answer.id, shown(answer), hold.signal);
      if (hold.signal?.aborted) return answer;
      if (hold.permitted && !hold.permitted())
        throw new Error("This task no longer has a load command.");
      // A start is told only from a fresh identity check, never from the wait.
      return this.told(await this.claimOnce(taskId, input));
    } catch (error) {
      this.journal({
        event: "refuse",
        taskId,
        ...(loadDemandSchema.safeParse(input?.demand).success ? { demand: input.demand } : {}),
        why: (error as Error).message,
      });
      throw error;
    }
  }

  /**
   * Resolves once the run's state, place or reason differs from `seen`, the run
   * leaves, the line closes, `signal` ends, or the hold time passes.
   */
  private changeOf(id: string, seen: string, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const look = (): string => {
        try {
          const run = this.snapshot().runs.find((run) => run.id === id);
          return run ? shown(run) : "gone";
        } catch {
          return "closed";
        }
      };
      const done = (): void => {
        clearTimeout(timer);
        this.listeners.delete(listener);
        signal?.removeEventListener("abort", done);
        resolve();
      };
      const listener = (): void => {
        if (look() !== seen) done();
      };
      const timer = setTimeout(done, this.options.claimHoldMs ?? CLAIM_HOLD_MS);
      timer.unref?.();
      this.listeners.add(listener);
      signal?.addEventListener("abort", done);
      if (signal?.aborted) done();
      else listener();
    });
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener();
  }

  /**
   * The sampler's table when it is fresh and lists the caller; otherwise a
   * new listing, as for a wrapper born after the sampler's last reading.
   */
  private async rowsFor(pid: number): Promise<ProcessReading[] | null> {
    const table = this.table;
    const age = table ? this.now() - table.at : Number.NaN;
    if (
      table &&
      age >= 0 &&
      age <= RESOURCE_MAX_AGE_MS &&
      table.rows.some((row) => row.pid === pid)
    )
      return table.rows;
    return (this.options.processes ?? readProcesses)();
  }

  private async claimOnce(taskId: string, input: LoadClaim): Promise<LoadClaimAnswer> {
    this.check();
    const asked = this.now();
    const demand = loadDemandSchema.parse(input.demand);
    if (!Number.isSafeInteger(input.pid) || input.pid <= 0)
      throw new Error("The run has no process identity.");
    // Before the table read, so an unreadable table cannot keep the wrapper waiting.
    if (!input.parent && this.leavesForMove(taskId, input.pid)) throw this.moveRefusal();
    const rows = await this.rowsFor(input.pid);
    this.check();
    // A Windows leader's group is set below in the sampler's shared table too,
    // which is what the job it now leads makes true for later readings.
    const row = rows?.find((row) => row.pid === input.pid);
    if (!row) {
      // The move may have been asked during the read; a claim not yet told to start leaves.
      if (rows === null && !input.parent && this.leavesForMove(taskId, input.pid))
        throw this.moveRefusal();
      // An unavailable table does not prove that a previously verified caller
      // ended. Keep its place, but never hand out a saved admission without a
      // fresh identity check, even if observe() admitted it during this read.
      const held =
        rows === null && !input.parent
          ? this.held.find(
              (held) =>
                held.taskId === taskId &&
                held.pid === input.pid &&
                held.demand.cpu === demand.cpu &&
                held.demand.memoryBytes === demand.memoryBytes,
            )
          : undefined;
      if (held) return { ...this.runOf(held.id), state: "waiting", reason: "unavailable" };
      // An unreadable table proves nothing about a new caller either: it asks
      // again on the next reading, and nothing is held or started until a
      // readable table checks its identity (INF-3192).
      if (rows === null) {
        this.journal({ event: "unread", taskId, demand });
        return { state: "waiting", ahead: 0, reason: "unavailable" };
      }
      throw new Error("The run's process is not running; nothing started.");
    }
    if (input.parent) {
      const parent = this.held.find((held) => held.id === input.parent && held.taskId === taskId);
      if (parent?.state !== "running" || row.group !== parent.pid)
        throw new Error("The inherited hold does not belong to this running process group.");
      if (demand.cpu > parent.demand.cpu || demand.memoryBytes > parent.demand.memoryBytes) {
        // i18n-exempt: a refusal the crewmate's command reads, served to a model in English
        const declared = (cpu: number, bytes: number) =>
          `${cpu} processors and ${Math.ceil(bytes / MIB)} MiB`;
        throw new Error(
          `The outer run declared less than this run needs: it declared ${declared(parent.demand.cpu, parent.demand.memoryBytes)}, and this run declares ${declared(demand.cpu, demand.memoryBytes)}. Declare at least ${declared(Math.max(demand.cpu, parent.demand.cpu), Math.max(demand.memoryBytes, parent.demand.memoryBytes))} on the outer infinitary-load-axi run, the whole run's needs; nothing started.`,
        );
      }
      return this.runOf(parent.id);
    }
    // Again with the group's birth stamp: the move may have been asked during the read.
    if (this.leavesForMove(taskId, row.pid, row.started)) throw this.moveRefusal();
    const most = this.most();
    if (most !== undefined && demand.memoryBytes > most && !this.options.overridden?.(taskId))
      throw new Error(
        `This run declares ${Math.ceil(demand.memoryBytes / MIB)} MiB of memory, more than this computer can ever give one run. Declare at most ${Math.floor(most / MIB)} MiB, its installed memory less the margin; nothing started.`,
      );
    if (row.group !== row.pid && this.jobs()?.lead(row.pid, row.started) === row.started)
      row.group = row.pid;
    if (row.group !== row.pid)
      throw new Error(
        "The run must ask from its own process group through infinitary-load-axi run. Run the command again through it; on Windows a run that asked that way may have taken a number whose earlier group is still running, and its next start gets another.",
      );
    const gone = this.left.get(`${row.pid}:${row.started}`);
    if (gone) throw new Error(gone);
    const byPid = new Map(rows?.map((row) => [row.pid, row]));
    // Only a leader with no parent the system can name takes the caller the wrapper names.
    const named =
      row.parent === 0 && Number.isSafeInteger(input.caller) && (input.caller ?? 0) > 0
        ? byPid.get(input.caller ?? 0)
        : undefined;
    const parentRow = row.parent === ADOPTER_PID ? undefined : (byPid.get(row.parent) ?? named);
    const caller =
      parentRow && !parentRow.exited
        ? { pid: parentRow.pid, started: parentRow.started }
        : undefined;
    const existing = this.held.find((held) => held.pid === row.pid && held.started === row.started);
    if (existing) {
      if (
        existing.taskId !== taskId ||
        existing.demand.cpu !== demand.cpu ||
        existing.demand.memoryBytes !== demand.memoryBytes
      )
        throw new Error("This process group already declared a different hold.");
      if (this.callerGone(existing, byPid)) {
        this.left.set(`${row.pid}:${row.started}`, CALLER_GONE);
        this.commit(
          this.held.filter((held) => held.id !== existing.id),
          "its caller ended",
        );
        throw new Error(CALLER_GONE);
      }
      // A hold saved before callers were recorded learns its caller from a living wrapper.
      if (existing.state === "waiting" && !existing.caller && caller)
        this.commit(
          this.held.map((held) => (held.id === existing.id ? { ...held, caller } : held)),
        );
      // Its own wrapper, verified: this answer collects a running hold, and a lapsed one rejoins.
      this.admittedAt.delete(existing.id);
      this.uncollected.delete(existing.id);
    } else {
      const place = this.keptPlace(taskId, demand);
      const held: Held = {
        id: randomUUID(),
        taskId,
        demand,
        pid: row.pid,
        started: row.started,
        state: "waiting",
        ...(caller ? { caller } : {}),
        joined: place?.joined ?? this.wallNow(),
      };
      const others = this.held.filter((held) => held.pid !== row.pid);
      // A kept place rejoins ahead of every run that joined after it.
      const at =
        place?.joined === undefined
          ? -1
          : others.findIndex(
              (other) =>
                other.state === "waiting" &&
                other.joined !== undefined &&
                other.joined > (place.joined ?? 0),
            );
      // Its passing window goes on from where it stopped, never starting again.
      if (place?.since !== undefined) this.used.set(held.id, this.now() - place.since);
      this.commit(at < 0 ? [...others, held] : others.toSpliced(at, 0, held));
      const priority = this.priorityOf(taskId);
      this.journal({
        event: "wait",
        taskId,
        hold: held.id,
        demand,
        ...(priority === NORMAL_PRIORITY ? {} : { priority }),
        ahead: this.held.filter(
          (other) =>
            other.state === "waiting" &&
            !this.uncollected.has(other.id) &&
            this.ranksBefore(other, held),
        ).length,
        // i18n-exempt: a journal line for reading later, never shown in the window
        ...(place ? { why: "it took back the place its earlier wait kept" } : {}),
      });
    }
    this.admit();
    this.watch();
    const held = this.held.find((held) => held.taskId === taskId && held.pid === row.pid);
    if (!held) throw new Error("The requesting process group has ended.");
    this.asked.set(held.id, asked);
    const answer = this.runOf(held.id);
    if (answer.state === "running") {
      this.granted.add(held.id);
      this.admittedAt.delete(held.id);
    }
    return answer;
  }

  /** Whether the task is moving and this group holds no run its wrapper may have been told to start. */
  private leavesForMove(taskId: string, pid: number, started?: string): boolean {
    return (
      this.options.moving?.(taskId) === true &&
      !this.held.some(
        (held) =>
          held.taskId === taskId &&
          held.pid === pid &&
          (started === undefined || held.started === started) &&
          this.granted.has(held.id),
      )
    );
  }

  /** Takes every moving task's runs that no wrapper was told to start out of the line. */
  private leaveForMoves(): void {
    const leaving = this.held.filter(
      (held) => !this.granted.has(held.id) && this.options.moving?.(held.taskId) === true,
    );
    if (leaving.length)
      this.commit(
        this.held.filter((held) => !leaving.includes(held)),
        MOVING_WHY,
        false,
      );
  }

  /** Takes the oldest place kept for this task and declaration, if one is still kept. */
  private keptPlace(
    taskId: string,
    demand: LoadDemand,
  ): { joined?: number; since?: number } | undefined {
    const now = this.now();
    this.kept = this.kept.filter((place) => place.until > now);
    const matching = this.kept.filter(
      (place) =>
        place.taskId === taskId &&
        place.demand.cpu === demand.cpu &&
        place.demand.memoryBytes === demand.memoryBytes,
    );
    const place = matching.sort((a, b) => (a.joined ?? Infinity) - (b.joined ?? Infinity))[0];
    if (place) this.kept = this.kept.filter((each) => each !== place);
    return place;
  }

  private moveRefusal(): Error {
    this.leaveForMoves();
    // The crewmate reads this through the wrapper: its move waits for this command to end.
    return new Error(
      "This task is moving to another computer, so this run left the line before it started; nothing ran. End this turn and run it again once the task continues there.",
    );
  }

  private runOf(id: string): LoadRun {
    const run = this.snapshot().runs.find((run) => run.id === id);
    if (!run) throw new Error("The requesting process group has ended.");
    // Admission age belongs to observation; a claim can withhold admission from a hold the line already runs.
    const { runningMs: _runningMs, quietMs: _quietMs, ...claim } = run;
    return claim;
  }

  private observation():
    | { value: Extract<ResourceObservation, { status: "sampled" }>; ageMs: number }
    | undefined {
    if (!this.latest) return undefined;
    const age = this.now() - this.latest.at;
    const { observation } = this.latest;
    return age >= 0 && age <= RESOURCE_MAX_AGE_MS && observation.status === "sampled"
      ? { value: observation, ageMs: age }
      : undefined;
  }

  /** The most memory one run can ever get here: installed less the margin, from a fresh reading. */
  private most(): number | undefined {
    return this.empty()?.memoryBytes;
  }

  /** What one run gets here with nothing else running, from a fresh reading. */
  private empty(): LoadDemand | undefined {
    const observation = this.observation()?.value;
    return observation
      ? emptyCapacity(observation.cpu.logicalCpus, observation.memory.totalBytes)
      : undefined;
  }

  /** A waiting run's answer, with the empty computer's room when its ask is over half of it. */
  private told(answer: LoadClaimAnswer): LoadClaimAnswer {
    const empty = this.empty();
    if (!answer.id || answer.state !== "waiting" || !empty) return answer;
    const large: LoadLarge = {
      ...(answer.demand.cpu > empty.cpu / 2 ? { cpu: round(empty.cpu) } : {}),
      ...(answer.demand.memoryBytes > empty.memoryBytes / 2
        ? { memoryBytes: empty.memoryBytes }
        : {}),
    };
    return Object.keys(large).length ? { ...answer, large } : answer;
  }

  /**
   * Memory counted as used less every held group's measured resident memory, from a
   * fresh reading with a process table. Without the table a group's own memory cannot
   * be told from memory outside it, so there is no figure.
   */
  private outsideUsed(): number | undefined {
    const current = this.observation();
    // A baseline taken before Linux's figures arrive would keep the WSL machine's cache as used.
    if (!current || !this.memoryMeasured || awaitsLinux(current.value.memory)) return undefined;
    const used = memoryUsedBytes(current.value.memory);
    if (used === undefined) return undefined;
    let resident = 0;
    for (const bytes of this.measuredMemory.values()) resident += bytes;
    return used - resident;
  }

  private capacity(): LoadDemand | null {
    const current = this.observation();
    if (!current) return null;
    const { value: observation, ageMs } = current;
    if (pressureBlocksAdmission(observation.memory)) return null;
    return resourceCapacity({
      status: "fresh",
      observation,
      ageMs,
      memoryUsedBytes: memoryUsedBytes(observation.memory),
    });
  }

  private admit(): void {
    this.check();
    this.lapseUncollected();
    const most = this.most();
    if (most !== undefined) {
      // Saved before refusals existed, or claimed without a fresh reading: it can never start.
      const never = this.held.filter(
        (held) =>
          held.state === "waiting" &&
          held.demand.memoryBytes > most &&
          !this.options.overridden?.(held.taskId),
      );
      if (never.length)
        this.commit(
          this.held.filter((held) => !never.includes(held)),
          // i18n-exempt: a journal line for reading later, never shown in the window
          "it declares more memory than this computer can ever give one run",
          false,
          "refused",
        );
    }
    this.leaveForMoves();
    this.markFront();
    const remaining = this.capacity();
    const outside = this.outsideUsed();
    let running = 0;
    if (remaining) {
      const unused = new Map<string, number>();
      for (const held of this.held) {
        if (held.state !== "running") continue;
        // Its program has exited: what its surviving processes use is already in
        // the reading, so nothing more is reserved and it no longer counts as admitted.
        if (this.exited.has(held.id)) continue;
        running++;
        // Aggregate idle already excludes all real use. Only starts not yet
        // covered by a complete post-verification interval retain a CPU charge.
        if (!this.covered.has(held.id)) remaining.cpu -= held.demand.cpu;
        // The memory reading already lacks a running group's resident memory: add
        // it back, then reserve the larger of declared and resident once (INF-2165).
        // An unmeasured group reserves its declaration with nothing added back.
        const resident = this.measuredMemory.get(held.id) ?? 0;
        remaining.memoryBytes += resident - Math.max(held.demand.memoryBytes, resident);
        unused.set(held.id, Math.max(0, held.demand.memoryBytes - resident));
      }
      // Memory a run uses outside its group, such as a model server's or GPU-only buffers,
      // is in the reading but not in its resident memory, so the line above charged it
      // once as used and again inside the declaration (INF-7518). Growth in that outside
      // memory since a run's admission is credited back up to its unused declaration,
      // newest run first, so no growth is credited twice and none from before its start.
      if (outside !== undefined) {
        let credited = 0;
        for (const [id, baseline] of [...this.baselines].reverse()) {
          const credit = Math.min(unused.get(id) ?? 0, Math.max(0, outside - baseline - credited));
          credited += credit;
        }
        remaining.memoryBytes += credited;
      }
    }
    // With nothing running, the front run's memory ask is judged against installed
    // memory less the same margin, not today's free reading (INF-2165 direction A).
    // Pressure and a fresh reading still gate it through capacity().
    const installed = most ?? 0;
    let front: string | undefined;
    let frontPassing = false;
    let blocked: string | undefined;
    let room: { id: string; free: LoadDemand } | undefined;
    const entries: Omit<LoadJournalEntry, "at">[] = [];
    const pressure = this.observation()?.value.memory.memoryPressure;
    const priorities = this.priorities();
    // Counted on as this pass starts runs: only a task holding no more than the front's passes it.
    const holdings = this.holdings();
    const order = this.ordered(priorities, holdings);
    let frontPriority = NORMAL_PRIORITY;
    let frontTask = "";
    const compared = (): LoadDemand | null =>
      remaining === null
        ? null
        : running === 0
          ? { cpu: round(remaining.cpu), memoryBytes: installed }
          : { cpu: round(remaining.cpu), memoryBytes: Math.floor(remaining.memoryBytes) };
    const started = new Map<string, number>();
    // Most urgent first, then least held, then in the order they joined; a running run is never in this order.
    for (const held of order) {
      const priority = priorities.get(held.taskId) ?? NORMAL_PRIORITY;
      const overridden = this.options.overridden?.(held.taskId) === true;
      const measured =
        remaining !== null &&
        running > 0 &&
        held.demand.cpu <= remaining.cpu &&
        held.demand.memoryBytes <= remaining.memoryBytes;
      // Behind a blocked front only measured room counts: the lone-run rule is the front's.
      // Only a run of the front's own priority, whose task holds no more, passes it.
      const fits =
        remaining !== null &&
        (front !== undefined
          ? frontPassing &&
            measured &&
            priority === frontPriority &&
            (holdings.get(held.taskId) ?? 0) <= (holdings.get(frontTask) ?? 0)
          : running === 0
            ? held.demand.memoryBytes <= installed
            : measured);
      const entry = {
        taskId: held.taskId,
        hold: held.id,
        demand: held.demand,
        ...(priority === NORMAL_PRIORITY ? {} : { priority }),
        capacity: compared(),
        ...(pressure ? { pressure } : {}),
        running,
      };
      if (!overridden && !fits) {
        if (front === undefined) {
          front = held.id;
          frontPriority = priority;
          frontTask = held.taskId;
          // A run that becomes first in this pass, because the first started, has the
          // window time it used before a more urgent run put it back, or none.
          frontPassing =
            this.front?.id === held.id
              ? this.now() - this.front.since < PASSING_WINDOW_MS
              : (this.used.get(held.id) ?? 0) < PASSING_WINDOW_MS;
          const passingRule: "window" | "closed" = frontPassing ? "window" : "closed";
          // Uncovered startup charges can push the room below zero; none is free then.
          if (entry.capacity)
            room = {
              id: held.id,
              free: {
                cpu: Math.max(0, entry.capacity.cpu),
                memoryBytes: Math.max(0, entry.capacity.memoryBytes),
              },
            };
          // One line per new front, reason or passing rule, not one per two-second pass.
          blocked = `${held.id}:${entry.capacity === null ? (pressure ?? "unread") : `capacity:${passingRule}`}`;
          if (blocked !== this.blocked)
            entries.push({
              ...entry,
              event: "blocked",
              ...(entry.capacity !== null ? { passing: passingRule } : {}),
            });
        }
        continue;
      }
      entries.push({
        ...entry,
        event: "admit",
        basis: !fits ? "override" : running === 0 ? "installed" : "capacity",
        ...(fits && front !== undefined ? { passed: front } : {}),
      });
      if (remaining) {
        remaining.cpu -= held.demand.cpu;
        remaining.memoryBytes -= held.demand.memoryBytes;
      }
      holdings.set(held.taskId, (holdings.get(held.taskId) ?? 0) + held.demand.memoryBytes);
      running++;
      started.set(held.id, this.wallNow());
    }
    this.commit(
      this.held.map((held): Held => {
        const admitted = started.get(held.id);
        return admitted === undefined ? held : { ...held, state: "running", admitted };
      }),
    );
    const now = this.now();
    for (const held of this.held) {
      if (held.state !== "running") continue;
      if (outside !== undefined && !this.baselines.has(held.id))
        this.baselines.set(held.id, outside);
      if (!this.granted.has(held.id) && !this.admittedAt.has(held.id))
        this.admittedAt.set(held.id, now);
    }
    this.markFront();
    this.blocked = blocked;
    this.room = room;
    for (const entry of entries) this.journal(entry);
  }

  /**
   * Running holds no verified claim collected within `UNCOLLECTED_MS` go back to
   * waiting in their place, so they reserve nothing. Only a granted hold's wrapper
   * may have been told to start, so no run that may be running is taken out.
   */
  private lapseUncollected(): void {
    const now = this.now();
    const lapsed = this.held.filter((held) => {
      const at = this.admittedAt.get(held.id);
      return (
        held.state === "running" &&
        !this.granted.has(held.id) &&
        at !== undefined &&
        now - at >= UNCOLLECTED_MS
      );
    });
    if (!lapsed.length) return;
    this.commit(
      this.held.map((held): Held => {
        if (!lapsed.includes(held)) return held;
        const { admitted: _admitted, ...waiting } = held;
        return { ...waiting, state: "waiting" };
      }),
    );
    for (const held of lapsed) {
      this.admittedAt.delete(held.id);
      this.uncollected.add(held.id);
      this.peaks.delete(held.id);
      this.exited.delete(held.id);
      this.journaledExits.delete(held.id);
      this.baselines.delete(held.id);
      this.journal({
        event: "lapse",
        taskId: held.taskId,
        hold: held.id,
        demand: held.demand,
        // i18n-exempt: a journal line for reading later, never shown in the window
        why: "no claim collected its admission, so it reserves nothing and waits in its place for its wrapper's next verified claim",
      });
    }
  }

  /**
   * A run that became first in line starts its passing window now, less any
   * window time it used before a more urgent run put it back; a first run put
   * back keeps the time it used until it is first again, starts or leaves.
   */
  private markFront(): void {
    const order = this.ordered();
    const waiting = new Set(order.map((held) => held.id));
    for (const id of this.used.keys()) if (!waiting.has(id)) this.used.delete(id);
    const first = order[0];
    if (first?.id === this.front?.id) return;
    const now = this.now();
    if (this.front && waiting.has(this.front.id))
      this.used.set(this.front.id, now - this.front.since);
    if (!first) {
      this.front = undefined;
      return;
    }
    this.front = { id: first.id, since: now - (this.used.get(first.id) ?? 0) };
    this.used.delete(first.id);
  }

  /** What each task's running runs hold (`taskHoldings`). */
  private holdings(): Map<string, number> {
    return taskHoldings(this.held, this.exited, this.peaks);
  }

  /** Each held task's priority, read once for one pass. */
  private priorities(): Map<string, number> {
    const priorities = new Map<string, number>();
    for (const held of this.held)
      if (!priorities.has(held.taskId)) priorities.set(held.taskId, this.priorityOf(held.taskId));
    return priorities;
  }

  private priorityOf(taskId: string): number {
    return loadPriority(this.options.priority?.(taskId));
  }

  /** The waiting runs in line, in the order they may start (`compareInLine`). */
  private ordered(priorities = this.priorities(), holdings = this.holdings()): Held[] {
    return this.held
      .filter((held) => held.state === "waiting" && !this.uncollected.has(held.id))
      .map((held, index) => ({
        held,
        index,
        priority: priorities.get(held.taskId) ?? NORMAL_PRIORITY,
        holding: holdings.get(held.taskId) ?? 0,
      }))
      .sort(compareInLine)
      .map(({ held }) => held);
  }

  /** Whether `a` starts ahead of `b` in `ordered`'s order. */
  private ranksBefore(
    a: Held,
    b: Held,
    priorities = this.priorities(),
    holdings = this.holdings(),
  ): boolean {
    const ranked = (run: Held): InLine => ({
      priority: priorities.get(run.taskId) ?? this.priorityOf(run.taskId),
      holding: holdings.get(run.taskId) ?? 0,
      index: this.held.indexOf(run),
    });
    return compareInLine(ranked(a), ranked(b)) < 0;
  }

  /**
   * `keep` holds a leaving waiter's place for `KEPT_PLACE_MS`: only a run whose
   * group or caller ended keeps one, never one that leaves for a move or can never fit.
   */
  private commit(
    next: Held[],
    why = "its process group ended",
    keep = true,
    ending?: LoadEnding,
  ): void {
    if (JSON.stringify(next) === JSON.stringify(this.held)) return;
    const now = this.now();
    this.kept = this.kept.filter((place) => place.until > now);
    // Persist before a caller can receive a grant. A failed write grants nothing.
    mkdirSync(dirname(this.options.stateFile), { recursive: true, mode: 0o700 });
    const temporary = `${this.options.stateFile}.new`;
    writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 });
    renameSync(temporary, this.options.stateFile);
    const ended: LineEnded[] = [];
    for (const held of this.held) {
      if (next.some((row) => row.id === held.id)) continue;
      // Read before the bookkeeping below forgets why it left. Only a granted
      // hold's wrapper was told to start; an admission none collected never ran.
      const ran = held.state === "running" && this.granted.has(held.id);
      const how: LoadEnding = this.cancelling.has(held.id)
        ? "cancelled"
        : (ending ?? (this.uncollected.has(held.id) ? "lapsed" : ran ? "released" : "left"));
      this.roots.get(held.id)?.();
      this.roots.delete(held.id);
      this.verified.delete(held.id);
      this.asked.delete(held.id);
      this.granted.delete(held.id);
      this.admittedAt.delete(held.id);
      this.uncollected.delete(held.id);
      this.covered.delete(held.id);
      this.exited.delete(held.id);
      this.journaledExits.delete(held.id);
      this.baselines.delete(held.id);
      if (keep && held.state === "waiting" && !this.cancelling.has(held.id)) {
        const usedBefore = this.used.get(held.id);
        const since =
          this.front?.id === held.id
            ? this.front.since
            : usedBefore === undefined
              ? undefined
              : now - usedBefore;
        this.kept.push({
          taskId: held.taskId,
          demand: held.demand,
          ...(held.joined === undefined ? {} : { joined: held.joined }),
          ...(since === undefined ? {} : { since }),
          until: this.now() + KEPT_PLACE_MS,
        });
      }
      // Whichever pass sees a cancelled run's group end first releases it, and
      // the cancel then finds nothing left to release: the reason stays the cancel.
      const reason = this.cancelling.has(held.id) ? CANCELLED_WHY : why;
      const peak = this.runCalls.peakFields(held);
      this.peaks.delete(held.id);
      if (held.state === "running")
        this.leftRuns.push({
          id: held.id,
          taskId: held.taskId,
          demand: held.demand,
          readings: peak.readings ?? 0,
          ...(peak.peakBytes === undefined ? {} : { peakBytes: peak.peakBytes }),
          ended: true,
          ...(held.caller ? { caller: held.caller } : {}),
          until: now + ENDED_KEPT_MS,
        });
      this.journal({
        event: "release",
        taskId: held.taskId,
        hold: held.id,
        demand: held.demand,
        ...peak,
        why: held.state === "waiting" ? `it left the line: ${reason}` : reason,
      });
      ended.push(lineEndedOf(held, how, ran, peak, this.wallNow()));
    }
    this.unkept.add(ended);
    this.leftRuns = this.leftRuns.filter((run) => run.until > now);
    this.held = next;
    for (const held of next) if (!this.roots.has(held.id)) this.track(held);
    this.options.changed?.();
    this.notify();
  }

  /**
   * A waiter only: the recorded caller ended, or the wrapper now has another
   * parent. A leader with no parent the system can name (Windows) keeps the
   * caller its wrapper named, and leaves when that program ends.
   */
  private callerGone(held: Held, byPid: Map<number, ProcessReading>): boolean {
    if (held.state !== "waiting" || !held.caller) return false;
    const leader = byPid.get(held.pid);
    if (!leader || leader.started !== held.started) return false;
    const caller = byPid.get(held.caller.pid);
    return (
      (leader.parent !== 0 && leader.parent !== held.caller.pid) ||
      !caller ||
      caller.started !== held.caller.started ||
      caller.exited === true
    );
  }

  /** The admitted program ran in the group leader; the group outliving it is leftovers. */
  private programExited(held: Held, byPid: Map<number, ProcessReading>): boolean {
    if (held.state !== "running") return false;
    const leader = byPid.get(held.pid);
    return (
      !leader ||
      leader.group !== held.pid ||
      leader.started !== held.started ||
      leader.exited === true
    );
  }

  /** The runs that left this line that no home has kept yet (`EndedRuns.read`). */
  endedRuns(): LoadEndedRun[] {
    return this.unkept.read(this.wallNow());
  }

  /** The home kept these ended runs: they leave this line's list for good. */
  endedKept(ids: readonly string[]): void {
    this.unkept.kept(ids);
  }

  /** Diagnostic only: a failed journal write never changes admission. */
  private journal(entry: Omit<LoadJournalEntry, "at">): void {
    try {
      const file = this.options.journalFile ?? join(dirname(this.options.stateFile), JOURNAL_FILE);
      const at = new Date(this.wallNow()).toISOString();
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      appendFileSync(file, `${JSON.stringify({ at, ...entry })}\n`, { mode: 0o600 });
      if (statSync(file).size <= JOURNAL_MAX_BYTES) return;
      const text = readFileSync(file);
      const tail = text.subarray(text.length - JOURNAL_MAX_BYTES / 2);
      const temporary = `${file}.new`;
      writeFileSync(temporary, tail.subarray(tail.indexOf(10) + 1), { mode: 0o600 });
      renameSync(temporary, file);
    } catch {
      // The journal is a record for reading later; the line's saved holds remain the truth.
    }
  }

  private track(held: Held): void {
    this.jobs()?.adopt(held.pid, held.started);
    this.roots.set(held.id, processRoots.addGroup(held.pid, held.taskId, held.started));
  }

  private jobs(): LoadJobs | undefined {
    return this.options.jobs ?? (hostPlatform() === "win32" ? windowsJobs : undefined);
  }

  private watch(): void {
    if (this.timer || this.stopped || !this.active) return;
    const pass = () => {
      try {
        const exists = this.options.groupExists ?? loadGroupExists;
        this.commit(this.held.filter((held) => exists(held.pid)));
        this.admit();
        if (!this.active && this.timer) {
          clearInterval(this.timer);
          this.timer = undefined;
        }
      } catch (error) {
        this.failure = error;
      }
    };
    this.timer = setInterval(
      () => (this.options.step ?? unstepped)("load-line", pass, { tally: true }),
      RESOURCE_REFRESH_MS,
    );
    this.timer.unref();
  }

  private check(): void {
    if (this.stopped) throw new Error("The computer's load line is closed; nothing started.");
    if (this.failure)
      throw new Error("The computer's load holds could not be kept; nothing started.");
  }

  private now(): number {
    return (this.options.now ?? (() => performance.now()))();
  }

  private wallNow(): number {
    return Math.floor((this.options.wallClock ?? Date.now)());
  }
}

/** What a waiting wrapper shows of its run, less the room and minutes that change with every reading. */
function shown(run: { state: string; ahead: number; reason?: string }): string {
  return `${run.state}:${run.ahead}:${run.reason ?? ""}`;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * The line of a computer that runs work, which keeps the overrides, moving
 * tasks and task priorities its home sent in the last `inf:computer:load` order and answers that
 * order with its line facts (src/core/helper/run.ts).
 */
export function workLoadLine(
  options: Omit<ConstructorParameters<typeof LoadLine>[0], "overridden" | "moving" | "priority">,
): { line: LoadLine; answer: (args: unknown) => LoadSnapshot & { ended?: LoadEndedRun[] } } {
  let overrides = new Set<string>();
  let moving = new Set<string>();
  let priorities = new Map<string, number>();
  const line = new LoadLine({
    ...options,
    overridden: (taskId) => overrides.has(taskId),
    moving: (taskId) => moving.has(taskId),
    priority: (taskId) => priorities.get(taskId),
  });
  return {
    line,
    answer: (args) => {
      const [request] = loadOrders[LOAD_ORDER].request.parse(args);
      overrides = new Set(request.overrides);
      // A home without the moving list sends none: nothing moves off here for it.
      moving = new Set(request.moving);
      // A home without priorities sends none: every task here reads as normal.
      priorities = new Map(Object.entries(request.priorities ?? {}));
      line.prioritiesArrived();
      // A home that keeps ended runs always sends endedKept, even empty; an older
      // home sends none and gets none, so they wait for a home that keeps them
      // instead of riding every two-second answer to it.
      if (request.endedKept) line.endedKept(request.endedKept);
      line.reconsider();
      return request.endedKept ? { ...line.snapshot(), ended: line.endedRuns() } : line.snapshot();
    },
  };
}

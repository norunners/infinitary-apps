import {
  type ComputerLoadReading,
  LOAD_ORDER,
  type LoadEndedRun,
  type LoadRun,
  type LoadSnapshot,
  loadEndedRunSchema,
  loadPriority,
  loadRunsKey,
  loadSnapshotSchema,
  NORMAL_PRIORITY,
} from "@shared/load";
import { RESOURCE_MAX_AGE_MS, RESOURCE_READ_TIMEOUT_MS } from "@shared/resources";
import { type StepRunner, unstepped } from "../freeze/passSteps";
import type { BoundJob } from "../orchestrator/jobWakes";
import type { LoadLine } from "./loadLine";
import type { WorkDevices } from "./workDevices";

/** The home's receiver of declared-run facts; it owns no queue on a second computer. */
export class ComputerLoads {
  private projection:
    | Map<string | null, { reading: ComputerLoadReading | undefined; tasks: Set<string> }>
    | undefined;

  private localTasks: Set<string> | undefined;

  /** One roster or board read shares each computer's declared-run snapshot. */
  readProjection<T>(read: () => T): T {
    if (this.projection) return read();
    this.projection = new Map();
    try {
      return read();
    } finally {
      this.projection = undefined;
      this.localTasks = undefined;
    }
  }

  private readonly held = new Map<string, { snapshot: LoadSnapshot; at: number; known: boolean }>();
  private readonly generations = new Map<string, number>();
  private readonly unsubscribe: () => void;
  private readonly asking = new Map<string, Promise<unknown>>();
  /** Orders sent and the newest one whose reply was kept, per computer: an older reply never replaces a newer one. */
  private readonly sent = new Map<string, number>();
  private readonly kept = new Map<string, number>();
  /** Who waits for a reply to an order sent after the one numbered `after`. */
  private readonly waiting = new Map<string, { after: number; resolve: () => void }[]>();
  private stopped = false;
  private localSnapshot: LoadSnapshot | undefined;
  /** The priorities each computer's newest order named, by task id: a task absent is normal (2). */
  private readonly sentPriorities = new Map<string, Map<string, number>>();
  /** The priority each task in this computer's own line was last seen at. */
  private readonly localPriorities = new Map<string, number>();
  /**
   * The ended runs each computer's newest kept answer carried that the home
   * kept, named in its next order so that line stops answering them.
   */
  private readonly endedKept = new Map<string, string[]>();

  constructor(
    private readonly options: {
      local: Pick<LoadLine, "snapshot" | "reconsider" | "taskIds"> &
        Partial<Pick<LoadLine, "endedRuns" | "endedKept">>;
      work: Pick<WorkDevices, "ask" | "inReach" | "takesCurrentWork" | "onWorkDevice">;
      overrides: (computerId: string) => string[];
      /** Tasks whose move off this computer waits: their waiting runs leave its line. */
      moving: (computerId: string) => string[];
      /** A task's priority as the home's record keeps it, 0 urgent to 3 low; unknown is normal (2). */
      priority?: (taskId: string) => number | undefined;
      /**
       * The priority of every open or active task placed on that computer that is not
       * normal, so a task's first run there is ranked when it asks, not one order later.
       */
      priorities?: (computerId: string) => Record<string, number>;
      changed?: () => void;
      now?: () => number;
      /** Times what a computer's answer sets off here for the freeze recorder (`PassSteps.run`), tallied. */
      step?: StepRunner;
      /**
       * Keeps runs that left a line on their tasks (docs/heavy-runs.md, "A run
       * that ended"): the computer whose line held them, null for this one,
       * and the home's wall-clock time they were heard at. Answers the ids it
       * kept, or that name no task here, which that line then stops answering.
       */
      ended?: (computerId: string | null, runs: readonly LoadEndedRun[], at: number) => string[];
      /** The home's wall clock for placing ended runs (`keptLoadRunOf`); admission ages keep `now`. */
      wallClock?: () => number;
    },
  ) {
    this.unsubscribe = options.work.onWorkDevice(({ deviceId }) => {
      this.projection?.delete(deviceId);
      this.generations.set(deviceId, (this.generations.get(deviceId) ?? 0) + 1);
      this.asking.delete(deviceId);
      const held = this.held.get(deviceId);
      if (held) {
        held.known = false;
        options.changed?.();
      }
    });
  }

  read(computerId: string | null): ComputerLoadReading | undefined {
    if (this.projection?.has(computerId)) return this.projection.get(computerId)?.reading;
    const reading = this.readNow(computerId);
    this.projection?.set(computerId, {
      reading,
      tasks: new Set(reading?.status === "fresh" ? reading.runs.map((run) => run.taskId) : []),
    });
    return reading;
  }

  private readNow(computerId: string | null): ComputerLoadReading | undefined {
    if (computerId === null) {
      try {
        this.localSnapshot = this.options.local.snapshot();
        return { status: "fresh", ...this.localSnapshot };
      } catch {
        return { status: "unknown", runs: this.localSnapshot?.runs ?? [] };
      }
    }
    const held = this.held.get(computerId);
    if (!held) return undefined;
    const age = this.now() - held.at;
    return {
      ...held.snapshot,
      status:
        held.known &&
        this.options.work.inReach(computerId) &&
        age >= 0 &&
        age <= RESOURCE_MAX_AGE_MS
          ? "fresh"
          : "unknown",
    };
  }

  /** A task's run waiting in that computer's line, from a fresh reading only; its age is the owner's. */
  waitingRun(taskId: string, computerId: string | null): LoadRun | undefined {
    const reading = this.read(computerId);
    return reading?.status === "fresh"
      ? reading.runs.find((run) => run.taskId === taskId && run.state === "waiting")
      : undefined;
  }

  oldestLineJob(
    taskId: string,
    computer: { id: string | null; label: string },
    now: number,
  ): BoundJob | undefined {
    const run = this.oldestTaskRun(taskId, computer.id);
    if (!run) return undefined;
    return {
      jobId: `load:${computer.id ?? "home"}:${run.id}`,
      // i18n-exempt: A description for the model, not a shell command.
      command: `heavy run on ${computer.label}`,
      startedAt: now - run.ageMs,
      lineState: run.state,
    };
  }

  private oldestTaskRun(
    taskId: string,
    computerId: string | null,
  ): (LoadRun & { ageMs: number }) | undefined {
    const reading = this.read(computerId);
    if (reading?.status !== "fresh") return undefined;
    let oldest: (LoadRun & { ageMs: number }) | undefined;
    for (const run of reading.runs) {
      if (run.taskId !== taskId || run.ageMs === undefined) continue;
      if (!oldest || run.ageMs > oldest.ageMs) oldest = { ...run, ageMs: run.ageMs };
    }
    return oldest;
  }

  hasTask(taskId: string, computerId: string | null): boolean {
    if (computerId === null) {
      const tasks = this.localTasks ?? new Set(this.options.local.taskIds());
      if (this.projection) this.localTasks = tasks;
      return tasks.has(taskId);
    }
    const reading = this.read(computerId);
    if (this.projection) return this.projection.get(computerId)?.tasks.has(taskId) ?? false;
    return reading?.status === "fresh" && reading.runs.some((run) => run.taskId === taskId);
  }

  supports(computerId: string): boolean {
    return this.options.work.takesCurrentWork(computerId);
  }

  /**
   * Called by the existing two-second resource feed, not a second sampling loop.
   * Resolves true once this order's reply is kept.
   */
  async refresh(computerId: string | null, now = false): Promise<boolean> {
    if (this.stopped) return false;
    if (computerId === null) {
      this.projection?.delete(null);
      this.localTasks = undefined;
      this.options.local.reconsider();
      this.keepLocalEnded();
      return true;
    }
    const { work } = this.options;
    if (
      !work.inReach(computerId) ||
      !this.supports(computerId) ||
      (!now && this.asking.has(computerId))
    )
      return false;
    const generation = this.generations.get(computerId) ?? 0;
    const order = (this.sent.get(computerId) ?? 0) + 1;
    this.sent.set(computerId, order);
    const at = this.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const priorities = this.prioritiesFor(computerId);
      this.sentPriorities.set(computerId, priorities);
      const request = work.ask(computerId, LOAD_ORDER, [
        {
          overrides: this.options.overrides(computerId),
          moving: this.options.moving(computerId),
          // Only tasks not at normal, so an order for a line of normal runs reads as before.
          ...(priorities.size > 0 ? { priorities: Object.fromEntries(priorities) } : {}),
          ...(this.options.ended ? { endedKept: this.endedKept.get(computerId) ?? [] } : {}),
        },
      ]);
      this.asking.set(computerId, request);
      void request.then(
        () => {
          if (this.asking.get(computerId) === request) this.asking.delete(computerId);
        },
        () => {
          if (this.asking.get(computerId) === request) this.asking.delete(computerId);
        },
      );
      const raw = await Promise.race([
        request,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error("Load reading unavailable")),
            RESOURCE_READ_TIMEOUT_MS,
          );
          timer.unref();
        }),
      ]);
      return (this.options.step ?? unstepped)(
        "load-reading",
        () => this.keep(computerId, raw, { generation, order, at }),
        { tally: true },
      );
    } catch {
      if (this.stopped || generation !== (this.generations.get(computerId) ?? 0)) return false;
      // A newer order answers for this computer, so this failure cannot hide a run it reports.
      if (order < (this.sent.get(computerId) ?? 0)) return false;
      const held = this.held.get(computerId);
      if (held?.known) {
        held.known = false;
        this.projection?.delete(computerId);
        this.options.changed?.();
      }
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Keeps a computer's answer to the order numbered `order`, unless a newer one or a reconnect replaced it. */
  private keep(
    computerId: string,
    raw: unknown,
    { generation, order, at }: { generation: number; order: number; at: number },
  ): boolean {
    if (this.stopped || generation !== (this.generations.get(computerId) ?? 0)) return false;
    if (order < (this.kept.get(computerId) ?? 0)) return true;
    const snapshot = loadSnapshotSchema.parse(raw);
    this.kept.set(computerId, order);
    this.keepEnded(computerId, raw);
    const waiters = this.waiting.get(computerId) ?? [];
    this.waiting.set(
      computerId,
      waiters.filter((waiter) => {
        if (order <= waiter.after) return true;
        waiter.resolve();
        return false;
      }),
    );
    const before = this.held.get(computerId);
    const known = this.now() - at <= RESOURCE_READ_TIMEOUT_MS;
    this.held.set(computerId, { snapshot, at, known });
    this.projection?.delete(computerId);
    // A run's age and its line's free room move on every reading; only runs that moved change the presentation.
    if (before?.known !== known || loadRunsKey(before.snapshot.runs) !== loadRunsKey(snapshot.runs))
      this.options.changed?.();
    return true;
  }

  /**
   * The ended runs a computer's answer carried, each read on its own so one
   * this build cannot read never loses the rest or the reading; an answer
   * from an older computer carries none. What the home kept is named in the
   * next order, so a run repeated before that order arrives is kept once by
   * its task's writer, never twice.
   */
  private keepEnded(computerId: string, raw: unknown): void {
    if (!this.options.ended) return;
    const list = (raw as { ended?: unknown } | null)?.ended;
    const runs = Array.isArray(list)
      ? list.flatMap((row) => {
          const run = loadEndedRunSchema.safeParse(row);
          return run.success ? [run.data] : [];
        })
      : [];
    let kept: string[] = [];
    try {
      if (runs.length > 0) kept = this.options.ended(computerId, runs, this.wallNow());
    } catch {
      // Nothing is named kept, so that line answers them again for the next try.
    }
    this.endedKept.set(computerId, kept);
  }

  /** This computer's own line's ended runs, through the same builder and keeper as any other's. */
  private keepLocalEnded(): void {
    const { ended } = this.options;
    if (!ended || !this.options.local.endedRuns) return;
    const runs = this.options.local.endedRuns();
    if (runs.length === 0) return;
    try {
      this.options.local.endedKept?.(ended(null, runs, this.wallNow()));
    } catch {
      // Left in the line's list for the next pass to keep.
    }
  }

  private wallNow(): number {
    return (this.options.wallClock ?? Date.now)();
  }

  /**
   * Hears the task record's changes. A listener must not write tasks, and a line's
   * reconsideration can republish the board, so each change is read after the write.
   */
  follow(record: {
    onChange(listener: (change: { taskIds: readonly string[] }) => void): () => void;
  }): () => void {
    return record.onChange((change) => {
      if (change.taskIds.length === 0) return;
      setImmediate(() => this.prioritiesChanged(change.taskIds));
    });
  }

  /**
   * The task record changed these tasks. A line holding one whose priority
   * moved hears it now rather than at its next reading: this computer's line
   * reconsiders, and a computer whose placed tasks' priorities differ from its
   * newest order gets the order again. Running runs
   * are never touched; only the order of waiting runs follows.
   */
  prioritiesChanged(taskIds: readonly string[]): void {
    if (this.stopped || taskIds.length === 0) return;
    const local = new Set(this.options.local.taskIds());
    for (const taskId of this.localPriorities.keys())
      if (!local.has(taskId)) this.localPriorities.delete(taskId);
    let reconsider = false;
    for (const taskId of taskIds) {
      if (!local.has(taskId)) continue;
      const priority = this.priorityOf(taskId);
      if ((this.localPriorities.get(taskId) ?? NORMAL_PRIORITY) !== priority) reconsider = true;
      this.localPriorities.set(taskId, priority);
    }
    if (reconsider) void this.refresh(null);
    for (const [computerId, sent] of this.sentPriorities) {
      const now = this.prioritiesFor(computerId);
      if (now.size !== sent.size || [...now].some(([taskId, level]) => sent.get(taskId) !== level))
        void this.resend(computerId);
    }
  }

  /** The priority of each task placed on that computer that is not normal (2). */
  private prioritiesFor(computerId: string): Map<string, number> {
    const priorities = new Map<string, number>();
    for (const [taskId, value] of Object.entries(this.options.priorities?.(computerId) ?? {})) {
      const priority = loadPriority(value);
      if (priority !== NORMAL_PRIORITY) priorities.set(taskId, priority);
    }
    return priorities;
  }

  private priorityOf(taskId: string): number {
    return loadPriority(this.options.priority?.(taskId));
  }

  /**
   * Sends the order now, beside any already on its way, and resolves true once
   * that line answered it: from then its claims follow the changed moving list.
   * A claim the line answered before this order arrived followed the old one.
   */
  resend(computerId: string | null): Promise<boolean> {
    return this.refresh(computerId, true);
  }

  /**
   * Tells that computer's line a move off it was asked or cancelled.
   * `confirmed` is whether the order sent now was answered; `applied`
   * resolves once that order or a later one was, which the two-second feed
   * keeps sending while the computer is in reach.
   */
  confirm(computerId: string | null): { confirmed: Promise<boolean>; applied: Promise<void> } {
    if (computerId === null) {
      void this.refresh(null);
      return { confirmed: Promise.resolve(true), applied: Promise.resolve() };
    }
    let resolve = () => {};
    const applied = new Promise<void>((done) => {
      resolve = done;
    });
    // Registered before sending, so only a reply to this order or a later one counts.
    const after = this.sent.get(computerId) ?? 0;
    this.waiting.set(computerId, [...(this.waiting.get(computerId) ?? []), { after, resolve }]);
    return { confirmed: this.resend(computerId), applied };
  }

  dispose(): void {
    this.stopped = true;
    this.asking.clear();
    this.localSnapshot = undefined;
    this.localTasks = undefined;
    this.projection?.clear();
    this.unsubscribe();
    this.held.clear();
    this.sentPriorities.clear();
    this.localPriorities.clear();
    this.endedKept.clear();
  }

  private now(): number {
    return (this.options.now ?? (() => performance.now()))();
  }
}

/**
 * The priority of each open or active task placed on that computer that is not
 * normal (2), by task id: what the home's order names, so a task's first run
 * there is ranked when it asks.
 */
export function placedPriorities(
  records: readonly { id: string; deviceId?: string | null | undefined; priority?: number }[],
  computerId: string,
): Record<string, number> {
  const priorities: Record<string, number> = {};
  for (const record of records) {
    if (record.deviceId !== computerId) continue;
    const priority = loadPriority(record.priority);
    if (priority !== NORMAL_PRIORITY) priorities[record.id] = priority;
  }
  return priorities;
}

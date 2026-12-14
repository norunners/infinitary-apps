import type { CrewCounts, FmEvent } from "@shared/events";
import type { WorkPosture } from "@shared/workPosture";
import type { TaskRecord } from "../storage/taskRecords";
import { type TaskProtocol, taskChangeTriggers } from "./taskProtocol";
import type { TaskService } from "./taskService";

/**
 * The presentation pass (INF-683, INF-1073): a task write, a crew change or
 * a host clock asks for it, and once the event loop has run the callbacks
 * it already holds, it reads each live row's posture and place once
 * (`TaskProtocol.refreshPresentation`), republishes the rows that moved,
 * and announces the crew counts from the same readings. Asks during one
 * turn of the event loop share a pass: writes that land in separate
 * callbacks of one turn, as the check watch's readings answered together
 * do, are read once, not once each.
 *
 * The pass's own effects ask for nothing: its republish write changes no
 * posture (`TaskChange.republish`), and its own counts event is not a crew
 * change. Everything else asks again, including a write or a crew change
 * made while the pass runs, so a later change is never dropped; the pass
 * only stops re-reading what it has just read.
 */
export class WorkPresentation {
  private queued = false;
  private scheduled = false;
  private holds = 0;
  private disposed = false;
  private announced: FmEvent | undefined;
  private countsOwed = false;
  private readonly triggers = new Set<string>();
  private readonly detach: () => void;

  constructor(
    private readonly options: {
      tasks: Pick<TaskService, "onChange" | "count">;
      protocol: Pick<TaskProtocol, "refreshPresentation">;
      /** The event seam; the counts it announces come back through `heard`. */
      broadcastEvent: (event: FmEvent) => void;
      measured?: (durationMs: number) => void;
      /** Mark and time each refresh for the freeze recorder (`PassSteps.run`). */
      step?: <T>(name: string, run: () => T, options?: { triggers?: readonly string[] }) => T;
      /** The step synchronously running right now, to name what set off a refresh (`PassSteps.current`). */
      currentStep?: () => string | null;
    },
  ) {
    this.detach = options.tasks.onChange((change) => {
      if (change.taskIds.length > 0 && !change.republish) {
        this.noteTriggers(taskChangeTriggers(change));
        this.schedule();
      }
    });
  }

  private noteTriggers(triggers: readonly string[]): void {
    const enclosing = this.options.currentStep?.();
    for (const trigger of triggers) {
      this.triggers.add(enclosing ? `${trigger}@${enclosing}` : trigger);
    }
  }

  /** Ask for a pass after the event loop's ready callbacks; asks before it runs share it. */
  schedule(trigger?: string): void {
    if (this.disposed) return;
    if (trigger) this.noteTriggers([trigger]);
    this.queued = true;
    if (this.scheduled || this.holds > 0) return;
    this.scheduled = true;
    // Not a microtask: Node drains microtasks after each I/O callback, so a
    // pass there ran once per reading when several landed in one turn.
    setImmediate(() => {
      this.scheduled = false;
      if (this.holds > 0 || this.disposed) return;
      this.queued = false;
      const runTriggers = [...this.triggers];
      this.triggers.clear();
      const started = performance.now();
      try {
        if (this.options.step)
          this.options.step(
            "presentation-refresh",
            () => this.run(),
            runTriggers.length ? { triggers: runTriggers } : undefined,
          );
        else this.run();
      } finally {
        this.options.measured?.(performance.now() - started);
      }
    });
  }

  /**
   * Resolves once no pass waits on the event loop, a pass that pass asked
   * for included: for a test. A turn awaited here comes after the pass's
   * own, since the event loop runs them in the order they were asked. A
   * pass a hold keeps is not waiting yet; its release asks for it.
   */
  async settled(): Promise<void> {
    while (this.scheduled) await new Promise((resolve) => setImmediate(resolve));
  }

  /** Share one presentation refresh across a housekeeping sweep's separate turns. */
  hold(): () => void {
    this.holds += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.holds -= 1;
      if (this.holds > 0 || !this.queued) return;
      this.schedule();
    };
  }

  /**
   * A crew change in this home: ask for a pass that announces the crew counts
   * even when no row's posture moved. An open row and an active row with
   * nothing running read the same posture, so a status change alone moves
   * no row, yet it changes the counts.
   */
  crewChanged(): void {
    this.countsOwed = true;
    this.schedule("crew-counts");
  }

  /** Every event the seam carries: another owner's crew counts ask for a pass. */
  heard(event: FmEvent): void {
    if (event.type === "crew_counts" && event !== this.announced) this.schedule("crew-counts");
  }

  dispose(): void {
    this.disposed = true;
    this.detach();
  }

  private run(): void {
    // Taken before the readings: a crew change made while the pass runs owes
    // the next pass its counts.
    const owed = this.countsOwed;
    this.countsOwed = false;
    const tally = crewTally();
    const moved = this.options.protocol.refreshPresentation((record, posture) =>
      tally.see(record, () => posture),
    );
    if (!moved && !owed) return;
    const counts: FmEvent = { type: "crew_counts", ...tally.counts(this.options.tasks) };
    this.announced = counts;
    try {
      this.options.broadcastEvent(counts);
    } finally {
      this.announced = undefined;
    }
  }
}

/**
 * The crew counts from postures already read: active work is working or
 * idle by its posture, and anything else counts for nothing. A presentation
 * pass that read every live row's posture counts from those readings
 * instead of deriving them again (INF-1073).
 */
export function crewTally(): {
  see(record: TaskRecord, posture: () => WorkPosture | undefined): void;
  counts(tasks: Pick<TaskService, "count">): CrewCounts;
} {
  let working = 0;
  let idle = 0;
  return {
    see(record, posture) {
      if (record.kind !== "work" || record.status !== "active") return;
      if (posture()?.state === "active") working += 1;
      else idle += 1;
    },
    // Counted, not read: every crew event asks, and planned work only counts.
    counts: (tasks) => ({ working, idle, queued: tasks.count("open", "work") }),
  };
}

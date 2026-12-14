import type { CrewCounts, FmEvent } from "@shared/events";
import type { WorkPosture } from "@shared/workPosture";
import type { TaskRecord } from "../storage/taskRecords";
import { presentationForPass, type TaskProtocol, taskChangeTriggers } from "./taskProtocol";
import type { TaskService } from "./taskService";

/**
 * How long a presentation pass waits after the first ask before it runs, in
 * milliseconds. Run at the end of the turn whose write asked for it, the
 * pass's time added to that turn's own and pushed it over the stall line; a
 * wait longer than nearly every turn that asks lets that turn, and the
 * messages queued behind it, finish first. The wait runs from the first ask
 * and does not restart at later ones, so a steady stream of asks still gets
 * a pass this often. It delays only the crew counts, rows a write moved
 * indirectly, and the live facts a card or load change moved: the written
 * row's own posture goes out with its write, and a card's facts on its row
 * with the board update that change sets off.
 */
export const PRESENTATION_WAIT_MS = 250;

/**
 * The presentation pass (INF-683, INF-1073): a task write, a crew change, a
 * card or load change (`presentationForPass`) or a host clock asks for it,
 * and `PRESENTATION_WAIT_MS` after the first ask, in an event-loop turn of
 * its own, it reads each live row's posture and place once
 * (`TaskProtocol.refreshPresentation`), republishes the rows whose board row
 * or last change lacks what it read, and announces the crew counts from the
 * same readings. Asks before it runs share it: writes that land in separate
 * callbacks or turns, as the check watch's readings answered together do,
 * are read once, not once each.
 *
 * The pass's own effects ask for nothing: its republish write changes no
 * posture (`TaskChange.republish`), and its own counts event is not a crew
 * change. Everything else asks again, including a write or a crew change
 * made while the pass runs, so a later change is never dropped; the pass
 * only stops re-reading what it has just read.
 */
export class WorkPresentation {
  private queued = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** `settled` callers, answered after the pass the timer runs. */
  private readonly waiting: (() => void)[] = [];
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
      // A card or load change's board update leaves the live rows to this pass.
      if ((change.taskIds.length > 0 && !change.republish) || presentationForPass(change)) {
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

  /** Ask for a pass; asks before it runs share it. */
  schedule(trigger?: string): void {
    if (this.disposed) return;
    if (trigger) this.noteTriggers([trigger]);
    this.queued = true;
    if (this.timer || this.holds > 0) return;
    this.timer = setTimeout(() => this.due(), PRESENTATION_WAIT_MS);
  }

  private due(): void {
    this.timer = undefined;
    try {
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
    } finally {
      for (const answer of this.waiting.splice(0)) answer();
    }
  }

  /**
   * Resolves once no pass waits to run, a pass that pass asked for included:
   * for a test. A pass a hold keeps is not waiting yet; its release asks for it.
   */
  async settled(): Promise<void> {
    while (this.timer) await new Promise<void>((resolve) => this.waiting.push(resolve));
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
    clearTimeout(this.timer);
    this.timer = undefined;
    for (const answer of this.waiting.splice(0)) answer();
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

import type { LoadDemand } from "@shared/load";
import type { ComputerResourcesView } from "@shared/resources";
import type { TypedWake } from "../orchestrator/wakes";

/**
 * How long a running heavy run uses almost no processor, while another run
 * waits in its line, before its crewmate hears it (INF-11418, the captain's
 * "Least-held first and the stuck-run wake").
 */
export const QUIET_RUN_BOUND_MS = 10 * 60_000;
const ONCE_PREFIX = "heavy-run-quiet:";

export type QuietRunFacts = {
  kind: "heavy-run-quiet";
  /** The computer whose line holds the run, as the captain names it. */
  label: string;
  hold: string;
  demand: LoadDemand;
  quietMs: number;
  runningMs?: number;
  /** How many runs wait in that line. */
  waiting: number;
};

/**
 * Tells a task's crewmate, once per run, that its running heavy run has used
 * almost no processor for `QUIET_RUN_BOUND_MS` while other runs wait. It only
 * informs: the crewmate alone knows whether the run is stuck, and nothing here
 * stops, pauses or slows it.
 */
export class QuietRun {
  private readonly told = new Set<string>();

  constructor(
    private readonly options: {
      /** Whether the task is open or active, so a crewmate can hear it. */
      open: (taskId: string) => boolean;
      /** Whether the task's lane already took this once-name, across restarts. */
      woken: (taskId: string, once: string) => boolean;
      steer: (taskId: string, wake: TypedWake) => unknown;
    },
  ) {}

  observe(view: ComputerResourcesView): void {
    for (const { computerId, label, load } of view.computers) {
      if (load?.status !== "fresh") continue;
      const waiting = load.runs.filter((run) => run.state === "waiting").length;
      if (waiting === 0) continue;
      for (const run of load.runs) {
        if (run.state !== "running" || (run.quietMs ?? 0) < QUIET_RUN_BOUND_MS) continue;
        const once = `${ONCE_PREFIX}${computerId ?? "home"}:${run.id}`;
        if (this.told.has(once) || !this.options.open(run.taskId)) continue;
        this.told.add(once);
        if (this.options.woken(run.taskId, once)) continue;
        const facts: QuietRunFacts = {
          kind: "heavy-run-quiet",
          label,
          hold: run.id,
          demand: run.demand,
          quietMs: run.quietMs ?? 0,
          ...(run.runningMs === undefined ? {} : { runningMs: run.runningMs }),
          waiting,
        };
        this.options.steer(run.taskId, { facts, once });
      }
    }
  }
}

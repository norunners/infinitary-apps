import { z } from "zod";
import { formatNumber } from "./i18n/format.ts";
import * as m from "./i18n/messages.generated.ts";

/** INF-1621: the caller declares a hold, never an estimate made by the app. */
export const loadDemandSchema = z.object({
  cpu: z.number().finite().positive(),
  memoryBytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});
export type LoadDemand = z.infer<typeof loadDemandSchema>;

/**
 * A task's priority as its record keeps it: 0 urgent, 1 high, 2 normal, 3 low.
 * The heavy-run line starts waiting runs by it, then by join time.
 */
export const loadPrioritySchema = z.number().int().min(0).max(3);
/** The priority of a task the line knows nothing about, and of every task an older home names none for. */
export const NORMAL_PRIORITY = 2;
/** A reader's answer as the line ranks it: anything but a whole number from 0 to 3 reads as normal. */
export function loadPriority(value: unknown): number {
  return loadPrioritySchema.safeParse(value).success ? (value as number) : NORMAL_PRIORITY;
}

export const loadRunSchema = z.object({
  id: z.string().uuid(),
  taskId: z.string().min(1),
  demand: loadDemandSchema,
  state: z.enum(["waiting", "running"]),
  ahead: z.number().int().nonnegative(),
  /** Its task's priority when it is not normal (2); absent from an older computer. */
  priority: loadPrioritySchema.optional(),
  reason: z.enum(["line", "capacity", "pressure", "unavailable"]).optional(),
  /** First in line and waiting for room: what the line had to give when it last compared. */
  free: z
    .object({
      cpu: z.number().finite().nonnegative(),
      memoryBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    })
    .optional(),
  /**
   * Milliseconds since the run joined the line, read on the computer that owns
   * the line from its own saved join time, so no two computers' clocks are compared.
   */
  ageMs: z.number().int().nonnegative().optional(),
  /** Time since admission, absent when a running hold has no recorded admission time. */
  runningMs: z.number().int().nonnegative().optional(),
});
export type LoadRun = z.infer<typeof loadRunSchema>;
export const loadSnapshotSchema = z.object({ runs: z.array(loadRunSchema) });
export type LoadSnapshot = z.infer<typeof loadSnapshotSchema>;
/**
 * What tells one snapshot's runs from another's, leaving out each run's age
 * and the room its line last compared: both move on every reading, so a
 * change here means the runs moved. The room still reaches the task record
 * through the two-second resource feed, which sends every reading.
 */
export function loadRunsKey(runs: readonly LoadRun[]): string {
  return JSON.stringify(
    runs.map(({ ageMs: _age, runningMs: _running, free: _free, ...run }) => run),
  );
}
/** Unknown retains last-known runs, explicitly stale, rather than implying they ended. */
export const computerLoadReadingSchema = loadSnapshotSchema.extend({
  status: z.enum(["fresh", "unknown"]),
});
export type ComputerLoadReading = z.infer<typeof computerLoadReadingSchema>;

export const LOAD_COMMAND = "infinitary-load-axi";
export const LOAD_ORDER = "inf:computer:load";
/**
 * The authenticated home carries only overrides already recorded on its tasks,
 * the tasks whose move off that computer waits (`load-moving.md`), and the
 * priority of each of that computer's tasks not at normal (2), by task id
 * (`load-priorities.md`). An older computer reads past `priorities` and keeps
 * arrival order; an older home sends none, so every task there reads as normal.
 */
export const loadOrders = {
  [LOAD_ORDER]: {
    effect: "write",
    request: z.tuple([
      z.object({
        overrides: z.array(z.string().min(1)),
        moving: z.array(z.string().min(1)).optional(),
        priorities: z.record(z.string().min(1), loadPrioritySchema).optional(),
      }),
    ]),
    response: loadSnapshotSchema,
  },
} as const;

/** Reservations and observed Use have different names: a hold is not measured memory. */
export function loadRunWords(run: LoadRun, computer: string): string {
  const demand = `${run.demand.cpu} ${run.demand.cpu === 1 ? "processor" : "processors"} · ${(run.demand.memoryBytes / 1024 ** 3).toFixed(2)} GB declared`;
  if (run.state === "running") return `Running on ${computer} · ${demand}`;
  const reason =
    run.reason === "pressure"
      ? "memory pressure"
      : run.reason === "unavailable"
        ? "readings unavailable"
        : run.reason === "capacity" && run.free
          ? m.uiTaskResourceRunFree({
              processors: run.free.cpu,
              memory: formatNumber(run.free.memoryBytes / 1024 ** 3, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              }),
            })
          : `${run.ahead} ahead`;
  const waited = run.ageMs === undefined ? undefined : loadWaitedWords(run.ageMs);
  const priority = loadPriorityWords(run.priority);
  return `Waiting in line to run on ${computer} · ${priority ? `${priority} · ` : ""}${waited ? `${waited} · ` : ""}${reason} · ${demand}`;
}

/** A waiting run's task priority, which ranks it in its line, in words; none for normal (2). */
export function loadPriorityWords(priority: number | undefined): string | undefined {
  return priority === 0
    ? m.uiTaskResourceRunUrgent()
    : priority === 1
      ? m.uiTaskResourceRunHigh()
      : priority === 3
        ? m.uiTaskResourceRunLow()
        : undefined;
}

/** How long a run has waited in its line, in whole minutes counted down. */
export function loadWaitedWords(ageMs: number): string {
  const minutes = Math.floor(ageMs / 60_000);
  return minutes < 1
    ? m.uiTaskResourceRunWaitedUnderMinute()
    : m.uiTaskResourceRunWaited({ minutes });
}

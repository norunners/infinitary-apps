import { z } from "zod";

/**
 * Where a task's time went (docs/task-record.md, "Where a task's time
 * went"; the plan for outside request #457, part time-on-record): its whole
 * from created to closed, or to now, split into lanes worked out at each
 * read from records the app already keeps. The read stores nothing and
 * guesses nothing: a moment no record covers reads Nothing recorded. Only a
 * task's close keeps its totals (docs/task-record.md, "A finished task's
 * time, kept").
 */

/** The lanes, in the order the Timeline tab draws them. */
export const TASK_TIME_LANES = [
  "working",
  "checks",
  "review",
  "waiting-on-you",
  "waiting-in-line",
  "merging",
  "nothing-recorded",
] as const;
export type TaskTimeLane = (typeof TASK_TIME_LANES)[number];

/** Every lane a record can fill; Nothing recorded is only what none of them covers. */
export type RecordedLane = Exclude<TaskTimeLane, "nothing-recorded">;

/** Each kind of record the read takes a span from, named by its typed source. */
export const TASK_TIME_RECORDS = [
  /** A crewmate's turn in its kept session, from the prompt to its last line. */
  "crew-turn",
  /** A pull request's checks, from a pending reading to the next that is not. */
  "change-checks",
  /** A declared heavy run, from its admission while it runs and, once kept, to its end. */
  "heavy-run",
  /** A review task under the task, while it is open. */
  "review-task",
  /** A card with choices, from when it went up to the choice. */
  "card-choice",
  /** From filing to the first crewmate start. */
  "waiting-to-start",
  /** A turn stopped by a plan's limit, until its reset. */
  "plan-limit",
  /** A declared heavy run waiting in its computer's line for room, live or kept once it ended. */
  "heavy-run-wait",
  /** From the captain's merge approval until the change merged. */
  "merge-approval",
] as const;
export type TaskTimeRecord = (typeof TASK_TIME_RECORDS)[number];

/**
 * The fixed table: each kind of record fills exactly one lane, read from its
 * kind alone, never from words. A new kind fails the build until it has one.
 */
export const RECORD_LANE: Readonly<Record<TaskTimeRecord, RecordedLane>> = {
  "crew-turn": "working",
  "change-checks": "checks",
  "heavy-run": "checks",
  "review-task": "review",
  "card-choice": "waiting-on-you",
  "waiting-to-start": "waiting-in-line",
  "plan-limit": "waiting-in-line",
  "heavy-run-wait": "waiting-in-line",
  "merge-approval": "merging",
};

/** One record's span, in epoch milliseconds; `to` is null while it still runs. */
export type TimeRecordSpan = { record: TaskTimeRecord; from: number; to: number | null };

export const taskTimeSpanSchema = z.strictObject({
  from: z.number(),
  to: z.number(),
});
export type TaskTimeSpan = z.infer<typeof taskTimeSpanSchema>;

export const taskTimeLaneSchema = z.strictObject({
  lane: z.enum(TASK_TIME_LANES),
  /** Its spans, oldest first, each overlap within the lane joined into one. */
  spans: z.array(taskTimeSpanSchema),
  /** The sum of its spans, in milliseconds. */
  totalMs: z.number().nonnegative(),
});
export type TaskTimeLaneRead = z.infer<typeof taskTimeLaneSchema>;

export const taskTimeSchema = z.strictObject({
  /** When the task was created. */
  from: z.number(),
  /** When it closed, or when the read was taken while it is open. */
  to: z.number(),
  /** Whether `to` is now: the task is still open. */
  open: z.boolean(),
  /** Every lane, in `TASK_TIME_LANES` order, empty ones included. */
  lanes: z.array(taskTimeLaneSchema),
});
export type TaskTime = z.infer<typeof taskTimeSchema>;

/** Spans joined where they overlap or touch, oldest first, empty ones dropped. */
export function joinSpans(spans: readonly TaskTimeSpan[]): TaskTimeSpan[] {
  const sorted = spans.filter((span) => span.to > span.from).sort((a, b) => a.from - b.from);
  const joined: TaskTimeSpan[] = [];
  for (const span of sorted) {
    const last = joined.at(-1);
    if (last && span.from <= last.to) last.to = Math.max(last.to, span.to);
    else joined.push({ ...span });
  }
  return joined;
}

const totalOf = (spans: readonly TaskTimeSpan[]) =>
  spans.reduce((sum, span) => sum + (span.to - span.from), 0);

/**
 * A task's time from its records: each record's span cut to the whole and
 * put in its lane by `RECORD_LANE`, lanes free to overlap, and Nothing
 * recorded the stretches of the whole no lane covers. A record still
 * running ends at the whole's end.
 */
export function taskTimeOf(input: {
  from: number;
  to: number;
  open: boolean;
  records: readonly TimeRecordSpan[];
}): TaskTime {
  const { from } = input;
  const to = Math.max(input.from, input.to);
  const byLane = new Map<TaskTimeLane, TaskTimeSpan[]>();
  for (const record of input.records) {
    const start = Math.max(from, record.from);
    const end = Math.min(to, record.to ?? to);
    if (!(end > start)) continue;
    const lane = RECORD_LANE[record.record];
    const spans = byLane.get(lane) ?? [];
    spans.push({ from: start, to: end });
    byLane.set(lane, spans);
  }
  const covered = joinSpans([...byLane.values()].flat());
  const nothing: TaskTimeSpan[] = [];
  let at = from;
  for (const span of covered) {
    if (span.from > at) nothing.push({ from: at, to: span.from });
    at = Math.max(at, span.to);
  }
  if (to > at) nothing.push({ from: at, to });
  byLane.set("nothing-recorded", nothing);
  return {
    from,
    to,
    open: input.open,
    lanes: TASK_TIME_LANES.map((lane) => {
      const spans = joinSpans(byLane.get(lane) ?? []);
      return { lane, spans, totalMs: totalOf(spans) };
    }),
  };
}

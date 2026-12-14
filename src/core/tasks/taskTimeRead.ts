import type { CardObservation } from "@shared/cards";
import { checkSnapshotSchema, checkSnapshotSummary } from "@shared/checkSnapshot";
import type { LoadRun } from "@shared/load";
import { typedFailureOf } from "@shared/plainProblem";
import {
  type TaskTime,
  type TaskTimeSpan,
  type TimeRecordSpan,
  taskTimeOf,
} from "@shared/taskTime";
import type { TaskEvent } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import { keptLoadRunInEvent } from "./keptLoadRuns";

/**
 * Everything a task's time is read from (docs/task-record.md, "Where a
 * task's time went"), each from its own owner at the read: the record, its
 * timeline, the tasks under it, its cards' evidence, its crewmate's turns
 * in the kept sessions, the heavy runs its computer's line holds now, and
 * the heavy runs that ended, kept on its timeline (`keptLoadRuns.ts`).
 */
export type TaskTimeSources = {
  record: Pick<TaskRecord, "id" | "createdAt" | "startedAt" | "closedAt" | "delivery" | "activity">;
  events: readonly Pick<TaskEvent, "at" | "kind" | "data" | "ref">[];
  children: readonly Pick<TaskRecord, "createdAt" | "closedAt" | "shape">[];
  observations: readonly CardObservation[];
  turns: readonly TaskTimeSpan[];
  /** The task's runs in its computer's line from a fresh reading, while the task is open. */
  runs: readonly LoadRun[];
  /** When the crewmate's running turn began, by the supervisor's turn clock; null with none held. */
  runningTurnFrom: number | null;
  now: number;
};

const byTime = <T extends { at: number }>(list: readonly T[]) =>
  [...list].sort((a, b) => a.at - b.at);

/** Pull request checks: a pending reading opens a span, the next reading that is not pending ends it. */
function checkSpans(events: TaskTimeSources["events"]): TimeRecordSpan[] {
  const spans: TimeRecordSpan[] = [];
  let open: number | null = null;
  for (const event of byTime(events)) {
    if (event.kind !== "ci") continue;
    const parsed = checkSnapshotSchema.safeParse(event.data?.checks);
    if (!parsed.success) continue;
    const pending = checkSnapshotSummary(parsed.data).overall === "pending";
    if (pending && open === null) open = event.at;
    if (!pending && open !== null) {
      spans.push({ record: "change-checks", from: open, to: event.at });
      open = null;
    }
  }
  if (open !== null) spans.push({ record: "change-checks", from: open, to: null });
  return spans;
}

/** A card with choices waits on the captain from the offer that gave it choices to its closing choice or exit. */
function cardSpans(observations: readonly CardObservation[]): TimeRecordSpan[] {
  const open = new Map<string, number>();
  const spans: TimeRecordSpan[] = [];
  const sorted = [...observations].sort((a, b) => a.recordedAt - b.recordedAt || a.seq - b.seq);
  for (const observation of sorted) {
    const lifecycle = `${observation.cardId}\u0000${observation.lifecycleId}`;
    const since = open.get(lifecycle);
    const ends = () => {
      if (since === undefined) return;
      spans.push({ record: "card-choice", from: since, to: observation.recordedAt });
      open.delete(lifecycle);
    };
    if (observation.kind === "offer") {
      if (observation.payload.actions.length > 0) {
        if (since === undefined) open.set(lifecycle, observation.recordedAt);
      } else ends();
    } else if (observation.kind === "action" && observation.payload.closes) ends();
    else if (observation.kind === "exit") ends();
  }
  for (const since of open.values()) spans.push({ record: "card-choice", from: since, to: null });
  return spans;
}

/**
 * A turn a plan's limit stopped waits until the reset it was given, or until
 * the crewmate's next turn starts, as on another account, when that comes
 * first; one given no reset records none.
 */
function planLimitSpans(
  events: TaskTimeSources["events"],
  turns: TaskTimeSources["turns"],
): TimeRecordSpan[] {
  return events.flatMap((event): TimeRecordSpan[] => {
    if (event.kind !== "failed") return [];
    const cutOff = typedFailureOf(event.data)?.cutOff;
    if (cutOff?.class !== "no_headroom" || cutOff.resetsAt === undefined) return [];
    const resumed = turns.filter((turn) => turn.from > event.at).map((turn) => turn.from);
    return [{ record: "plan-limit", from: event.at, to: Math.min(cutOff.resetsAt, ...resumed) }];
  });
}

/**
 * Merging: from each kept merge approval (`data.mergeAuthorization` on its
 * note) to the merge, the approval's own recorded end, or the next approval
 * that took its place, whichever came first.
 */
function mergeSpans(sources: TaskTimeSources): TimeRecordSpan[] {
  const events = byTime(sources.events);
  const kept = sources.record.delivery?.mergeAuthorization;
  const approvals = events.filter(
    (event) =>
      event.kind === "note" &&
      typeof event.data?.mergeAuthorization === "string" &&
      event.data.queued !== true,
  );
  return approvals.map((approval): TimeRecordSpan => {
    const ends: number[] = [];
    const merged = events.find(
      (event) => event.at >= approval.at && (event.kind === "merged" || event.kind === "landed"),
    );
    if (merged) ends.push(merged.at);
    const next = approvals.find((other) => other.at > approval.at);
    if (next) ends.push(next.at);
    if (kept && kept.id === approval.data?.mergeAuthorization && kept.endedAt !== undefined)
      ends.push(kept.endedAt);
    return {
      record: "merge-approval",
      from: approval.at,
      to: ends.length > 0 ? Math.min(...ends) : null,
    };
  });
}

/**
 * Heavy runs the line holds now, from the ages the computer that owns the
 * line measured on its own clock: waiting since it joined, then running
 * since it was admitted. A run that ended is not held here.
 */
function runSpans(runs: readonly LoadRun[], now: number): TimeRecordSpan[] {
  return runs.flatMap((run): TimeRecordSpan[] => {
    const joined = run.ageMs === undefined ? undefined : now - run.ageMs;
    if (run.state === "waiting")
      return joined === undefined ? [] : [{ record: "heavy-run-wait", from: joined, to: null }];
    if (run.runningMs === undefined) return [];
    const admitted = now - run.runningMs;
    return [
      ...(joined !== undefined && joined < admitted
        ? [{ record: "heavy-run-wait" as const, from: joined, to: admitted }]
        : []),
      { record: "heavy-run", from: admitted, to: null },
    ];
  });
}

/**
 * Heavy runs that left their lines, as their tasks kept them on the home's
 * clock: waiting from joining to admission, or to the end when never
 * admitted, then running to the end. A time the line never saved leaves its
 * stretch out, as Nothing recorded.
 */
function keptRunSpans(events: TaskTimeSources["events"]): TimeRecordSpan[] {
  return events.flatMap((event): TimeRecordSpan[] => {
    const run = keptLoadRunInEvent(event);
    if (!run) return [];
    const waitEnd = run.admitted ?? run.ended;
    return [
      ...(run.joined === undefined
        ? []
        : [{ record: "heavy-run-wait" as const, from: run.joined, to: waitEnd }]),
      ...(run.admitted === undefined
        ? []
        : [{ record: "heavy-run" as const, from: run.admitted, to: run.ended }]),
    ];
  });
}

/**
 * The crewmate's turns as its sessions recorded them. While the open task's
 * record says a turn runs (`activity` running), that turn also runs from its
 * own start on the supervisor's turn clock to now, as other running records
 * do: a turn between session lines, such as one waiting on a long command,
 * is still working. The turn clock, never the newest session turn, gives the
 * start, since a turn just begun has written no session line yet.
 */
function turnSpans(sources: TaskTimeSources): TimeRecordSpan[] {
  const recorded = sources.turns.map(
    (turn): TimeRecordSpan => ({ record: "crew-turn", from: turn.from, to: turn.to }),
  );
  const from = sources.runningTurnFrom;
  const running = sources.record.closedAt === null && sources.record.activity === "running";
  return running && from !== null
    ? [...recorded, { record: "crew-turn", from, to: null }]
    : recorded;
}

/** Each record's span, by the kind of record it is (`RECORD_LANE` gives its lane). */
export function taskTimeRecords(sources: TaskTimeSources): TimeRecordSpan[] {
  const { record, events } = sources;
  const firstStart = byTime(events).find((event) => event.kind === "dispatched")?.at;
  const started = firstStart ?? record.startedAt ?? null;
  return [
    { record: "waiting-to-start", from: record.createdAt, to: started },
    ...turnSpans(sources),
    ...checkSpans(events),
    ...runSpans(record.closedAt === null ? sources.runs : [], sources.now),
    ...keptRunSpans(events),
    ...sources.children
      .filter((child) => child.shape?.kind === "review")
      .map(
        (child): TimeRecordSpan => ({
          record: "review-task",
          from: child.createdAt,
          to: child.closedAt,
        }),
      ),
    ...cardSpans(sources.observations),
    ...planLimitSpans(events, sources.turns),
    ...mergeSpans(sources),
  ];
}

/** A task's time, from created to closed or to now. */
export function taskTimeFrom(sources: TaskTimeSources): TaskTime {
  const closed = sources.record.closedAt;
  return taskTimeOf({
    from: sources.record.createdAt,
    to: closed ?? sources.now,
    open: closed === null,
    records: taskTimeRecords(sources),
  });
}

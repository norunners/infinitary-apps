import * as m from "@shared/i18n/messages.generated";
import { providerLabel } from "@shared/modelSlots";
import type { CrewStop } from "@shared/tasks";
import type { TaskWait } from "@shared/taskWaits";
import type { AccountHold, WorkPosture } from "@shared/workPosture";
import type { TaskRecord } from "../storage/taskRecords";

/** The posture owner supplies these from the same snapshot, including simultaneous jobs and holds. */
export type TaskWaitFacts = {
  job: boolean;
  timerOwned: boolean;
  hold?: AccountHold;
  /**
   * When its oldest running job started: the host's own, or the client's reported work.
   * A time that already happened, so it is the wait's `since`, never a `next` event;
   * background work has no scheduled end.
   */
  jobSince?: number;
};

/**
 * A task another one waits on, by key, marked when it cannot end by itself:
 * dropped, or open with nothing running yet (INF-8950 finding 7), so a
 * reader of the wait sees it will not close until someone starts it.
 */
export function waitedTaskWords(
  task: Pick<TaskRecord, "key" | "id" | "status" | "activity">,
): string {
  const key = task.key || task.id;
  if (task.status === "dropped") return `${key} (dropped)`;
  if (task.status === "open" && task.activity !== "starting")
    return m.taskWaitNotStarted({ task: key });
  return key;
}

/**
 * Where a crew filing stands (docs/task-graph.md, "The quiet ledger"):
 * `unread` while the first mate has left no verdict on it, `yours` once it
 * has, which leaves the filing to the captain's Start. Derived at every
 * read from the record and never stored, so a verdict written or cleared
 * moves it at once.
 */
export type CrewFilingState = "unread" | "yours";

/** The words of a crew filing's wait, in the reader's language. */
export function crewFilingWaitWords(state: CrewFilingState): string {
  return state === "unread" ? m.taskQueueWaitFilingUnread() : m.taskQueueWaitFilingYours();
}

/** Pure projection of owner-held facts. No reads, command parsing or scheduling. */
export function taskWaitsOf(input: {
  record: TaskRecord;
  holding: readonly TaskRecord[];
  since: Readonly<Record<string, number>>;
  posture?: WorkPosture;
  facts?: TaskWaitFacts;
  decision: boolean;
  /** It has parts of its own, which do its work; absent counts as none. */
  parts?: boolean;
  /** It was handed to the first mate, who does it with no Start. */
  handed?: boolean;
  /** Its crew filing state (`crewFilingStateOf`), which names its wait for Start. */
  filing?: CrewFilingState;
  /** The stop its crew declared, which keeps it in the backlog (#357). */
  stop?: CrewStop;
}): TaskWait[] {
  const { record, holding, since, posture, facts, decision, parts, handed, filing, stop } = input;
  if (record.status !== "open" && record.status !== "active") return [];
  const waits: TaskWait[] = holding.map((task) => ({
    id: `dependency:${task.id}`,
    kind: "dependency",
    label: waitedTaskWords(task),
    taskKeys: [task.key || task.id],
    ...(since[task.key || task.id] !== undefined ? { since: since[task.key || task.id] } : {}),
  }));
  const delivery = record.delivery;
  if (record.status === "active") {
    const watch = delivery?.ciWatch;
    if (watch && watch.head === delivery?.headSha)
      waits.push({
        id: `checks:${watch.head}`,
        kind: "checks",
        label: "Checks",
        since: watch.since,
        next: { kind: "next-read", at: watch.nextAt },
      });
    for (const run of delivery?.runWatches ?? [])
      waits.push({
        id: `run:${run.runId}:${run.attempt}`,
        kind: "run",
        label: run.name,
        since: run.since,
        next: { kind: "next-read", at: run.nextAt },
      });
  }
  const gate = record.gate;
  const back = delivery?.checkBack;
  const job = facts?.job ?? posture?.reason === "job";
  const ownsBack = Boolean(
    back &&
      record.backlogSince == null &&
      gate?.kind === "at-time" &&
      gate.until === back.until &&
      (facts?.timerOwned ?? job),
  );
  if (record.status === "active" && (job || ownsBack))
    waits.push({
      id: "job",
      kind: "job",
      label: ownsBack && back ? back.waitingFor : "Background work",
      ...(ownsBack && back
        ? { since: back.at, next: { kind: "check-back" as const, at: back.until } }
        : facts?.jobSince !== undefined
          ? { since: facts.jobSince }
          : {}),
    });
  const hold = facts?.hold ?? posture?.hold;
  if (hold?.class === "no_headroom")
    waits.push({
      id: "allowance",
      kind: "allowance",
      label: `${hold.provider} allowance`,
      ...(hold.resetsAt !== undefined
        ? { next: { kind: "reset" as const, at: hold.resetsAt } }
        : {}),
    });
  else if (gate?.kind === "quota-reset")
    waits.push({
      id: "allowance",
      kind: "allowance",
      label: gate.ref?.startsWith("bucket:")
        ? `${gate.ref.slice(7)} model${gate.cause === "pictures" ? " that reads pictures" : gate.cause === "empty" ? "" : " allowance"}`
        : `${gate.ref ? providerLabel(gate.ref) : "Plan"} allowance`,
      ...(record.shape?.start_wait_since?.gate !== undefined
        ? { since: record.shape.start_wait_since.gate }
        : {}),
    });
  if (
    record.backlogSince == null &&
    gate?.kind === "at-time" &&
    !(back && back.until === gate.until) &&
    gate.until !== undefined
  )
    waits.push({
      id: "start",
      kind: "start",
      // A started task's hold names what it waits for (INF-5145).
      label:
        record.status === "open"
          ? "Scheduled start"
          : gate.reason?.trim() || "Scheduled continuation",
      ...(record.shape?.start_wait_since?.gate !== undefined
        ? { since: record.shape.start_wait_since.gate }
        : {}),
      next: { kind: "start", at: gate.until },
    });
  if (
    decision ||
    (record.status === "open" && gate?.kind === "captain") ||
    (posture?.state === "idle" && posture.reason === "captain")
  )
    waits.push({
      id: "decision",
      kind: "decision",
      label: "Waiting for your decision",
      ...(delivery?.captainWait ? { since: delivery.captainWait.at } : {}),
    });
  // A parent's parts do its work and it has no Start, so it never waits for
  // one: its record names what its parts do (INF-6805's plan, item 2). A task
  // handed to the first mate is being done and waits for no Start either.
  if (
    (record.status === "open" && record.startPolicy === "on-request" && !parts && !handed) ||
    (record.status === "active" && record.backlogSince != null)
  )
    waits.push({
      id: "backlog",
      kind: "backlog",
      // The board's tile shows this label, so a stop names who stopped it and why.
      label: stop
        ? stop.by === "review"
          ? m.taskStatusStoppedByReview({ review: stop.review ?? "", why: stop.why })
          : m.taskStatusStoppedByCrewmate({ why: stop.why })
        : filing
          ? crewFilingWaitWords(filing)
          : "Waiting for Start",
      ...(record.backlogSince != null
        ? { since: record.backlogSince }
        : record.shape?.start_wait_since?.policy !== undefined
          ? { since: record.shape.start_wait_since.policy }
          : {}),
    });
  return waits;
}

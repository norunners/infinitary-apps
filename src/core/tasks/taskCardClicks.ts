import type { TaskLifecycleOp } from "@shared/cards";
import { TASK_CARD_VIA } from "@shared/provenance";
import { DROP_BEFORE_START } from "@shared/recordDrop";
import { QUEUE_POLICY } from "@shared/taskQueue";
import { THROUGH_THE_COMMAND, type Through } from "@shared/through";
import type { TaskEvent, TaskEventStore } from "../storage/taskEventStore";
import { START_AGAIN_KEY } from "./taskGraph";

/**
 * One click of the captain's on a task card's own buttons (`taskCardClicksSince`),
 * or on a panel that moved the task, named by its title.
 */
export type TaskCardClick = {
  taskId: string;
  at: number;
  /** A lifecycle button, or the record's Close as done (INF-3169's plan, piece 3). */
  op: TaskLifecycleOp | "close-done";
  panel?: string;
  /** The click came from the captain's own command, `infinitary-axi` (INF-3898 piece 2). */
  through?: Through;
};

/**
 * Which button a task card history entry records, read from its typed kind:
 * the steer is Continue, the close of started work is Drop task on it (a
 * cancel request recorded before the one drop is too), the drop before
 * start is the footer's own drop, the start is Start, a start policy the
 * captain set is the task board's queue or unqueue, and a close as done is
 * the record's Close as done.
 */
function taskCardOp(event: TaskEvent): TaskCardClick["op"] | undefined {
  const data = event.data ?? {};
  switch (event.kind) {
    case "note":
      if (typeof data[START_AGAIN_KEY] === "string") return "start-again";
      // A started task's move into the backlog and out of it (INF-2062).
      if (data.backlog === "entered") return "unqueue-task";
      if (data.backlog === "left") return "start-task";
      return data.startPolicy === QUEUE_POLICY["queue-task"]
        ? "queue-task"
        : data.startPolicy === QUEUE_POLICY["unqueue-task"]
          ? "unqueue-task"
          : undefined;
    case "steered":
      return "continue-task";
    case "interrupted":
      return data.effect === "aborted-turn" || data.effect === "abort-failed" || data.backlog
        ? undefined
        : "stop-task";
    case "status":
      if (data.status === "done") return "close-done";
      // Drop task closes the record by the one drop: before the work
      // started it is the footer's own drop, after it the stop.
      if (data[DROP_BEFORE_START] === true) return "drop-task";
      return data.status === "dropped" ? "stop-task" : "start-task";
    default:
      return undefined;
  }
}

/**
 * The captain's clicks on task cards' own buttons at or after `since`,
 * newest first (FI3-695), read off the history entries each click wrote
 * with `via: "task-card"`. One click is one entry: a cancel's outcome
 * after its request (`aborted-turn`, `abort-failed`) is not a second one.
 */
export function taskCardClicksSince(events: TaskEventStore, since: number): TaskCardClick[] {
  return events
    .listByActorViaSince("captain", TASK_CARD_VIA, since)
    .flatMap((event): TaskCardClick[] => {
      const op = taskCardOp(event);
      const panel = typeof event.data?.panel === "string" ? event.data.panel : undefined;
      const through = event.data?.through === THROUGH_THE_COMMAND;
      return op
        ? [
            {
              taskId: event.taskId,
              at: event.at,
              op,
              ...(panel ? { panel } : {}),
              ...(through ? { through: THROUGH_THE_COMMAND } : {}),
            },
          ]
        : [];
    });
}

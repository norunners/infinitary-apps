import { said, saidLine } from "@shared/i18n/said";
import type { KnowledgeDirectionChange } from "@shared/knowledge";
import { assignedToFirstmate } from "@shared/routingPolicy";
import type { StandingDirections } from "../knowledge/directions";
import { mergingClose } from "../storage/changeProjection";
import type { TaskRecord } from "../storage/taskRecordTypes";
import { closedIn } from "../tasks/taskCloses";
import type { TaskGraph } from "../tasks/taskGraph";
import type { TaskService } from "../tasks/taskService";
import type { TypedWake } from "./wakes";

/** The done closes that finish nothing: work stopped, refused or carried on elsewhere. */
const UNFINISHED_CLOSES = new Set(["cancelled", "discarded", "failed", "superseded"]);

/**
 * Whether a closed task's change shipped: a merging close (`mergingClose`,
 * released included), or the graph's `workShipped`, which also counts a
 * merge spent before a later close and a parent closed done when its parts
 * merged.
 */
function shipped(graph: Pick<TaskGraph, "workShipped">, task: TaskRecord): boolean {
  return mergingClose(task.closedReason) || graph.workShipped(task);
}

/**
 * Whether a closed task met a direction's until. A task that ships a change
 * meets it only when that change shipped. A task that ships nothing by
 * design - side-effect work or work assigned to the first mate, such as one
 * waiting for a tag that holds a build's merge or for an outside event -
 * meets it by closing done, unless that close stopped or replaced it.
 */
export function untilMet(graph: Pick<TaskGraph, "workShipped">, task: TaskRecord): boolean {
  if (shipped(graph, task)) return true;
  if (!shipsNothing(task)) return false;
  return task.status === "done" && !UNFINISHED_CLOSES.has(task.closedReason ?? "");
}

/** Work that ships no change of its own: its done close is what a direction waits for. */
export function shipsNothing(task: Pick<TaskRecord, "shape">): boolean {
  return Boolean(task.shape?.side_effect) || assignedToFirstmate(task);
}

/**
 * A direction change's `until`, resolved to the open task it names, as
 * `StandingDirections.change` keeps it: the dispatcher runs every
 * `inf:knowledge:direction:set` through this, so a key, a closed task or
 * none is refused before anything is saved, naming what passes.
 */
export function resolveDirectionUntil(
  tasks: Pick<TaskService, "resolve">,
  change: KnowledgeDirectionChange,
): KnowledgeDirectionChange {
  if (change.op === "retire" || !change.until) return change;
  const ref = change.until.task;
  const task = tasks.resolve(ref);
  // i18n-exempt: a refusal served to the first mate, never shown to a person
  if (!task)
    throw new Error(`No task ${ref}: until names an open task by its key. Nothing was saved.`);
  if (task.status !== "open" && task.status !== "active")
    // i18n-exempt: a refusal served to the first mate, never shown to a person
    throw new Error(
      `${task.key} is closed (${task.closedReason ?? task.status}): until names an open task whose finish retires the direction. Nothing was saved.`,
    );
  return { ...change, until: { task: task.id, key: task.key } };
}

/**
 * Directions kept until a task is done (docs/knowledge.md, "Kept until a
 * task is done"): when the named task closes having met it (`untilMet`), the
 * host retires the direction and says so on that task's timeline; when it
 * closes any other way, the direction stands and the first mate is told once
 * to ask the captain. The named task carries every wait a task can hold - a
 * build's merge, a tag that holds it, an outside event - so the direction
 * waits for whatever that task waits for. It reads only typed facts it holds
 * - the task's shape, status and close reason, and the graph's merged work -
 * and judges no wording.
 */
export class DirectionsUntilTask {
  constructor(
    private readonly options: {
      directions: Pick<StandingDirections, "untilTask" | "change">;
      tasks: Pick<TaskService, "get" | "note" | "graph">;
      notify: (wake: TypedWake) => void;
    },
  ) {}

  /**
   * Settle every direction whose task has closed: at start, for a close
   * while the app was not running or Knowledge could not be read, and after
   * each committed close.
   */
  settle(): void {
    for (const direction of this.options.directions.untilTask()) {
      const task = this.options.tasks.get(direction.until.taskId);
      if (!task || task.status === "open" || task.status === "active") continue;
      if (untilMet(this.options.tasks.graph, task)) this.retire(direction, task);
      else
        this.options.notify({
          facts: {
            kind: "direction-until-unmet",
            id: `d:${direction.id}`,
            revision: direction.revision,
            text: direction.text,
            taskKey: task.key,
            closed: task.closedReason ?? task.status,
          },
          once: `direction-until-unmet:${direction.id}:${direction.revision}`,
        });
    }
  }

  /**
   * Hear the task record's closes. A change listener must not write tasks
   * itself (`TaskService.onChange`), so the settle runs once the write that
   * closed the task has returned.
   */
  watch(tasks: Pick<TaskService, "onChange">): () => void {
    return tasks.onChange((change) => {
      if (closedIn(change).length > 0) queueMicrotask(() => this.settle());
    });
  }

  private retire(
    direction: ReturnType<StandingDirections["untilTask"]>[number],
    task: TaskRecord,
  ): void {
    try {
      this.options.directions.change({
        op: "retire",
        id: direction.id,
        expectedRevision: direction.revision,
        // i18n-exempt: the reason the direction's history keeps, read by the first mate
        reason: `${task.key} ${shipped(this.options.tasks.graph, task) ? "shipped" : "is done"}, which this direction was kept until.`,
      });
    } catch (caught) {
      // A newer revision or unreadable Knowledge: the next settle reads it again.
      console.warn("[directions] could not retire a direction at its task's close:", caught);
      return;
    }
    const line = saidLine(said("feedDirectionRetiredAtClose", { text: direction.text }));
    this.options.tasks.note(task.id, line.text, {
      actor: "host",
      news: true,
      feed: true,
      data: { said: line.said, direction: `d:${direction.id}` },
    });
  }
}

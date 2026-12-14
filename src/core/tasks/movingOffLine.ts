import type { TaskRecord } from "../storage/taskRecordTypes";
import { TaskService } from "./taskService";

type MovingTasks = Pick<TaskService, "movingOffComputer"> & {
  graph: { children(taskId: string): TaskRecord[] };
};

/** Whether the task's own independent review is still open. */
export function reviewOpen(tasks: Pick<MovingTasks, "graph">, taskId: string): boolean {
  return tasks.graph
    .children(taskId)
    .some((child) => child.shape?.kind === "review" && !TaskService.isClosed(child));
}

/**
 * The tasks whose move off this computer takes their heavy runs out of its
 * line (docs/heavy-runs.md, "A task that moves"). A move that waits for the
 * task's own independent review leaves them in: the review may need the
 * crewmate's next runs, so refusing them would leave the move and the
 * review each waiting on the other.
 */
export function movingOffLine(tasks: MovingTasks, computerId: string): string[] {
  return tasks.movingOffComputer(computerId).filter((taskId) => !reviewOpen(tasks, taskId));
}

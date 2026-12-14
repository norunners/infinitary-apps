import type { MergeAuthorization, TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "../tasks/taskService";
import { taskPull } from "./mergeAuthorization";

/**
 * The reviewed pull request an approval covers, where it covers one. A saved-story card's
 * approval names the review only by its pull request, as selectCovered reads it.
 */
export function approvalReview(
  tasks: Pick<TaskService, "changesFor">,
  record: TaskRecord,
  entry: MergeAuthorization,
) {
  return (
    entry.review ??
    taskPull(record, tasks.changesFor(record.id), entry.target.prNumber, {
      repoId: entry.target.repoId,
      branch: entry.target.branch,
    })?.review
  );
}

/**
 * Whether the project's batch takes an approval: a reviewed outside pull request joins only
 * where its review read that it does, and any other approval only on the task's own branch.
 */
export function batchTakes(
  tasks: Pick<TaskService, "changesFor">,
  record: TaskRecord,
  entry: MergeAuthorization,
): boolean {
  const review = approvalReview(tasks, record, entry);
  return review ? review.batch === true : entry.target.branch === record.branch;
}

import { existsSync } from "node:fs";
import { UNPUSHED_LIMIT } from "@shared/workCopies";
import type { CrewMachines } from "../placed/crewMachines";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import { git, unpushedPast } from "../workspace/git";
import type { WorkspaceService } from "../workspace/workspaceService";

/**
 * The commit a task's working copy has checked out, read where it lives:
 * the version its crewmate committed, as a story reads it (INF-2490). A
 * crewmate that commits on another branch it checked out, and pushes that
 * to the task's branch where the project lives, leaves the task's own
 * branch behind, so a review or a proof read there judges a version nobody
 * built. Undefined where nothing answers, such as a computer on an older
 * contract, and the caller reads the task's branch.
 */
export async function checkedOutHead(
  options: {
    machines?: Pick<CrewMachines, "checkedOut">;
    workspace: Pick<WorkspaceService, "branchHead">;
  },
  record: TaskRecord,
): Promise<string | undefined> {
  if (record.deviceId) return (await options.machines?.checkedOut(record.id))?.head;
  if (!record.worktreeDir) return undefined;
  return (await options.workspace.branchHead(record.worktreeDir, "HEAD")) ?? undefined;
}

/** How many of a branch's unpushed commits the record keeps by id (`TaskDelivery.unpushed`). */
export const UNPUSHED_COMMITS_KEPT = UNPUSHED_LIMIT;

/**
 * The commits a task's working copy holds past `pushed`, by default the
 * version where the project lives (INF-7438), read with git where the
 * working copy lives: on this computer, or asked of the computer it runs
 * on (INF-8206). Undefined when nothing is ahead or the pushed version is
 * not in the working copy. Null when the computer there cannot say, as one
 * on an older contract, out of reach or failing the read cannot: the caller
 * keeps what it last read, since a home reading before its paired
 * connection is back would otherwise end a merge card's `tip` hold.
 * Undefined too while the task's checks follow another change it selected
 * (`checkTarget`): `headSha` is then that change's version, which the
 * task's own commits never push to, so a hold would never clear.
 * A copy this computer has no folder or checkout for answers `unread`,
 * undefined by default; a caller that must tell it from a copy with
 * nothing ahead passes null.
 */
export async function unpushedCommits(
  record: TaskRecord,
  pushed = record.delivery?.headSha,
  machines?: Pick<CrewMachines, "unpushed">,
  unread: null | undefined = undefined,
): Promise<NonNullable<TaskRecord["delivery"]>["unpushed"] | null> {
  if (record.delivery?.checkTarget || !pushed) return undefined;
  if (record.deviceId) {
    const asked = machines?.unpushed?.(record.id, pushed);
    const there = asked ? await asked.catch(() => null) : null;
    return there === null ? null : there && { pushed, ...there };
  }
  const dir = record.worktreeDir;
  if (!dir || !existsSync(dir)) return unread;
  const head = await git(dir, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]).catch(
    () => "",
  );
  if (!head) return unread;
  const ahead = await unpushedPast(dir, pushed, head);
  return ahead ? { pushed, ...ahead } : undefined;
}

/**
 * Saves a task's unpushed commits as the check watch reads them after each
 * turn (`TaskDelivery.unpushed`). A read the computer there cannot answer
 * saves nothing, so the reading a merge card's `tip` hold stands on outlasts
 * a paired computer out of reach for a moment (INF-8206).
 */
export async function recordUnpushed(
  tasks: Pick<TaskService, "get" | "delivery">,
  taskId: string,
  machines?: Pick<CrewMachines, "unpushed">,
): Promise<void> {
  const record = tasks.get(taskId);
  if (!record || TaskService.isClosed(record)) return;
  const unpushed = await unpushedCommits(record, undefined, machines);
  if (unpushed === null || (!unpushed && !record.delivery?.unpushed)) return;
  tasks.delivery.recordChangeEvidence(taskId, { unpushed });
}

/**
 * Saves a local-only task's committed tip as the check watch reads it after
 * each turn (`TaskDelivery.localTip`, #483), read where the working copy
 * lives as a story reads it. Written only when the tip moved, so `at` is
 * when the tip was first read at that commit. A working copy that cannot
 * answer saves nothing, so the last reading stands.
 */
export async function recordLocalTip(
  options: {
    tasks: Pick<TaskService, "get" | "delivery">;
    machines?: Pick<CrewMachines, "checkedOut">;
    workspace: Pick<WorkspaceService, "branchHead">;
  },
  taskId: string,
  now: number,
): Promise<void> {
  const record = options.tasks.get(taskId);
  if (!record || TaskService.isClosed(record)) return;
  const head = await checkedOutHead(options, record);
  if (!head || record.delivery?.localTip?.head === head) return;
  options.tasks.delivery.recordChangeEvidence(taskId, { localTip: { head, at: now } });
}

/**
 * The branch a task's working copy has checked out where it lives, when
 * that is not the task's own: the branch its crewmate committed on, as a
 * story follows it (INF-2490). A successor handed the task's own branch
 * then starts from work nobody built. Undefined on the task's own branch,
 * on a detached checkout, or where nothing answers, as a computer on an
 * older contract does: the caller hands on the task's own branch, as a
 * story does then.
 */
export async function otherCheckedOutBranch(
  options: { machines?: Pick<CrewMachines, "checkedOut"> },
  record: TaskRecord,
): Promise<string | undefined> {
  const dir = record.worktreeDir;
  const branch = record.deviceId
    ? (await options.machines?.checkedOut(record.id))?.branch
    : dir && existsSync(dir)
      ? await git(dir, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(() => undefined)
      : undefined;
  return branch && branch !== record.branch ? branch : undefined;
}

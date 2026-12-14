import { existsSync } from "node:fs";
import type { TaskRecord } from "../storage/taskRecords";
import { git, gitFailure } from "../workspace/git";
import type { TaskWorkspace, WorkspaceService } from "../workspace/workspaceService";
import { type ComputerCopiesSide, checkKeptFile, copyShapeOf, refuseUnkeptWork } from "./copies";

/**
 * Finds a task's working copy at the home: its record's, while it runs
 * here, a branch with no folder of its own included; else the folder of
 * that name no record explains, read from git itself
 * (`WorkspaceService.workspaceAt`). A task on another computer has its copy
 * there, so here it has one only as a leftover.
 */
export function recordedCopy(
  tasks: { get: (taskId: string) => TaskRecord | undefined },
  workspace: Pick<WorkspaceService, "workspaceAt">,
): (taskId: string) => Promise<TaskWorkspace | null> {
  return async (taskId) => {
    const record = tasks.get(taskId);
    if (record && (record.worktreeDir || record.branch) && !record.deviceId)
      return {
        taskId,
        cwd: record.worktreeDir,
        branch: record.branch,
        repoDir: record.repoDir,
      };
    return workspace.workspaceAt(taskId);
  };
}

/** What the home's side reads and changes of its own working copies. */
export type HomeCopiesWorkspace = Pick<
  WorkspaceService,
  "listWorktreeDirs" | "taskWorkStatus" | "keepUnlandedWork" | "removeTaskWorktree"
>;

/**
 * The home's own working copies through the computer port (`./copies.ts`):
 * read and changed in place, so its kept work is already where the home
 * keeps it and taking it is nothing to do. `workspaceOf` finds a task's
 * copy: its record's, or the folder no record explains.
 */
export function homeCopies(
  workspace: HomeCopiesWorkspace,
  workspaceOf: (taskId: string) => Promise<TaskWorkspace | null>,
  closed: (taskId: string) => boolean = () => false,
): ComputerCopiesSide {
  const copy = async (taskId: string) => {
    const found = await workspaceOf(taskId);
    if (!found) throw new Error("The task has no working copy here.");
    return found;
  };
  const status: ComputerCopiesSide["status"] = async (taskId) => {
    const found = await workspaceOf(taskId);
    if (found?.cwd && existsSync(found.cwd))
      return {
        present: true,
        folder: found.cwd,
        ...(await workspace.taskWorkStatus(found, { strict: true })),
      };
    // A task branch with no folder, as a removal cut short leaves one.
    if (!found?.branch || !(await branchThere(found.repoDir, found.branch)))
      return { present: false };
    return {
      present: true,
      folder: null,
      leftoverBranch: found.branch,
      ...(await workspace.taskWorkStatus(found)),
    };
  };
  return {
    list: async () => workspace.listWorktreeDirs(),
    status,
    shape: (taskId) => copyShapeOf(taskId, { status, closed }),
    keep: async (taskId, options) => {
      const found = await copy(taskId);
      try {
        return await workspace.keepUnlandedWork(found, options);
      } catch (caught) {
        throw new Error(gitFailure(caught));
      }
    },
    take: async () => {},
    retire: async (taskId, kept) => {
      const found = await copy(taskId);
      // A folder already gone holds no edits, and its branch is still read;
      // one on disk must read whole, or nothing proves it holds no work.
      refuseUnkeptWork(
        await workspace.taskWorkStatus(found, {
          strict: Boolean(found.cwd) && existsSync(found.cwd),
          kept,
        }),
      );
      await removeCopy(workspace, found);
    },
    discard: async (taskId) => removeCopy(workspace, await copy(taskId)),
    checkFiles: async (taskId, files) => {
      const found = await workspaceOf(taskId);
      const root = found?.cwd && existsSync(found.cwd) ? found.cwd : undefined;
      return files.map((file) => checkKeptFile(file, root));
    },
  };
}

/**
 * The folder and its task branch go; a leftover branch has no folder, and
 * `removeTaskWorktree` leaves a copy with none alone (it may be a task
 * that works in its project's own folder), so its branch goes here.
 */
async function removeCopy(
  workspace: Pick<WorkspaceService, "removeTaskWorktree">,
  found: TaskWorkspace,
): Promise<void> {
  if (found.cwd) {
    await workspace.removeTaskWorktree(found);
    return;
  }
  if (found.branch && (await branchThere(found.repoDir, found.branch))) {
    // A folder removed without git leaves its bookkeeping, which holds the branch.
    await git(found.repoDir, ["worktree", "prune"]);
    await git(found.repoDir, ["branch", "-D", found.branch]);
  }
}

async function branchThere(repoDir: string, branch: string): Promise<boolean> {
  if (!repoDir || !existsSync(repoDir)) return false;
  try {
    await git(repoDir, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

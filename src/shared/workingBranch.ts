import { z } from "zod";

/**
 * A git branch name this setting may store: one path, no spaces, no
 * revision markers, and no leading dash. Empty is not a name; the patch
 * sends null to clear the setting.
 */
export function isWorkingBranchName(name: string): boolean {
  if (name.length < 1 || name.length > 250) return false;
  if (name.startsWith("-") || name.startsWith("/") || name.endsWith("/") || name.endsWith("."))
    return false;
  if (name.includes("..") || name.includes("@{") || name.includes("//") || name.includes("\\"))
    return false;
  return /^[\p{L}\p{N}._/-]+$/u.test(name);
}

export const workingBranchSchema = z.string().trim().min(1).max(250).refine(isWorkingBranchName, {
  // i18n-exempt: a tool answer, not shown in the window
  message: "Not a branch name.",
});

/**
 * The branch work goes into, reading the host default only when the setting
 * is empty. A failed host read must not stop a project that already named one.
 */
export async function resolvedWorkBranch(
  workingBranch: string | null | undefined,
  hostDefault: () => Promise<string>,
): Promise<string> {
  const name = workingBranch?.trim();
  if (name) return name;
  return hostDefault();
}

/** A task as the resolver reads it: only the branch the first mate wrote for it. */
export type IntoTask = { shape?: { into?: string } | null } | null | undefined;
/** A project as the resolver reads it: its working branch, the team's file already over the person's setting. */
export type WorkingBranchProject = { workingBranch?: string | null } | null | undefined;

/**
 * The branch a task's work goes into, by name, before the host's default:
 * the task's own `into`, else its project's working branch. Undefined
 * leaves the host's default branch. Every reader that means "the branch
 * work goes into" for a task asks this one rule (docs/forge.md, "A task's
 * own branch").
 */
export function branchWorkGoesInto(
  task: IntoTask,
  project: WorkingBranchProject,
): string | undefined {
  return task?.shape?.into?.trim() || project?.workingBranch?.trim() || undefined;
}

/** `branchWorkGoesInto`, reading the host's default only when neither names a branch. */
export function taskWorkBranch(
  task: IntoTask,
  project: WorkingBranchProject,
  hostDefault: () => Promise<string>,
): Promise<string> {
  return resolvedWorkBranch(branchWorkGoesInto(task, project), hostDefault);
}

/**
 * Whether a task's change goes into a branch other than its project's
 * working branch: it then opens its own pull request and merges alone at
 * the captain's click, on a batched project too. The tool call keeps no
 * `into` equal to the project's branch, so a set `into` differs from the
 * host's default branch when the project names none.
 */
export function goesIntoOwnBranch(task: IntoTask, project: WorkingBranchProject): boolean {
  const into = task?.shape?.into?.trim();
  return !!into && into !== project?.workingBranch?.trim();
}

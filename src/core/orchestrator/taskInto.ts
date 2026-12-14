import { BATCH_BRANCH_PREFIX } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { isWorkingBranchName } from "@shared/workingBranch";
import type { IntoChecker } from "../pi/crewTools";
import { branchWhereProjectLives } from "../workspace/branchWhereProjectLives";
import { defaultBranchName } from "../workspace/changeReading";

// i18n-exempt: served to the first mate's tool, never shown to a person
export const INTO_PERSONAL_REFUSAL =
  "into does not apply to the personal workspace, which builds in place on no branch of its own. Leave into out.";

/** What the tool call keeps of an `into` the first mate wrote, or why it refuses it. */
export type IntoCheck = { refused: string } | { into?: string; note?: string };

/**
 * Checks the branch a task starts from and its change goes into, as the
 * first mate wrote it on create_task, spawn_crewmate or update_task
 * (docs/forge.md, "A task's own branch"). It refuses a task with no project
 * or on the personal workspace, a name git takes as no branch, one under
 * the app's batch branches, the task's own branch, and a branch that is not
 * where the project lives. A branch that is already the project's own is
 * kept as nothing, so the task follows its project and still batches. An
 * empty name clears it.
 */
export async function checkTaskInto(input: {
  into: string;
  repo: RepoView | undefined;
  /** The task's own branch, as written or as it already is, when it has one. */
  ownBranches?: readonly (string | undefined)[];
  /** The host's default branch of a project with no working branch; defaults to the folder's read. */
  hostDefault?: (path: string) => Promise<string>;
}): Promise<IntoCheck> {
  const into = input.into.trim();
  if (!into) return {};
  const repo = input.repo;
  if (!repo)
    return {
      // i18n-exempt: served to the first mate's tool, never shown to a person
      refused: `into needs a project: a task with none has no branch where a project lives to start from. Pass repo_id, or leave into out.`,
    };
  if (repo.kind === "personal") return { refused: INTO_PERSONAL_REFUSAL };
  if (!isWorkingBranchName(into))
    // i18n-exempt: served to the first mate's tool, never shown to a person
    return { refused: `into "${into}" is not a branch name git takes.` };
  if (into.startsWith(BATCH_BRANCH_PREFIX))
    return {
      // i18n-exempt: served to the first mate's tool, never shown to a person
      refused: `into "${into}" starts with ${BATCH_BRANCH_PREFIX}, which the app keeps for its batches; work never goes into one.`,
    };
  const own = input.ownBranches?.map((name) => name?.trim()).filter(Boolean) ?? [];
  if (own.includes(into))
    return {
      // i18n-exempt: served to the first mate's tool, never shown to a person
      refused: `into "${into}" is this task's own branch, where its change is made; name the branch its change goes into.`,
    };
  const found = await branchWhereProjectLives(repo.path, into).catch(() => false);
  if (!found)
    return {
      // i18n-exempt: served to the first mate's tool, never shown to a person
      refused: `into "${into}" is not a branch where ${repo.name} lives. Name a branch that is there, or leave into out to use the project's own.`,
    };
  const project =
    repo.workingBranch?.trim() ||
    (await (input.hostDefault ?? defaultBranchName)(repo.path).catch(() => undefined));
  if (project === into)
    return {
      // i18n-exempt: served to the first mate's tool, never shown to a person
      note: `${into} is already ${repo.name}'s branch, so the task follows its project and nothing was kept for into.`,
    };
  return { into };
}

/**
 * The tool calls' own-branch check: it finds the task's project - the task
 * an edit changes, the project named on the call, else the named parent's -
 * and checks `into` there.
 */
export function intoChecker(deps: {
  repos: { get(id: string): RepoView | undefined };
  tasks: {
    resolve(
      ref: string,
    ):
      | { repoId: string | null; branch?: string | null; shape?: { branch?: string } | null }
      | undefined;
  };
}): IntoChecker {
  return async (input) => {
    const record = input.task ? deps.tasks.resolve(input.task) : undefined;
    const parent = !record && input.parent ? deps.tasks.resolve(input.parent) : undefined;
    const repoId = record ? record.repoId : (input.repoId ?? parent?.repoId ?? null);
    return checkTaskInto({
      into: input.into,
      repo: repoId ? deps.repos.get(repoId) : undefined,
      ownBranches: [input.branch, record?.shape?.branch, record?.branch ?? undefined],
    });
  };
}

/**
 * The brief's line for a task with its own branch (docs/forge.md, "A task's
 * own branch"): where it started, what it is brought up to date with and
 * what its change is offered onto. A change going into a branch other than
 * the project's own also hears that it ships alone.
 */
export function renderIntoLine(input: { into: string; alone: boolean }): string {
  // i18n-exempt: served to the crewmate in its brief, stays English
  return `Your work goes into \`${input.into}\`, the branch set for this task: your working copy started there, bring your branch up to date with it, and offer your change onto it, never onto the project's own branch.${input.alone ? " Your change opens its own pull request onto it and merges alone at the captain's click, never in a batch." : ""}`;
}

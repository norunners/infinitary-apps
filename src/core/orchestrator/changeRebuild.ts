import { existsSync } from "node:fs";
import { basename, dirname } from "node:path";
import type { RebuildDeclaration } from "@shared/checkRepair";
import { deliveryForRecord, opensPullRequest, type RepoView } from "@shared/repos";
import { branchWorkGoesInto } from "@shared/workingBranch";
import { appTool } from "../axi/appToolWords";
import type { Forge } from "../forge";
import type { TaskRecord } from "../storage/taskRecords";
import { adoptTaskBranch } from "../workspace/adoptTaskBranch";
import { defaultBranchName, resolveCommit } from "../workspace/changeReading";
import { git } from "../workspace/git";
import { landingBranch } from "../workspace/localLand";
import { branchNameRefusal } from "../workspace/taskBranches";
import { currentCarefulApproval } from "./carefulRepair";
import { type ChangeContext, numberLabel } from "./changeContext";
import { checkedOutBranch } from "./changePublication";
import { standingAuthorization } from "./mergeAuthorization";
import { approvalOwner, type MergeIssuer } from "./mergeIssuerWords";

// i18n-exempt: every answer below is served to the crewmate in check_change's answer, never shown to a person
export const REBUILD_WORDS = {
  beside: (fields: readonly string[]) =>
    `Rebuild declaration refused: send rebuild on its own, not beside ${fields.join(", ")}. Nothing moved.`,
  same: (branch: string) =>
    `Rebuild declaration refused: ${branch} is already this task's change. Nothing moved.`,
  notCheckedOut: (branch: string, checkedOut: string | undefined) =>
    `Rebuild declaration refused: the working copy has ${checkedOut ? checkedOut : "no branch"} checked out, not ${branch}. Only the branch the working copy has checked out can become the task's change: check out ${branch}, then declare again. Nothing moved.`,
  workGoesInto: (branch: string) =>
    `Rebuild declaration refused: ${branch} is the branch this task's work goes into, never its change. Make a branch of your own for the rebuild, then declare it. Nothing moved.`,
  another: (branch: string) =>
    `Rebuild declaration refused: ${branch} is another task's branch. Make a branch of your own for the rebuild, then declare it. Nothing moved.`,
  selected: (own: string) =>
    `Rebuild declaration refused: another pull request is this task's current change. Make the task's own change current with ${appTool("check_change")} change first, then declare the rebuild. ${own} stays the task's own branch until then. Nothing moved.`,
  ownRequest: (label: string, branch: string) =>
    `Rebuild declaration refused: ${label} is open for the task's branch ${branch}, and a pull request keeps its branch. Push the rebuilt work to ${branch} instead, for example with git push --force-with-lease origin HEAD:${branch}. Nothing moved.`,
  changed:
    "Rebuild declaration refused: the task's record changed while the declaration was read. Read the task's change with check_change, then declare again. Nothing moved.",
  bindings: (branch: string, why: string) =>
    `Rebuild declaration refused: the task's working copy could not take ${branch} as the task's branch: ${why} Nothing moved.`,
  /** Replaces a refusal's closing "Nothing moved." when the working copy's marks could not go back. */
  notRestored: (own: string, branch: string, why: string) =>
    `The task's record still names ${own}, but its working copy could not put the task's mark and remote back on ${own} from ${branch}: ${why} Until they are back, that working copy reads ${branch} as the task's branch: declare the rebuild again once the working copy can be reached, or report this to the first mate.`,
  approved: (branch: string, issuer: MergeIssuer | undefined) =>
    `Rebuild declaration refused: ${approvalOwner(issuer)} merge approval stands on ${branch}, and the move would leave it naming a branch that is no longer the task's. Deliver the approved version, or report the rebuild to the first mate, who can end the approval. Nothing moved.`,
  moved: (from: string, head: string | undefined, to: string) =>
    `Moved this task's change from ${from} to ${to}. ${from} is not deleted${head ? `, and its tip ${head.slice(0, 12)} is kept on the task's record` : ""}. Readings, the merge card, the batch and the review now follow ${to}; its reading follows.`,
  /** A task whose work merges locally: no reading follows, and its story is prepared for the new branch. */
  movedLocal: (from: string, head: string | undefined, to: string) =>
    `Moved this task's change from ${from} to ${to}. ${from} is not deleted${head ? `, and its tip ${head.slice(0, 12)} is kept on the task's record` : ""}. This task merges locally: its merge card, its local merge and the review now follow ${to}. Prepare its story for ${to} with ${appTool("prepare_change")} if it has none yet, then show its merge card.`,
  /** A task whose work merges locally, whose project folder is gone. */
  folderGone:
    "Rebuild declaration refused: the task's project folder is gone, so the branch its local merge lands in cannot be read. Nothing moved.",
  timeline: (from: string, head: string | undefined, to: string) =>
    `The builder rebuilt the work on ${to}, which is now this task's change; ${from}${head ? ` (at ${head.slice(0, 7)})` : ""} is kept.`,
  /** The reading's own line, when the working copy has another branch checked out than the one it read. */
  elsewhere: (checkedOut: string, own: string) =>
    `Note: the working copy has ${checkedOut} checked out, but this reading is of the task's change, ${own}. If you rebuilt this task's work on ${checkedOut}, declare it with ${appTool("check_change")} rebuild, which makes it the task's change; a branch you only checked out to deliver someone else's change needs nothing.`,
} as const;

/**
 * The builder's rebuild declaration (docs/forge.md, "A rebuild on a new
 * branch"): the branch its working copy has checked out becomes the task's
 * own branch. Answers the refusal in words, or the moved line. The task
 * record moves, and so do the repository's mark and the task's own remote
 * where the working copy lives; no branch is pushed, renamed or deleted.
 */
export async function declareRebuild(
  context: ChangeContext,
  taskId: string,
  declaration: RebuildDeclaration,
): Promise<{ refused: string } | { moved: string; local: boolean }> {
  const options = context.options;
  const branch = declaration.branch.trim();
  const located = rebuildPlace(context, taskId);
  if ("said" in located) return { refused: located.said };
  const { record: read, repo } = located;
  const own = read.branch;
  const named = branchNameRefusal(branch);
  // i18n-exempt: served to the crewmate in check_change's answer, never shown to a person
  if (named) return { refused: `Rebuild declaration refused: ${named} Nothing moved.` };
  if (branch === own) return { refused: REBUILD_WORDS.same(branch) };
  // Every read that waits comes first, so the guards below and the writes
  // after them see one record: an approval or a claim recorded meanwhile refuses.
  const checkedOut = await checkedOutBranch(options, read).catch(() => undefined);
  const landing = located.forge
    ? [await located.forge.defaultBranch().catch(() => undefined)]
    : await localLanding(located.dir, read, repo);
  const openOwn = located.forge
    ? await located.forge.changeFor(own).then(
        (change) => change?.number,
        () => "unread" as const,
      )
    : undefined;
  // The old tip as the project holds it, else the last one a reading saw.
  const formerHead =
    (located.forge
      ? await located.forge.branchHead?.(own).catch(() => undefined)
      : await resolveCommit(located.dir, `refs/heads/${own}`)) ?? read.delivery?.headSha;
  const refusal = (): string | undefined => {
    const record = options.tasks.get(read.id);
    if (!record || record.branch !== own) return REBUILD_WORDS.changed;
    if (record.delivery?.checkTarget) return REBUILD_WORDS.selected(own);
    if (checkedOut !== branch) return REBUILD_WORDS.notCheckedOut(branch, checkedOut);
    // The branches the host keeps tasks from writing to, as it does the default branch.
    const kept = new Set(
      [
        ...landing,
        repo && branchWorkGoesInto(record, repo),
        repo?.workingBranch?.trim(),
        ...options.tasks
          .listLive()
          .filter((task) => task.repoId === record.repoId)
          .map((task) => task.shape?.into?.trim()),
      ].filter(Boolean),
    );
    if (kept.has(branch)) return REBUILD_WORDS.workGoesInto(branch);
    if (options.tasks.starts.branchSavedByAnother(record.repoId, branch, record.id))
      return REBUILD_WORDS.another(branch);
    // A pull request closed without merging leaves its number on the
    // record; only one still open keeps the branch. Work that merges locally has none.
    const ownRequest =
      openOwn === "unread"
        ? (options.tasks.changeFor(record.id)?.handle?.number ?? record.delivery?.prNumber)
        : openOwn;
    if (located.forge && ownRequest !== undefined)
      return REBUILD_WORDS.ownRequest(numberLabel(located.forge, ownRequest), own);
    const approval = standingAuthorization(record.delivery);
    if (approval || currentCarefulApproval(record))
      return REBUILD_WORDS.approved(own, approval?.issuer);
    return undefined;
  };
  const before = refusal();
  if (before) return { refused: before };
  const adopt = (from: string, to: string, restore = false) =>
    read.deviceId
      ? (options.adoptBranch?.(read.id, from, to, restore) ??
        Promise.reject(new Error("This app cannot reach the task's working copy there.")))
      : localAdopt(read, from, to, restore);
  // The repository's marks go back to the branch the record still names,
  // after a move refused partway or a refusal that arrived during it; an
  // undo that fails is named in place of "Nothing moved.".
  const undone = async (refused: string): Promise<{ refused: string }> => {
    const failed = await adopt(branch, own, true).then(
      () => undefined,
      (caught: unknown) => (caught instanceof Error ? caught.message : String(caught)),
    );
    return {
      refused: failed
        ? `${refused.replace(/ Nothing moved\.$/, "")} ${REBUILD_WORDS.notRestored(own, branch, failed)}`
        : refused,
    };
  };
  try {
    await adopt(own, branch);
  } catch (caught) {
    return undone(
      REBUILD_WORDS.bindings(branch, caught instanceof Error ? caught.message : String(caught)),
    );
  }
  const after = refusal();
  if (after) return undone(after);
  options.tasks.delivery.moveOwnBranch(read.id, {
    to: branch,
    ...(formerHead ? { formerHead } : {}),
    text: REBUILD_WORDS.timeline(own, formerHead, branch),
  });
  return located.forge
    ? { moved: REBUILD_WORDS.moved(own, formerHead, branch), local: false }
    : { moved: REBUILD_WORDS.movedLocal(own, formerHead, branch), local: true };
}

/** Where a rebuild is read: the project's folder, and the forge where the project lives unless its work merges locally. */
type RebuildPlace = {
  record: TaskRecord;
  repo: RepoView | undefined;
  dir: string;
  forge?: Forge;
};

/**
 * A task whose delivery opens a pull request is read where the project lives
 * (`ChangeContext.locate`). One whose work merges locally opens none, which
 * `locate` refuses, so it is read in the project's folder alone, with no
 * forge or sign-in, as its story and its local merge are (#1119).
 */
function rebuildPlace(context: ChangeContext, taskId: string): { said: string } | RebuildPlace {
  const located = context.locate(taskId, "check", "own");
  if (!("said" in located)) return located;
  const record = context.options.tasks.get(taskId.trim());
  const repo = record?.repoId ? context.options.repos.get(record.repoId) : undefined;
  if (
    !record?.branch ||
    (record.repoId && !repo) ||
    opensPullRequest(deliveryForRecord(record, repo?.delivery, repo))
  )
    return located;
  const dir = repo?.path ?? record.repoDir;
  if (!dir || !existsSync(dir)) return { said: REBUILD_WORDS.folderGone };
  return { record, repo, dir };
}

/**
 * The branches a local merge of this task could land in, which no rebuild
 * takes: the one it lands in now (`landingBranch`) and the project's default
 * branch as git names it in the folder, the local stand-in for the host's.
 */
async function localLanding(
  dir: string,
  record: TaskRecord,
  repo: RepoView | undefined,
): Promise<(string | undefined)[]> {
  return [
    await landingBranch(dir, branchWorkGoesInto(record, repo)).catch(() => undefined),
    await defaultBranchName(dir).catch(() => undefined),
  ];
}

/** The task's working copy on this Mac: its repository's marks move (`adoptTaskBranch`). */
async function localAdopt(
  record: TaskRecord,
  from: string,
  to: string,
  restore: boolean,
): Promise<void> {
  const cwd = record.worktreeDir;
  if (!cwd) throw new Error("The task has no working copy here.");
  const common = await git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const repoDir = basename(common) === ".git" ? dirname(common) : common;
  await adoptTaskBranch({ repoDir, cwd, taskId: record.id, from, to, restore });
}

import * as m from "@shared/i18n/messages.generated";
import { defaultBranchName, resolveCommit } from "./changeReading";
import { git } from "./git";

/**
 * Lands `head` on the branch `into` of `repoDir` while the folder has
 * another branch checked out (INF-7250's finding 4), never touching the
 * folder's files: a fast-forward or a merge commit written with
 * `merge-tree` and `commit-tree`, and the branch moves only from `target`,
 * the commit read (`update-ref` with its old value), never forced. `check`
 * runs before each write, as the in-folder merge runs it. A conflict throws
 * the same words the in-folder merge does and moves nothing.
 */
export async function landBesideFolder(input: {
  repoDir: string;
  branch: string;
  into: string;
  target: string;
  head: string;
  message: string;
  check: () => void;
}): Promise<"fast-forward" | "merge"> {
  const { repoDir, branch, into, target, head } = input;
  // Moving a branch a working copy has checked out would leave that copy's
  // files behind its branch.
  const holder = await checkedOutAt(repoDir, into);
  if (holder)
    throw new Error(
      `${into} is checked out at ${holder}; switch that folder to another branch first.`,
    );
  const ref = `refs/heads/${into}`;
  // i18n-exempt: the reflog's line, read only through git.
  const reason = `infinitary: merge ${branch}`;
  input.check();
  if (await isAncestor(repoDir, target, head)) {
    await git(repoDir, ["update-ref", "-m", reason, ref, head, target]);
    return "fast-forward";
  }
  input.check();
  let tree: string;
  try {
    tree = await git(repoDir, [
      "merge-tree",
      "--write-tree",
      "--name-only",
      "--no-messages",
      target,
      head,
    ]);
  } catch (caught) {
    const failure = caught as { code?: unknown; stdout?: unknown };
    if (failure.code !== 1) throw caught;
    // On a conflict merge-tree prints the tree, then each conflicted path once.
    const paths = String(failure.stdout ?? "")
      .split("\n")
      .slice(1)
      .map((line) => line.trim())
      .filter(Boolean);
    throw new Error(
      `Merging ${branch} into ${into} hit a conflict; resolve it manually.${paths.length ? ` CONFLICT in ${paths.join(", ")}` : ""}`,
    );
  }
  const commit = await git(repoDir, [
    "commit-tree",
    tree.split("\n")[0] ?? "",
    "-p",
    target,
    "-p",
    head,
    "-m",
    input.message,
  ]);
  await git(repoDir, ["update-ref", "-m", reason, ref, commit, target]);
  return "merge";
}

/**
 * The branch a local merge lands in (`landTaskWork`): the working branch when
 * one is set, else the host default when it is a local branch here, else the
 * checked-out branch; empty on a detached HEAD with neither.
 */
export async function landingBranch(
  repoDir: string,
  workingBranch?: string | null,
): Promise<string> {
  const configured = workingBranch?.trim();
  if (configured) {
    if (!(await resolveCommit(repoDir, `refs/heads/${configured}`)))
      throw new Error(m.projectsWorkingBranchMissing({ branch: configured }));
    return configured;
  }
  const named = await defaultBranchName(repoDir);
  if (await resolveCommit(repoDir, `refs/heads/${named}`)) return named;
  return git(repoDir, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(() => "");
}

/**
 * The head of `branch` once it is in `into`, merged there by hand or by a
 * local merge; undefined while it is not, or when either cannot be read.
 */
export async function headLandedIn(
  repoDir: string,
  branch: string,
  into: string,
): Promise<string | undefined> {
  if (!into) return undefined;
  const ref = `refs/heads/${branch}^{commit}`;
  const head = await git(repoDir, ["rev-parse", "--verify", "--quiet", ref]).catch(() => "");
  return head && (await isAncestor(repoDir, head, `refs/heads/${into}`)) ? head : undefined;
}

/**
 * Refuses a merge into the folder's own checked-out branch while the folder
 * holds work the merge could lose: an edit to a tracked file, or an
 * untracked file where the branch adds a file - the same path, or a folder
 * and a file under one name (#1135). Every other untracked file stays where
 * it is, as git's own merge leaves it; an ignored one git may replace, so it
 * never refuses. The words keep the tracked-edit refusal's opening, which
 * the feed's plain line reads, and name the clashing files.
 */
export async function requireFolderTakesMerge(
  repoDir: string,
  base: string,
  head: string,
): Promise<void> {
  if (await git(repoDir, ["status", "--porcelain", "--untracked-files=no"]))
    throw new Error("The repository has uncommitted changes; commit or stash them first.");
  const untracked = await paths(repoDir, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (untracked.length === 0) return;
  const added = await paths(repoDir, [
    "diff",
    "--name-only",
    "--no-renames",
    "--diff-filter=A",
    "-z",
    base,
    head,
  ]);
  // A folder that ignores case, as macOS's does by default, cannot hold two
  // names that differ only in case, so git refuses the merge over either.
  const folded =
    (await git(repoDir, ["config", "--bool", "core.ignorecase"]).catch(() => "")) === "true";
  const key = (path: string) => (folded ? path.toLowerCase() : path);
  const adds = added.map(key);
  const clash = (path: string) =>
    adds.some((add) => add === path || add.startsWith(`${path}/`) || path.startsWith(`${add}/`));
  const inTheWay = untracked.filter((path) => clash(key(path)));
  if (inTheWay.length === 0) return;
  const named = inTheWay.slice(0, 5).join(", ");
  const more = Math.max(0, inTheWay.length - 5);
  throw new Error(
    `The repository has uncommitted changes: the merge would overwrite untracked ${named}${more ? ` and ${more} more` : ""}; move or commit them first.`,
  );
}

async function paths(repoDir: string, args: string[]): Promise<string[]> {
  return (await git(repoDir, args, { trim: false })).split("\0").filter(Boolean);
}

/**
 * The folder of a working copy of `repo` that has `branch` checked out, or
 * undefined when none does. The project's own folder counts too: it reaches
 * here only on another branch, so holding `branch` now means the person
 * switched it during the merge.
 */
async function checkedOutAt(repo: string, branch: string): Promise<string | undefined> {
  const list = await git(repo, ["worktree", "list", "--porcelain"]).catch(() => "");
  const held = `refs/heads/${branch}`;
  for (const entry of list.split("\n\n")) {
    const lines = entry.split("\n");
    const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
    if (path && lines.some((line) => line.startsWith("branch ") && line.slice(7) === held))
      return path;
  }
  return undefined;
}

async function isAncestor(repo: string, ancestor: string, descendant: string): Promise<boolean> {
  return git(repo, ["merge-base", "--is-ancestor", ancestor, descendant]).then(
    () => true,
    () => false,
  );
}

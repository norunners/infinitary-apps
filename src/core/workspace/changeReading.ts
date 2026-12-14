import { createHash } from "node:crypto";
import { generatedPaths, git, nearestAncestor } from "./git";

/**
 * The ref a review diff is measured from: the default branch read in place
 * of `origin`'s when one is named (`routedReviewBase`), else the branch work
 * goes into - the project's working branch when set, else the default
 * branch - as `origin` has it, else the local one.
 */
export async function reviewDiffBase(
  repoDir: string,
  defaultBranch?: string,
  workingBranch?: string | null,
): Promise<string> {
  if (defaultBranch) return defaultBranch;
  const name = workingBranch?.trim() || (await defaultBranchName(repoDir));
  const remote = `refs/remotes/origin/${name}`;
  return (await resolveCommit(repoDir, remote)) ? remote : `refs/heads/${name}`;
}

/** Where a change reading is measured from (`readChangeReading`). */
export type ChangeReadingBase = {
  /** The default branch read in place of `origin`'s (`routedReviewBase`). */
  defaultBranch?: string;
  /** The project's working branch, read in place of the default branch when set. */
  workingBranch?: string | null;
  /**
   * Recorded batch and practice versions the task's versions may be built
   * on (`readingBatchBases`): the nearest one the commit builds on is its
   * base, unless the default branch already carries it.
   */
  batchBases?: readonly string[];
  /**
   * Brings the default branch up to date from where the project lives. Run
   * only when its last-read tip is part of the commit, the one case where
   * newer commits of it could be counted as the change's own.
   */
  refresh?: () => Promise<void>;
};

/**
 * The change reading (INF-148, the captain's words: a passed review should
 * not start over only because main moved). The diff of the commit from its
 * own base - the nearest recorded batch or practice version it was rebuilt
 * on, else where it meets the default branch - with one line of context,
 * hunk positions and blob ids removed, and spaces kept exact. A line moved
 * beside the same neighbors still counts as the same change; an edit right
 * next to the change asks for a fresh review. Files the base's
 * `.gitattributes` marks `linguist-generated` are left out, their sources
 * kept, so a regenerated file alone never asks for one (INF-8988): the
 * base's marks, never the commit's own, which the reading itself counts.
 * Spawned through `git()`, which uses hostEnv.
 */
export async function readChangeReading(
  repoDir: string,
  headSha: string,
  from: ChangeReadingBase = {},
): Promise<string | null> {
  if (!(await resolveCommit(repoDir, headSha))) return null;
  let base: string;
  try {
    base = await changeReadingBase(repoDir, headSha, from);
  } catch {
    return null;
  }
  const options = [
    "--ignore-submodules=none",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--no-renames",
  ];
  let diff: string;
  let generated: Set<string>;
  try {
    const files = (
      await git(repoDir, ["diff", "--name-only", "-z", ...options, base, headSha], { trim: false })
    )
      .split("\0")
      .filter(Boolean);
    generated = await generatedPaths(repoDir, base, files);
    diff = await git(
      repoDir,
      [
        "diff",
        "-U1",
        ...options,
        "--binary",
        "--diff-algorithm=myers",
        "--src-prefix=a/",
        "--dst-prefix=b/",
        base,
        headSha,
        // Pathspecs read every name literally, whatever characters it holds.
        ...(generated.size
          ? ["--", ":(top)", ...[...generated].map((file) => `:(top,literal,exclude)${file}`)]
          : []),
      ],
      { trim: false },
    );
  } catch {
    return null;
  }
  return createHash("sha256").update(normalizeChangeDiff(diff)).digest("hex");
}

/**
 * The commit a reading measures from (`readChangeReading`): the nearest
 * recorded batch version the commit builds on, unless the default branch's
 * fork point already holds it; otherwise that fork point. The fork point is
 * read again after a refresh when the last-read tip is itself part of the
 * commit: the default branch only moves forward, so only then can it hold
 * newer commits the commit also holds.
 */
async function changeReadingBase(
  repoDir: string,
  headSha: string,
  from: ChangeReadingBase,
): Promise<string> {
  const ref = await reviewDiffBase(repoDir, from.defaultBranch, from.workingBranch);
  const forkOf = () => git(repoDir, ["merge-base", ref, headSha]);
  let fork = await forkOf();
  if (from.refresh && fork === (await resolveCommit(repoDir, ref))) {
    // A refresh that fails leaves the branch as last read.
    await from.refresh().catch(() => undefined);
    fork = await forkOf();
  }
  const batch = await nearestAncestor(repoDir, headSha, from.batchBases ?? []);
  return batch && !(await isAncestor(repoDir, batch, fork)) ? batch : fork;
}

/** Drop blob-id lines and reduce each hunk header to `@@`, leaving every other byte. */
export function normalizeChangeDiff(diff: string): string {
  return diff
    .split("\n")
    .filter((line) => !/^index [0-9a-f]+\.\.[0-9a-f]+/.test(line))
    .map((line) => (line.startsWith("@@ ") ? "@@" : line))
    .join("\n");
}

/**
 * The branch a new task starts from: `origin`'s declared default when git
 * knows it, else `main` or `master` where either exists, else whatever the
 * repository has checked out.
 */
export async function defaultBranchName(repo: string): Promise<string> {
  try {
    const head = await git(repo, [
      "symbolic-ref",
      "--quiet",
      "--short",
      "refs/remotes/origin/HEAD",
    ]);
    if (head.startsWith("origin/")) return head.slice("origin/".length);
  } catch {
    // origin/HEAD is only set by a clone; many repositories never have it.
  }
  for (const name of ["main", "master"]) {
    if (
      (await resolveCommit(repo, `refs/remotes/origin/${name}`)) ||
      (await resolveCommit(repo, `refs/heads/${name}`))
    ) {
      return name;
    }
  }
  try {
    return await git(repo, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  } catch {
    return "main";
  }
}

export async function resolveCommit(repo: string, ref: string): Promise<string | null> {
  try {
    return (await git(repo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])) || null;
  } catch {
    return null;
  }
}

export async function isAncestor(
  repo: string,
  ancestor: string,
  descendant: string,
): Promise<boolean> {
  try {
    await git(repo, ["merge-base", "--is-ancestor", ancestor, descendant]);
    return true;
  } catch {
    return false;
  }
}

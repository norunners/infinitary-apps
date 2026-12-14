import { SINCE_READ_COMMITS, SINCE_READ_PATHS, type SinceRead } from "@shared/work";
import { isAncestor, resolveCommit } from "./changeReading";
import { git } from "./git";

/**
 * The commit a task's branch stands at, or null when the branch is gone.
 * Host bookkeeping, not a gate: the reviewer's brief names the head an
 * independent reviewer reads (a review reads the builder's branch, which
 * may have no pull request yet), and a re-review counts a round only when
 * this moved.
 */
export async function readBranchHead(repoDir: string, branch: string): Promise<string | null> {
  try {
    const sha = await git(repoDir, ["rev-parse", "--verify", "--quiet", `${branch}^{commit}`]);
    return sha || null;
  } catch {
    return null;
  }
}

/**
 * The commits and paths from `from` to `to` (`SinceRead`), for a handoff
 * to a reviewer conversation that last read `from`; null when either
 * commit is not here. Rename detection stays off so both sides of a
 * rename are named, as the checklist names them.
 */
export async function readSince(
  repoDir: string,
  from: string,
  to: string,
): Promise<SinceRead | null> {
  const fromSha = await resolveCommit(repoDir, from);
  const toSha = await resolveCommit(repoDir, to);
  if (!fromSha || !toSha) return null;
  if (!(await isAncestor(repoDir, fromSha, toSha)))
    return {
      from: fromSha,
      ancestor: false,
      commits: [],
      commitCount: 0,
      paths: [],
      pathCount: 0,
    };
  const log = await git(repoDir, [
    "log",
    "--no-color",
    "--format=%H%x00%s",
    `${fromSha}..${toSha}`,
  ]);
  const commits = log
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [sha = "", subject = ""] = line.split("\0");
      return { sha, subject: subject.slice(0, 300) };
    });
  const diff = await git(
    repoDir,
    ["diff", "--ignore-submodules=none", "--no-renames", "--name-only", "-z", fromSha, toSha],
    { trim: false },
  );
  const paths = diff.split("\0").filter(Boolean);
  return {
    from: fromSha,
    ancestor: true,
    commits: commits.slice(0, SINCE_READ_COMMITS),
    commitCount: commits.length,
    paths: paths.slice(0, SINCE_READ_PATHS),
    pathCount: paths.length,
  };
}

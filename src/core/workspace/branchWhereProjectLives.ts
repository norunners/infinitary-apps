import { git, REMOTE_TIMEOUT_MS } from "./git";

/**
 * Whether `branch` is a branch where the project lives: on origin, asked
 * without prompting, or in the folder itself for a project kept only on
 * this computer. The project's working branch and a task's own branch are
 * both refused when this answers false.
 */
export async function branchWhereProjectLives(path: string, branch: string): Promise<boolean> {
  const remotes = await git(path, ["remote"]);
  if (remotes.split("\n").some((remote) => remote.trim() === "origin"))
    return (
      (await git(path, ["ls-remote", "--heads", "--", "origin", `refs/heads/${branch}`], {
        timeoutMs: REMOTE_TIMEOUT_MS,
        env: { GIT_TERMINAL_PROMPT: "0" },
      })) !== ""
    );
  return git(path, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]).then(
    () => true,
    () => false,
  );
}

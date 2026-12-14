import { execFileSync } from "node:child_process";
import { join } from "node:path";
import type { RepoView } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { ApiRoute } from "../forge/api";
import { guardApiWrite, MERGE_WRITE_REFUSAL } from "../forge/apiWriteGuard";
import { routeWorkingBranches } from "./protectedBranches";
import { checkTaskInto, INTO_PERSONAL_REFUSAL } from "./taskInto";

// Integration budget (docs/test-cohorts.md): real git, the slowest case under a second.
vi.setConfig({ testTimeout: 5_000 });

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { stdio: "pipe" })
    .toString()
    .trim();

/** A project cloned from an origin holding main, staging and hotfix. */
function project(workingBranch?: string): RepoView {
  const root = scratchDir("infinitary-task-into-");
  const bare = join(root, "origin.git");
  const folder = join(root, "meter");
  execFileSync("git", ["init", "--bare", "--initial-branch=main", bare], { stdio: "pipe" });
  execFileSync("git", ["clone", bare, folder], { stdio: "pipe" });
  git(folder, "config", "user.name", "Test");
  git(folder, "config", "user.email", "test@localhost");
  git(folder, "commit", "--allow-empty", "-m", "chore: start");
  for (const branch of ["main", "staging", "hotfix"])
    git(folder, "push", "origin", `HEAD:refs/heads/${branch}`);
  return {
    id: "repo-meter",
    name: "meter",
    path: folder,
    kind: "git",
    ...(workingBranch ? { workingBranch } : {}),
  } as unknown as RepoView;
}

// Part 2 of the working-branch plan: the first mate's create_task,
// spawn_crewmate and update_task refuse a branch missing where the project
// lives, one under infinitary-batch/, the task's own branch, and any branch on
// the personal workspace.
describe("checkTaskInto", () => {
  it("keeps a branch that is where the project lives", async () => {
    await expect(checkTaskInto({ into: " hotfix ", repo: project("staging") })).resolves.toEqual({
      into: "hotfix",
    });
  });

  it("refuses a branch that is not where the project lives", async () => {
    const answer = await checkTaskInto({ into: "release", repo: project("staging") });
    expect(answer).toEqual({ refused: expect.stringContaining('into "release" is not a branch') });
  });

  it("refuses a branch under infinitary-batch/, even where the project lives", async () => {
    const repo = project();
    git(repo.path, "push", "origin", "HEAD:refs/heads/infinitary-batch/x");
    const answer = await checkTaskInto({ into: "infinitary-batch/x", repo });
    expect(answer).toEqual({ refused: expect.stringContaining("keeps for its batches") });
  });

  it("refuses the task's own branch, even where the project lives", async () => {
    const repo = project();
    git(repo.path, "push", "origin", "HEAD:refs/heads/fm/task-ab12");
    const answer = await checkTaskInto({
      into: "fm/task-ab12",
      repo,
      ownBranches: ["fm/task-ab12"],
    });
    expect(answer).toEqual({ refused: expect.stringContaining("this task's own branch") });
  });

  it("refuses any branch on the personal workspace", async () => {
    const repo = { ...project(), kind: "personal" } as RepoView;
    await expect(checkTaskInto({ into: "hotfix", repo })).resolves.toEqual({
      refused: INTO_PERSONAL_REFUSAL,
    });
  });

  it("keeps nothing for the project's own branch and says so", async () => {
    const answer = await checkTaskInto({ into: "staging", repo: project("staging") });
    expect(answer).toEqual({ note: expect.stringContaining("staging is already meter's branch") });
    const onDefault = await checkTaskInto({ into: "main", repo: project() });
    expect(onDefault).toEqual({ note: expect.stringContaining("main is already meter's branch") });
  });
});

const route = (rest: string): ApiRoute => ({
  method: "DELETE",
  write: true,
  path: `/repos/examples/meter/${rest}`,
  rest,
  rerun: false,
  own: true,
});

// Part 2 of the working-branch plan: the write guard protects the branch an
// open task's work goes into.
describe("the write guard on a task's own branch", () => {
  it("refuses deleting the branch an open task of that project goes into", async () => {
    const protect = routeWorkingBranches(
      { list: () => [{ id: "repo-meter", origin: "https://github.com/examples/meter.git" }] },
      "/repos/examples/meter/git/refs/heads/hotfix",
      {
        listLive: () => [
          { repoId: "repo-meter", shape: { into: "hotfix" } },
          { repoId: "repo-other", shape: { into: "release" } },
        ],
      },
    );
    const write = (branch: string) =>
      guardApiWrite(
        "github",
        route(`git/refs/heads/${branch}`),
        undefined,
        () => Promise.resolve("main"),
        protect,
      );
    await expect(write("hotfix")).rejects.toMatchObject({
      failure: "refused",
      message: MERGE_WRITE_REFUSAL,
    });
    await expect(write("release")).resolves.toBeUndefined();
  });
});

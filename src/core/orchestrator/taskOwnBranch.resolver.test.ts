import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { deliveryForRecord } from "@shared/repos";
import { branchWorkGoesInto, taskWorkBranch } from "@shared/workingBranch";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { unclampedQos } from "../../../tests/helpers/unclampedQos";
import type { Forge } from "../forge/forge";
import { APP_GIT_EMAIL, APP_GIT_NAME } from "../workspace/git";
import { WorkspaceService } from "../workspace/workspaceService";
import { ChangeContext } from "./changeContext";
import { routeWorkingBranches } from "./protectedBranches";

vi.mock("../utilityQos", async (importOriginal) => unclampedQos(importOriginal));

// Integration budget (docs/test-cohorts.md): real git, the eight cases measured at 1.7 s.
vi.setConfig({ testTimeout: 10_000 });

const git = (dir: string, args: string[]) =>
  execFileSync(
    "git",
    ["-C", dir, "-c", `user.name=${APP_GIT_NAME}`, "-c", `user.email=${APP_GIT_EMAIL}`, ...args],
    { encoding: "utf8" },
  ).trim();

/** A project whose host default is `hostDefault`, with a distinct commit on each other branch. */
function repository(hostDefault: string): { dir: string; tips: Map<string, string> } {
  const dir = scratchDir(`task-branch-${hostDefault}-`);
  git(dir, ["init", "-q", "-b", hostDefault]);
  git(dir, ["commit", "-q", "--allow-empty", "-m", hostDefault]);
  const tips = new Map([[hostDefault, git(dir, ["rev-parse", "HEAD"])]]);
  for (const branch of ["staging", "hotfix"]) {
    git(dir, ["checkout", "-q", "-b", branch, hostDefault]);
    git(dir, ["commit", "-q", "--allow-empty", "-m", branch]);
    tips.set(branch, git(dir, ["rev-parse", "HEAD"]));
  }
  git(dir, ["checkout", "-q", hostDefault]);
  return { dir, tips };
}

/**
 * Formal verification, bounded check (part 2 of the working-branch plan):
 * for every set or unset combination of the task's branch and the project
 * setting's, under two host defaults, each reader below resolves the same
 * branch, the first one set winning in that order. The project file's
 * branch is part 3's reader and is not covered here.
 */
describe("one branch for every reader", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("names the first one set of task, setting and host default at each reader", async () => {
    vi.stubEnv("HOME", scratchDir("task-branch-home-"));
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    const repos = new Map(["main", "trunk"].map((name) => [name, repository(name)]));
    const cases: string[] = [];
    for (const hostDefault of ["main", "trunk"])
      for (const into of [undefined, "hotfix"])
        for (const setting of [undefined, "staging"]) {
          const expected = [into, setting, hostDefault].find(Boolean) as string;
          const fromProject = [setting, hostDefault].find(Boolean) as string;
          const label = `task ${into ?? "-"} setting ${setting ?? "-"} host ${hostDefault}`;
          const { dir, tips } = repos.get(hostDefault) as {
            dir: string;
            tips: Map<string, string>;
          };
          const task = { repoId: "repo-meter", shape: into ? { into } : null };
          const project = {
            id: "repo-meter",
            origin: "https://github.com/acme/meter.git",
            ...(setting ? { workingBranch: setting } : {}),
          };
          const forge = { defaultBranch: async () => hostDefault } as unknown as Forge;

          // The shared resolver every reader calls.
          expect(await taskWorkBranch(task, project, forge.defaultBranch), label).toBe(expected);
          // Where a change is offered onto and its range is measured from.
          expect(
            await ChangeContext.prototype.workBranch.call(undefined, project, forge, task),
            label,
          ).toBe(expected);
          // Where the task's working copy starts, read by its id as the app wires it.
          const root = scratchDir("task-branch-copies-");
          const workspace = new WorkspaceService(
            {
              worktreesDir: join(root, "worktrees"),
              worktreeTrashDir: join(root, "trash"),
              worktreePoolDir: join(root, "pool"),
              defaultWorkspaceDir: join(root, "default"),
            },
            {
              pool: false,
              workingBranch: (_repo, taskId) =>
                branchWorkGoesInto(taskId === "task01" ? task : undefined, project),
            },
          );
          const copy = await workspace.createTaskWorktree("task01", dir);
          expect(git(copy.cwd, ["rev-parse", "HEAD"]), label).toBe(tips.get(expected));
          await workspace.removeTaskWorktree(copy);
          // Where its review, counted lines and change reading measure from.
          expect(await workspace.taskReviewBase(dir, "task01", false), label).toBe(
            expected === fromProject ? undefined : `refs/heads/${expected}`,
          );
          // Whether it opens its own pull request on a batched project.
          expect(deliveryForRecord(task, "queue-pr", project), label).toBe(
            expected === fromProject ? "queue-pr" : "direct-pr",
          );
          // The write guard protects it; the host default has a guard of its own.
          const protectedNames = await routeWorkingBranches(
            { list: () => [project] },
            `/repos/acme/meter/git/refs/heads/${expected}`,
            { listLive: () => [task] },
          )();
          expect(protectedNames.includes(expected), label).toBe(expected !== hostDefault);
          cases.push(label);
        }
    expect(cases).toHaveLength(8);
  });
});

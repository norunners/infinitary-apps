import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import {
  FakeForge,
  insertDirectPrTask,
  insertTask,
  setup,
} from "../../../tests/helpers/prCiHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { TaskService } from "../tasks/taskService";
import { RepoRegistry } from "../workspace/repoRegistry";
import { seedProject } from "../workspace/seedProject";
import { WorkspaceService } from "../workspace/workspaceService";
import type { ChangeChecks } from "./changeChecks";
import { ChangeContext, type ChangeDeliveryOptions } from "./changeContext";
import { ChangeMerge, type MergeGuard } from "./changeMerge";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): real git, the slowest case under a second.
vi.setConfig({ testTimeout: 5_000 });

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { stdio: "pipe" })
    .toString()
    .trim();

// Part 2 of the working-branch plan: a task names the branch its work goes
// into, and a change going into a branch other than the project's own opens
// its own pull request onto it and merges alone, on a batched project too.
describe("a task's own branch", () => {
  it("opens its own pull request onto the task's branch on a batched project", async () => {
    const forge = new FakeForge();
    forge.change = null;
    forge.defaultBranch = async () => {
      throw new Error("the host default was read");
    };
    const { tasks, repos, service } = setup({ forge });
    await insertDirectPrTask(tasks, repos, { shape: { kind: "implement", into: "hotfix" } });
    const record = tasks.get("ab12cd34");
    if (!record?.repoId) throw new Error("the task has no project");
    repos.configure(record.repoId, { origin: "https://github.com/acme/meter.git" });
    repos.configure(record.repoId, { delivery: "queue-pr", workingBranch: "staging" });
    expect(
      await service.publication.open("ab12cd34", { title: "fix: ship it", body: "why" }),
    ).toContain("Opened pull request #42");
    expect(forge.bases).toEqual(["hotfix"]);
  });

  it("leaves a commit only on the task's branch out of the change's range", async () => {
    const root = scratchDir("infinitary-task-own-branch-range-");
    const bare = join(root, "elsewhere.git");
    const folder = join(root, "folder");
    execFileSync("git", ["init", "--bare", "--initial-branch=main", bare], { stdio: "pipe" });
    execFileSync("git", ["clone", bare, folder], { stdio: "pipe" });
    git(folder, "config", "user.name", "Test");
    git(folder, "config", "user.email", "test@localhost");
    const commit = (message: string) => git(folder, "commit", "--allow-empty", "-m", message);
    commit("chore: start");
    git(folder, "push", "origin", "HEAD:refs/heads/main");
    git(folder, "push", "origin", "HEAD:refs/heads/staging");
    git(folder, "checkout", "-b", "hotfix");
    commit("teammate wrote this on hotfix");
    git(folder, "push", "origin", "HEAD:refs/heads/hotfix");
    git(folder, "checkout", "-b", "fm/task-range");
    commit("fix: the work");
    git(folder, "push", "origin", "HEAD:refs/heads/fm/task-range");

    const own = new FakeForge();
    const there = new FakeForge();
    there.change = null;
    there.defaultBranch = async () => {
      throw new Error("the host default was read");
    };
    const { tasks, repos, service } = setup({
      forge: own,
      realRange: true,
      forgeFor: (repo) => (repo?.origin?.includes("elsewhere") ? there : own),
    });
    await insertDirectPrTask(tasks, repos, { shape: { kind: "implement", into: "hotfix" } });
    const record = tasks.get("ab12cd34");
    if (!record?.repoId) throw new Error("the task has no project");
    repos.configure(record.repoId, { origin: bare, workingBranch: "staging" });
    git(record.repoDir, "remote", "add", "origin", bare);
    git(record.repoDir, "fetch", "origin", "fm/task-range:fm/task-range");

    const opened = await service.publication.open("ab12cd34", {
      title: "fix: the work",
      body: "why",
      branch: "fm/task-range",
    });
    expect(opened).toContain("Opened");
    expect(opened).not.toContain("teammate wrote this on hotfix");
    expect(there.bases).toEqual(["hotfix"]);
  });
});

describe("merging a change that goes into its task's own branch", () => {
  const HEAD = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";

  async function merged(into?: string) {
    const db = freshDatabase();
    const tasks = new TaskService({ db, strict: true });
    const root = scratchDir("infinitary-task-own-branch-merge-");
    const repos = new RepoRegistry(db, join(root, "fleet"));
    seedProject(db, {
      id: "repo-meter",
      name: "meter",
      path: root,
      origin: "https://github.com/acme/meter.git",
      delivery: "queue-pr",
    });
    repos.configure("repo-meter", { workingBranch: "staging" });
    insertTask(tasks, {
      id: "task01",
      repoId: "repo-meter",
      branch: "fm/task-task01",
      ...(into ? { shape: { kind: "implement", into } } : {}),
    });
    const enqueued: { base?: string }[] = [];
    const merges: number[] = [];
    const forge = {
      host: "github.com",
      place: "GitHub",
      label: () => "pull request #7",
      url: () => "https://github.com/acme/meter/pull/7",
      defaultBranch: async () => {
        throw new Error("the host default was read");
      },
      putIn: async (change: { number: number }) => {
        merges.push(change.number);
        return { sha: HEAD };
      },
    };
    const context = new ChangeContext({
      tasks: Object.assign(tasks, { changeFor: () => undefined }),
      repos,
      batches: () => ({
        standing: () => undefined,
        enqueue: (_repoId: string, change: { base?: string }) => {
          enqueued.push(change);
        },
      }),
      forgeFor: () => forge,
      now: () => 1,
      validateRange: async () => {},
    } as unknown as ChangeDeliveryOptions);
    const change = { branch: "fm/task-task01", headSha: HEAD, number: 7, title: "fix: ship it" };
    const checks = {
      run: async () => ({ checked: { change, forge }, recorded: true, text: "" }),
      reading: () => ({ overall: "green" }),
    } as unknown as ChangeChecks;
    const guard: MergeGuard = {
      head: HEAD,
      prNumber: 7,
      unattended: false,
      beforeDispatch: () => undefined,
    };
    const outcome = await new ChangeMerge(context, checks).merge("task01", guard);
    return { outcome, enqueued, merges };
  }

  it("merges alone and never joins the batch", async () => {
    const { outcome, enqueued, merges } = await merged("hotfix");
    expect(enqueued).toEqual([]);
    expect(merges).toEqual([7]);
    expect(outcome.ok).toBe(true);
  });

  it("joins the batch when the task follows its project", async () => {
    const { outcome, enqueued, merges } = await merged();
    expect(outcome.stop).toBe("queue");
    expect(enqueued).toHaveLength(1);
    expect(merges).toEqual([]);
  });
});

// Review INF-10247, F2 and C1: a change going into its own branch is
// measured from that branch, not from the project's, wherever a review,
// its counted lines, its change reading, the pre-change effect check or
// Done's merged-commit read looks.
describe("the review of work that goes into its own branch", () => {
  it("measures the change from the task's branch and counts that branch's commits as merged", async () => {
    const dir = scratchDir("infinitary-task-own-branch-review-");
    const run = (...args: string[]) =>
      git(dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args);
    const write = (file: string, text: string) => writeFileSync(join(dir, file), text);
    run("init", "-q", "-b", "main");
    run("commit", "-q", "--allow-empty", "-m", "chore: start");
    for (const branch of ["staging", "hotfix"]) {
      run("checkout", "-q", "-b", branch, "main");
      write(`${branch}.txt`, `on ${branch}\n`);
      run("add", `${branch}.txt`);
      run("commit", "-q", "-m", `chore: ${branch}'s own work`);
    }
    const hotfixWork = run("rev-parse", "hotfix");
    run("checkout", "-q", "-b", "fm/task-task01", "hotfix");
    write("meter.ts", "export const a = 1;\nexport const b = 2;\n");
    run("add", "meter.ts");
    run("commit", "-q", "-m", "fix: read the meter");
    const head = run("rev-parse", "HEAD");
    run("checkout", "-q", "main");
    const root = scratchDir("infinitary-task-own-branch-copies-");
    const workspace = new WorkspaceService(
      {
        worktreesDir: join(root, "worktrees"),
        worktreeTrashDir: join(root, "trash"),
        worktreePoolDir: join(root, "pool"),
        defaultWorkspaceDir: join(root, "default"),
      },
      {
        pool: false,
        // The project works on staging; task01 goes into hotfix.
        workingBranch: (_repo, taskId) => (taskId === "task01" ? "hotfix" : "staging"),
      },
    );

    const own = await workspace.taskReviewBase(dir, "task01", false);
    expect(await workspace.taskReviewBase(dir, "other", false)).toBeUndefined();
    // Changed files: the task's own file only; from staging, hotfix's own work would count too.
    expect(await workspace.reviewChangedFiles(dir, head, undefined, own)).toEqual(["meter.ts"]);
    expect(await workspace.reviewChangedFiles(dir, head)).toEqual(["hotfix.txt", "meter.ts"]);
    // The pre-change effect check: no commits of its own on hotfix is no change.
    expect(await workspace.reviewChangedFiles(dir, hotfixWork, undefined, own)).toEqual([]);
    // Counted lines: meter.ts's two.
    expect(await workspace.changeLines(dir, head, undefined, own)).toMatchObject({
      added: 2,
      deleted: 0,
    });
    // The change reading holds when hotfix moves on and the change is brought up to date.
    const reading = await workspace.reviewChangeReading(dir, head, own, [], false);
    run("checkout", "-q", "hotfix");
    write("later.txt", "later on hotfix\n");
    run("add", "later.txt");
    run("commit", "-q", "-m", "chore: later work on hotfix");
    run("checkout", "-q", "-b", "fm/task-task01-updated");
    run("cherry-pick", head);
    const updated = run("rev-parse", "HEAD");
    run("checkout", "-q", "main");
    expect(reading).not.toBeNull();
    expect(await workspace.reviewChangeReading(dir, updated, own, [], false)).toBe(reading);
    // Done's merged-commit read: work on hotfix is on the task's line, not the project's.
    expect(await workspace.commitOnMain(dir, hotfixWork, "task01")).toBe(true);
    expect(await workspace.commitOnMain(dir, hotfixWork, "other")).toBe(false);
  });
});

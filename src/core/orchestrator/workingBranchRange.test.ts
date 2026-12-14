import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { FakeForge, insertDirectPrTask, setup } from "../../../tests/helpers/prCiHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): real git, the slowest case under a second.
vi.setConfig({ testTimeout: 5_000 });

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { stdio: "pipe" })
    .toString()
    .trim();

// The captain's working-branch setting: a commit range checked there leaves
// out commits already on that branch.
describe("a range against a working branch", () => {
  it("leaves a teammate's commit on the working branch out of the opened range", async () => {
    const root = scratchDir("infinitary-working-branch-range-");
    const bare = join(root, "origin.git");
    const folder = join(root, "folder");
    execFileSync("git", ["init", "--bare", "--initial-branch=main", bare], { stdio: "pipe" });
    execFileSync("git", ["clone", bare, folder], { stdio: "pipe" });
    git(folder, "config", "user.name", "Test");
    git(folder, "config", "user.email", "test@localhost");
    const commit = (message: string) => {
      git(folder, "commit", "--allow-empty", "-m", message);
      return git(folder, "rev-parse", "HEAD");
    };
    commit("chore: start");
    git(folder, "push", "origin", "HEAD:refs/heads/main");
    git(folder, "checkout", "-b", "staging");
    commit("teammate wrote this");
    git(folder, "push", "origin", "HEAD:refs/heads/staging");
    git(folder, "checkout", "-b", "fm/task-range");
    const head = commit("fix: the work");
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
    await insertDirectPrTask(tasks, repos);
    const { repo } = await repos.setup({ kind: "init", name: "elsewhere" });
    repos.configure(repo.id, {
      origin: "https://github.com/octo/elsewhere.git",
      workingBranch: "staging",
    });
    git(repo.path, "remote", "add", "origin", bare);

    const opened = await service.publication.open("ab12cd34", {
      title: "fix: the work",
      body: "why",
      repository: "elsewhere",
      branch: "fm/task-range",
    });
    expect(opened).toContain("Opened");
    expect(opened).not.toContain("teammate wrote this");
    expect(there.bases).toEqual(["staging"]);
    expect(head).toBe(git(folder, "rev-parse", "HEAD"));
  });

  it("keeps a teammate's commit in the range when no working branch is set", async () => {
    const root = scratchDir("infinitary-working-branch-range-empty-");
    const bare = join(root, "origin.git");
    const folder = join(root, "folder");
    execFileSync("git", ["init", "--bare", "--initial-branch=main", bare], { stdio: "pipe" });
    execFileSync("git", ["clone", bare, folder], { stdio: "pipe" });
    git(folder, "config", "user.name", "Test");
    git(folder, "config", "user.email", "test@localhost");
    const commit = (message: string) => {
      git(folder, "commit", "--allow-empty", "-m", message);
      return git(folder, "rev-parse", "HEAD");
    };
    commit("chore: start");
    git(folder, "push", "origin", "HEAD:refs/heads/main");
    git(folder, "checkout", "-b", "staging");
    commit("teammate wrote this");
    git(folder, "push", "origin", "HEAD:refs/heads/staging");
    git(folder, "checkout", "-b", "fm/task-range");
    commit("fix: the work");
    git(folder, "push", "origin", "HEAD:refs/heads/fm/task-range");

    const own = new FakeForge();
    const there = new FakeForge();
    there.change = null;
    there.defaultBranch = async () => "main";
    const { tasks, repos, service } = setup({
      forge: own,
      realRange: true,
      forgeFor: (repo) => (repo?.origin?.includes("elsewhere") ? there : own),
    });
    await insertDirectPrTask(tasks, repos);
    const { repo } = await repos.setup({ kind: "init", name: "elsewhere" });
    repos.configure(repo.id, { origin: "https://github.com/octo/elsewhere.git" });
    git(repo.path, "remote", "add", "origin", bare);

    const opened = await service.publication.open("ab12cd34", {
      title: "fix: the work",
      body: "why",
      repository: "elsewhere",
      branch: "fm/task-range",
    });
    expect(opened).toContain("teammate wrote this");
    expect(opened).toContain("does not follow the naming runbook");
  });
});

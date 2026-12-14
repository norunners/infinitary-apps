import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  FakeForge,
  insertDirectPrTask,
  insertTask,
  setup,
} from "../../../tests/helpers/prCiHarness";
import { storyFixture } from "../../../tests/helpers/savedStory";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { ForgeChange, ForgePull } from "../forge";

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
    expect(opened).toContain("#42");
    expect(there.calls).toContain("openChange fm/task-range fix: the work");
    expect(there.bases).toEqual(["main"]);
  });
});

const BRANCH = "fm/task-ab12cd34";
const OLDER = "Update README.md";

/**
 * Outside issue #1176: a project whose pull requests go onto `dev`, not the default `main`.
 * `dev` holds an older commit made in GitHub's web editor whose name the naming runbook refuses;
 * the task's branch is `dev` plus one well-named commit, and nothing in the task or the project
 * names `dev`. The task's change has a saved story to publish.
 */
async function ontoDev() {
  const root = scratchDir("infinitary-open-request-base-");
  const bare = join(root, "origin.git");
  const seed = join(root, "seed");
  execFileSync("git", ["init", "--bare", "--initial-branch=main", bare], { stdio: "pipe" });
  execFileSync("git", ["clone", bare, seed], { stdio: "pipe" });
  git(seed, "config", "user.name", "Test");
  git(seed, "config", "user.email", "test@localhost");
  git(seed, "commit", "--allow-empty", "-m", "chore: start");
  git(seed, "push", "origin", "HEAD:refs/heads/main");
  git(seed, "checkout", "-b", "dev");
  git(seed, "commit", "--allow-empty", "-m", OLDER);
  git(seed, "push", "origin", "HEAD:refs/heads/dev");

  const forge = new FakeForge();
  const at = setup({ forge, realRange: true });
  const { repo } = await at.repos.setup({ kind: "init", name: "pr-ab12cd34" });
  at.repos.configure(repo.id, { delivery: "direct-pr" });
  insertTask(at.tasks, { repoId: repo.id, repoDir: repo.path, worktreeDir: repo.path });
  const dir = repo.path;
  git(dir, "remote", "add", "origin", bare);
  git(dir, "fetch", "--quiet", "origin");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@localhost");
  git(dir, "checkout", "-q", "-B", BRANCH, "origin/dev");
  git(dir, "commit", "--allow-empty", "-m", "fix: the work");
  const head = git(dir, "rev-parse", "HEAD");
  git(dir, "push", "-q", "origin", `HEAD:refs/heads/${BRANCH}`);

  const story = {
    ...storyFixture(),
    title: "fix: the work",
    base: git(dir, "merge-base", head, "origin/dev"),
    head,
  };
  at.tasks.delivery.updateChangePresentation("ab12cd34", () => ({
    revisions: [story],
    receipts: [],
  }));
  // The pull requests the host holds for the branch, by number; `changeFor` answers `forge.change`.
  const pulls = new Map<number, ForgePull>();
  const request = (number: number, base: string, state: "open" | "closed" = "open") => {
    pulls.set(number, { number, state, merged: false, headSha: head, base, readiness: "clean" });
    return {
      number,
      url: `https://github.com/x/y/pull/${number}`,
      branch: BRANCH,
      headSha: head,
      title: "fix: the work",
      body: "",
      base,
    } satisfies ForgeChange;
  };
  Object.assign(forge, {
    attachments: {
      destination: async () => story.destination,
      upload: async () => {
        throw new Error("No upload expected");
      },
    },
    branchHead: async () => head,
    pull: async (number: number) => {
      const pull = pulls.get(number);
      if (!pull) throw new Error(`No pull request #${number}`);
      return { ...pull, branch: BRANCH };
    },
  });
  at.readHead.mockResolvedValue(head);
  return { at, forge, request };
}

// Integration budget (docs/test-cohorts.md): real git, the merge card walk's case 1.4 s on a Mac.
describe("a change whose pull request is already open onto another branch (#1176)", {
  timeout: 10_000,
}, () => {
  it("shows the merge card with its story published on the pull request open onto dev", async () => {
    const { at, forge, request } = await ontoDev();
    forge.change = request(23, "dev");

    const walk = await at.service.mergeCard.walk("ab12cd34");

    expect(JSON.stringify(walk)).not.toContain(OLDER);
    expect(walk.ready?.title).toBe("fix: the work");
    expect(forge.calls).toContain("updateChangeBody #23");
  });

  it("publishes the story through open_change with no base on the pull request open onto dev", async () => {
    const { at, forge, request } = await ontoDev();
    forge.change = request(23, "dev");

    const said = await at.service.publication.open("ab12cd34", {
      title: "fix: the work",
      presentation: 1,
    });

    expect(said).toContain(`A pull request for ${BRANCH} is already open: pull request #23`);
    expect(forge.calls).toContain("updateChangeBody #23");
  });
});

// #354: the host finds a branch's open pull request by the branch alone, so with two open from
// one head it may answer the one that is not the task's.
describe("a branch with more than one open pull request (#354)", () => {
  it("stops, writing nothing, when the host answers another one than the task's open one", async () => {
    const { at, forge, request } = await ontoDev();
    at.service.checks.noteChange("ab12cd34", { change: request(23, "dev"), forge });
    forge.change = request(30, "main");

    const said = await at.service.publication.open("ab12cd34", {
      title: "fix: the work",
      presentation: 1,
    });

    expect(said).toContain(
      `${BRANCH} has more than one open request: GitHub answered #30 onto main, and this task's #23 onto dev is still open.`,
    );
    expect(forge.calls.filter((call) => call.startsWith("updateChangeBody"))).toEqual([]);
  });

  it("measures from the open one's base once the pull request the task named is closed", async () => {
    const { at, forge, request } = await ontoDev();
    at.service.checks.noteChange("ab12cd34", { change: request(23, "main", "closed"), forge });
    forge.change = request(30, "dev");

    const said = await at.service.publication.open("ab12cd34", {
      title: "fix: the work",
      presentation: 1,
    });

    expect(said).toContain(`A pull request for ${BRANCH} is already open: pull request #30`);
    expect(forge.calls).toContain("updateChangeBody #30");
  });
});

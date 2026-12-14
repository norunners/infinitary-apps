import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Batches } from "../src/core/batches/batches";
import { GitHubForge } from "../src/core/forge/providers/github/githubForge";
import { seedProject } from "../src/core/workspace/seedProject";
import { type GitHubStub, startGitHubStub } from "./e2e/githubStub";
import { BUNDLED_NAMING } from "./helpers/namingRunbook";
import { type FakeForge, insertTask, setup } from "./helpers/prCiHarness";
import { scratchDir } from "./helpers/scratchDirs";

// Integration cohort (docs/test-cohorts.md): real git for the project, its host and a
// crewmate's clone, the real GitHubForge against the GitHub stand-in on a local port, the real
// check_change declaration and ChangeChecks, and the real Batches.
vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Outside issue #355: two batches of approved changes merged seconds after their pull requests
 * opened, before any check registered, and the default branch's lint check then failed. The
 * project's workflows run on pull requests only, so a task's pushed branch runs none and
 * GitHub registers the batch pull request's lint run a few seconds after it opens. INF-10303's
 * plan, with the captain's answers "Only the project's no-checks record; a change's
 * declaration covers its branch" and "Count it as no checks only a minute after the batch's
 * push": a batch waits for the checks its pull request runs.
 *
 * The stand-in registers the batch pull request's lint run once the app has read its checks
 * once, as GitHub does a few seconds after the pull request opens, so the app's first reading
 * is the empty one the race gives.
 */
const REPO = "repo-meterlab";
const ORIGIN = "https://github.com/octo/meterlab.git";
const MINUTE = 60_000;

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-C", dir, ...args], { stdio: "pipe" })
    .toString()
    .trim();
}

const stubs: GitHubStub[] = [];
afterEach(async () => {
  for (const stub of stubs.splice(0)) await stub.close();
});

async function meterlab(project: {
  /** The project's pull requests run lint, which fails; absent, they run nothing. */
  lint: boolean;
  /** Each crewmate declares with check_change that its pushed branch runs no checks. */
  declared: boolean;
  /** The project is recorded as running no pull request checks. */
  record: boolean;
}) {
  const root = scratchDir("batch-checks-wait-");
  const bare = join(root, "github-meterlab.git");
  const dir = join(root, "meterlab");
  const crew = join(root, "crew");
  execFileSync("git", ["init", "--bare", "--initial-branch=main", bare]);
  execFileSync("git", ["init", "--initial-branch=main", dir]);
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@localhost");
  writeFileSync(join(dir, "README.md"), "meter\n");
  git(dir, "add", ".");
  git(dir, "commit", "-m", "chore: start the meter");
  git(dir, "remote", "add", "origin", ORIGIN);
  git(dir, "config", `url.${bare}.insteadOf`, ORIGIN);
  git(dir, "push", "origin", "HEAD:refs/heads/main");
  git(dir, "fetch", "--quiet", "origin");
  git(dir, "remote", "set-head", "origin", "--auto");
  execFileSync("git", ["clone", "--quiet", bare, crew]);
  git(crew, "config", "user.name", "Crew");
  git(crew, "config", "user.email", "crew@localhost");

  const github = await startGitHubStub();
  stubs.push(github);
  // Workflows run on pull requests only: a pushed task branch has no check run.
  github.setChecks([]);
  github.headOf((branch) => git(bare, "rev-parse", `refs/heads/${branch}`));
  github.onPutIn((sha) => git(bare, "update-ref", "refs/heads/main", sha));
  github.onBranchDelete((branch) => git(bare, "update-ref", "-d", `refs/heads/${branch}`));

  let opened = false;
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = init?.method ?? "GET";
    const answer = await fetch(input, init);
    if (method === "POST" && url.pathname.endsWith("/pulls") && answer.status === 201)
      opened = true;
    // GitHub registers the pull request's lint run after the app's first reading, and it fails.
    if (opened && project.lint && method === "GET" && url.pathname.endsWith("/check-runs"))
      github.setChecks([{ name: "lint", status: "completed", conclusion: "failure", run: 7 }]);
    return answer;
  }) as typeof fetch;
  const forge = new GitHubForge(
    { kind: "github", host: "github.com", owner: "octo", name: "meterlab", dir },
    {
      token: async () => "gho_e2e_sign_in",
      apiBaseUrl: github.url,
      namingRule: () => BUNDLED_NAMING,
      fetch: fetcher,
    },
  );
  const h = setup({ forgeFor: () => forge as unknown as FakeForge, batches: () => batches });
  seedProject(h.db, {
    id: REPO,
    name: "meterlab",
    path: dir,
    origin: ORIGIN,
    delivery: "queue-pr",
  });
  if (project.record) h.repos.configure(REPO, { requireChecks: false });

  // The app's clock, which also dates the batch's commits.
  let clock = Date.parse("2026-12-07T18:00:00Z");
  const approvals = new Map<string, string>();
  const batches: Batches = new Batches({
    repos: h.repos,
    forgeFor: () => forge,
    now: () => clock,
    naming: () => BUNDLED_NAMING,
    approved: (taskId, head) => approvals.get(taskId) === head,
    live: () => true,
    story: async (member) => ({ region: `## Why\n${member.title}`, projectText: "" }),
    settle: () => {},
    sentBack: () => {},
    addressMoved: () => {},
    held: () => {},
    note: () => {},
    taskNote: () => {},
  });

  /** A crewmate's change pushed to its own branch, declared as `project.declared` says. */
  async function change(id: string, title: string) {
    const branch = `fm/task-${id}`;
    git(crew, "checkout", "--quiet", "-B", branch, "origin/main");
    writeFileSync(join(crew, `${id}.txt`), `${title}\n`);
    git(crew, "add", ".");
    git(crew, "commit", "--quiet", "-m", title);
    git(crew, "push", "--quiet", "origin", `HEAD:refs/heads/${branch}`);
    const head = git(crew, "rev-parse", "HEAD");
    insertTask(h.tasks, { id, title, repoId: REPO, repoDir: dir, worktreeDir: crew, branch });
    if (project.declared) {
      const said = await h.service.checkTool.checkForCrew(id, {
        absentChecks: {
          headSha: head,
          evidence:
            ".github/workflows/lint.yml runs on pull_request and on push to main only; a pushed task branch starts no run.",
          localGate: `pnpm lint passed at ${head}`,
        },
      });
      expect(said).toContain("Absence evidence stored for this version.");
      // Its own merge card reads green: the branch's declaration covers the branch.
      expect(h.service.checks.declaredAbsent(id, head)).toBe(true);
    }
    approvals.set(id, head);
    return { taskId: id, branch, head, title, body: `- ${title}`, at: clock };
  }

  const made = [
    await change("a1b2c3d4", "fix(meter): read the meter on time"),
    await change("e5f6a7b8", "feat(meter): export readings as CSV"),
  ];
  await Promise.all(made.map((one) => batches.enqueue(REPO, one)));
  return {
    github,
    pass: () => batches.pass(REPO),
    advance(ms: number) {
      clock += ms;
    },
    open: () => batches.record(REPO).open,
    recorded: () => h.repos.get(REPO)?.noChecks !== undefined,
  };
}

describe("a batch waits for the checks its pull request runs (#355)", () => {
  it("waits when every change declared its pushed branch runs no checks, then holds on the pull request's failed lint", async () => {
    const at = await meterlab({ lint: true, declared: true, record: false });
    await at.pass();
    expect(at.github.merges()).toEqual([]);
    await at.pass();
    expect(at.github.merges()).toEqual([]);
    expect(at.open()?.hold).toMatchObject({ reason: "checks", checks: ["lint"] });
  }, 30_000);

  it("waits a minute in a project recorded as running no checks, and the pull request's lint ends the record and holds it", async () => {
    const at = await meterlab({ lint: true, declared: false, record: true });
    await at.pass();
    expect(at.github.merges()).toEqual([]);
    await at.pass();
    expect(at.github.merges()).toEqual([]);
    expect(at.recorded()).toBe(false);
    expect(at.open()?.hold).toMatchObject({ reason: "checks", checks: ["lint"] });
  }, 30_000);

  it("merges a batch of a project recorded as running no checks, whose pull requests run none, a minute after its push and not before", async () => {
    const at = await meterlab({ lint: false, declared: false, record: true });
    await at.pass();
    at.advance(MINUTE - 1);
    await at.pass();
    expect(at.github.merges()).toEqual([]);
    at.advance(1);
    await at.pass();
    expect(at.github.merges()).toHaveLength(1);
    expect(at.recorded()).toBe(true);
  }, 30_000);

  it("waits while nothing declares no checks, then holds on the pull request's failed lint", async () => {
    const at = await meterlab({ lint: true, declared: false, record: false });
    await at.pass();
    await at.pass();
    expect(at.github.merges()).toEqual([]);
    expect(at.open()?.hold).toMatchObject({ reason: "checks", checks: ["lint"] });
  }, 30_000);
});

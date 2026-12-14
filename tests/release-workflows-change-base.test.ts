import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { batchBase } from "../scripts/affected-phone.ts";
import { pathWithOwnPython } from "./helpers/ownPython";
import { loadCi, loadYamlFile, root } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

// The branch check's step that finds a change's base, and the phone request's
// checkout that reads the same batch and practice versions, each run against a
// scratch origin.
vi.setConfig({ testTimeout: 10_000 });

const BRANCH_CHECKOUT = "Check out the branch with main, the batches and the release tags";
const PHONE_CHECKOUT = "Check out the request with main, the batches and the practice versions";

/**
 * INF-5379's plan, piece 2 (the captain chose to file it: "each round saves 30
 * to 40 minutes, and a bad repair is caught one rerun later"): a held batch's
 * repair is built on the batch's version, so its own check measures it from
 * that version, never the whole batch from main. The captain's later ask
 * ("we simply rely on them being covered by the batch's checks run") has the
 * step name that version as its `batch` output, which every later step skips
 * on. The real step's script runs in a scratch checkout that ci.yml's own
 * checkout of a pushed branch made from a scratch origin, and against a
 * stand-in for GitHub's list of the batch workflow's runs and each run's
 * jobs.
 */
describe("the change's base (ci.yml)", () => {
  // The four jobs of the branch check share one composite action; its script
  // is what runs.
  const action = loadYamlFile(".github/actions/change-base/action.yml") as {
    runs: { steps: { run?: string }[] };
  };
  const step = action.runs.steps[0];
  const branchCheckout =
    loadCi().jobs["code-checks"]?.steps.find((candidate) => candidate.name === BRANCH_CHECKOUT)
      ?.run ?? "false";
  const repository = "infinitary-labs/infinitary-apps";
  // The sign-in git sends for the run's token, "token-of-this-run", as
  // x-access-token:<token> in base64.
  const signIn = "eC1hY2Nlc3MtdG9rZW46dG9rZW4tb2YtdGhpcy1ydW4=";

  /**
   * A batch-pull-request.yml run as GitHub lists it, with the fields the step
   * reads, and the jobs GitHub lists for it.
   */
  type Run = {
    id: number;
    head_sha: string;
    head_branch: string;
    head_repository: { full_name: string };
  };
  type Job = { name: string; conclusion: string };
  let nextRun = 46_190_936_933;
  // A run whose batch job started lists its called workflow's jobs under the
  // batch job's name, whatever each one's conclusion; one whose `if` refused
  // it lists that job alone, skipped, as runs 46190936933 and 46107047379
  // read.
  const ranJobs: Job[] = [
    { name: "Merge batch · Batch checks / Merge batch · Read the batch", conclusion: "success" },
    {
      name: "Merge batch · Batch checks / Merge batch · Watch for a stop",
      conclusion: "cancelled",
    },
  ];
  const skippedJobs: Job[] = [{ name: "Merge batch · Batch checks", conclusion: "skipped" }];
  // A run cancelled before its called workflow's jobs were listed.
  const wrapperOnlyJobs: Job[] = [{ name: "Merge batch · Batch checks", conclusion: "cancelled" }];
  /** The step's line when it read the runs, which no failed read writes. */
  const read = (named: number, started: number) =>
    new RegExp(
      `Read \\d+ batch workflow runs since [\\d-]+: ${named} from a batch branch named a commit of this branch, and ${started} of those started`,
    );
  const batchRun = (
    sha: string,
    { branch = "infinitary-batch/94722bef", from = repository, jobs = ranJobs } = {},
  ) => ({
    run: {
      id: nextRun++,
      head_sha: sha,
      head_branch: branch,
      head_repository: { full_name: from },
    },
    jobs,
  });

  /**
   * GitHub's runs list and each run's jobs, answered from the runs given,
   * failing with the status given, or answering so slowly that a byte
   * arrives every tenth of a second and the answer never ends; it records
   * each path it was asked for.
   */
  async function standIn(
    answer:
      | { runs: { run: Run; jobs: Job[] }[]; pushes?: Run[] }
      | { status: number }
      | { slow: true },
  ) {
    const asked: { path: string; authorization?: string }[] = [];
    const server = createServer((request, response) => {
      const path = request.url ?? "";
      asked.push({ path, authorization: request.headers.authorization });
      if ("status" in answer) {
        response.writeHead(answer.status).end();
        return;
      }
      if ("slow" in answer) {
        response.writeHead(200, { "content-type": "application/json" });
        const drip = setInterval(() => response.write(" "), 100);
        response.on("close", () => clearInterval(drip));
        return;
      }
      const jobsOf = /\/actions\/runs\/(\d+)\/jobs\?/.exec(path);
      // ci.yml's runs, which GitHub narrows to the head_sha asked for.
      const pushed = path.includes("/actions/workflows/ci.yml/runs?")
        ? (answer.pushes ?? []).filter(
            (run) => run.head_sha === new URL(path, "http://x").searchParams.get("head_sha"),
          )
        : undefined;
      const body = pushed
        ? { total_count: pushed.length, workflow_runs: pushed }
        : jobsOf
          ? { jobs: answer.runs.find(({ run }) => String(run.id) === jobsOf[1])?.jobs ?? [] }
          : { total_count: answer.runs.length, workflow_runs: answer.runs.map(({ run }) => run) };
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    onTestFinished(
      () =>
        new Promise<void>((done) => {
          server.closeAllConnections();
          server.close(() => done());
        }),
    );
    return { url: `http://127.0.0.1:${port}`, asked };
  }

  function scratch() {
    const dir = scratchDir("infinitary-change-base-");
    const env = {
      PATH: pathWithOwnPython(process.env.PATH),
      HOME: dir,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@localhost",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@localhost",
    };
    const work = join(dir, "work");
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: work, env, encoding: "utf8" }).trim();
    const commit = (file: string) => {
      writeFileSync(join(work, file), `${file}\n`);
      git("add", "-A");
      git("commit", "-q", "-m", `feat: ${file}`);
      return git("rev-parse", "HEAD");
    };
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", join(dir, "origin.git")], { env });
    execFileSync("git", ["clone", "-q", join(dir, "origin.git"), work], { env });
    git("checkout", "-q", "-b", "main");
    const checked = join(dir, "checked");
    const checkedGit = (...args: string[]) =>
      execFileSync("git", args, { cwd: checked, env, encoding: "utf8" }).trim();
    // Runs ci.yml's pushed-branch checkout against the scratch origin; a pull
    // request's actions/checkout stands in as a fetch of every branch.
    const checkout = (event: string) => {
      git("push", "-q", "--force", "--all", "origin");
      git("push", "-q", "--force", "--tags", "origin");
      if (event === "pull_request") {
        git("fetch", "-q", "--prune", "origin");
        return work;
      }
      rmSync(checked, { recursive: true, force: true });
      mkdirSync(checked);
      execFileSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", branchCheckout], {
        cwd: checked,
        env: {
          ...env,
          TOKEN: "token-of-this-run",
          GITHUB_SERVER_URL: dir,
          GITHUB_REPOSITORY: "origin.git",
          GITHUB_SHA: git("rev-parse", "HEAD"),
          GITHUB_REF_NAME: git("rev-parse", "--abbrev-ref", "HEAD"),
        },
        stdio: "pipe",
      });
      return checked;
    };
    /**
     * Checks out as the event's checkout does, then runs the step at HEAD for
     * the event given: the base it hands later steps, the batch or practice
     * version it names, if any, and what it wrote to its log.
     */
    const changeBase = async (
      api?: { url: string },
      event = "push",
      deadlineSeconds = "20",
      { origin, serverUrl }: { origin?: string; serverUrl?: string } = {},
    ) => {
      // GitHub with no run naming any commit of the branch, unless the test gives its own.
      const github = api ?? (await standIn({ runs: [] }));
      const cwd = checkout(event);
      const at = (...args: string[]) => execFileSync("git", args, { cwd, env });
      // The remote the step lists after the checkout fetched it, such as a
      // stand-in for GitHub's.
      if (origin) at("remote", "set-url", "origin", origin);
      const files = {
        GITHUB_ENV: join(dir, "github-env"),
        GITHUB_OUTPUT: join(dir, "github-output"),
      };
      for (const file of Object.values(files)) writeFileSync(file, "");
      // GitHub runs a composite step's `shell: bash` as this command.
      const { stdout, stderr } = await promisify(execFile)(
        "bash",
        ["--noprofile", "--norc", "-eo", "pipefail", "-c", step?.run ?? "false"],
        {
          cwd,
          env: {
            ...env,
            FROM: event === "pull_request" ? "HEAD^1" : "origin/main",
            EVENT: event,
            BATCH_RUNS_TOKEN: "token-of-this-run",
            GITHUB_API_URL: github.url,
            OWN_BRANCH: git("rev-parse", "--abbrev-ref", "HEAD"),
            DEFAULT_BRANCH: "main",
            GITHUB_REPOSITORY: repository,
            GITHUB_ACTION_PATH: join(root, ".github/actions/change-base"),
            BATCH_RUNS_DEADLINE_SECONDS: deadlineSeconds,
            PRACTICE_LIST_PAUSE_SECONDS: "0",
            GIT_TERMINAL_PROMPT: "0",
            ...(serverUrl ? { GITHUB_SERVER_URL: serverUrl } : {}),
            ...files,
          },
        },
      ).finally(() => at("remote", "set-url", "origin", join(dir, "origin.git")));
      return {
        env: readFileSync(files.GITHUB_ENV, "utf8").trim(),
        output: readFileSync(files.GITHUB_OUTPUT, "utf8").trim(),
        log: stdout + stderr,
      };
    };
    /**
     * GitHub's git address for the scratch origin: it lists the origin's refs
     * as git's own upload-pack advertises them, only to a list carrying the
     * run's token, and refuses the number of lists given first with a 502;
     * it records each list's sign-in.
     */
    async function gitStandIn({ refuseFirst = 0 } = {}) {
      const asked: (string | undefined)[] = [];
      const server = createServer((request, response) => {
        asked.push(request.headers.authorization);
        if (!request.url?.startsWith("/origin.git/info/refs?service=git-upload-pack")) {
          response.writeHead(404).end();
          return;
        }
        if (asked.length <= refuseFirst) {
          response.writeHead(502).end();
          return;
        }
        if (request.headers.authorization !== `basic ${signIn}`) {
          response.writeHead(403).end();
          return;
        }
        const refs = execFileSync(
          "git",
          ["upload-pack", "--advertise-refs", "--stateless-rpc", join(dir, "origin.git")],
          { env },
        );
        response.writeHead(200, { "content-type": "application/x-git-upload-pack-advertisement" });
        response.end(Buffer.concat([Buffer.from("001e# service=git-upload-pack\n0000"), refs]));
      });
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      const { port } = server.address() as AddressInfo;
      onTestFinished(
        () =>
          new Promise<void>((done) => {
            server.closeAllConnections();
            server.close(() => done());
          }),
      );
      const url = `http://127.0.0.1:${port}`;
      return { url, origin: `${url}/origin.git`, asked };
    }
    return { git, commit, changeBase, checkout, checkedGit, gitStandIn, dir, env };
  }

  // A daily velocity review's fix, the captain's pick "Fetch only main, batch
  // branches, stable tags and the pushed commit in branch-check and docs site
  // jobs, instead of all 969 branches": a pushed branch's checkout holds its
  // own and main's whole history, each batch branch and every release tag,
  // stable and alpha (scripts/release-notes.ts reads both), and leaves out
  // the other task branches and the phone's tags, which no step reads.
  it("checks out a pushed branch with main, the batch branches and the release tags alone", () => {
    const { git, commit, checkout, checkedGit } = scratch();
    const first = commit("main.txt");
    git("tag", "v0.8.13", first);
    git("tag", "v0.8.14-alpha.113", first);
    git("tag", "phone-v0.26.0", first);
    git("checkout", "-q", "-b", "infinitary-batch/7");
    const held = commit("change-1.txt");
    git("checkout", "-q", "main");
    git("checkout", "-q", "-b", "inf/someone-else");
    commit("other.txt");
    git("checkout", "-q", "main");
    const later = commit("main-later.txt");
    git("checkout", "-q", "-b", "inf/this-change", first);
    const head = commit("change.txt");
    const checked = checkout("push");
    expect(checkedGit("for-each-ref", "--format=%(refname) %(objectname)").split("\n")).toEqual([
      `refs/heads/inf/this-change ${head}`,
      `refs/remotes/origin/infinitary-batch/7 ${held}`,
      `refs/remotes/origin/main ${later}`,
      `refs/tags/v0.8.13 ${first}`,
      `refs/tags/v0.8.14-alpha.113 ${first}`,
    ]);
    expect(checkedGit("rev-parse", "--is-shallow-repository")).toBe("false");
    expect(checkedGit("rev-list", "HEAD").split("\n")).toEqual([head, first]);
    expect(checkedGit("status", "--porcelain")).toBe("");
    expect(readFileSync(join(checked, "change.txt"), "utf8")).toBe("change.txt\n");
    // The token went with the fetch alone, so no later step finds it saved.
    expect(checkedGit("config", "--list", "--local")).not.toContain("extraheader");
  });

  it("starts a held batch's repair at the batch's version, and keeps it there on a later push", async () => {
    const { git, commit, changeBase } = scratch();
    commit("main.txt");
    git("checkout", "-q", "-b", "infinitary-batch/7");
    commit("change-1.txt");
    const held = commit("change-2.txt");
    git("checkout", "-q", "main");
    commit("main-later.txt");
    git("checkout", "-q", "-b", "inf/repair-held", held);
    commit("repair.txt");
    const repair = { env: `CHANGE_BASE=${held}`, output: `batch=${held}` };
    expect(await changeBase()).toMatchObject(repair);
    commit("repair-again.txt");
    expect(await changeBase()).toMatchObject(repair);
  });

  it("starts at the newest batch version the branch is built on", async () => {
    const { git, commit, changeBase } = scratch();
    commit("main.txt");
    git("checkout", "-q", "-b", "infinitary-batch/older");
    commit("change-1.txt");
    git("checkout", "-q", "-b", "infinitary-batch/newer");
    const newer = commit("change-2.txt");
    git("checkout", "-q", "-b", "inf/repair-newer");
    commit("repair.txt");
    expect(await changeBase()).toMatchObject({
      env: `CHANGE_BASE=${newer}`,
      output: `batch=${newer}`,
    });
  });

  it("starts an ordinary branch where it left main, beside a batch it is not built on", async () => {
    const { git, commit, changeBase } = scratch();
    const left = commit("main.txt");
    git("checkout", "-q", "-b", "infinitary-batch/7");
    const version = commit("change-1.txt");
    git("checkout", "-q", "main");
    git("checkout", "-q", "-b", "inf/ordinary");
    commit("ordinary.txt");
    git("checkout", "-q", "main");
    commit("main-later.txt");
    git("checkout", "-q", "inf/ordinary");
    // The batch's runs name its version, which the branch does not hold.
    const api = await standIn({ runs: [batchRun(version)] });
    // It names no batch version, so its check runs every step.
    expect(await changeBase(api)).toMatchObject({ env: `CHANGE_BASE=${left}`, output: "" });
    // GitHub was asked once, with this run's token, for the batch workflow's
    // pull request runs since the day before the branch left main.
    expect(api.asked).toHaveLength(1);
    const asked = new URL(api.asked[0]?.path ?? "", api.url);
    expect(asked.pathname).toBe(
      `/repos/${repository}/actions/workflows/batch-pull-request.yml/runs`,
    );
    expect(asked.searchParams.get("event")).toBe("pull_request");
    const day = git("show", "-s", "--format=%cs", left);
    const dayBefore = new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000)
      .toISOString()
      .slice(0, 10);
    expect(asked.searchParams.get("created")).toBe(`>=${dayBefore}`);
    expect(api.asked[0]?.authorization).toBe("Bearer token-of-this-run");
  });

  // INF-7820's audit, addition 5, the captain's pick: "Recognize a branch
  // built on an earlier version of a batch, so it is not blamed for its
  // batch-mates' changes." Six branch checks on five branches failed on their
  // batch-mates' changes after the batch they were built on moved on.
  it("starts at an earlier batch version after the batch is combined again onto a newer main", async () => {
    const { git, commit, changeBase } = scratch();
    commit("main.txt");
    git("checkout", "-q", "-b", "infinitary-batch/94722bef");
    commit("change-1.txt");
    const earlier = commit("change-2.txt");
    git("checkout", "-q", "-b", "inf/repair-earlier");
    commit("repair.txt");
    // The app combines the batch again on main's newer version: the same
    // changes under new commits, and the earlier version is no branch's.
    git("checkout", "-q", "main");
    const later = commit("main-later.txt");
    git("checkout", "-q", "-B", "infinitary-batch/94722bef", later);
    commit("change-1.txt");
    const current = commit("change-2.txt");
    git("checkout", "-q", "inf/repair-earlier");
    const api = await standIn({ runs: [batchRun(current), batchRun(earlier)] });
    expect(await changeBase(api)).toMatchObject({
      env: `CHANGE_BASE=${earlier}`,
      output: `batch=${earlier}`,
    });
  });

  it("starts at an earlier batch version after the batch merged with new hashes", async () => {
    const { git, commit, changeBase } = scratch();
    commit("main.txt");
    git("checkout", "-q", "-b", "infinitary-batch/94722bef");
    const change = commit("change-1.txt");
    git("push", "-q", "origin", "infinitary-batch/94722bef");
    git("checkout", "-q", "-b", "inf/repair-merged");
    commit("repair.txt");
    // A rebase merge writes the change again on main, and the app deletes
    // the batch branch.
    git("checkout", "-q", "main");
    commit("main-later.txt");
    git("cherry-pick", change);
    git("branch", "-q", "-D", "infinitary-batch/94722bef");
    git("push", "-q", "origin", "--delete", "infinitary-batch/94722bef");
    git("checkout", "-q", "inf/repair-merged");
    const api = await standIn({ runs: [batchRun(change)] });
    expect(await changeBase(api)).toMatchObject({
      env: `CHANGE_BASE=${change}`,
      output: `batch=${change}`,
    });
  });

  it("starts at the version under a batch's regenerated commit", async () => {
    const { git, commit, changeBase } = scratch();
    commit("main.txt");
    git("checkout", "-q", "-b", "infinitary-batch/94722bef");
    const earlier = commit("change-1.txt");
    git("checkout", "-q", "-b", "inf/repair-regenerated");
    commit("repair.txt");
    // The batch's checks push the regenerated files on top with the run's
    // own token, which starts no run of its own.
    git("checkout", "-q", "infinitary-batch/94722bef");
    commit("regenerated.txt");
    git("checkout", "-q", "inf/repair-regenerated");
    const api = await standIn({ runs: [batchRun(earlier)] });
    expect(await changeBase(api)).toMatchObject({
      env: `CHANGE_BASE=${earlier}`,
      output: `batch=${earlier}`,
    });
  });

  it("counts only runs from this repository's own batch branches", async () => {
    const { git, commit, changeBase } = scratch();
    const left = commit("main.txt");
    git("checkout", "-q", "-b", "inf/built-on-others");
    const fork = commit("fork-version.txt");
    const task = commit("task-version.txt");
    commit("own.txt");
    // A fork's branch may take the batch prefix, and a task branch's pull
    // request runs the same workflow; neither is a batch version.
    const api = await standIn({
      runs: [
        batchRun(fork, { from: "contributor/infinitary-apps" }),
        batchRun(task, { branch: "inf/copy-on-select-setting-10dc" }),
      ],
    });
    expect(await changeBase(api)).toMatchObject({ env: `CHANGE_BASE=${left}`, output: "" });
  });

  it("counts no run whose batch job did not start", async () => {
    const { git, commit, changeBase } = scratch();
    const left = commit("main.txt");
    git("checkout", "-q", "-b", "inf/built-on-a-refused-run");
    const refused = commit("refused-version.txt");
    commit("own.txt");
    // A branch of this repository under the batch prefix whose pull request
    // targets another branch starts the workflow, and its batch job skips.
    const api = await standIn({ runs: [batchRun(refused, { jobs: skippedJobs })] });
    const result = await changeBase(api);
    expect(result).toMatchObject({ env: `CHANGE_BASE=${left}`, output: "" });
    // The runs and the run's jobs were read, so the refusal is no failed read.
    expect(result.log).toMatch(read(1, 0));
    expect(api.asked.some(({ path }) => path.includes("/jobs?"))).toBe(true);
  });

  it("counts no run cancelled before its batch workflow's jobs were listed", async () => {
    const { git, commit, changeBase } = scratch();
    const left = commit("main.txt");
    git("checkout", "-q", "-b", "inf/built-on-a-wrapper-run");
    const wrapper = commit("wrapper-version.txt");
    commit("own.txt");
    const api = await standIn({ runs: [batchRun(wrapper, { jobs: wrapperOnlyJobs })] });
    const result = await changeBase(api);
    expect(result).toMatchObject({ env: `CHANGE_BASE=${left}`, output: "" });
    expect(result.log).toMatch(read(1, 0));
  });

  it("counts no earlier batch version merged in from the side", async () => {
    const { git, commit, changeBase } = scratch();
    const left = commit("main.txt");
    git("checkout", "-q", "-b", "infinitary-batch/94722bef");
    const earlier = commit("change-1.txt");
    git("checkout", "-q", "-B", "infinitary-batch/94722bef", left);
    commit("change-1-again.txt");
    git("checkout", "-q", "-b", "inf/merged-a-batch", left);
    commit("own.txt");
    // The branch is built on main and merges the earlier version in, so the
    // version is its second parent's, never the branch's own line.
    git("merge", "-q", "--no-ff", "-m", "merge", earlier);
    const api = await standIn({ runs: [batchRun(earlier)] });
    const result = await changeBase(api);
    expect(result).toMatchObject({ env: `CHANGE_BASE=${left}`, output: "" });
    // The runs were read; the version is simply not on the branch's own line.
    expect(result.log).toMatch(read(0, 0));
  });

  /**
   * The practice combine writes each change ahead in line onto the version
   * given as a commit of its own, keeps no branch, and publishes the result
   * at a practice ref for the change told to rebuild on it (docs/forge.md, "A
   * change rebuilt while it waits").
   */
  function practiceOn(
    { git, commit }: ReturnType<typeof scratch>,
    onto: string,
    carried: string[],
    ref = "refs/infinitary/practice/725b77f7",
  ) {
    git("checkout", "-q", "--detach", onto);
    let version = onto;
    for (const change of carried) version = commit(change);
    git("push", "-q", "origin", `${version}:${ref}`);
    return version;
  }

  // INF-8389: a change told to rebuild on a practice version was measured
  // from main, so its branch check failed the size headroom on a file only
  // the changes it carried grew, and listed every one of their release notes.
  it("starts a branch rebuilt on a practice version at that version, and keeps it there on a later push", async () => {
    const repo = scratch();
    const { git, commit, changeBase } = repo;
    const left = commit("main.txt");
    const practice = practiceOn(repo, left, ["change-ahead-1.txt", "change-ahead-2.txt"]);
    git("checkout", "-q", "main");
    commit("main-later.txt");
    git("checkout", "-q", "-b", "inf/rebuilt-on-practice", practice);
    commit("own.txt");
    const rebuilt = { env: `CHANGE_BASE=${practice}`, output: `batch=${practice}` };
    const result = await changeBase();
    expect(result).toMatchObject(rebuilt);
    expect(result.log).toContain(
      `::notice title=Checked in the batch::This branch is built on the practice version ${practice}, which carries the changes ahead of it in line`,
    );
    commit("own-again.txt");
    expect(await changeBase()).toMatchObject(rebuilt);
  });

  it("starts a branch rebuilt on a practice version over an open batch at the practice version", async () => {
    const repo = scratch();
    const { git, commit, changeBase } = repo;
    commit("main.txt");
    git("checkout", "-q", "-b", "infinitary-batch/f6cd5837");
    const batch = commit("change-in-batch.txt");
    const practice = practiceOn(repo, batch, ["change-ahead.txt"]);
    git("checkout", "-q", "-b", "inf/rebuilt-over-batch", practice);
    commit("own.txt");
    expect(await changeBase()).toMatchObject({
      env: `CHANGE_BASE=${practice}`,
      output: `batch=${practice}`,
    });
  });

  it("starts a branch where it left main beside a practice version told to another change", async () => {
    const repo = scratch();
    const { git, commit, changeBase } = repo;
    const left = commit("main.txt");
    practiceOn(repo, left, ["change-ahead.txt"]);
    git("checkout", "-q", "-b", "inf/ordinary", left);
    commit("own.txt");
    expect(await changeBase()).toMatchObject({ env: `CHANGE_BASE=${left}`, output: "" });
  });

  /** A ci.yml run GitHub recorded for a push of a branch of this repository at the commit given. */
  const pushRun = (sha: string, branch: string): Run => ({
    id: nextRun++,
    head_sha: sha,
    head_branch: branch,
    head_repository: { full_name: repository },
  });

  // INF-11264, the captain's "why this merge card showed up before checks
  // passed? bug?": a new change started on a held batch's approved fix sat on
  // the practice version under that fix, so its check skipped every step and
  // its merge card went up with no check of its own. Only a fix or a told
  // rebuild, which add their own commits alone, leave their steps to the batch.
  it("runs every step on a new change started on a held batch's fix, measured from the batch's version", async () => {
    const { git, commit, changeBase } = scratch();
    commit("main.txt");
    git("checkout", "-q", "-b", "infinitary-batch/7");
    const held = commit("change-1.txt");
    git("checkout", "-q", "-b", "inf/repair-held");
    const fix = commit("repair.txt");
    git("checkout", "-q", "-b", "inf/started-on-the-fix");
    commit("own.txt");
    const api = await standIn({
      runs: [],
      pushes: [pushRun(fix, "inf/repair-held")],
    });
    const result = await changeBase(api);
    expect(result).toMatchObject({ env: `CHANGE_BASE=${held}`, output: "" });
    expect(result.log).toContain(
      `::notice title=Checked on its own::This branch is built on the batch version ${held}, and carries commit ${fix}, which branch inf/repair-held pushed`,
    );
    // The fix's own branch, whose runs name only its own commits, still skips.
    git("checkout", "-q", "inf/repair-held");
    expect(await changeBase(api)).toMatchObject({
      env: `CHANGE_BASE=${held}`,
      output: `batch=${held}`,
    });
  });

  it("runs every step on a new change started on a fix over a held batch's practice version", async () => {
    const repo = scratch();
    const { git, commit, changeBase } = repo;
    const left = commit("main.txt");
    const practice = practiceOn(repo, left, ["held-change-1.txt", "held-change-2.txt"]);
    git("checkout", "-q", "-b", "inf/repair-held", practice);
    const fix = commit("repair.txt");
    git("checkout", "-q", "-b", "inf/started-on-the-fix");
    commit("own.txt");
    const api = await standIn({ runs: [], pushes: [pushRun(fix, "inf/repair-held")] });
    const result = await changeBase(api);
    expect(result).toMatchObject({ env: `CHANGE_BASE=${practice}`, output: "" });
    expect(result.log).toContain(
      "::notice title=Checked on its own::This branch is built on the practice version",
    );
  });

  it("keeps a fix in the batch when its own earlier pushes and main's runs name its commits", async () => {
    const { git, commit, changeBase } = scratch();
    commit("main.txt");
    git("checkout", "-q", "-b", "infinitary-batch/7");
    const held = commit("change-1.txt");
    git("checkout", "-q", "-b", "inf/repair-held");
    const first = commit("repair.txt");
    const second = commit("repair-again.txt");
    const api = await standIn({
      runs: [],
      pushes: [pushRun(first, "inf/repair-held"), pushRun(second, "main")],
    });
    expect(await changeBase(api)).toMatchObject({
      env: `CHANGE_BASE=${held}`,
      output: `batch=${held}`,
    });
    // Each commit the fix adds was asked about, with the run's token.
    const asked = api.asked.filter(({ path }) => path.includes("/actions/workflows/ci.yml/runs?"));
    expect(
      asked.map(({ path }) => new URL(path, api.url).searchParams.get("head_sha")).sort(),
    ).toEqual([first, second].sort());
    expect(asked[0]?.authorization).toBe("Bearer token-of-this-run");
  });

  it("runs every step on a branch over a batch version when GitHub's runs cannot be read", async () => {
    const { git, commit, changeBase } = scratch();
    commit("main.txt");
    git("checkout", "-q", "-b", "infinitary-batch/7");
    const held = commit("change-1.txt");
    git("checkout", "-q", "-b", "inf/repair-unread");
    commit("repair.txt");
    const result = await changeBase(await standIn({ status: 403 }));
    expect(result).toMatchObject({ env: `CHANGE_BASE=${held}`, output: "" });
    expect(result.log).toContain("::warning title=Branch runs unread::");
  });

  // Fix 7 of a daily velocity review, the captain's "Give the practice-version
  // list the token and three tries": one refused unsigned list made a branch
  // on a practice version test every change it carried, 11.7 minutes.
  it("lists the practice versions with the run's token, trying again after a refused list", async () => {
    const repo = scratch();
    const { git, commit, changeBase, gitStandIn } = repo;
    const left = commit("main.txt");
    const practice = practiceOn(repo, left, ["change-ahead.txt"]);
    git("checkout", "-q", "-b", "inf/listed-on-a-third-try", practice);
    commit("own.txt");
    const github = await gitStandIn({ refuseFirst: 2 });
    const result = await changeBase(undefined, "push", "20", {
      origin: github.origin,
      serverUrl: github.url,
    });
    expect(result).toMatchObject({ env: `CHANGE_BASE=${practice}`, output: `batch=${practice}` });
    expect(github.asked).toEqual([`basic ${signIn}`, `basic ${signIn}`, `basic ${signIn}`]);
  });

  // The captain's trade for that fix: "a list still refused after three tries
  // fails the job for a rerun instead of testing everything".
  it("fails the step for a rerun when the practice versions cannot be listed after three tries", async () => {
    const repo = scratch();
    const { git, commit, changeBase, gitStandIn } = repo;
    const left = commit("main.txt");
    const practice = practiceOn(repo, left, ["change-ahead.txt"]);
    git("checkout", "-q", "-b", "inf/unlisted", practice);
    commit("own.txt");
    const github = await gitStandIn({ refuseFirst: 3 });
    const failed = await changeBase(undefined, "push", "20", {
      origin: github.origin,
      serverUrl: github.url,
    }).catch((error: { code: number; stdout: string; stderr: string }) => error);
    expect(failed).toMatchObject({ code: 1 });
    expect((failed as { stdout: string }).stdout).toContain(
      "::error title=Practice versions unread::",
    );
    expect(github.asked).toHaveLength(3);
  });

  // Fix 7 of a daily velocity review, the captain's "let phone requests read
  // practice versions, and fetch only main, batches and practice versions
  // there": phone.yml's request checkout fetched every branch and no practice
  // ref, so a request on a practice version counted every change it carried.
  it("checks out a phone request with main, the batches and the practice versions, and reads it from its practice version", () => {
    const repo = scratch();
    const { git, commit, checkedGit } = repo;
    const left = commit("main.txt");
    git("tag", "phone-v0.26.0", left);
    git("checkout", "-q", "-b", "infinitary-batch/7");
    const held = commit("change-1.txt");
    git("checkout", "-q", "-b", "inf/someone-else", left);
    const stacked = commit("other.txt");
    const practice = practiceOn(repo, left, ["change-ahead.txt"]);
    git("checkout", "-q", "main");
    const later = commit("main-later.txt");
    git("checkout", "-q", "-b", "inf/on-practice", practice);
    const head = commit("own.txt");
    git("push", "-q", "--force", "--all", "origin");
    git("push", "-q", "--force", "--tags", "origin");
    const phoneCheckout =
      (
        loadYamlFile(".github/workflows/phone.yml") as {
          jobs: { request: { steps: { name?: string; run?: string }[] } };
        }
      ).jobs.request.steps.find((candidate) => candidate.name === PHONE_CHECKOUT)?.run ?? "false";
    const checked = join(repo.dir, "checked");
    const requestCheckout = (base: string) => {
      rmSync(checked, { recursive: true, force: true });
      mkdirSync(checked);
      execFileSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", phoneCheckout], {
        cwd: checked,
        env: {
          ...repo.env,
          TOKEN: "token-of-this-run",
          BASE_REF: base,
          GITHUB_SERVER_URL: repo.dir,
          GITHUB_REPOSITORY: "origin.git",
          GITHUB_SHA: head,
          GITHUB_REF_NAME: "inf/on-practice",
        },
        stdio: "pipe",
      });
    };
    requestCheckout("");
    expect(checkedGit("for-each-ref", "--format=%(refname) %(objectname)").split("\n")).toEqual([
      `refs/heads/inf/on-practice ${head}`,
      `refs/infinitary/practice/725b77f7 ${practice}`,
      `refs/remotes/origin/infinitary-batch/7 ${held}`,
      `refs/remotes/origin/main ${later}`,
    ]);
    expect(checkedGit("status", "--porcelain")).toBe("");
    expect(checkedGit("config", "--list", "--local")).not.toContain("extraheader");
    const checkedRead = (args: string[]) => checkedGit(...args);
    expect(batchBase("origin/main", head, checkedRead)).toEqual({
      base: practice,
      batch: practice,
    });
    // A stacked branch's base, named by its branch, is fetched beside them.
    requestCheckout("inf/someone-else");
    expect(checkedGit("rev-parse", "origin/inf/someone-else")).toBe(stacked);
  });

  it("never asks a pull request for practice versions, whose commits a fork may carry", async () => {
    const repo = scratch();
    const { git, commit, changeBase } = repo;
    const left = commit("main.txt");
    const practice = practiceOn(repo, left, ["change-ahead.txt"]);
    git("checkout", "-q", "-b", "inf/pull-request", practice);
    commit("own.txt");
    // A pull request's merge commit, whose first parent is its base.
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "-m", "merge", "inf/pull-request");
    expect(await changeBase(undefined, "pull_request")).toMatchObject({
      env: `CHANGE_BASE=${left}`,
      output: "",
    });
  });

  it("never asks a pull request's runs, whose commits a fork may carry", async () => {
    const { git, commit, changeBase } = scratch();
    commit("main.txt");
    git("checkout", "-q", "-b", "inf/pull-request");
    const version = commit("change-1.txt");
    commit("own.txt");
    // A pull request's merge commit, whose first parent is its base.
    git("checkout", "-q", "main");
    commit("main-later.txt");
    const base = git("rev-parse", "HEAD");
    git("merge", "-q", "--no-ff", "-m", "merge", "inf/pull-request");
    const api = await standIn({ runs: [batchRun(version)] });
    expect(await changeBase(api, "pull_request")).toMatchObject({
      env: `CHANGE_BASE=${base}`,
      output: "",
    });
    expect(api.asked).toEqual([]);
  });

  it("runs every step when GitHub's runs cannot be read", async () => {
    const { git, commit, changeBase } = scratch();
    const left = commit("main.txt");
    git("checkout", "-q", "-b", "inf/unread");
    commit("own.txt");
    const api = await standIn({ status: 403 });
    const result = await changeBase(api);
    expect(result).toMatchObject({ env: `CHANGE_BASE=${left}`, output: "" });
    expect(result.log).toContain("::warning title=Batch versions unread::");
  });

  // INF-7820's addition 5 adds no time, and every job of the check waits on
  // this step, so a read still arriving at the deadline is abandoned.
  it("runs every step when GitHub's answer outlasts the deadline", async () => {
    const { git, commit, changeBase } = scratch();
    const left = commit("main.txt");
    git("checkout", "-q", "-b", "inf/slow");
    commit("own.txt");
    const api = await standIn({ slow: true });
    const started = Date.now();
    const result = await changeBase(api, "push", "1");
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(result).toMatchObject({ env: `CHANGE_BASE=${left}`, output: "" });
    expect(result.log).toContain(
      "::warning title=Batch versions unread::Could not read the batch runs (no answer within 1 seconds)",
    );
  });
});

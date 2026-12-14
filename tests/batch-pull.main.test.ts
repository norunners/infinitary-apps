import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readCheckFiles, readMainPush, sortBatchPull } from "../scripts/batch.mjs";
import {
  BATCH_PULL_CHECKS,
  BATCH_PULL_RUN,
  batchPullTree,
  batchRunCheckFiles,
  windowsOnlyCheckFiles,
} from "../scripts/batch-pull.mjs";
import { DESKTOP_GROUPS, JOURNEY_GROUPS, PARALLEL_GROUPS } from "../scripts/check-lanes.mjs";
import {
  confirmedRun,
  FAILED_JOB,
  type githubOf,
  jobsOf,
  PASSED,
  passedRun,
  REPOSITORY,
  rehearsal,
  repo,
  run,
} from "./helpers/batchPullFixtures";
import { runJobNames } from "./helpers/ciJobNames";

const verdictOf = <T extends { reason: string }>({ reason: _reason, ...verdict }: T) => verdict;

// The check files of this repository's own version, as main's sort reads
// them from its checkout of the pushed version.
const checkFiles = await readCheckFiles(".");

describe("main's check sorting a push that merged a batch pull request", () => {
  const passed = { id: rehearsal.run, jobs: jobsOf(passedRun) };
  const files = [{ filename: "src/core/session/tools.ts" }, { filename: "docs/testing.md" }];
  const sorted = (input: Partial<Parameters<typeof sortBatchPull>[0]>) =>
    verdictOf(
      sortBatchPull({
        tree: rehearsal.tree,
        runs: [passed],
        files,
        total: files.length,
        checkFiles,
        ...input,
      }),
    );

  it("reads files that are exactly the batch's as covered, whether it passed outright or on its confirm", () => {
    expect(batchPullTree(passed.jobs)).toBe(rehearsal.tree);
    expect(sorted({})).toEqual({ kind: "covered", run: rehearsal.run });
    const confirmed = {
      id: rehearsal.run,
      jobs: jobsOf(confirmedRun, [`${BATCH_PULL_CHECKS}${FAILED_JOB}`]),
    };
    expect(sorted({ runs: [confirmed] })).toEqual({ kind: "covered", run: rehearsal.run });
  });

  it("runs main's own full check for files no batch run passed", () => {
    // Main moved under the batch, so the push holds other files.
    expect(sorted({ tree: "d".repeat(40) })).toEqual({ kind: "full" });
    // A run whose last job did not pass names no tree.
    const failed = { id: rehearsal.run, jobs: jobsOf(passedRun, [PASSED]) };
    expect(batchPullTree(failed.jobs)).toBe(null);
    expect(sorted({ runs: [failed] })).toEqual({ kind: "full" });
    expect(sorted({ runs: [] })).toEqual({ kind: "full" });
    // A job of that name outside the batch's checks is not its last job.
    const outside = [{ ...passed.jobs.at(-1)!, name: PASSED.slice(BATCH_PULL_CHECKS.length) }];
    expect(sorted({ runs: [{ id: rehearsal.run, jobs: outside }] })).toEqual({ kind: "full" });
  });

  // A batch that changed its own check and passed only on its own confirm
  // or retry; a run that passed outright is held below.
  const confirmed = {
    id: rehearsal.run,
    jobs: jobsOf(confirmedRun, [`${BATCH_PULL_CHECKS}${FAILED_JOB}`]),
  };
  // Its one lane that failed first, Integration tests (Linux; group 2/3),
  // is the one main reruns; every journey lane passed on the first try.
  const confirmedPartly = {
    kind: "partial",
    run: rehearsal.run,
    lanes: ["integration-2"],
    journeys: [],
  };

  // The plan the captain approved on INF-9670: "Main reruns only the
  // non-journey lanes the batch did not pass on the first try."
  it("reruns on main only the lanes a run that leaned on its confirm did not pass on its first try, when the batch changed a file its own check is made of", () => {
    for (const changed of [
      { filename: ".github/workflows/batch-checks.yml" },
      { filename: ".github/workflows/verify.yml" },
      { filename: ".github/actions/linux-desktop/action.yml" },
      // A file of an action the run uses, which a step runs by its path.
      { filename: ".github/actions/electron-download/zips.mjs" },
      // A file removed from the folder of an action the run uses.
      { filename: ".github/actions/linux-desktop/setup.sh" },
      // A check file the run reads under a new name is a changed check file.
      {
        filename: ".github/workflows/verify.yml",
        previous_filename: ".github/workflows/full-check.yml",
      },
    ])
      expect(
        sorted({ runs: [confirmed], files: [...files, changed], total: 3 }),
        changed.filename,
      ).toEqual(confirmedPartly);
    // A list GitHub cut short may hide one.
    expect(sorted({ runs: [confirmed], total: 3001 })).toEqual(confirmedPartly);
  });

  // INF-8458's fix, the captain's pick "Both: rerun less often, and confirm
  // what still reruns": main check #109 reran batch #338's exact version
  // only because the batch changed batch-checks.yml and verify.yml, though
  // its run had passed every job main's full check runs.
  it("reuses the run of a batch that changed its own check files when that run passed every job main's full check runs outright", () => {
    const changed = [
      ...files,
      { filename: ".github/workflows/batch-checks.yml" },
      { filename: ".github/workflows/verify.yml" },
    ];
    expect(sorted({ files: changed, total: 4 })).toEqual({ kind: "covered", run: rehearsal.run });
    // Each job main's full check runs, read from main.yml itself, is needed:
    // a batch run without it, or with it failed, covers the push only
    // partly, and its lane is the one left to rerun: main's for a lane that
    // is no journey lane, the alpha's for a Mac journey lane, and none for
    // the request, which every call of verify.yml runs again.
    const mainChecks = runJobNames("main.yml", {
      github: { event_name: "push", sha: rehearsal.head },
      needs: {
        find: { outputs: { alphas: "[]", waited: "false" } },
        sort: { outputs: { kind: "full" } },
      },
    }).filter((name) => /^Main push · (Desktop checks|Linux startup) \/ /.test(name));
    expect(mainChecks).toContain("Main push · Desktop checks / Main push · Browser tests (Linux)");
    const left: Record<string, { lanes?: string[]; journeys?: string[] }> = {
      "Check verification request": {},
      "Code checks and build (Linux)": { lanes: ["linux-checks"] },
      "Replay and package (Mac)": { lanes: ["mac"] },
      "Unit tests (Mac)": { lanes: ["mac-unit"] },
      ...Object.fromEntries(
        PARALLEL_GROUPS.map((_, at) => [
          `Parallel journeys (Mac; group ${at + 1}/${PARALLEL_GROUPS.length})`,
          { journeys: ["parallel"] },
        ]),
      ),
      ...Object.fromEntries(
        DESKTOP_GROUPS.map((_, at) => [
          `Desktop journeys (Mac; group ${at + 1}/${DESKTOP_GROUPS.length})`,
          { journeys: ["desktop"] },
        ]),
      ),
      "Unit tests (Linux; group 1/3)": { lanes: ["unit-1"] },
      "Unit tests (Linux; group 2/3)": { lanes: ["unit-2"] },
      "Unit tests (Linux; group 3/3)": { lanes: ["unit-3"] },
      "Integration tests (Linux; group 1/3)": { lanes: ["integration-1"] },
      "Integration tests (Linux; group 2/3)": { lanes: ["integration-2"] },
      "Integration tests (Linux; group 3/3)": { lanes: ["integration-3"] },
      "Environment checks (Linux; group 1/2)": { lanes: ["environment-1"] },
      "Environment checks (Linux; group 2/2)": { lanes: ["environment-2"] },
      "Browser tests (Linux)": { lanes: ["browser"] },
      "Automatic startup checks (Linux)": { lanes: ["startup"] },
    };
    expect(mainChecks.map((name) => name.slice(name.lastIndexOf(" · ") + 3)).sort()).toEqual(
      Object.keys(left).sort(),
    );
    for (const name of mainChecks) {
      const lane = left[name.slice(name.lastIndexOf(" · ") + 3)]!;
      const partly = {
        kind: "partial",
        run: rehearsal.run,
        lanes: lane.lanes ?? [],
        journeys: lane.journeys ?? [],
      };
      const own = `${BATCH_PULL_CHECKS}${name.replaceAll("Main push · ", "Merge batch · ")}`;
      expect(passed.jobs.map((job) => job.name)).toContain(own);
      const without = { id: rehearsal.run, jobs: passed.jobs.filter((job) => job.name !== own) };
      expect(sorted({ runs: [without], files: changed, total: 4 }), name).toEqual(partly);
      const failed = {
        id: rehearsal.run,
        jobs: passed.jobs.map((job) =>
          job.name === own ? { ...job, conclusion: "failure" } : job,
        ),
      };
      expect(sorted({ runs: [failed], files: changed, total: 4 }), name).toEqual(partly);
    }
  });

  // Batch run 47594742496, as GitHub listed its jobs and its pull request's
  // files: it changed batch-checks.yml, and two lanes passed only on its
  // confirm, so main check 130 ran its whole full check and alpha.130 every
  // journey (the plan the captain approved on INF-9670). Its Linux serial
  // journeys ran in six groups, of which group 2 failed first; the lanes are
  // ten groups now (INF-10880), and no one of the six stands for one of the
  // ten, so the alpha reruns the whole serial lane.
  it("names the lanes batch run 47594742496 did not pass on its first try: one for main, the serial journey lane it split another way for the alpha", () => {
    const recorded = JSON.parse(
      readFileSync("tests/fixtures/batch-runs/run-47594742496.json", "utf8"),
    ) as {
      run: { id: number };
      tree: string;
      jobs: Parameters<typeof batchPullTree>[0];
      pull: { changed_files: number; files: { filename: string }[] };
    };
    expect(
      verdictOf(
        sortBatchPull({
          tree: recorded.tree,
          runs: [{ id: recorded.run.id, jobs: recorded.jobs }],
          files: recorded.pull.files,
          total: recorded.pull.changed_files,
          checkFiles,
        }),
      ),
    ).toEqual({
      kind: "partial",
      run: 47594742496,
      lanes: ["browser"],
      journeys: JOURNEY_GROUPS.filter((group) => group.lane === "desktop").map(
        (group) => `linux-serial-${group.shard}`,
      ),
    });
  });

  it("says why it sorted the push, naming the changed check files", () => {
    const reason = (input: Partial<Parameters<typeof sortBatchPull>[0]>) =>
      sortBatchPull({
        tree: rehearsal.tree,
        pull: rehearsal.number,
        runs: [passed],
        files,
        total: files.length,
        checkFiles,
        ...input,
      }).reason;
    const changed = [...files, { filename: ".github/workflows/verify.yml" }];
    expect(reason({})).toBe(`Batch run ${rehearsal.run} passed on exactly these files.`);
    expect(reason({ files: changed, total: 3 })).toBe(
      `Batch run ${rehearsal.run} passed on exactly these files and passed every job main's full check runs outright; it changed .github/workflows/verify.yml, which its own run reads.`,
    );
    expect(reason({ runs: [confirmed], files: changed, total: 3 })).toBe(
      `Batch run ${rehearsal.run} passed on exactly these files, but it changed .github/workflows/verify.yml, which its own run reads, and that run did not pass every job main's full check runs outright, so main reruns only the lanes it did not pass on its first try: integration-2; the alpha reruns the journey lanes it did not pass on its first try: none.`,
    );
    expect(reason({ runs: [confirmed], total: 3001 })).toBe(
      `Batch run ${rehearsal.run} passed on exactly these files, but GitHub listed only part of its files, so it may have changed a check file its own run reads, and that run did not pass every job main's full check runs outright, so main reruns only the lanes it did not pass on its first try: integration-2; the alpha reruns the journey lanes it did not pass on its first try: none.`,
    );
    expect(reason({ tree: "d".repeat(40) })).toBe(
      `No run of batch pull request #${rehearsal.number} passed on exactly these files, so main's full check runs.`,
    );
  });

  // INF-4347's fix the captain started: "Check main again only for check
  // files the batch did not run, so the alpha does not re-run every journey."
  it("reuses the run of a batch whose changed check files that run never reads", () => {
    for (const changed of [
      { filename: ".github/workflows/release.yml" },
      { filename: ".github/workflows/main.yml" },
      { filename: ".github/workflows/ci.yml" },
      { filename: ".github/workflows/journeys.yml" },
      { filename: ".github/actions/linux-packages/action.yml" },
      // A check file moved out of its folder is one the run could not read.
      { filename: "docs/old-check.yml", previous_filename: ".github/workflows/old-check.yml" },
    ])
      expect(sorted({ files: [...files, changed], total: 3 }), changed.filename).toEqual({
        kind: "covered",
        run: rehearsal.run,
      });
  });

  // The captain, on INF-4893's fix 3: "Rerun only the checks a changed check
  // file drives."
  it("reuses the run of a batch that changed only what the Windows check drives", () => {
    const own = windowsOnlyCheckFiles(checkFiles);
    expect(own).toContain(".github/workflows/windows.yml");
    // An action other checks use too drives them as well.
    for (const path of [".github/actions/pnpm/action.yml", ".github/workflows/verify.yml"])
      expect(own, path).not.toContain(path);
    const changed = { filename: ".github/workflows/windows.yml" };
    expect(sorted({ files: [...files, changed], total: 3 })).toEqual({
      kind: "covered",
      run: rehearsal.run,
    });
    // The same batch that also changes a check file other checks read, and
    // passed only on its confirm, gets main's rerun of the lane it confirmed.
    expect(
      sorted({
        runs: [confirmed],
        files: [...files, changed, { filename: ".github/workflows/verify.yml" }],
        total: 4,
      }),
    ).toEqual(confirmedPartly);
    // A workflow that names a Windows-only action keeps it Windows-only; a shared one is not.
    const named = new Map(checkFiles);
    named.set(".github/actions/win-only/action.yml", "name: only windows\n");
    named.set(
      ".github/workflows/windows.yml",
      `${checkFiles.get(".github/workflows/windows.yml")}\n      - uses: ./.github/actions/win-only\n`,
    );
    expect(windowsOnlyCheckFiles(named)).toContain(".github/actions/win-only/action.yml");
    named.set(
      ".github/workflows/batch-checks.yml",
      `${checkFiles.get(".github/workflows/batch-checks.yml")}\n      - uses: ./.github/actions/win-only\n`,
    );
    expect(windowsOnlyCheckFiles(named)).not.toContain(".github/actions/win-only/action.yml");
  });

  it("reads the check files the batch's run reaches through its workflows and actions", () => {
    const read = batchRunCheckFiles(checkFiles);
    // The batch's workflow, what it calls, and what that calls in turn.
    for (const path of [
      BATCH_PULL_RUN,
      ".github/workflows/batch-checks.yml",
      ".github/workflows/verify.yml",
      ".github/workflows/source-journeys.yml",
      ".github/workflows/linux-startup.yml",
      // Used from a checkout in another folder: ./Application Support/firstmate/.github/actions/pnpm.
      ".github/actions/pnpm/action.yml",
      // A whole action's folder, the file a step runs included.
      ".github/actions/electron-download/zips.mjs",
    ])
      expect(read, path).toContain(path);
    for (const path of [".github/workflows/release.yml", ".github/workflows/main.yml"])
      expect(read, path).not.toContain(path);
    const named = new Map(checkFiles);
    const checks = ".github/workflows/batch-checks.yml";
    named.set(
      checks,
      `# The alpha's own check is .github/workflows/release.yml.\n${checkFiles.get(checks)}`,
    );
    expect(batchRunCheckFiles(named)).not.toContain(".github/workflows/release.yml");
    named.set(
      checks,
      `${checkFiles.get(checks)}\n      - run: cat .github/workflows/release.yml\n`,
    );
    expect(batchRunCheckFiles(named)).toContain(".github/workflows/release.yml");
  });

  it("reads the merged pull request, its files and its own run from GitHub", async () => {
    const merge = "5d8e2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d";
    // An outside pull request the batch carried, which GitHub may name with the batch's merge.
    let carried: object[] = [];
    const github = {
      rest: {
        repos: {
          listPullRequestsAssociatedWithCommit: async ({ commit_sha }: { commit_sha: string }) => ({
            data:
              commit_sha === merge
                ? [
                    ...carried,
                    {
                      number: rehearsal.number,
                      merge_commit_sha: merge,
                      head: {
                        ref: rehearsal.branch,
                        sha: rehearsal.head,
                        repo: { full_name: REPOSITORY },
                      },
                      base: { ref: "main", repo: { full_name: REPOSITORY } },
                    },
                  ]
                : [],
          }),
        },
        pulls: {
          get: async ({ pull_number }: { pull_number: number }) => {
            expect(pull_number).toBe(rehearsal.number);
            return { data: { changed_files: files.length } };
          },
          listFiles: "files",
        },
        actions: { listWorkflowRuns: "runs", listJobsForWorkflowRun: "jobs" },
      },
      paginate: async (method: string, parameters: Record<string, unknown>) => {
        if (method === "files") return files;
        if (method === "runs") {
          expect(parameters).toMatchObject({
            workflow_id: "batch-pull-request.yml",
            head_sha: rehearsal.head,
            event: "pull_request",
          });
          // A run of another version of the branch is not this version's.
          return [{ ...run("success"), id: 7, head_sha: "e".repeat(40) }, run("success")];
        }
        expect(parameters).toMatchObject({ run_id: rehearsal.run, filter: "latest" });
        return passed.jobs;
      },
    };
    const push = { sha: merge, tree: rehearsal.tree, checkFiles };
    expect(verdictOf(await readMainPush(github, repo, push))).toEqual({
      kind: "covered",
      run: rehearsal.run,
    });
    expect(verdictOf(await readMainPush(github, repo, { ...push, tree: "d".repeat(40) }))).toEqual({
      kind: "full",
    });
    // Intent: INF-7279's approved plan, a batch carrying an outside pull request merges as the
    // batch it is: its push reuses the batch's own run, never left to the next batch as an outside merge.
    carried = [
      {
        number: 111,
        merge_commit_sha: merge,
        head: { ref: "patch-1", sha: "f".repeat(40), repo: { full_name: "someone/infinitary" } },
        base: { ref: "main", repo: { full_name: REPOSITORY } },
      },
    ];
    expect(verdictOf(await readMainPush(github, repo, push))).toEqual({
      kind: "covered",
      run: rehearsal.run,
    });
    carried = [];
    // A fork's branch of that name is no batch: main's sort reads it as an
    // outside pull request (below).
    // A commit that merged no pull request is checked in full.
    expect((await readMainPush(github, repo, { ...push, sha: rehearsal.base })).reason).toBe(
      "GitHub named no pull request this commit merged, so main's full check runs.",
    );
    expect(verdictOf(await readMainPush(github, repo, { ...push, sha: rehearsal.base }))).toEqual({
      kind: "full",
    });
  });
});

// INF-6982, the captain: "make outside PRs not trigger this at all, and
// simply ride my next alpha cut from my batches". A push that merged an
// outside pull request is left to the next batch, once main's check
// accounted for the commit before it.
describe("main's check leaving a push that merged an outside pull request to the next batch", () => {
  const merge = "7c1e9a4b2d3f5061728394a5b6c7d8e9f0a1b2c3";
  const parent = "3b5d7f9a1c2e4f6081a2b3c4d5e6f708192a3b4c";
  const outsidePull = (from: string | null, branch = "fix-card-spacing") => ({
    number: 93,
    merge_commit_sha: merge,
    head: { ref: branch, sha: "f".repeat(40), repo: from === null ? null : { full_name: from } },
    base: { ref: "main", repo: { full_name: REPOSITORY } },
  });
  const mainRun = (conclusion: string | null, status = "completed") => ({
    id: 45600000001,
    head_sha: parent,
    event: "push",
    status,
    conclusion,
  });
  type MainRun = ReturnType<typeof mainRun>;
  const githubOf = ({
    pull = outsidePull("someone/infinitary") as ReturnType<typeof outsidePull> | undefined,
    runs = [] as MainRun[],
    jobs = [] as string[],
  }) => ({
    rest: {
      repos: {
        listPullRequestsAssociatedWithCommit: async ({ commit_sha }: { commit_sha: string }) => ({
          data: commit_sha === merge && pull ? [pull] : [],
        }),
        getCommit: async ({ ref }: { ref: string }) => {
          expect(ref).toBe(merge);
          return { data: { sha: merge, parents: [{ sha: parent }] } };
        },
      },
      actions: {
        listWorkflowRuns: async (parameters: Record<string, unknown>) => {
          expect(parameters).toMatchObject({
            workflow_id: "main.yml",
            head_sha: parent,
            event: "push",
          });
          return { data: { workflow_runs: runs } };
        },
        listJobsForWorkflowRun: async ({ run_id }: { run_id: number }) => {
          expect(run_id).toBe(45600000001);
          return {
            data: jobs.map((name) => ({ name, status: "completed", conclusion: "cancelled" })),
          };
        },
      },
    },
    paginate: async <T>(list: (parameters: T) => Promise<{ data: unknown[] }>, parameters: T) =>
      (await list(parameters)).data,
  });
  const push = { sha: merge, tree: rehearsal.tree, checkFiles };
  const sort = async (input: Parameters<typeof githubOf>[0]) =>
    verdictOf(await readMainPush(githubOf(input), repo, push));
  // The jobs main.yml's own run shows on a push it leaves to the next batch.
  const left = runJobNames("main.yml", {
    github: { event_name: "push", sha: parent },
    needs: {
      find: { outputs: { alphas: "[]", waited: "false" } },
      sort: { outputs: { kind: "outside", pull: "64" } },
    },
  });

  it("leaves it to the next batch once main's run before it checked its commit or left it too", async () => {
    expect(await sort({ runs: [mainRun("success")] })).toEqual({ kind: "outside", pull: 93 });
    expect(await sort({ runs: [mainRun("failure")] })).toEqual({ kind: "outside", pull: 93 });
    // Two outside merges in a row: the run before was itself left.
    expect(left).toContain("Main push · Left to the next batch (pull request 64)");
    expect(await sort({ runs: [mainRun("cancelled")], jobs: left })).toEqual({
      kind: "outside",
      pull: 93,
    });
    // A fork's branch named like a batch is no batch, so it has no run to reuse.
    expect(
      await sort({
        pull: outsidePull("someone/infinitary", rehearsal.branch),
        runs: [mainRun("success")],
      }),
    ).toEqual({ kind: "outside", pull: 93 });
    // A pull request from a copy since deleted is still an outside one.
    expect(await sort({ pull: outsidePull(null), runs: [mainRun("success")] })).toEqual({
      kind: "outside",
      pull: 93,
    });
  });

  it("checks it in full when main's check never accounted for the commit before it", async () => {
    // A batch whose waiting run a newer push replaced shows no job at all.
    expect(await sort({ runs: [mainRun("cancelled")] })).toEqual({ kind: "full" });
    // One that cancelled itself after its alpha wait, because main moved, or
    // a paused one, shows the wait's jobs and no left job.
    const waited = runJobNames("main.yml", {
      github: { event_name: "push", sha: parent },
      // It waited for the alpha cut from main run 204, as alpha-wait.yml names it.
      needs: {
        find: { outputs: { alphas: "[204]", waited: "true" } },
        sort: { outputs: { kind: "full" } },
      },
    }).filter((name) => name.includes("Alpha cut wait"));
    expect(waited.length).toBeGreaterThan(0);
    expect(await sort({ runs: [mainRun("cancelled")], jobs: waited })).toEqual({ kind: "full" });
    // Still running, or no run at all, such as a docs-only push.
    expect(await sort({ runs: [mainRun(null, "in_progress")] })).toEqual({ kind: "full" });
    expect(await sort({ runs: [] })).toEqual({ kind: "full" });
  });

  it("never leaves a pull request from the project's own branch", async () => {
    expect(await sort({ pull: outsidePull(REPOSITORY), runs: [mainRun("success")] })).toEqual({
      kind: "full",
    });
  });
});

import { setCurrentLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { describe, expect, it } from "vitest";
import { stub } from "../../../../../tests/helpers/githubForgeStub";
import { checkSnapshotSummary } from "../../../../shared/checkSnapshot";

describe("GitHub pull request check ownership (issue #89)", () => {
  it.each([true, false])(
    "keeps shared-head runs on their own PR (GitHub includes PR links: %s)",
    async (withLinks) => {
      const change = {
        number: 1906,
        url: null,
        branch: "renovate/major-i18n",
        headSha: "feedbeef",
      };
      const original = {
        id: 44058666404,
        name: "CI",
        head_branch: change.branch,
        head_repository: { full_name: "octo/meter" },
        event: "pull_request",
        run_number: 819,
        workflow_id: 386227718,
        check_suite_id: 107973566509,
        status: "completed",
        pull_requests: withLinks ? [{ number: 1906 }] : [],
      };
      const duplicate = {
        ...original,
        id: 44062516965,
        head_branch: "fm/task-alias",
        run_number: 820,
        check_suite_id: 107973566510,
        pull_requests: withLinks ? [{ number: 1948 }] : [],
      };
      const job = (suite: number, conclusion: string) => ({
        name: "Browser invariants",
        status: "completed",
        conclusion,
        check_suite: { id: suite },
      });
      let foreign = duplicate;
      const request = {
        number: change.number,
        head: { sha: change.headSha, ref: change.branch, repo: { full_name: "octo/meter" } },
      };
      let requests = [request];
      const { forge } = await stub({
        "GET /repos/octo/meter/pulls": () => ({ json: requests }),
        "GET /repos/octo/meter/commits/feedbeef/check-runs": () => ({
          json: {
            check_runs: [
              job(original.check_suite_id, "success"),
              job(duplicate.check_suite_id, "failure"),
            ],
          },
        }),
        "GET /repos/octo/meter/commits/feedbeef/status": () => ({ json: { statuses: [] } }),
        "GET /repos/octo/meter/actions/runs": () => ({
          json: { total_count: 2, workflow_runs: [foreign, original] },
        }),
      });
      const read = await forge.checks(change);
      expect({
        complete: read.complete,
        checks: read.items.map(({ state, run }) => [state, run]),
      }).toEqual({ complete: true, checks: [["success", 44058666404]] });
      if (withLinks) {
        // Once the duplicate closes, GitHub can link its run only to the surviving request.
        foreign = { ...duplicate, pull_requests: original.pull_requests };
        expect((await forge.checks(change)).items.map((job) => [job.state, job.run])).toEqual([
          ["success", original.id],
        ]);
      }
      // The same source branch in a different fork can also share this head.
      foreign = {
        ...duplicate,
        head_branch: change.branch,
        head_repository: { full_name: "someone/meter" },
        pull_requests: original.pull_requests,
        status: "queued",
      };
      const withForeignQueued = await forge.checks(change);
      expect(withForeignQueued.items.map((job) => job.run)).toEqual([original.id]);
      if (!withLinks) {
        requests = [...requests, { ...request, number: 1948 }];
        // The crew reads this reason, so it stays English whatever the app speaks (docs/i18n.md).
        setCurrentLanguage("de");
        try {
          expect(await forge.checks(change)).toMatchObject({
            complete: false,
            items: [],
            problem: "GitHub did not identify the pull request for some workflow runs.",
          });
        } finally {
          setCurrentLanguage(SOURCE_LANGUAGE);
        }
      }
    },
  );

  it.each([false, true])(
    "disambiguates shared-head PR links unless they name the same source (same source: %s)",
    async (sameSource) => {
      const change = { number: 1906, url: null, branch: "work/selected", headSha: "feedbeef" };
      const shared = [
        { number: 1906, head: { ref: change.branch, repo: { id: 17 } } },
        {
          number: 1948,
          head: { ref: sameSource ? change.branch : "work/alias", repo: { id: 17 } },
        },
      ];
      const first = {
        id: 1,
        check_suite_id: 11,
        workflow_id: 6,
        event: "pull_request",
        run_number: 1,
        status: "completed",
        head_branch: change.branch,
        head_repository: { id: 17, full_name: "octo/meter" },
        pull_requests: shared,
      };
      const second = {
        ...first,
        id: 2,
        check_suite_id: 12,
        run_number: 2,
        head_branch: shared[1]?.head.ref,
      };
      const job = (suite: number, conclusion: string) => ({
        name: "Build",
        status: "completed",
        conclusion,
        check_suite: { id: suite },
      });
      const { forge } = await stub({
        "GET /repos/octo/meter/commits/feedbeef/check-runs": () => ({
          json: { check_runs: [job(11, "success"), job(12, "failure")] },
        }),
        "GET /repos/octo/meter/commits/feedbeef/status": () => ({ json: { statuses: [] } }),
        "GET /repos/octo/meter/actions/runs": () => ({
          json: { total_count: 2, workflow_runs: [second, first] },
        }),
      });
      const read = await forge.checks(change);
      expect({
        complete: read.complete,
        jobs: read.items.map(({ state, run }) => [state, run]),
      }).toEqual(
        sameSource ? { complete: false, jobs: [] } : { complete: true, jobs: [["success", 1]] },
      );
    },
  );
});

describe("an earlier workflow run's checks", () => {
  it("lets later passing runs decide a cancelled matrix check that kept its template name (INF-12323)", async () => {
    // The Android workflow's runs at the stalled version as GitHub listed
    // them: the workflow's concurrency cancelled two of three identical
    // requests before their matrix expanded, and three later runs passed.
    const head = "800210ea1e751e235d5896065f0b39c6d047f6a7";
    const android = 440057129;
    const [r388, r387, r384, r383, r382, r381] = [
      132143973280, 132143530130, 132139068460, 132134971326, 132134960193, 132134949859,
    ];
    const runs: [number, string, number, number, string][] = [
      [48880445153, "android · affected request", 388, r388, "success"],
      [48880275467, "android", 387, r387, "success"],
      [48878624471, "android", 384, r384, "success"],
      [48877116974, "android", 383, r383, "success"],
      [48877113114, "android", 382, r382, "cancelled"],
      [48877109588, "android", 381, r381, "cancelled"],
    ];
    const template =
      // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub names a matrix job it cancelled before expanding it this way.
      "${{ (inputs.trigger || 'Manual request') }} · Android journeys (emulator; job ${{ matrix.number }}/${{ needs.request.outputs.count }})";
    const build = "Manual request · Android build, JVM tests and pictures (Linux)";
    const choose = "Manual request · Choose the Android journeys (Linux)";
    const journeys = (job: string) => `Manual request · Android journeys (emulator; job ${job})`;
    const checkRuns: [number, string, string][] = [
      [r388, journeys("1/4"), "success"],
      [r388, journeys("2/4"), "success"],
      [r388, journeys("3/4"), "success"],
      [r388, journeys("4/4"), "success"],
      [r388, build, "success"],
      [r388, choose, "success"],
      [r387, journeys("1/1"), "success"],
      [r387, choose, "success"],
      [r387, build, "success"],
      [r384, journeys("1/1"), "success"],
      [r384, build, "success"],
      [r384, choose, "success"],
      [r383, journeys("1/1"), "success"],
      [r383, choose, "success"],
      [r383, build, "success"],
      [r382, template, "cancelled"],
      [r382, choose, "cancelled"],
      [r382, build, "cancelled"],
      [r381, template, "cancelled"],
      [r381, choose, "cancelled"],
      [r381, build, "cancelled"],
    ];
    let latest: { status: string; conclusion: string | null } = {
      status: "completed",
      conclusion: "success",
    };
    let later = runs;
    let checks = checkRuns;
    // A check's id is its job's: run 382's template job as GitHub's jobs list
    // gave it, cancelled with no runner and no steps.
    const id = (at: number) => 60_000 + at;
    const stalled = id(checkRuns.findIndex(([suite, name]) => suite === r382 && name === template));
    let stalledJob: { runner_id: number | null; runner_name: string | null; steps: unknown[] } = {
      runner_id: null,
      runner_name: null,
      steps: [],
    };
    const { forge, seen } = await stub({
      [`GET /repos/octo/meter/commits/${head}/check-runs`]: () => ({
        json: {
          total_count: checks.length,
          check_runs: checks.map(([suite, name, conclusion]) => ({
            id: id(checkRuns.findIndex((row) => row[0] === suite && row[1] === name)),
            name,
            status: "completed",
            conclusion,
            check_suite: { id: suite },
          })),
        },
      }),
      "GET /repos/octo/meter/actions/runs/48877113114/jobs": () => ({
        json: {
          total_count: 1,
          jobs: [
            {
              id: stalled,
              name: template,
              run_id: 48877113114,
              run_attempt: 1,
              status: "completed",
              conclusion: "cancelled",
              ...stalledJob,
            },
          ],
        },
      }),
      [`GET /repos/octo/meter/commits/${head}/status`]: () => ({ json: { statuses: [] } }),
      "GET /repos/octo/meter/actions/runs": () => ({
        json: {
          total_count: later.length,
          workflow_runs: later.map(([id, name, run_number, check_suite_id, conclusion]) => ({
            id,
            name,
            run_number,
            workflow_id: android,
            event: "workflow_dispatch",
            check_suite_id,
            head_sha: head,
            ...(id === 48880445153 ? latest : { status: "completed", conclusion }),
          })),
        },
      }),
    });
    const branch = "inf/repo-rule-android-journey-harness-and-phase-1-bd1b";
    const read = async () => {
      const facts = await forge.checks({ url: null, branch, headSha: head });
      return checkSnapshotSummary({ headSha: head, ...facts, absenceDeclared: false });
    };

    // Run 388's six checks and run 387's single-job journeys; every other
    // name a later run repeats is decided there.
    expect(await read()).toMatchObject({ overall: "green", words: "7 passed" });
    // Only the run left with an undecided cancelled check has its jobs read.
    const jobReads = () => seen.filter(({ url }) => url.includes("/jobs")).map(({ url }) => url);
    expect(jobReads()).toEqual([
      "/repos/octo/meter/actions/runs/48877113114/jobs?per_page=100&page=1",
    ]);

    // A job that had started, as one GitHub cancels past its timeout-minutes
    // does, keeps holding though later runs passed.
    stalledJob = { runner_id: 7, runner_name: "android-emulator-1", steps: [{ number: 1 }] };
    expect(await read()).toMatchObject({ overall: "red", words: "7 passed · 1 cancelled" });
    stalledJob = { runner_id: null, runner_name: null, steps: [] };

    // While a later run is still going, the cancelled check waits for it.
    latest = { status: "in_progress", conclusion: null };
    expect((await read()).overall).toBe("pending");

    // With only the two cancelled runs listed, run 382 is the newest and its
    // own cancelled checks hold.
    latest = { status: "completed", conclusion: "success" };
    later = runs.slice(4);
    checks = checkRuns.filter(([suite]) => suite === r382 || suite === r381);
    expect(await read()).toMatchObject({ overall: "red", words: "3 cancelled" });

    // A failure keeps holding: a later run that passed without its name decides nothing.
    later = runs;
    checks = checkRuns.map(([suite, name, conclusion]) =>
      suite === r382 && name === template
        ? ([suite, name, "failure"] as [number, string, string])
        : ([suite, name, conclusion] as [number, string, string]),
    );
    expect(await read()).toMatchObject({ overall: "red", words: "7 passed · 1 failed" });
  });

  it("sets aside a never-started cancelled job only for a passing run of its own workflow and event (INF-12323)", async () => {
    type Run = { id: number; workflow: number; event: string; conclusion: string };
    let workflowRuns: Run[] = [];
    let earlier = "cancelled";
    // Run 41's linux-checks job, cancelled before a runner took it.
    const job = {
      id: 4100,
      run_id: 41,
      status: "completed",
      conclusion: "cancelled",
      runner_id: null as number | null,
      runner_name: null,
      steps: [] as unknown[],
    };
    const { forge } = await stub({
      "GET /repos/octo/meter/commits/feedbeef/check-runs": () => ({
        json: {
          check_runs: [
            {
              id: 4100,
              name: "linux-checks",
              status: "completed",
              conclusion: earlier,
              check_suite: { id: 410 },
            },
            { id: 9, name: "lint", status: "completed", conclusion: "success" },
          ],
        },
      }),
      "GET /repos/octo/meter/commits/feedbeef/status": () => ({ json: { statuses: [] } }),
      "GET /repos/octo/meter/actions/runs": () => ({
        json: {
          total_count: workflowRuns.length,
          workflow_runs: workflowRuns.map((run) => ({
            ...run,
            check_suite_id: run.id * 10,
            workflow_id: run.workflow,
            run_number: run.id,
            status: "completed",
            head_sha: "feedbeef",
          })),
        },
      }),
      "GET /repos/octo/meter/actions/runs/41/jobs": () => ({
        json: { total_count: 1, jobs: [job] },
      }),
    });
    // Read as a branch with no number, where every event's runs reach the reader.
    const read = async () => {
      const facts = await forge.checks({ url: null, branch: "b", headSha: "feedbeef" });
      return checkSnapshotSummary({ headSha: "feedbeef", ...facts, absenceDeclared: false })
        .overall;
    };
    const run = (id: number, conclusion: string, workflow = 7, event = "pull_request"): Run => ({
      id,
      workflow,
      event,
      conclusion,
    });
    const first = run(41, "cancelled");

    // A later run of its workflow and event that passed without its name sets it aside.
    workflowRuns = [run(42, "success"), first];
    expect(await read()).toBe("green");
    // One that finished cancelled does not.
    workflowRuns = [run(42, "cancelled"), first];
    expect(await read()).toBe("red");
    // Nor does a passing run of another workflow or another event.
    for (const other of [run(43, "success", 8), run(43, "success", 7, "push")]) {
      workflowRuns = [other, run(42, "cancelled"), first];
      expect(await read()).toBe("red");
    }
    // A job that started, as one GitHub cancels past its timeout-minutes, keeps holding.
    workflowRuns = [run(42, "success"), first];
    job.runner_id = 9;
    job.steps = [{ number: 1 }];
    expect(await read()).toBe("red");
    // So does a failure, whatever its job record says.
    job.runner_id = null;
    job.steps = [];
    earlier = "failure";
    expect(await read()).toBe("red");
  });
});

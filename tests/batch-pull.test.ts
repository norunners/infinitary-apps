import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { BATCH_BRANCH, BATCH_PULL_CHECKS, BATCH_PULL_RUN } from "../scripts/batch-pull.mjs";
import { selectLanes } from "../scripts/check-lanes.mjs";
import {
  confirmedRun,
  FAILED_JOB,
  groupConfirmOf,
  type Job,
  PASSED,
  passedRun,
  pullRequest,
  REPOSITORY,
  rehearsal,
  workflow,
} from "./helpers/batchPullFixtures";
import { runJobNames, type Scenario } from "./helpers/ciJobNames";
import { workflowString, workflowValue } from "./helpers/releaseWorkflows";

// INF-3759's approved plan, pieces 2 and 3 (the captain: "Approve and build",
// "all seven answers as proposed"): a pull request whose branch starts with
// infinitary-batch/ and comes from this repository itself runs the swept
// batch and ends in the job that names the tree, and main's sort and the
// alpha's proof accept that run, reusing it only when the batch changed no
// file its own check is made of (docs/testing.md, "A batch pull request").
// What the batch's checks run is held in tests/batch.test.ts.

describe("batch-pull-request.yml", () => {
  const file = workflow("batch-pull-request.yml");
  const starts = (github: ReturnType<typeof pullRequest>) =>
    workflowValue(String(file.jobs.checks?.if), { github });

  it("starts the swept batch only for a batch branch of this repository itself", () => {
    expect(BATCH_PULL_RUN).toBe(".github/workflows/batch-pull-request.yml");
    expect(rehearsal.branch.startsWith(BATCH_BRANCH)).toBe(true);
    expect(Object.keys(file.on)).toEqual(["pull_request"]);
    expect(starts(pullRequest(rehearsal.branch))).toBe(true);
    // A fork's branch of that name never reaches this project's own Mac.
    expect(starts(pullRequest(rehearsal.branch, "someone/infinitary"))).toBe(false);
    // Every other pull request starts the file and skips its one job.
    expect(starts(pullRequest("fm/task-573def9c"))).toBe(false);
    expect(starts(pullRequest("batch/infinitary-batch/x"))).toBe(false);
    // A batch is checked against main, which its last job names.
    expect(starts(pullRequest(rehearsal.branch, REPOSITORY, "release"))).toBe(false);
    expect(
      runJobNames("batch-pull-request.yml", { github: pullRequest("fm/task-573def9c") }),
    ).toEqual([]);
  });

  // The captain's pick on INF-3759, "the pushed branch": a change's check is
  // the run the push of its own branch started, so a batch pull request,
  // whose changes each ran that check already, runs the batch's checks alone.
  it("leaves the change's own check to each change's pushed branch", () => {
    const ci = workflow("ci.yml");
    // The change's check is jobs side by side (INF-5577's review, with the
    // browser tests of INF-7808's velocity review), which start or skip
    // together.
    const change = (github: Record<string, unknown>) => {
      const starts = ["code-checks", "reached-tests", "browser-tests", "build"].map((id) =>
        workflowValue(String(ci.jobs[id]?.if), { github, inputs: {} }),
      );
      expect(new Set(starts).size, JSON.stringify(github)).toBe(1);
      return starts[0];
    };
    // Every pull request runs the batch's checks or the change's check. A
    // fork's pull request never starts the batch's checks; it runs the
    // change's check on GitHub's own machines (docs/public-ci.md, "Outside
    // contributors"), as release-workflows-pr-checks.test.ts holds.
    for (const pull of [
      pullRequest(rehearsal.branch),
      pullRequest(rehearsal.branch, "someone/infinitary"),
      pullRequest("fm/task-573def9c"),
      pullRequest("batch/infinitary-batch/x"),
      pullRequest(rehearsal.branch, REPOSITORY, "release"),
    ])
      expect(
        change(pull),
        `${pull.head_ref} from ${pull.event.pull_request.head.repo.full_name}`,
      ).toBe(!starts(pull));
    expect(change(pullRequest(rehearsal.branch))).toBe(false);
    // A task's branch starts the change's check at each push, named by the
    // naming runbook's words or fm/task-<id> from before. The push of
    // the batch's own branch starts nothing, so the batch's checks are the
    // one run its pull request started.
    const pushStarts = (branch: string) =>
      ci.on.push!.branches!.some((pattern) => posix.matchesGlob(branch, pattern));
    expect(pushStarts("fm/task-573def9c")).toBe(true);
    expect(pushStarts("inf/branch-names-runbook-573d")).toBe(true);
    expect(pushStarts(rehearsal.branch)).toBe(false);
    // The captain's naming choice from the velocity review: a check-only
    // branch uses tmp/ and does not start the task branch check on push.
    expect(pushStarts("tmp/check-windows-overlay")).toBe(false);
    expect(pushStarts("main")).toBe(false);
    expect(
      change({ event_name: "push", ref: "refs/heads/fm/task-573def9c", repository: REPOSITORY }),
    ).toBe(true);
  });

  it("checks the pull request's own version, which a later push replaces", () => {
    const checks = file.jobs.checks!;
    expect(checks.uses).toBe("./.github/workflows/batch-checks.yml");
    const github = pullRequest(rehearsal.branch);
    expect(workflowString(String(checks.with?.head), { github })).toBe(rehearsal.head);
    const { concurrency } = file as unknown as {
      concurrency: { group: string; "cancel-in-progress": boolean };
    };
    expect(concurrency["cancel-in-progress"]).toBe(true);
    expect(
      workflowString(concurrency.group, { github: { ref: `refs/pull/${rehearsal.number}/merge` } }),
    ).toBe(`batch-refs/pull/${rehearsal.number}/merge`);
  });
});

describe("batch-checks.yml", () => {
  const checks = workflow("batch-checks.yml");
  const verify = workflow("verify.yml");
  const inputs = { trigger: "Merge batch", head: rehearsal.head };

  it("runs every check on the batch's own version", () => {
    for (const id of ["sweep", "critical-path", "startup"]) {
      const call = checks.jobs[id]!.with!;
      expect(workflowString(String(call.ref), { inputs }), id).toBe(rehearsal.head);
      expect(workflowString(String(call.trigger), { inputs }), id).toBe("Merge batch");
    }
    // Each confirm runs the failed files on that version too: the later
    // one, and each test group's own in the sweep, on the version the
    // batch passes the sweep.
    const ref = workflowString(String(checks.jobs.sweep!.with!.ref), { inputs });
    for (const [job, contexts] of [
      [checks.jobs["confirm-later"]!, { inputs }],
      [
        verify.jobs["linux-tests-confirm"]!,
        { inputs: { ref }, github: { ref: "refs/heads/main" } },
      ],
    ] as const) {
      const checkouts = (job.steps ?? []).filter((step) =>
        step.uses?.startsWith("actions/checkout@"),
      );
      expect(checkouts.length).toBeGreaterThan(0);
      for (const step of checkouts)
        expect(workflowString(String(step.with?.ref), contexts)).toBe(rehearsal.head);
    }
  });

  it("confirms on the platform whose job failed once the checks ended", () => {
    const platforms = (jobs: string) =>
      workflowValue(
        String(
          (checks.jobs["confirm-later"] as { strategy: { matrix: { platform: string } } }).strategy
            .matrix.platform,
        ),
        { needs: { failures: { outputs: { jobs } } } },
      );
    expect(platforms(FAILED_JOB)).toEqual(["linux"]);
    for (const lane of [
      "Native tests, replay and package (Mac)",
      "Desktop journeys (Mac; group 2/6)",
      "Parallel journeys (Mac; group 3/6)",
    ]) {
      const mac = `Merge batch · Desktop checks / Merge batch · ${lane}`;
      expect(platforms(mac), lane).toEqual(["mac"]);
      expect(platforms(`${mac}\n${FAILED_JOB}`), lane).toEqual(["linux", "mac"]);
    }
  });

  it("names the tree in its last job once every check passed, or once every failed job's files passed their confirm", () => {
    const last = checks.jobs.passed!;
    const ends = (needs: Scenario["needs"], cancelled = false) =>
      workflowValue(
        String(last.if),
        { needs },
        { success: true, failure: false, always: true, cancelled },
      );
    expect(ends(passedRun.needs)).toBe(true);
    expect(ends(confirmedRun.needs)).toBe(true);
    const outputs = (left: string, grouped = "passed") => ({
      result: "success",
      outputs: { left, jobs: left === "confirm" ? "later" : "", files: "", grouped },
    });
    // Another job failed too, and the later confirm passed on it.
    expect(
      ends({
        ...confirmedRun.needs,
        failures: outputs("confirm"),
        "confirm-later": { result: "success" },
      }),
    ).toBe(true);
    // A test group's failed confirm, a later failure left unconfirmed or
    // no confirm answers, a failures job that could not read the run, and
    // a cancelled run name no tree.
    expect(ends({ ...confirmedRun.needs, failures: outputs("nothing", "failed") })).toBe(false);
    for (const later of ["failure", "skipped"])
      expect(
        ends({
          ...confirmedRun.needs,
          failures: outputs("confirm"),
          "confirm-later": { result: later },
        }),
      ).toBe(false);
    expect(ends({ ...confirmedRun.needs, failures: outputs("unanswerable") })).toBe(false);
    expect(ends({ ...confirmedRun.needs, failures: { result: "failure", outputs: {} } })).toBe(
      false,
    );
    expect(ends(passedRun.needs, true)).toBe(false);
    // INF-4243's pick: a batch that reaches the Windows installer passes only
    // with its Windows check, which no confirm of test files stands in for.
    const windows = { result: "success", outputs: { windows: "true" } };
    expect(
      ends({ ...passedRun.needs, "windows-paths": windows, windows: { result: "success" } }),
    ).toBe(true);
    expect(
      ends({ ...passedRun.needs, "windows-paths": windows, windows: { result: "failure" } }),
    ).toBe(false);
    expect(
      ends({ ...confirmedRun.needs, "windows-paths": windows, windows: { result: "failure" } }),
    ).toBe(false);
    // The approved Android plan (INF-10335): a batch that changes the Android app passes only with its Android checks.
    const seen = (android: string, result = "success") => ({ result, outputs: { android } });
    const withAndroid = (result: string, needs = passedRun.needs) =>
      ends({ ...needs, "android-paths": seen("true"), android: { result } });
    expect(withAndroid("success")).toBe(true);
    expect(withAndroid("failure")).toBe(false);
    expect(withAndroid("failure", confirmedRun.needs)).toBe(false);
    expect(ends({ ...passedRun.needs, "android-paths": seen("", "failure") })).toBe(false);
    // A held batch's repair skips the release notes check on its own branch
    // (ci.yml), so the batch passes only with its own notes job, which no
    // confirm of test files stands in for.
    for (const needs of [passedRun.needs, confirmedRun.needs])
      for (const result of ["failure", "skipped", "cancelled"])
        expect(ends({ ...needs, notes: { result } }), result).toBe(false);
    expect(runJobNames("batch-pull-request.yml", passedRun).at(-1)).toBe(PASSED);
    expect(runJobNames("batch-pull-request.yml", confirmedRun)).toEqual(
      expect.arrayContaining([
        groupConfirmOf(FAILED_JOB),
        `${BATCH_PULL_CHECKS}Merge batch · Read the failures`,
        PASSED,
      ]),
    );
    const reads = (needs: Scenario["needs"]) =>
      workflowValue(String(checks.jobs.failures!.if), { needs });
    expect(reads(passedRun.needs)).toBe(false);
    expect(reads(confirmedRun.needs)).toBe(true);
  });

  // INF-4382, and the captain's pick "Confirm a failed Linux test group as
  // soon as it fails, instead of after every Linux group ends": each Linux
  // test group's confirm starts beside its group, needing only what
  // linux-tests needs, and only the swept batch asks for it.
  it("confirms each Linux test group beside its group, needing only what the groups need, and cancels nothing", () => {
    expect(Object.keys(checks.jobs)).not.toContain("first-failure");
    expect(checks.jobs.sweep!.with!.confirm).toBe(true);
    const own = verify.jobs["linux-tests-confirm"]! as Job & {
      strategy: { matrix: { group: string[] } };
    };
    const groups = verify.jobs["linux-tests"]!;
    expect(own.needs).toBe(groups.needs);
    const runs = (job: Job, inputs: Record<string, unknown>) => {
      // verify.yml's request job selects a call's named lanes (scripts/check-lanes.mjs).
      const lanes = typeof inputs.lanes === "string" && inputs.lanes !== "" ? inputs.lanes : "";
      const request = lanes
        ? { outputs: { tests: JSON.stringify(selectLanes(JSON.parse(lanes)).tests) } }
        : {};
      return Boolean(workflowValue(String(job.if), { inputs, needs: { request } }));
    };
    // Wherever the test groups run, the batch's confirms run beside them, and
    // never where the groups do not run, which would leave a confirm waiting
    // for a group job that never comes.
    const sweepInputs = { ...checks.jobs.sweep!.with, part: "all" };
    for (const change of [
      {},
      { part: "journeys" },
      { mac_only: true },
      { installer_only: true },
      { installer_reuse: true },
      // The hosted Mac lane GitHub never placed, as batch-checks.yml's
      // mac-retry names it (scripts/batch-mac-retry.mjs).
      { lanes: '["mac"]' },
    ]) {
      const inputs = { ...sweepInputs, ...change };
      expect(runs(own, inputs), JSON.stringify(change)).toBe(runs(groups, inputs));
    }
    expect(runs(own, sweepInputs)).toBe(true);
    // Main's check and a release's call verify.yml without it.
    expect(runs(own, { ...sweepInputs, confirm: false })).toBe(false);
    expect(runs(own, { ...sweepInputs, confirm: null })).toBe(false);
    // One confirm for each test group, by the name linux-tests gives it.
    const groupNames = runJobNames("batch-pull-request.yml", confirmedRun)
      .filter((name) => / \(Linux(; group \d+\/\d+)?\)$/.test(name))
      .filter((name) =>
        /^Merge batch · Batch checks \/ Merge batch · Desktop checks \/ Merge batch · (Unit|Integration|Environment|Browser) /.test(
          name,
        ),
      );
    expect(groupNames).toHaveLength(8);
    expect(own.strategy.matrix.group.map((group) => groupConfirmOf(` · ${group}`))).toEqual(
      groupNames.map(groupConfirmOf),
    );
    for (const id of ["sweep", "critical-path", "startup"])
      expect(checks.jobs[id]!.needs, id).toBe("batch");
    const readsFailures = new Set(checks.jobs.failures?.needs);
    expect(readsFailures.has("mac-retry")).toBe(true);
    expect(readsFailures.has("sweep")).toBe(true);
    expect(readsFailures.has("critical-path")).toBe(true);
    expect(readsFailures.has("startup")).toBe(true);
    const later = (left: string) =>
      workflowValue(String(checks.jobs["confirm-later"]!.if), {
        needs: { failures: { outputs: { left } } },
      });
    expect(["confirm", "nothing", "unanswerable", ""].map(later)).toEqual([
      true,
      false,
      false,
      false,
    ]);
    // Each confirm runs the same rounds, keeping a failed round's evidence under a name of its own.
    for (const job of [checks.jobs["confirm-later"]!, own])
      expect(job.steps!.at(-1)!.uses).toBe(
        "./Application Support/firstmate/.github/actions/batch-confirm",
      );
  });
});

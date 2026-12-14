import { describe, expect, it } from "vitest";
import { failures, groupFailure } from "../scripts/batch-failures.mjs";
import {
  BATCH_PULL_CHECKS,
  BATCH_PULL_CONFIRM,
  BATCH_PULL_GROUP_CONFIRM,
} from "../scripts/batch-pull.mjs";
import { verifyBatchEvidence } from "../scripts/main-alpha-proof.mjs";
import {
  confirmedRun,
  FAILED_JOB,
  FAILED_LOG,
  githubOf,
  groupConfirmOf,
  jobsOf,
  outputsOf,
  PASSED,
  passedRun,
  playwrightLog,
  pullRequest,
  REPOSITORY,
  read,
  rehearsal,
  repo,
  run,
  workflow,
} from "./helpers/batchPullFixtures";
import { runJobNames, type Scenario } from "./helpers/ciJobNames";
import { workflowValue } from "./helpers/releaseWorkflows";

describe("the alpha's proof following a covered push to a batch pull request's run", () => {
  const proof = { runId: rehearsal.run, attempt: 1, url: run("success").html_url, journeys: true };

  it("accepts a run that passed every check on exactly the alpha source's files", () => {
    const jobs = jobsOf(passedRun);
    expect(verifyBatchEvidence(run("success"), jobs, REPOSITORY, rehearsal.tree)).toEqual(proof);
    expect(() => verifyBatchEvidence(run("success"), jobs, REPOSITORY, "d".repeat(40))).toThrow(
      "other files",
    );
    // A batch whose checks did not all run proves nothing.
    const short = jobs.filter((job) => !job.name.endsWith("(Mac)"));
    expect(() => verifyBatchEvidence(run("success"), short, REPOSITORY, rehearsal.tree)).toThrow(
      "every full-check owner",
    );
  });

  it("accepts a run that failed a check and passed its confirm, and no other failed run", () => {
    const failed = `${BATCH_PULL_CHECKS}${FAILED_JOB}`;
    const jobs = jobsOf(confirmedRun, [failed]);
    expect(verifyBatchEvidence(run("failure"), jobs, REPOSITORY, rehearsal.tree)).toEqual(proof);
    // The confirm failed, or never ran.
    const confirm = jobs.find((job) => job.name === groupConfirmOf(FAILED_JOB))!;
    expect(() =>
      verifyBatchEvidence(
        run("failure"),
        jobs.map((job) => (job === confirm ? { ...job, conclusion: "failure" } : job)),
        REPOSITORY,
        rehearsal.tree,
      ),
    ).toThrow("successful batch run");
    expect(() =>
      verifyBatchEvidence(
        run("failure"),
        jobs.map((job) => (job === confirm ? { ...job, conclusion: "skipped" } : job)),
        REPOSITORY,
        rehearsal.tree,
      ),
    ).toThrow("successful batch run");
  });

  it("refuses a run that is not a batch pull request's own", () => {
    const jobs = jobsOf(passedRun);
    for (const other of [
      { head_branch: "fm/task-573def9c" },
      { event: "workflow_dispatch" },
      { head_repository: { full_name: "someone/infinitary" } },
      { status: "in_progress" },
      { path: ".github/workflows/ci.yml" },
    ])
      expect(
        () =>
          verifyBatchEvidence({ ...run("success"), ...other }, jobs, REPOSITORY, rehearsal.tree),
        JSON.stringify(other),
      ).toThrow("successful batch run");
  });
});

// The approved replacement of the job that watched each batch run until its
// first failure (INF-4493's spec): each row is one way a batch run ends, with
// the verdict the run gave while that job read the first failure, its last
// job's pass or not, which the alpha's proof follows. The failures job, each
// Linux test group's own confirm and the alpha's proof read the row's jobs
// and logs as GitHub gives them, and the batch's verdict and the proof stay
// what they were.
describe("the batch's verdict and the alpha's proof, as they stood with the first-failure job", () => {
  const SWEEP = "Merge batch · Desktop checks / Merge batch · ";
  const unit = `${SWEEP}${FAILED_JOB.slice(FAILED_JOB.lastIndexOf(" · ") + " · ".length)}`;
  const macJourneys = `${SWEEP}Desktop journeys (Mac; group 2/6)`;
  const macNative = `${SWEEP}Native tests, replay and package (Mac)`;
  const linuxJourney = runJobNames("batch-pull-request.yml", passedRun)
    .findLast((name) => name.includes("App journeys (Linux; serial group "))
    ?.slice(BATCH_PULL_CHECKS.length);
  if (!linuxJourney) throw new Error("The batch did not list a Linux serial journey group");
  const codeChecks = `${SWEEP}Code checks and build (Linux)`;
  const noFile = "2026-11-08T08:05:48.9690171Z ##[error]Process completed with exit code 1.\n";
  // A Mac lane whose journey failed and whose package step failed after it:
  // the whole log names the journey's file.
  const mixed = `${playwrightLog("now-collapse.spec.ts")}2026-11-15T02:40:12.0000000Z ##[error]The universal app's package check failed.\n${noFile}`;

  type Row = {
    row: string;
    /** The verdict with the first-failure job: whether the batch's last job passed. */
    verdict: boolean;
    /** Each failed job of the checks (without the checks' lead) and its log; null is a log GitHub cannot give. */
    failed?: Record<string, string | null>;
    /** Jobs the code checks' stop cancelled. */
    cancelled?: string[];
    /** What each confirm's rounds did on the files it ran. */
    rounds?: { group?: string; linux?: string; mac?: string };
    runCancelled?: boolean;
  };
  const rows: Row[] = [
    { row: "every check passed", verdict: true },
    {
      row: "a Linux test group failed, and its files passed three rounds",
      verdict: true,
      failed: { [unit]: FAILED_LOG },
      rounds: { group: "success" },
    },
    {
      row: "a Linux test group failed, and its files failed again",
      verdict: false,
      failed: { [unit]: FAILED_LOG },
      rounds: { group: "failure" },
    },
    {
      row: "a Linux test group failed, and its log named no test file",
      verdict: false,
      failed: { [unit]: noFile },
    },
    {
      row: "a Linux test group failed, and GitHub could not give its log",
      verdict: false,
      failed: { [unit]: null },
    },
    {
      row: "a Linux test group and a Mac lane failed, and both passed their rounds",
      verdict: true,
      failed: { [unit]: FAILED_LOG, [macJourneys]: playwrightLog("now-collapse.spec.ts") },
      rounds: { group: "success", mac: "success" },
    },
    {
      row: "a Linux test group and a Mac lane failed, and the Mac lane's files failed again",
      verdict: false,
      failed: { [unit]: FAILED_LOG, [macJourneys]: playwrightLog("now-collapse.spec.ts") },
      rounds: { group: "success", mac: "failure" },
    },
    {
      row: "a grouped Mac journey failed, and only Linux could confirm its file",
      verdict: false,
      failed: { [macJourneys]: playwrightLog("devices-address.spec.ts") },
      rounds: { linux: "success" },
    },
    {
      row: "Mac and Linux journeys failed, and only the Linux confirmation passed",
      verdict: false,
      failed: {
        [macJourneys]: playwrightLog("devices-address.spec.ts"),
        [linuxJourney]: playwrightLog("main-thread-freeze.spec.ts"),
      },
      rounds: { linux: "success", mac: "failure" },
    },
    {
      row: "Mac and Linux journeys failed, and both confirmations passed",
      verdict: true,
      failed: {
        [macJourneys]: playwrightLog("devices-address.spec.ts"),
        [linuxJourney]: playwrightLog("main-thread-freeze.spec.ts"),
      },
      rounds: { linux: "success", mac: "success" },
    },
    {
      row: "a Mac lane failed a journey and its package step, and the journey passed three rounds",
      verdict: true,
      failed: { [macNative]: mixed },
      rounds: { mac: "success" },
    },
    {
      row: "a Linux journey failed, and its file passed three rounds",
      verdict: true,
      failed: { [linuxJourney]: playwrightLog("main-thread-freeze.spec.ts") },
      rounds: { linux: "success" },
    },
    {
      row: "a Linux journey failed, and its log named no test file",
      verdict: false,
      failed: { [linuxJourney]: noFile },
    },
    {
      row: "the code checks failed, and the stop cancelled the test groups",
      verdict: false,
      failed: { [codeChecks]: noFile },
      cancelled: [unit, macJourneys],
    },
    { row: "the run was cancelled", verdict: false, runCancelled: true },
  ];

  const resultOf = (names: string[], under: string) =>
    names.some((name) => name.startsWith(under)) ? "failure" : "success";

  /** The row's run end to end: its verdict and whether the alpha's proof accepts it. */
  async function replay({ failed = {}, cancelled = [], rounds = {}, runCancelled = false }: Row) {
    const failing = Object.keys(failed);
    const ended = [...failing, ...cancelled];
    const needs: NonNullable<Scenario["needs"]> = {
      batch: read,
      sweep: { result: resultOf(ended, "Merge batch · Desktop checks / ") },
      "critical-path": { result: resultOf(ended, "Merge batch · Critical-path journey / ") },
      startup: { result: resultOf(ended, "Merge batch · Linux startup / ") },
      notes: { result: resultOf(ended, "Merge batch · Release notes ") },
      "linux-tests": {
        result: cancelled.includes(unit)
          ? "cancelled"
          : failing.includes(unit)
            ? "failure"
            : "success",
      },
      "confirm-later": { result: "skipped" },
      // A batch that touches no Windows-relevant file, so its Windows check skips.
      "windows-paths": { result: "success", outputs: { windows: "false" } },
      windows: { result: "skipped" },
      "android-paths": { result: "success", outputs: { android: "false" } },
      android: { result: "skipped" },
      "mac-retry": { result: "skipped" },
    };
    const scenario = (): Scenario => ({
      github: pullRequest(rehearsal.branch),
      needs: { ...needs },
    });
    const conclusions = new Map<string, string>([
      ...failing.map((name) => [`${BATCH_PULL_CHECKS}${name}`, "failure"] as const),
      ...cancelled.map((name) => [`${BATCH_PULL_CHECKS}${name}`, "cancelled"] as const),
    ]);
    const logs = Object.fromEntries(
      Object.entries(failed).map(([name, log]) => [`${BATCH_PULL_CHECKS}${name}`, log]),
    );
    const listed = () =>
      runJobNames("batch-pull-request.yml", scenario()).map((name, index) => ({
        id: index + 1,
        name,
        run_id: rehearsal.run,
        run_attempt: 1,
        head_sha: rehearsal.head,
        status: "completed",
        conclusion: conclusions.get(name) ?? "success",
      }));
    for (const name of conclusions.keys())
      expect(
        listed().map((job) => job.name),
        name,
      ).toContain(name);
    // Each test group's own confirm, once its group ended (here every check has).
    for (const job of listed().filter((job) =>
      job.name.startsWith(`${BATCH_PULL_CHECKS}${BATCH_PULL_GROUP_CONFIRM}`),
    )) {
      const group = job.name.slice(`${BATCH_PULL_CHECKS}${BATCH_PULL_GROUP_CONFIRM}`.length);
      const { found } = await outputsOf((core) =>
        groupFailure({
          github: githubOf(listed(), logs),
          context: { repo, runId: rehearsal.run },
          core,
          group,
        }),
      );
      conclusions.set(
        job.name,
        found === "none" ? "success" : found === "confirm" ? rounds.group! : "failure",
      );
    }
    // Once every check ended, when one failed.
    let verdict = false;
    if (!runCancelled) {
      if (workflowValue(String(workflow("batch-checks.yml").jobs.failures!.if), { needs })) {
        const outputs = await outputsOf((core) =>
          failures({
            github: githubOf(listed(), logs),
            context: { repo, runId: rehearsal.run },
            core,
          }),
        );
        needs.failures = { result: "success", outputs };
        const results = listed()
          .filter((job) => job.name.startsWith(`${BATCH_PULL_CHECKS}${BATCH_PULL_CONFIRM}`))
          .map((job) => {
            const platform = job.name.endsWith("(Mac, later failures)") ? "mac" : "linux";
            const result = rounds[platform] ?? "skipped";
            conclusions.set(job.name, result);
            return result;
          });
        if (results.length)
          needs["confirm-later"] = {
            result: results.includes("failure")
              ? "failure"
              : results.every((result) => result === "success")
                ? "success"
                : "skipped",
          };
      } else needs.failures = { result: "skipped" };
      verdict = Boolean(
        workflowValue(String(workflow("batch-checks.yml").jobs.passed!.if), { needs }),
      );
    }
    const jobs = listed().filter((job) => job.name !== PASSED || verdict);
    const conclusion =
      ended.length || runCancelled ? (runCancelled ? "cancelled" : "failure") : "success";
    let proved = true;
    try {
      verifyBatchEvidence(run(conclusion), jobs, REPOSITORY, rehearsal.tree);
    } catch {
      proved = false;
    }
    return { verdict, proved };
  }

  for (const row of rows)
    it(`gives the same verdict when ${row.row}`, async () => {
      expect(await replay(row)).toEqual({ verdict: row.verdict, proved: row.verdict });
    });
});

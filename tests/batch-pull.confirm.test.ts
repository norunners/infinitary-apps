import { cpSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  confirmPlan,
  failedTestFiles,
  failures,
  groupConfirms,
  groupFailure,
  laterPlan,
} from "../scripts/batch-failures.mjs";
import { BATCH_PULL_CHECKS } from "../scripts/batch-pull.mjs";
import {
  confirmedRun,
  FAILED_FILE,
  FAILED_JOB,
  FAILED_LOG,
  githubOf,
  groupConfirmOf,
  type Job,
  jobsOf,
  outputsOf,
  playwrightLog,
  pullRequest,
  REPOSITORY,
  rehearsal,
  repo,
  workflow,
} from "./helpers/batchPullFixtures";
import type { Scenario } from "./helpers/ciJobNames";
import { githubScript, hookedClient, root } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

describe("a failed batch pull request's confirm plan", () => {
  const failed = `${BATCH_PULL_CHECKS}${FAILED_JOB}`;

  it("runs each failed job's failed files again, and nothing when a failed job named none", () => {
    expect(confirmPlan([{ name: failed, files: [FAILED_FILE] }])).toEqual({
      jobs: FAILED_JOB,
      files: FAILED_FILE,
    });
    expect(confirmPlan([])).toBe(null);
    // A job that failed for something no rerun of a test answers.
    expect(
      confirmPlan([
        { name: failed, files: [FAILED_FILE] },
        {
          name: `${BATCH_PULL_CHECKS}Merge batch · Linux startup / Merge batch · Automatic startup checks (Linux)`,
          files: [],
        },
      ]),
    ).toBe(null);
  });

  // Each log is a failed job's own closing lines: Vitest's FAIL line,
  // Playwright's list under its "N failed" line, and the line Vitest prints
  // for an unhandled error, which fails a run whose every test passed and
  // prints no FAIL line, colors and all.
  it("reads the failed test files from a job's log as each runner names them", () => {
    expect(failedTestFiles(FAILED_LOG)).toEqual([FAILED_FILE]);
    expect(
      failedTestFiles(
        "2026-11-07T19:20:01.0000000Z   1 failed\n2026-11-07T19:20:01.0000000Z     [application] › knowledge-references.spec.ts:41:3 › opens a saved reference\n",
      ),
    ).toEqual(["knowledge-references.spec.ts"]);
    expect(
      failedTestFiles(
        [
          "2026-11-08T08:05:33.8316852Z  \u001b[32m✓\u001b[39m \u001b[30m\u001b[45m integration \u001b[49m\u001b[39m tests/replay-gate-catches-lint.test.ts \u001b[2m(\u001b[22m\u001b[2m1 test\u001b[22m\u001b[2m)\u001b[22m\u001b[33m 5615\u001b[2mms\u001b[22m\u001b[39m",
          "2026-11-08T08:05:48.8700969Z Vitest caught 1 unhandled error during the test run.",
          '2026-11-08T08:05:48.8766094Z \u001b[31mThis error originated in "\u001b[1mtests/phone-scene-projection.test.ts\u001b[22m" test file. It doesn\'t mean the error was thrown inside the file itself, but while it was running.\u001b[39m',
          "2026-11-08T08:05:48.9690171Z ##[error]Process completed with exit code 1.",
        ].join("\n"),
      ),
    ).toEqual(["tests/phone-scene-projection.test.ts"]);
    // The files go to the confirm as one list separated by spaces, so a path
    // with a space is named nowhere rather than split, and an unhandled
    // error Vitest ties to no test file names none.
    expect(
      failedTestFiles(
        '2026-11-08T08:05:48.8766094Z This error originated in "tests/my file.test.ts" test file. It doesn\'t mean the error was thrown inside the file itself, but while it was running.\n',
      ),
    ).toEqual([]);
    expect(
      failedTestFiles(
        "2026-11-08T08:05:48.8700969Z Vitest caught 1 unhandled error during the test run.\n2026-11-08T08:05:48.8764393Z Error: setup failed\n",
      ),
    ).toEqual([]);
  });

  it("leaves to the later confirm only the jobs no test group's confirm took", () => {
    const later = `${BATCH_PULL_CHECKS}Merge batch · Desktop checks / Merge batch · Desktop journeys (Mac)`;
    const files = ["tests/e2e/knowledge-references.spec.ts"];
    expect(laterPlan([{ name: failed, files: [FAILED_FILE] }], [FAILED_JOB])).toEqual({
      left: "nothing",
    });
    expect(
      laterPlan(
        [
          { name: failed, files: [FAILED_FILE] },
          { name: later, files },
        ],
        [FAILED_JOB],
      ),
    ).toEqual({ left: "confirm", jobs: later.slice(BATCH_PULL_CHECKS.length), files: files[0] });
    // Nothing confirmed beside the groups: every failed job is the later confirm's.
    expect(laterPlan([{ name: failed, files: [FAILED_FILE] }], [])).toEqual({
      left: "confirm",
      jobs: FAILED_JOB,
      files: FAILED_FILE,
    });
    // A later job named no test file, or no failed job could be read.
    expect(laterPlan([{ name: later, files: [] }], [FAILED_JOB])).toEqual({ left: "unanswerable" });
    expect(laterPlan([], [])).toEqual({ left: "unanswerable" });
  });

  it("reads the run's failed jobs and their logs, leaving the confirms' own jobs out", async () => {
    const jobs = jobsOf(confirmedRun, [failed]);
    const confirm = jobs.find((job) => job.name === groupConfirmOf(FAILED_JOB))!;
    confirm.conclusion = "failure";
    const asked: number[] = [];
    const outputs = new Map<string, string>();
    const github = {
      rest: {
        actions: {
          listJobsForWorkflowRun: "jobs",
          downloadJobLogsForWorkflowRun: async ({ job_id }: { job_id: number }) => {
            asked.push(job_id);
            return { data: FAILED_LOG };
          },
        },
      },
      paginate: async (_method: string, parameters: { run_id: number }) => {
        expect(parameters.run_id).toBe(rehearsal.run);
        return jobs;
      },
    };
    const read = () =>
      failures({
        github,
        context: { repo, runId: rehearsal.run },
        core: {
          notice: () => {},
          setOutput: (name: string, value: string) => outputs.set(name, value),
        },
      });
    await read();
    expect(asked).toEqual([jobs.find((job) => job.name === failed)!.id]);
    // The group's confirm took its failed job, and failed.
    expect(Object.fromEntries(outputs)).toEqual({
      left: "nothing",
      jobs: "",
      files: "",
      grouped: "failed",
    });
    confirm.conclusion = "success";
    await read();
    expect(Object.fromEntries(outputs)).toEqual({
      left: "nothing",
      jobs: "",
      files: "",
      grouped: "passed",
    });
    // A group whose confirm never ran leaves its failed job to the later confirm.
    confirm.conclusion = "skipped";
    await read();
    expect(Object.fromEntries(outputs)).toEqual({
      left: "confirm",
      jobs: FAILED_JOB,
      files: FAILED_FILE,
      grouped: "passed",
    });
  });
});

describe("a Linux test group's own confirm", () => {
  const failed = `${BATCH_PULL_CHECKS}${FAILED_JOB}`;
  const group = FAILED_JOB.slice(FAILED_JOB.lastIndexOf(" · ") + " · ".length);
  const mac = `${BATCH_PULL_CHECKS}Merge batch · Desktop checks / Merge batch · Desktop journeys (Mac)`;

  it("reads only its own group's failed job's log, and confirms the files it names", async () => {
    const jobs = jobsOf(confirmedRun, [failed, mac]);
    const asked: string[] = [];
    const github = githubOf(
      jobs,
      { [failed]: FAILED_LOG, [mac]: playwrightLog("now-collapse.spec.ts") },
      asked,
    );
    const context = { repo, runId: rehearsal.run };
    expect(await outputsOf((core) => groupFailure({ github, context, core, group }))).toEqual({
      found: "confirm",
      files: FAILED_FILE,
    });
    expect(asked).toEqual([failed]);
    // Another group, which did not fail, confirms nothing and reads no log.
    expect(
      await outputsOf((core) =>
        groupFailure({ github, context, core, group: "Unit tests (Linux; group 1/3)" }),
      ),
    ).toEqual({ found: "none", files: "" });
    expect(asked).toEqual([failed]);
    // Its log named no test file, or GitHub could not give it.
    for (const log of [
      "2026-11-08T08:05:48.9690171Z ##[error]Process completed with exit code 1.\n",
      null,
    ])
      expect(
        await outputsOf((core) =>
          groupFailure({ github: githubOf(jobs, { [failed]: log }), context, core, group }),
        ),
      ).toEqual({ found: "unanswerable", files: "" });
  });

  it("leaves every failed job outside the test groups to the later confirm", () => {
    const jobs = jobsOf(confirmedRun, [failed, mac]);
    const failedJobs = [
      { name: failed, files: [FAILED_FILE] },
      { name: mac, files: ["now-collapse.spec.ts"] },
    ];
    const { confirmed, grouped } = groupConfirms(failedJobs, jobs);
    expect({ confirmed, grouped }).toEqual({ confirmed: [FAILED_JOB], grouped: "passed" });
    expect(laterPlan(failedJobs, confirmed)).toEqual({
      left: "confirm",
      jobs: mac.slice(BATCH_PULL_CHECKS.length),
      files: "now-collapse.spec.ts",
    });
  });

  // The captain's pick "Confirm a failed Linux test group as soon as it
  // fails, instead of after every Linux group ends". The rule: a group's
  // confirm reads its group's log only once that group's job ended, and then
  // answers it as the job ended. Bounded check: every reading order of up to
  // two readings before the job is listed and two while it waits (queued or
  // in progress), then each way it ends.
  it("waits for its own group's job alone, and reads its log only once it ended", async () => {
    const waiting = ["queued", "in_progress"] as const;
    const before: (typeof waiting)[number][][] = [[]];
    for (const first of waiting) {
      before.push([first]);
      for (const second of waiting) before.push([first, second]);
    }
    const ends = [
      { conclusion: "success", log: FAILED_LOG, expected: { found: "none", files: "" } },
      {
        conclusion: "failure",
        log: FAILED_LOG,
        expected: { found: "confirm", files: FAILED_FILE },
      },
      {
        conclusion: "cancelled",
        log: "2026-11-08T08:05:48.9690171Z ##[error]The operation was canceled.\n",
        expected: { found: "unanswerable", files: "" },
      },
    ];
    let cases = 0;
    for (const unlisted of [0, 1, 2])
      for (const states of before)
        for (const end of ends) {
          const others = jobsOf(confirmedRun).filter((job) => job.name !== failed);
          const own = { ...others[0]!, id: 9_001, name: failed };
          const readings = [
            ...Array.from({ length: unlisted }, () => null),
            ...states.map((status) => ({ ...own, status, conclusion: null })),
            { ...own, status: "completed", conclusion: end.conclusion },
          ];
          let at = 0;
          const events: string[] = [];
          const now = () => readings[Math.min(at, readings.length - 1)];
          const github = {
            rest: {
              actions: {
                listJobsForWorkflowRun: "jobs",
                getJobForWorkflowRun: async ({ job_id }: { job_id: number }) => {
                  events.push("job");
                  expect(job_id).toBe(own.id);
                  return { data: now() };
                },
                downloadJobLogsForWorkflowRun: async ({ job_id }: { job_id: number }) => {
                  events.push(`log ${now()?.status}`);
                  expect(job_id).toBe(own.id);
                  return { data: end.log };
                },
              },
            },
            paginate: async () => {
              events.push("jobs");
              const job = now();
              return job ? [...others, job] : others;
            },
          };
          const waits: number[] = [];
          const outputs = new Map<string, string>();
          await groupFailure({
            github,
            context: { repo, runId: rehearsal.run },
            core: {
              info: () => {},
              notice: () => {},
              setOutput: (name: string, value: string) => outputs.set(name, value),
            },
            group,
            wait: async (seconds) => {
              waits.push(seconds);
              at++;
            },
          });
          const label = `${unlisted} unlisted, ${states.join(" ") || "none waiting"}, ${end.conclusion}`;
          expect(Object.fromEntries(outputs), label).toEqual(end.expected);
          expect(waits, label).toEqual(Array.from({ length: readings.length - 1 }, () => 120));
          // The run's jobs are listed until the group's job is there, then that one job is read.
          expect(events, label).toEqual([
            ...Array.from({ length: unlisted + 1 }, () => "jobs"),
            ...Array.from({ length: states.length }, () => "job"),
            ...(end.conclusion === "success" ? [] : ["log completed"]),
          ]);
          cases++;
        }
    expect(cases).toBe(3 * 7 * 3);
  });

  // GitHub's Re-run failed jobs runs a failed group again, and its dependents,
  // but not a confirm that passed, since the confirm no longer needs its
  // group. The rule: a group's confirm takes that group's failed job only
  // when the confirm ran in the job's own run attempt or a later one.
  // Bounded check: every pair of attempts from 1 to 3, with each way a
  // confirm can end.
  it("takes a failed group only from a confirm of its own attempt or a later one", () => {
    const confirmName = groupConfirmOf(FAILED_JOB);
    let cases = 0;
    for (const groupAttempt of [1, 2, 3])
      for (const confirmAttempt of [1, 2, 3])
        for (const conclusion of ["success", "failure", "skipped"]) {
          const jobs = jobsOf(confirmedRun, [failed]).map((job) =>
            job.name === confirmName ? { ...job, run_attempt: confirmAttempt, conclusion } : job,
          );
          const failedJobs = [{ name: failed, files: [FAILED_FILE], run_attempt: groupAttempt }];
          const { confirmed } = groupConfirms(failedJobs, jobs);
          const answered = conclusion !== "skipped" && confirmAttempt >= groupAttempt;
          expect(confirmed, `${groupAttempt} ${confirmAttempt} ${conclusion}`).toEqual(
            answered ? [FAILED_JOB] : [],
          );
          expect(laterPlan(failedJobs, confirmed).left).toBe(answered ? "nothing" : "confirm");
          cases++;
        }
    expect(cases).toBe(27);
  });
});

// Batch run 47241410907: GitHub answered a test group's confirm's read of
// the run's jobs 502 after about ten seconds, and the step, which sent each
// read once, failed the confirm of a group whose tests had passed. Each step
// that runs the failure reader is run here as GitHub runs it, from only the
// files its own checkout writes.
describe("the failure reader's steps when GitHub does not answer", () => {
  const failed = `${BATCH_PULL_CHECKS}${FAILED_JOB}`;
  const group = FAILED_JOB.slice(FAILED_JOB.lastIndexOf(" · ") + " · ".length);
  const jobsUrl = `https://api.github.com/repos/${REPOSITORY}/actions/runs/${rehearsal.run}/jobs?per_page=100`;
  /** Octokit's RequestError as github-script printed it in that run. */
  const answer = (status: number, url: string) =>
    Object.assign(new Error(status === 502 ? "Server Error" : "Not Found"), {
      name: "HttpError",
      status,
      request: { method: "GET", url },
    });
  const steps = [
    {
      name: "verify.yml's linux-tests-confirm",
      job: workflow("verify.yml").jobs["linux-tests-confirm"]!,
      env: { GROUP: group },
      confirmed: "success",
      outputs: { found: "confirm", files: FAILED_FILE },
    },
    {
      name: "batch-checks.yml's failures",
      job: workflow("batch-checks.yml").jobs.failures!,
      env: { REPLACED: "[]" },
      // The group's own confirm never ran, so this step leaves the file to the later confirm.
      confirmed: "skipped",
      outputs: { left: "confirm", jobs: FAILED_JOB, files: FAILED_FILE, grouped: "passed" },
    },
  ];

  /** The step's job's first checkout, as GitHub writes it: only the files it names. */
  const checkedOut = (job: Job) => {
    const checkout = job.steps!.find((step) => step.uses?.startsWith("actions/checkout@"))!;
    expect(checkout.with?.["sparse-checkout-cone-mode"]).toBe(false);
    const workspace = scratchDir("batch-failures-workspace-");
    for (const file of String(checkout.with?.["sparse-checkout"]).trim().split("\n")) {
      mkdirSync(dirname(join(workspace, file)), { recursive: true });
      cpSync(join(root, file), join(workspace, file));
    }
    return workspace;
  };

  /** Runs the step's script on fake timers until it ends, with GitHub's answers in `errors` first. */
  async function readStep(step: (typeof steps)[number], errors: { jobs: Error[]; log: Error[] }) {
    const jobs = jobsOf(confirmedRun, [failed]);
    jobs.find((job) => job.name === groupConfirmOf(FAILED_JOB))!.conclusion = step.confirmed;
    const asked: string[] = [];
    const lines: string[] = [];
    const outputs = new Map<string, string>();
    const github = hookedClient({
      rest: {
        actions: {
          listJobsForWorkflowRun: "jobs",
          downloadJobLogsForWorkflowRun: async ({ job_id }: { job_id: number }) => {
            asked.push(
              job_id === jobs.find((job) => job.name === failed)!.id ? "log" : "other log",
            );
            const error = errors.log.shift();
            if (error) throw error;
            return { data: FAILED_LOG };
          },
        },
      },
      paginate: async () => {
        asked.push("jobs");
        const error = errors.jobs.shift();
        if (error) throw error;
        return jobs;
      },
    });
    const script = step.job.steps!.find((each) => each.id === "read")!.with!.script as string;
    let failure: unknown;
    vi.useFakeTimers();
    try {
      let ended = false;
      const ran = githubScript(script, ["github", "context", "core", "process", "require"])(
        github,
        { repo, runId: rehearsal.run },
        {
          notice: () => {},
          info: (line: string) => lines.push(line),
          setOutput: (name: string, value: string) => outputs.set(name, value),
        },
        { env: { GITHUB_WORKSPACE: checkedOut(step.job), ...step.env } },
        createRequire(import.meta.url),
      ).then(
        () => {
          ended = true;
        },
        (error: unknown) => {
          ended = true;
          failure = error;
        },
      );
      // Each tick also lets the step's imports of its checked-out scripts load.
      for (let tick = 0; tick < 100 && !ended; tick++) await vi.advanceTimersByTimeAsync(5_000);
      await ran;
    } finally {
      vi.useRealTimers();
    }
    return { asked, lines, outputs: Object.fromEntries(outputs), failure };
  }

  it("asks again after a server error for the run's jobs or a failed job's log", async () => {
    const logUrl = `https://api.github.com/repos/${REPOSITORY}/actions/jobs/1/logs`;
    for (const step of steps) {
      const read = await readStep(step, {
        jobs: [answer(502, jobsUrl)],
        log: [answer(502, logUrl)],
      });
      expect(read.failure, step.name).toBeUndefined();
      expect(read.outputs, step.name).toEqual(step.outputs);
      expect(read.asked.slice(0, 4), step.name).toEqual(["jobs", "jobs", "log", "log"]);
      expect(read.lines, step.name).toEqual([
        `GitHub gave HTTP 502 for GET ${jobsUrl} after 0s; it is not answering, so the read is tried again in 30s.`,
        `GitHub gave HTTP 502 for GET ${logUrl} after 0s; it is not answering, so the read is tried again in 30s.`,
      ]);
    }
  });

  it("still fails at once on an answer about the run, such as a 404", async () => {
    for (const step of steps) {
      const read = await readStep(step, { jobs: [answer(404, jobsUrl)], log: [] });
      expect(read.failure, step.name).toMatchObject({ status: 404 });
      expect(read.asked, step.name).toEqual(["jobs"]);
      expect(read.lines, step.name).toEqual([]);
    }
  });
});

// Batch #135 held on a Mac journey and the Windows installer check, and its
// failures job read the Windows check's log too, which names its test file
// as Windows prints it, so it found no file and the Mac journey's confirm
// never ran (INF-7101). The failures job reads the jobs of the checks it
// waits for, the sweep, the critical path and the startup fixtures
// (docs/testing.md, "The swept batch"); the Windows installer check and the
// release notes check pass on their own, which no confirm of test files
// stands in for (INF-4243's pick).
describe("the failures job beside the Windows installer check", () => {
  const mac = `${BATCH_PULL_CHECKS}Merge batch · Desktop checks / Merge batch · Desktop journeys (Mac; group 1/10)`;
  const installed = `${BATCH_PULL_CHECKS}Merge batch · Windows installer / Merge batch · Install and run the Windows app (fresh Windows 11)`;
  const notes = `${BATCH_PULL_CHECKS}Merge batch · Release notes and phone contract flag`;
  // Each failed job's closing lines in batch #135's run.
  const logs = {
    [mac]: [
      "2026-11-27T18:40:37.7079070Z   1 failed",
      "2026-11-27T18:40:37.7079470Z     [desktop] › tests/e2e/one-computer-one-row.spec.ts:38:1 › a Mac joined twice keeps one row, and a Mac on the list twice folds into the row that runs its work while its window stays ",
      "2026-11-27T18:40:37.7079780Z   201 passed (17.4m)",
    ].join("\n"),
    [installed]: [
      "2026-11-27T18:41:13.2200682Z   1 failed\r",
      "2026-11-27T18:41:13.2201330Z     tests\\windows\\installed-windows.spec.ts:294:1 › the Windows installer installs for this person, offers Git, starts the command through Task Scheduler, runs a crew turn, runs a home's work and removes cleanly \r",
      "2026-11-27T18:41:13.4202060Z ##[error]Process completed with exit code 1.\r",
    ].join("\n"),
    [notes]: "2026-11-27T18:13:02.0000000Z ##[error]Process completed with exit code 1.\n",
  };
  const batch135: Scenario = {
    github: pullRequest(rehearsal.branch),
    needs: {
      ...confirmedRun.needs,
      "linux-tests": { result: "success" },
      "windows-paths": { result: "success", outputs: { windows: "true" } },
      windows: { result: "failure" },
      // windows.yml's build: one round of the installer check, as the batch asks.
      build: {
        result: "success",
        outputs: {
          rounds: "[1]",
          round_count: "1",
          checks: '["card-overlay-windows","installed-windows"]',
        },
      },
    },
  };

  it("confirms the sweep's failed files and reads no log of a check no confirm answers", async () => {
    const jobs = jobsOf(batch135, [mac, installed, notes]);
    expect(jobs.map((job) => job.name)).toEqual(expect.arrayContaining([mac, installed, notes]));
    const asked: string[] = [];
    expect(
      await outputsOf((core) =>
        failures({
          github: githubOf(jobs, logs, asked),
          context: { repo, runId: rehearsal.run },
          core,
        }),
      ),
    ).toEqual({
      left: "confirm",
      jobs: "Merge batch · Desktop checks / Merge batch · Desktop journeys (Mac; group 1/10)",
      files: "tests/e2e/one-computer-one-row.spec.ts",
      grouped: "passed",
    });
    expect(asked).toEqual([mac]);
  });
});

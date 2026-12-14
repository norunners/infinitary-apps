import { cpSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { planCutMacRetry, planMacRetry } from "../scripts/batch-mac-retry.mjs";
import { judge, NEVER_PLACED, neverPlaced } from "../scripts/unplaced-jobs.mjs";
import {
  githubScript,
  hookedClient,
  loadYamlFile,
  root,
  workflowString,
  workflowValue,
} from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

// GitHub's own Macs run the batch's native tests and parallel journeys, and
// GitHub at times cancels one of their jobs without ever placing it on a
// runner, which holds the batch on a check that ran no test. unplaced-jobs.yml
// reruns such a run's failed jobs on its own, and only when nothing else
// failed (docs/testing.md, "A job GitHub never placed").

type Job = {
  id: number;
  run_id: number;
  run_attempt: number;
  name: string;
  status: string;
  conclusion: string | null;
  runner_id: number | null;
  runner_name: string | null;
  steps: unknown[];
};
type Run = {
  id: number;
  run_attempt: number;
  status: string;
  conclusion: string;
  event: string;
  path: string;
  head_branch: string;
  head_sha: string;
  head_repository: { full_name: string };
  repository: { full_name: string };
};
type Fixture = { run: Run; jobs: Job[]; annotations: Record<string, string[]> };

// Each batch run's first attempt as GitHub recorded it: the run, every job
// (each placed job's steps cut to its first), and the annotations on each job
// that neither passed nor skipped.
const fixture = (pull: number): Fixture =>
  JSON.parse(
    readFileSync(
      new URL(`./fixtures/unplaced-jobs/batch-pull-${pull}.json`, import.meta.url),
      "utf8",
    ),
  ) as Fixture;
// Batch #91 (run 45583608556): GitHub never placed its Mac group 4/4, and every other job passed.
const batch91 = fixture(91);
// Batch #61 (run 45362891764): GitHub never placed its Mac group 1/4, and a Linux journey group failed.
const batch61 = fixture(61);
// Batch #105 (run 45727530725): its release notes check failed, and a newer version cancelled the rest.
const batch105 = fixture(105);
// Alpha run 107 (release run 46892538067): GitHub never placed its Mac group
// 2/4, and every other job passed, recorded the same way with every job's labels.
const alpha107 = JSON.parse(
  readFileSync(new URL("./fixtures/unplaced-jobs/alpha-run-107.json", import.meta.url), "utf8"),
) as Fixture;

const project = { owner: "infinitary-labs", repo: "infinitary-apps" };
const UNPLACED_91 = 139100151348;

/** The same run at a later attempt that ended the same way, as GitHub copies its jobs into it. */
const atAttempt = (given: Fixture, attempt: number): Fixture => ({
  ...given,
  run: { ...given.run, run_attempt: attempt },
  jobs: given.jobs.map((job) => ({ ...job, run_attempt: attempt })),
});

/** GitHub's API in memory: one run's jobs and annotations, the run now, open pull requests and reruns. */
function gitHub(
  given: Fixture,
  {
    now = { ...given.run } as Partial<Run>,
    pulls = [{ number: 0, head: { sha: given.run.head_sha } }] as {
      number: number;
      head: { sha: string };
    }[],
    refuse = null as null | { after: Partial<Run> },
  } = {},
) {
  const annotationsRead: number[] = [];
  const reruns: unknown[] = [];
  const pullsAsked: unknown[] = [];
  let current = now;
  const github = {
    rest: {
      actions: {
        listJobsForWorkflowRunAttempt: async ({
          run_id,
          attempt_number,
        }: {
          run_id: number;
          attempt_number: number;
        }) => ({
          data:
            run_id === given.run.id
              ? given.jobs.filter((job) => job.run_attempt === attempt_number)
              : [],
        }),
        getWorkflowRun: async ({ run_id }: { run_id: number }) => ({
          data: run_id === given.run.id ? current : undefined,
        }),
        reRunWorkflowFailedJobs: async (params: unknown) => {
          if (refuse) {
            current = { ...current, ...refuse.after };
            throw Object.assign(new Error("This workflow is already running"), { status: 403 });
          }
          reruns.push(params);
          return { data: {} };
        },
      },
      checks: {
        listAnnotations: async ({ check_run_id }: { check_run_id: number }) => {
          annotationsRead.push(check_run_id);
          return {
            data: (given.annotations[String(check_run_id)] ?? []).map((message) => ({ message })),
          };
        },
      },
      pulls: {
        list: async (params: unknown) => {
          pullsAsked.push(params);
          return { data: pulls };
        },
      },
    },
    paginate: async <T>(list: (params: T) => Promise<{ data: unknown[] }>, params: T) =>
      (await list(params)).data,
  };
  return { github, annotationsRead, reruns, pullsAsked };
}

function core() {
  const summary: string[] = [];
  const notices: string[] = [];
  return {
    summary: {
      text: summary,
      addRaw(text: string) {
        summary.push(text);
        return this;
      },
      write: async () => undefined,
    },
    notices,
    notice: (text: string) => notices.push(text),
    info: () => undefined,
  };
}

type Step = {
  uses?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
  run?: string;
};
type WorkflowJob = {
  if: string;
  name: string;
  "runs-on": string;
  permissions: Record<string, string>;
  steps: Step[];
};
const workflow = loadYamlFile(".github/workflows/unplaced-jobs.yml") as {
  on: { workflow_run: { workflows: string[]; types: string[] } } & Record<string, unknown>;
  concurrency: { group: string; "cancel-in-progress": boolean };
  jobs: Record<string, WorkflowJob>;
};
const job = Object.values(workflow.jobs)[0] as WorkflowJob;
const scriptStep = job.steps.find((step) => step.uses?.startsWith("actions/github-script@"));

/** The workflow's own script step, run as GitHub runs it after a run ends or by hand. */
async function runWorkflow(
  api: ReturnType<typeof gitHub>,
  {
    run = undefined as Run | undefined,
    dry = undefined as { run: string; attempt?: string } | undefined,
  } = {},
) {
  const reported = core();
  const context = {
    repo: project,
    eventName: dry ? "workflow_dispatch" : "workflow_run",
    payload: dry ? { inputs: dry } : { action: "completed", workflow_run: run },
  };
  const env = {
    ...process.env,
    GITHUB_WORKSPACE: root,
    RUN: dry?.run ?? "",
    ATTEMPT: dry?.attempt ?? "",
  };
  await githubScript(String(scriptStep?.with?.script), [
    "github",
    "context",
    "core",
    "process",
    "require",
  ])(api.github, context, reported, { ...process, env }, createRequire(import.meta.url));
  return reported;
}

describe("a batch run's jobs GitHub never placed on a runner", () => {
  it("reruns batch #91's failed jobs once, on the same machines, when its one job that did not pass was never placed", async () => {
    const api = gitHub(batch91);
    const reported = await runWorkflow(api, { run: batch91.run });
    expect(api.reruns).toEqual([{ ...project, run_id: 45583608556 }]);
    // Only the job with no runner and no step has its annotations read.
    expect(api.annotationsRead).toEqual([UNPLACED_91]);
    expect(api.pullsAsked).toEqual([
      {
        ...project,
        head: "infinitary-labs:infinitary-batch/423da1bf",
        state: "open",
        per_page: 100,
      },
    ]);
    expect(reported.notices).toHaveLength(1);
    expect(reported.notices[0]).toContain(
      `- Merge batch · Parallel journeys (Mac; group 4/4) (job ${UNPLACED_91})`,
    );
    expect(reported.notices[0]).toContain("as attempt 2");
    expect(reported.summary.text).toEqual([`${reported.notices[0]}\n`]);
  });

  it("leaves batch #61 to its repair, since a Linux journey group failed beside the job GitHub never placed", async () => {
    const api = gitHub(batch61);
    const verdict = await judge({ github: api.github, ...project, run: batch61.run, attempt: 1 });
    expect(verdict.act).toBe("none");
    expect(verdict.reason).toBe("others");
    expect(verdict.unplaced.map((each) => each.id)).toEqual([138337748781]);
    expect(verdict.words).toContain(
      "- Merge batch · App journeys (Linux; parallel group 1/6) (job 138337749629)",
    );
    await runWorkflow(api, { run: batch61.run });
    expect(api.reruns).toEqual([]);
  });

  it("leaves batch #105 to its repair: its release notes check failed, and a newer version cancelled the jobs that were waiting", async () => {
    const api = gitHub(batch105);
    const verdict = await judge({ github: api.github, ...project, run: batch105.run, attempt: 1 });
    // Jobs cancelled before they had a runner carry GitHub's words for a newer version, never for no runner.
    const waiting = batch105.jobs.filter(
      (each) => each.conclusion === "cancelled" && !each.runner_id && each.steps.length === 0,
    );
    expect(waiting.length).toBeGreaterThan(0);
    expect(verdict).toMatchObject({ act: "none", reason: "ended", unplaced: [] });
    await runWorkflow(api, { run: batch105.run });
    expect(api.reruns).toEqual([]);
  });

  it("reruns no more once the run is at its third attempt", async () => {
    const third = atAttempt(batch91, 3);
    const api = gitHub(third);
    const verdict = await judge({ github: api.github, ...project, run: third.run, attempt: 3 });
    expect(verdict).toMatchObject({ act: "none", reason: "limit" });
    expect(verdict.words).toContain("attempt 3");
    await runWorkflow(api, { run: third.run });
    expect(api.reruns).toEqual([]);
    // A second attempt that ended the same way still asks for the third.
    const second = gitHub(atAttempt(batch91, 2));
    await runWorkflow(second, { run: atAttempt(batch91, 2).run });
    expect(second.reruns).toEqual([{ ...project, run_id: 45583608556 }]);
  });

  it("never doubles a rerun someone asked for first", async () => {
    const api = gitHub(batch91, { now: { ...batch91.run, run_attempt: 2, status: "queued" } });
    const reported = await runWorkflow(api, { run: batch91.run });
    expect(api.reruns).toEqual([]);
    expect(reported.summary.text[0]).toContain("The run has run again since (attempt 2, queued)");
  });

  it("takes GitHub's refusal as the rerun that came first, and fails on a refusal of a run that has not run again", async () => {
    const first = gitHub(batch91, { refuse: { after: { run_attempt: 2, status: "in_progress" } } });
    await expect(runWorkflow(first, { run: batch91.run })).resolves.toBeDefined();
    const refused = gitHub(batch91, { refuse: { after: {} } });
    await expect(runWorkflow(refused, { run: batch91.run })).rejects.toThrow("already running");
  });

  it("reruns nothing once the batch's pull request is closed or holds another version", async () => {
    for (const pulls of [[], [{ number: 91, head: { sha: "f".repeat(40) } }]]) {
      const api = gitHub(batch91, { pulls });
      const reported = await runWorkflow(api, { run: batch91.run });
      expect(api.reruns).toEqual([]);
      expect(reported.summary.text[0]).toContain("no longer open at this version");
    }
  });

  it("reads no job of a run that is not a batch pull request's own", async () => {
    for (const run of [
      { ...batch91.run, head_repository: { full_name: "octo-contributor/infinitary-apps" } },
      { ...batch91.run, head_branch: "inf/some-change" },
      { ...batch91.run, path: ".github/workflows/main.yml", event: "push" },
    ]) {
      const api = gitHub({ ...batch91, run });
      const verdict = await judge({ github: api.github, ...project, run, attempt: 1 });
      expect(verdict).toMatchObject({ act: "none", reason: "not-batch" });
      expect(api.annotationsRead).toEqual([]);
    }
  });

  it("reruns nothing in a dry run by hand, and says what it reads of the named attempt", async () => {
    // Batch #91's run as it stands now: attempt 2 passed.
    const api = gitHub(batch91, { now: { ...batch91.run, run_attempt: 2, conclusion: "success" } });
    const reported = await runWorkflow(api, { dry: { run: "45583608556", attempt: "1" } });
    expect(api.reruns).toEqual([]);
    expect(reported.notices).toEqual([]);
    const [summary = ""] = reported.summary.text;
    expect(summary.startsWith("Dry run, which reruns nothing. Run 45583608556, attempt 1:")).toBe(
      true,
    );
    expect(summary).toContain(`(job ${UNPLACED_91})`);
    expect(summary).toContain("The run has run again since (attempt 2, completed)");
  });

  it("plans a retry only for the hosted Mac GitHub could not place (INF-8061, fix 3)", async () => {
    async function plan(recording: Fixture) {
      const { github } = gitHub(recording);
      const outputs = new Map<string, unknown>();
      await planMacRetry({
        github,
        context: { repo: project, runId: recording.run.id },
        attempt: recording.run.run_attempt,
        core: { ...core(), setOutput: (name, value) => outputs.set(name, JSON.parse(value)) },
      });
      return Object.fromEntries(outputs);
    }
    await expect(plan(batch91)).resolves.toEqual({
      lanes: ["parallel-4"],
      replaced: [139100151348],
    });
    await expect(plan(batch105)).resolves.toEqual({ lanes: [], replaced: [] });
    // Every batch Mac lane runs on GitHub's Macs (the captain's pick on
    // INF-9932): batch #91's unplaced job as each of the new groups would be
    // named asks for that one group again.
    const renamed = (label: string): Fixture => ({
      ...batch91,
      jobs: batch91.jobs.map((job) =>
        job.id === UNPLACED_91
          ? { ...job, name: job.name.replace("Parallel journeys (Mac; group 4/4)", label) }
          : job,
      ),
    });
    await expect(plan(renamed("Desktop journeys (Mac; group 3/5)"))).resolves.toEqual({
      lanes: ["desktop-3"],
      replaced: [UNPLACED_91],
    });
    await expect(plan(renamed("Parallel journeys (Mac; group 6/6)"))).resolves.toEqual({
      lanes: ["parallel-6"],
      replaced: [UNPLACED_91],
    });
  });

  // The cut's own retry, after alpha run 107 held on a lane GitHub never placed.
  async function planCut(recording: Fixture) {
    const { github } = gitHub(recording);
    const outputs = new Map<string, unknown>();
    await planCutMacRetry({
      github,
      context: { repo: project, runId: recording.run.id },
      attempt: recording.run.run_attempt,
      trigger: "Automatic alpha",
      core: { ...core(), setOutput: (name, value) => outputs.set(name, JSON.parse(value)) },
    });
    return Object.fromEntries(outputs);
  }

  it("plans a retry of the one Mac lane GitHub never placed in alpha run 107", async () => {
    await expect(planCut(alpha107)).resolves.toEqual({
      lanes: ["parallel-2"],
      replaced: [143502618323],
    });
  });

  it("retries a cut's lanes only when no job failed and every unpassed desktop check is a hosted Mac lane GitHub never placed", async () => {
    // The rule, worked out from each job's ending, with verify.yml's lane names typed.
    const LANES: Record<string, string> = {
      "Native tests, replay and package (Mac)": "mac",
      "Parallel journeys (Mac; group 1/4)": "parallel-1",
      "Parallel journeys (Mac; group 2/4)": "parallel-2",
      "Parallel journeys (Mac; group 3/4)": "parallel-3",
      "Parallel journeys (Mac; group 4/4)": "parallel-4",
    };
    const checks = "Automatic alpha · Desktop checks / ";
    const unplacedWords = alpha107.annotations["143502618323"] ?? [];
    type Recorded = Job & { labels: string[] };
    const expected = ({ jobs, annotations }: Fixture) => {
      const all = jobs as Recorded[];
      const failed = all.some(
        (each) =>
          !each.name.endsWith(" · Watch for a stop") &&
          (each.conclusion === "failure" || each.conclusion === "timed_out"),
      );
      const unpassed = all.filter(
        (each) =>
          each.name.startsWith(checks) &&
          each.conclusion !== "success" &&
          each.conclusion !== "skipped",
      );
      const lane = (each: Recorded) => LANES[each.name.slice(`${checks}Automatic alpha · `.length)];
      const retries =
        !failed &&
        unpassed.length > 0 &&
        unpassed.every(
          (each) =>
            each.conclusion === "cancelled" &&
            !each.runner_id &&
            !each.runner_name &&
            each.steps.length === 0 &&
            (annotations[String(each.id)] ?? []).some((words) => words.startsWith(NEVER_PLACED)) &&
            lane(each) !== undefined &&
            each.labels.some((label) => label.startsWith("macos-")),
        );
      return retries
        ? { lanes: unpassed.map(lane), replaced: unpassed.map((each) => each.id) }
        : { lanes: [], replaced: [] };
    };
    // Endings a job beside the desktop checks can reach: run and failed or
    // timed out, cancelled after it ran, cancelled with GitHub's refusal and
    // no runner, or cancelled with no runner and no refusal of GitHub's.
    const endings = ["failure", "timed_out", "ran-cancelled", "refused", "unexplained"] as const;
    let seed = 0x5eed107;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const seen = { none: 0, one: 0, several: 0 };
    for (let round = 0; round < 400; round += 1) {
      const rate = [0, 0.02, 0.05, 0.15][Math.floor(random() * 4)] ?? 0;
      const annotations: Record<string, string[]> = { ...alpha107.annotations };
      const jobs = (alpha107.jobs as Recorded[]).map((each) => {
        if (each.conclusion === "skipped" || each.name.endsWith(" · Watch for a stop")) return each;
        if (random() >= rate) return each;
        const ending = endings[Math.floor(random() * endings.length)] ?? "failure";
        delete annotations[String(each.id)];
        if (ending === "failure" || ending === "timed_out")
          return {
            ...each,
            conclusion: ending,
            runner_id: 1,
            runner_name: "GitHub Actions 1",
            steps: [{}],
          };
        if (ending === "ran-cancelled") {
          if (random() < 0.5) annotations[String(each.id)] = unplacedWords;
          return {
            ...each,
            conclusion: "cancelled",
            runner_id: 1,
            runner_name: "GitHub Actions 1",
            steps: [{}],
          };
        }
        if (ending === "refused") annotations[String(each.id)] = unplacedWords;
        return { ...each, conclusion: "cancelled", runner_id: 0, runner_name: "", steps: [] };
      });
      const recording = { ...alpha107, jobs, annotations };
      const want = expected(recording);
      seen[want.lanes.length === 0 ? "none" : want.lanes.length === 1 ? "one" : "several"] += 1;
      await expect(planCut(recording), JSON.stringify(want)).resolves.toEqual(want);
    }
    // The generated cuts reach each kind of answer, so the rule is checked on all of them.
    expect(seen.none).toBeGreaterThan(0);
    expect(seen.one).toBeGreaterThan(0);
    expect(seen.several).toBeGreaterThan(0);
  });

  it("distinguishes allocation failure from cancellation before the same Mac lane ran (INF-8061, fix 3)", () => {
    const probe = JSON.parse(
      readFileSync(
        new URL("./fixtures/unplaced-jobs/mac-placement-probe.json", import.meta.url),
        "utf8",
      ),
    ) as { job: Job; messages: string[] }[];
    expect(
      probe.filter(({ job, messages }) => neverPlaced(job, messages)).map(({ job }) => job.id),
    ).toEqual([142901711626]);

    const unplaced = batch91.jobs.find((each) => each.id === UNPLACED_91);
    const superseded = batch105.jobs.find((each) => each.id === 139601554008);
    if (!unplaced || !superseded) throw new Error("The recordings must include both Mac jobs");
    const words = batch91.annotations[String(unplaced.id)] ?? [];
    expect(words.some((message) => message.startsWith(NEVER_PLACED))).toBe(true);
    expect(neverPlaced(unplaced, words)).toBe(true);
    expect(neverPlaced(superseded, batch105.annotations[String(superseded.id)] ?? [])).toBe(false);
    expect(
      neverPlaced(
        { ...unplaced, runner_id: 1000043336, runner_name: "GitHub Actions 1000043336" },
        words,
      ),
    ).toBe(false);
    expect(neverPlaced({ ...unplaced, steps: [{ name: "Set up job" }] }, words)).toBe(false);
    expect(neverPlaced({ ...unplaced, status: "queued" }, words)).toBe(false);
  });
});

// Batch run 48409139967's "Read hosted Mac allocation cancellations" failed
// on its first read, of the attempt's jobs: GitHub answered 502 "Server Error"
// after eleven seconds, though no Mac lane of the run went unplaced, and the
// job's own failed check held the batch. The error is the one its log printed,
// sent to each recording's own read of its attempt's jobs.
const serverError = ({
  owner,
  repo,
  run_id,
  attempt_number,
  per_page,
}: {
  owner: string;
  repo: string;
  run_id: number;
  attempt_number: number;
  per_page: number;
}) => {
  const url = `https://api.github.com/repos/${owner}/${repo}/actions/runs/${run_id}/attempts/${attempt_number}/jobs?per_page=${per_page}`;
  return Object.assign(new Error("Server Error"), {
    name: "HttpError",
    status: 502,
    request: { method: "GET", url },
    response: { status: 502, url, data: { message: "Server Error" } },
  });
};

type ScriptJob = { steps: Step[] };
const batchChecks = loadYamlFile(".github/workflows/batch-checks.yml") as {
  jobs: Record<string, ScriptJob>;
};
const release = loadYamlFile(".github/workflows/release.yml") as {
  jobs: Record<string, ScriptJob>;
};

/**
 * The job's github-script step, run as GitHub runs it: in a workspace holding
 * only what the job's first checkout writes, with the first read of the
 * attempt's jobs answered by the server error and every later read by the
 * recording, on fake timers until the step ends.
 */
async function runAfterServerError(
  job: ScriptJob | undefined,
  recording: Fixture,
  needs: Record<string, unknown>,
) {
  const checkout = job?.steps.find((step) => step.uses?.startsWith("actions/checkout@"));
  const step = job?.steps.find((each) => each.uses?.startsWith("actions/github-script@"));
  if (!checkout || !step) throw new Error("The job must check out its scripts and run one.");
  const workspace = scratchDir("mac-retry-workspace-");
  for (const file of String(checkout.with?.["sparse-checkout"]).trim().split("\n")) {
    mkdirSync(dirname(join(workspace, file)), { recursive: true });
    cpSync(join(root, file), join(workspace, file));
  }
  const api = gitHub(recording);
  const answered = api.github.rest.actions.listJobsForWorkflowRunAttempt;
  let jobReads = 0;
  const github = hookedClient({
    ...api.github,
    rest: {
      ...api.github.rest,
      actions: {
        ...api.github.rest.actions,
        listJobsForWorkflowRunAttempt: async (params: Parameters<typeof serverError>[0]) => {
          jobReads += 1;
          if (jobReads === 1) throw serverError(params);
          return answered(params);
        },
      },
    },
  });
  const lines: string[] = [];
  const notices: string[] = [];
  const outputs: Record<string, unknown> = {};
  const env = Object.fromEntries(
    Object.entries(step.env ?? {}).map(([name, value]) => [name, workflowString(value, { needs })]),
  );
  let failure: unknown;
  vi.useFakeTimers();
  try {
    let ended = false;
    const ran = githubScript(String(step.with?.script), [
      "github",
      "context",
      "core",
      "process",
      "require",
    ])(
      github,
      { repo: project, runId: recording.run.id },
      {
        info: (line: string) => lines.push(line),
        notice: (text: string) => notices.push(text),
        setOutput: (name: string, value: string) => {
          outputs[name] = JSON.parse(value);
        },
      },
      {
        env: {
          GITHUB_WORKSPACE: workspace,
          GITHUB_RUN_ATTEMPT: String(recording.run.run_attempt),
          ...env,
        },
      },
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
  return { failure, jobReads, lines, notices, outputs };
}

describe("each reading of the Mac lanes GitHub never placed waits out GitHub not answering", () => {
  it("plans batch #91's retry after a server error on the batch's reading of its jobs", async () => {
    const step = await runAfterServerError(batchChecks.jobs["read-mac-retry"], batch91, {});
    expect(step.failure).toBeUndefined();
    expect(step.jobReads).toBe(2);
    expect(step.lines).toHaveLength(1);
    expect(step.lines[0]).toContain(
      "GitHub gave HTTP 502 for GET https://api.github.com/repos/infinitary-labs/infinitary-apps/actions/runs/45583608556/attempts/1/jobs?per_page=100",
    );
    expect(step.outputs).toEqual({ lanes: ["parallel-4"], replaced: [UNPLACED_91] });
  });

  it("records batch #91's recovery after a server error on the proof's reading of its jobs", async () => {
    // Batch #91 predates the same-attempt retry, so its recording gains the
    // passing retry of its unplaced group, named as the retry's call names it.
    const unplaced = batch91.jobs.find((each) => each.id === UNPLACED_91);
    if (!unplaced) throw new Error("Batch #91's recording must hold its unplaced group.");
    const retry = {
      ...unplaced,
      id: 139104411209,
      name: unplaced.name.replace(" · Desktop checks / ", " · Hosted Mac allocation retry / "),
      conclusion: "success",
      runner_id: 1000043336,
      runner_name: "GitHub Actions 1000043336",
      steps: [{ name: "Set up job" }],
    };
    const step = await runAfterServerError(
      batchChecks.jobs["mac-retry-proof"],
      { ...batch91, jobs: [...batch91.jobs, retry] },
      { "read-mac-retry": { outputs: { replaced: `[${UNPLACED_91}]` } } },
    );
    expect(step.failure).toBeUndefined();
    expect(step.jobReads).toBe(2);
    expect(step.lines).toHaveLength(1);
    expect(step.lines[0]).toContain("GitHub gave HTTP 502");
    expect(step.notices).toEqual([`infinitary-recovered: ${UNPLACED_91}->139104411209`]);
  });

  it("plans alpha run 107's retry after a server error on the cut's reading of its jobs", async () => {
    const step = await runAfterServerError(release.jobs["read-mac-retry"], alpha107, {
      resolve: { outputs: { trigger: "Automatic alpha" } },
    });
    expect(step.failure).toBeUndefined();
    expect(step.jobReads).toBe(2);
    expect(step.lines).toHaveLength(1);
    expect(step.lines[0]).toContain(
      "GitHub gave HTTP 502 for GET https://api.github.com/repos/infinitary-labs/infinitary-apps/actions/runs/46892538067/attempts/1/jobs?per_page=100",
    );
    expect(step.outputs).toEqual({ lanes: ["parallel-2"], replaced: [143502618323] });
  });
});

describe("unplaced-jobs.yml", () => {
  const text = readFileSync(
    new URL("../.github/workflows/unplaced-jobs.yml", import.meta.url),
    "utf8",
  );

  it("starts when a batch pull request's check ends, or by hand", () => {
    expect(Object.keys(workflow.on).toSorted()).toEqual(["workflow_dispatch", "workflow_run"]);
    expect(workflow.on.workflow_run).toEqual({ workflows: ["batch"], types: ["completed"] });
    // workflow_run matches a workflow by its name: line, not its file.
    expect(
      (loadYamlFile(".github/workflows/batch-pull-request.yml") as { name: string }).name,
    ).toBe("batch");
    expect(workflow.concurrency["cancel-in-progress"]).toBe(false);
  });

  it("runs only for a batch pull request's own run that did not pass, or by hand", () => {
    const ended = (run: Record<string, unknown>) => ({
      github: {
        event_name: "workflow_run",
        repository: "infinitary-labs/infinitary-apps",
        event: {
          workflow_run: {
            conclusion: "failure",
            event: "pull_request",
            head_branch: "infinitary-batch/423da1bf",
            head_repository: { full_name: "infinitary-labs/infinitary-apps" },
            ...run,
          },
        },
      },
    });
    expect(workflowValue(job.if, ended({}))).toBe(true);
    expect(workflowValue(job.if, ended({ conclusion: "cancelled" }))).toBe(true);
    expect(workflowValue(job.if, ended({ conclusion: "success" }))).toBe(false);
    expect(
      workflowValue(
        job.if,
        ended({ head_repository: { full_name: "octo-contributor/infinitary-apps" } }),
      ),
    ).toBe(false);
    expect(workflowValue(job.if, ended({ head_branch: "inf/some-change" }))).toBe(false);
    expect(workflowValue(job.if, ended({ event: "push" }))).toBe(false);
    expect(workflowValue(job.if, { github: { event_name: "workflow_dispatch" } })).toBe(true);
  });

  it("checks out only its scripts from the default branch, on GitHub's machines", () => {
    expect(Object.values(workflow.jobs).map((each) => each["runs-on"])).toEqual(["ubuntu-24.04"]);
    const checkouts = job.steps.filter((step) => step.uses?.startsWith("actions/checkout@"));
    expect(checkouts).toHaveLength(1);
    expect(checkouts[0]?.with?.["persist-credentials"]).toBe(false);
    expect(String(checkouts[0]?.with?.["sparse-checkout"]).trim().split("\n").toSorted()).toEqual([
      "scripts/batch-pull.mjs",
      "scripts/unplaced-jobs.mjs",
    ]);
    expect(job.steps.filter((step) => step.run)).toEqual([]);
  });

  it("holds only the rerun, check and pull request reads it needs, and no secret", () => {
    expect(job.permissions).toEqual({
      contents: "read",
      actions: "write",
      checks: "read",
      "pull-requests": "read",
    });
    expect(text).not.toMatch(/secrets\./);
    expect(String(scriptStep?.with?.script)).not.toContain("${{");
  });
});

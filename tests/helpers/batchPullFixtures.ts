import {
  BATCH_PULL_CHECKS,
  BATCH_PULL_GROUP_CONFIRM,
  BATCH_PULL_RUN,
} from "../../scripts/batch-pull.mjs";
import { runJobNames, type Scenario } from "./ciJobNames";
import { loadYamlFile } from "./releaseWorkflows";

// The readings are the rehearsal batch pull request's own: its number, its
// branch, its version and tree, the main version it left main at and its run.
export const REPOSITORY = "infinitary-labs/infinitary";
export const repo = { owner: "infinitary-labs", repo: "infinitary" };
export const rehearsal = {
  number: 1547,
  branch: "infinitary-batch/rehearsal",
  head: "12838aded2b76867210c8e5b58cbdc45c69794c8",
  tree: "51fe1f7d6b371abdc587474670e53ee77a356b1c",
  base: "b011e1b54cbf6f2c59bf2fd7d73fe4033ddf4d93",
  run: 43_114_604_084,
};

export type Job = {
  if?: string;
  name?: string;
  uses?: string;
  needs?: string | string[];
  with?: Record<string, unknown>;
  steps?: {
    id?: string;
    name?: string;
    if?: string;
    uses?: string;
    run?: string;
    with?: Record<string, unknown>;
    env?: Record<string, string>;
  }[];
};
export const workflow = (file: string) =>
  loadYamlFile(`.github/workflows/${file}`) as {
    on: Record<string, { inputs?: Record<string, unknown>; branches?: string[] } | null>;
    jobs: Record<string, Job>;
  };

export const pullRequest = (branch: string, from = REPOSITORY, base = "main") => ({
  event_name: "pull_request",
  head_ref: branch,
  base_ref: base,
  repository: REPOSITORY,
  event: {
    pull_request: { head: { sha: rehearsal.head, repo: { full_name: from } } },
    repository: { default_branch: "main" },
  },
});

export const read = { result: "success", outputs: { tree: rehearsal.tree, base: rehearsal.base } };
export const passedRun: Scenario = {
  github: pullRequest(rehearsal.branch),
  needs: {
    batch: read,
    sweep: { result: "success" },
    "critical-path": { result: "success" },
    startup: { result: "success" },
    notes: { result: "success" },
    "linux-tests": { result: "success" },
    failures: { result: "skipped" },
    "confirm-later": { result: "skipped" },
    "windows-paths": { result: "success", outputs: { windows: "false" } },
    windows: { result: "skipped" },
    "android-paths": { result: "success", outputs: { android: "false" } },
    android: { result: "skipped" },
    "mac-retry": { result: "skipped" },
  },
};
export const FAILED_JOB =
  "Merge batch · Desktop checks / Merge batch · Integration tests (Linux; group 2/2)";
export const FAILED_FILE = "src/core/freeze/freezeRecorder.integration.test.ts";
export const FAILED_LOG = `2026-11-07T19:12:44.0000000Z  FAIL  |integration| ${FAILED_FILE} > writes the record\n`;
/**
 * A batch whose sweep failed in one Linux test group, whose own confirm took
 * it and passed, and where no other job failed.
 */
export const confirmedRun: Scenario = {
  github: pullRequest(rehearsal.branch),
  needs: {
    batch: read,
    sweep: { result: "failure" },
    "critical-path": { result: "success" },
    startup: { result: "success" },
    notes: { result: "success" },
    "linux-tests": { result: "failure" },
    failures: {
      result: "success",
      outputs: { left: "nothing", jobs: "", files: "", grouped: "passed" },
    },
    "confirm-later": { result: "skipped" },
    "windows-paths": { result: "success", outputs: { windows: "false" } },
    windows: { result: "skipped" },
    "android-paths": { result: "success", outputs: { android: "false" } },
    android: { result: "skipped" },
    "mac-retry": { result: "skipped" },
  },
};
export const groupConfirmOf = (job: string) =>
  `${BATCH_PULL_CHECKS}${BATCH_PULL_GROUP_CONFIRM}${job.slice(job.lastIndexOf(" · ") + " · ".length)}`;

export const PASSED = `${BATCH_PULL_CHECKS}Merge batch · Batch passed (tree ${rehearsal.tree}; base ${rehearsal.base})`;
export const jobsOf = (scenario: Scenario, failed: string[] = []) =>
  runJobNames("batch-pull-request.yml", scenario).map((name, index) => ({
    id: index + 1,
    name,
    run_id: rehearsal.run,
    run_attempt: 1,
    head_sha: rehearsal.head,
    status: "completed",
    conclusion: failed.includes(name) ? "failure" : "success",
  }));
/** A sort's verdict without its reason, which the tests of the reason read whole. */

export const playwrightLog = (file: string) =>
  `2026-11-15T02:26:50.0000000Z   1 failed\n2026-11-15T02:26:50.0000000Z     [desktop] › ${file}:12:3 › the journey\n`;
export const githubOf = (
  jobs: { id: number; name: string }[],
  logs: Record<string, string | null>,
  asked: string[] = [],
) => ({
  rest: {
    actions: {
      listJobsForWorkflowRun: "jobs",
      downloadJobLogsForWorkflowRun: async ({ job_id }: { job_id: number }) => {
        const name = jobs.find((job) => job.id === job_id)!.name;
        asked.push(name);
        const log = logs[name];
        if (log === null || log === undefined) throw new Error("Not Found");
        return { data: log };
      },
    },
  },
  paginate: async () => jobs,
});
export async function outputsOf(script: (core: unknown) => Promise<void>) {
  const outputs = new Map<string, string>();
  await script({
    notice: () => {},
    setOutput: (name: string, value: string) => outputs.set(name, value),
  });
  return Object.fromEntries(outputs);
}

export const run = (conclusion: string) => ({
  id: rehearsal.run,
  run_attempt: 1,
  path: BATCH_PULL_RUN,
  event: "pull_request",
  head_branch: rehearsal.branch,
  head_sha: rehearsal.head,
  status: "completed",
  conclusion,
  head_repository: { full_name: REPOSITORY },
  repository: { full_name: REPOSITORY },
  html_url: `https://github.com/${REPOSITORY}/actions/runs/${rehearsal.run}`,
});

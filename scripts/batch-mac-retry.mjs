/**
 * The hosted Mac lanes GitHub never placed, which a merge batch and an alpha
 * cut each ask for once more in the same attempt (docs/testing.md, "A job
 * GitHub never placed"). Each caller reads its own attempt's jobs once its
 * desktop checks ended and writes the outputs `lanes`, the lanes to retry as
 * verify.yml's `lanes` takes them, and `replaced`, the job ids of
 * the cancelled checks they stand for.
 */
import { BATCH_PULL_CHECKS } from "./batch-pull.mjs";
import { MAC_NATIVE, MAC_UNIT } from "./check-lanes.mjs";
import { CODE_CHECKS, cutFailures, failedConfirms } from "./batch-stop.mjs";
import { neverPlaced } from "./unplaced-jobs.mjs";

const SWEEP = `${BATCH_PULL_CHECKS}Merge batch · Desktop checks / Merge batch · `;
const RETRY = `${BATCH_PULL_CHECKS}Merge batch · Hosted Mac allocation retry / Merge batch · `;

const PASSED = new Set(["success", "skipped"]);

/** The verify.yml lane a job under `sweep`, its caller's prefix for the desktop checks, ran on GitHub's Macs. */
function laneOf(name, sweep) {
  if (!name.startsWith(sweep)) return undefined;
  const label = name.slice(sweep.length);
  if (label === MAC_NATIVE) return "mac";
  if (label === MAC_UNIT) return "mac-unit";
  const group = /^(Parallel|Desktop) journeys \(Mac; group (\d+)\/\d+\)$/.exec(label);
  return group ? `${group[1].toLowerCase()}-${group[2]}` : undefined;
}

const attemptJobs = (github, context, attempt) =>
  github.paginate(github.rest.actions.listJobsForWorkflowRunAttempt, {
    ...context.repo,
    run_id: context.runId,
    attempt_number: attempt,
    per_page: 100,
  });

/** The jobs among `jobs` that are hosted Mac lanes under `sweep` GitHub never placed, each with its lane. */
async function unplacedLanes(github, context, jobs, sweep) {
  const found = [];
  for (const job of jobs) {
    const lane = laneOf(job.name, sweep);
    if (!lane || !job.labels?.some((label) => label.startsWith("macos-"))) continue;
    if (job.status !== "completed" || job.conclusion !== "cancelled" || job.runner_id || job.runner_name || job.steps?.length !== 0) continue;
    const annotations = await github.paginate(github.rest.checks.listAnnotations, {
      ...context.repo,
      check_run_id: job.id,
      per_page: 100,
    });
    if (neverPlaced(job, annotations.map(({ message }) => message))) found.push({ lane, id: job.id });
  }
  return found;
}

function plan(core, found, attempt) {
  for (const { lane, id } of found)
    core.notice(`GitHub never placed Mac lane ${lane} (job ${id}); retrying in attempt ${attempt}.`);
  core.setOutput("lanes", JSON.stringify(found.map(({ lane }) => lane)));
  core.setOutput("replaced", JSON.stringify(found.map(({ id }) => id)));
}

export async function planMacRetry({ github, context, core, attempt }) {
  const jobs = await attemptJobs(github, context, attempt);
  let found = [];
  // The sweep has ended, including the code checks and its own confirms.
  // The later confirm waits for this retry, so neither stop can race its start.
  if (
    jobs.some((job) => job.name === `${SWEEP}Code checks and build (Linux)` && job.conclusion === "success") &&
    !jobs.some((job) => job.name.endsWith(CODE_CHECKS) && job.conclusion !== "success") &&
    failedConfirms(jobs).length === 0
  ) {
    found = await unplacedLanes(github, context, jobs, SWEEP);
  }
  plan(core, found, attempt);
}

/**
 * An alpha cut's plan, a rehearsal's too, once its desktop checks ended:
 * the cut confirms no failed test (docs/alpha.md, "Failed alpha checks"), so
 * it retries only when no job of the cut failed and every desktop check that
 * neither passed nor skipped is a hosted Mac lane GitHub never placed. A
 * passing retry then stands for the whole of the desktop checks.
 */
export async function planCutMacRetry({ github, context, core, attempt, trigger }) {
  const jobs = await attemptJobs(github, context, attempt);
  const checks = `${trigger} · Desktop checks / `;
  const ended = jobs.filter(
    (job) => job.name.startsWith(checks) && !(job.status === "completed" && PASSED.has(job.conclusion)),
  );
  let found = [];
  if (ended.length && cutFailures(jobs).length === 0) {
    found = await unplacedLanes(github, context, ended, `${checks}${trigger} · `);
    if (found.length !== ended.length) {
      core.notice("A desktop check ended in a way a retry does not answer, so the cut retries nothing.");
      found = [];
    }
  }
  plan(core, found, attempt);
}

/**
 * Record each replaced unplaced Mac check with its passing same-attempt retry
 * job in the generic `infinitary-recovered` notice read by Infinitary's check
 * reader (docs/forge.md, "A held batch").
 */
export async function recordMacRecovery({ github, context, core, attempt, replaced }) {
  const ids = Array.isArray(replaced) ? replaced.map(Number).filter(Number.isFinite) : [];
  if (!ids.length) {
    throw new Error("Expected at least one replaced Mac job id to record recovery.");
  }
  const jobs = await attemptJobs(github, context, attempt);
  const pairs = [];
  for (const id of ids) {
    const original = jobs.find(
      (job) =>
        job.id === id &&
        job.run_attempt === attempt &&
        job.status === "completed" &&
        job.conclusion === "cancelled" &&
        job.name.startsWith(SWEEP),
    );
    if (!original) {
      throw new Error(
        `Replaced Mac job ${id} was not found as a cancelled sweep job in attempt ${attempt}.`,
      );
    }
    const replacement = jobs.find(
      (job) =>
        job.run_attempt === attempt &&
        job.status === "completed" &&
        job.conclusion === "success" &&
        job.name === `${RETRY}${original.name.slice(SWEEP.length)}`,
    );
    if (!replacement) {
      throw new Error(`No passing same-attempt retry job found for ${original.name} (job ${id}).`);
    }
    pairs.push(`${original.id}->${replacement.id}`);
  }
  core.notice(`infinitary-recovered: ${pairs.join(",")}`);
}

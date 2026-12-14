import { BATCH_BRANCH_PREFIX } from "@shared/batches";
import {
  allowanceResetOf,
  checkTimes,
  type ForgeChange,
  type ForgeCheck,
  type ForgeCheckState,
  ForgeError,
  isSignInForgeFailure,
  isTransientForgeFailure,
} from "../../forge";

type CheckRunJson = {
  id?: number;
  name: string;
  status: string;
  conclusion: string | null;
  check_suite?: { id: number } | null;
  app?: { slug?: string };
  pull_requests?: { number: number }[];
  started_at?: string | null;
  completed_at?: string | null;
};

type ActionsJob = {
  id: number;
  name: string;
  run_id: number;
  run_attempt: number;
  status: string;
  conclusion: string | null;
  runner_id?: number | null;
  runner_name?: string | null;
  steps?: unknown[];
};

/** A job GitHub cancelled before a runner took it: no runner and no steps. */
function neverStarted(job: ActionsJob) {
  return (
    job.status === "completed" &&
    job.conclusion === "cancelled" &&
    !job.runner_id &&
    !job.runner_name &&
    job.steps?.length === 0
  );
}

type StatusJson = {
  id?: number;
  context: string;
  state: string;
  description?: string | null;
  target_url?: string | null;
  created_at?: string;
  updated_at?: string;
};

/** The workflow run a check suite belongs to, as far as superseding needs it. */
type SuiteRunJson = {
  id?: number;
  name?: string;
  check_suite_id: number;
  workflow_id: number;
  event: string;
  run_number: number;
  run_attempt?: number;
  conclusion?: string | null;
  path?: string;
  status: string;
  run_started_at?: string | null;
  head_branch?: string | null;
  head_repository?: RunRepository | null;
  pull_requests?: (Pick<BranchRequest, "number"> & Partial<Pick<BranchRequest, "head">>)[];
};

/** The events whose runs are a change's own checks: a push to its branch, or its pull request. */
const CANCELLED_EVENTS = new Set(["push", "pull_request", "pull_request_target"]);

// i18n-exempt: generic GitHub Actions same-attempt allocation-recovery protocol
const ALLOCATION_RECOVERY_MARKER = "[infinitary-recovery]";
// i18n-exempt: generic GitHub Actions same-attempt allocation-recovery annotation format
const ALLOCATION_RECOVERY_NOTICE =
  /^infinitary-recovered:\s*([0-9]+->[0-9]+(?:\s*,\s*[0-9]+->[0-9]+)*)$/;
// i18n-exempt: matches GitHub's own annotation for an unplaced hosted runner, never drawn
const HOSTED_RUNNER_NOT_ACQUIRED = "The job was not acquired by Runner of type hosted";

type RunRepository = { id?: number; full_name?: string };

type BranchRequest = {
  number: number;
  head: { ref: string; sha?: string; repo?: RunRepository | null };
};

function repositoryMatch(
  run: RunRepository | null | undefined,
  request: RunRepository | null | undefined,
) {
  if (run?.id !== undefined && request?.id !== undefined) return run.id === request.id;
  if (run?.full_name && request?.full_name)
    return run.full_name.toLowerCase() === request.full_name.toLowerCase();
  return undefined;
}

type CheckReads = {
  place: string;
  repoPath: string;
  source: string;
  read: (path: string) => Promise<unknown>;
  pages: <T>(
    path: string,
    itemsOf: (page: unknown) => T[],
  ) => Promise<{ items: T[]; complete: boolean }>;
};

export class GitHubChecks {
  constructor(private readonly options: CheckReads) {}

  async read(change: ForgeChange, movedPast?: string) {
    const head = movedPast ?? change.headSha;
    const sha = encodeURIComponent(head);
    const runs = await this.options.pages<CheckRunJson>(
      `${this.options.repoPath}/commits/${sha}/check-runs`,
      (page) => (page as { check_runs?: CheckRunJson[] }).check_runs ?? [],
    );
    const statuses = await this.options.pages<StatusJson>(
      `${this.options.repoPath}/commits/${sha}/status`,
      (page) => (page as { statuses?: StatusJson[] }).statuses ?? [],
    );
    // Waiting jobs can have no check yet. Read the workflow runs once for
    // both that gap and the checks a later run decides. Preserve a refused side list's
    // reason with the partial facts; existing sign-in/transient boundaries stay intact.
    let workflowRuns: { total_count?: number; workflow_runs?: SuiteRunJson[] } | null = null;
    let problem: string | undefined;
    // i18n-exempt: served to the crew in a check reading, as the reasons below are
    const unattributed = `${this.options.place} did not identify the pull request for some workflow runs.`;
    let scoped: SuiteRunJson[] = [];
    try {
      workflowRuns = (await this.options.read(
        `${this.options.repoPath}/actions/runs?head_sha=${sha}&per_page=100`,
      )) as { total_count?: number; workflow_runs?: SuiteRunJson[] };
      const ownership = await this.scopeWorkflows(change, head, workflowRuns.workflow_runs ?? []);
      scoped = ownership.runs;
      if (ownership.ambiguous) problem = unattributed;
    } catch (caught) {
      // F25: a passing network error is not a lasting refusal, with or without cancellations.
      if (
        isSignInForgeFailure(caught) ||
        isTransientForgeFailure(caught) ||
        allowanceResetOf(caught) !== undefined
      )
        throw caught;
      const why = caught instanceof Error ? caught.message : String(caught);
      // i18n-exempt: the forge gateway diagnostic retained verbatim for tool reads
      problem =
        caught instanceof ForgeError && caught.failure === "permission"
          ? `${this.options.place} refused access to the remaining checks. ${why}`
          : `${this.options.place} could not provide all check runs: ${why}`;
    }
    const workflows = workflowRuns?.workflow_runs ?? [];
    const listedSuites = new Set(workflows.map((run) => run.check_suite_id));
    const scopedSuites = new Set(scoped.map((run) => run.check_suite_id));
    const jobs =
      change.number === undefined
        ? runs.items
        : runs.items.filter((job) => {
            if (job.check_suite && listedSuites.has(job.check_suite.id))
              return scopedSuites.has(job.check_suite.id);
            if (job.pull_requests?.length)
              return job.pull_requests.some((pull) => pull.number === change.number);
            if (job.app?.slug !== "github-actions") return true;
            problem ??= unattributed;
            return false;
          });
    const recovered =
      change.branch.startsWith(BATCH_BRANCH_PREFIX) && change.number !== undefined
        ? await this.readAllocationRecovery(jobs, scoped)
        : new Map<number, ForgeCheckState>();
    const read: ForgeCheck[] = [
      ...(await this.withoutSupersededRuns(jobs, scoped, recovered)),
      ...statuses.items.map((status) => {
        const state = STATUS_STATES[status.state] ?? ("pending" as const);
        // A status starts when it was first posted; a settled one finished at its last change.
        return {
          name: status.context,
          state,
          ...checkTimes(status.created_at, state === "pending" ? null : status.updated_at),
          ...(status.description ? { detail: status.description } : {}),
          ...(status.target_url ? { link: status.target_url } : {}),
        };
      }),
    ];
    for (const run of scoped) {
      if (run.status !== "completed") {
        read.push({
          name: `${run.name ?? "workflow"} (run ${run.run_number})`,
          state: "pending",
          summary: true,
          run: run.id,
          workflow: run.workflow_id,
          ...(run.name ? { workflowName: run.name } : {}),
          event: run.event,
          ...checkTimes(run.run_started_at, null),
        });
      }
    }
    return {
      items: read,
      ...(problem ? { problem } : {}),
      complete:
        !problem &&
        runs.complete &&
        statuses.complete &&
        workflowRuns !== null &&
        (workflowRuns.total_count ?? workflows.length) <= workflows.length,
    };
  }

  /**
   * Cancel the workflow runs still queued or running at the closed change's version on its own
   * branch of its own repository, which a push to it or its pull request started, through
   * `cancel`, which settles quietly for a run GitHub says finished meanwhile. The branch, not the
   * pull request link, decides: GitHub lists a run's pull requests only while they are open.
   * Every run is tried before a refusal throws.
   */
  async cancel(change: ForgeChange, cancel: (run: number) => Promise<void>): Promise<void> {
    const listed = (await this.options.read(
      `${this.options.repoPath}/actions/runs?head_sha=${encodeURIComponent(change.headSha)}&per_page=100`,
    )) as { workflow_runs?: SuiteRunJson[] } | null;
    const source = this.options.source.toLowerCase();
    const runs = (listed?.workflow_runs ?? []).filter(
      (run) =>
        CANCELLED_EVENTS.has(run.event) &&
        run.head_branch === change.branch &&
        (!run.head_repository?.full_name || run.head_repository.full_name.toLowerCase() === source),
    );
    const refused: string[] = [];
    for (const run of runs) {
      if (run.status === "completed" || run.id === undefined) continue;
      try {
        await cancel(run.id);
      } catch (caught) {
        if (isSignInForgeFailure(caught)) throw caught;
        refused.push(caught instanceof Error ? caught.message : String(caught));
      }
    }
    if (refused.length)
      throw new ForgeError(
        "refused",
        // i18n-exempt: the host's own refusal, kept beside the Activity line that names it
        `${this.options.place} did not cancel ${refused.length} of the runs: ${refused.join("; ")}`,
      );
  }

  /**
   * A pull request's checks are the runs GitHub started for it (INF-1891, the
   * captain: "for merge we only care about the PR checks"): a `pull_request`
   * or `pull_request_target` run of this request, never a run a person or a
   * tool started on the branch by hand, or a schedule. A batch's branch is one
   * the app itself pushed, so the run its push started counts as much as its
   * request's (docs/forge.md, "Batches of your own"). A branch's own checks,
   * read with no number, keep every run at its version. GitHub can omit the PR
   * links even for same-repository Actions runs.
   */
  private async scopeWorkflows(change: ForgeChange, head: string, runs: SuiteRunJson[]) {
    if (change.number === undefined) return { runs, ambiguous: false };
    const { source } = this.options;
    const sameSource = (repo: string | undefined) => repo?.toLowerCase() === source.toLowerCase();
    const [owner] = source.split("/");
    const batch = change.branch.startsWith(BATCH_BRANCH_PREFIX);
    const matched: SuiteRunJson[] = [];
    const unlinked: SuiteRunJson[] = [];
    let ambiguous = false;
    for (const run of runs) {
      if (run.event === "push" && batch) {
        if (
          run.head_branch === change.branch &&
          (!run.head_repository || sameSource(run.head_repository.full_name))
        )
          matched.push(run);
        continue;
      }
      if (run.event !== "pull_request" && run.event !== "pull_request_target") continue;
      const linked = run.pull_requests ?? [];
      if (linked.length && !linked.some((pull) => pull.number === change.number)) continue;
      const runSource = run.head_repository?.full_name;
      if (
        (run.head_branch && run.head_branch !== change.branch) ||
        (runSource && !sameSource(runSource))
      )
        continue;
      if (linked.length === 1) {
        matched.push(run);
        continue;
      }
      if (run.head_branch !== change.branch || !sameSource(runSource)) {
        ambiguous = true;
        continue;
      }
      if (!linked.length) {
        unlinked.push(run);
        continue;
      }
      // GitHub links requests by SHA or branch, so some links name a different source.
      const candidates = linked.filter(
        ({ head }) =>
          (!head?.ref || head.ref === change.branch) &&
          repositoryMatch(run.head_repository, head?.repo) !== false,
      );
      if (
        candidates.length === 1 &&
        candidates[0]?.number === change.number &&
        candidates[0].head?.ref === change.branch &&
        repositoryMatch(run.head_repository, candidates[0].head.repo) === true
      )
        matched.push(run);
      else ambiguous = true;
    }
    if (unlinked.length) {
      const branch = encodeURIComponent(`${owner}:${change.branch}`);
      const requests = (await this.options.read(
        `${this.options.repoPath}/pulls?head=${branch}&state=all&per_page=100`,
      )) as BranchRequest[];
      // Include closed requests at this commit: a source branch can target two bases.
      const candidates = requests.filter(
        (pull) =>
          (pull.head.sha === undefined || pull.head.sha === head) &&
          pull.head.ref === change.branch &&
          (!pull.head.repo?.full_name || sameSource(pull.head.repo.full_name)),
      );
      if (
        requests.length < 100 &&
        candidates.length === 1 &&
        candidates[0]?.number === change.number &&
        candidates[0].head.sha === head &&
        sameSource(candidates[0].head.repo?.full_name)
      )
        matched.push(...unlinked);
      else ambiguous = true;
    }
    return { runs: matched, ambiguous };
  }

  /**
   * Same-attempt hosted-runner allocation recovery (docs/forge.md, "A held batch").
   * Any project's same-repository batch pull request workflow can retry an unplaced
   * hosted job in the same attempt and declare each replacement from a passing job
   * whose name contains `[infinitary-recovery]` via an annotation
   * `infinitary-recovered: <originalId>-><replacementId>[,...]`.
   */
  private async readAllocationRecovery(jobs: CheckRunJson[], workflows: SuiteRunJson[]) {
    const states = new Map<number, ForgeCheckState>();
    const repo = this.options.repoPath.slice("/repos/".length).toLowerCase();
    for (const run of workflows) {
      if (
        run.event !== "pull_request" ||
        !run.id ||
        !run.run_attempt ||
        run.head_repository?.full_name?.toLowerCase() !== repo
      )
        continue;
      const suite = jobs.filter(
        (job) => job.check_suite?.id === run.check_suite_id && job.app?.slug === "github-actions",
      );
      const cancelled = suite.filter((job) => job.id && job.conclusion === "cancelled");
      if (!cancelled.length) continue;
      const completed = run.status === "completed";
      if (completed && run.conclusion !== "success" && run.conclusion !== "failure") continue;
      const proofChecks = completed
        ? suite.filter(
            (job) =>
              job.id &&
              job.status === "completed" &&
              job.conclusion === "success" &&
              job.name.includes(ALLOCATION_RECOVERY_MARKER),
          )
        : [];
      if (completed && !proofChecks.length) continue;
      const attempt = await this.options.pages<ActionsJob>(
        `${this.options.repoPath}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`,
        (page) => (page as { jobs?: ActionsJob[] }).jobs ?? [],
      );
      if (!attempt.complete) continue;
      const current = attempt.items.filter(
        (job) => job.run_id === run.id && job.run_attempt === run.run_attempt,
      );
      const byId = new Map(current.map((job) => [job.id, job]));
      const replacements = new Map<number, number>();
      if (completed) {
        for (const proofCheck of proofChecks) {
          const proof = proofCheck.id === undefined ? undefined : byId.get(proofCheck.id);
          if (
            proof?.status !== "completed" ||
            proof.conclusion !== "success" ||
            !proof.name.includes(ALLOCATION_RECOVERY_MARKER)
          )
            continue;
          const notices = await this.options.pages<{ message?: string }>(
            `${this.options.repoPath}/check-runs/${proof.id}/annotations`,
            (page) => (Array.isArray(page) ? page : []),
          );
          if (!notices.complete) continue;
          for (const { message } of notices.items) {
            const match = ALLOCATION_RECOVERY_NOTICE.exec(message?.trim() ?? "");
            if (!match?.[1]) continue;
            for (const pair of match[1].split(",")) {
              const [origRaw, repRaw] = pair.trim().split("->");
              const originalId = Number(origRaw);
              const replacementId = Number(repRaw);
              const replacement = byId.get(replacementId);
              if (
                replacement &&
                replacement.id !== originalId &&
                replacement.id !== proof.id &&
                !replacement.name.includes(ALLOCATION_RECOVERY_MARKER) &&
                replacement.status === "completed" &&
                replacement.conclusion === "success"
              )
                replacements.set(originalId, replacement.id);
            }
          }
        }
      }
      for (const candidate of cancelled) {
        const original = candidate.id === undefined ? undefined : byId.get(candidate.id);
        if (original?.name !== candidate.name || !neverStarted(original)) continue;
        const passed = completed && replacements.has(original.id);
        if (completed && !passed) continue;
        const annotations = await this.options.pages<{ message?: string }>(
          `${this.options.repoPath}/check-runs/${original.id}/annotations`,
          (page) => (Array.isArray(page) ? page : []),
        );
        if (
          annotations.complete &&
          annotations.items.some(({ message }) => message?.startsWith(HOSTED_RUNNER_NOT_ACQUIRED))
        )
          states.set(original.id, passed ? "success" : "pending");
      }
    }
    return states;
  }

  /**
   * A later run of the same workflow, started by the same event at this
   * version, decides each check of the same name an earlier run left,
   * whatever that earlier check read: a duplicate the later run cancelled
   * (captain F26), or a failed request retried by a new one (INF-4584), as a
   * rerun's newest attempt decides inside one run. While the later run has
   * not created that check it reads pending; finished without one, the
   * earlier check counts as it reads, except a cancelled job that never
   * started once a later run passed: GitHub names a matrix job it cancelled
   * before expanding by its unexpanded template, which no later run makes
   * (INF-12323). A job cancelled after it started, such as one past its
   * timeout-minutes, which GitHub reads cancelled, still holds. A check the
   * app cannot place in a workflow run counts as it reads, facts preserved.
   */
  private async withoutSupersededRuns(
    runs: CheckRunJson[],
    workflowRuns: SuiteRunJson[],
    recovered: Map<number, ForgeCheckState>,
  ): Promise<ForgeCheck[]> {
    const read = runs.map((run) => {
      const workflow = workflowRuns.find((item) => item.check_suite_id === run.check_suite?.id);
      return {
        run,
        check: {
          name: run.name,
          state: (run.id === undefined ? undefined : recovered.get(run.id)) ?? runState(run),
          status: run.status,
          conclusion: run.conclusion,
          ...checkTimes(run.started_at, run.completed_at),
          ...(workflow
            ? {
                run: workflow.id,
                workflow: workflow.workflow_id,
                ...(workflow.name ? { workflowName: workflow.name } : {}),
                event: workflow.event,
              }
            : {}),
        },
      };
    });
    const bySuite = new Map(workflowRuns.map((run) => [run.check_suite_id, run]));
    const origin = (run: CheckRunJson) =>
      run.check_suite ? bySuite.get(run.check_suite.id) : undefined;
    const unstarted = new Map<number, Promise<Set<number>>>();
    const kept = await Promise.all(
      read.map(async ({ run, check }): Promise<ForgeCheck[]> => {
        const from = origin(run);
        if (!from) return [check];
        const later = workflowRuns.filter(
          (next) =>
            next.workflow_id === from.workflow_id &&
            next.event === from.event &&
            next.run_number > from.run_number,
        );
        if (later.length === 0) return [check];
        const decided = runs.some((other) => {
          const next = origin(other);
          return other.name === run.name && next !== undefined && later.includes(next);
        });
        if (decided) return [];
        // The later run holds no check of this name yet: pending until it
        // does, and as it read if the later run finished without one. A run
        // that passed must stand behind the drop: a later run cancelled before
        // any job holds no check that would read red in its place.
        if (later.some((next) => next.status !== "completed"))
          return [{ name: check.name, state: "pending" }];
        if (
          check.state === "cancelled" &&
          run.id !== undefined &&
          from.id !== undefined &&
          later.some((next) => next.conclusion === "success")
        ) {
          let jobs = unstarted.get(from.id);
          if (!jobs) {
            jobs = this.unstartedJobs(from.id);
            unstarted.set(from.id, jobs);
          }
          if ((await jobs).has(run.id)) return [];
        }
        return [check];
      }),
    );
    return kept.flat();
  }

  /**
   * The jobs of a workflow run's latest attempt that GitHub cancelled before
   * a runner took them, as allocation recovery reads them. A job's id is its
   * check's id. A list GitHub refuses or cuts short proves no job unstarted,
   * so the checks count as they read; a passing hiccup or a refused sign-in
   * fails the reading instead.
   */
  private async unstartedJobs(run: number): Promise<Set<number>> {
    let listed: { items: ActionsJob[]; complete: boolean };
    try {
      listed = await this.options.pages<ActionsJob>(
        `${this.options.repoPath}/actions/runs/${run}/jobs`,
        (page) => (page as { jobs?: ActionsJob[] }).jobs ?? [],
      );
    } catch (caught) {
      if (
        isSignInForgeFailure(caught) ||
        isTransientForgeFailure(caught) ||
        allowanceResetOf(caught) !== undefined
      )
        throw caught;
      return new Set();
    }
    if (!listed.complete) return new Set();
    return new Set(
      listed.items.filter((job) => job.run_id === run && neverStarted(job)).map((job) => job.id),
    );
  }
}

function runState(run: { status: string; conclusion: string | null }): ForgeCheckState {
  if (run.status !== "completed") return "pending";
  return RUN_CONCLUSIONS[run.conclusion ?? ""] ?? "pending";
}

const RUN_CONCLUSIONS: Record<string, ForgeCheckState> = {
  success: "success",
  failure: "failure",
  cancelled: "cancelled",
  timed_out: "timed_out",
  action_required: "action_required",
  startup_failure: "startup_failure",
  stale: "stale",
  skipped: "skipped",
  neutral: "neutral",
};

const STATUS_STATES: Record<string, ForgeCheckState> = {
  success: "success",
  failure: "failure",
  error: "error",
  pending: "pending",
};

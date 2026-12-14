/**
 * A background job's wakes: one running past its bound, its exit, a turn
 * that ended while it ran, a timed wait that came due, and a heavy run that
 * stayed quiet while others waited.
 *
 * The wake envelope, `renderWake` and `WAKE_WORDS`, the map of every
 * kind's words, are in `wakes.ts`.
 */

import { LOAD_COMMAND } from "@shared/load";
import { formatDurationShort } from "@shared/quotaSignals";
import { JOB_ID } from "../jobs/jobManager";
import { capWithOverflow } from "../overflow";
import type { QuietRunFacts } from "../placed/quietRun";
import type { TaskGate, TaskRecord } from "../storage/taskRecords";
import type { KindWords, TypedWake, WakeFacts, WakeLane, WakeTask } from "./wakes";

export type JobFacts =
  /**
   * The crewmate's running heavy run used almost no processor for ten minutes
   * while other runs waited in its line (INF-11418); nothing stopped it.
   */
  | QuietRunFacts
  | {
      /** A background job ran past its bound and no longer counts as the task moving. */
      kind: "job-bound";
      task: WakeTask;
      jobId: string;
      /** The job's command, already capped for a wake. */
      command: string;
      runMs: number;
      lineState?: "waiting" | "running";
    }
  | {
      /**
       * A check-back its crewmate set with nothing running stood past the
       * bound a job has (INF-7775 part B): it no longer counts as the task
       * moving, so the ladder climbs, and its time wakes the crewmate only
       * if no turn started first.
       */
      kind: "check-back-bound";
      task: WakeTask;
      /** What the crewmate said it waits for, already capped for a wake. */
      waitingFor: string;
      /** How long ago the crewmate set it. */
      setMs: number;
      /** How long until its time. */
      dueMs: number;
    }
  | {
      /** A timed wait on an active task is over: its steer. */
      kind: "timed-wait-over";
      reason?: string;
      /**
       * The hold ended sooner because the event it waited for came
       * (INF-5145 part 2): what arrived, one line each with its fenced
       * outside words, as an Automation event rule's run lists them.
       */
      event?: string;
      /**
       * The task's oldest background job, still running when the wait ended
       * (INF-1244): its command, already capped, and how long it has run.
       */
      job?: { command: string; runMs: number; jobId?: string };
    }
  | {
      /**
       * Its crewmate's turn ended with a background job running and no
       * check-back named (INF-1244): the one ask for a time, once per job.
       */
      kind: "check-back-ask";
      /** The job's command, already capped. */
      command: string;
      runMs: number;
      /** How long a job counts as the task moving (`JOB_BOUND_MS`). */
      boundMs: number;
    }
  | {
      /** A background job finished (R2): its owner's next wake or turn. */
      kind: "job-exit";
      to: WakeLane;
      jobId: string;
      /** The command, already cut to its excerpt. */
      command: string;
      exitCode: number | null;
      durationMs: number;
      /** The output's tail, already capped; absent when there was none. */
      tail?: string;
      /** It never exited: its computer's run, or its Claude client, ended first (`JobExit.interrupted`). */
      interrupted?: "quit" | "crash" | "client";
      /** Its owner stopped it by its id (`JobExit.stopped`). */
      stopped?: "owner";
    };

export type RunningJob = { jobId: string; command: string; startedAt: number };
export type BoundJob = RunningJob & { lineState?: "waiting" | "running" };

export function oldestBoundJob(
  shell: RunningJob | undefined,
  line: BoundJob | undefined,
): BoundJob | undefined {
  return line && (!shell || line.startedAt < shell.startedAt) ? line : shell;
}

/**
 * The steer a timed wait on an active task ends with (the sweep's active
 * branch), naming the task's oldest job when one still runs (INF-1244).
 */
export function timedWaitOver(
  gate: TaskGate,
  job?: RunningJob,
  now?: number,
  event?: string,
): TypedWake {
  return {
    facts: {
      kind: "timed-wait-over",
      ...(gate.reason ? { reason: gate.reason } : {}),
      ...(event !== undefined ? { event } : {}),
      ...(job && now !== undefined
        ? {
            job: {
              command: capWithOverflow(job.command, "timed-wait-command"),
              runMs: now - job.startedAt,
              jobId: job.jobId,
            },
          }
        : {}),
    },
  };
}

/** The name the job bound's wake goes out once for: the job. */
export function jobBoundOnce(job: Pick<BoundJob, "jobId" | "startedAt" | "lineState">): string {
  // A remote sample supplies elapsed age, not a stable timestamp on this clock.
  return job.lineState ? `job-bound:${job.jobId}` : `job-bound:${job.jobId}:${job.startedAt}`;
}

/**
 * A check-back its crewmate set with nothing of its running is its own look
 * again, which the app's timer wakes (INF-7775 part B): it counts as a timed
 * wait for `boundMs` from when it was set, as a sleep counts as a job, and no
 * longer. Past that the ladder climbs and one wake names it; its time steers
 * the crewmate unless a turn, such as the ladder's nudge, cleared it first.
 * A due one is never past its bound: the ladder's reconcile runs before the
 * gate sweep on each tick, and a nudge there would take the place of the one
 * steer its time sends. With a job running, the job's own bound is the
 * backstop.
 */
export function checkBackPastBound(
  record: Pick<TaskRecord, "gate" | "delivery">,
  running: boolean,
  now: number,
  boundMs: number,
): boolean {
  const back = record.delivery?.checkBack;
  return (
    record.gate?.kind === "at-time" &&
    back !== undefined &&
    record.gate.until === back.until &&
    !running &&
    now - back.at >= boundMs &&
    back.until > now
  );
}

/** The sort's reason for the check-back bound's wake. */
// i18n-exempt: a decision ledger summary, never shown to a person
export const CHECK_BACK_BOUND = "its crewmate's own check-back stood past the bound a job has.";

/** The name the check-back bound's wake goes out once for: the check-back. */
export function checkBackBoundOnce(taskId: string, back: { at: number }): string {
  return `check-back-bound:${taskId}:${back.at}`;
}

export function checkBackBoundWake(
  task: WakeTask,
  back: { at: number; until: number; waitingFor: string },
  now: number,
): TypedWake {
  return {
    facts: {
      kind: "check-back-bound",
      task: { id: task.id, title: task.title },
      waitingFor: capWithOverflow(back.waitingFor, "check-back-bound-reason"),
      setMs: now - back.at,
      dueMs: back.until - now,
    },
    once: checkBackBoundOnce(task.id, back),
  };
}

/**
 * The reply a report naming `check_back` gets about when its crewmate is
 * woken. With nothing running the app's own timer wakes it (INF-7775 part
 * B), so a crewmate never keeps a background sleep, and with it its client,
 * alive only to be woken.
 */
export function checkBackReceipt(minutes: number, running: boolean): string {
  const after = formatDurationShort(minutes * 60_000);
  // i18n-exempt: a reply served to the crewmate, never shown to a person
  return running
    ? `When this turn ends, the app wakes you in ${after} with your running job's facts, unless a turn starts before then.`
    : `When this turn ends, the app wakes you in ${after}, unless a turn starts before then. Nothing needs to run meanwhile: start no background sleep to wait.`;
}

/**
 * Background work no one named, as the words about a job call it: by where
 * it runs - a Claude client here, or the computer that runs the task's work,
 * whatever its backend there (INF-1536).
 */
export function unnamedBackgroundWork(computer?: string): string {
  return computer ? `background work on ${computer}` : "background work in the Claude client";
}

/**
 * A timed wait's words about its running job. The id is named only where
 * the steer names the cancel (`JOB_ID`): no cancel takes a Claude client's
 * id, whether its client's own for a named task or a host-internal key the
 * crewmate never saw for unnamed work.
 */
function jobWords(job: { command: string; runMs: number; jobId?: string }): string {
  const id = job.jobId && JOB_ID.test(job.jobId) ? `${job.jobId} ` : "";
  // i18n-exempt: a wake served to the crewmate's model, never shown to a person
  return `background job ${id}is still running after ${formatDurationShort(job.runMs)}: "${job.command}".`;
}

/**
 * How a timed wait's steer says to stop a stuck job. Only the job manager's
 * own jobs take the load command's cancel, and only they carry its id's
 * form (`JOB_ID`); a Claude client's background task, named by its client's
 * id or none, stops with the client's own tools.
 */
function stopWords(jobId: string | undefined): string {
  return jobId && JOB_ID.test(jobId)
    ? // i18n-exempt: a wake served to the crewmate's model, never shown to a person
      `stop it with \`${LOAD_COMMAND} cancel ${jobId}\` and say so`
    : // i18n-exempt: a wake served to the crewmate's model, never shown to a person
      "stop it and say so";
}

/** The check-back ask's once-name: one ask per job (INF-1244). */
export function checkBackAskOnce(job: { jobId: string; startedAt: number }): string {
  return `check-back-ask:${job.jobId}:${job.startedAt}`;
}

/** The one ask for a check-back time while a job runs (INF-1244). */
export function checkBackAsk(
  job: { jobId: string; command: string; startedAt: number },
  now: number,
  boundMs: number,
): TypedWake {
  return {
    facts: { kind: "check-back-ask", command: job.command, runMs: now - job.startedAt, boundMs },
    once: checkBackAskOnce(job),
  };
}

export function jobBoundWake(task: WakeTask, job: BoundJob, now: number): TypedWake {
  return {
    facts: {
      kind: "job-bound",
      task: { id: task.id, title: task.title },
      jobId: job.jobId,
      command: capWithOverflow(job.command, "job-bound-command"),
      runMs: now - job.startedAt,
      ...(job.lineState ? { lineState: job.lineState } : {}),
    },
    once: jobBoundOnce(job),
  };
}

/**
 * A job's end as its owner hears it: its exit, or that it never exited
 * because the run of the computer it ran on, or the Claude client it ran
 * in, ended first - and so no exit will come, which is what the owner may
 * have been waiting for.
 */
function renderJobExit(facts: Extract<WakeFacts, { kind: "job-exit" }>): string {
  const job = `${facts.to === "firstmate" ? "[fm-op]" : "[job]"} background job ${facts.jobId}`;
  if (facts.interrupted === "quit")
    return `${job} did not finish: "${facts.command}" was stopped after ${formatJobDuration(facts.durationMs)}, when Infinitary stopped on the computer running it. No exit will come; run it again if you still need its result.`;
  if (facts.interrupted === "crash")
    return `${job} did not finish there: "${facts.command}" was still running when Infinitary ended unexpectedly on the computer running it, and it may have kept running, even to the end. No exit will come; check what it left before you run it again.`;
  if (facts.interrupted === "client")
    return `${job} did not finish: "${facts.command}" was stopped after ${formatJobDuration(facts.durationMs)}, when the Claude Code process it ran in ended. No exit will come; run it again if you still need its result.`;
  if (facts.stopped === "owner")
    // i18n-exempt: a wake served to the crewmate's model, never shown to a person
    return `${job} stopped: you stopped "${facts.command}" after ${formatJobDuration(facts.durationMs)}, and it exited ${facts.exitCode ?? "by signal"}${facts.tail !== undefined ? `. Output tail:\n${facts.tail}` : " with no output"}`;
  return `${job} finished: "${facts.command}" exited ${facts.exitCode ?? "by signal"} after ${formatJobDuration(facts.durationMs)}${facts.tail !== undefined ? `. Output tail:\n${facts.tail}` : " with no output"}`;
}

/** A job's run time in the words its exit wake has always used. */
function formatJobDuration(ms: number): string {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))}s`;
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m ${Math.round((ms % 60_000) / 1000)}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export const JOB_WORDS: KindWords<JobFacts> = {
  "job-bound": (facts) =>
    facts.lineState
      ? // i18n-exempt: a wake served to the first mate, never shown to a person
        `[fm-op] Task ${facts.task.id} "${facts.task.title}": ${facts.command} is ${facts.lineState === "waiting" ? "still waiting" : "running"} after ${formatDurationShort(facts.runMs)} in its line. It no longer counts as the task moving, so the idle ladder now watches the task. Nothing stopped the run.`
      : `[fm-op] task ${facts.task.id} "${facts.task.title}" has had a background job running for ${Math.round((facts.runMs / 3_600_000) * 10) / 10} hours: "${facts.command}". It no longer counts as the task moving, so the idle ladder now watches the task; the job itself keeps running.`,
  // i18n-exempt: a wake served to the first mate, never shown to a person
  "check-back-bound": (facts) =>
    `[fm-op] task ${facts.task.id} "${facts.task.title}" has waited ${Math.round((facts.setMs / 3_600_000) * 10) / 10} hours on its crewmate's own check-back, with nothing of its running: "${facts.waitingFor}", due in ${formatDurationShort(facts.dueMs)}. It no longer counts as the task moving, so the idle ladder now watches the task.`,
  "timed-wait-over": (facts) =>
    facts.event !== undefined
      ? `The event this task was waiting for came${facts.reason ? ` (${facts.reason})` : ""}:\n${facts.event}\nCarry on from where you stopped.`
      : `The time this task was waiting for has come${facts.reason ? ` (${facts.reason})` : ""}.${facts.job ? ` Your ${jobWords(facts.job)} Read its output so far: if it is stuck or waiting on something that will not come, ${stopWords(facts.job.jobId)}; if it is still making progress, report again with check_back for your next look.` : ""} Carry on from where you stopped.`,
  "check-back-ask": (facts) =>
    `Your turn ended while your ${jobWords(facts)} Nothing tells you if it stalls until it ends or runs for ${formatDurationShort(facts.boundMs)}. Report again with check_back: how many minutes until you look at it again, and what you wait for. The app wakes you then with the job's facts. If you are not waiting on it, say so in that report.`,
  "job-exit": (facts) => renderJobExit(facts),
  "heavy-run-quiet": (facts) => renderQuietRun(facts),
};

/** A quiet heavy run as its crewmate hears it: what it holds, how long, and how many wait. */
function renderQuietRun(facts: QuietRunFacts): string {
  const processors = `${facts.demand.cpu} ${facts.demand.cpu === 1 ? "processor" : "processors"}`;
  const memory = `${(facts.demand.memoryBytes / 1024 ** 3).toFixed(2)} GB`;
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  const ran =
    facts.runningMs === undefined ? "" : ` and has run ${formatDurationShort(facts.runningMs)}`;
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  const waits = facts.waiting === 1 ? "1 other run waits" : `${facts.waiting} other runs wait`;
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  return `Your heavy run ${facts.hold} on ${facts.label} has used almost no processor for ${formatDurationShort(facts.quietMs)} while ${waits} in its line. It holds ${processors} and ${memory} declared${ran}. If its program is stuck or waiting on something that will not come, end it with \`${LOAD_COMMAND} cancel ${facts.hold}\` and say so in your next report; if it is still making progress, leave it running. The app stopped nothing.`;
}

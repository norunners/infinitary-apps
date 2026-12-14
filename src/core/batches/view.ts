import {
  type BatchChecksReading,
  type BatchesRepoView,
  type BatchesView,
  type BatchRecord,
  type BatchRepairView,
  batchRepairOf,
  repairFixesOf,
  repairTrialOf,
} from "@shared/batches";
import type { RepoView } from "@shared/repos";
import {
  awaitedJoins,
  declarationsOf,
  finishedWithin,
  lineLoops,
  loopNoteWords,
  nextBatchAt,
  practiceStands,
  rebuildStands,
  standingRebuild,
} from "./line";
import type { BatchPracticeSnapshot } from "./practice";
import { trialStands } from "./repairSet";

/** What the view reads of the app's own records for one repository. */
export type BatchesViewSources = {
  repos: readonly RepoView[];
  /** The project a repository belongs to, by its id. */
  projectOf: (repoId: string) => string | undefined;
  /** Where a repository's project lives, in the host's own name; undefined when unknown. */
  place: (repo: RepoView) => string | undefined;
  /** The open batch's checks as last read at its version. */
  reading: (repoId: string) => BatchChecksReading | undefined;
  /** The waiting line's latest practice snapshot, when it matches the current record. */
  practice?: (repoId: string) => BatchPracticeSnapshot | undefined;
  /** A task's key and title; undefined for a task no longer recorded. */
  task: (taskId: string) => { key: string; title: string } | undefined;
  /**
   * A task's standing merge approval: the newest version it covers and what
   * its newest run waits on, or null before one stops; undefined with none.
   */
  approval: (taskId: string) => { head: string; waits: string | null } | undefined;
  /** The task of an open review, or repair assessment, of a task; undefined with none. */
  review: (taskId: string) => string | undefined;
  now: number;
};

/**
 * `batches.list` (docs/forge.md, "The Batches panel"): each repository on
 * batched pull requests, or whose record still holds a batch, with its line,
 * open batch, changes left out and the batches that ended in the last day,
 * each task by its key. It reads only the app's own record and the last
 * pass's checks reading; nothing is asked where the project lives.
 */
export function batchesView(sources: BatchesViewSources): BatchesView {
  return {
    repos: sources.repos.flatMap((repo) => {
      const record = repo.batch;
      if (repo.kind !== "project" || (repo.delivery !== "queue-pr" && !holdsAny(record, sources)))
        return [];
      return [repoView(repo, record ?? { line: [], receipts: [], leftOut: [] }, sources)];
    }),
  };
}

/** Whether a record still shows something: a change in line, an open batch, one left out or one that ended. */
function holdsAny(record: BatchRecord | undefined, sources: BatchesViewSources): boolean {
  if (!record) return false;
  return (
    record.line.length > 0 ||
    record.open !== undefined ||
    record.leftOut.length > 0 ||
    finishedWithin(record.finished ?? [], sources.now).length > 0
  );
}

function repoView(
  repo: RepoView,
  record: BatchRecord,
  sources: BatchesViewSources,
): BatchesRepoView {
  const keyOf = (taskId: string) => sources.task(taskId)?.key ?? null;
  const taskOf = (taskId: string, title?: string) => {
    const task = sources.task(taskId);
    return { taskId, key: task?.key ?? null, title: title ?? task?.title ?? "" };
  };
  const open = record.open;
  const trial = repairTrialOf(record);
  const fixIds = repairFixesOf(record);
  const gap = repo.batchGap ?? null;
  const reading = open ? sources.reading(repo.id) : undefined;
  const practice = sources.practice?.(repo.id);
  const waiting = record.line.filter((change) => !rebuildStands(record, change));
  const loops = lineLoops(waiting);
  const waitingLine = waiting.filter((change) => !loops.has(change.taskId));
  // A loop stays in the record's line, so a practice still reads those versions as waiting.
  const lineHeads = waiting.map(({ taskId, head }) => ({ taskId, head }));
  const activePracticeRebuild = (change: { taskId: string; head: string }) => {
    const told = record.rebuilds?.find(
      (entry) => entry.taskId === change.taskId && entry.head === change.head && !entry.merged,
    );
    if (!told) return undefined;
    const stands = told.practice
      ? practiceStands(record, told.members, lineHeads)
      : Boolean(open && told.branch === open.branch);
    return stands ? told : undefined;
  };
  const practiceOnTrial = practice?.trial === true;
  // A stale open batch with no early run to count on: the line waits for that batch. With an
  // early run standing, a change with no reading yet is only not checked yet.
  const waitsBatch = Boolean(open?.stale && open.members.length > 0 && !trialStands(record));
  const practiceOnHeld =
    practice?.held === true ||
    Boolean(
      !practiceOnTrial &&
        open?.hold &&
        waitingLine.some((change) => {
          const told = activePracticeRebuild(change);
          return (
            told?.practice === true &&
            open.members.length > 0 &&
            open.members.every((member) =>
              told.members.some(
                (carried) => carried.taskId === member.taskId && carried.head === member.head,
              ),
            )
          );
        }),
    );
  return {
    repoId: repo.id,
    name: repo.name,
    projectId: sources.projectOf(repo.id) ?? null,
    place: sources.place(repo) ?? null,
    gap,
    nextBatchAt: nextBatchAt(record, gap ?? undefined) ?? null,
    paused: record.paused?.at ?? null,
    ...(practiceOnHeld ? { practiceOnHeld: true } : {}),
    ...(practiceOnTrial ? { practiceOnTrial: true } : {}),
    // A version whose rebuild stands waits for its rebuilt version in no batch: it reads as left out.
    line: waitingLine.map((change) => {
      const practiced = practice?.entries.find(
        (entry) => entry.taskId === change.taskId && entry.head === change.head,
      );
      const activeRebuild = !practiced ? activePracticeRebuild(change) : undefined;
      const waitsKey =
        practiced?.state === "waiting-base" && practiced.ahead ? keyOf(practiced.ahead) : null;
      const state =
        practiced?.state === "waiting-base" || practiced?.state === "clashes"
          ? undefined
          : (practiced?.state ?? (activeRebuild ? "rebuilding" : undefined));
      const aheadKey = state && practiced?.ahead ? keyOf(practiced.ahead) : null;
      return {
        ...taskOf(change.taskId, change.title),
        at: change.at,
        afterKey: change.after ? keyOf(change.after) : null,
        fix: declarationsOf(record, change).length > 0,
        ...(state ? { practice: state } : {}),
        ...(aheadKey ? { practiceAheadKey: aheadKey } : {}),
        ...(waitsKey ? { practiceWaitsKey: waitsKey } : {}),
        ...(practiced?.state === "clashes" ? { practiceClashes: true } : {}),
        ...(waitsBatch && !practiced && !state ? { practiceWaitsBatch: true } : {}),
      };
    }),
    open: open
      ? {
          number: open.number ?? null,
          url: open.url ?? null,
          head: open.head,
          since: open.since,
          members: open.members.map((member) => taskOf(member.taskId, member.title)),
          hold: open.hold
            ? {
                reason: open.hold.reason,
                at: open.hold.at,
                checks: open.hold.checks,
                detail: open.hold.detail ?? null,
              }
            : null,
          queued: open.queued === open.head,
          stale: open.stale === true,
          fixKeys: fixIds.flatMap((taskId) => keyOf(taskId) ?? []),
          ...(open.waits?.length
            ? {
                waits: open.waits.map((wait) => ({
                  ...taskOf(
                    wait.taskId,
                    open.members.find((member) => member.taskId === wait.taskId)?.title,
                  ),
                  since: wait.since,
                })),
              }
            : {}),
          checks: reading ?? null,
          repair: repairView(batchRepairOf(open, fixIds), sources, taskOf),
          awaitsFix: Boolean(record.repairSet?.awaits),
          passed: record.repairSet?.passed?.head === open.head,
          ...(record.repairSet?.passed?.head === open.head
            ? { passedChecks: record.repairSet.passed.checks }
            : {}),
          fixJoins: Boolean(open.hold) && awaitedJoins(record),
          checkingFix:
            trial && !trial.failed ? taskOf(trial.task, trial.members.at(-1)?.title) : null,
          fixRun: trial
            ? {
                ...taskOf(trial.task, trial.members.at(-1)?.title),
                since: trial.pushed ?? trial.at,
                outcome: trial.failed ? "failed" : trial.passed ? "passed" : "running",
              }
            : null,
        }
      : null,
    leftOut: [
      ...record.leftOut.map((entry) => ({
        ...taskOf(entry.taskId),
        reason: entry.reason,
        aheadKey: entry.ahead && !entry.recovery ? keyOf(entry.ahead) : null,
        ...nextFacts(entry.taskId, entry.head, sources, taskOf),
        alone: entry.alone === true,
      })),
      ...record.line.flatMap((change) => {
        const waits = standingRebuild(record, change);
        if (waits)
          return [
            {
              ...taskOf(change.taskId, change.title),
              reason: waits.reason,
              aheadKey: null,
              ...nextFacts(change.taskId, change.head, sources, taskOf),
              alone: false,
            },
          ];
        const loop = loops.get(change.taskId);
        return loop
          ? [
              {
                ...taskOf(change.taskId, change.title),
                reason: loopNoteWords(loop, (id) => keyOf(id) ?? id),
                aheadKey: null,
                ...nextFacts(change.taskId, change.head, sources, taskOf),
                alone: false,
              },
            ]
          : [];
      }),
    ],
    finished: finishedWithin(record.finished ?? [], sources.now).map((batch) => ({
      number: batch.number,
      url: batch.url ?? null,
      formed: batch.formed,
      ended: batch.ended,
      outcome: batch.outcome,
      ...(batch.stopped ? { stopped: true } : {}),
      holds: batch.holds,
      members: batch.members.map((member) => taskOf(member.taskId, member.title)),
    })),
  };
}

/**
 * What a left-out version's next step reads beyond its entry: the open
 * review of its task, and whether its task's kept approval covers a newer
 * version whose run waits only on its checks, or has not stopped yet.
 */
function nextFacts(
  taskId: string,
  head: string,
  sources: BatchesViewSources,
  taskOf: (taskId: string) => { taskId: string; key: string | null; title: string },
): { review: { taskId: string; key: string | null; title: string } | null; rejoins: boolean } {
  const review = sources.review(taskId);
  const approval = sources.approval(taskId);
  return {
    review: review ? taskOf(review) : null,
    rejoins:
      approval !== undefined &&
      approval.head !== head &&
      (approval.waits === null || approval.waits === "checks"),
  };
}

/** The hold's repair as `batches.list` names it, by its task's key and title. */
function repairView(
  repair: ReturnType<typeof batchRepairOf>,
  sources: BatchesViewSources,
  taskOf: (taskId: string) => { taskId: string; key: string | null; title: string },
): BatchRepairView | null {
  const reviewOf = (taskId: string | undefined) => (taskId ? taskOf(taskId) : null);
  return repair
    ? {
        ...taskOf(repair.taskId),
        own: repair.own,
        fixing: repair.fixing,
        review: reviewOf(sources.review(repair.taskId)),
      }
    : null;
}

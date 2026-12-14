import type { BatchChange, BatchRecord } from "@shared/batches";
import { formatDurationShort } from "@shared/quotaSignals";
import { encode } from "@toon-format/toon";
import { lineBehind } from "../batches/lineBehind";
import type { InboxStore } from "../storage/inboxStore";
import type { TaskRecord } from "../storage/taskRecords";
import { liveFirstmateTask } from "../tasks/firstmateTasks";
import { TaskService } from "../tasks/taskService";
import { keyOrId } from "../tasks/taskWriter";
import { batchTakes } from "./batchMembership";
import type { IdleLadder } from "./idleLadder";
import { type KeptMergeStop, keptMergeStop } from "./keptMergeStop";
import { keptMergeRests } from "./mergeAuthorization";
import { startedBuilding } from "./nextMove";
import { readerSavedLine, servedTaskTitle, withReaderDataReminder } from "./readerData";

/**
 * The standing list (INF-6664 piece 1; docs/report-sort.md, "The standing
 * list"): waiting work that no wake reports to the first mate, every hold
 * and wait on unstarted work (INF-6853), and idle work nothing runs or
 * watches (INF-7116), and approved work a newer batch formed without, in
 * a project's batch line (INF-12070 fix 2) or out of it (INF-12323), read from typed facts the
 * record already holds. It only reads; each store keeps its
 * one writer, and the new mark rides the inbox's once-names, so it adds no
 * store.
 */

const DAY_MS = 24 * 60 * 60_000;

/**
 * Idle this long with nothing running or watching it is an idle row
 * (INF-7116 fix 4): well past the idle ladder's nudge and wake
 * (`STALL_WAKE_MS`, `IDLE_WAKE_MS`), so a row names idle work the ladder
 * did not report.
 */
export const IDLE_ROW_MS = 2 * 60 * 60_000;

/**
 * At most this many rows, those marked new first and the rest oldest first;
 * the rest are counted. New rows lead so a row the cap would cut still
 * reaches the reader at each milestone.
 */
export const STANDING_ROW_CAP = 12;

/**
 * The ages, in days, at which a row reads new again: its first appearance,
 * then 1, 3 and 7 days, then every 7 days after that.
 */
function milestoneDays(ageMs: number): number {
  const days = Math.floor(Math.max(0, ageMs) / DAY_MS);
  if (days >= 7) return days - (days % 7);
  if (days >= 3) return 3;
  if (days >= 1) return 1;
  return 0;
}

/**
 * The once-name that marks a row seen at its current milestone, recorded
 * about the row's task: one per stay (its since) and milestone, so a new
 * stay or the next milestone reads new again. A parked part that had
 * prerequisites and whose prerequisites have all closed carries
 * `:prerequisites-closed` too, so that close reads new again inside the
 * same milestone.
 */
export function standingOnce(since: number, now: number, prerequisitesClosed = false): string {
  const name = `standing:${since}:${milestoneDays(now - since)}`;
  return prerequisitesClosed ? `${name}:prerequisites-closed` : name;
}

/** A hold set more than this far ahead is a wait, not a check-back. */
const HELD_ROW_MS = DAY_MS;

type RowBase = {
  taskId: string;
  key: string;
  title: string;
  /** When the stay began, read from the record. */
  since: number;
  /** Whether its current milestone's once-name is not yet recorded. */
  new: boolean;
  /** The once-name a delivery records about `taskId` to mark it seen. */
  once: string;
};

export type StandingRow =
  | (RowBase & {
      kind: "parked-part";
      parent: string;
      /** Its parent's other open parts. */
      openSiblings: number;
      /** Whether every task it waits on has closed. */
      prerequisitesClosed: boolean;
    })
  | (RowBase & {
      kind: "open-ended-wait";
      /** The newest report's observation of what it waits for. */
      reason: string;
    })
  | (RowBase & {
      kind: "held";
      /** The hold's time. */
      until: number;
      /** The hold's reason, as the first mate wrote it. */
      reason: string;
      /** Whether an Automation event or an app update ends it sooner. */
      endsSooner: { event: boolean; update: boolean };
    })
  | (RowBase & {
      /** Idle past `IDLE_ROW_MS` with nothing running, watching or ending its quiet. */
      kind: "idle";
    })
  | (RowBase & {
      /** A task assigned to the first mate (`WorkShape.doer`), listed until it closes it. */
      kind: "firstmate-task";
      goal: string;
      /** Whether a start handed it to the first mate already. */
      handed: boolean;
      /** The merged task whose story left it to the first mate, for an after-merge step. */
      origin?: string;
    })
  | (RowBase & {
      /**
       * Approved work a batch formed without: its change waits in its
       * project's batch line, or its kept approval stands with no change in
       * the line or the open batch, approved before that project's newest
       * batch formed, which did not carry it. Its since is that formation, so
       * each batch formed without it reads new again.
       */
      kind: "passed-over";
      /** The project whose batches it waits for. */
      project: string;
    } & (
        | {
            place: "line";
            /** When its version was approved into the line. */
            inLineSince: number;
            /**
             * The task out of the line it waits behind, by key (`lineBehind`), with the changes
             * in line between and where that task's own kept merge stopped.
             */
            behind?: { key: string; via?: string[]; stop?: KeptMergeStop };
          }
        | {
            /** Its kept approval stands with no change in the line or the open batch. */
            place: "out-of-line";
            /** When the captain approved it. */
            approvedAt: number;
            /** Where its kept merge stopped, from the host's own facts (`keptMergeStop`). */
            stop?: KeptMergeStop;
          }
      ))
  | (RowBase & {
      kind: "linked-wait";
      /** The work only a start begins that it waits on, and whether each is the captain's to move (`TaskStarts.startIsCaptains`). */
      waits: { taskId: string; key: string; title: string; stopped: boolean }[];
    });

/** A row before its new mark is read. */
type Unmarked<R = StandingRow> = R extends StandingRow ? Omit<R, "new" | "once"> : never;

export type StandingWork = {
  rows: StandingRow[];
  /** Standing rows past the cap, left out. */
  more: number;
  /** Open work on request that is not a row or a saved plan, by how long since it was filed. */
  filedForLater: { under3Days: number; days3To14: number; over14Days: number };
  /** Open work on request built on an answer that closed: a saved plan not built. */
  savedPlans: { count: number; oldest?: number };
};

export type StandingWorkHost = {
  tasks: TaskService;
  /** Each project's id, name and saved batch record, as the project list reads them. */
  repos: { list(): readonly { id: string; name: string; batch?: BatchRecord }[] };
  inbox: Pick<InboxStore, "woken">;
  /** The work a task waits on and what holds it, as the idle ladder reads them. */
  waits: Pick<IdleLadder, "unstartedWaits" | "underwayWaits" | "witnesses">;
};

/**
 * Its parent, when that parent is begun: live, building work rather than an
 * answer (whose parts are ideas for later), and it or another part started
 * building work. As in the next-move check, a part that delivers an answer,
 * a dropped part and a part the captain stopped make nothing begun.
 */
function begunParent(tasks: TaskService, record: TaskRecord): TaskRecord | undefined {
  const parent = record.parentId ? tasks.get(record.parentId) : undefined;
  if (!parent || TaskService.isClosed(parent) || parent.shape?.deliverable === "answer") return;
  const begun =
    startedBuilding(parent) ||
    tasks.graph
      .children(parent.id)
      .some(
        (part) =>
          part.id !== record.id && startedBuilding(part) && !tasks.starts.stoppedByCaptain(part),
      );
  return begun ? parent : undefined;
}

function parkedPart(tasks: TaskService, record: TaskRecord): Unmarked | undefined {
  if (!tasks.starts.stoppedByCaptain(record)) return;
  const parent = begunParent(tasks, record);
  if (!parent) return;
  return {
    kind: "parked-part",
    taskId: record.id,
    key: keyOrId(record),
    title: record.title,
    since: tasks.starts.latestStopAt(record.id) ?? record.createdAt,
    parent: keyOrId(parent),
    openSiblings: tasks.graph
      .openChildren(parent.id)
      .filter((part) => part.id !== record.id && !TaskService.isDeliveryChild(part)).length,
    prerequisitesClosed: tasks.graph.waitingOn(record.id).length === 0,
  };
}

/**
 * A started, idle task out of the backlog whose newest report declared a
 * work wait with no end: nothing typed ends it. A gate (a dated hold, an
 * allowance, a card for the captain) is a typed end, so a gated task is not
 * one. A turn that failed after that report ends the wait, as the idle
 * ladder reads a declared wait (`IdleLadder.declaredWait`). Until the idle
 * ladder reaches its last rung (its stall card) the ladder itself wakes the
 * first mate about the task, so only a wait past rung 3 with that card gone
 * is one no wake reports.
 */
function openEndedWait(tasks: TaskService, record: TaskRecord): Unmarked | undefined {
  if (record.activity !== "idle" || record.backlogSince != null || record.gate) return;
  if ((record.recoveryRung ?? 0) < 3) return;
  const report = tasks.lastReportEntries(record.id).at(-1);
  const wait = report?.declared.workWait;
  if (!report || !wait || wait.end) return;
  if ((tasks.lastFailureAt(record.id) ?? -1) > report.at) return;
  return {
    kind: "open-ended-wait",
    taskId: record.id,
    key: keyOrId(record),
    title: record.title,
    since: report.at,
    reason: wait.observation,
  };
}

type PassedOver = { project: string; change: BatchChange; formed: number; behind?: string[] };

type BatchedProject = { name: string; record: BatchRecord; formed: number; carried: Set<string> };

/**
 * The tasks a project's newest batch carried: a member of it, open or
 * finished, that came back to the line was carried by it.
 */
function carriedBy(record: BatchRecord, formed: number): Set<string> {
  return new Set(
    [
      ...(record.open?.since === formed ? record.open.members : []),
      ...(record.finished ?? [])
        .filter((batch) => batch.formed === formed)
        .flatMap((batch) => batch.members),
    ].map((member) => member.taskId),
  );
}

/** Each project with a batch formed, by id. */
function batchedProjects(host: StandingWorkHost): Map<string, BatchedProject> {
  const found = new Map<string, BatchedProject>();
  for (const repo of host.repos.list()) {
    const record = repo.batch;
    const formed = record?.formed;
    if (!record || formed === undefined) continue;
    found.set(repo.id, { name: repo.name, record, formed, carried: carriedBy(record, formed) });
  }
  return found;
}

/**
 * Each change in a project's line that the project's newest batch formed
 * without (INF-12070 fix 2), by task: INF-10838's approved change sat in
 * line while three batches formed without it, and the kept merge resting
 * there (`mergeInLine`) kept it off the idle row. A change approved after
 * that batch formed has not met a batch yet, and a change that batch carried
 * before it came back to the line is not passed over. One built on another
 * task's approved version (`after`) while that task is open waits in line
 * with no note (forge.md's "Batches of your own") until that task's change is
 * carried, so it is passed over only while that task has no change in the
 * line or the open batch (`lineBehind`): then no batch can carry it, as no
 * batch carried INF-11625's five dependents on Dec 11 (INF-12323), and its
 * row names that task (`behind`, by task id, the changes in line between
 * first).
 */
function passedOverChanges(
  host: StandingWorkHost,
  projects: ReadonlyMap<string, BatchedProject>,
): Map<string, PassedOver> {
  const found = new Map<string, PassedOver>();
  const closed = (taskId: string) => {
    const task = host.tasks.get(taskId);
    return task === undefined || TaskService.isClosed(task);
  };
  for (const { name, record, formed, carried } of projects.values()) {
    for (const change of record.line) {
      if (change.at >= formed || carried.has(change.taskId)) continue;
      if (change.after !== undefined && !closed(change.after)) {
        const behind = lineBehind(record, change.taskId, closed);
        if (!behind || restsOnChecks(host.tasks.get(behind.taskId)?.delivery)) continue;
        found.set(change.taskId, {
          project: name,
          change,
          formed,
          behind: [...(behind.via ?? []), behind.taskId],
        });
        continue;
      }
      found.set(change.taskId, { project: name, change, formed });
    }
  }
  return found;
}

/**
 * A kept merge resting on checks still running clean, as after an accepted
 * repair or a rerun of a cancelled check, moves on its own and goes back in
 * line when they pass (`keptMergeRests`): neither it nor a change in line
 * behind it is passed over while it rests.
 */
function restsOnChecks(delivery: TaskRecord["delivery"] | undefined): boolean {
  return delivery?.mergeAuthorization?.waiting?.on === "checks" && keptMergeRests(delivery);
}

/**
 * A kept approval a batch formed without while it had no change in the line
 * (INF-12323): the captain's approval stands on a batched project, the task
 * has no change in that project's line or open batch, and the project's
 * newest batch formed after the approval without carrying it. On Dec 11
 * INF-11625's kept merge stopped on one cancelled check, out of the line,
 * and two batches formed without it while no row listed it.
 */
function outOfLine(
  tasks: TaskService,
  record: TaskRecord,
  projects: ReadonlyMap<string, BatchedProject>,
): Unmarked | undefined {
  const kept = record.delivery?.mergeAuthorization;
  if (kept?.status !== "standing") return;
  // Only an approval the batch takes, by its own rule: a reviewed pull request that merges
  // alone, or a change opened in another project, never joins a batch.
  if (!batchTakes(tasks, record, kept)) return;
  const project = projects.get(kept.target.repoId);
  if (!project || kept.at >= project.formed || project.carried.has(record.id)) return;
  if (restsOnChecks(record.delivery)) return;
  const { record: batch } = project;
  if (batch.line.some((change) => change.taskId === record.id)) return;
  if (batch.open?.members.some((member) => member.taskId === record.id)) return;
  const stop = keptMergeStop(record.delivery);
  return {
    kind: "passed-over",
    taskId: record.id,
    key: keyOrId(record),
    title: record.title,
    since: project.formed,
    project: project.name,
    place: "out-of-line",
    approvedAt: kept.at,
    ...(stop ? { stop } : {}),
  };
}

/** A started, idle task out of the backlog whose approved work a newer batch formed without. */
function passedOver(
  tasks: TaskService,
  record: TaskRecord,
  lines: ReadonlyMap<string, PassedOver>,
  projects: ReadonlyMap<string, BatchedProject>,
): Unmarked | undefined {
  if (record.activity !== "idle" || record.backlogSince != null) return;
  const line = lines.get(record.id);
  if (!line) return outOfLine(tasks, record, projects);
  const key = (taskId: string) => {
    const task = tasks.get(taskId);
    return task ? keyOrId(task) : taskId;
  };
  const chain = line.behind?.map(key);
  const behindId = line.behind?.at(-1);
  const behindKey = chain?.at(-1);
  const behindStop =
    behindId !== undefined ? keptMergeStop(tasks.get(behindId)?.delivery) : undefined;
  return {
    kind: "passed-over",
    taskId: record.id,
    key: keyOrId(record),
    title: record.title,
    since: line.formed,
    project: line.project,
    place: "line",
    inLineSince: line.change.at,
    ...(chain && behindKey
      ? {
          behind: {
            key: behindKey,
            ...(chain.length > 1 ? { via: chain.slice(0, -1) } : {}),
            ...(behindStop ? { stop: behindStop } : {}),
          },
        }
      : {}),
  };
}

/**
 * A started task out of the backlog that the first mate held for more than
 * a day from when it set the hold (`TaskTurns.holdSetAt`): a hold's reason
 * is words no code reads, so nothing else reports what it waits for until
 * its time. A shorter hold is a check-back its time soon ends.
 */
function heldRow(tasks: TaskService, record: TaskRecord): Unmarked | undefined {
  const gate = record.gate;
  if (record.backlogSince != null || gate?.kind !== "at-time" || gate.until === undefined) return;
  const since = tasks.turns.holdSetAt(record);
  if (since === undefined || gate.until - since <= HELD_ROW_MS) return;
  return {
    kind: "held",
    taskId: record.id,
    key: keyOrId(record),
    title: record.title,
    since,
    until: gate.until,
    reason: gate.reason ?? "",
    endsSooner: { event: gate.ref !== undefined, update: gate.update !== undefined },
  };
}

/**
 * A started, idle task out of the backlog, with no gate, whose waits end
 * only in work nobody has started (`IdleLadder.unstartedWaits`), work the
 * captain stopped included. A wait on work underway beside them is no row:
 * that work's close wakes the task. Its stay starts at its newest live
 * `blocks` link, or when it went idle for a wait no link names.
 */
function linkedWait(host: StandingWorkHost, record: TaskRecord): Unmarked | undefined {
  if (record.activity !== "idle" || record.backlogSince != null || record.gate) return;
  const { tasks } = host;
  const waited = host.waits.unstartedWaits(record);
  if (waited.length === 0 || host.waits.underwayWaits(record).length > 0) return;
  const linkedAt = tasks.graph.liveBlocks(record.id).map(({ link }) => link.createdAt);
  return {
    kind: "linked-wait",
    taskId: record.id,
    key: keyOrId(record),
    title: record.title,
    since: linkedAt.length > 0 ? Math.max(...linkedAt) : (record.idleSince ?? record.updatedAt),
    waits: waited.map((task) => ({
      taskId: task.id,
      key: keyOrId(task),
      title: task.title,
      stopped: tasks.starts.startIsCaptains(task),
    })),
  };
}

/**
 * A started, idle task out of the backlog, with no gate, idle past
 * `IDLE_ROW_MS` (INF-7116 fix 4): INF-6937 sat 31 hours after its report
 * while a leftover notice in its inbox made every watcher read it as moving.
 * So this reads only typed facts that something runs, watches or ends its
 * quiet, and never the inbox's deliverable witness: a job in its bound, an
 * open review, watched checks, a merge in line, a card or answer on the
 * captain's screen, a put-off, a wait on work underway or unstarted, a
 * held account, an out-of-reach computer, a pending settle, or a work wait
 * its newest report declared that no later failed turn ended, once the idle
 * ladder has acted on this idle stay (its rung past 0): a declared wait has
 * no owner, and at rung 0 the ladder may be the watcher misreading it. A request to
 * the first mate, a finished report with no card and a captain reply
 * waiting on its crewmate are no watcher: each is a move nobody made.
 */
function idleRow(host: StandingWorkHost, record: TaskRecord, now: number): Unmarked | undefined {
  if (record.activity !== "idle" || record.backlogSince != null || record.gate) return;
  const since = record.idleSince;
  if (since == null || now - since < IDLE_ROW_MS) return;
  const { tasks } = host;
  const report = tasks.lastReportEntries(record.id).at(-1);
  const declaredWait =
    report?.declared.workWait !== undefined && (tasks.lastFailureAt(record.id) ?? -1) <= report.at;
  if (declaredWait && (record.recoveryRung ?? 0) > 0) return;
  const held = host.waits.witnesses(record.id, now);
  if (
    held.jobsRunning ||
    held.reviewOpen ||
    held.checksWatched ||
    held.mergeInLine ||
    held.decisionCardOpen ||
    held.finishedCardUp ||
    held.answerReady ||
    held.putOff ||
    held.waitsOnUnderway ||
    held.waitsOnUnstarted ||
    held.waitsOnStopped ||
    held.accountHeld ||
    held.outOfReach ||
    held.pendingSettle
  )
    return;
  return { kind: "idle", taskId: record.id, key: keyOrId(record), title: record.title, since };
}

/**
 * A live task assigned to the first mate (`WorkShape.doer`): no wake comes
 * back for it once its hand-off is read, so the list names it from its
 * filing until the first mate closes or drops it.
 */
function firstmateTask(tasks: TaskService, record: TaskRecord): Unmarked | undefined {
  if (!liveFirstmateTask(record)) return;
  const step = record.delivery?.firstmateStep;
  const origin = step ? tasks.get(step.origin) : undefined;
  return {
    kind: "firstmate-task",
    taskId: record.id,
    key: keyOrId(record),
    title: record.title,
    since: record.createdAt,
    goal: record.goal ?? "",
    handed: tasks.starts.handedToFirstmate(record.id),
    ...(step ? { origin: origin ? keyOrId(origin) : step.origin } : {}),
  };
}

function savedPlan(tasks: TaskService, record: TaskRecord): boolean {
  const basis = tasks.graph.basisOf(record);
  const plan = basis ? tasks.resolve(basis.ref) : undefined;
  return plan?.status === "done" && plan.shape?.deliverable === "answer";
}

export function standingWork(host: StandingWorkHost, now: number): StandingWork {
  const { tasks } = host;
  const found: Unmarked[] = [];
  const filedForLater = { under3Days: 0, days3To14: 0, over14Days: 0 };
  const savedPlans: StandingWork["savedPlans"] = { count: 0 };
  const projects = batchedProjects(host);
  const lines = passedOverChanges(host, projects);
  for (const record of tasks.listLive()) {
    const own = firstmateTask(tasks, record);
    if (own) {
      found.push(own);
      continue;
    }
    if (record.kind !== "work" || TaskService.isDeliveryChild(record)) continue;
    const onRequest = record.status === "open" && record.startPolicy === "on-request";
    const row =
      onRequest || record.backlogSince != null
        ? parkedPart(tasks, record)
        : record.status === "active"
          ? (passedOver(tasks, record, lines, projects) ??
            heldRow(tasks, record) ??
            linkedWait(host, record) ??
            openEndedWait(tasks, record) ??
            idleRow(host, record, now))
          : undefined;
    if (row) {
      found.push(row);
      continue;
    }
    if (!onRequest) continue;
    if (savedPlan(tasks, record)) {
      savedPlans.count += 1;
      savedPlans.oldest = Math.min(savedPlans.oldest ?? record.createdAt, record.createdAt);
      continue;
    }
    const age = now - record.createdAt;
    if (age < 3 * DAY_MS) filedForLater.under3Days += 1;
    else if (age <= 14 * DAY_MS) filedForLater.days3To14 += 1;
    else filedForLater.over14Days += 1;
  }
  const marked = found.map((row) => {
    // Only a part that had prerequisites reads new on their close.
    const closed =
      row.kind === "parked-part" &&
      row.prerequisitesClosed &&
      tasks.graph.linksTo(row.taskId).some((link) => link.type === "blocks");
    const once = standingOnce(row.since, now, closed);
    return { ...row, once, new: !host.inbox.woken(row.taskId, once) } as StandingRow;
  });
  marked.sort(
    (a, b) => Number(b.new) - Number(a.new) || a.since - b.since || a.key.localeCompare(b.key),
  );
  const rows = marked.slice(0, STANDING_ROW_CAP);
  return { rows, more: marked.length - rows.length, filedForLater, savedPlans };
}

/**
 * The list in the first mate's context format (TOON), each title as the
 * context serves it and each wait's reason between reader-data marks, with
 * the one reminder after them.
 */
export function standingWorkText(tasks: TaskService, list: StandingWork, now: number): string {
  const iso = (at: number) => new Date(at).toISOString();
  const title = (task: { taskId: string; title: string }) =>
    servedTaskTitle({ id: task.taskId, title: task.title }, tasks.graph, "line");
  const reason = (row: { taskId: string; reason: string }) =>
    readerSavedLine(`standing:${row.taskId}:reason`, row.reason);
  // Check names come from where the project lives, so they ride between reader-data marks.
  const stopFields = (taskId: string, stop: KeptMergeStop, prefix: "" | "behind_") => ({
    [`${prefix}merge_stopped_on`]: stop.on,
    [`${prefix}stopped_at`]: stop.head,
    ...(stop.red.length > 0
      ? {
          [`${prefix}red_checks`]: readerSavedLine(
            `standing:${taskId}:${prefix}red-checks`,
            stop.red.join(", "),
          ),
        }
      : {}),
  });
  const fields = (row: StandingRow) => {
    switch (row.kind) {
      case "parked-part":
        return {
          parent: row.parent,
          open_siblings: row.openSiblings,
          prerequisites_closed: row.prerequisitesClosed,
        };
      case "open-ended-wait":
        return { reason: reason(row) };
      case "idle":
        return {};
      case "passed-over":
        return row.place === "line"
          ? {
              project: row.project,
              in_line_since: iso(row.inLineSince),
              ...(row.behind
                ? {
                    waits_behind: row.behind.key,
                    ...(row.behind.via ? { via: row.behind.via } : {}),
                    ...(row.behind.stop ? stopFields(row.taskId, row.behind.stop, "behind_") : {}),
                  }
                : {}),
            }
          : {
              project: row.project,
              out_of_line: true,
              approved_at: iso(row.approvedAt),
              ...(row.stop ? stopFields(row.taskId, row.stop, "") : {}),
            };
      case "firstmate-task":
        return {
          goal: readerSavedLine(`standing:${row.taskId}:goal`, row.goal),
          handed: row.handed,
          ...(row.origin ? { after_merge_of: row.origin } : {}),
        };
      case "held":
        return {
          until: iso(row.until),
          reason: reason(row),
          ends_sooner_on_event: row.endsSooner.event,
          ends_sooner_on_update: row.endsSooner.update,
        };
      case "linked-wait":
        return {
          waits_on: row.waits.map((task) => ({
            task: task.key,
            title: title(task),
            stopped_by_captain: task.stopped,
          })),
        };
    }
  };
  const rows = list.rows.map((row) => ({
    kind: row.kind,
    task: row.key,
    title: title(row),
    since: iso(row.since),
    waited: formatDurationShort(now - row.since),
    new: row.new,
    ...fields(row),
  }));
  const standing_work = {
    // i18n-exempt: sent to the first mate in English; a heartbeat's History shows it as sent
    note: `Waiting work: parked parts, waits nothing ends, holds over a day, waits on unstarted work, work idle over ${IDLE_ROW_MS / 3_600_000} hours that nothing runs or watches, approved changes a newer batch formed without (in its line, or out of it with the kept merge's stop and the red checks in the host's own reading), and tasks assigned to you that you have not closed, rows marked new first, then oldest first. A row is new when it joins the list and again at 1, 3 and 7 days, then every 7 days. Reading it grants no permission.`,
    rows,
    ...(list.more > 0 ? { more: list.more } : {}),
    filed_for_later: {
      under_3_days: list.filedForLater.under3Days,
      "3_to_14_days": list.filedForLater.days3To14,
      over_14_days: list.filedForLater.over14Days,
    },
    saved_plans_not_built: {
      count: list.savedPlans.count,
      ...(list.savedPlans.oldest !== undefined ? { oldest: iso(list.savedPlans.oldest) } : {}),
    },
  };
  return withReaderDataReminder(encode({ standing_work }));
}

import { BATCH_CHECK, isBatchCheckName } from "@shared/batches";
import { type ForgeCheckState, isRedCheckState } from "@shared/checkSnapshot";
import { type Said, type SaidPart, said, saidLine, saidPart } from "@shared/i18n/said";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import type { CrewCore } from "./crewCore";
import {
  coveringApproval,
  keptMergeRestsNow,
  restsOn,
  standingAuthorization,
} from "./mergeAuthorization";
import { approvalOwner, type MergeIssuer } from "./mergeIssuerWords";
import { levelOf, noteRest } from "./repairConversations";
import type { TypedWake, WakeEnvelope, WakeFacts } from "./wakes";

/**
 * An approved change's builder rests (INF-10951; docs/forge.md, "A requested
 * merge"): while every standing approval on the task waits at its current
 * version on something that moves without it (`keptMergeRestsNow`), its
 * conversation ends at the idle boundary, and while no conversation is open
 * the host's notices that ask nothing of it go to the task's timeline instead
 * of opening one. Every other row - work, a kind not listed here, and the
 * words of the captain or the first mate - opens a conversation: which one,
 * and at what level, is `repairLane.ts`'s choice.
 */

/**
 * The kinds a resting builder is not woken for, each read further by
 * `quietWhileResting`. A kind this list does not name is delivered, so a new
 * wake never stalls an approved change in silence.
 *
 * A background job's end (`job-exit`) is not listed: a conversation of the
 * task started the job for its own work, such as a send-back's repair
 * committed in the background, and that end can arrive after that conversation
 * ended - an app quit, crash or client end that cut the job off and was told
 * at the next start, or a computer that runs work reporting the job's count
 * at zero before it sends the job's end. Kept to the timeline, that end would lose
 * the work; it reopens the conversation the record names (`OWN_WORK_ROWS`).
 */
export const QUIET_WHILE_RESTING: ReadonlySet<WakeFacts["kind"]> = new Set<WakeFacts["kind"]>([
  "merge-line",
  "checks-settled",
  "merge-continued",
  "batch-trial-not-started",
  "base-approval-ended",
  "dependency-closed",
  "run-watch",
  "job-bound",
  "batch-rebuild",
]);

/**
 * Whether a row with `facts` asks nothing of the builder of `record`, whose
 * kept merge rests: checks still running at a version an approval covers, a
 * refused merge still waiting on a resting wait, a passed run, a cancelled
 * rebuild, and the listed notices. A red or manual check, a timed-out watch
 * where no check started, or an unknown outcome is work.
 */
export function quietWhileResting(facts: WakeFacts | undefined, record: TaskRecord): boolean {
  if (!facts || !QUIET_WHILE_RESTING.has(facts.kind)) return false;
  switch (facts.kind) {
    case "checks-settled": {
      if (!coveringApproval(record, facts.head ?? record.delivery?.headSha)) return false;
      const checks = facts.checks ?? [];
      const clean = checks.every(
        (check) => check.manual !== true && !isRedCheckState(check.state as ForgeCheckState),
      );
      if (!clean) return false;
      if (facts.outcome === "timed-out") return facts.noneStarted !== true;
      return (
        (facts.outcome === "observed" || facts.outcome === "finished") &&
        checks.some((check) => check.state === "pending")
      );
    }
    case "merge-continued": {
      const wait = standingAuthorization(record.delivery)?.waiting?.on;
      return !facts.ok && facts.unknown !== true && wait !== undefined && restsOn(wait);
    }
    case "run-watch":
      return facts.outcome === "passed";
    case "batch-rebuild":
      return facts.cancelled === true;
    default:
      return true;
  }
}

/** Where the task's lane stands for the gate: its kept merge rests, and whether a conversation is open. */
export type LaneRest = { rests: boolean; open: boolean };

/**
 * The lane filter: a row is kept to the timeline only while the kept merge
 * rests with no conversation open and its kind asks nothing; otherwise it
 * goes as before. Once the version moves or the approval ends, `rests` is
 * false and everything goes.
 */
export function quietRow(
  row: Pick<WakeEnvelope, "facts">,
  record: TaskRecord,
  rest: LaneRest,
): boolean {
  return rest.rests && !rest.open && quietWhileResting(row.facts, record);
}

/** The timeline line when a resting builder's conversation ends. */
export function restingEndedLine(): { text: string; said: Said } {
  return saidLine(said("keptRestingEnded"));
}

/**
 * What a kept row's news says on the timeline, in the catalog's words for its
 * kind: never the wake's own text, which is English written for the model.
 * Its fills are names only (a task's key, a run's name).
 */
function restingNews(facts: WakeFacts | undefined): SaidPart {
  switch (facts?.kind) {
    case "checks-settled":
      return saidPart("keptRestingNewsChecks");
    case "merge-continued":
      return saidPart("keptRestingNewsMergeRefused");
    case "batch-trial-not-started":
      return saidPart("keptRestingNewsTrialNotStarted");
    case "base-approval-ended":
      return saidPart("keptRestingNewsBaseEnded");
    case "dependency-closed":
      return saidPart("keptRestingNewsDependencyClosed", { task: facts.dependency.key });
    case "run-watch":
      return saidPart("keptRestingNewsRunPassed", { run: facts.name });
    case "job-bound":
      return saidPart("keptRestingNewsJobBound");
    case "batch-rebuild":
      return saidPart("keptRestingNewsRebuildCancelled");
    default:
      return saidPart("keptRestingNewsMergeLine");
  }
}

/** The timeline line for a row kept from a resting builder. */
export function restingNotedLine(row: Pick<WakeEnvelope, "facts">): { text: string; said: Said } {
  return saidLine(said("keptRestingNoted", { news: restingNews(row.facts) }));
}

/**
 * The first mate's one wake when a resting change's checks run past the
 * check watch's bound (the captain's choice on INF-10957's review): the kept
 * merge reads them again on its own timer and merges once they pass, so the
 * builder is not woken, and the first mate hears once per version in case
 * they look stuck. Null for any other kept row.
 *
 * The batch check is the app's own mark of the change's place in the batch
 * line, never one of its checks running (INF-12070): when it is the only one
 * still pending, the change's own checks are done and it waits for a batch,
 * and a batch that forms without it is what to look for.
 */
export function longChecksWake(
  record: Pick<TaskRecord, "id" | "title">,
  facts: WakeFacts | undefined,
  issuer?: MergeIssuer,
): TypedWake | null {
  if (facts?.kind !== "checks-settled" || facts.outcome !== "timed-out" || !facts.head) return null;
  const pending = (facts.checks ?? []).filter((check) => check.state === "pending");
  const running = pending.filter((check) => !isBatchCheckName(check.name)).map((c) => c.name);
  const owner = approvalOwner(issuer, true);
  const forBatch = pending.length > running.length;
  // i18n-exempt: served to the first mate's model, never shown to a person
  const outcome =
    forBatch && running.length === 0
      ? `${owner} kept merge approval waits at ${facts.head}, whose own checks have finished: only its place in the batch line (${BATCH_CHECK}, the app's own mark, not a check that runs) is still open, so the change waits for a batch to take it, and its crewmate's conversation has ended while it waits. Batches form on their own, so nothing is needed unless a batch forms without it; if one does, steer the crewmate to read its batch check, or tell the captain.`
      : `${owner} kept merge approval waits on the checks of ${facts.head}, which still run${running.length > 0 ? ` (${running.join(", ")})` : ""} past the host's watch of them${forBatch ? ", and then waits for a batch to take it" : ""}, and its crewmate's conversation has ended while the change waits. The host reads those checks again on its own every 10 to 30 minutes and merges once they pass, so nothing is needed unless they look stuck; if they do, steer the crewmate to read them, or tell the captain.`;
  return {
    facts: {
      kind: "settled",
      issuer,
      task: { id: record.id, title: record.title },
      // i18n-exempt: the kept merge's settle name, as its other wakes give it to the first mate
      chose: "merge-pr (kept)",
      outcome,
    },
    once: `kept-checks-long:${record.id}:${facts.head}`,
  };
}

/**
 * Ends the builder's conversation (`CrewSessions.releaseConversation`) at an
 * idle boundary where every standing approval waits at the task's current
 * version on something that moves without it (`keptMergeRestsNow`), and says
 * so once on the task's timeline. The task stays open and idle with its
 * branch, working copy, saved conversation, approval, story and reviews; a
 * work wake or anyone's words open a conversation again
 * (`CrewFacts.keepRestingQuiet`): a host row that asks for work opens a
 * fresh repair, a row answering the rested conversation's own work reopens
 * it, and the captain's words the builder's own (INF-10951 part 2,
 * `repairLane.ts`), so the lane keeps the level and version of the
 * conversation that rested. A repair conversation rests here the same way
 * once its version waits again. Nothing ends while a turn runs, a background
 * job of the task's own still runs (in this computer's runner, or as the
 * background work the conversation reports, as a computer that runs work
 * reports its jobs), a row is due or in flight, a settle or hand-over holds the
 * task, the lane is held, the captain stopped it or it waits in the backlog:
 * each of those has its own way on. A running job may still move the version
 * the approval waits at, as a send-back's repair committed in the background
 * does, and its end is the next turn of the conversation the record names
 * (`QUIET_WHILE_RESTING` never keeps it), so the rest waits for the job to end
 * rather than end a conversation that end would open again. Answers whether
 * the conversation ended.
 */
export async function restBuilder(core: CrewCore, taskId: string): Promise<boolean> {
  const runtime = core.tasks.get(taskId);
  if (!runtime?.session || runtime.turn.busy || runtime.turn.closing) return false;
  if (runtime.turn.stage === "stopped") return false;
  if (
    core.options.hasRunningJobs?.(taskId) === true ||
    core.starts.clientJobStart(taskId) !== undefined
  )
    return false;
  const record = core.options.tasks.get(taskId);
  if (!record?.sessionFile || record.kind !== "work" || TaskService.isClosed(record)) return false;
  if (record.pendingSettle || core.settling.locks.holder(taskId)) return false;
  if (core.facts.inBacklog(taskId) || core.facts.laneHeld(taskId)) return false;
  if (core.steer.handingOver(taskId) || core.moves.isMoving(taskId)) return false;
  if (core.options.inbox.inFlight(taskId).length > 0) return false;
  if (core.facts.deliverableRows(taskId, core.now()).length > 0) return false;
  if (!keptMergeRestsNow(record, core.options.tasks.graph)) return false;
  // What it ran at is read before the release; the lane keeps it only once the release went.
  const level = levelOf(runtime);
  if (!(await core.sessions.releaseConversation(taskId))) return false;
  // The release lets the runtime go before its session closes: words that
  // arrived meanwhile already opened a conversation, which is not resting.
  if (!core.tasks.has(taskId)) noteRest(core, taskId, record.sessionFile, level);
  const line = restingEndedLine();
  core.options.tasks.note(taskId, line.text, {
    news: false,
    data: { said: line.said, restingEnded: true },
  });
  return true;
}

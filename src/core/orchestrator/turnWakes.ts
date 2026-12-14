/**
 * How a crewmate's turns go, as its lane or the first mate hears it: a
 * failed or quiet turn, a long one, a steer it has not read, a repeated
 * tool result, a turn the app stopped part way, and a renewed conversation.
 *
 * The wake envelope, `renderWake` and `WAKE_WORDS`, the map of every
 * kind's words, are in `wakes.ts`.
 */

import type { RepetitionNotice, RepetitionOutcome } from "@shared/toolCompletion";
import { updateResumedWords } from "@shared/updateWords";
import { type CrewmateRestart, crewmateRestartText } from "./crewSession";
import { keptReportWords, sameAccountWords } from "./outageWakes";
import type { GuidanceUnfit, KindWords, TypedWake, WakeTask } from "./wakes";

export type TurnFacts =
  | {
      /**
       * The builder's own conversation came back on the captain's words
       * after a repair conversation worked on its approved change (INF-10951
       * part 2, `repairLane.ts`): where that repair's transcript is, and the
       * versions it moved between. Once per return, before the words.
       */
      kind: "repair-returned";
      taskKey: string;
      /** The repair's transcript, on the computer the task runs on. */
      transcript?: string;
      /** The version when the builder rested. */
      from?: string;
      /** The task's version now. */
      to?: string;
    }
  | {
      kind: "possible-repetition";
      task: WakeTask;
      notice: RepetitionNotice;
      usage: ReturnType<import("../storage/usageStore").UsageStore["latestForTask"]>;
    }
  | {
      /** A crewmate's turn failed with no guidance of its own for the host to retry. */
      kind: "turn-failed";
      task: WakeTask;
      crewmate: string;
      /** The failure, already capped for a wake. */
      error: string;
      /** The headline of the report the turn made before it failed, kept on the record (INF-3165). */
      keptReport?: string;
      /** For a provider refusal: the other open tasks on the same account (`sameAccountWords`). */
      sameAccount?: WakeTask[];
      /**
       * Its conversation is over the model's context limit even after one
       * fresh start (`TaskRuntime.contextSpent`), named by the task's key
       * for the restart the words offer.
       */
      conversationFull?: string;
    }
  | {
      /**
       * The host could not commit the personal workspace at the end of a
       * crewmate's turn: its files are saved there uncommitted and the task
       * stays open (FI3-1218, docs/personal-panels.md "Report, commit, close").
       */
      kind: "commit-failed";
      task: WakeTask;
      crewmate: string;
      /** The failure's first meaningful line, git's own words (`gitFailure`). */
      error: string;
    }
  | {
      kind: "task-failed";
      task: WakeTask;
      error: string;
      /** The task's change had merged, so the record closed as that merge, not failed (#574). */
      merged?: true;
    }
  | {
      /** A task lane's guidance spent its attempts and was set aside. */
      kind: "guidance-set-aside";
      task: WakeTask;
      /** The attempts every row made; absent when the rows made different numbers. */
      attempts?: number;
      /** The guidance, already capped for a wake. */
      excerpt: string;
      /** The newest captain's guidance mark among it, which holds the kept merge until it goes back on the lane. */
      stranded?: number;
      /** Why some of those words were too long for one order to the computer the task runs on. */
      unfit?: GuidanceUnfit;
    }
  | {
      /** The quiet watchdog: a streaming turn with no events for this many minutes. */
      kind: "quiet";
      task: WakeTask;
      crewmate: string;
      minutes: number;
      /** The calls the turn has open, oldest first, whoever started them (INF-2603). */
      calls?: OpenCallFact[];
      /** Steers handed into the turn its session has not read, and when the oldest was handed over. */
      steers?: { count: number; since: number };
      /** With no call open: when the model request it waits on began. */
      request?: number;
      /** Guidance kept for its next turn, and when the oldest was sent. */
      queued?: { count: number; since: number };
      /** The turns before it in a row that an interrupt ended after their own quiet check. */
      stopped?: number;
      /** A steer waits for its next turn: a review's, or a session's that takes guidance only between turns. */
      steerWaits?: true;
    }
  | {
      /** One turn past the wall-clock bound, in hours to one decimal. */
      kind: "long-turn";
      task: WakeTask;
      crewmate: string;
      hours: number;
      /** The task's oldest background job still running, which no longer silences this wake (INF-2603). */
      job?: { command: string; since: number };
      calls?: OpenCallFact[];
    }
  | {
      /**
       * A steer two twenty-minute checks in a row found unread (INF-2603):
       * handed over at `since`, it waits behind `calls`, the turn's open
       * calls, which may be none the app can see.
       */
      kind: "steer-unread";
      task: WakeTask;
      crewmate: string;
      since: number;
      calls: OpenCallFact[];
    }
  | {
      /**
       * Guidance kept for the crewmate's next turn, sent at `since`, that a
       * quiet check found behind a running turn quiet for `minutes`: a
       * review's turn, or a session's that takes guidance only between turns.
       */
      kind: "steer-queued";
      task: WakeTask;
      crewmate: string;
      since: number;
      minutes: number;
      review?: true;
    }
  | {
      /**
       * The same tool's request reached the home's limit twice in a row on
       * one task (INF-7527 part B): the crewmate's repeat met the same stuck
       * step, so asking again will not help.
       */
      kind: "request-limit";
      task: WakeTask;
      crewmate: string;
      tool: string;
      step: string;
    }
  | {
      /**
       * A first mate steer with files_from, answered before the files
       * crossed (INF-3060), whose files were not handed over; its message
       * is kept on the lane. `arrived` counts the files that reached the
       * task before the failure, of `files` when the hand-over's checks passed.
       */
      kind: "handover-failed";
      task: WakeTask;
      /** The task whose reported files were to be handed on, by key. */
      from: string;
      error: string;
      arrived: number;
      files?: number;
    }
  | {
      /**
       * The app stopped the crewmate's turn part way and nothing else on
       * its lane carries it on (docs/inbox.md, "A turn a quit or crash
       * cut"): the computer it runs on was updated, or this Mac quit. Its
       * own turn, served once the crewmate can run again, never a mid-turn
       * steer.
       */
      kind: "turn-resumed";
      /**
       * `cost-limit`: the task passed its cost limit and the captain let it go on (docs/usage.md).
       * `time-limit`: one of the first mate's own time limits cut its last turn (`seat.ts`); only
       * the first mate's lane carries it.
       */
      stopped: "update" | "quit" | "cost-limit" | "time-limit";
      /** The computer that was updated, as Devices names it. */
      computer?: string;
      /** For `time-limit`: which of the seat's watched bounds cut the turn, and its length. */
      limit?: TurnTimeLimit;
    }
  | {
      /**
       * A conversation that replaced the task's earlier one (INF-416 piece B).
       * Queued once per renewal, and served first on the turn that brings the
       * crewmate back, so a quit before that turn ends clean still delivers it.
       */
      kind: "conversation-restart";
      restart: CrewmateRestart;
      /** The task's key, which `tasks` reads its record by. */
      taskKey: string;
      /** The brief its first turn served, when the record holds it. */
      brief?: string;
      /** `brief` is a review's served brief after its review section, which the current assignment carries. */
      reviewRest?: true;
      /** Where the earlier conversation's transcript is saved, on the computer it runs on. */
      earlier?: string;
    };

/**
 * Whether the repeated calls worked, a typed fact (INF-5123 finding 2): a
 * repeat of a call that worked is never read as a failure to stop retrying.
 */
const REPETITION_OUTCOME_WORDS: Record<RepetitionOutcome, string> = {
  worked: "every one of those calls worked; none failed",
  failed: "every one of those calls failed with the same error",
  unknown: "whether those calls worked or failed is not known",
};

/** The event's words, shared with journeys that observe its delivery. */
export const POSSIBLE_REPETITION_OPENING = "[fm-op] Possible repetition on task ";

/** The once-name of one renewal: a later renewal, from a different conversation, is a new fact. */
export function conversationRestartOnce(restart: CrewmateRestart): string {
  if (restart.changed === "repair")
    return `conversation-restart:${restart.from}:repair:${restart.at}`;
  const changed =
    restart.changed === "unopenable" ||
    restart.changed === "context" ||
    restart.changed === "refused" ||
    restart.changed === "crashed" ||
    restart.changed === "moved" ||
    restart.changed === "computer"
      ? restart.changed
      : [...restart.changed].sort().join("+");
  return `conversation-restart:${restart.from}:${changed}`;
}

/**
 * The reason a renewed conversation is told, as a once-named wake. `renderWake`
 * draws it with `crewmateRestartText`, so the served words stay the same bytes.
 */
export function conversationRestartWake(input: {
  restart: CrewmateRestart;
  taskKey: string;
  brief?: string;
  reviewRest?: true;
  earlier?: string;
}): TypedWake {
  const restart =
    input.restart.changed === "unopenable" ||
    input.restart.changed === "context" ||
    input.restart.changed === "refused" ||
    input.restart.changed === "crashed" ||
    input.restart.changed === "repair" ||
    input.restart.changed === "moved" ||
    input.restart.changed === "computer"
      ? input.restart
      : { from: input.restart.from, changed: [...input.restart.changed] };
  return {
    facts: {
      kind: "conversation-restart",
      restart,
      taskKey: input.taskKey,
      ...(input.brief ? { brief: input.brief } : {}),
      ...(input.brief && input.reviewRest ? { reviewRest: true as const } : {}),
      ...(input.earlier ? { earlier: input.earlier } : {}),
    },
    once: conversationRestartOnce(input.restart),
  };
}

/** What the builder reads first when the captain's words bring it back after a repair. */
export function repairReturnedText(
  facts: Omit<Extract<TurnFacts, { kind: "repair-returned" }>, "kind">,
): string {
  // i18n-exempt: served to the crewmate, never shown to a person
  const moved =
    facts.from && facts.to && facts.from !== facts.to
      ? ` It moved the change from version ${facts.from} to ${facts.to}: read what changed with git log ${facts.from}..${facts.to} before you act.`
      : facts.to
        ? ` The change is still at version ${facts.to}.`
        : "";
  // i18n-exempt: served to the crewmate, never shown to a person
  const where = facts.transcript
    ? ` Its transcript is saved at ${facts.transcript}; read only the parts you need.`
    : "";
  // i18n-exempt: served to the crewmate, never shown to a person
  return `[fm-op] While your conversation was ended and your approved change waited to merge, a separate repair conversation worked on this task (${facts.taskKey}).${moved}${where} Its reports are on your task's record. The captain's words that brought you back follow.`;
}

/** One of the first mate's watched time bounds: the whole turn's, or one model request's. */
export type TurnTimeLimit = { bound: "turn" | "request"; ms: number };

function limitWords(limit: TurnTimeLimit | undefined): string {
  // i18n-exempt: a wake served to the first mate, not shown to a person
  if (!limit) return "its time limit";
  // i18n-exempt: a wake served to the first mate, not shown to a person
  return `its limit of ${limit.ms / 60_000} minutes for one ${limit.bound === "turn" ? "turn" : "model request"}`;
}

/**
 * What the first mate reads first after the app's own time limit cut its
 * last turn (INF-7513's audit: the first mate read the client's notice for a
 * stopped call and told the captain five times that the captain had stopped it).
 */
function timeLimitWords(limit: TurnTimeLimit | undefined): string {
  // i18n-exempt: a wake served to the first mate, not shown to a person
  return `[fm-op] The app stopped your last turn when it ran past ${limitWords(limit)}; the captain did not stop it. A "[Request interrupted by user]" notice or a stopped tool call in that turn is the app's cut in the client's fixed words, so never tell the captain they stopped it. Before you repeat a step from that turn, check what already took effect - a card you showed, a crewmate you started, steered or interrupted - rather than doing it twice.`;
}

/** What a crewmate whose turn the app stopped part way checks before it carries on. */
const RESUME_CHECK =
  "Carry on where you left off. Before you repeat a step, check what already took effect - your working copy and branch, a push, a pull request, a job or workflow you started, a card you showed - rather than doing it twice.";

/**
 * One call a quiet turn has open, by its tool and when it began (INF-2603),
 * and the step the home's request for it is at (INF-7527 part B).
 */
export type OpenCallFact = { tool: string; since: number; step?: string };

function isoOf(at: number): string {
  return new Date(at).toISOString();
}

/** A turn's open calls in words: `github_read since 2026-11-04T03:02:08.000Z`. */
function callsList(calls: readonly OpenCallFact[]): string {
  return calls
    .map(
      // i18n-exempt: a wake served to the first mate, not shown to a person
      (call) =>
        `${call.tool} since ${isoOf(call.since)}${call.step ? ` (the home is at: ${call.step})` : ""}`,
    )
    .join(", ");
}

function openCallsText(calls: readonly OpenCallFact[] | undefined): string {
  return calls?.length ? ` It is inside ${callsList(calls)}.` : "";
}

export const TURN_WORDS: KindWords<TurnFacts> = {
  "repair-returned": (facts) => repairReturnedText(facts),
  // i18n-exempt: a wake served to the first mate, not shown to a person
  "turn-failed": (facts) =>
    `[fm-op] ${facts.crewmate}'s turn on task ${facts.task.id} "${facts.task.title}" failed: ${facts.error}.${keptReportWords(facts.keptReport)}${sameAccountWords(facts.sameAccount)}${facts.conversationFull ? ` Its conversation is over the model's context limit, so it has to be replaced: whatever wakes it next, such as steer_crewmate, starts it in a new conversation from its brief; update_task task ${facts.conversationFull} unstick restart starts one now.` : " The crewmate is still steerable; you can retry, steer, or interrupt it."}`,
  "commit-failed": (facts) =>
    `[fm-op] the host could not commit the personal workspace at the end of ${facts.crewmate}'s turn on task ${facts.task.id} "${facts.task.title}", so the task stays open and cannot close as finished. What it changed is saved in the workspace but not committed. Its crewmate's next report tries the commit again: steer it to look into the error and report again, or tell the captain. The error: ${facts.error}`,
  "task-failed": (facts) =>
    facts.merged
      ? `[fm-op] the session of task ${facts.task.id} "${facts.task.title}" failed after its change merged, so the task closed as merged, not failed. Whatever it still had to do after the merge is not done; you can spawn a follow-up for it. The failure: ${facts.error}`
      : `[fm-op] task ${facts.task.id} "${facts.task.title}" failed: ${facts.error}`,
  "guidance-set-aside": (facts) =>
    // i18n-exempt: a wake served to the first mate, not shown to a person
    `[fm-op] guidance for task ${facts.task.id} "${facts.task.title}" could not be delivered${afterAttempts(facts.attempts)} and was set aside: ${facts.excerpt}.${facts.stranded !== undefined ? ` It carried the captain's words under their kept merge approval, so that merge waits until the task's crewmate reads them: your next steer_crewmate message to this task puts back on its lane, ahead of your message, those its computer can take by the time it goes, so send it once the task can take messages again, and never send those words yourself.${facts.unfit === "bare" ? " Some of them, alone, are longer than one order to a computer that runs work can carry, so your message leaves them set aside while the task runs on such a computer: move_task it to this computer, whose orders have no such limit, before that message, or tell the captain their kept merge waits on words such a computer cannot take." : facts.unfit === "context" ? " Some of them were too long for one order to the computer the task runs on with what it carried beside them, such as pending answers listed beside them or the summary rule, or with the way that computer's link frames the order: your message puts back only those the order that would carry them then can take, as a steer into a turn running there carries the words alone, a prompt fits once less rides beside them, and that computer's link frames the order shorter once it speaks a shorter spelling or this app starts again and counts its orders from one, and leaves the rest set aside until a later message finds an order that fits; move_task it to this computer, whose orders have no such limit, if they must go sooner." : ""}` : ""} You can interrupt the task or spawn a follow-up.`,
  "possible-repetition": (facts) =>
    `${POSSIBLE_REPETITION_OPENING}${facts.task.id} "${facts.task.title}": ${facts.notice.toolName} returned the same result ${facts.notice.count} times for the same arguments, and ${REPETITION_OUTCOME_WORDS[facts.notice.outcome]}. First/latest call references: ${JSON.stringify({ first: facts.notice.first, latest: facts.notice.latest })}. Elapsed: ${Math.max(0, facts.notice.latest.at - facts.notice.first.at)} ms. Latest available usage reading (not a total): ${JSON.stringify(facts.usage)}. Missing fields and cost are unknown, not zero. Inspect the task. Repeated tests, rereads and polling may be useful. Judge against the original task before steering or interrupting within its scope. This observation is not a loop verdict or an automatic stop.`,
  quiet: (facts) =>
    // i18n-exempt: a wake served to the first mate, never shown to a person
    `[fm-op] ${facts.crewmate} on task ${facts.task.id} "${facts.task.title}" has produced no events for ${facts.minutes} minutes; it may be stuck.${openCallsText(facts.calls)}${facts.request !== undefined ? ` It has no tool call open: it waits on the model's reply to a request sent at ${isoOf(facts.request)}.` : ""}${facts.steers ? ` ${facts.steers.count === 1 ? "1 steer" : `${facts.steers.count} steers`} handed over since ${isoOf(facts.steers.since)} not read yet: the turn reads a steer only once its open call returns.` : ""}${facts.queued ? ` ${facts.queued.count === 1 ? "1 message" : `${facts.queued.count} messages`} sent since ${isoOf(facts.queued.since)} ${facts.queued.count === 1 ? "is" : "are"} queued for its next turn.` : ""}${facts.stopped ? ` ${facts.stopped === 1 ? "Its turn before this one" : `Its ${facts.stopped} turns before this one`} also went quiet and ${facts.stopped === 1 ? "was" : "were"} interrupted. Besides another interrupt, you can cancel it and start the work again, or tell the captain.` : ""}${facts.steerWaits ? " A steer waits for its next turn, so only an interrupt reaches this one." : " You can steer or interrupt it."}`,
  "long-turn": (facts) =>
    `[fm-op] ${facts.crewmate} on task ${facts.task.id} "${facts.task.title}" has been on one turn for ${facts.hours} hours.${facts.job ? ` Its background job runs since ${isoOf(facts.job.since)}: ${facts.job.command}. A running job shows the job works, not the turn.` : ""}${openCallsText(facts.calls)}`,
  "steer-unread": (facts) =>
    `[fm-op] a steer handed to ${facts.crewmate} on task ${facts.task.id} "${facts.task.title}" at ${isoOf(facts.since)} is still unread after two quiet checks.${facts.calls.length > 0 ? ` It waits behind ${callsList(facts.calls)}, and the turn reads it only once that call returns.` : " The turn has no open call the app can see."} You can wait, or interrupt the turn so the steer goes into its next turn.`,
  "steer-queued": (facts) =>
    // i18n-exempt: a wake served to the first mate, never shown to a person
    `[fm-op] a message sent to ${facts.crewmate} on task ${facts.task.id} "${facts.task.title}" at ${isoOf(facts.since)} is still queued for its next turn: ${facts.review ? "a review reads guidance only between turns" : "its session takes guidance only between turns"}, and its current turn has produced no events for ${facts.minutes} minutes. You can wait, or interrupt the turn so the message goes in as its next turn.`,
  // i18n-exempt: a wake served to the first mate, not shown to a person
  "request-limit": (facts) =>
    `[fm-op] ${facts.crewmate} on task ${facts.task.id} "${facts.task.title}" asked ${facts.tool} twice in a row, and both times the app answered it after five minutes with no progress, last at: ${facts.step}. Its repeats will meet the same stuck step. Look at what that step reads before steering it to try again.`,
  "handover-failed": (facts) =>
    `[fm-op] the files from ${facts.from} for your message to task ${facts.task.id} "${facts.task.title}" were not handed over: ${facts.error} ${handoverArrivedText(facts.arrived, facts.files)} Your message is kept, and its crewmate reads it with a line saying the files did not arrive; hand them again with steer_crewmate files_from if they are still needed.`,
  "conversation-restart": (facts) =>
    crewmateRestartText({
      restart: facts.restart,
      taskKey: facts.taskKey,
      ...(facts.brief ? { brief: facts.brief } : {}),
      ...(facts.reviewRest ? { reviewRest: true as const } : {}),
      ...(facts.earlier ? { earlier: facts.earlier } : {}),
    }),
  "turn-resumed": (facts) =>
    facts.stopped === "time-limit"
      ? timeLimitWords(facts.limit)
      : `${facts.stopped === "cost-limit" ? "Your last turn stopped at a safe point when this task passed its cost limit, and the captain let it go on." : facts.stopped === "update" ? updateResumedWords(facts.computer) : "Your last turn stopped part way when the app closed - a quit or an update; it is open again."} ${RESUME_CHECK}`,
};

/** What of a failed hand-over reached the task (INF-3060). */
function handoverArrivedText(arrived: number, files: number | undefined): string {
  if (arrived === 0) return "No file reached its hand-over folder.";
  if (files !== undefined && arrived >= files)
    return `All ${files} files reached its hand-over folder, verified, but its crewmate was not told about them.`;
  return `${arrived}${files !== undefined ? ` of ${files}` : ""} files reached its hand-over folder before the failure, with no receipt; its crewmate was not told about them.`;
}

/** A count of delivery attempts in words: "1 attempt", "3 attempts". */
export function attemptWords(attempts: number): string {
  return `${attempts} attempt${attempts === 1 ? "" : "s"}`;
}

/** " after N attempts" for a count, or nothing when set-aside rows made different numbers. */
export function afterAttempts(attempts: number | undefined): string {
  // i18n-exempt: words served to the first mate and its operational feed note, never a person's view
  return attempts === undefined ? "" : ` after ${attemptWords(attempts)}`;
}

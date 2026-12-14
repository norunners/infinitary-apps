import type { FmEvent } from "@shared/events";
import { cutText } from "@shared/textCut";
import { type JobExit, jobExitWake } from "./jobs/jobManager";
import type { CrewSupervisor } from "./orchestrator/crewSupervisor";
import type { CrewTurns } from "./orchestrator/crewTurns";
import type { CrewWatch } from "./orchestrator/crewWatch";
import type { TypedWake } from "./orchestrator/wakes";
import { PANELS_SAFE_MODE_NOTE } from "./personal/panelLines";
import type { JobEnds, Told } from "./session/conversationRules";
import { FIRSTMATE_RECIPIENT, type InboxStore, SUPERVISION_RECIPIENT } from "./storage/inboxStore";

/**
 * Where the first mate's own job end goes. One the last quit or crash
 * stranded is status, not a decision: one feed line, never a wake (WI-13).
 * Any other wakes the agent with the `[fm-op]` wording its prompt names for
 * host operations; only the model is served it.
 */
export function tellFirstmateJobEnd(
  end: JobExit,
  to: {
    note: (event: FmEvent) => void;
    wake: (wake: TypedWake) => void;
    taskTitle: (taskId: string) => string | undefined;
  },
): Told {
  if (end.interrupted === "quit" || end.interrupted === "crash")
    to.note(interruptedJobNote(end, to.taskTitle));
  else to.wake(jobExitWake(end, "firstmate"));
  return "kept";
}

/**
 * The feed line for a job the last quit or crash stranded that wakes
 * nobody: the first mate's own (WI-13: status, not a decision, so one line
 * and never a wake), or one whose task ended first. It says only what the
 * app knows: its quit stopped it (`quit`), or it was running when the app
 * ended without its quit (`crash`), so it may have run on. A crewmate's job
 * is a line on its task's record.
 */
export function interruptedJobNote(
  interrupted: Pick<JobExit, "ownerId" | "command" | "interrupted">,
  taskTitle: (taskId: string) => string | undefined,
): Extract<FmEvent, { type: "firstmate_note" }> {
  const owner =
    interrupted.ownerId === "firstmate"
      ? "Your first mate's"
      : `"${taskTitle(interrupted.ownerId) ?? interrupted.ownerId}"'s`;
  const job = `${owner} background job "${cutText(interrupted.command, 80)}"`;
  return {
    type: "firstmate_note",
    text:
      interrupted.interrupted === "quit"
        ? `${job} was stopped when the app quit.`
        : `${job} was running when the app quit unexpectedly. It may have kept running, even to the end.`,
    ...(interrupted.ownerId === "firstmate" ? {} : { taskId: interrupted.ownerId }),
  };
}

/**
 * Boot recovery, once the crew and the first mate exist: what the last
 * launch or quit left is said and carried on, once each, before anything
 * new arrives. Safe mode is a feed line; each job's end the last run left
 * reaches its owner once (`JobEnds`); a
 * cut-off that ended while the app was closed is heard first, so the inbox
 * and idle sweeps that follow deliver each lane's kept guidance as one turn;
 * wakes a previous version parked on the retired supervision lane go to the
 * first mate.
 */
export function recoverAtBoot(options: {
  /** This launch entered safe mode and switched the panels off. */
  enteredSafeMode: boolean;
  jobs: Pick<JobEnds, "recover">;
  supervisor: Pick<CrewSupervisor, "reconcileCutOffs"> & {
    watch: Pick<CrewWatch, "announceCarryOn" | "sweepInbox" | "reconcileIdle">;
    turns: Pick<CrewTurns, "tellCrashHolds">;
  };
  inbox: Pick<InboxStore, "allFor" | "reassign">;
  now: () => number;
  broadcastEvent: (event: FmEvent) => void;
}): void {
  const { supervisor, inbox, now, broadcastEvent } = options;
  if (options.enteredSafeMode) {
    // Safe mode is a fact the captain has to be told, not a silent loss:
    // one feed line that says what happened and where the switch is.
    broadcastEvent({ type: "firstmate_note", text: PANELS_SAFE_MODE_NOTE });
  }
  // Before the sweeps, so a crewmate's job end the last run left is on its
  // lane when they deliver.
  options.jobs.recover();
  // A cut-off that ended while the app was closed is heard first (its
  // `provider-back` makes the held lanes' rows due at once), so the boot
  // sweep delivers each lane's kept guidance as one turn.
  supervisor.reconcileCutOffs();
  supervisor.watch.announceCarryOn();
  // A lane the last run's unexpected end held carries nothing on: the
  // first mate hears it, once per hold (docs/inbox.md, "A turn the app
  // stops under twice").
  supervisor.turns.tellCrashHolds();
  void supervisor.watch.sweepInbox(now());
  // The idle reconciler's boot sweep (docs/report-sort.md): a record the
  // ladder should already have acted on while the app was closed acts now,
  // from its saved clock and rung - once, never a storm, and its wakes
  // coalesce into one Firstmate turn.
  supervisor.watch.reconcileIdle(now());
  // Wakes a previous version parked on the retired supervision lane still
  // name real work: hand them to the Firstmate rather than leaving them to
  // rot on a lane with no reader (S7c).
  const stranded = inbox.allFor(SUPERVISION_RECIPIENT);
  if (stranded.length > 0) {
    inbox.reassign(
      stranded.map((row) => row.id),
      FIRSTMATE_RECIPIENT,
    );
  }
}

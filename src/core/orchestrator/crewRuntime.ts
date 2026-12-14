import type { AttachmentRef, SentFile } from "@shared/attachments";
import type { CutOff } from "@shared/authFailure";
import type { KeptValidationInput } from "@shared/liveValidation";
import type { Slot } from "@shared/modelSlots";
import type { InterruptEventData, SteerEventData } from "@shared/provenance";
import { type AppToolWordsMode, withAppToolWords } from "../axi/appToolWords";
import type { OrderTooLongError } from "../connection/orderFrame";
import type { OpenReads } from "../session/openReads";
import type { BackgroundJobName, ModelSession } from "../session/session";
import type { TaskRecord } from "../storage/taskRecords";
import type { ReportDeclaration } from "../tasks/taskTurns";
import type { TaskWorkspace } from "../workspace/workspaceService";
import type { CommittedVersion } from "./carefulReview";
import type { HeldDirections } from "./crewDirections";
import type { FoldToTell } from "./crewFolds";
import type { CrewmateSpec } from "./crewSession";
import type { CrewTurn } from "./crewTurn";
import type { WakeWithdrawn } from "./reportWakes";
import type { ReviewRead } from "./reviewHandoff";
import type { ModelWaitCause } from "./taskMoves";

/**
 * How a steer actually reached the crewmate. A backend whose ControlProfile
 * says `followup-queue` cannot interrupt its own running turn, so guidance
 * sent mid-turn is parked and delivered as the crewmate's NEXT turn. The
 * caller is told which happened (captain's phase-8 decision): a queued steer
 * is surfaced honestly, never dropped and never reported as if it had
 * reached the work in flight. `recorded-retrying` is the durable-inbox
 * outcome for a delivery that failed right now: the message is recorded,
 * the ladder retries it, and it escalates loudly if it keeps failing.
 * `recorded-queued` (INF-3060): the task has not started yet - its start
 * runs behind the first mate's answer, it waits to start by itself, or its
 * start failed and it waits open for update_task start_now - so
 * the message waits durably on the task's lane and its crewmate reads it
 * right after its brief once it starts. `after-files`: the message is
 * recorded on the task's lane, which is held while an earlier message with
 * files is still being handed over, so the crewmate reads them
 * in the order they were sent. `recorded-held`: the task's lane is held
 * (`LaneHold`: a cut-off on its account, its computer out of reach, an
 * update, a move, a hand-over or a cost limit), so the message is kept on
 * its lane, not attempted, and goes out when the hold ends (docs/inbox.md,
 * "A lane on a withheld account").
 * `recorded-sending` (INF-3060): the first mate's message is recorded and
 * its delivery - into the running turn, or by reopening the conversation -
 * goes on behind the tool's answer; the timeline records what became of it,
 * and a failed delivery is retried like `recorded-retrying`.
 */
export type SteerDelivery =
  | "mid-turn"
  | "queued-next-turn"
  | "recorded-retrying"
  | "recorded-queued"
  | "recorded-held"
  | "recorded-sending"
  | "after-files";

/**
 * What keeps a task's lane held (`CrewFacts.laneHold`), so a message kept
 * there is answered with the hold that keeps it: the task's account under
 * a cut-off, its computer out of reach, an update, a move to another
 * computer or its cancel not yet confirmed, a hand-over of files still crossing, or a cost limit, named
 * with the task it stands on and the card whose answer releases it.
 */
export type LaneHold =
  | { kind: "cost-limit"; holder: string; holderKey: string; limitUsd: number; cardId: string }
  | { kind: "move" }
  | { kind: "move-cancel" }
  | { kind: "hand-over" }
  | { kind: "model"; cause: ModelWaitCause }
  | { kind: "account"; model?: string }
  | { kind: "update" }
  | { kind: "out-of-reach" }
  /** Its computer waits for its person's yes (docs/managed-policy.md, "A yes on this computer"). */
  | { kind: "local-yes"; computer: string };

/** Who issued a steer, how it arrived, and the decision behind it (R2 capture). */
export type SteerSource = {
  actor: "firstmate" | "captain" | "supervisor";
  via: SteerEventData["via"];
  decision: string | null;
  cardId: string | null;
  /** The panel the captain moved it from, by its title (a panel's Continue). */
  panel?: string;
  /** Where the captain's own words sit in the message (`replyWordsSpan`). */
  words?: SteerEventData["words"];
  /** The Firstmate steered in a turn that carries the captain's own words. */
  captainWords?: boolean;
  /** Private original input for its task record, never part of public steer data. */
  captainText?: string;
  /** The kept copies of the pictures it carries, which its timeline event names. */
  pictures?: readonly AttachmentRef[];
  /**
   * The text files block the message carries (a captain line's `files`): delivered to the
   * crewmate, never written into the timeline event, which others read as the captain's line.
   */
  filesBlock?: string;
  /** The text files the captain sent with it, by name and size, which its timeline event names. */
  files?: readonly SentFile[];
  /** A review handoff's typed facts, which its timeline event keeps for the record's sentence. */
  handoff?: SteerEventData["handoff"];
  /** The captain's messages a first mate steer names, accepted on the task as its row is recorded (`TaskCapture.acceptAsks`). */
  named?: {
    asks: readonly string[];
    /** How many of their pictures' saved copies could not be read, said on its row as not arrived. */
    gone?: number;
  };
};

export const SUPERVISOR_STEER: SteerSource = {
  actor: "supervisor",
  via: "supervision",
  decision: null,
  cardId: null,
};

/**
 * How long a quit waits for the crewmates it cut mid-turn to settle, so each
 * interrupted turn's usage reaches the ledger. An answered interrupt takes
 * well under a second; a client that does not answer loses its turn's usage
 * rather than holding the quit.
 */
export const QUIT_SETTLE_MS = 2_000;

/** What placement reads of a task, or of one about to exist (docs/helper.md, "Runs on"). */
export type PlacementRecord = {
  branch?: string;
  sessionFile?: string | null;
  placement?: TaskRecord["placement"];
  repoId: string | null;
  parentId?: string | null;
  deviceId?: string | null;
  shape?: {
    kind?: string;
    runs_on_ask?: string;
    in_place?: object;
    unsafe_data_reader?: boolean;
  } | null;
};

export type InterruptSource = {
  /** The crewmate's only interrupt is a review's stop of the change it reads (`HostOps.crewStop`). */
  actor: "firstmate" | "captain" | "crewmate";
  via: InterruptEventData["via"];
  decision: string | null;
  /** The panel the captain moved it from, by its title (a panel's Drop task on started work). */
  panel?: string;
  /** The stop is part of a move back to the backlog (INF-2062), not a Stop of its own. */
  backlog?: true;
  /**
   * The stop is the record's Switch now (`TaskMoves.switchModel`): the work
   * carries on on the new model, so a kept merge approval stays.
   */
  switching?: true;
};

/**
 * A move of a started task to another provider (INF-849): who asked, the
 * model they named (update_task's override_model_id), or none for the app's
 * pick with the current provider left out; `from` is the provider the card
 * offered to move off, so a card left up after another move does nothing;
 * `offered` is the model the card named, which the move takes or refuses,
 * never another in its place.
 */
export type MoveAsk = {
  by: "captain" | "firstmate";
  model?: string;
  /** A Difficulty level whose app pick it takes (docs/task-record.md, "Switching a started task to another model"). */
  level?: Slot;
  from?: string;
  offered?: string;
  /**
   * An account switch handed it on (`switchTaskAccount`), not a move asked
   * for this task: a crash hold stays (`InboxStore.movedProvider`).
   */
  keepCrashHold?: true;
};

export type MoveTarget = {
  model: { provider: string; id: string };
  accountId?: string;
  thinkingLevel: NonNullable<CrewmateSpec["thinkingLevel"]>;
  providerName: string;
  /** Open a new conversation instead of resuming the prior session token. */
  fresh?: true;
};

/**
 * Runs `work` in the words the task's open conversation names the app's
 * tools in (`TaskRuntime.appToolWords`): tools when it has none. Every path
 * that serves a crewmate text sets them, so a call that began in another
 * conversation's words never carries them over.
 */
export function inTaskWords<T>(
  task: Pick<TaskRuntime, "appToolWords"> | undefined,
  work: () => T,
): T {
  return withAppToolWords(task?.appToolWords ?? "tools", work);
}

export type TaskRuntime = {
  id: string;
  title: string;
  /** The conversational handle (`<PROJECT_KEY>-<seq>`), for card chrome; falls back to `id`. */
  key: string;
  crewmate: string;
  /** The backend serving the open conversation, a fact the runbook selectors read. */
  backend?: string;
  /**
   * How the open conversation's served text names the app's tools: as task
   * commands where its runtime's switch served them, otherwise as tools
   * (docs/axi-commands.md, "The switch"). Its wakes render in the same words.
   */
  appToolWords?: AppToolWordsMode;
  workspace?: TaskWorkspace;
  session?: ModelSession;
  /** Why the current conversation opened, including ids minted on its first turn. */
  conversationBegan?: string;
  /**
   * The model, effort and account the open conversation asked for, which a
   * rest keeps as the builder's level (INF-10951 part 2, `repairLane.ts`).
   */
  openedAt?: import("./repairLane").ConversationLevel;
  unsubscribe?: () => Promise<void>;
  clientJobs?: number;
  /** When the client's background work last went from none to some: the job bound's clock. */
  clientJobsSince?: number;
  /** The longest-running job of that work, when its runner names it (a computer's Pi shell). */
  clientJob?: BackgroundJobName;
  currentTurnText: string;
  /** The last completed turn's text - the report shown on the task card. */
  lastCompleteText: string;
  /** The turn's FINAL message text so far, its closing words once its session closes it: its report candidate (WI-1). */
  turnReport?: string;
  /** What the turn in flight reported through the report tool (WI-1); wins over its text. */
  explicitReport?: string;
  /** The report tool's own one-line headline for `explicitReport`, when it gave one. */
  explicitSummary?: string;
  /** What `explicitReport` declared about whose turn follows it (FI3-435). */
  explicitDeclared?: ReportDeclaration;
  /**
   * The relay this turn already woke the first mate for, when its report
   * was made (INF-3926's finding 2): the request, the report it rode, when,
   * and how many filings and withdrawals the turn had then. The turn's end
   * sends no second wake for the same unchanged relay.
   */
  relayWoken?: RelayWoken;
  /**
   * The record's event of the kept report (`TaskTurns.keptReport`) this
   * runtime's turns already named: a later turn names it only once.
   */
  keptReportTold?: number;
  /**
   * The version a Careful builder's branch held commits of its own at when
   * it last reported, and when (`ReportIntake.noteCommittedVersion`,
   * INF-7116 fix 3): read by the report call once the report counts, so the
   * sort at the turn's end stays synchronous. Kept in memory only; a
   * restart forgets it until the next report.
   */
  committed?: CommittedVersion;
  /** The typed review this turn's report recorded (INF-1875): a reviewer's verdict, read at the turn's end. */
  turnReview?: Extract<KeptValidationInput, { kind: "review" }>;
  /** The phase owner carries input from preparation through its one exit. */
  turn: CrewTurn;
  /** The vault account serving this crewmate; absent = base runtime. */
  accountId?: string;
  /**
   * The follow-ups this turn filed (cards/tasks/agents P0, WI-4): a filing
   * is a row, a link and a feed line, never a wake of its own; the report
   * wake that ends the turn names them, and the list clears with it. A
   * program the turn started is named as one (`program`).
   */
  filedThisTurn: { key: string; title: string; blocks: boolean; program?: boolean }[];
  /**
   * The decisions its crewmate withdrew itself this turn (INF-2828): the
   * captain chose none of their actions, and the report wake that ends
   * the turn names them beside the report; the list clears with it.
   */
  withdrawnThisTurn: WakeWithdrawn[];
  /** Watchdog signals (P4): any session event counts as activity. */
  lastEventAt: number;
  /**
   * The idle tick let this conversation's client go (`letGoIdleClients`):
   * it is not asked again until a turn begins and reattaches it.
   */
  clientLetGo?: true;
  /** When its last turn ended: a turn can settle well after its last event. */
  turnEndedAt?: number;
  /**
   * When its model last answered in this runtime: a word or a tool call it
   * streamed, which only an answering provider sends. The still-down wake
   * reads it against `failedAt`, so a lane that has worked since its last
   * failure is never told as still failing (`IdleLadder.checkStillDown`).
   */
  answeredAt?: number;
  /** When a turn of its last failed in this runtime (`turn_failed`). */
  failedAt?: number;
  turnStartedAt: number;
  /**
   * The kind of lane message that started the running turn (`wakeKindOf`),
   * until the turn's first model request records it on the usage ledger.
   */
  wokenBy?: string;
  /** 0 = active, 1 = quiet feed line sent, 2 = quiet card raised. */
  quietLevel: 0 | 1 | 2;
  /** When the watchdog last asked the live session whether this quiet turn still works (INF-2332). */
  confirmedAt?: number;
  /**
   * The quiet pass's question to the task's computer is out: its quiet
   * alert waits for the answer, and goes unless that answer ended the turn
   * here (INF-2332).
   */
  quietAsk?: true;
  /** The 2h wall-clock escalation fired for this turn. */
  wallClockEscalated: boolean;
  /**
   * The calls the turn has open now, by call id, each by its tool and when
   * it began (INF-2603): what a quiet turn waits on, named whoever started
   * the call.
   */
  openCalls: Map<string, { tool: string; since: number }>;
  /**
   * The steers handed into the turn that its session has not read yet,
   * oldest first: one is read once the session says so (`input_read`), or
   * once a model request begins after it was handed over (INF-2603).
   */
  unreadSteers: UnreadSteer[];
  /**
   * The inputs handed to its session - a turn's prompt and each steer into it - whose lane rows
   * wait for the session to say it read them before the record notes them as carried
   * (`CrewSteer.readInput`), oldest first.
   */
  handedInputs?: HandedInput[];
  /** The lane rows of this turn's inputs its session said it read (`CrewSteer.readInput`). */
  heardRows?: Set<number>;
  /** How many prompts its session was handed (`CrewSteer.handPrompt`). */
  handedTurns?: number;
  /**
   * Guidance kept on the lane for the turn after this one, by its lane row
   * and when it was sent, oldest first: what a review's running turn, or a
   * session that takes guidance only between turns, cannot read until it
   * ends. A row leaves once a turn delivers it.
   */
  queuedSteers: QueuedSteer[];
  /**
   * When the turn's newest model request began, while no tool call of it is
   * open: a quiet turn with no open call waits on the model's reply.
   */
  requestSince?: number;
  /**
   * When this runtime last heard a model request of the task begin, by this
   * computer's clock, kept across turns: the usage ledger stamps each
   * request it records with it (`request_started_at`), since the prompt
   * cache's hour counts from a request's start (docs/report-sort.md, "The
   * quiet look"). A conversation on another computer begins its requests
   * there, and this home hears each one as its event arrives.
   */
  lastRequestStartedAt?: number;
  /**
   * The running turn is a quiet look (`quietLook.ts`): the lane row that
   * started it, which the ledger marks its requests with. Cleared when the
   * turn ends, or when a report or another row makes it an ordinary turn.
   */
  quietLook?: number;
  /**
   * The turns in a row an interrupt ended after their quiet check, until
   * the crewmate is at work again: the next quiet wake names them.
   */
  quietStops?: number;
  /**
   * The standing directions this conversation holds (`crewDirections.ts`,
   * INF-2599): a turn sends them again only when it does not hold the
   * current set. Kept in memory, so a restart of this app sends them once.
   */
  directions?: HeldDirections;
  /**
   * The review assignment and the pending-requests snapshot this conversation holds, held the same
   * way: a turn sends each again only when it changed, or the conversation never read it, started
   * over or folded (issue #703: every retry re-added both).
   */
  heldAssignment?: HeldDirections;
  heldPending?: HeldDirections;
  /**
   * What a reviewer conversation read of its assignment, held the same way
   * (INF-11899's plan, part b): once its session read it, a later turn of the
   * same conversation is served only what changed since (`renderReviewHandoff`).
   * A conversation that started over, folded or was compacted holds none.
   */
  heldReview?: HeldDirections & { review: ReviewRead };
  /** A fold of this conversation its next input still tells (`crewFolds.ts`). */
  fold?: FoldToTell;
  /** The fold line steered into the running turn, which a turn's end never hands back as guidance. */
  foldSteer?: string;
  /**
   * The conversation a turn was last handed to: on a computer that cannot
   * say it folded, every later turn of it names a fold as possible.
   */
  turnedIn?: string;
  /** The steers the previous twenty-minute check found unread: one still unread at the next wakes the first mate once. */
  steersAtCheck?: readonly UnreadSteer[];
  /** The app's own reads a conversation on this Mac has open, which the twenty-minute check may answer. */
  openReads: OpenReads;
  /** The twenty-minute check named this quiet stretch's wait: crew status names it until the turn moves. */
  waitNamed?: true;
  /** The twenty-minute check answered an app read: the quiet alert waits for the next check, which finds the turn moving or names it. */
  readsAnsweredAt?: number;
  /**
   * The provider error the current turn ended with (turn_failed), consumed
   * by turnComplete: Pi resolves such turns instead of rejecting, so
   * without this the failure would report as an empty "(no report)".
   */
  lastTurnError?: string;
  lastTurnCutOff?: CutOff;
  /** `lastTurnError` is the model's context limit, as the backend typed it. */
  lastTurnContextOverflow?: true;
  /** `lastTurnError` is its computer's link refusing the prompt as longer than one frame. */
  lastTurnTooLong?: OrderTooLongError;
  /** The review assignment the last prompt carried, weighed again with a refused row. */
  servedAssignment?: string;
  /** `lastTurnError` is the model refusing the conversation, as the backend typed it. */
  lastTurnRefused?: { category?: string };
  /** `lastTurnError` is a Claude Code policy that left the client in neither permission bypass nor auto mode, as the backend typed it. */
  lastTurnBypassWithheld?: true;
  /**
   * The crew's approval, mode and review rules as JSON, that the open
   * conversation's instructions and client were started under
   * (`approvalLeftOut`); unset before one opens or where none is set.
   */
  openedApproval?: string;
  /** `lastTurnError` is the stop or crash of the computer that ran the turn (`turn_failed`'s `cut`). */
  lastTurnCut?: true;
  /** Beside `lastTurnCut`: that computer ended without its stop (`turn_failed`'s `unexpected`). */
  lastTurnUnexpected?: true;
  /**
   * This conversation is the one fresh conversation a context-limit failure
   * opened (`CrewRenewals.recoverContext`), and no turn in it has ended clean
   * yet: a second context-limit failure is not recovered at once.
   */
  contextRecovered?: true;
  /**
   * This conversation is over the model's context limit and was not
   * recovered at once: the next turn anything wakes it for opens a new
   * conversation instead (`CrewTurns.deliverPendingToTask`), since every
   * turn sent into this one fails the same way. Held in memory only: after
   * an app restart the conversation reopens unmarked, and its next overflow
   * is recovered as a first one.
   */
  contextSpent?: true;
};

/** A steer handed into a running turn, by its words' digest and when it was handed over. */
export type UnreadSteer = { sha: string; since: number; woken?: true };

/**
 * An input handed to a session, by its words' digest, its words and the lane rows it carried;
 * `read` is its note (`inputNote`) once the session read it before any steered event held those
 * rows.
 */
export type HandedInput = {
  sha: string;
  text: string;
  rows: readonly number[];
  /** The order it was handed with, which its session's read names (`input_read`). */
  order?: string;
  /** The turn it was handed in, counted by `TaskRuntime.handedTurns`. */
  turn: number;
  read?: string;
  /** Called once, when the session's read names this input. */
  taken?: () => void;
  /** Handed by an earlier run of this app, its words unknown here (`CrewSteer.adoptPrompt`). */
  adopted?: true;
};

export type QueuedSteer = { inboxId: number; since: number; woken?: true };

export type RelayWoken = {
  request: string;
  report: string;
  at: number;
  filed: number;
  withdrawn: number;
  /** Its wait and recovery facts as its wake carried them (`relayRecovery`); undefined when they ran past their band. */
  recovery?: string;
};

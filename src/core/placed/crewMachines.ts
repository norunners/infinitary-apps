import type { CutOffClass } from "@shared/authFailure";
import type { InvokeRequest, InvokeResponse } from "@shared/ipc";
import type { BrowserRuleValues } from "@shared/managedPolicy";
import type { ComputerSignIns, signInPlace } from "@shared/signIns";
import type { placedTaskFolders, WorkingCopyBase, WorkOrderResponse } from "@shared/work";
import type { CheckedOut, Unpushed } from "@shared/workCopies";
import { type ContractChangeName, contractChange } from "../connection/contractChanges";
import type { JobExit } from "../jobs/jobManager";
import type { SaveThere } from "../orchestrator/crewUpdates";
import type { ServedPool } from "../routing/computerPool";
import type { PersonalVersion } from "../session/personalSet";
import type { ModelSession, SessionFactories } from "../session/session";
import type { DependencyInstall } from "../workspace/workspaceService";
import type { PlacedCopy } from "./placedCopies";

/**
 * What the crew and the home's other parts read of the computers that run
 * work, and what they hand the home's side of those conversations
 * (`PlacedSessions`, docs/helper.md "The home's side"): the supervisor's
 * view of placed work, what it does for a placed task, and where a task's
 * browser there is heard.
 */

/**
 * A computer that keeps only the conversation it holds when asked to
 * reattach, and otherwise opens nothing until the home routes a new one
 * (`reattach-only-open.md`).
 */
export const REATTACH_ONLY_OPEN = contractChange("reattach-only-open");

/** A computer that answers an open which left nothing new there (`open-not-opened.md`). */
export const OPEN_NOT_OPENED = contractChange("open-not-opened");

/** A computer that opens a new conversation when asked fresh, replacing one it holds (`fresh-open.md`). */
export const FRESH_OPEN = contractChange("fresh-open");

/**
 * A prompt or steer waited for its conversation to open there again, and it
 * did not: it is sent back to its lane unspent, and the task's next turn
 * opens its conversation through the ordinary resume.
 */
export class NotOpenThere extends Error {
  constructor(taskId: string) {
    // i18n-exempt: an internal signal the turn catches; no person reads it.
    super(`Task ${taskId}'s conversation did not open there again, so its words wait.`);
    this.name = "NotOpenThere";
  }
}

/**
 * A turn the computer there ended before its model took it, because the
 * account its conversation holds there leaves the task's project out of its
 * Use on (docs/subscriptions-tab.md, "Use on"), which this home has not heard
 * yet: the home lets that conversation go, and its words wait unspent for a
 * reopen that binds an allowed account or waits.
 */
export class UseOnRefusal extends Error {
  constructor(taskId: string) {
    // i18n-exempt: an internal signal the turn catches; no person reads it.
    super(
      `Task ${taskId}'s account there leaves its project out of its Use on, so its words wait.`,
    );
    this.name = "UseOnRefusal";
  }
}

/**
 * A reattach-only open found no conversation to keep there: nothing opened,
 * and the home routes the new conversation and asks for it
 * (`reattach-only-open.md`).
 */
export class NeedsNewConversation extends Error {
  constructor(taskId: string) {
    // i18n-exempt: an internal signal the home catches; no person reads it.
    super(`Task ${taskId} holds no conversation to reattach to there, so a new one opens.`);
    this.name = "NeedsNewConversation";
  }
}

/**
 * A computer answered that an open failed leaving no new conversation there
 * (`open-not-opened.md`): the only failure there that passes its model and
 * account over. Any other may have left one, and stays refused there.
 */
export class NothingOpenedThere extends Error {
  /** Use on left the task's project no account there (`UseOnLeftOut`). */
  readonly leftOut: boolean;
  constructor(why: string, leftOut?: true) {
    super(why);
    this.name = "NothingOpenedThere";
    this.leftOut = leftOut === true;
  }
}

/** What the supervisor does for the placed tasks (`CrewSupervisor`). */
export type PlacedHost = {
  /**
   * Opens the task's conversation on this Mac when no crewmate here holds it
   * - a restart left it, or its computer asks first - and resolves once it
   * is open.
   */
  adopt(taskId: string): Promise<void>;
  /** These tasks' computer is in reach and caught up: their lanes go on, and a waiting start may start. */
  caughtUp(taskIds: readonly string[]): void;
  /**
   * The task's conversation opened here, or its reopen there at a turn's
   * end settled: what waited on its lane for that open goes now, once its
   * computer is caught up. It puts back no row in flight, which the sweep
   * that asked for the open may still be delivering.
   */
  settled(taskId: string): void;
  /** A background job the crewmate's shell started there ended. */
  jobExit(taskId: string, exit: JobExit): void;
  /**
   * The task's conversation opened there again after that computer
   * restarted, in the session the crewmate here holds: one that started
   * over there is carried into its new conversation as at its open.
   */
  reopened(taskId: string): void;
  /**
   * The tool names this task's crewmate binds now, for the contract its
   * computer speaks. A reopen sends these when they differ from the names
   * it opened with, so a computer that restarted on a newer contract gets
   * a version-gated tool without this Mac restarting.
   */
  toolsNow?(taskId: string): readonly string[] | undefined;
  /**
   * How the task's conversation names the app's tools, which the home's
   * answers to its tool calls there speak in (docs/axi-commands.md, "The switch").
   */
  appToolWordsOf?(taskId: string): import("../axi/appToolWords").AppToolWordsMode;
  /**
   * What a bare task command shows of its task (`task-command-facts.md`),
   * read from the record as for a crewmate of this Mac (`CrewToolHooks.appCommandHome`).
   */
  taskCommandFacts?(taskId: string, command: string): Record<string, unknown>;
  /**
   * The model a conversation that opens on `machine` again - after that
   * computer restarted, or a turn ended that an open found running there -
   * asks for, when the one it had left every level (docs/routing.md, "A
   * model that left every level"): another that computer serves, with its
   * own account there and the effort it opens at, and `commit`, which
   * records the move once that computer answers a conversation opened on
   * it, with the model and account it opened on, read against what that
   * computer serves now, and answers "committed" only then (`RoutedAgain.commit`). "wait" when none can take it, so it
   * does not open on the one that left; "stale" when a stop, a close or a
   * move took the task meanwhile, so nothing is sent. Undefined, answered
   * at once when nothing can have left, keeps the model it opened with.
   * With `attach`, an older computer's open may bring back the model there,
   * so a model that left every level waits instead.
   */
  reopenModel?(
    taskId: string,
    machine: string,
    attach: boolean,
  ):
    | Promise<
        | {
            model: { provider: string; id: string };
            accountId?: string;
            thinking: {
              level: "low" | "medium" | "high" | "xhigh" | "max" | "off";
              quick?: boolean;
            };
            commit(opened: {
              model?: { provider: string; id: string };
              account?: string;
            }): Promise<"committed" | "stale" | "again">;
            /** That computer answered that nothing opened on this pick (`open-not-opened.md`). */
            passOver(): void;
          }
        | "wait"
        | "stale"
        | undefined
      >
    | undefined;
  /**
   * Whether a conversation that opened anew on `machine` on the model it
   * had, routing nothing, keeps it (`TaskMoves.keepsModel`): false when
   * that model left every level there while it opened, so it takes no words.
   */
  modelKept?(taskId: string, machine: string): Promise<boolean>;
  /**
   * The conversation this crewmate holds did not open there again - no
   * model there can take it, or the one that can runs on the other backend
   * - so the crewmate here lets go of it: the task's next turn opens a new
   * one through the ordinary resume, which routes it again. With `now`, a
   * turn still out keeps it instead of releasing it at that turn's end.
   */
  letGo?(taskId: string, now?: boolean): void;
  /**
   * A computer the task moved off while it was out of reach is back and its
   * copy is kept (docs/helper.md, "Moving a task off a computer that is out
   * of reach"): the task's crewmate is told where, once.
   */
  awayCopyKept?(taskId: string): void;
  /**
   * A closed task's work there is saved home and its working copy there is
   * gone (`PlacedCopies.retire`): a task waiting to branch from it can start.
   */
  workHome?(taskId: string): void;
  /**
   * That computer is back in reach: a save there for an update this Mac no
   * longer follows - it restarted, or lost that computer or its release - is
   * let go before anything waiting goes to it (`CrewUpdates.letGoReturned`).
   */
  letGoUpdate?(machine: string): Promise<unknown>;
};

/** A read a computer that runs work answered "ask again", and how long it had waited. */
export type AnsweredWait = { tool: string; waitedMs: number };

/** What the crew reads of the computers that run work (`CrewSupervisorOptions.machines`). */
export type CrewMachines = {
  /** The factories that open a conversation there; undefined when no computer can. */
  factories(machine: string): SessionFactories | undefined;
  /** The task's folders there, by the layout its roster named; undefined until it is read. */
  folders(machine: string, taskId: string): ReturnType<typeof placedTaskFolders> | undefined;
  /**
   * That computer keeps its tasks' own browsers, as its roster says
   * (docs/task-browser.md, "On another computer"); false until it is read.
   */
  keepsBrowsers?(machine: string): boolean;
  keepsTaskCommands?(machine: string): boolean;
  /** The task's computer is in reach and caught up, so its lane may go on. */
  ready(machine: string, taskId: string): boolean;
  /**
   * The save that computer does itself before its home updates it, while it
   * is in reach and lists `work-update-saving` (`saveThereFor`); undefined
   * for any other.
   */
  saveThere?(machine: string): SaveThere | undefined;
  /**
   * The bytes that computer's link would add now to an order on `channel` past the frame
   * `orderFrameBytes` gives it under the shortest request id in its shortest spelling (`frameRoom`),
   * read from the connection that owns the count whether or not a conversation is open there;
   * undefined while no link reaches it.
   */
  frameRoom?(machine: string, channel: string): number | undefined;
  /**
   * Whether the task's conversation is open there, as that computer's
   * roster says: an open reattaches to it rather than starting a new one.
   * True while the roster is unread, since nothing new can open then.
   */
  conversationOpen?(machine: string, taskId: string): boolean;
  /**
   * Whether that computer opens only the conversation it holds when asked to
   * reattach, and answers that a new one is needed otherwise
   * (`reattach-only-open.md`), so the home routes before anything new opens.
   */
  reattachOnly?(machine: string): boolean;
  /**
   * Since when the task's computer, in reach, has been catching up with it:
   * from the contact that brought the computer back, or from when its
   * conversation began opening on this Mac, whichever is later. Undefined
   * while the computer is out of reach or the task is caught up.
   */
  catchingUpSince?(machine: string, taskId: string): number | undefined;
  /**
   * Since when that computer, in reach, has refused this contact's roster
   * read, as a computer stuck stopping does; undefined once a read is
   * answered or while it is out of reach.
   */
  refusingSince?(machine: string): number | undefined;
  /**
   * Reads that computer's roster now so `refusingSince` is current, waiting
   * a bounded time: a read still unanswered then is left to finish, not
   * counted as a refusal.
   */
  answers?(machine: string): Promise<void>;
  /**
   * Asks the task's computer, while in reach, whether its conversation is
   * working, and ends a turn the home still holds as running there once that
   * computer says it is not and every event it counted is in (INF-2332).
   * Answers whether that answer ended the turn here; false when it says the
   * turn works, ends nothing here, or never comes.
   */
  confirm?(taskId: string): Promise<boolean>;
  /**
   * Asks the task's computer, while in reach, to answer "ask again" each of
   * the app's own reads its conversation began by the newest event the home
   * has taken (INF-2603, major 15): asked after a quiet
   * stretch, each such read has waited at least that long. Answers the
   * reads it answered, each with how long it waited; none from a computer
   * without the change, or out of reach.
   */
  answerReads?(taskId: string): Promise<AnsweredWait[]>;
  /**
   * Whether the computer's crewmates can report a typed result
   * (`report-result.md`); false while the home cannot tell.
   */
  takesResults?(machine: string): boolean;
  /**
   * Whether the computer, connected now, listed the change in its hello;
   * false while it is not connected (`ComputerBehindError`).
   */
  listsChange?(machine: string, change: ContractChangeName): boolean;
  /** Individually correlated responses, saved immediately at home. */
  takesResponses?(machine: string): boolean;
  /**
   * Whether the computer's crewmates read a shared-card write's typed result
   * (the current work major, docs/card-threads.md "Shared cards"); false while the
   * home cannot tell.
   */
  takesSharedCards?(machine: string): boolean;
  /** The computer understands current check declarations and offer-based readiness. */
  takesCheckDeclarations?(machine: string): boolean;
  /**
   * Whether the computer tells the home each time a conversation it holds
   * folds its context (the current work major), so a crewmate there is sent
   * its directions only again after a fold or a change; false while the
   * home cannot tell.
   */
  reportsFolds?(machine: string): boolean;
  /**
   * The task's working copy there, made now or found as it was: its
   * project cloned there once, then a working copy on the task's branch,
   * `branch` when its record saved none yet (docs/helper.md, "Its working
   * copies").
   */
  prepare(
    machine: string,
    taskId: string,
    repoId: string | null,
    base?: WorkingCopyBase,
    branch?: string,
  ): Promise<PlacedCopy>;
  /**
   * Copy a source file to the task folder, returning its verified path
   * there; `handover` keeps it in the task's hand-over folder instead.
   * `sha256`, when given, is the digest the delivered bytes must match,
   * such as the one a message recorded when it kept the file.
   */
  sourceFile?(
    machine: string,
    taskId: string,
    name: string,
    file: string,
    into?: "handover",
    sha256?: string,
  ): Promise<string>;
  /**
   * Whether the computer takes files one task hands another
   * (`handover-files.md`); false while the home cannot tell.
   */
  takesHandover?(machine: string): boolean;
  /**
   * Whether the computer removes files from outside from a task's
   * hand-over folder when they are due; false while the home cannot tell.
   */
  takesOutsideFiles?(machine: string): boolean;
  /** Carry a home ref into the destination repository before naming it in the brief. */
  sourceRef?(
    machine: string,
    taskId: string,
    repoId: string | null,
    sourceId: string,
    ref: string,
  ): Promise<string>;
  /** A committed revision and its changed-file list, read on that computer. */
  revision(
    machine: string,
    taskId: string,
    headSha?: string,
    /** The approved version the task started on, read from there while its head builds on it. */
    builtOn?: string,
    /** Recorded batch versions, for the line count and the change reading. */
    batchBases?: readonly string[],
    /** The reading is compared with another, so the default branch is brought up to date first. */
    freshReading?: boolean,
    /** The version a reviewer conversation last read: the answer names the commits and paths since. */
    since?: string,
  ): Promise<WorkOrderResponse<"inf:working-copy:revision">>;
  /**
   * Whether the computer takes a task with no project (`speaksSeed`); absent
   * where the home cannot tell.
   */
  takesRepoless?(machine: string): boolean;
  /**
   * Whether the computer gives its crewmates the home's knowledge
   * (`speaksKnowledge`, docs/knowledge.md "Who has it"); false while the
   * home cannot tell.
   */
  takesKnowledge?(machine: string): boolean;
  /**
   * Whether the computer gives its crewmates the home's integrations
   * through `infinitary-integrations-axi` (docs/integrations.md, "On a
   * computer that runs work"); false while the home cannot tell.
   */
  takesIntegrations?(machine: string): boolean;
  /** Metadata-only Secrets catalog through the authenticated task channel. */
  takesSecrets?(machine: string): boolean;
  /**
   * Whether the computer's Secrets command asks the home for uses, whose
   * programs run there (docs/secrets.md, "On a computer that runs work").
   */
  takesSecretUses?(machine: string): boolean;
  /**
   * Whether the computer's Secrets command asks the home to keep a secret,
   * raised on the home's own card (docs/secrets.md, "Asking to keep a secret").
   */
  takesSecretAsks?(machine: string): boolean;
  /**
   * Whether the computer's Secrets command brings secrets from another tool
   * there into the home's Secrets (docs/secrets.md, "Bringing secrets from
   * another tool").
   */
  takesSecretBrings?(machine: string): boolean;
  /**
   * Whether the computer gives its crewmates `infinitary-files-axi`, each
   * list and copy asked of the home (docs/files.md); false while the home
   * cannot tell.
   */
  takesFiles?(machine: string): boolean;
  /**
   * Whether the computer gives its crewmates `infinitary-stops-axi` and runs
   * their stops at the close (docs/leftover-programs.md); false while the home
   * cannot tell.
   */
  takesStops?(machine: string): boolean;
  /**
   * Whether that computer serves show_merge_card (INF-3717 piece 2): every
   * one admitted to work on this contract major does. One on another major
   * keeps prepare_change, open_change and emit_card.
   */
  takesMergeCardCall?(machine: string): boolean;
  /**
   * Whether the computer's crewmates put files on their cards
   * (docs/card-authoring.md "Files for the captain"); false while the home
   * cannot tell.
   */
  takesCardFiles?(machine: string): boolean;
  /**
   * Whether this computer reaches the computer with the captain's own SSH
   * key, as one added by its address where that key was let in
   * (docs/devices.md, "What the first mate knows of SSH"); false otherwise.
   */
  reachedBySsh?(machine: string): boolean;
  takesChangePresentations?(machine: string): boolean;
  /** The working copy's dependencies, installed there; a failure is an outcome. */
  install(machine: string, taskId: string): Promise<DependencyInstall>;
  /**
   * Whether the computer takes a started task's move to or from it
   * (docs/helper.md, "Moving a started task"); false while the
   * home cannot tell.
   */
  takesMoves?(machine: string): boolean;
  /** Packs a task's work there to move it, into `pack` here (`PlacedCopies.moveOut`). */
  moveOut?(
    machine: string,
    taskId: string,
    attempt: string,
    pack: string,
    keep?: readonly string[],
  ): Promise<{ head: string; branch: string; repoDir: string }>;
  /** Makes a moving task's working copy there from the work packed here (`PlacedCopies.moveIn`). */
  moveIn?(
    machine: string,
    taskId: string,
    attempt: string,
    input: { repoId: string | null; head: string; branch: string; pack: string },
  ): Promise<PlacedCopy>;
  /** Removes the copy a move off that computer left there while it was out of reach (`PlacedCopies.removeAwayCopy`). */
  removeAwayCopy?(machine: string, taskId: string): Promise<void>;
  /** Removes a working copy a move left there (`PlacedCopies.retireMoved`). */
  retireMoved?(machine: string, taskId: string): Promise<void>;
  /**
   * A moved task's conversation starts over where it runs now: what this Mac
   * kept of its conversation on the computer it left - the newest event, the
   * callbacks answered - is set aside, so the new one's numbers start fresh.
   */
  forgetExecution?(taskId: string): void;
  /**
   * A closed task's working copy there retired now, for a close that waits
   * on it (`PlacedSessions.retireClosedCopy`); `discard` is the person's own.
   */
  retireClosedCopy?(
    taskId: string,
    options?: { discard?: boolean },
  ): Promise<"removed" | "kept" | "none">;
  /** What the task's working copy there holds unmerged; null while nobody can tell. */
  workStatus(taskId: string): Promise<{ dirty: boolean; unlandedCommits: number } | null>;
  /**
   * The task's branch, brought here from there before this Mac's own git
   * reads it; answers the repository here it reads it in. `branch` names
   * another branch the crewmate checked out there (INF-2490).
   */
  bringBranchHome(taskId: string, strict?: boolean, branch?: string): Promise<string | undefined>;
  /**
   * What this Mac holds of the task's branch, read without its computer
   * (`PlacedCopies.homeCopy`): the commit, when it was brought here when
   * known, the branch and the repository here. Undefined when this Mac
   * holds none of its commits.
   */
  homeCopy?(
    taskId: string,
  ): Promise<{ head: string; at?: number; branch: string; repoDir: string } | undefined>;
  /**
   * The branch the task's working copy there has checked out, its commit (INF-2490), and
   * whether it holds work left to commit.
   */
  checkedOut(taskId: string): Promise<CheckedOut | null>;
  /**
   * The commits the task's working copy there holds past `pushed`
   * (INF-8206): undefined when none are, null when nobody can tell.
   */
  unpushed?(taskId: string, pushed: string): Promise<Unpushed | undefined | null>;
  /** The computers that run work on the list, by device id. */
  computers(): readonly string[];
  /**
   * Whether the captain's Can take work is on for a listed computer
   * (docs/devices.md, "What a computer can do"): off, no new task, Runs on
   * or move goes there, while tasks already there finish there.
   */
  takesNewWork?(machine: string): boolean;
  /** The computer's name, as Devices lists it. */
  nameOf(machine: string): string;
  /** Its own name while the person chose another (`nameOf`), which selects it too. */
  ownNameOf?(machine: string): string | undefined;
  /**
   * The crew's and the files command's second word for it while the person
   * chose another name (`ownPlaceWord`): its own name, or its user for
   * another user on this Mac, whose own name selects the home there.
   */
  ownWordOf?(machine: string): string | undefined;
  /** How the home's words place the computer (`signInPlace`): "Mac mini", "Running as Builder". */
  placeOf(machine: string): ReturnType<typeof signInPlace>;
  /**
   * What the computer's own sign-ins serve, as it last said of them: the
   * models a task that runs there is routed among, and the account there
   * for each model and each provider (docs/helper.md, "Its own sign-ins").
   * Never this Mac's sign-ins. `fresh` asks the computer again first, so an
   * open is accepted on what it serves now, not a report a change outran,
   * and throws when it did not answer. `taskId` names the task the pool is
   * for: an account there whose Use on leaves out its project is left out
   * (`AccountSelector.offers`), and with no task, every account not on All
   * projects is.
   */
  served(machine: string, fresh?: boolean, taskId?: string): Promise<ServedPool>;
  /**
   * Marks, or clears, that the conversation the task's computer holds was
   * refused words here (`TaskMoves.refuseOpened`), kept across a restart of
   * this Mac, so the next open there opens anew instead of reattaching to it.
   */
  refuseHeld?(taskId: string, refused: boolean): void;
  refusedHeld?(taskId: string): boolean;
  /**
   * What the computer last said of its own sign-ins, asked now when it has
   * said nothing yet and is in reach; null when it cannot say. A task about
   * to start there reads whether it has any sign-in at all, and one for the
   * host its project lives on, before anything is tried there.
   */
  signInsOf(machine: string): Promise<ComputerSignIns | null>;
  /**
   * The computer's own account a conversation held there is bound to, as
   * that computer last said (`PlacedState.accountId`). Never one of this
   * Mac's accounts; undefined when it named none.
   */
  servingAccount(session: ModelSession): string | undefined;
  /**
   * The same account for a task, keyed as the cut-off contract names an
   * account (`<account>@<computer>`, never one of this Mac's ids): from its
   * open conversation, else the computer's roster. Undefined when it names
   * none, or nothing has said yet.
   */
  accountOf(machine: string, taskId: string): string | undefined;
  /**
   * The version of the home's personal instructions and skills a task's
   * conversation there read when it opened (docs/personal-resources.md);
   * undefined when it read none, or its computer did not say.
   */
  personalOf?(taskId: string): PersonalVersion | undefined;
  /**
   * The cut-off that computer last said stands on an account `accountOf`
   * keyed (docs/helper.md, "Its own sign-ins"); undefined for none, and for
   * a key of this Mac's own.
   */
  cutOffOf(account: string): { class: CutOffClass; since: number; resetsAt?: number } | undefined;
  /**
   * The hold that computer last said stands on one model of an account
   * `accountOf` keyed (docs/quota.md, "A hold on one model"), until its
   * reset; undefined for none, and for a key of this Mac's own.
   */
  modelHeldOf?(account: string, model: string): { since: number; resetsAt: number } | undefined;
  /**
   * Whether that computer has said anything of its sign-ins since this Mac
   * started, so a cut-off on the account is known to stand or to be over;
   * true for a key of this Mac's own.
   */
  knows(account: string): boolean;
  /** The account's provider and where it is ("on Mac mini"), for a key `accountOf` made. */
  accountPlace(account: string): { provider: string; where: string } | undefined;
  /**
   * The computer's own sign-in a cut-off alone keeps from serving a task
   * there, as it last said, when nothing else there serves: a task for it
   * waits until it serves again. Undefined when something there serves,
   * nothing would, or it has said nothing yet.
   */
  signInWait(
    machine: string,
  ): { account: string; provider: string; class: CutOffClass; resetsAt?: number } | undefined;
};

/** What a task's browser on a computer tells this Mac, by the computer that asked. */
export type PlacedBrowserSink = {
  /** A managed home waits for the worker to apply its policy before opening or prompting a conversation. */
  beforeWork?: (
    deviceId: string,
    taskId?: string,
    freshWithoutBrowser?: boolean,
    browserOpen?: boolean,
  ) => Promise<void>;
  openingBrowser?: (taskId: string) => void;
  revocationToken?: (deviceId: string, taskId: string) => string | undefined;
  /** False retries the fresh open; a token identifies the close its new shell supersedes. */
  afterOpen?: (
    deviceId: string,
    taskId: string,
    freshWithoutBrowser?: boolean,
    beforeOpen?: string,
  ) => Promise<false | string | undefined>;
  disabledFor?: (task: string) => boolean;
  legacyRefreshRequired?: (deviceId: string, taskId: string) => string | undefined;
  legacyRefreshed?: (deviceId: string, taskId: string, token: string) => void;
  /** The captain's private sites list, lent to a task's browser there as it opens a page. */
  privateSiteList?: (taskId: string) => string[];
  /** Whether this Mac's own managed policy turned off the built-in engine, read as a browser there opens. */
  installedOnly?: () => boolean;
  /** This Mac's own managed policy's browser keys, which a browser there also follows. */
  browserRules?: () => BrowserRuleValues;
  automaticSignIn?: (
    task: string,
    site: string,
  ) => InvokeResponse<"inf:work:browser-sign-in">["signIn"];
  heardFact: (
    deviceId: string,
    task: string,
    fact: InvokeRequest<"inf:work:browser">[0]["fact"],
    unstarted?: true,
  ) => void;
  heardFrame: (task: string, frame: InvokeRequest<"inf:work:browser-frame">[0]["frame"]) => void;
  heardEvent: (
    deviceId: string,
    task: string,
    event: InvokeRequest<"inf:work:browser-event">[0]["event"],
  ) => void;
};

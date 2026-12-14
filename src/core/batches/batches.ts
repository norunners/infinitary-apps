import { randomBytes } from "node:crypto";
import {
  BATCH_BRANCH_PREFIX,
  BATCH_STATUS_WORDS,
  type BatchAnswer,
  type BatchChange,
  type BatchChecksReading,
  type BatchControl,
  type BatchMember,
  type BatchRebuild,
  type BatchRecord,
  type BatchSendBack,
  type BatchStatus,
  type BatchTrial,
  EMPTY_BATCH_RECORD,
  keepsCommits,
  type MergeWays,
  type OpenBatch,
  repairFixesOf,
  repairTrialOf,
  SQUASH_ONLY_WORDS,
} from "@shared/batches";
import {
  type CheckItem,
  checkSnapshotSummary,
  checksThatRan,
  isRedCheckState,
} from "@shared/checkSnapshot";
import { formatTime } from "@shared/i18n/format";
import { englishOf, type Said, wordSaid } from "@shared/i18n/said";
import type { RepoView } from "@shared/repos";
import { resolvedWorkBranch } from "@shared/workingBranch";
import {
  type Forge,
  type ForgeChange,
  type ForgeCheck,
  type ForgeChecks,
  ForgeError,
  type ForgePull,
  isSignInForgeFailure,
  isTransientForgeFailure,
  requestLinkAtRepo,
} from "../forge";
import type { MergeWait } from "../storage/taskRecordTypes";
import { gitFailure } from "../workspace/git";
import type { RepoRegistry } from "../workspace/repoRegistry";
import {
  type batchVersionIn,
  type Combined,
  type CombineInput,
  type clashesWithBatch,
  combine as combineChanges,
  generatedOnTop,
  LEFT_OUT_WORDS,
  type landedCommits,
  type MergedBase,
  type missingCredit,
  pushBatch,
} from "./combine";
import { batchCombineInput } from "./combineInput";
import {
  answerHeldBatch,
  type BatchPassedRefusal,
  declareFixAnswer,
  declarePassedAnswer,
  type HeldAnswersOwner,
  markRepairAnswer,
  NO_DECLARED_FIX_REFUSAL,
  reconcileCurrentApprovals,
  recordHeldRefusals,
  withdrawFixAnswer,
} from "./heldAnswers";
import {
  awaitedJoins,
  batchStatus,
  carried,
  clashesEnded,
  combined,
  declarationsOf,
  type EndedClash,
  enqueue,
  fixWaits,
  forms,
  hasJoinedFixRefusal,
  hasMemberRefusal,
  heldVersions,
  hold,
  type LinePlace,
  nextBatchAt,
  pausedAt,
  placeOf,
  pruned,
  release,
  reopened,
  resumed,
  reworded,
  type Standing,
  sentBackOf,
  standing,
  trialStands,
  unfixed,
  withBases,
  withdraw,
} from "./line";
import { behindNoteWords } from "./lineBehind";
import { BatchMerges, memberName } from "./merge";
import { BATCH_NO_CHECKS_WAKE_MS, batchRunsNoChecks, noneStartedOn } from "./noChecks";
import { BatchPractice, type BatchPracticeSnapshot } from "./practice";
import { BatchRebuilds, untoldStack } from "./rebuild";
import { type StackDisposition, stackReady } from "./stackPractice";
import { BatchStories, batchTitle, trialMark } from "./stories";
import {
  approvedFixInLine,
  type ConfirmedFix,
  followTrial,
  mergedAtTrial,
  startTrial,
  type TrialOwner,
  trialStartTarget,
} from "./trial";
import { BATCH_WORDS } from "./words";
import { awaitingWorkflows, workflowsRan } from "./workflows";

export { BATCH_WORDS, type BatchPassedRefusal, batchTitle, NO_DECLARED_FIX_REFUSAL };

const TIME_OF_DAY: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };

/**
 * The checks of a held batch's reading that never ran to an end on its
 * changes, each name once: cancelled, skipped or not finished yet, a manual
 * job nobody started, and a job its project allows to fail that was
 * cancelled. A row that sums up a whole run (`ForgeCheck.summary`) names no
 * check: its jobs are the checks. Undefined when the reading is incomplete,
 * so which checks never ran is not known.
 */
function notRun(checks: ForgeChecks): string[] | undefined {
  if (checks.complete === false || checks.problem || checks.notStarted) return undefined;
  const unfinished = (item: ForgeCheck) =>
    item.summary !== true &&
    (item.state === "cancelled" ||
      item.state === "skipped" ||
      item.state === "pending" ||
      (item.state === "neutral" &&
        (item.manual === true ||
          (item.failureAllowed === true && /^cancell?ed$/.test(item.status ?? "")))));
  return [...new Set(checks.items.filter(unfinished).map((item) => item.name))];
}

export type BatchHeld = {
  repo: RepoView;
  batch: OpenBatch;
  /** Every earlier send-back of the batch's changes, oldest first. */
  sentBack: BatchSendBack[];
};

export type BatchesOptions = {
  repos: Pick<RepoRegistry, "get" | "list" | "recordBatch" | "endNoChecks">;
  forgeFor: (repo: RepoView) => Forge;
  now: () => number;
  /** Whether a task's approval still stands at this version: only approved work merges. */
  approved: (taskId: string, head: string, repo: RepoView) => boolean | "former-address";
  /**
   * Whether the approval covering a task's version holds the captain's newer words its crewmate
   * has not yet answered (FI3-662): the batch keeps it, and its last look sends no merge while
   * one does (docs/forge.md, "Words to a change's crewmate"). Absent, no words hold a batch.
   */
  guidanceHolds?: (taskId: string, head: string, repo: RepoView) => boolean;
  /** A task as the batch's words name it, its key; absent or unknown, its change's title. */
  name?: (taskId: string) => string | undefined;
  /**
   * What a task's standing kept merge waits on, where one stands: the words for a change
   * waiting behind that task out of the line name it (`LineBehind.wait`). Absent, none is.
   */
  mergeWait?: (taskId: string) => MergeWait | undefined;
  /** The exact own approval for a queued candidate, including its current generation. */
  rebuildApproval?: (
    change: BatchChange,
    repo: RepoView,
  ) => { id: string; generation: number } | undefined;
  /** Whether a task is still open: a closed task's receipts and notes are dropped. */
  live: (taskId: string) => boolean;
  /**
   * The approved version a task's work merged at, once it closed done. A
   * change built on its approved version then joins with no base left to
   * wait for, checked against that version. Absent, none is merged.
   */
  merged?: (taskId: string) => string | undefined;
  /**
   * For a change built on another task's approved version (`after`) whose
   * task closed without merging: the version it was built on and the newest
   * version that task's approval covered, which the batch must not carry.
   * Absent, none is.
   */
  unmergedBase?: (change: BatchChange) => readonly string[] | undefined;
  /**
   * For a change built on another task's approved version whose task merged:
   * that task's other versions the change's branch may still carry
   * (`CombineInput.mergedBase`). Absent, none is known.
   */
  mergedBase?: (change: BatchChange) => MergedBase | undefined;
  stackReplay?: (
    repo: RepoView,
    child: BatchChange,
    parent: BatchChange,
  ) => ReturnType<NonNullable<CombineInput["stackReplay"]>>;
  /** A member's story as the batch's pull request shows it, with the words around it. */
  story: (
    member: BatchChange,
    forge: Forge,
  ) => Promise<{ region: string; projectText: string } | undefined>;
  /**
   * These tasks' standing changed (merged, left out, sent back, the only
   * change of a failed batch): each one's kept merge runs again and reads it.
   */
  settle: (taskIds: string[]) => void;
  /**
   * A change was sent back with a reason (`sent`): its crewmate hears why,
   * with every earlier send-back of the same change, oldest first.
   */
  sentBack: (change: BatchMember, sent: BatchSendBack, earlier: BatchSendBack[]) => void;
  /**
   * A change leaves the line because its approval or its batch belongs to
   * the project's former address: unlike a send-back, its approval ends and
   * its crewmate hears why, to ask for fresh approval at the new address.
   */
  addressMoved: (change: BatchChange, reason: string) => void;
  /**
   * A task's change is leaving the line, its open batch or its left-out
   * place because no approval covers it any more (`place`, read before it
   * leaves): the owner tells its crewmate and the first mate once when the
   * approval ended, and nothing when a newer approval stands. Absent,
   * nobody hears it.
   */
  leftLine?: (left: LinePlace) => void;
  /**
   * A left-out change's clash with a change ahead ended because that change
   * merged with its batch, and no rebuild it was told stands: the owner
   * wakes its crewmate to bring it up to date when no approval runs its
   * kept merge. Absent, nobody hears it.
   */
  clashMerged?: (ended: EndedClash) => void;
  /**
   * A change that clashes (`reason`), and its crewmate rebuilds it now: on
   * the open batch's version when it clashes with that batch, left out of
   * it or waiting in line (docs/forge.md, "A change rebuilt on an open
   * batch"), or, while it waits in line, on a practice version of the next
   * batch or the default branch (`BatchRebuild.practice`, "A change rebuilt
   * while it waits"). It hears so once per version of the change and set of
   * changes the version to rebuild on carries, with where to fetch that
   * version and those changes. Absent, nobody hears it.
   */
  rebuild?: (facts: {
    change: Pick<BatchChange, "taskId" | "head">;
    reason: string;
    told: BatchRebuild;
    /** The open batch, where one is open. */
    open?: OpenBatch;
    /** The changes the version to rebuild on carries, in order, with their titles. */
    carries: { taskId: string; title: string }[];
    /**
     * The batch it was told to rebuild on merged while it still sat at the
     * version told (`BatchRebuilds.wakeStanding`): its crewmate hears it even
     * with no approval covering that version, and then needs a new merge card.
     */
    merged?: true;
    cancelled?: true;
  }) => void;
  /**
   * Whether passes practice the next batch's combine while changes wait in
   * line, and tell each clashing change's crewmate to rebuild it now
   * (docs/forge.md, "A change rebuilt while it waits"). It needs `rebuild`.
   */
  practice?: boolean;
  /** A batch of several is held: the first mate hears it once. */
  held: (held: BatchHeld) => void;
  /**
   * The open batch's version has had no check started for `BATCH_NO_CHECKS_WAKE_MS`
   * since its push, and nothing counts its empty reading as no checks: the owner tells the
   * first mate once for that version. Called on each such pass. Absent, nobody hears it.
   */
  noneStarted?: (facts: { repo: RepoView; open: OpenBatch; waitedMs: number }) => void;
  /**
   * A held batch's early run with its declared fix failed (`repairSet.fixes[].trial`): the fix's
   * crewmate and the batch's repair hear it once. Absent, nobody hears it.
   */
  trialFailed?: (failed: { repo: RepoView; open: OpenBatch; trial: BatchTrial }) => void;
  /**
   * A held batch's early run did not start once its declared fix's story was confirmed: the
   * combine left nothing out, yet could not carry every held member with the fix last as its
   * own difference from the version that held (`startTrial`). Nothing was pushed, and the fix's
   * crewmate and the batch's repair hear why once for each version and reason. Absent, nobody
   * hears it.
   */
  trialNotStarted?: (notStarted: {
    repo: RepoView;
    open: OpenBatch;
    taskId: string;
    head: string;
    reason: string;
  }) => void;
  /**
   * A held batch's declared fix or member could not be carried by a combine or early run
   * (INF-5323): nothing was pushed, the batch stays held, and the change's crewmate and the
   * batch's repair hear it once. Absent, nobody hears it.
   */
  repairRefused?: (refused: {
    repo: RepoView;
    open: OpenBatch;
    kind: "fix" | "member";
    taskId: string;
    head: string;
    reason: string;
    cause?: "approval" | "combine";
    base?: string;
    trial?: true;
  }) => void;
  /** A line for the Activity feed, as a fact so it follows the language. */
  note: (fact: Said) => void;
  /** Open batch checks or waiting-line practice snapshot changed: the Batches panel reads again. */
  checksRead?: (repoId: string) => void;
  taskNote: (taskId: string, text: string) => void;
  combine?: (input: CombineInput) => Promise<Combined>;
  /** Whether a change in line clashes with the open batch's version; injectable for a test. */
  clashes?: typeof clashesWithBatch;
  /** Which open batch version a change's branch builds on; injectable for a test. */
  builtOnVersion?: typeof batchVersionIn;
  push?: typeof pushBatch;
  landed?: typeof landedCommits;
  /** The credit each landed commit lost; injectable for a test. */
  creditLost?: typeof missingCredit;
  generated?: typeof generatedOnTop;
  /** A new batch branch's name; injectable for a test. */
  branchName?: () => string;
  /**
   * Read new comments on the open batch's pull request and hand each to the
   * changes it is about (docs/forge.md, "Comments on a pull request").
   * Absent, or with no runbook asking for the comment wake, nothing is read.
   */
  comments?: (input: {
    repo: RepoView;
    open: OpenBatch;
    pull: ForgePull;
    forge: Forge;
  }) => Promise<void>;
};

/**
 * Batches of your own (docs/forge.md, "Batches of your own"): the one
 * writer of a project's line of approved changes and its one open batch.
 * An approved change is a pushed branch with no pull request of its own.
 * When the line holds a change and no batch of this home's is open, the
 * whole line is combined at home, one commit per change, pushed to a
 * branch the app owns and opened as one pull request with the captain's
 * sign-in. The host's own reading decides what happens next: checks passed
 * and mergeable merges it; behind or conflicting combines it again; failed
 * checks hold it until a change is sent back, a declared fix is approved,
 * or its checks run again. The app reruns nothing and files nothing.
 */
export class Batches {
  /** One pass per project at a time; a pass asked for meanwhile runs after it. */
  private readonly passes = new Map<string, Promise<void>>();
  /**
   * Each project's open batch's checks as the last pass read them, by
   * project, kept in memory alone: after a restart the next pass reads them.
   */
  private readonly readings = new Map<string, BatchChecksReading>();
  /**
   * Each declared fix whose confirmed story started no early run, by project and task, with
   * the version and why it heard (`TrialOwner.notStarted`), kept in memory alone: after a
   * restart a confirmation tells it again once.
   */
  private readonly trialsNotStarted = new Map<string, string>();

  private readonly rebuilds: BatchRebuilds;
  private readonly practice: BatchPractice;
  private readonly stories: BatchStories;
  private readonly merges: BatchMerges;

  constructor(private readonly options: BatchesOptions) {
    this.rebuilds = new BatchRebuilds({
      options,
      record: (repoId) => this.record(repoId),
      save: (repoId, record) => this.save(repoId, record),
      stillAt: (repo) => this.stillAt(repo) && this.options.repos.get(repo.id)?.path === repo.path,
    });
    this.practice = new BatchPractice({
      options,
      approved: options.approved,
      record: (repoId) => this.record(repoId),
      save: (repoId, record) => this.save(repoId, record),
      stillAt: (repo) => this.stillAt(repo),
      tellOpen: (repoId, change, reason) => this.rebuilds.tellRebuild(repoId, change, reason),
      onPracticed: (repoId) => this.options.checksRead?.(repoId),
    });
    this.stories = new BatchStories({ options, label: (repo, open) => this.label(repo, open) });
    this.merges = new BatchMerges({
      options,
      record: (repoId) => this.record(repoId),
      save: (repoId, record) => this.save(repoId, record),
      label: (repo, open) => this.label(repo, open),
      atBatchAddress: (repo, open) => this.atBatchAddress(repo, open),
      recombine: (repo, record, join) => this.recombine(repo, record, join),
      withCurrentApprovals: (repo, record) => this.withCurrentApprovals(repo, record),
      title: (members) => this.stories.title(members),
      settleTold: (record, branch) => this.rebuilds.settleTold(record, branch),
      toldOn: (record, branch) => this.rebuilds.toldOn(record, branch),
    });
  }

  stackDisposition(
    repoId: string,
    taskId: string,
    childHead: string,
    parentId: string,
    parentHead: string,
  ): StackDisposition {
    const repo = this.options.repos.get(repoId);
    if (!repo || !this.options.practice) return "recover";
    const serialize = (job: () => Promise<void>) => this.serial(repoId, job);
    return this.practice.stackDisposition(repo, taskId, childHead, parentId, parentHead, serialize);
  }

  /** The open batch's checks as last read at its version; undefined before the first reading. */
  checksReading(repoId: string): BatchChecksReading | undefined {
    const reading = this.readings.get(repoId);
    const record = this.record(repoId);
    const open = record.open;
    const trial = repairTrialOf(record);
    // An early run with a held batch's fix is read at its own commit (`repairSet.fixes[].trial`).
    return reading && (reading.head === open?.head || reading.head === trial?.head)
      ? reading
      : undefined;
  }
  /** The waiting line's latest practice snapshot for `repoId`, when it still matches the record. */
  practiceSnapshot = (repoId: string): BatchPracticeSnapshot | undefined =>
    this.practice.snapshot(repoId, this.record(repoId));

  /** Keeps a pass's reading of the open batch's checks, and says so only when it changed. */
  private read(repoId: string, head: string, items: readonly CheckItem[]): void {
    const failed = items.filter((item) => isRedCheckState(item.state));
    const running = items.filter((item) => item.state === "pending").length;
    const reading: BatchChecksReading = {
      head,
      at: this.options.now(),
      passed: items.length - failed.length - running,
      failed: failed.length,
      running,
      failedNames: failed.map((item) => item.name),
    };
    const before = this.readings.get(repoId);
    this.readings.set(repoId, reading);
    const { at: _at, ...now } = reading;
    if (before) {
      const { at: _then, ...then } = before;
      if (JSON.stringify(then) === JSON.stringify(now)) return;
    }
    this.options.checksRead?.(repoId);
  }

  record(repoId: string): BatchRecord {
    return this.options.repos.get(repoId)?.batch ?? EMPTY_BATCH_RECORD;
  }

  /**
   * What a change's own merge reads of its place; undefined when it has none at that version.
   * A loop's changes are named by key here, so every word built from it names them alike.
   */
  standing(repoId: string, taskId: string, head: string): Standing | undefined {
    const place = standing(this.record(repoId), taskId, head, (id) => !this.options.live(id));
    if (place?.state !== "waiting") return place;
    const name = (id: string) => this.options.name?.(id) ?? id;
    if (place.behind) {
      const { taskId: base, via } = place.behind;
      const wait = this.options.mergeWait?.(base);
      return {
        ...place,
        behind: {
          taskId: name(base),
          ...(via ? { via: via.map(name) } : {}),
          ...(wait ? { wait } : {}),
        },
      };
    }
    if (!place.loop) return place;
    const { path, returnsTo } = place.loop;
    return {
      ...place,
      loop: { path: path.map(name), ...(returnsTo ? { returnsTo: name(returnsTo) } : {}) },
    };
  }

  /** Every send-back of a task's change, at any version, oldest first. */
  sentBack(repoId: string, taskId: string): BatchSendBack[] {
    return sentBackOf(this.record(repoId), taskId);
  }

  /** A change's place as its batch check says it; undefined when it has none at that version. */
  status(repoId: string, taskId: string, head: string): BatchStatus | undefined {
    const place = this.standing(repoId, taskId, head);
    // No batch carries an outside pull request that merges alone, so it has no batch check.
    if (!place || (place.state === "left-out" && place.alone)) return undefined;
    // A loop of waits, or a task out of the line it waits behind, is why it cannot go, ahead
    // of a gap or a pause, which would hide it.
    if (place.state === "waiting" && (place.loop || place.behind)) return batchStatus(place);
    // In line while the project's batch gap runs: it says when the next batch starts.
    const record = this.record(repoId);
    const inLine = place.state === "waiting" && place.place === "line";
    // In line while the captain paused new batches, a batch open or not: no time, since none
    // forms until they say.
    if (inLine && record.paused) return { kind: "waiting", words: BATCH_STATUS_WORDS.paused };
    const next =
      inLine && !record.open
        ? nextBatchAt(record, this.options.repos.get(repoId)?.batchGap)
        : undefined;
    if (next !== undefined && next > this.options.now())
      return {
        kind: "waiting",
        words: BATCH_STATUS_WORDS.waitingUntil(formatTime(next, TIME_OF_DAY)),
      };
    const status = batchStatus(place);
    // Its batch is ready to merge and waits for a member's answer to the captain's newer words.
    const wait = record.open?.waits?.[0];
    return status.kind === "in-batch" && wait
      ? {
          ...status,
          words: BATCH_STATUS_WORDS.waitsFor(memberName(this.options, record, wait.taskId)),
        }
      : status;
  }

  /**
   * Put an approved change in line and start a pass. A change that carries a
   * repair's declaration of the held batch's fix is marked so, whichever came first.
   */
  async enqueue(repoId: string, change: BatchChange): Promise<void> {
    await this.write(repoId, (record) => {
      // Still a fix after its batch was closed and put back in line, until a batch merges or ends.
      const fix = declarationsOf(record, change).length > 0;
      const repo = this.options.repos.get(repoId);
      const approval = repo && this.options.rebuildApproval?.(change, repo);
      // A delayed enqueue must not replace a newer candidate while the batch pass held the writer.
      if (
        repo &&
        !fix &&
        record.rebuilds?.some((told) => told.taskId === change.taskId) &&
        this.options.rebuildApproval &&
        change.fork === undefined &&
        !approval
      )
        return record;
      const candidate = approval ? { ...change, approval: approval.id } : change;
      return enqueue(record, candidate);
    });
    void this.pass(repoId);
  }

  /**
   * A task's approval ended, or the task closed: its change leaves the line
   * and the batch. `only` names the change the ended approval covered, read
   * in the same write that withdraws it, so another change of the task in
   * its place stays.
   */
  async withdraw(
    repoId: string,
    taskId: string,
    only?: (place: LinePlace) => boolean,
  ): Promise<void> {
    let left: LinePlace | undefined;
    const changed = await this.write(repoId, (record) => {
      left = placeOf(record, taskId);
      if (only && (!left || !only(left))) {
        left = undefined;
        return record;
      }
      const next = withdraw(record, taskId);
      return JSON.stringify(next) === JSON.stringify(record) ? record : next;
    });
    if (left) this.options.leftLine?.(left);
    if (changed) void this.pass(repoId);
  }

  /**
   * A change's story was confirmed on its pushed branch at `head`, as a
   * story revised under a kept approval is. The version already waiting
   * keeps its place and takes the story's title and words, and the pull
   * request that carries it is described again from the story as it reads
   * now; any other version of the task leaves the line and the batch.
   */
  async revise(
    repoId: string,
    change: Omit<ConfirmedFix, "branch"> & Partial<Pick<ConfirmedFix, "branch">>,
    sameFiles?: (first: string, second: string) => boolean,
  ): Promise<{
    replacedPassedTrial?: { head: string; cause: "words" | "version"; version: string };
  }> {
    let member = false;
    const changed = await this.write(repoId, (record) => {
      const restored = [...record.line, ...(record.open?.members ?? [])].find(
        (entry) =>
          entry.taskId === change.taskId &&
          entry.branch === change.branch &&
          entry.head !== change.head &&
          declarationsOf(record, entry).length === 0 &&
          !entry.heldBase &&
          !!entry.approval &&
          record.rebuilds?.some(
            (told) =>
              told.taskId === entry.taskId &&
              told.head === entry.head &&
              told.restoredApproval === entry.approval,
          ),
      );
      const repo = this.options.repos.get(repoId);
      // A story confirmed by a rebuild already in flight does not supersede the restored approval.
      // The ordinary combine still checks what the branch publishes before carrying that approval.
      if (restored && repo && this.options.rebuildApproval?.(restored, repo)) return record;
      const next = reworded(record, change);
      member = Boolean(next.open?.members.some((entry) => entry.taskId === change.taskId));
      // A story can read differently under the same title and words.
      if (member) this.stories.described.delete(repoId);
      return JSON.stringify(next) === JSON.stringify(record) ? record : next;
    });
    // Check before kicking off `startTrial` whether this confirm will restart an already-passed
    // early run with the same files, sharing `trialStartTarget` so eligibility cannot drift.
    const { branch } = change;
    const target = branch
      ? trialStartTarget(this.trials, repoId, { ...change, branch })
      : undefined;
    const trial = target?.currentTrial;
    const replacedPassedTrial =
      target &&
      trial?.passed &&
      !trial.failed &&
      trial.task === change.taskId &&
      trialStands(target.record) &&
      (trial.version === change.head || Boolean(sameFiles?.(trial.version, change.head)))
        ? {
            head: trial.head,
            cause: (trial.version !== change.head ? "version" : "words") as "words" | "version",
            version: trial.version,
          }
        : undefined;
    // A held batch's declared fix starts the batch's own checks with it (`startTrial`).
    if (branch)
      void this.serial(repoId, () => startTrial(this.trials, repoId, { ...change, branch })).catch(
        (caught: unknown) => console.warn(`[batches] ${repoId}: ${gitFailure(caught)}`),
      );
    if (changed || member) void this.pass(repoId);
    return replacedPassedTrial ? { replacedPassedTrial } : {};
  }

  /** What an early run with a held batch's fix reaches of this owner (`TrialOwner`). */
  private get trials(): TrialOwner {
    return {
      options: this.options,
      record: (repoId) => this.record(repoId),
      save: (repoId, record) => this.save(repoId, record),
      recombine: (repo, record, join) => this.recombine(repo, record, join),
      follow: (repo, record) => this.follow(repo, record),
      pushedHead: (forge, branch) => this.pushedHead(forge, branch),
      read: (repoId, head, items) => this.read(repoId, head, items),
      label: (repo, open) => this.label(repo, open),
      atBatchAddress: (repo, open) => this.atBatchAddress(repo, open),
      stillAt: (repo) => this.stillAt(repo),
      generated: (repo, branch, head, pushed) => this.writeGenerated(repo, branch, head, pushed),
      describe: async (repo, open, forge) => {
        if (this.stories.described.get(repo.id) !== trialMark(open.head))
          await this.stories.describe(repo, open, forge, true);
      },
      notStarted: this.trialsNotStarted,
    };
  }

  private get heldAnswers(): HeldAnswersOwner {
    return {
      repo: (repoId) => this.options.repos.get(repoId),
      record: (repoId) => this.record(repoId),
      save: (repoId, record) => this.save(repoId, record),
      write: (repoId, change) => this.write(repoId, change),
      serial: (repoId, run) => this.serial(repoId, run),
      pass: (repoId) => this.pass(repoId),
      forgeFor: (repo) => this.options.forgeFor(repo),
      now: () => this.options.now(),
      stillAt: (repo) => this.stillAt(repo),
      atBatchAddress: (repo, open) => this.atBatchAddress(repo, open),
      pushedHead: (forge, branch) => this.pushedHead(forge, branch),
      push: this.options.push ?? pushBatch,
      label: (repo, open) => this.label(repo, open),
      approvedFixInLine: (repo, record) => approvedFixInLine(this.options, repo, record),
      follow: (repo, record) => this.follow(repo, record),
      replaceWaited: (repo, record) => this.merges.replaceWaited(repo, record),
      recombine: (repo, record, join) => this.recombine(repo, record, join),
      clashesEnded: (repoId) => this.clashesEnded(repoId),
      note: (fact) => this.options.note(fact),
      taskNote: (taskId, text) => this.options.taskNote(taskId, text),
      sentBack: (change, sent, earlier) => this.options.sentBack(change, sent, earlier),
      settle: (taskIds) => this.options.settle(taskIds),
      ...(this.options.repairRefused ? { repairRefused: this.options.repairRefused } : {}),
    };
  }

  /**
   * A repair declares its own change the held batch's fix: approved, it joins that batch's held
   * changes alone and ends the hold; the changes waiting in line form the next batch. One already
   * waiting in line is marked now and joins on this pass; one approved later, as it goes in line
   * (`at`: its commit as declared). Refused in words when no batch is held, or not at the version
   * its task read.
   */
  async declareFix(
    repoId: string,
    taskId: string,
    at?: string,
    held?: string,
  ): Promise<string | undefined> {
    return declareFixAnswer(this.heldAnswers, repoId, taskId, at, held);
  }

  /**
   * Withdraw a repair's own fix declaration (`batch.fix` false). If its early run
   * still sits on the batch's branch, puts the held version back there. Refused in
   * words when this task has no declared fix on the held batch.
   */
  async withdrawFix(repoId: string, taskId: string): Promise<string | undefined> {
    return withdrawFixAnswer(this.heldAnswers, repoId, taskId);
  }

  /**
   * The task repairing the project's held batch (`OpenBatch.repair`): the
   * one the first mate started with the `repairs_batch` mark, or one whose
   * batch declaration answered the hold. It stays recorded while that task
   * is open and the batch is, and the Batches panel and Settings name it.
   * Refused in words when no batch of this project is held.
   */
  async markRepair(repoId: string, taskId: string): Promise<string | undefined> {
    return markRepairAnswer(this.heldAnswers, repoId, taskId);
  }

  /**
   * A repair judged that the held batch's version `head` passed on a rerun
   * of its failed checks: those checks are answered at that version, and the
   * batch merges once every other check passed, before any declared fix,
   * which goes to the next batch; `fix` declares the repair's own change
   * that fix in the same write. Refused, by why, when the batch is not
   * held for its checks at that version, or when it waits for a fix after a
   * send-back, since its version still carries the changes sent back.
   */
  async declarePassed(
    repoId: string,
    head: string,
    /** The repair's own task, when it declares its change the fix in the same answer. */
    fix?: string,
    /** The task that declared it, recorded as the hold's repair (`OpenBatch.repair`). */
    by?: string,
    /** The commit `fix` had committed as it declared it (`repairSet.fixes[].boundCommit`). */
    at?: string,
  ): Promise<BatchPassedRefusal | undefined> {
    return declarePassedAnswer(this.heldAnswers, repoId, head, fix, by, at);
  }

  /**
   * A by-hand answer to a held batch, or Try again on a batch waiting on a
   * merge its host still reads as running (`mergeWait`), from Settings, the
   * Batches panel, the first mate or a repair.
   */
  async answer(
    repoId: string,
    answer: BatchAnswer,
    fix?: string | { withdraw: string },
    /** A repair's own task, when its declaration sent changes back: recorded as the hold's repair. */
    by?: string,
    at?: string,
  ): Promise<string | undefined> {
    const refused = await answerHeldBatch(this.heldAnswers, repoId, answer, fix, by, at);
    return refused === undefined || typeof refused === "string" ? refused : englishOf(refused);
  }

  /** The same answer for Settings, where a refusal fails the request with its words, in the captain's language where it has them. */
  async answerOrThrow(repoId: string, answer: BatchAnswer): Promise<{ ok: true }> {
    const refused = await answerHeldBatch(this.heldAnswers, repoId, answer);
    if (refused)
      throw new Error(
        typeof refused === "string" ? refused : (wordSaid(refused) ?? englishOf(refused)),
      );
    return { ok: true };
  }

  /**
   * The captain's control of a project's batches (docs/forge.md, "Batch controls"), from the
   * Batches panel or the first mate. Start now forms the next batch at once from the whole
   * line, whatever the gap or a pause, and the gap counts from it. Pause holds new batches
   * past the gap until Resume or Start now; Resume lets the next pass form one once the gap
   * passed. Stop closes the open batch's pull request at the version it names, reads it
   * back, deletes its branch and puts its changes back at the front of the line with their
   * approvals, and pauses new batches. A held batch is answered by its repair or Try again,
   * never stopped, and a batch in the host's merge queue or whose merge was sent is past
   * stopping. Answers the refusal, worded where it is shown, or nothing.
   */
  async control(repoId: string, control: BatchControl): Promise<Said | undefined> {
    let settled: string[] = [];
    let stopped: { repo: RepoView; open: OpenBatch } | undefined;
    const refused = await this.serial(repoId, async (): Promise<Said | undefined> => {
      const repo = this.options.repos.get(repoId);
      const record = this.record(repoId);
      if (!repo) return BATCH_WORDS.controlNotBatched(repoId);
      if (control.control === "stop") {
        const open = record.open;
        if (!open || open.head !== control.head || !this.atBatchAddress(repo, open))
          return BATCH_WORDS.stopEnded;
        const label = this.label(repo, open);
        if (open.hold) return BATCH_WORDS.stopHeld(label);
        if (open.queued === open.head) return BATCH_WORDS.stopQueued(label);
        if (open.unconfirmed) return BATCH_WORDS.stopUnconfirmed(label);
        if (open.number === undefined) return BATCH_WORDS.stopOpening;
        const closed = await this.merges
          .closeAndReadBack(repo, record, (at) => reopened(record, at, true))
          .catch((caught: unknown) => {
            // The close may have gone through though its reading failed, and a later pass takes
            // a closed pull request back into the line, so the pause the captain asked for is
            // saved now: no new batch forms from it whatever that reading finds.
            console.warn("[batches] could not read a stopped batch back:", caught);
            this.save(repoId, pausedAt(this.record(repoId), this.options.now()));
            settled = record.line.map((change) => change.taskId);
            return "unread" as const;
          });
        if (closed === "unread") return BATCH_WORDS.stopUnread(label);
        if (closed === "ended") return BATCH_WORDS.stopEnded;
        if (closed === "still-open") return BATCH_WORDS.stopStillOpen(label);
        settled = [...open.members, ...record.line].map((change) => change.taskId);
        stopped = { repo, open };
        return undefined;
      }
      if (repo.delivery !== "queue-pr") return BATCH_WORDS.controlNotBatched(repo.name);
      if (control.control === "pause") {
        this.save(repoId, pausedAt(record, this.options.now()));
        settled = record.line.map((change) => change.taskId);
        return undefined;
      }
      if (control.control === "resume") {
        this.save(repoId, resumed(record));
        settled = record.line.map((change) => change.taskId);
        return undefined;
      }
      if (record.open)
        return BATCH_WORDS.startOpen(
          repo.name,
          this.label(repo, record.open),
          record.paused !== undefined,
        );
      // The whole line, as a pass forms it once the gap passed, never only part of it.
      if (carried(record, "none", (taskId) => !this.options.live(taskId)).length === 0)
        return BATCH_WORDS.startEmpty(repo.name);
      const formed = await this.recombine(repo, this.save(repoId, resumed(record)), "none");
      this.clashesEnded(repoId);
      if (!formed.open) settled = record.line.map((change) => change.taskId);
      return undefined;
    });
    if (settled.length) this.options.settle(settled);
    if (stopped) await this.cancelChecks(stopped.repo, stopped.open);
    if (!refused && control.control === "resume") void this.pass(repoId);
    return refused;
  }

  /**
   * Cancel the runs still going at a stopped batch's version, once its pull request read
   * closed: they can no longer merge anything. Outside the project's turn, since nothing
   * here changes its record; a refusal is one Activity line and the stop stands.
   */
  private async cancelChecks(repo: RepoView, open: OpenBatch): Promise<void> {
    const forge = this.options.forgeFor(repo);
    if (!forge.cancelChecks) return;
    try {
      await forge.cancelChecks({
        number: open.number,
        branch: open.branch,
        headSha: open.head,
        url: open.url ?? null,
      });
    } catch (caught) {
      this.options.note(
        BATCH_WORDS.checksNotCancelled(
          repo.name,
          this.label(repo, open),
          caught instanceof Error ? caught.message : String(caught),
        ),
      );
    }
  }

  /** The same control for a request, where a refusal fails it with its words in the captain's language. */
  async controlOrThrow(repoId: string, control: BatchControl): Promise<{ ok: true }> {
    const refused = await this.control(repoId, control);
    if (refused) throw new Error(wordSaid(refused) ?? englishOf(refused));
    return { ok: true };
  }

  /** Every project with a line, a batch or receipts takes one pass. */
  async sweep(): Promise<void> {
    await Promise.all(
      this.options.repos
        .list()
        .filter((repo) => repo.batch !== undefined)
        .map((repo) => this.pass(repo.id)),
    );
  }

  /** One step of a project's line and batch, from what the host reads now. */
  pass(repoId: string): Promise<void> {
    return this.serial(repoId, () => this.step(repoId)).catch((caught: unknown) => {
      // A sign-in, the network or a busy host: the next pass reads again.
      if (!isSignInForgeFailure(caught) && !isTransientForgeFailure(caught))
        console.warn(
          `[batches] ${repoId}: ${caught instanceof ForgeError ? caught.message : gitFailure(caught)}`,
        );
    });
  }

  /**
   * One change to a project's record, in turn with its passes. A pass
   * carries the record it read through its work where the project lives
   * and saves what it derived, so a change written beside a running pass
   * would be lost at that save: every writer takes its turn instead.
   * Answers whether the record changed.
   */
  private write(repoId: string, change: (record: BatchRecord) => BatchRecord): Promise<boolean> {
    return this.serial(repoId, async () => {
      const record = this.record(repoId);
      const next = change(record);
      if (next === record) return false;
      this.save(repoId, next);
      return true;
    });
  }

  private async serial<T>(repoId: string, run: () => Promise<T>): Promise<T> {
    const prior = this.passes.get(repoId) ?? Promise.resolve();
    const next = prior.catch(() => {}).then(run);
    const settled = next.then(
      () => {},
      () => {},
    );
    this.passes.set(repoId, settled);
    try {
      return await next;
    } finally {
      if (this.passes.get(repoId) === settled) this.passes.delete(repoId);
    }
  }

  private async step(repoId: string): Promise<void> {
    const repo = this.options.repos.get(repoId);
    if (!repo) return;
    let record = this.record(repoId);
    const former = record.open;
    if (former && !this.atBatchAddress(repo, former)) {
      const { open: _former, formed: _formed, ...withoutOpen } = record;
      const next = unfixed(withoutOpen, repairFixesOf(record));
      record = this.save(repoId, next);
      const reason =
        "the batch belongs to a former or unverified project address; confirm the change at the approved address and request fresh approval";
      for (const member of former.members) {
        this.options.taskNote(member.taskId, BATCH_WORDS.sentBackTask(reason));
        this.options.addressMoved(member, reason);
      }
    }
    const before = record;
    record = pruned(record, this.options.live);
    if (record.open?.hold && record.repairSet?.awaits === "" && before.repairSet?.awaits)
      this.options.note(BATCH_WORDS.fixClosed(repo.name, this.label(repo, record.open)));
    record = this.withCurrentApprovals(repo, record);
    this.save(repoId, record);
    // Only a line with an ordinary change and a batch version to build on waits on git here.
    if (
      ((record.open?.members.length && !record.open.hold) || record.rebuilds?.length) &&
      record.line.some(
        (entry) =>
          !entry.onBatch &&
          declarationsOf(record, entry).length === 0 &&
          !untoldStack(record, entry),
      )
    )
      record = await this.rebuilds.markRebuilt(repo, record);
    if (record.open) record = await this.follow(repo, record);
    if (record.rebuilds?.some((told) => told.merged))
      record = await this.rebuilds.wakeStanding(repo, this.options.forgeFor(repo));
    if (forms(record, repo.batchGap, this.options.now()))
      record = await this.recombine(repo, record, "none");
    await this.rebuilds.reconcileExcluded(repo);
    await this.rebuilds.tryLine(repo);
    this.clashesEnded(repoId);
    if (this.options.practice) await this.practice.run(repo);
  }

  /** A kept approval covers a version only at its approved repository. */
  private withCurrentApprovals(repo: RepoView, record: BatchRecord): BatchRecord {
    return reconcileCurrentApprovals(
      {
        ...this.heldAnswers,
        approved: this.options.approved,
        ...(this.options.leftLine ? { leftLine: this.options.leftLine } : {}),
        addressMoved: this.options.addressMoved,
      },
      repo,
      record,
    );
  }

  /**
   * A change left out only for a clash with a change ahead of it hears once
   * when that clash ends: the change ahead merged, so the left-out one can
   * be brought up to date now, or it left, so the same version goes back
   * in line. Its kept merge runs again and reads which.
   */
  private clashesEnded(repoId: string): void {
    const before = this.record(repoId);
    const repo = this.options.repos.get(repoId);
    const { record, ended } = clashesEnded(
      before,
      LEFT_OUT_WORDS.conflict,
      (entry) => !!repo && this.rebuilds.awaitingReconciliation(repo, before, entry),
    );
    if (ended.length === 0) return;
    this.save(repoId, record);
    for (const entry of ended) {
      // Its crewmate was told to rebuild on the batch that merged, and that rebuild stands.
      if (entry.how === "merged" && entry.rebuilt) continue;
      this.options.taskNote(
        entry.taskId,
        entry.how === "merged" ? BATCH_WORDS.clashMerged : BATCH_WORDS.clashLeft,
      );
      // A version already told to bring it up to date with the default branch hears that once.
      if (entry.how === "merged" && !entry.mainTold) this.options.clashMerged?.(entry);
    }
    // One whose rebuild stands since that batch merged keeps waiting for its rebuilt version.
    const read = ended.filter((entry) => !(entry.how === "merged" && entry.rebuilt));
    if (read.length) this.options.settle(read.map((entry) => entry.taskId));
  }

  private stillAt(repo: RepoView): boolean {
    return this.options.repos.get(repo.id)?.origin === repo.origin;
  }

  /** Never reuse a batch number or branch in another repository. */
  private atBatchAddress(repo: RepoView, open: OpenBatch): boolean {
    const current = this.options.repos.get(repo.id);
    return (
      !!current &&
      current.origin === repo.origin &&
      (open.origin !== undefined
        ? open.origin === current.origin
        : !!open.url && requestLinkAtRepo(current, open.url))
    );
  }

  /** The open batch, from the host's reading of its pull request and checks. */
  private async follow(repo: RepoView, record: BatchRecord): Promise<BatchRecord> {
    const forge = this.options.forgeFor(repo);
    let open = record.open as OpenBatch;
    if (!this.atBatchAddress(repo, open)) return record;
    // A merge that may still finish takes whatever the branch holds then (`settleUnconfirmed`).
    const sent = open.unconfirmed?.head === open.head;
    // Every member left: the line takes the batch's branch and pull request, or it ends,
    // unless the batch waits for its repair's fix, which it takes the same way once approved.
    // While the captain paused new batches the line keeps waiting and the batch ends.
    if (
      open.members.length === 0 &&
      !sent &&
      !(open.hold && record.repairSet?.awaits !== undefined)
    )
      return record.line.length && !record.paused
        ? this.recombine(repo, record, "line")
        : this.merges.abandon(repo, record, forge);
    if (open.number === undefined) {
      // A crash between the push and the pull request's confirmation: read before writing.
      // A wait between finding that pull request and recording it lets a second pass adopt it again.
      const found = await forge.changeFor(open.branch);
      const opened = found
        ? undefined
        : await this.stories.openRequest(
            open,
            forge,
            await resolvedWorkBranch(repo.workingBranch, () => forge.defaultBranch()),
          );
      const change = found ?? (opened as { change: ForgeChange }).change;
      if (change.number === undefined) return record;
      open = {
        ...open,
        number: change.number,
        url: forge.url(change),
        pushed: this.options.now(),
      };
      record = this.save(repo.id, { ...record, open });
      this.options.note(BATCH_WORDS.formed(repo.name, this.label(repo, open), open.members.length));
      // A pull request this pass opened carries the batch's words as sent, and the stories
      // past its description follow in comments.
      if (opened && (await this.stories.continueIn(forge, change.number, opened.comments, true)))
        this.stories.wrote(repo, open, opened.missing);
    }
    if (!forge.pull) return record;
    const pull = await forge.pull(open.number as number);
    if (
      !this.atBatchAddress(repo, open) ||
      pull.number !== open.number ||
      (pull.branch && pull.branch !== open.branch)
    )
      return record;
    if (pull.merged) {
      // Merged by hand where the project lives at the early run's commit: it carried the fix.
      const ran = mergedAtTrial(record, pull.headSha);
      if (ran)
        return this.merges.finish(
          repo,
          this.save(repo.id, ran),
          forge,
          pull.mergedSha,
          pull.headSha,
        );
      return this.merges.finish(repo, record, forge, pull.mergedSha, pull.headSha);
    }
    // A sent write under delivery verification cannot be undone by a lagging readback.
    if (sent && open.unconfirmed?.result) return record;
    if (pull.state === "closed") {
      // Closed where the project lives without a merge: the changes go back in line.
      await forge.deleteBranch?.(open.branch).catch(() => {});
      const saved = this.save(repo.id, reopened(record, this.options.now()));
      this.rebuilds.settleTold(saved, open.branch);
      return saved;
    }
    // A comment reading that fails is read again on a later pass; the batch goes on.
    await this.options.comments?.({ repo, open, pull, forge }).catch((caught: unknown) => {
      console.warn("[batches] could not read the batch's comments:", caught);
    });
    // An early run with the held batch's fix decides first, while it still answers the batch.
    if (repairTrialOf(record)) {
      const tried = await followTrial(this.trials, repo, record, forge, pull);
      if (tried) return tried;
      record = this.record(repo.id);
      open = record.open as OpenBatch;
    }
    // A held batch whose repair sent changes back beside its own fix waits for that fix,
    // so it is combined once, with the fix, and never merges what was sent back meanwhile.
    if (open.hold && record.repairSet?.awaits !== undefined) {
      if (awaitedJoins(record)) return this.recombine(repo, record, "fixes");
      // Its checks are still read while it waits, so the panel's "a check still runs" stays
      // true only while one does, and a restart's unread checks end at this pass.
      if (pull.headSha === open.head) {
        const checks = await forge.checks({
          number: pull.number,
          url: open.url ?? null,
          branch: open.branch,
          headSha: open.head,
          title: pull.title ?? this.stories.title(open.members),
        });
        this.read(repo.id, open.head, checks.items);
      }
      return record;
    }
    if (sent) return this.merges.settleUnconfirmed(repo, record, forge, open);
    if (open.stale) return this.recombine(repo, record, "none");
    if (pull.headSha !== open.head) {
      // A pull request can trail its branch for a moment after a push: the
      // next pass reads on. A branch that itself is elsewhere carries a
      // version this record never kept (a push whose record was lost, or a
      // commit that is no approved change), so the batch is combined again
      // over what the host holds now.
      const pushed = await this.pushedHead(forge, open.branch);
      if (pushed === open.head) return record;
      // The project's own checks may add one commit of generated files on top: it stands
      // as the batch's version, and the checks run on it (docs/forge.md, "A generated commit").
      const taken = pushed ? await this.takeGenerated(repo, record, pushed) : undefined;
      if (taken) return taken;
      return this.recombine(repo, record, "none", pushed);
    }
    if (open.queued === open.head && forge.inHostQueue) {
      // The host's own merge queue took this version: it is read there, never sent again.
      if (await forge.inHostQueue(open.number as number)) return record;
      // The host may have merged or closed it between the two reads.
      const after = await forge.pull(open.number as number);
      if (after.merged)
        return after.number === open.number &&
          after.headSha === open.head &&
          (!after.branch || after.branch === open.branch)
          ? this.merges.finish(repo, record, forge, after.mergedSha, after.headSha)
          : record;
      if (after.state !== "open") return record;
      // Removed without a merge: held with the host's verdict until a person answers.
      const { queued: _queued, ...left } = open;
      const detail = BATCH_WORDS.removed(forge.place ?? BATCH_WORDS.host);
      const held = hold(
        { ...record, open: left },
        { at: this.options.now(), head: open.head, reason: "merge-way", checks: [], detail },
      );
      this.save(repo.id, held.record);
      if (held.fresh)
        this.options.note(BATCH_WORDS.removedHeld(repo.name, this.label(repo, open), forge.place));
      return held.record;
    }
    // A held batch's approved fix joins it alone; the changes waiting in line form the next
    // batch. A batch held for its checks reads them first: a version that passes on a rerun
    // merges as it is, and the fix goes to the next batch.
    if (fixWaits(record) && open.hold?.reason !== "checks")
      return this.recombine(repo, record, "fixes");
    if (this.stories.described.get(repo.id) !== open.head)
      await this.stories.describe(repo, open, forge);
    const change: ForgeChange = {
      number: pull.number,
      url: open.url ?? null,
      branch: open.branch,
      headSha: open.head,
      title: pull.title ?? this.stories.title(open.members),
    };
    const checks = await forge.checks(change);
    // A check that ran on the batch pull request ends the project's record
    // that it runs none, as on a change's own pull request.
    const [ran] = repo.noChecks ? checksThatRan(checks.items) : [];
    if (ran)
      this.options.repos.endNoChecks(repo.id, { check: ran.name, change: forge.label(change) });
    // Every check passed or skipped is green. A reading where no check ran - none at
    // all, or only skipped ones - is green only on a host with no checks, or in a
    // project recorded as running none a minute after this version's push; a member's
    // declaration covers its own branch, never the batch pull request's checks
    // (`batchRunsNoChecks`). The failed checks the repair judged passed on a rerun are
    // answered at this version; any other check, one that fails later included, still
    // counts.
    const answered =
      record.repairSet?.passed?.head === open.head ? record.repairSet.passed.checks : [];
    // A workflow the project's last finished batch ran, missing from this version's reading,
    // holds it pending for a while after its push (docs/forge.md, "A batch's own workflows").
    const items = awaitingWorkflows(
      checks.items.map((item) =>
        isRedCheckState(item.state) && answered.includes(item.name)
          ? { ...item, state: "success" as const }
          : item,
      ),
      record.workflows,
      open.pushed ?? open.since,
      this.options.now(),
    );
    const workflows = workflowsRan(checks, items);
    if (workflows && JSON.stringify(workflows) !== JSON.stringify(record.workflows))
      record = this.save(repo.id, { ...record, workflows });
    const summary = checkSnapshotSummary({
      headSha: open.head,
      items,
      ...(checks.complete !== undefined ? { complete: checks.complete } : {}),
      ...(checks.problem ? { problem: checks.problem } : {}),
      absenceDeclared: batchRunsNoChecks({
        hostHasChecks: forge.hasChecks,
        projectRecord: this.options.repos.get(repo.id)?.noChecks !== undefined,
        pushed: open.pushed ?? this.options.now(),
        now: this.options.now(),
      }),
    });
    const failed = items.filter((item) => isRedCheckState(item.state));
    this.read(repo.id, open.head, items);
    if (summary.overall === "pending" && noneStartedOn(checks))
      record = this.noneStarted(repo, record);
    if (summary.overall === "red") {
      const never = notRun(checks);
      const held = hold(record, {
        at: this.options.now(),
        head: open.head,
        reason: "checks",
        checks: failed.map((item) => item.name),
        ...(never ? { notRun: never } : {}),
      });
      // Failed again with its approved fix waiting: the fix joins now, and no repair is woken.
      if (fixWaits(held.record))
        return this.recombine(repo, this.save(repo.id, held.record), "fixes");
      if (held.fresh) this.heldNow(repo, this.save(repo.id, held.record));
      else if (held.record !== record) this.save(repo.id, held.record);
      return held.record;
    }
    // Never release a checks hold on a declared pass or green rerun while a held
    // member's approval ended or a joined fix holds an active combine refusal.
    if (open.hold) {
      if (open.hold.reason === "checks") {
        const checked = this.withCurrentApprovals(repo, record);
        if (checked !== record) record = this.save(repo.id, checked);
      }
      if (hasMemberRefusal(record, "approval") || hasJoinedFixRefusal(record)) return record;
    }
    // Checks that run again end a hold of failed checks: the repair judged a flake.
    if (open.hold?.reason === "checks") record = this.save(repo.id, release(record));
    if (summary.overall === "pending") return record;
    // The host's own reading of a moved default branch, with no rule of the app's.
    if (pull.readiness === "behind" || pull.readiness === "conflict")
      return this.recombine(repo, record, "none");
    // A merge the host refused at this version is never sent again: Try again makes a new one.
    if (open.hold?.reason === "merge-way" && open.hold.head === open.head && open.hold.detail)
      return record;
    // A rule of the default branch holds it, such as a required review or
    // signed commits: nothing is sent, and the batch says so once.
    if (pull.readiness === "blocked") {
      const held = hold(record, {
        at: this.options.now(),
        head: open.head,
        reason: "rules",
        checks: [],
      });
      if (held.fresh) {
        this.save(repo.id, held.record);
        this.options.note(BATCH_WORDS.blocked(repo.name, this.label(repo, open), forge.place));
      }
      return held.record;
    }
    // The host lets it through again: a hold of its rules ends by itself.
    if (open.hold?.reason === "rules") record = this.save(repo.id, release(record));
    if (pull.readiness !== "clean") return record;
    return this.merges.merge(repo, record, forge, change);
  }

  /**
   * The open batch's version read with no check started and nothing counting that as no
   * checks. A batch saved before its push time was kept takes this reading's time, so it
   * waits its minute too; two hours after the push, the owner hears it (`noneStarted`).
   */
  private noneStarted(repo: RepoView, record: BatchRecord): BatchRecord {
    const open = record.open as OpenBatch;
    const now = this.options.now();
    if (open.pushed === undefined)
      return this.save(repo.id, { ...record, open: { ...open, pushed: now } });
    const waitedMs = now - open.pushed;
    if (waitedMs >= BATCH_NO_CHECKS_WAKE_MS) this.options.noneStarted?.({ repo, open, waitedMs });
    return record;
  }

  /**
   * Combine onto the freshly fetched default branch and push the batch
   * branch: a new batch from the whole line, or the open batch again, alone,
   * with its approved fixes (`carried`'s `fixes`), or with the line behind it.
   * A declared fix that did not join stays declared, so it joins once approved
   * or once the batch holds again.
   */
  private async recombine(
    repo: RepoView,
    record: BatchRecord,
    join: "none" | "fixes" | "line" | "retry",
    /** The batch branch's version as the host holds it now, where that is not the recorded one. */
    pushed?: string,
  ): Promise<BatchRecord> {
    const forge = this.options.forgeFor(repo);
    if (record.open && !this.atBatchAddress(repo, record.open)) return record;
    const current = this.withCurrentApprovals(repo, record);
    if (current !== record) record = this.save(repo.id, current);
    const wasHeld = Boolean(record.open?.hold);
    const everHeld = Boolean(
      record.open && (record.open.hold !== undefined || record.open.holds !== undefined),
    );
    // Stop rule (INF-5323): a held batch with an unapproved member pushes nothing even on retry;
    // an automatic pass also stops on a combine refusal (member or joined fix) so it does not spin.
    if (
      wasHeld &&
      (hasMemberRefusal(record, "approval") ||
        (join !== "retry" && (hasMemberRefusal(record, "combine") || hasJoinedFixRefusal(record))))
    )
      return record;
    // A change waits for its base while that task is live; once it closed, merged or not, the combine decides.
    const changes = carried(
      record,
      join === "retry" ? "fixes" : join,
      (taskId) => !this.options.live(taskId),
    );
    if (changes.length === 0)
      return record.open ? this.merges.abandon(repo, record, forge) : record;
    const at = this.options.now();
    const held = heldVersions(record);
    const fixTasks = new Set(
      changes
        .filter((change) => declarationsOf(record, change).length > 0)
        .map((change) => change.taskId),
    );
    const retry = join === "retry" ? record.open : undefined;
    const retryHead = retry ? ((await this.moved(forge, retry)) ?? retry.head) : undefined;
    const result = await (this.options.combine ?? combineChanges)({
      ...(await batchCombineInput(this.options, repo, record)),
      changes,
      ...(fixTasks.size ? { fixTasks } : {}),
      at,
      ...(retry && retryHead ? { excludeHeads: [retry.head, retryHead, ...held] } : {}),
    });
    // Stop rule (INF-5323): a combine of a held batch that cannot carry a held member,
    // or a combine of a batch that is or was held that cannot carry a declared fix, pushes nothing,
    // holds the batch at its version, records the refusal and wakes once.
    if ((wasHeld || (everHeld && fixTasks.size > 0)) && record.open) {
      const stopped = recordHeldRefusals(
        this.heldAnswers,
        repo,
        record.open,
        result,
        fixTasks,
        at,
        wasHeld,
      );
      if (stopped) return stopped;
    }
    const branch =
      record.open?.branch ??
      (
        this.options.branchName ?? (() => `${BATCH_BRANCH_PREFIX}${randomBytes(4).toString("hex")}`)
      )();
    // A push whose record was lost moved the branch: every combine, the automatic ones
    // and Try again or a send-back alike, goes over what the host holds.
    const expected = !result.members.length
      ? null
      : (pushed ??
        retryHead ??
        (record.open ? ((await this.moved(forge, record.open)) ?? record.open.head) : null));
    // The project may have moved during any read above: nothing goes to a former address.
    if (!(await stackReady(this.options, repo, result.members)) || !this.stillAt(repo))
      return this.record(repo.id);
    // The base this combine verified for a declared fix is kept before the push, which may
    // never come back: it joins the saved record alone, whose hold and version stay as they were.
    const basedRecord = this.save(repo.id, withBases(this.record(repo.id), result));
    if (result.members.length)
      await (this.options.push ?? pushBatch)({
        repoDir: repo.path,
        branch,
        ...(repo.origin ? { remote: repo.origin } : {}),
        head: result.head,
        expected,
      });
    // Moved while the push ran: its result belongs to the former address, not the project now.
    if (!this.stillAt(repo)) return record;
    // A declared fix stays declared once it joins, until a batch merges with it or its task
    // closes. Its base is the one kept above, where the batch still said which fix it awaited.
    const withVerified = basedRecord.repairSet
      ? { ...record, repairSet: basedRecord.repairSet }
      : record;
    let next = this.save(
      repo.id,
      combined(release(withVerified), result, {
        branch,
        at,
        pushed: this.options.now(),
        origin: repo.origin,
      }),
    );
    for (const left of result.leftOut) {
      if (left.stackMain) {
        this.practice.tellStackMain(repo, left.change, left.reason, left.stackMain);
        continue;
      }
      // A clash while a batch stays open is answered now: its crewmate rebuilds on that batch.
      if (left.clash && next.open && this.options.rebuild) {
        this.rebuilds.tellRebuild(repo.id, left.change, left.reason);
        continue;
      }
      this.options.taskNote(
        left.change.taskId,
        (left.ahead ? BATCH_WORDS.leftOutAhead : BATCH_WORDS.leftOut)(left.reason),
      );
    }
    next = this.record(repo.id);
    // A new batch formed without a change held behind a task out of the line: its task's
    // record says so once for each such batch, naming that task.
    if (!record.open && next.open)
      for (const change of next.line) {
        const place = this.standing(repo.id, change.taskId, change.head);
        if (place?.state === "waiting" && place.behind)
          this.options.taskNote(
            change.taskId,
            BATCH_WORDS.formedWithout(behindNoteWords(place.behind)),
          );
      }
    if (result.leftOut.length)
      this.options.settle(result.leftOut.map((left) => left.change.taskId));
    if (!next.open) {
      // Nothing combined: an open batch has nothing left to carry.
      if (record.open)
        next = await this.merges.abandon(
          repo,
          { ...next, open: { ...record.open, members: [] } },
          forge,
        );
      return next;
    }
    return this.follow(repo, next);
  }

  /**
   * The batch branch's version where the project lives when a push whose
   * record was lost moved it from the recorded one, so a combine pushes over
   * what the host holds instead of failing its lease on every pass; undefined
   * when it is where the record says.
   */
  private async moved(forge: Forge, open: OpenBatch): Promise<string | undefined> {
    const pushed = await this.pushedHead(forge, open.branch);
    return pushed === open.head ? undefined : pushed;
  }

  /**
   * The project's own checks pushed one commit on top of the batch that
   * changes only files the project marks generated (`generatedOnTop`): the
   * app writes it again on the batch's version and pushes it over theirs,
   * so the host starts every check on it, as a push by the checks cannot,
   * and it stands as the batch's version. Taken once per combine, and never
   * on a held batch; undefined when `pushed` is no such commit.
   */
  private async takeGenerated(
    repo: RepoView,
    record: BatchRecord,
    pushed: string,
  ): Promise<BatchRecord | undefined> {
    const open = record.open as OpenBatch;
    if (open.generated !== undefined || open.hold) return undefined;
    const written = await this.writeGenerated(repo, open.branch, open.head, pushed);
    if (written === null) return record;
    if (!written) return undefined;
    const rs = record.repairSet;
    const nextRs = rs ? (({ passed: _passed, ...rest }) => rest)(rs) : undefined;
    return this.save(repo.id, {
      ...record,
      ...(nextRs ? { repairSet: nextRs } : {}),
      open: { ...open, head: written, generated: written, pushed: this.options.now() },
      regenerated: this.options.now(),
    });
  }

  /**
   * The generated commit `pushed` written again on `head` and pushed over it to `branch`
   * (`takeGenerated`, and the early run's in `followTrial`); undefined when `pushed` is no
   * such commit, null when the project moved meanwhile, so nothing goes to a former address.
   */
  private async writeGenerated(
    repo: RepoView,
    branch: string,
    head: string,
    pushed: string,
  ): Promise<string | null | undefined> {
    const written = await (this.options.generated ?? generatedOnTop)({
      repoDir: repo.path,
      branch,
      head,
      pushed,
      at: this.options.now(),
      ...(repo.origin ? { remote: repo.origin } : {}),
    });
    if (!written) return undefined;
    if (!this.stillAt(repo)) return null;
    await (this.options.push ?? pushBatch)({
      repoDir: repo.path,
      branch,
      ...(repo.origin ? { remote: repo.origin } : {}),
      head: written,
      expected: pushed,
    });
    return this.stillAt(repo) ? written : null;
  }

  /** The batch branch's version where the project lives; undefined when it is not there. */
  private async pushedHead(forge: Forge, branch: string): Promise<string | undefined> {
    if (!forge.branchHead) return undefined;
    try {
      return await forge.branchHead(branch);
    } catch (caught) {
      // The host's refusal is its answer for a branch that is gone.
      if (caught instanceof ForgeError && caught.failure === "refused") return undefined;
      throw caught;
    }
  }

  /** Read a project's allowed merges where it lives and keep them, for the choice in Settings. */
  async readWays(repoId: string): Promise<MergeWays | undefined> {
    const repo = this.options.repos.get(repoId);
    const forge = repo ? this.options.forgeFor(repo) : undefined;
    if (!forge?.mergeWays) return undefined;
    const ways = await forge.mergeWays();
    await this.write(repoId, (record) =>
      JSON.stringify(record.ways) === JSON.stringify(ways) ? record : { ...record, ways },
    );
    return ways;
  }

  /**
   * Refuses the choice of batched pull requests for a project that allows
   * only squash merges, with its reason: a batch keeps one commit for each
   * change. A project whose merges cannot be read is not refused here.
   */
  async refuseSquashOnly(repoId: string): Promise<void> {
    const ways = await this.readWays(repoId).catch(() => undefined);
    if (ways && !keepsCommits(ways)) throw new Error(SQUASH_ONLY_WORDS);
  }

  /** A fresh hold of failed checks: its one change's own crewmate, or the first mate once. */
  private heldNow(repo: RepoView, record: BatchRecord): void {
    const open = record.open as OpenBatch;
    this.options.note(BATCH_WORDS.held(repo.name, this.label(repo, open), open.hold?.checks ?? []));
    if (open.members.length === 1) this.options.settle([(open.members[0] as BatchMember).taskId]);
    else
      this.options.held({
        repo,
        batch: open,
        sentBack: (record.sentBack ?? []).filter((entry) =>
          open.members.some((member) => member.taskId === entry.taskId),
        ),
      });
  }

  private label(repo: RepoView, open: OpenBatch): string {
    const forge = this.options.forgeFor(repo);
    return open.number === undefined
      ? "a batch"
      : forge.label({ number: open.number, branch: open.branch, headSha: open.head, url: null });
  }

  private save(repoId: string, record: BatchRecord): BatchRecord {
    // A batch that ended takes its checks reading with it.
    if (!record.open && this.readings.delete(repoId)) this.options.checksRead?.(repoId);
    this.options.repos.recordBatch(repoId, record);
    return record;
  }
}

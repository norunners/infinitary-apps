import { randomUUID } from "node:crypto";
import type { AttachmentRef } from "@shared/attachments";
import { formatDateTime } from "@shared/i18n/format";
import { latestValidationRun, validationAssignment } from "@shared/liveValidation";
import type { InterruptEventData } from "@shared/provenance";
import { deliveryFor, type RepoDelivery, type RepoView } from "@shared/repos";
import {
  assignedToFirstmate,
  isFolderWork,
  planSkippedText,
  type WorkShape,
  type WorkShapeAsk,
} from "@shared/routingPolicy";
import { tagExpressionRefusal } from "@shared/tagExpression";
import { shortTaskTitle, taskTitleRefusal } from "@shared/taskTitle";
import { keepAppToolMentions, renderKeptAppToolMentions } from "../axi/appToolWords";
import type { MessageFile } from "../overflow";
import { NOTHING_SPAWNED, type ReviewAssigned } from "../pi/crewTools";
import { programShape } from "../program/programRunner";
import { tierFor } from "../routing/policy";
import type { RouteResult } from "../routing/router";
import { expectTaskProject, forgetTaskProject } from "../routing/taskProjects";
import { FIRSTMATE_RECIPIENT } from "../storage/inboxStore";
import type { TaskLinkType } from "../storage/taskLinkStore";
import type { TaskGate, TaskRecord, TaskStartPolicy } from "../storage/taskRecords";
import { eventStartWait } from "../tasks/queueWait";
import {
  MOMENT_TAG_WITHOUT_TAG,
  MOMENT_WITHOUT_SIDE_EFFECT,
  needsMergeKeys,
  SIDE_EFFECT_START_AT_APPROVAL,
  startAtApprovalNotABlocker,
} from "../tasks/taskFieldEdits";
import { TaskGraphRefusal } from "../tasks/taskGraph";
import type { SavedOrigin } from "../tasks/taskOrigin";
import { TaskService } from "../tasks/taskService";
import type { CardService } from "./cardService";
import { briefCarriesPictures } from "./crewBrief";
import type { InterruptSource, TaskRuntime } from "./crewRuntime";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import {
  assertDeliverableConstraints,
  type FolderBriefFacts,
  type PersonalBriefFacts,
  renderEscalationBrief,
  renderIntentBrief,
  renderReviewBrief,
  type SpawnIntent,
} from "./intentBrief";
import {
  acceptedValidationOf,
  carryPassedReview,
  storeFilesTree,
  taskChangeReader,
} from "./reviewCarry";
import { reviewPick, reviewPickLine } from "./reviewPick";
import type { Reviews } from "./reviews";
import type { SettleOwners } from "./settleOwners";
import { describeStatus } from "./settleService";
import { workspaceOf } from "./taskClose";
import { INTO_PERSONAL_REFUSAL } from "./taskInto";
import type { TaskPlacement } from "./taskPlacement";
import { unknownRepoRefusal } from "./unknownRepoRefusal";
import { limitWaitFor } from "./useOnHold";
import {
  type EscalationPlan,
  handOffShape,
  resolveEscalation,
  UNSAFE_DATA_READER_ANSWERS,
  UNSAFE_DATA_READER_ANSWERS_RULE,
  UNSAFE_DATA_READER_PROJECT,
  withBasisVerdict,
  withDeliverable,
  workShape,
} from "./workShape";

/** What the intake reaches of the supervisor beyond its options. */
export type TaskIntakeHost = {
  now(): number;
  /** The card stack: a task's cards, retired when it is replaced or dropped. */
  readonly cards: CardService;
  /** Settling and closing: every close's teardown, and a carried-on close. */
  readonly settling: SettleOwners;
  /** Where each task runs: routing, Runs on, and the waits for a computer. */
  readonly placement: TaskPlacement;
  /** Independent reviews: the builder's branch and evidence a review reads. */
  readonly reviews: Reviews;
  /** The crewmate running a task here now, if one is. */
  runtime(taskId: string): TaskRuntime | undefined;
  /** Let go of a crewmate's session (`CrewSessions.releaseSession`); `ended` when its task stops here. */
  releaseSession(runtime: TaskRuntime, ended?: boolean): void;
  forgetRuntime(taskId: string): void;
  /** The interrupt request or outcome's timeline event. */
  recordInterrupt(
    taskId: string,
    mode: "interrupt" | "cancel",
    source: InterruptSource,
    effect: InterruptEventData["effect"],
  ): void;
  /** The personal brief's workspace facts, when this build has a personal workspace. */
  personalFacts(): PersonalBriefFacts | undefined;
  /** A task's delivery posture: whether it delivers through a pull request. */
  taskDelivery(taskId: string): RepoDelivery | undefined;
  openReviewOf(builderId: string): TaskRecord | undefined;
  /** Start one task: worktree, routing, account, session, first turn. */
  startTask(spec: {
    taskId: string;
    title: string;
    brief: string;
    repoId: string | null;
    routed: RouteResult | undefined;
    fresh: boolean;
    /** The first mate's spawn: a failed start keeps the review open (INF-3060). */
    asked?: boolean;
    messageFiles?: readonly MessageFile[];
    attachments?: readonly AttachmentRef[];
  }): Promise<{ taskId: string; crewmate: string }>;
  /** Start a recorded row behind the first mate's answer (`CrewStarts.startBehind`). */
  startBehind(
    taskId: string,
    options: {
      requested: { by: "firstmate"; spawned: true };
      message: { attachments: readonly AttachmentRef[]; files: readonly MessageFile[] };
    },
  ): Promise<void>;
  /** A started task the first mate's answer did not wait for; a failure wakes it. */
  startTaskBehind(
    taskId: string,
    title: string,
    start: () => Promise<unknown>,
    named?: string,
  ): Promise<void>;
  /** Something sent reached a crewmate: one push, and the center draws its spark. */
  announceReach(taskId: string): void;
  /** A program being dropped stops at once and never runs again. */
  haltProgram(programId: string): void;
  broadcastCrewCounts(): void;
  /** Run the ready sweep now. */
  sweepGates(now: number): Promise<void>;
};

/**
 * What ends a level's gate, after "a <level> model": a model placed there, or
 * one there that reads the task's pictures (`TaskGate.cause`), else `allowance`.
 */
export function levelGateEnd(gate: TaskGate, allowance: string): string {
  return gate.cause === "pictures"
    ? "that reads pictures is placed"
    : gate.cause === "empty"
      ? "is placed"
      : allowance;
}

/** The waiting phrased for the feed, at queue time. */
export function gateText(gate: TaskGate): string {
  switch (gate.kind) {
    case "quota-reset":
      return gate.ref?.startsWith("bucket:")
        ? `starts when a ${gate.ref.slice(7)} model ${levelGateEnd(gate, "has allowance again")}`
        : `starts when ${gate.ref}'s allowance resets`;
    case "at-time":
      return gate.until !== undefined ? `starts at ${formatDateTime(gate.until)}` : "starts later";
    case "captain":
      return gate.reason ?? "waiting on you";
  }
}

/** A link phrased for tool text: who waits on whom, in keys. */
function linkPhrase(from: TaskRecord, to: TaskRecord, type: TaskLinkType): string {
  const a = from.key || from.id;
  const b = to.key || to.id;
  switch (type) {
    case "blocks":
      return `${a} blocks ${b} (${b} waits until ${a} closes)`;
    case "related":
      return `${a} is related to ${b}`;
    case "discovered-from":
      return `${a} was discovered from ${b}`;
    case "replaced-by":
      return `${a} is replaced by ${b} (${b} does its work)`;
  }
}

/** A blocks edge phrased for the feed (the old after-task wait). */
export function blockedText(blockers: TaskRecord[]): string {
  const names = blockers.map((blocker) => blocker.key).join(" and ");
  return `starts when ${names} ${blockers.length === 1 ? "finishes" : "finish"}`;
}

/**
 * The gate a queued premium ask waits on when no model of its class has
 * quota (P7 + R1): the class's own quota reset, so the sweep starts it when
 * headroom returns and nothing has to be clicked.
 */
export function reasoningWaitGate(bucket: string): TaskGate {
  return { kind: "quota-reset", ref: `bucket:${bucket}` };
}

/**
 * How the crew takes in new work (docs/task-record.md, docs/task-graph.md,
 * docs/programs.md "Filing a program"): a commission, which starts a
 * crewmate now or queues its row; the independent review of a builder's
 * change; a planned row, a program among them; an escalation that replaces
 * the attempt the captain rejected; and the task graph's links, drops and
 * carry-ons, with the container that closes once everything under it has.
 * Every refusal is a loud error or tool text before a row exists. The crew
 * supervisor composes it and its callers reach it as
 * `CrewSupervisor.intake`.
 */
export class TaskIntake {
  constructor(
    private readonly options: CrewSupervisorOptions,
    private readonly host: TaskIntakeHost,
  ) {}

  /**
   * Commission a crewmate (the spawn_crewmate tool). Fail-loud: an unknown
   * repoId rejects rather than silently landing in the default workspace.
   * Returns the admission handle as soon as the crewmate starts; results
   * flow back through the hooks, never through this promise.
   *
   * With start_after (R1) the work is queued instead: a row with a gate,
   * no worktree and no session until the ready sweep dispatches it. An
   * explicit reasoning ask that cannot be served right now also queues,
   * behind one decision card, rather than silently downgrading (P7).
   */
  async commission(input: {
    title: string;
    /** The structured intent (spawn v2); the host renders the fixed brief. */
    intent: SpawnIntent;
    repoId?: string;
    /**
     * The facts the Firstmate supplied (contract v2.8): a basis task, the
     * captain's premium ask, a model he named. The host checks the basis
     * and computes the tier; the Firstmate judges no class.
     */
    shape?: WorkShapeAsk;
    /** R1: queue behind a gate instead of starting now. */
    startAfter?: { afterTask?: string; whenQuotaResets?: string; at?: number };
    /** The graph (P2): a parent, blockers (queues the work), a priority. */
    parent?: string;
    blockedBy?: string[];
    priority?: number;
    /**
     * The copies of the pictures on the captain's message that asked for
     * this work. Its brief carries them before that message attaches to
     * the new task; a queued row reads them from the task once it has.
     */
    messageFiles?: readonly MessageFile[];
    attachments?: readonly AttachmentRef[];
    /**
     * The automation run, click or report the first mate answered by
     * starting this work (INF-2326), saved before it starts so its brief
     * reads it (docs/automation.md, "A rule's notes").
     */
    origin?: SavedOrigin;
  }): Promise<{
    taskId: string;
    /** `starting` for a start behind the answer (INF-3060), or `queued` for a wait. */
    crewmate: string;
    /** Settles once a start behind the answer has started, waited or failed. */
    started?: Promise<void>;
    /** A review ask's assigned version (INF-3141). */
    review?: ReviewAssigned;
  }> {
    assertDeliverableConstraints(input.intent, input.shape?.in_folder === true);
    // An independent review (delivery rigor phase 2) is its own commission:
    // the host briefs it from the record and holds nothing on the builder
    // (INF-1876).
    if (input.shape?.review_of?.trim()) {
      if (input.shape.in_folder)
        throw new Error(`${NOTHING_SPAWNED} A review reads its builder's branch; omit in_folder.`);
      // Review placement belongs to the builder, never a second choice.
      if (input.shape.runs_on_ask?.trim()) {
        const builder = this.resolveTaskRef(input.shape.review_of.trim(), "review_of");
        throw new Error(
          `${NOTHING_SPAWNED} A review runs on its builder's computer: ${builder.key || builder.id} runs ${this.host.placement.reviewPlaceWords(builder)}. The same call without runs_on_ask starts the review there.`,
        );
      }
      return this.commissionReview(
        {
          ...input,
          behind: true,
          passAnswers: true,
          ...(input.shape.override_model_id?.trim()
            ? { named: input.shape.override_model_id.trim() }
            : {}),
        },
        input.shape.review_of.trim(),
      );
    }
    // The title is the first mate's words: past its room it is refused
    // before anything exists, never cut (docs/task-record.md, "A task's title").
    const titleRefused = taskTitleRefusal(input.title);
    if (titleRefused) throw new Error(`${NOTHING_SPAWNED} ${titleRefused}`);
    // A personal-ui ask is bound by the host (Step 4): the personal
    // workspace, registered on first need, whatever repo_id came with it.
    const personalRepo = input.intent.kind === "personal-ui" ? this.personalRepo() : undefined;
    // An escalation is resolved FIRST (S4): every refusal - an unknown or
    // never-run task, a lineage past its bound, nothing above premium -
    // happens before a row, a worktree or a rejection exists.
    const escalation = resolveEscalation(
      (ref, param) => this.resolveTaskRef(ref, param),
      input.shape?.escalate_from,
      input.shape?.premium_ask,
    );
    // A retry of the same work keeps the words it was asked with when the
    // spawn carries none (INF-1939 friction 5).
    const intent: SpawnIntent =
      escalation && !input.intent.userWords
        ? { ...input.intent, userWords: escalation.previous.intent?.userWords ?? "" }
        : input.intent;
    const inheritedDeliveryAsk =
      input.shape?.delivery_ask ?? escalation?.previous.shape?.delivery_ask;
    // A fresh attempt goes into the branch the one it replaces went into.
    const inheritedInto = input.shape?.into ?? escalation?.previous.shape?.into;
    const placement = this.resolveGraphPlacement(
      personalRepo
        ? { ...input, repoId: personalRepo.id }
        : escalation
          ? {
              ...input,
              // The lineage stays where it was: same repository, same
              // parent, so the fresh attempt lands in the same project.
              // The previous task's delivery_ask rides too, so the brief
              // matches the shape workShape will stamp.
              ...((input.repoId ?? escalation.previous.repoId)
                ? { repoId: input.repoId ?? escalation.previous.repoId ?? undefined }
                : {}),
              ...((input.parent ?? escalation.previous.parentId)
                ? { parent: input.parent ?? escalation.previous.parentId ?? undefined }
                : {}),
              ...(inheritedDeliveryAsk || inheritedInto
                ? {
                    shape: {
                      ...input.shape,
                      ...(inheritedDeliveryAsk ? { delivery_ask: inheritedDeliveryAsk } : {}),
                      ...(inheritedInto ? { into: inheritedInto } : {}),
                    },
                  }
                : {}),
            }
          : input,
    );
    const boundRepoId = placement.repoId;
    // The fixed template is host-rendered from the intent (contract v1):
    // no model authors the crewmate's first message. An escalation adds
    // one host-written section about the attempt it replaces.
    const personal = placement.personal ? this.host.personalFacts() : undefined;
    // Two kinds of task are told no delivery posture at all, because
    // neither ships a change through one: a personal task builds in place
    // (Task A), and an ANSWER task commits nothing, pushes nothing and
    // opens no pull request (Task B). So the brief is rendered from the
    // shape, once the deliverable on it is settled.
    // Folder work (INF-567) ships nothing either, and is told the folder.
    const renderBrief = (shaped: WorkShape): string => {
      // A stronger-model retry of folder work inherits it with no ask of its own.
      const inheritedRepo =
        !placement.folder && isFolderWork(shaped.in_place) && boundRepoId
          ? this.options.repos.get(boundRepoId)
          : undefined;
      const folder =
        placement.folder ??
        (inheritedRepo ? { project: inheritedRepo.name, folder: inheritedRepo.path } : undefined);
      const delivery =
        placement.personal || folder || shaped.deliverable !== "change"
          ? undefined
          : placement.delivery;
      // An escalation's brief is kept whole for its reader, whose words are
      // known only once its conversation opens.
      return escalation
        ? keepAppToolMentions(() =>
            renderEscalationBrief(
              intent,
              delivery,
              escalation.facts,
              personal ? { ...personal, ongoing: shaped.ongoing } : undefined,
              folder,
            ),
          )
        : renderIntentBrief(
            intent,
            delivery,
            personal ? { ...personal, ongoing: shaped.ongoing } : undefined,
            folder,
          );
    };
    const taskId = randomUUID().slice(0, 8);
    const title = input.title.trim() || shortTaskTitle(intent.goal || "Task");
    // Where the captain said it runs is checked before a row exists
    // (docs/helper.md, "A task's own Runs on").
    let runsOnAsk: string | undefined;
    try {
      runsOnAsk = input.shape?.runs_on_ask?.trim()
        ? this.host.placement.resolveRunsOn(input.shape.runs_on_ask)
        : undefined;
    } catch (caught) {
      throw new Error(
        `${NOTHING_SPAWNED} ${caught instanceof Error ? caught.message : String(caught)}`,
      );
    }
    const runsOnRefused =
      runsOnAsk &&
      this.host.placement.placeRefusal(`"${title}"`, { repoId: boundRepoId }, runsOnAsk);
    if (runsOnRefused) throw new Error(`${NOTHING_SPAWNED} ${runsOnRefused}`);
    const handOff = handOffShape(
      this.options.tasks,
      inheritedInto ? { ...input.shape, into: inheritedInto } : input.shape,
      boundRepoId,
    );
    if ("refused" in handOff) throw new Error(`${NOTHING_SPAWNED} ${handOff.refused}`);
    if (handOff.into && placement.personal)
      throw new Error(`${NOTHING_SPAWNED} ${INTO_PERSONAL_REFUSAL}`);
    // The personal workspace's files are the captain's own: a reader runs in
    // another project, or with none in an empty folder of its own.
    if (input.shape?.unsafe_data_reader && placement.personal)
      throw new Error(`${NOTHING_SPAWNED} ${UNSAFE_DATA_READER_PROJECT}`);
    const crewStarted = this.crewStarted(input.shape, input.origin);
    const shape = withDeliverable(
      {
        ...workShape(this.options.tasks, input.shape, escalation),
        ...crewStarted,
        ...handOff,
        ...(runsOnAsk ? { runs_on_ask: runsOnAsk } : {}),
      },
      intent,
    );
    const graph = {
      ...(placement.parentId ? { parentId: placement.parentId } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
    };

    if (input.startAfter || placement.blockedBy.length > 0) {
      const wait = this.waitFromStartAfter(input.startAfter ?? {}, placement.blockedBy);
      // The kind is established at gate-open, so this row's deliverable is
      // what its typed constraints alone say; `classifyQueued` re-derives it
      // from the classifier's kind and `dispatchQueuedTask` re-renders the
      // brief if that changes the answer.
      this.insertQueuedWork(taskId, title, renderBrief(shape), intent, boundRepoId, shape, {
        ...wait,
        ...graph,
      });
      if (input.origin)
        this.options.tasks.capture.saveOrigin(taskId, input.origin, crewStarted.internal_step);
      this.announcePlanSkip(shape);
      const blockers = this.options.tasks.graph.blockers(taskId);
      if (escalation) await this.applyEscalation(escalation, taskId);
      this.options.broadcastEvent({
        type: "firstmate_note",
        text: `Queued "${title}" - ${wait.gate ? gateText(wait.gate) : blockedText(blockers)}.`,
      });
      this.host.broadcastCrewCounts();
      return { taskId, crewmate: "queued" };
    }

    // The first mate's spawn is recorded now and starts behind its answer
    // (INF-3060): classification, placement, routing and the working copy
    // can take minutes on another computer, and the captain's reply waited
    // on them. The row starts through the queue's own path with the
    // message's pictures and files; `started` settles when that start has.
    this.insertQueuedWork(taskId, title, renderBrief(shape), intent, boundRepoId, shape, graph);
    if (input.origin)
      this.options.tasks.capture.saveOrigin(taskId, input.origin, crewStarted.internal_step);
    if (escalation) await this.applyEscalation(escalation, taskId);
    this.announcePlanSkip(shape);
    const started = this.host.startBehind(taskId, {
      requested: { by: "firstmate", spawned: true },
      message: { attachments: input.attachments ?? [], files: input.messageFiles ?? [] },
    });
    this.host.broadcastCrewCounts();
    return { taskId, crewmate: "starting", started };
  }

  /**
   * The crew's own mark for work filed while answering an automation run,
   * or a report or notice of a task one leads to, with no words of the
   * captain's (INF-7712 part 1): its result goes to the first mate and it
   * closes as an internal step, so an automation's tasks put up no outcome
   * card and wait on no Done. The automation origin is a typed fact the host
   * holds; the first mate's own `internal_step: false` keeps a run's one
   * answer for the captain, such as a briefing.
   */
  private crewStarted(
    ask: WorkShapeAsk | undefined,
    origin: SavedOrigin | undefined,
  ): { internal_step?: true } {
    if (ask?.internal_step !== undefined || !origin) return {};
    return this.options.tasks.capture.automationLeadOf(origin) ? { internal_step: true } : {};
  }

  /** Presentation of the agent's declaration, never a host gate or inference. */
  private announcePlanSkip(shape: WorkShape): void {
    if (!shape.skipped_plan_because?.trim()) return;
    this.options.broadcastEvent({
      type: "firstmate_note",
      text: planSkippedText(shape.skipped_plan_because),
    });
  }

  /**
   * The answer to a review ask on a version a passed review already covers
   * (INF-8988): the same version, the same files, or the same change reading
   * measured from its own base (`carryPassedReview`), which is recorded.
   * Undefined when no pass covers it, or when a live proof run is recorded
   * and not accepted at this version: only a review at this version can
   * judge that the earlier run still reaches it.
   */
  private async passCovering(
    builder: TaskRecord,
    head: string,
    reading: string | undefined,
  ): Promise<string | undefined> {
    const reviewed =
      builder.delivery?.reviewVerdict === "pass" ? builder.delivery.reviewSha : undefined;
    if (!reviewed) return undefined;
    const read = taskChangeReader(this.options, builder);
    const covered = await carryPassedReview({
      tasks: this.options.tasks,
      taskId: builder.id,
      record: builder,
      repoDir: builder.repoDir,
      head,
      // The version was just read where it lives, from its own base.
      read: (dir, sha) => (sha === head && reading ? Promise.resolve(reading) : read(dir, sha)),
    });
    const delivery = this.options.tasks.get(builder.id)?.delivery;
    const proofOwed =
      latestValidationRun(delivery?.liveValidation) !== undefined &&
      !acceptedValidationOf(delivery, head).ready;
    if (!covered || proofOwed) return undefined;
    const handle = builder.key || builder.id;
    return `The passed review at ${reviewed.slice(0, 7)} already covers ${handle}'s version ${head.slice(0, 7)}: the same change, measured from the version it was built on. No review started; carry on with its delivery as a reviewed change.`;
  }

  /**
   * Commission the independent reviewer of a task's change (delivery rigor
   * phase 2; a review at any care since INF-1875). Every refusal is a loud
   * tool error before a row exists: the builder must be crewmate work that
   * is still open, must have reported, must have commits on its branch to
   * read, and must not already have a review open. The reviewer reads the
   * commit the builder's working copy has checked out (worktrees share the
   * repository's refs, so its diff against the default branch is the
   * change); whether the push, PR and CI wait for the pass is the care
   * guidance's, which the builder follows. An existing PR never hides a
   * newer builder version; an unreadable current branch holds the review.
   * The reviewer is a fresh crewmate on the
   * builder's repository, briefed by the host with the fixed review text,
   * its shape `review` established by the host and never the classifier,
   * and linked `blocks` onto the builder so the builder's close waits on
   * its verdict. It is read-only by brief, not by jail - like every
   * crewmate's isolation.
   */
  async commissionReview(
    input: {
      title: string;
      intent: SpawnIntent;
      repoId?: string;
      priority?: number;
      /** The first mate's spawn: answered once the review is recorded (INF-3060). */
      behind?: boolean;
      /** The model the first mate's words named, told beside the one that took it (FI3-444). */
      named?: string;
      /**
       * The first mate's ask: a version a passed review already covers is
       * answered with that pass and no review starts (INF-8988).
       */
      passAnswers?: boolean;
    },
    reviewOf: string,
  ): Promise<{
    taskId: string;
    crewmate: string;
    started?: Promise<void>;
    review: ReviewAssigned;
  }> {
    const builder = this.resolveTaskRef(reviewOf, "review_of");
    const handle = builder.key || builder.id;
    if (builder.kind !== "work") {
      throw new Error(
        `${handle} is not crewmate work, so there is no change to review. review_of names the task whose branch an independent reviewer should read.`,
      );
    }
    if (builder.status === "done" || builder.status === "dropped") {
      throw new Error(
        `${handle} is already ${describeStatus(builder)}; there is nothing left to review.`,
      );
    }
    // A review is an operation on a change at a version (INF-1875): any
    // change with commits can be reviewed on request, at any care. Care is
    // a name the record carries; what it asks for is runbook guidance.
    const delivery = this.host.taskDelivery(builder.id) ?? "local-only";
    // The reviewer reads the commit the builder's working copy has checked
    // out and its evidence, including unpublished repairs to an existing PR.
    const facts = await this.host.reviews.reviewFacts(builder);
    const { headSha, prUrl } = facts;
    if (input.passAnswers) {
      const pass = await this.passCovering(builder, headSha, facts.changeReading);
      if (pass) throw new Error(`${NOTHING_SPAWNED} ${pass}`);
    }
    const open = this.host.openReviewOf(builder.id);
    if (open) {
      throw new Error(
        `${handle} already has a review open: ${open.key || open.id} "${open.title}". Steer it to re-review at the new head instead of spawning another.`,
      );
    }
    if (input.repoId && input.repoId !== builder.repoId) {
      throw new Error(
        `review_of ${handle} is on another repository than repo_id "${input.repoId}"; pass the builder's repo_id or omit it.`,
      );
    }
    // A review of the same work reads the builder's words when the spawn
    // carries none (INF-1939 friction 5).
    const intent: SpawnIntent = {
      ...input.intent,
      userWords: input.intent.userWords || builder.intent?.userWords || "",
      goal: `Review the change for "${builder.title}" and report findings.`,
    };
    // A review after an earlier pass reads only what changed since that
    // pass (INF-401), and only the live proof at the passed version itself
    // (INF-2672): the passed version rides the brief and this review's own
    // record, so its later turns keep the same scope.
    const passedHead =
      builder.delivery?.reviewVerdict === "pass" ? builder.delivery.reviewSha : undefined;
    // Kept for its reader: the reviewer's conversation names the app's tools
    // in its own words, known only once it opens (docs/axi-commands.md).
    const brief = keepAppToolMentions(() =>
      renderReviewBrief(intent, delivery, passedHead ? { ...facts, passedHead } : facts),
    );
    const told = renderKeptAppToolMentions(brief, "tools");
    const taskId = randomUUID().slice(0, 8);
    const title = shortTaskTitle(`Review: ${builder.title}`);
    // The host establishes the kind: a review is never classified, and its
    // basis is the builder, whose report it reads. The builder join is the
    // parent edge below, never a shape field.
    const asked = withBasisVerdict(this.options.tasks, {
      kind: "review",
      kind_source: "host:review",
      basis: builder.id,
      // The model the captain named is pinned, as for any other start.
      ...(input.named ? { override_model_id: input.named } : {}),
    });
    // Prefer another provider on the builder's computer, never move the
    // review to another computer just to get a different provider.
    const avoidProvider = this.options.router?.servedProvider(builder.id);
    // The builder's pictures ride the review's brief (its basis), so it
    // routes only to a model that reads them.
    const images = briefCarriesPictures(this.options.tasks, taskId, asked);
    const route = { ...(avoidProvider ? { avoidProvider } : {}), images };
    // With no model named, the decision model reads the standing directions
    // and answers usual or a model one calls for (INF-5021).
    const pick = input.named
      ? undefined
      : await reviewPick(this.options, this.host.placement, {
          builder,
          reviewId: taskId,
          brief: told,
          shape: asked,
          route,
          started: input.behind ? "first-mate" : "click",
        });
    if (pick?.mode === "wait") {
      throw new Error(
        `${NOTHING_SPAWNED} A standing direction calls for ${pick.name} to review ${handle} and says to wait for it, and it cannot review now: ${pick.why}. Ask the captain whether to wait, such as until its allowance comes back, or to review on another model: the same call with override_model_id naming a model by its key, such as ${pick.usual ?? "one they choose"}, starts it on that model.`,
      );
    }
    const shape = pick ? { ...asked, review_model: pick.key } : asked;
    // Use on reads the review as a task of its builder's project before its row is filed.
    expectTaskProject(this.options.tasks, taskId, builder.projectId ?? null);
    const routed = await this.host.placement
      .routeTask(taskId, told, shape, builder.deviceId ?? null, route, (routed) => {
        // A review never runs on another model than the one the captain
        // named: it has no queue to wait in, so nothing starts and the
        // first mate asks, as a start's named-model wait does.
        if (
          routed &&
          input.named &&
          !this.host.placement.servesNamed(input.named, builder.deviceId ?? null, routed)
        ) {
          const useOn = limitWaitFor({ options: this.options }, builder, routed);
          if (useOn)
            throw new Error(
              `${NOTHING_SPAWNED} The account that serves ${input.named} on ${handle}'s computer leaves its project out of its Use on. ${useOn.words} Ask the captain whether to allow it, or to review on another model: the same call without override_model_id starts it now.`,
            );
          throw new Error(
            `${NOTHING_SPAWNED} No sign-in on ${handle}'s computer serves ${input.named}, the model named for this review, so it would run on another model. Ask the captain whether to wait for ${input.named}, such as until they sign in to it there, or to review on another model: the same call without override_model_id starts it now.`,
          );
        }
        // Two asks for the same review at once - the captain's click and the
        // first mate's spawn - open one review: the second finds the first.
        const raced = this.host.openReviewOf(builder.id);
        if (raced) {
          throw new Error(
            `${handle} already has a review open: ${raced.key || raced.id} "${raced.title}". Steer it to re-review at the new head instead of spawning another.`,
          );
        }
        this.options.tasks.create({
          id: taskId,
          kind: "work",
          title,
          prompt: brief,
          intent,
          repoId: builder.repoId,
          difficulty: routed?.bucket ?? tierFor(shape).bucket ?? null,
          shape,
          status: "active",
          // The review is the builder's own delivery machinery: a CHILD of the
          // builder (the one stored join), host-fenced against re-parenting,
          // excluded from the children-open close gate, and retired by the
          // builder's close whatever its direction (`retireDeliveryChildren`).
          parentId: builder.id,
          ...(input.priority !== undefined ? { priority: input.priority } : {}),
        });
        this.options.tasks.placement.setDevice(taskId, builder.deviceId ?? null);
        this.options.tasks.delivery.recordChangeEvidence(taskId, {
          headSha,
          ...(facts.changeReading ? { reviewChange: facts.changeReading } : {}),
          ...(passedHead ? { passedHead } : {}),
          validationAssignment: validationAssignment(builder.delivery?.liveValidation, headSha),
        });
        storeFilesTree(this.options.tasks, builder.id, headSha, facts.filesTree);
        // A review assigned at a repair's version its crewmate declared unknown settles that repair.
        if (facts.repair) this.host.reviews.claimRepair(builder.id, taskId, headSha);
      })
      .finally(() => forgetTaskProject(this.options.tasks, taskId));
    if (pick)
      this.options.tasks.note(taskId, reviewPickLine(pick, routed, this.options.router), {
        news: true,
      });
    // No hold: the parent edge is the one join, a child out of the close
    // gate holds nothing, and whether a merge waits for the verdict is the
    // care runbook's guidance, never a host edge (INF-1876).
    this.options.tasks.delivery.recordChangeEvidence(
      builder.id,
      {},
      {
        kind: "review",
        text: `review opened - ${title} reads branch ${builder.branch} at ${headSha.slice(0, 7)}${
          passedHead === headSha
            ? ", only the live proof, its code passed there"
            : passedHead
              ? `, only what changed since the pass at ${passedHead.slice(0, 7)}`
              : ""
        }${prUrl ? ` (pull request ${prUrl} is not the assigned head)` : ""}`,
        feed: false,
        data: { reviewTaskId: taskId },
      },
    );
    const start = () =>
      this.host.startTask({
        taskId,
        title,
        brief,
        repoId: builder.repoId,
        routed,
        fresh: true,
        ...(input.behind ? { asked: true } : {}),
      });
    // The answer names the version assigned, and whether the builder holds
    // edits not yet committed, which the review cannot see (INF-3141).
    const review = { head: headSha, uncommitted: await this.uncommitted(builder) };
    // The first mate's spawn answers once the review is recorded (INF-3060).
    if (input.behind) {
      const started = this.host.startTaskBehind(taskId, title, start, input.named);
      return { taskId, crewmate: "starting", started, review };
    }
    return { ...(await start()), review };
  }

  /** Whether a builder's working copy holds edits not yet committed; null when unreadable. */
  private async uncommitted(builder: TaskRecord): Promise<boolean | null> {
    const status = await (builder.deviceId
      ? (this.options.machines?.workStatus(builder.id) ?? Promise.resolve(null))
      : builder.worktreeDir && builder.branch
        ? this.options.workspace.taskWorkStatus(workspaceOf(builder), { strict: true })
        : Promise.resolve(null)
    ).catch(() => null);
    return status ? status.dirty : null;
  }

  private personalRepo(): RepoView {
    const personal = this.options.personal;
    if (!personal) {
      throw new Error("Personal panels are not available in this build; nothing was started.");
    }
    return personal.repo();
  }

  /**
   * Record work (create_task, design section 7): an open row that waits
   * on request by default, or dispatches with the ready
   * sweep when its policy is when-ready and nothing blocks or holds it. A
   * pure container (a parent with no crewmate of its own) is exactly this.
   * The row carries a shape the way a queued spawn does, so it dispatches
   * from what it was planned with: a basis named here is usually still
   * running, and its verdict is derived again when the row dispatches.
   * `alongside` is the caller's own writes about the new row, such as a
   * program's found-on link and its origin's wait: they commit with the
   * row, so no reader ever sees it without them (INF-3046).
   */
  plan(
    input: {
      title: string;
      intent: SpawnIntent;
      repoId?: string;
      parent?: string;
      blockedBy?: string[];
      /** A start wait of its own, as start_plan files a part that waits for an outside event. */
      gate?: TaskGate;
      startPolicy?: TaskStartPolicy;
      priority?: number;
      shape?: WorkShapeAsk;
      /** The automation run or report the first mate files this answering, as `commission`'s. */
      origin?: SavedOrigin;
    },
    alongside?: (record: TaskRecord) => void,
    /**
     * Filed inside a caller's own write, as start_plan files a plan's
     * parts: no feed line or sweep here, since the caller links the rest of
     * the chain first and announces and sweeps once after its commit.
     */
    quiet?: boolean,
  ): TaskRecord {
    // The title is its author's words - the first mate's create_task, a
    // crewmate's start_program: past its room it is refused, never cut.
    const titleRefused = taskTitleRefusal(input.title);
    if (titleRefused) throw new TaskGraphRefusal(`Nothing was filed. ${titleRefused}`);
    const placement = this.resolveGraphPlacement(input);
    const brief = renderIntentBrief(
      input.intent,
      placement.folder ? undefined : placement.delivery,
      undefined,
      placement.folder,
    );
    const taskId = randomUUID().slice(0, 8);
    const title = input.title.trim() || shortTaskTitle(input.intent.goal || "Task");
    const handOff = handOffShape(this.options.tasks, input.shape, placement.repoId);
    if ("refused" in handOff) throw new TaskGraphRefusal(`Nothing was filed. ${handOff.refused}`);
    if (handOff.into && placement.personal)
      // i18n-exempt: served to the first mate's tool, never shown to a person
      throw new TaskGraphRefusal(`Nothing was filed. ${INTO_PERSONAL_REFUSAL}`);
    const program = input.shape?.program
      ? programShape(input.shape, placement.personal, this.options.programProcess)
      : undefined;
    if (typeof program === "string") throw new TaskGraphRefusal(`Nothing was filed. ${program}`);
    const startAt = this.startAtApproval(input.shape?.start_at_approval, placement.blockedBy);
    const sideEffect = input.shape?.side_effect === true;
    if (sideEffect && startAt)
      // i18n-exempt: served to the first mate's tool, never shown to a person
      throw new TaskGraphRefusal(`Nothing was filed. ${SIDE_EFFECT_START_AT_APPROVAL}`);
    const moment = input.shape?.side_effect_moment;
    if (moment && !sideEffect)
      // i18n-exempt: served to the first mate's tool, never shown to a person
      throw new TaskGraphRefusal(`Nothing was filed. ${MOMENT_WITHOUT_SIDE_EFFECT}`);
    const momentTag = input.shape?.side_effect_tag?.trim();
    if (momentTag && moment !== "tag")
      // i18n-exempt: served to the first mate's tool, never shown to a person
      throw new TaskGraphRefusal(`Nothing was filed. ${MOMENT_TAG_WITHOUT_TAG}`);
    const badTag = tagExpressionRefusal(momentTag);
    // i18n-exempt: served to the first mate's tool, never shown to a person
    if (badTag) throw new TaskGraphRefusal(`Nothing was filed. ${badTag}`);
    const needsMerge = this.needsMerge(input.shape?.needs_merge, placement.blockedBy, startAt);
    // The same two reader refusals a spawn answers, in create_task's words.
    if (input.shape?.unsafe_data_reader && placement.personal)
      // i18n-exempt: served to the first mate's tool, never shown to a person
      throw new TaskGraphRefusal(`Nothing was filed. ${UNSAFE_DATA_READER_PROJECT}`);
    const crewStarted = this.crewStarted(input.shape, input.origin);
    const planned = {
      ...workShape(this.options.tasks, input.shape),
      ...crewStarted,
      ...handOff,
      ...(startAt ? { start_at_approval: startAt } : {}),
      ...(needsMerge.length ? { needs_merge: needsMerge } : {}),
      ...(sideEffect ? { side_effect: true } : {}),
      ...(moment ? { side_effect_moment: moment } : {}),
      ...(momentTag ? { side_effect_tag: momentTag } : {}),
      ...(program ? { program } : {}),
    };
    let shape: WorkShape;
    try {
      shape = withDeliverable(planned, input.intent);
    } catch (caught) {
      if (caught instanceof Error && caught.message === UNSAFE_DATA_READER_ANSWERS)
        // i18n-exempt: served to the first mate's tool, never shown to a person
        throw new TaskGraphRefusal(`Nothing was filed. ${UNSAFE_DATA_READER_ANSWERS_RULE}`);
      throw caught;
    }
    const file = (): TaskRecord => {
      const filed = this.options.tasks.create({
        id: taskId,
        kind: "work",
        title,
        prompt: brief,
        intent: input.intent,
        repoId: placement.repoId,
        difficulty: tierFor(shape).bucket ?? null,
        shape,
        ...(placement.parentId ? { parentId: placement.parentId } : {}),
        ...(placement.blockedBy.length > 0 ? { blockedBy: placement.blockedBy } : {}),
        ...(input.gate ? { gate: input.gate } : {}),
        startPolicy: input.startPolicy ?? "on-request",
        ...(input.priority !== undefined ? { priority: input.priority } : {}),
        status: "open",
      });
      // The host's own mark is kept with the origin that set it, so a
      // captain's later Start can tell it from the first mate's declaration;
      // the filing's own attach saves the same origin otherwise.
      if (input.origin && crewStarted.internal_step)
        this.options.tasks.capture.saveOrigin(taskId, input.origin, true);
      alongside?.(filed);
      return filed;
    };
    // The feed line and the sweep below follow the one commit.
    const filed = alongside ? this.options.tasks.atomic(file, () => {}) : file();
    if (quiet) return filed;
    // A task assigned to the first mate, filed by it to start with nothing in
    // its way, is its own at once: the ready sweep's hand-off wake would only
    // repeat this filing's answer (docs/task-graph.md, "A task assigned to
    // the first mate").
    if (
      assignedToFirstmate(filed) &&
      filed.startPolicy === "when-ready" &&
      !filed.gate &&
      !eventStartWait(filed) &&
      this.options.tasks.graph.waitingOn(filed.id).length === 0
    )
      this.options.tasks.starts.handToFirstmate(filed.id, "firstmate");
    const record = this.options.tasks.get(filed.id) ?? filed;
    this.announcePlanned([record]);
    // A when-ready plan with nothing in its way starts on this very sweep.
    void this.host.sweepGates(this.host.now());
    return record;
  }

  /** The feed line for each row plan() filed, and the crew counts once. */
  announcePlanned(records: readonly TaskRecord[]): void {
    for (const record of records)
      this.options.broadcastEvent({
        type: "firstmate_note",
        text: `Planned "${record.title}" (${record.key}) - ${this.plannedWaiting(record)}.`,
      });
    this.host.broadcastCrewCounts();
  }

  /**
   * How a row plan() filed waits, phrased for the feed and the first mate's
   * reply: it carries no gate, only its blockers. Work on request waits in
   * the backlog for a Start whatever it is blocked by, and only queued work
   * starts with its moment (INF-2715: file means the backlog).
   */
  plannedWaiting(record: TaskRecord): string {
    if (this.options.tasks.starts.handedToFirstmate(record.id))
      // i18n-exempt: a tool answer served to the first mate, as the other waiting words are
      return "is handed to the first mate, since nothing it waits for is open";
    if (record.startPolicy === "on-request") return "waits in the backlog";
    const waiting = this.options.tasks.graph.waitingOn(record.id);
    const event = eventStartWait(record);
    // i18n-exempt: a tool answer served to the first mate, as the other waiting words are
    if (event)
      return `${waiting.length > 0 ? `${blockedText(waiting)} and ` : ""}waits for ${event}`;
    return waiting.length > 0 ? blockedText(waiting) : "starts now";
  }

  /**
   * The prerequisite a planned part starts at the approval of
   * (docs/task-graph.md, "A part that starts at approval"), by key: it must
   * be one of the part's own `blocked_by`, since the mark is on that link.
   * A name that is not is refused in words, and nothing is filed.
   */
  private startAtApproval(
    ref: string | undefined,
    blockedBy: readonly string[],
  ): string | undefined {
    const named = ref?.trim();
    if (!named) return undefined;
    const task = this.options.tasks.resolve(named);
    if (!task || !blockedBy.includes(task.id))
      throw new TaskGraphRefusal(`Nothing was filed. ${startAtApprovalNotABlocker(named)}`);
    return task.key || task.id;
  }

  /**
   * The waits a planned task needs merged, not only their code, by key
   * (docs/task-graph.md, "A part that starts at approval"): each one of its
   * own `blocked_by`, and not the one its start mark names. Refused in
   * words otherwise, and nothing is filed.
   */
  private needsMerge(
    names: readonly string[] | undefined,
    blockedBy: readonly string[],
    startAt: string | undefined,
  ): string[] {
    try {
      return needsMergeKeys(
        names ?? [],
        (ref) => this.options.tasks.resolve(ref),
        (id) => blockedBy.includes(id),
        startAt,
      );
    } catch (caught) {
      if (caught instanceof TaskGraphRefusal)
        // i18n-exempt: a tool answer served to the first mate, not shown to a person
        throw new TaskGraphRefusal(`Nothing was filed. ${caught.message}`);
      throw caught;
    }
  }

  /**
   * The graph placement a spawn or plan asks for: the repo (fail-loud on an
   * unknown id), the parent (inherits the repo when none was named), and
   * the blockers - ids or keys, each resolved against the record.
   */
  resolveGraphPlacement(input: {
    repoId?: string;
    parent?: string;
    blockedBy?: string[];
    intent?: SpawnIntent;
    shape?: WorkShapeAsk;
  }): {
    repoId: string | null;
    delivery: RepoDelivery;
    /** The bound repository is the personal workspace: it builds in place. */
    personal: boolean;
    /** The project and folder declared folder work works in (INF-567). */
    folder?: FolderBriefFacts;
    parentId: string | undefined;
    blockedBy: string[];
  } {
    const parent = input.parent?.trim() ? this.resolveTaskRef(input.parent, "parent") : undefined;
    let repoId: string | null = parent?.repoId ?? null;
    if (input.repoId) {
      const repo = this.options.repos.get(input.repoId);
      if (!repo) {
        throw new Error(unknownRepoRefusal(input.repoId, this.options.repos));
      }
      repoId = repo.id;
    }
    const repo = repoId ? this.options.repos.get(repoId) : undefined;
    const folder = input.shape?.in_folder ? this.folderWorkOf(repo, input.shape) : undefined;
    const delivery = this.resolveSpawnDelivery(repo, input.intent, input.shape);
    const blockedBy = [
      ...new Set((input.blockedBy ?? []).map((ref) => this.resolveTaskRef(ref, "blocked_by").id)),
    ];
    return {
      repoId,
      delivery,
      personal: repo?.kind === "personal",
      ...(folder ? { folder } : {}),
      parentId: parent?.id,
      blockedBy,
    };
  }

  /**
   * The project and folder a task declared as folder work works in
   * (INF-567): a registered project of the captain's, never the personal
   * workspace, which builds in place already. The folder decides where it
   * runs and that it ships nothing, so a Runs on, a delivery or a review
   * named beside it is refused.
   */
  private folderWorkOf(repo: RepoView | undefined, ask: WorkShapeAsk): FolderBriefFacts {
    if (!repo) {
      throw new Error(
        `${NOTHING_SPAWNED} in_folder needs a project: pass the repo_id of the project whose folder the task works in.`,
      );
    }
    if (repo.kind === "personal") {
      throw new Error(
        `${NOTHING_SPAWNED} The personal workspace already builds in place; omit in_folder.`,
      );
    }
    const clash = ask.runs_on_ask?.trim()
      ? "runs_on_ask"
      : ask.delivery_ask
        ? "delivery_ask"
        : ask.review_of?.trim()
          ? "review_of"
          : undefined;
    if (clash) {
      throw new Error(
        `${NOTHING_SPAWNED} Folder work runs on the computer keeping ${repo.name}'s folder and ships nothing; omit ${clash}.`,
      );
    }
    return { project: repo.name, folder: repo.path };
  }

  /**
   * The posture this spawn ships at: the captain's ask for this task, else
   * the repository's default. The personal workspace takes neither - it
   * builds in place - so its tasks carry the local-only nobody reads.
   */
  private resolveSpawnDelivery(
    repo: RepoView | undefined,
    intent: SpawnIntent | undefined,
    shape: WorkShapeAsk | undefined,
  ): RepoDelivery {
    const personal = repo?.kind === "personal" || intent?.kind === "personal-ui";
    const ask = shape?.delivery_ask;
    if (ask === "direct-pr" && !personal) {
      if (!repo) {
        throw new Error(
          'delivery_ask "direct-pr" needs a managed repository to open a PR on. Omit it for the default workspace, or pass repo_id.',
        );
      }
      if (!repo.origin) {
        throw new Error(
          `delivery_ask "direct-pr" needs a remote to open a PR on; ${repo.name} has none. Configure a remote, or omit delivery_ask to stay local-only.`,
        );
      }
    }
    if (personal) return "local-only";
    return deliveryFor({ repo: repo?.delivery, ask }).delivery;
  }

  /**
   * The escalation, once the fresh row exists (report section 4 steps 4-6):
   * the lineage edge, the rejected attempt stopped and closed superseded
   * with its branch kept, and the two `escalated` timeline rows - of which
   * the rejected attempt's is the move's one feed line. Nothing here is a
   * card: the now panel simply shows the new row underway and the old one
   * gone, which is the captain's own principle for finished work.
   */
  private async applyEscalation(plan: EscalationPlan, freshId: string): Promise<void> {
    const fresh = this.options.tasks.get(freshId);
    if (!fresh) return;
    // The captain's chosen link: provenance only. A discovered-from edge
    // gates no readiness and holds no close, so the fresh attempt starts
    // although its origin is still being closed below.
    this.options.tasks.graph.link(fresh.id, plan.previous.id, "discovered-from", "captain");
    this.options.tasks.turns.recordEscalation({
      from: { id: plan.previous.id, key: plan.previous.key || plan.previous.id },
      to: { id: fresh.id, key: fresh.key || fresh.id },
      attempt: plan.stamp.attempt,
      tier: plan.stamp.floor,
    });
    await this.supersedeAttempt(plan.previous.id, fresh.key || fresh.id);
  }

  /**
   * Retire the attempt the captain rejected (O1: "Close it
   * dropped/superseded"). A running turn is interrupted the way a close
   * interrupts one; the record closes dropped with `escalated_to`, its
   * lane and cards go with it; and the worktree retires like every closed
   * task's (2026-09-22), its work always saved on the kept ref the fresh
   * attempt's brief names.
   *
   * The close's own feed line is suppressed: the `escalated` line already
   * says this row was replaced and names its successor.
   */
  private async supersedeAttempt(taskId: string, continuesAs: string): Promise<void> {
    const record = this.options.tasks.get(taskId);
    if (!record) return;
    this.options.killJobs?.(taskId);
    this.options.personal?.endLiveTask(taskId);
    const runtime = this.host.runtime(taskId);
    if (runtime) {
      runtime.turn.request("cancel");
      await runtime.session?.abort().catch(() => {});
      this.host.releaseSession(runtime, true);
      this.host.forgetRuntime(taskId);
      this.host.settling.locks.turnEnded(taskId);
    }
    this.host.recordInterrupt(
      taskId,
      "interrupt",
      { actor: "captain", via: "tool", decision: null },
      runtime ? "aborted-turn" : "no-turn",
    );
    if (record.status !== "done" && record.status !== "dropped") {
      this.host.settling.closing.closeAndPurge([taskId], () =>
        this.options.tasks.close(taskId, {
          status: "dropped",
          reason: "superseded",
          actor: "captain",
          feed: false,
          data: { escalated_to: continuesAs },
        }),
      );
      await this.host.settling.closing.closeOpenPullRequest(taskId);
    } else {
      this.options.inbox.purgeTask(taskId);
    }
    this.host.cards.retireTaskCards(taskId, "superseded");
    this.host.cards.scheduleBroadcast();
    this.host.broadcastCrewCounts();
    await this.host.settling.closing.retireDeliveryChildren(taskId, record.title);
    await this.host.settling.closing.retireWorkspace(taskId, { keepAlways: true });
    void this.host.sweepGates(this.host.now());
  }

  resolveTaskRef(ref: string, param: string): TaskRecord {
    const record = this.options.tasks.resolve(ref);
    if (!record) {
      throw new Error(
        `Unknown task "${ref}" in ${param}. Use a task id or key from the context's crew, crew_status, or the tasks tool.`,
      );
    }
    return record;
  }

  /**
   * The wait a start_after asks for: another task closing is a `blocks`
   * edge (task-system P0; the old after-task gate, kept as an alias of
   * blocked_by), the rest are holds.
   */
  private waitFromStartAfter(
    startAfter: {
      afterTask?: string;
      whenQuotaResets?: string;
      at?: number;
    },
    blockedBy: string[] = [],
  ): { gate?: TaskGate; blockedBy?: string[] } {
    const blockers = [...blockedBy];
    if (startAfter.afterTask) {
      const after = this.options.tasks.resolve(startAfter.afterTask);
      if (!after) {
        throw new Error(
          `Unknown task "${startAfter.afterTask}" in start_after. Use a task id from crew_status.`,
        );
      }
      if (!blockers.includes(after.id)) blockers.push(after.id);
    }
    if (startAfter.whenQuotaResets) {
      if (this.options.quotaGateRefValid?.(startAfter.whenQuotaResets) === false) {
        throw new Error(
          `Unknown quota scope "${startAfter.whenQuotaResets}" in start_after. ` +
            "Use a provider name from the quota line, or bucket:premium / bucket:high / bucket:medium / bucket:low.",
        );
      }
      return {
        gate: { kind: "quota-reset", ref: startAfter.whenQuotaResets },
        ...(blockers.length > 0 ? { blockedBy: blockers } : {}),
      };
    }
    if (startAfter.at !== undefined) {
      return {
        gate: { kind: "at-time", until: startAfter.at },
        ...(blockers.length > 0 ? { blockedBy: blockers } : {}),
      };
    }
    if (blockers.length > 0) return { blockedBy: blockers };
    throw new Error("start_after needs after_task, when_quota_resets, or at_time.");
  }

  private insertQueuedWork(
    taskId: string,
    title: string,
    brief: string,
    intent: SpawnIntent,
    repoId: string | null,
    shape: WorkShape,
    wait: { gate?: TaskGate; blockedBy?: string[]; parentId?: string; priority?: number },
  ): void {
    this.options.tasks.create({
      id: taskId,
      kind: "work",
      title,
      prompt: brief,
      intent,
      repoId,
      // The tier the table gives this shape; R0 leaves it to the pin's own
      // slot, which only the router can resolve, so the row records none.
      difficulty: tierFor(shape).bucket ?? null,
      shape,
      ...(wait.gate ? { gate: wait.gate } : {}),
      ...(wait.blockedBy ? { blockedBy: wait.blockedBy } : {}),
      ...(wait.parentId ? { parentId: wait.parentId } : {}),
      ...(wait.priority !== undefined ? { priority: wait.priority } : {}),
      status: "open",
    });
  }

  /**
   * The parts closed while the first mate's current turn runs (INF-4509),
   * heard on the task change seam: null between turns. A container whose
   * last part closed in that turn waits for the turn's end, since the turn
   * may still file the part its goal lacks; the close that purges a part's
   * news cannot end that wait, as it ended the news one (INF-3846).
   */
  private turnClosed: { ids: Set<string>; stop: () => void } | null = null;

  /**
   * Whether the first mate has not finished a turn on this task's close:
   * a row about it is still on its lane, or it closed in the turn still
   * running (as `completeContainers` reads a part's close).
   */
  closeUnhandled(taskId: string): boolean {
    return (
      this.turnClosed?.ids.has(taskId) === true ||
      this.options.inbox.holdsUnhandled(FIRSTMATE_RECIPIENT, taskId)
    );
  }

  /** The first mate's turn begins: closes from now on hold their containers. */
  firstmateTurnBegan(): void {
    this.turnClosed?.stop();
    const ids = new Set<string>();
    const stop = this.options.tasks.onChange((change) => {
      for (const event of change.events) {
        const status = event.data?.status;
        if (status === "done" || status === "dropped") ids.add(event.taskId);
      }
    });
    this.turnClosed = { ids, stop };
  }

  /**
   * The first mate's turn ended: the containers it held are judged again
   * now, unless the app is quitting (`complete` false), when the next
   * boot's sweep judges them.
   */
  firstmateTurnEnded(complete = true): void {
    const held = this.turnClosed;
    if (!held) return;
    this.turnClosed = null;
    held.stop();
    if (complete) this.completeContainers();
  }

  /**
   * Whether a parent closes itself when its parts have (docs/task-graph.md,
   * "The close rules"): work on request that never started - no crewmate,
   * no working copy - and no program, with at least one part and every part
   * closed, and no card of its own. Waits on the first mate are read apart.
   */
  private closesWithParts(record: TaskRecord): boolean {
    if (!this.mayCloseWithParts(record)) return false;
    const children = this.options.tasks.graph.children(record.id);
    if (children.length === 0 || children.some((child) => !TaskService.isClosed(child)))
      return false;
    return !this.host.cards.snapshot().some((card) => card.taskId === record.id);
  }

  /** The parent's own side of `closesWithParts`, read without its parts. */
  private mayCloseWithParts(record: TaskRecord): boolean {
    if (record.kind !== "work" || record.startPolicy !== "on-request") return false;
    if (TaskService.isClosed(record)) return false;
    if (
      record.startedAt !== null ||
      record.worktreeDir ||
      this.host.runtime(record.id) !== undefined
    )
      return false;
    // A program closes when its script ends, not when its parts so far have.
    return !record.shape?.program;
  }

  /**
   * A container completes with its children (docs/task-graph.md, "The
   * close rules"). A parent that never started - on request, no crewmate,
   * no working copy - has nothing of its own to settle, so nothing else
   * could ever close it; once every child is closed it closes too: done
   * when any child is done, else dropped. A parent that carries a
   * crewmate, ever started, still has an open child, or has a card of its
   * own waiting on the captain is left exactly as it is, and so is one
   * whose last part's news the first mate has not finished a turn on, or
   * whose part closed in the first mate's turn still running: its answer
   * may file the next parts (INF-3846, INF-4509). A container closed while
   * a part under it is live opens again first. The sweep runs on every
   * close and every minute, so it counts every candidate's parts in one
   * read and reads a parent's parts whole only once all of them closed.
   */
  completeContainers(): void {
    this.options.tasks.reopenHeldContainers();
    const candidates = this.options.tasks
      .listOpen()
      .filter((record) => this.mayCloseWithParts(record));
    let counts = this.options.tasks.childCounts(candidates.map((record) => record.id));
    for (const [index, record] of candidates.entries()) {
      const count = counts.get(record.id);
      if (!count || count.closed < count.total) continue;
      if (!this.closesWithParts(record)) continue;
      const children = this.options.tasks.graph.children(record.id);
      const turnClosed = this.turnClosed?.ids;
      if (turnClosed && children.some((child) => turnClosed.has(child.id))) continue;
      if (
        children.some((child) => this.options.inbox.holdsUnhandled(FIRSTMATE_RECIPIENT, child.id))
      )
        continue;
      const done = children.some((child) => child.status === "done");
      this.host.settling.closing.closeAndPurge([record.id], () =>
        this.options.tasks.close(record.id, {
          status: done ? "done" : "dropped",
          reason: done ? "finished" : "cancelled",
          actor: "host",
          text: done ? "everything under it is finished" : "nothing under it went ahead",
          data: { container: true },
        }),
      );
      this.host.broadcastCrewCounts();
      // This close may have been the last open part of a parent later in the list.
      counts = this.options.tasks.childCounts(
        candidates.slice(index + 1).map((candidate) => candidate.id),
      );
    }
  }

  /**
   * What a close by the first mate leaves its parent (INF-4509): when the
   * task just closed was the last open part of a parent that closes itself,
   * the close's answer names that parent, its goal and its basis, and says
   * it closes when this turn ends unless a part is filed under it. The host
   * carries the facts; whether the goal is met is the first mate's judgment.
   * Empty when the close leaves no such parent.
   */
  parentCloseNote(taskId: string): string {
    const record = this.options.tasks.resolve(taskId);
    if (!record?.parentId || !TaskService.isClosed(record)) return "";
    const parent = this.options.tasks.get(record.parentId);
    if (!parent || !this.closesWithParts(parent)) return "";
    const children = this.options.tasks.graph.children(parent.id);
    const done = children.some((child) => child.status === "done");
    const basis =
      this.options.tasks.graph.basisOf(parent)?.ref ??
      children.map((child) => this.options.tasks.graph.basisOf(child)?.ref).find(Boolean);
    const goal = parent.intent?.goal?.trim();
    return [
      `${record.key || record.id} was the last open part of ${parent.key || parent.id} "${parent.title}".`,
      `That parent closes as ${done ? "finished" : "dropped"} when this turn ends unless a part is filed under it.`,
      goal ? `Its goal: "${goal}".` : "It records no goal.",
      basis ? `Its basis: ${basis}.` : "",
      "Compare that goal and every piece its plan named with its parts, and file each missing piece under it now.",
    ]
      .filter(Boolean)
      .join(" ");
  }

  /**
   * link_tasks: a typed edge between two records, ids or keys. A `blocks`
   * edge that would close a cycle is refused as tool text (never thrown),
   * and any change re-runs the ready query.
   */
  linkTasks(fromRef: string, toRef: string, type: TaskLinkType): string {
    const from = this.resolveTaskRef(fromRef, "from");
    const to = this.resolveTaskRef(toRef, "to");
    let created: boolean;
    try {
      created = this.options.tasks.graph.link(from.id, to.id, type, "firstmate");
    } catch (caught) {
      if (caught instanceof TaskGraphRefusal) return caught.message;
      throw caught;
    }
    const phrase = linkPhrase(from, to, type);
    if (!created) return `${phrase} was already recorded.`;
    // Its tasks changed, though neither crewmate hears it: each sparks.
    this.host.announceReach(from.id);
    this.host.announceReach(to.id);
    this.graphChanged();
    return `Recorded: ${phrase}.`;
  }

  /**
   * link_tasks with remove: the edge goes, and the ready query judges the
   * row again on the sweep - a dead wait ends with its edge, nothing to
   * lift.
   */
  unlinkTasks(fromRef: string, toRef: string, type: TaskLinkType): string {
    const from = this.resolveTaskRef(fromRef, "from");
    const to = this.resolveTaskRef(toRef, "to");
    const removed = this.options.tasks.graph.unlink(from.id, to.id, type, "firstmate");
    const phrase = linkPhrase(from, to, type);
    if (!removed) return `No such link: ${phrase}.`;
    this.host.announceReach(from.id);
    this.host.announceReach(to.id);
    this.graphChanged();
    return `Removed: ${phrase}.`;
  }

  /** A graph or field change: counts move, and the ready query runs again. */
  graphChanged(): void {
    this.host.broadcastCrewCounts();
    void this.host.sweepGates(this.host.now());
  }

  /**
   * update_task drop: an open row (planned or queued work) closes as
   * dropped. A parent with open children needs `confirm`, which drops
   * them too as superseded (design section 7). Work a crewmate holds is
   * settle_task's business - it has the unlanded-work guard - so this
   * refuses rather than tearing a worktree down from a field edit.
   * `replacedBy` names the task that does its work instead, linked
   * `replaced-by` before the close (docs/task-record.md, "Whom an event
   * concerns").
   */
  dropTask(
    taskRef: string,
    input: {
      reason: string;
      confirm?: boolean;
      replacedBy?: string;
      /** Who drops it: the crewmate that started a program stops its own. */
      actor?: "firstmate" | "crewmate";
    },
  ): string {
    const actor = input.actor ?? "firstmate";
    const record = this.resolveTaskRef(taskRef, "task");
    const replacement = input.replacedBy
      ? this.resolveTaskRef(input.replacedBy, "replaced_by")
      : undefined;
    const handle = `${record.key || record.id} "${record.title}"`;
    if (record.status !== "open") {
      return record.status === "active"
        ? `Cannot drop ${handle} here: a crewmate holds it. Use settle_task (discard) for work that has started, or done with why carried_on when another task carries its work.`
        : `${handle} is already ${describeStatus(record)}.`;
    }
    const started = this.options.tasks.graph
      .descendants(record.id)
      .filter((child) => child.status === "active");
    if (record.shape?.program) {
      // With no part started, the close below may refuse for its open parts: then the program runs on.
      const refusal =
        started.length === 0 ? this.options.tasks.graph.closeRefusal(record.id) : undefined;
      if (refusal && !input.confirm) return refusal.text;
      // A dropped program stops at once and files nothing more; its started
      // parts close first, their work saved, and then it drops (INF-799).
      this.host.haltProgram(record.id);
      if (started.length > 0) {
        void (async () => {
          for (const part of started)
            await this.host.settling.closing.closeTask(part.id, {
              status: "dropped",
              reason: "superseded",
              actor,
              text: "superseded - its program was dropped",
            });
          this.dropTask(record.id, { ...input, confirm: true });
        })().catch((caught: unknown) => console.warn("[program] drop did not finish:", caught));
        const names = started.map((child) => child.key || child.id).join(", ");
        return `Dropping ${handle}: its program stopped, and its started ${started.length === 1 ? "part" : "parts"} ${names} close first, their work saved.`;
      }
    }
    if (started.length > 0) {
      const names = started.map((child) => `${child.key || child.id} "${child.title}"`).join(", ");
      return `Cannot drop ${handle}: ${started.length === 1 ? "its child has" : "children have"} started (${names}). Settle them first.`;
    }
    const refusal = this.options.tasks.graph.closeRefusal(record.id);
    if (refusal && !input.confirm) return refusal.text;
    const affected = [
      record.id,
      ...this.options.tasks.graph.descendants(record.id).map((c) => c.id),
    ];
    const dropped = this.host.settling.closing.closeAndPurge(affected, () =>
      this.options.tasks.dropWithChildren(record.id, {
        reason: input.reason,
        actor,
        ...(replacement ? { replacedBy: replacement.id } : {}),
      }),
    );
    this.host.cards.retireTaskCards(record.id, replacement ? "superseded" : "dropped");
    for (const child of dropped) this.host.cards.retireTaskCards(child.id, "superseded");
    const droppedStep = replacement && this.options.tasks.get(record.id)?.status === "dropped";
    const other = replacement ? replacement.key || replacement.id : "";
    const parts =
      dropped.length > 0
        ? `${dropped.length} ${dropped.length === 1 ? "child" : "children"} under it`
        : "";
    this.options.broadcastEvent({
      type: "firstmate_note",
      text:
        replacement && !droppedStep
          ? `"${record.title}" (${record.key}) is carried on by ${other}${parts ? `; dropped ${parts}` : ""}.`
          : `Dropped "${record.title}" (${record.key})${parts ? ` and ${parts}` : ""} - ${input.reason}.`,
    });
    this.host.cards.scheduleBroadcast();
    this.graphChanged();
    const named = dropped.map((child) => child.key || child.id).join(", ");
    if (droppedStep)
      // i18n-exempt: update_task result served to the first mate
      return `Dropped ${handle} as superseded. Any tasks waiting on it now wait on ${other}.${named ? ` Dropped ${named} as superseded.` : ""}`;
    if (replacement)
      return `Closed ${handle} as done: ${other} carries on its work.${named ? ` Dropped ${named} as superseded.` : ""}`;
    return dropped.length > 0
      ? `Dropped ${handle} and ${named} as superseded.`
      : `Dropped ${handle}.`;
  }
}

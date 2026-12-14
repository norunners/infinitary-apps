import { randomUUID } from "node:crypto";
import { latestValidationRun, validationAssignment } from "@shared/liveValidation";
import {
  isPlanCritique,
  PLAN_CRITIQUE_SOURCE,
  PLAN_CRITIQUE_VERDICT_SCHEMA,
} from "@shared/planCritique";
import { shortTaskTitle } from "@shared/taskTitle";
import { keepAppToolMentions, renderKeptAppToolMentions } from "../axi/appToolWords";
import { NOTHING_SPAWNED, type ReviewAssigned } from "../pi/crewTools";
import { tierFor } from "../routing/policy";
import type { RouteResult } from "../routing/router";
import { expectTaskProject, forgetTaskProject } from "../routing/taskProjects";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import { briefCarriesPictures } from "./crewBrief";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import type { TaskIntakeHost } from "./intake";
import { renderReviewBrief, type SpawnIntent } from "./intentBrief";
import { critiqueFacts } from "./planCritiqueFacts";
import {
  nameRunningModel,
  planCritiqueOf,
  recordCritiqueRun,
  refreshPlanCard,
} from "./planCritiques";
import { renderPlanCritiqueBrief } from "./planCritiqueWords";
import {
  acceptedValidationOf,
  carryPassedReview,
  storeFilesTree,
  taskChangeReader,
} from "./reviewCarry";
import { reviewPick, reviewPickLine } from "./reviewPick";
import { describeStatus } from "./settleService";
import { workspaceOf } from "./taskClose";
import { limitWaitFor } from "./useOnHold";
import { withBasisVerdict } from "./workShape";

/**
 * The independent reviews and plan critiques a task's change is read by:
 * the commission of each reviewer crewmate. `TaskIntake` builds it and
 * delegates its two public asks here.
 */
export class IntakeReviews {
  constructor(
    private readonly options: CrewSupervisorOptions,
    private readonly host: TaskIntakeHost,
    private readonly resolveTaskRef: (ref: string, param: string) => TaskRecord,
  ) {}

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
        this.refuseUnservedName(builder, handle, input.named, routed);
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
          ...(facts.changeLines ? { reviewLines: facts.changeLines } : {}),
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

  /**
   * A plan's critique (#426, docs/delivery-rigor.md "Critiquing a plan"): a
   * review child of a planning task that reads its plan card as shown, the
   * captain's words, its report and evidence - never its session - in a
   * fresh copy of the default branch, and answers with one typed verdict.
   * The captain's Critique press starts it; so does review_of naming a
   * planning task. Refused before a row exists when the planner has no plan
   * card up or a critique already runs; with no model to take it, nothing
   * starts and the line says so.
   */
  async commissionCritique(
    plannerRef: string,
    input: {
      started: "critique" | "first-mate";
      /** The words the captain sent with the press. */
      words?: string;
      /** The model the first mate's words named (override_model_id). */
      named?: string;
      /** The first mate's spawn: answered once the critique is recorded. */
      behind?: boolean;
    },
  ): Promise<{ taskId: string; crewmate: string; started?: Promise<void> }> {
    const planner = this.resolveTaskRef(plannerRef, "review_of");
    const handle = planner.key || planner.id;
    const record = planCritiqueOf(planner);
    const shown = record?.shown;
    const card = shown ? this.host.cards.get(shown.cardId) : undefined;
    if (!shown || !card || card.taskId !== planner.id)
      throw new Error(
        `${NOTHING_SPAWNED} ${handle} has no ready plan card up, so there is no plan to critique. A critique reads a planning task's plan card once it is up and asks nothing more.`,
      );
    const open = this.options.tasks.graph
      .children(planner.id)
      .find((child) => isPlanCritique(child.shape) && !TaskService.isClosed(child));
    if (open)
      throw new Error(
        `${NOTHING_SPAWNED} ${handle} already has a critique running: ${open.key || open.id} "${open.title}". Its findings reach the planner once it reports.`,
      );
    const taskId = randomUUID().slice(0, 8);
    const { facts, files } = critiqueFacts(
      this.options,
      this.host.cards,
      planner,
      card,
      input.words,
    );
    const brief = keepAppToolMentions(() => renderPlanCritiqueBrief(facts));
    const told = renderKeptAppToolMentions(brief, "tools");
    // i18n-exempt: a task title the critic and the record read, like a review's
    const title = shortTaskTitle(`Critique: ${planner.title}`);
    const asked = withBasisVerdict(this.options.tasks, {
      kind: "review",
      kind_source: PLAN_CRITIQUE_SOURCE,
      basis: planner.id,
      result_schema: PLAN_CRITIQUE_VERDICT_SCHEMA as unknown as Record<string, unknown>,
      ...(input.named ? { override_model_id: input.named } : {}),
    });
    // Independent: prefer another provider than the planner's, on its own computer (R9).
    const avoidProvider = this.options.router?.servedProvider(planner.id);
    const images = briefCarriesPictures(this.options.tasks, taskId, asked);
    const route = { ...(avoidProvider ? { avoidProvider } : {}), images };
    // The reviewer question reads the press's words and the standing directions first.
    const pick = input.named
      ? undefined
      : await reviewPick(this.options, this.host.placement, {
          builder: planner,
          reviewId: taskId,
          brief: told,
          shape: asked,
          route,
          started: input.started,
          ...(input.words ? { words: input.words } : {}),
        });
    // A critique never waits: a model a direction says to wait for stays a preference.
    const shape = pick ? { ...asked, review_model: pick.key } : asked;
    const unserved = (routed: RouteResult | undefined) =>
      !this.host.placement.startFindsModel(planner.deviceId ?? null, routed);
    expectTaskProject(this.options.tasks, taskId, planner.projectId ?? null);
    const routed = await this.host.placement
      .routeTask(taskId, told, shape, planner.deviceId ?? null, route, (routed) => {
        this.refuseUnservedName(planner, handle, input.named, routed);
        if (unserved(routed)) return;
        const raced = this.options.tasks.graph
          .children(planner.id)
          .find((child) => isPlanCritique(child.shape) && !TaskService.isClosed(child));
        if (raced) return;
        this.options.tasks.create({
          id: taskId,
          kind: "work",
          title,
          prompt: brief,
          intent: {
            // i18n-exempt: served to the critic crewmate as its goal
            goal: `Critique the plan "${planner.title}" and report one typed verdict.`,
            userWords: planner.intent?.userWords ?? "",
            constraints: [{ kind: "read-only" }],
          },
          repoId: planner.repoId,
          difficulty: routed?.bucket ?? tierFor(shape).bucket ?? null,
          shape,
          status: "active",
          // Delivery machinery of the planner, retired by its close (`retireDeliveryChildren`).
          parentId: planner.id,
        });
        this.options.tasks.placement.setDevice(taskId, planner.deviceId ?? null);
      })
      .finally(() => forgetTaskProject(this.options.tasks, taskId));
    const created = this.options.tasks.get(taskId);
    const model =
      routed?.choice && this.options.router
        ? this.options.router.modelLabel(routed.choice)
        : routed?.choice?.id;
    const run = planCritiqueOf(this.options.tasks.get(planner.id))?.run;
    const kept = run?.state === "running" && run.version === shown.version ? run : undefined;
    if (!created) {
      const notRun = unserved(routed) ? "no-model" : "failed";
      // i18n-exempt: an English why the record keeps; the card's line words it from notRun
      const why =
        notRun === "no-model"
          ? "no model can take it now"
          : "another critique of this plan started first";
      recordCritiqueRun(this.options.tasks, planner.id, {
        ...kept,
        cardId: shown.cardId,
        version: shown.version,
        state: "not-run",
        notRun,
        why,
        ...(input.words ? { words: input.words } : {}),
        at: this.host.now(),
      });
      refreshPlanCard(this.options.tasks, this.host.cards, planner.id);
      throw new Error(`${NOTHING_SPAWNED} The critique of ${handle} did not start: ${why}.`);
    }
    recordCritiqueRun(this.options.tasks, planner.id, {
      cardId: shown.cardId,
      version: shown.version,
      state: "running",
      reviewId: taskId,
      ...(model ? { model } : {}),
      ...(input.words ? { words: input.words } : {}),
      at: kept?.at ?? this.host.now(),
    });
    if (pick)
      this.options.tasks.note(taskId, reviewPickLine(pick, routed, this.options.router), {
        news: true,
      });
    // i18n-exempt: an English record note
    this.options.tasks.note(planner.id, `the plan's critique started: ${title}`, {
      news: true,
      data: { reviewTaskId: taskId },
    });
    refreshPlanCard(this.options.tasks, this.host.cards, planner.id);
    const start = () =>
      this.host.startTask({
        taskId,
        title,
        brief,
        repoId: planner.repoId,
        routed,
        fresh: true,
        ...(input.behind ? { asked: true } : {}),
        messageFiles: files,
      });
    const opened = () => {
      const served = this.host.runtime(taskId)?.session?.modelRef();
      const label = served && (this.options.router?.modelLabel(served) ?? served.id);
      nameRunningModel(this.options.tasks, this.host.cards, planner.id, taskId, label);
    };
    if (input.behind) {
      const started = this.host.startTaskBehind(taskId, title, start, input.named).then(opened);
      return { taskId, crewmate: "starting", started };
    }
    return start().then((out) => {
      opened();
      return out;
    });
  }

  /**
   * A review or critique never runs on another model than the one the
   * captain named: it has no queue to wait in, so nothing starts and the
   * first mate asks, as a start's named-model wait does.
   */
  private refuseUnservedName(
    builder: TaskRecord,
    handle: string,
    named: string | undefined,
    routed: RouteResult | undefined,
  ): void {
    if (!routed || !named) return;
    if (this.host.placement.servesNamed(named, builder.deviceId ?? null, routed)) return;
    const useOn = limitWaitFor({ options: this.options }, builder, routed);
    if (useOn)
      throw new Error(
        `${NOTHING_SPAWNED} The account that serves ${named} on ${handle}'s computer leaves its project out of its Use on. ${useOn.words} Ask the captain whether to allow it, or to review on another model: the same call without override_model_id starts it now.`,
      );
    throw new Error(
      `${NOTHING_SPAWNED} No sign-in on ${handle}'s computer serves ${named}, the model named for this review, so it would run on another model. Ask the captain whether to wait for ${named}, such as until they sign in to it there, or to review on another model: the same call without override_model_id starts it now.`,
    );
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
}

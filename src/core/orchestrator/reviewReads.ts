import {
  validationAssignment,
  validationRevision,
  validationStateRevision,
} from "@shared/liveValidation";
import { isHostAssessment } from "@shared/planCritique";
import { keepAppToolMentions, renderKeptAppToolMentions } from "../axi/appToolWords";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import { currentCarefulApproval, routineRepairReviewDeferred } from "./carefulRepair";
import type { CrewFacts } from "./crewFacts";
import type { PlacementRecord, TaskRuntime } from "./crewRuntime";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import type { WakeOpenReview } from "./reportWakes";
import { type ReviewBriefFacts, reviewBriefParts } from "./reviewBrief";
import { storeFilesTree } from "./reviewCarry";
import { readsBuilder } from "./reviewCopy";
import { type ReviewRead, renderReviewHandoff, reviewRead } from "./reviewHandoff";
import type { Reviews } from "./reviews";
import { innerFactsOf } from "./wakes";

/**
 * What a review turn serves of its assignment: the text, when it serves
 * any, and what the conversation holds once it read this turn.
 */
export type ReviewServed = { text?: string; read?: ReviewRead };

/** What the review owner reads from the supervisor that builds it. */
export interface ReviewReadsHost {
  readonly options: CrewSupervisorOptions;
  reviewFacts: Reviews["reviewFacts"];
  claimRepair: Reviews["claimRepair"];
  taskDelivery: CrewFacts["taskDelivery"];
}

/**
 * The reads of a builder and its independent review (delivery rigor phase 2):
 * which review is open, whether its next turn re-reads, which builder it
 * reads, and the brief a review turn starts from.
 */
export class ReviewReads {
  constructor(private readonly host: ReviewReadsHost) {}

  /**
   * The live review task of a builder, if one is open (delivery rigor phase
   * 2). A repair assessment (FI3-663) is not its review.
   */
  openReviewOf(builderId: string): TaskRecord | undefined {
    return this.host.options.tasks.graph
      .openChildren(builderId)
      .find(
        (record) =>
          !TaskService.isClosed(record) &&
          record.shape?.kind === "review" &&
          !isHostAssessment(record.shape),
      );
  }

  /**
   * A builder's open review whose last verdict - recorded from that very
   * review - was findings or blocked, while no cap holds its re-reviews:
   * the builder's next report may bring the head it re-reviews.
   */
  reviewToReread(builder: TaskRecord, currentHead?: string): WakeOpenReview | undefined {
    const verdict = builder.delivery?.reviewVerdict;
    if (verdict !== "findings" && verdict !== "blocked") return undefined;
    const open = this.openReviewOf(builder.id);
    if (!open || this.host.options.tasks.graph.verdictReviewOf(builder)?.id !== open.id)
      return undefined;
    const approval = currentCarefulApproval(builder);
    if (
      currentHead &&
      approval &&
      open.createdAt <= approval.at &&
      routineRepairReviewDeferred(builder, currentHead)
    )
      return undefined;
    const head = builder.delivery?.reviewSha;
    return {
      key: open.key || open.id,
      verdict,
      ...(head ? { head } : {}),
      ...(builder.delivery?.liveValidation
        ? {
            evidenceRevision: open.delivery?.validationAssignment?.revision ?? 0,
            currentEvidenceRevision: validationRevision(builder.delivery.liveValidation),
            stateRevision: open.delivery?.validationAssignment?.stateRevision ?? 0,
            currentStateRevision: validationStateRevision(builder.delivery.liveValidation),
          }
        : {}),
    };
  }

  /** The builder a review task reads: its parent, the one stored join. */
  reviewBuilderOf(record: PlacementRecord | undefined): TaskRecord | undefined {
    if (!readsBuilder(record) || !record?.parentId) return undefined;
    return this.host.options.tasks.get(record.parentId);
  }

  /**
   * Refresh only between review turns; never move a checkout under a running reviewer.
   * A turn whose `rows` open a new conversation is served the assignment even when it
   * is still the first one, unless the restart reason carries the review section itself:
   * a review's carries only the rest of its brief (`CrewSessions.recordRestart`).
   * `held` is what this very conversation already read of its assignment: a turn then
   * serves only what changed since (`renderReviewHandoff`), and nothing when nothing did.
   */
  async refreshReview(
    task: TaskRuntime,
    rows: readonly number[] = [],
    held?: ReviewRead,
  ): Promise<ReviewServed | undefined> {
    const restarted = rows.some((id) => {
      const facts = this.host.options.inbox.get(id)?.facts;
      return facts?.kind === "conversation-restart" && (!facts.brief || facts.reviewRest === true);
    });
    const review = this.host.options.tasks.get(task.id);
    const builder = this.reviewBuilderOf(review);
    if (!review || !builder) return undefined;
    if ((review.deviceId ?? null) !== (builder.deviceId ?? null))
      throw new Error(
        "This review started on another computer. Close it and commission a new review on the builder's computer.",
      );
    // A new conversation read nothing of the assignment, whatever the old one held.
    const read = restarted ? undefined : held;
    // The first assignment is already prepared and briefed at commission.
    // Keep it through retries while the builder's head is still that one;
    // a turn after a first turn that ended with no report, such as a
    // provider failure, takes the builder's newer commit like any later
    // turn (INF-3141). A head that cannot be read then keeps the prepared one.
    const firstAssignment = Boolean(review.delivery?.headSha && !review.outcome);
    const facts = await this.host.reviewFacts(builder, read?.head).catch((caught: unknown) => {
      if (firstAssignment) return undefined;
      throw caught;
    });
    if (!facts) {
      const kept = restarted ? renderKeptAppToolMentions(review.prompt) : "";
      return kept ? { text: kept } : undefined;
    }
    if (firstAssignment && !restarted && facts.headSha === review.delivery?.headSha)
      return this.briefedRead(review, builder, facts);
    const approval = currentCarefulApproval(builder);
    if (
      approval &&
      review.createdAt <= approval.at &&
      rows.some((id) => this.host.options.inbox.get(id)?.facts?.kind === "review-handoff") &&
      routineRepairReviewDeferred(builder, facts.headSha)
    )
      return undefined;
    this.host.options.tasks.delivery.recordChangeEvidence(review.id, {
      validationAssignment: validationAssignment(builder.delivery?.liveValidation, facts.headSha),
    });
    const previousHead = review.delivery?.headSha;
    if (!review.intent) throw new Error("The review has no recorded brief to refresh.");
    if (facts.headSha !== previousHead) {
      const base = {
        task: builder.id,
        headSha: facts.headSha,
        ...(previousHead ? { previousHead } : {}),
      };
      if (review.deviceId) {
        await this.host.options.machines?.prepare(review.deviceId, review.id, review.repoId, base);
      } else {
        task.workspace = await this.host.options.workspace.createTaskWorktree(
          review.id,
          review.repoDir,
          base,
          undefined,
          review.branch || undefined,
        );
      }
      this.host.options.tasks.delivery.recordChangeEvidence(
        review.id,
        {
          headSha: facts.headSha,
          ...(facts.changeReading
            ? { reviewChange: facts.changeReading }
            : { reviewChange: undefined }),
          reviewLines: facts.changeLines,
        },
        {
          kind: "review",
          text: `review assigned at ${facts.headSha.slice(0, 7)}`,
          feed: false,
        },
      );
      storeFilesTree(this.host.options.tasks, builder.id, facts.headSha, facts.filesTree);
    }
    // A review assigned at a repair's version its crewmate declared unknown settles that repair.
    if (facts.repair) this.host.claimRepair(builder.id, review.id, facts.headSha);
    const built = this.briefParts(review, builder, facts);
    if (read) {
      // The same conversation read an earlier assignment: only what changed since.
      const text = renderReviewHandoff({
        built,
        facts: this.scoped(review, facts),
        read,
        builder: builder.key || builder.id,
        reportCarried: rows.some((id) => {
          const row = innerFactsOf(this.host.options.inbox.get(id)?.facts);
          return row?.kind === "review-handoff" && row.excerpt === facts.builderReport;
        }),
      });
      return text === undefined
        ? undefined
        : { text, read: reviewRead(built, this.scoped(review, facts)) };
    }
    // The whole assignment, on every turn of a conversation that holds none of it: the turn
    // leaves it out only when its conversation already read this very one (`CrewTurns.runTurn`,
    // `heldAssignment`), so a prompt that failed before the model read it sends it again.
    return {
      text: built.parts.flatMap((part) => part.lines).join("\n"),
      read: reviewRead(built, this.scoped(review, facts)),
    };
  }

  /** The scope set at commission holds for every turn (INF-401). */
  private scoped(review: TaskRecord, facts: ReviewBriefFacts): ReviewBriefFacts {
    const passedHead = review.delivery?.passedHead;
    return passedHead ? { ...facts, passedHead } : facts;
  }

  private briefParts(review: TaskRecord, builder: TaskRecord, facts: ReviewBriefFacts) {
    if (!review.intent) throw new Error("The review has no recorded brief to refresh.");
    return reviewBriefParts(
      review.intent,
      this.host.taskDelivery(builder.id) ?? "local-only",
      this.scoped(review, facts),
    );
  }

  /**
   * The first assignment its commission briefed, as the conversation holds it
   * once it read its brief: only when the review section the brief served is
   * this very assignment, so a later handoff is the difference against what
   * was actually served.
   */
  private briefedRead(
    review: TaskRecord,
    builder: TaskRecord,
    facts: ReviewBriefFacts,
  ): ReviewServed | undefined {
    if (!review.intent) return undefined;
    const joined = () =>
      this.briefParts(review, builder, facts)
        .parts.flatMap((part) => part.lines)
        .join("\n");
    // The commission kept the brief with its tool mentions unrendered; this turn reads its own words.
    if (keepAppToolMentions(joined) !== review.prompt) return undefined;
    return {
      read: reviewRead(this.briefParts(review, builder, facts), this.scoped(review, facts)),
    };
  }
}

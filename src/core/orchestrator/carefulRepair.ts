import { readyPresentation } from "@shared/changePresentation";
import * as m from "@shared/i18n/messages.generated";
import {
  demonstrated,
  gapPermission,
  latestValidationRun,
  observationEvidence,
  runWithCarried,
} from "@shared/liveValidation";
import {
  LIVE_VALIDATION_RESULT_WORDS,
  type LiveValidationSummary,
  liveValidationSummary,
} from "@shared/liveValidationSummary";
import { currentChange } from "../storage/changeProjection";
import type {
  CarefulApproval,
  CompletionOffer,
  MergeRepairStep,
  TaskRecord,
} from "../storage/taskRecords";
import { TaskGraph } from "../tasks/taskGraph";
import type { TaskService } from "../tasks/taskService";
import { acceptedValidationOf, reviewCoversHead, sameFilesOf } from "./reviewCarry";

function sameTarget(a: CarefulApproval["target"], b: CarefulApproval["target"]): boolean {
  return (
    a.repoId === b.repoId &&
    a.origin === b.origin &&
    a.branch === b.branch &&
    a.prNumber === b.prNumber &&
    a.base === b.base
  );
}

export function recordCarefulClick(
  tasks: TaskService,
  record: TaskRecord | undefined,
  cardId: string,
  offerId: string,
  at: number,
): void {
  const ledger = record?.delivery?.presentation;
  const offer = record?.delivery?.completionOffers?.find(
    (entry) => entry.cardId === cardId && entry.offerId === offerId,
  );
  if (
    !record ||
    !offer ||
    (offer.prNumber === undefined && offer.presentationRevision === undefined)
  )
    return;
  const ready = readyPresentation(ledger);
  const story = ledger?.revisions.find((item) => item.revision === ready?.revision);
  const { repoId, branch } = record;
  if (
    !offer.destination &&
    repoId &&
    branch &&
    story &&
    "kind" in story.destination &&
    story.destination.kind === "local" &&
    story.destination.project === repoId &&
    story.head === offer.headSha &&
    story.revision === offer.presentationRevision
  ) {
    recordCarefulApproval(
      tasks,
      record,
      { ...offer, destination: { repoId, branch, origin: "" } },
      at,
    );
  } else recordCarefulApproval(tasks, record, offer, at);
}

/** The captain's click on a merge card's merge action: the careful decision, then the click itself. */
export function recordMergeClick(
  tasks: TaskService,
  record: TaskRecord | undefined,
  card: { id: string; taskId?: string; offerId?: string },
  at: number,
): void {
  if (!card.offerId) return;
  recordCarefulClick(tasks, record, card.id, card.offerId, at);
  tasks.delivery.recordMergeClick(card.taskId as string, card.id, card.offerId);
}

/** Called by the host only inside a captain merge decision, never an automatic approval. */
export function recordCarefulApproval(
  tasks: TaskService,
  record: TaskRecord,
  offer: CompletionOffer,
  at: number,
): void {
  const { delivery } = record;
  const change = record.branch && currentChange(delivery, record.branch);
  const run = latestValidationRun(delivery?.liveValidation);
  if (
    !offer.destination ||
    !change ||
    change.branch !== offer.destination.branch ||
    change.number !== offer.prNumber ||
    offer.destination.repoId !== (delivery?.checkTarget?.repoId ?? record.repoId) ||
    offer.retired ||
    !run ||
    !delivery?.reviewSha ||
    tasks.policiesOf(record)?.rigor.value !== "reviewed" ||
    !reviewCoversHead(delivery, offer.headSha) ||
    !acceptedValidationOf(delivery, offer.headSha).ready
  )
    return;
  const target = {
    ...offer.destination,
    prNumber: offer.prNumber,
    base: delivery.checkTarget?.base ?? delivery.prBase,
  };
  tasks.delivery.recordChangeEvidence(record.id, {
    carefulApprovals: [
      ...(delivery.carefulApprovals ?? []).filter((item) => !sameTarget(item.target, target)),
      {
        offerId: offer.offerId,
        at,
        target,
        head: offer.headSha,
        reviewHead: delivery.reviewSha,
        proofHead: run.head,
        proofRevision: run.revision,
        scenarioRevision: run.scenarioRevision,
        scope: "same-change",
      },
    ],
  });
}

/**
 * A standing captain approval kept by a build that recorded no careful
 * approval at its click (INF-10745, "reuse verifiable history"): it counts
 * only when its clicked offer's version is the one a passed review covered
 * before the click, with proof accepted there, exactly as the click would
 * have recorded it now. Anything the record cannot show - an app approval,
 * a reviewed pull request's merge, an offer missing or at another version,
 * a review read after the click, or a careful decision this offer already
 * has - records nothing and keeps the ordinary review path.
 */
export function adoptCarefulHistory(tasks: TaskService, record: TaskRecord): void {
  const delivery = record.delivery;
  const kept = delivery?.mergeAuthorization;
  if (
    !delivery ||
    !kept ||
    kept.status !== "standing" ||
    kept.issuer !== "captain" ||
    kept.review ||
    delivery.carefulApprovals?.some((item) => item.offerId === kept.card.offerId) ||
    delivery.reviewedAt === undefined ||
    delivery.reviewedAt > kept.at
  )
    return;
  const offer = delivery.completionOffers?.find(
    (item) => item.cardId === kept.card.id && item.offerId === kept.card.offerId,
  );
  if (!offer || offer.headSha !== kept.approvedHead) return;
  recordCarefulClick(tasks, record, kept.card.id, kept.card.offerId, kept.at);
}

export function currentCarefulApproval(
  record: TaskRecord | undefined,
): CarefulApproval | undefined {
  if (!record?.branch || !record.delivery) return undefined;
  const { delivery } = record;
  const change = currentChange(delivery, record.branch);
  const repoId = delivery.checkTarget?.repoId ?? record.repoId;
  return delivery.carefulApprovals?.findLast(
    (item) =>
      !item.ended &&
      item.target.repoId === repoId &&
      item.target.branch === change.branch &&
      item.target.prNumber === change.number &&
      item.target.base === (delivery.checkTarget?.base ?? delivery.prBase) &&
      item.scenarioRevision === delivery.liveValidation?.scenarioRevision &&
      !delivery.completionOffers?.some((offer) => offer.offerId === item.offerId && offer.retired),
  );
}

export function carefulRepairFrom(approval: CarefulApproval): string {
  return approval.repair?.toHead ?? approval.head;
}

export function carefulRepairHistory(
  record: TaskRecord,
  approval: CarefulApproval,
  step: MergeRepairStep,
  detached = false,
): Pick<NonNullable<TaskRecord["delivery"]>, "carefulApprovals"> {
  const { fromHead, toHead, impact, validation, at } = step;
  return {
    carefulApprovals: record.delivery?.carefulApprovals?.map((item) =>
      item.offerId === approval.offerId
        ? {
            ...item,
            ...(detached ? { pendingAssessment: impact === "unknown" ? step : undefined } : {}),
            repair: { fromHead, toHead, impact, validation, at },
          }
        : item,
    ),
  };
}

export function recordCarefulRepair(
  tasks: TaskService,
  record: TaskRecord,
  approval: CarefulApproval,
  step: MergeRepairStep,
  detached = false,
): void {
  tasks.delivery.recordChangeEvidence(
    record.id,
    carefulRepairHistory(record, approval, step, detached),
  );
}

/** The declaration changes review routing only; merge authority remains with the settle owners. */
export function carefulRepairSkipsReview(
  approval: CarefulApproval | undefined,
  head: string,
): boolean {
  const repair = approval?.repair;
  if (!repair || repair.toHead !== head || approval.ended) return false;
  return (
    repair.impact === "none" ||
    (repair.impact === "changed-work" && approval.scope === "same-change")
  );
}

/** The story can display historical review and a builder's repair checks without a new verdict. */
export function carefulRepairValidation(
  record: TaskRecord | undefined,
  head: string,
): LiveValidationSummary | undefined {
  if (!record) return undefined;
  const approval = currentCarefulApproval(record);
  const state = record.delivery?.liveValidation;
  if (
    !approval ||
    !state ||
    !carefulRepairSkipsReview(approval, head) ||
    !routineRepairReviewDeferred(record, head)
  )
    return undefined;
  const initial = liveValidationSummary(
    {
      ...state,
      runs: runWithCarried(
        state,
        state.runs.find(
          (run) => run.revision === approval.proofRevision && run.head === approval.proofHead,
        ),
      ),
      reviews: state.reviews.filter((review) => review.at <= approval.at),
    },
    approval.head,
    false,
    sameFilesOf(record?.delivery),
  );
  if (!initial?.verdict) return undefined;
  const repair = state.runs.findLast(
    (run) => run.head === head && run.scenarioRevision === state.scenarioRevision,
  );
  if (
    (approval.repair?.impact === "changed-work" &&
      !repair &&
      state.scenarios.some((scenario) => scenario.importance === "required")) ||
    (repair &&
      (repair.completion !== "complete" ||
        repair.verdict === "no-go" ||
        repair.observations.some((observation) => observation.result === "fail") ||
        state.scenarios.some((scenario) => {
          const observation = repair.observations.find((item) => item.scenario === scenario.id);
          return (
            scenario.importance === "required" &&
            !(
              observation &&
              (demonstrated(observation) || gapPermission(state, scenario, observation))
            )
          );
        })))
  )
    return undefined;
  const label = m.mergeRepairValidationLabel();
  const line = m.mergeRepairValidationLine({
    review: approval.reviewHead.slice(0, 7),
    proof: approval.proofHead.slice(0, 7),
    repair: head.slice(0, 7),
  });
  const { verdict: _verdict, ...historical } = initial;
  return {
    ...historical,
    label,
    line,
    reason: line,
    live: repair?.observations.filter(demonstrated).length ?? 0,
    revision: repair?.revision ?? initial.revision,
    rows: initial.rows.map((row) => {
      const observed = repair?.observations.find((item) => item.scenario === row.id);
      return observed
        ? {
            ...row,
            result: demonstrated(observed)
              ? LIVE_VALIDATION_RESULT_WORDS.passedLive
              : observed.result === "pass"
                ? LIVE_VALIDATION_RESULT_WORDS.supporting
                : LIVE_VALIDATION_RESULT_WORDS.notRun,
            reason: [observed.actual, observed.reason, ...observed.unproven, ...observed.standIns]
              .filter(Boolean)
              .join("\n"),
            evidence: observationEvidence(state, repair, observed),
          }
        : { ...row, result: m.mergeRepairValidationEarlier({ result: row.result }) };
    }),
  };
}

/** A candidate can go to the declaration before anyone decides that it is the same change. */
export function routineRepairReviewDeferred(record: TaskRecord, head: string): boolean {
  const approval = currentCarefulApproval(record);
  if (!approval || head === approval.head || approval.attestationHead === head) return false;
  const kept = record.delivery?.mergeAuthorization;
  if (
    kept &&
    (kept.status === "revoked" || (kept.guidance && kept.guidance.latest > kept.guidance.declared))
  )
    return false;
  const live = record.delivery?.liveValidation;
  if (
    live?.permissions.some(
      (item) =>
        item.request.kind === "effect" && item.request.head === head && item.state === "requested",
    )
  )
    return false;
  if (approval.repair?.toHead === head)
    return approval.repair.impact === "unknown" || carefulRepairSkipsReview(approval, head);
  if (!kept) return true;
  // The kept approval and the careful history must name the same newest
  // version: once a repair moved one without the other, no declaration can
  // qualify here again, so the ordinary review path is the only way on.
  return (
    kept.status === "standing" &&
    kept.target.branch === approval.target.branch &&
    kept.target.prNumber === approval.target.prNumber &&
    TaskGraph.newestApproved(kept) === carefulRepairFrom(approval)
  );
}

export function detachedRepairAssessment(record: TaskRecord | undefined) {
  const approval = currentCarefulApproval(record);
  return approval?.pendingAssessment ? { approval, repair: approval.pendingAssessment } : undefined;
}

export function requireRepairAttestation(
  tasks: TaskService,
  record: TaskRecord,
  approval: CarefulApproval,
  head: string,
): void {
  if (approval.attestationHead === head) return;
  tasks.delivery.recordChangeEvidence(record.id, {
    carefulApprovals: record.delivery?.carefulApprovals?.map((item) =>
      item.offerId === approval.offerId ? { ...item, attestationHead: head } : item,
    ),
  });
}

export function endedCarefulHistory(record: TaskRecord, offerId?: string) {
  const approvals = record.delivery?.carefulApprovals;
  if (!approvals?.some((item) => !item.ended && (!offerId || item.offerId === offerId))) return {};
  return {
    carefulApprovals: approvals.map((item) =>
      !offerId || item.offerId === offerId ? { ...item, ended: true as const } : item,
    ),
  };
}

export function endCarefulApproval(tasks: TaskService, record: TaskRecord, offerId?: string): void {
  const history = endedCarefulHistory(record, offerId);
  if (history.carefulApprovals) tasks.delivery.recordChangeEvidence(record.id, history);
}

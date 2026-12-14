import { formatDurationShort } from "@shared/quotaSignals";
import type { Rigor } from "@shared/rigor";
import type { TaskDelivery, TaskRecord } from "../storage/taskRecords";
import { reviewCoversHead } from "./reviewCarry";

/** The committed version of Careful work that waits for its independent review. */
export type CarefulReviewOwed = { head: string };

/** The version a Careful builder's branch held commits of its own at, and when its report read it. */
export type CommittedVersion = { head: string; at: number };

/**
 * Careful work committed with no review open (INF-7116 fix 3): the task's
 * rigor is Careful, its branch held commits of its own at the version its
 * last report read, no passed review covers that version and no review of
 * the task is open. The host starts no Careful review by itself, so only
 * the first mate can start one; this is the typed fact that wakes it. A
 * review task reads a change and owes no review of its own.
 *
 * A review started or a verdict recorded since that read judges a later
 * version than the kept one, so the kept version owes nothing until the
 * next report reads it again: fix rounds that end in closing text never
 * refresh it.
 */
export function carefulReviewOwed(input: {
  rigor: Rigor | undefined;
  kind: string | undefined;
  committed: CommittedVersion | undefined;
  reviewOpen: boolean;
  /**
   * When the latest review of the task started, closed ones included. Read
   * only once the cheaper facts leave a version owing, because the first
   * mate's roster asks every task's witnesses and must not walk children.
   */
  reviewStartedAt: () => number | undefined;
  delivery: TaskDelivery | null | undefined;
}): CarefulReviewOwed | undefined {
  const { committed } = input;
  if (input.rigor !== "reviewed" || input.kind === "review") return undefined;
  if (!committed || input.reviewOpen) return undefined;
  const reviewedAt = input.delivery?.reviewedAt;
  if (reviewedAt !== undefined && reviewedAt >= committed.at) return undefined;
  if (reviewCoversHead(input.delivery, committed.head)) return undefined;
  const reviewStartedAt = input.reviewStartedAt();
  if (reviewStartedAt !== undefined && reviewStartedAt >= committed.at) return undefined;
  return { head: committed.head };
}

/**
 * A review of the task whose start was refused (`TaskStarts.returnStart`'s
 * failed outcome: a start notice and back on request), such as one refused
 * because its account's allowance was spent. Nothing retries it, so it
 * reads nothing and counts as no open review; only the first mate's start
 * of that same review clears it. `waitedMs` runs from its first refusal.
 */
export type UnstartedReview = { key: string; reason: string; waitedMs: number };

/** The refusal reason of a review child whose start failed, when it is one. */
export function refusedReviewStart(
  child: Pick<TaskRecord, "shape" | "status" | "startNotice" | "startPolicy" | "startedAt">,
): string | undefined {
  if (child.shape?.kind !== "review" || child.status !== "open") return undefined;
  if (child.startPolicy !== "on-request" || child.startedAt != null) return undefined;
  return startNoticeReason(child.startNotice);
}

function startNoticeReason(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as { reason?: unknown };
    return typeof parsed.reason === "string" && parsed.reason.length > 0
      ? parsed.reason
      : undefined;
  } catch {
    return undefined;
  }
}

/** What the first mate is told of a refused review, in a wake or its crew line. */
export function unstartedReviewWords(review: UnstartedReview): string {
  // i18n-exempt: served to the first mate, stays English
  return `its review ${review.key} could not start (${review.reason}) and has waited ${formatDurationShort(review.waitedMs)} since its start was first refused; nothing retries it, so start ${review.key} when it can rather than filing another review`;
}

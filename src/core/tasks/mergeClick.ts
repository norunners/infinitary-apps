import type { TaskRecord } from "../storage/taskRecords";

/** The kept merge approval its own merge spent, when one did. */
function spentApproval(record: TaskRecord) {
  const approval = record.delivery?.mergeAuthorization;
  return approval?.status === "consumed" && approval.receipt ? approval : undefined;
}

/**
 * The merge card offer the captain's own click merged a task's change by. A
 * kept approval says it when the merge spent one: the captain's, never the
 * app's autonomy. A merge with no kept approval - a local branch, or a host
 * with no checks to keep one for - is the captain's when the captain's own
 * settle closed it (`closedBy`), from the merge card their click recorded
 * (`TaskDelivery.mergeClick`). Absent for a merge the app or the first mate
 * made. The after-merge filing and the settle's account of steps that card
 * showed both read the click here, so they never disagree about it.
 */
export function captainMergeCard(
  record: TaskRecord,
  closedBy: string | undefined,
): { id: string; offerId: string } | undefined {
  const spent = spentApproval(record);
  if (spent) return spent.issuer === "captain" ? spent.card : undefined;
  const click = record.delivery?.mergeClick;
  return closedBy === "captain" && click ? { id: click.cardId, offerId: click.offerId } : undefined;
}

/**
 * The captain's own click that merged a task's change (`captainMergeCard`),
 * and the story revision its card showed. Absent for a merge the app or the
 * first mate made, or a click whose card offer was not recorded.
 */
export function captainMergeClick(
  record: TaskRecord,
  closedBy: string | undefined,
): { card: string; revision: number } | undefined {
  const card = captainMergeCard(record, closedBy);
  if (!card) return undefined;
  const revision = spentApproval(record)
    ? clickedStoryRevision(record)
    : record.delivery?.completionOffers?.find(
        (offer) => offer.cardId === card.id && offer.offerId === card.offerId,
      )?.presentationRevision;
  return revision === undefined ? undefined : { card: card.id, revision };
}

/**
 * The story revision whose after-merge steps a merge carries: the one the
 * clicked merge card showed, or without a kept click, the revision
 * published where the destination keeps a description, otherwise the
 * completion this app keeps.
 */
export function mergedStoryRevision(record: TaskRecord): number | undefined {
  const ledger = record.delivery?.presentation;
  return clickedStoryRevision(record) ?? (ledger?.published ?? ledger?.completion)?.revision;
}

/**
 * The story revision the clicked merge card showed (INF-3623): a story
 * revised after the click merges, but its steps stay the card's until a new
 * merge card shows them. Only an approval that stands or that its own merge
 * spent: one that ended another way names a card the task no longer merges
 * by. Undefined for a review approval, an approval for another branch than
 * `branch` (the story's own by default), or a click whose card offer was not
 * recorded. Saving a story keeps this revision (`ChangePresentations.save`)
 * and the merge reads its steps, so the two agree on which one was clicked.
 */
export function clickedShownRevision(
  record: TaskRecord,
  branch = record.delivery?.presentation?.branch ?? record.branch,
): number | undefined {
  const approval = record.delivery?.mergeAuthorization;
  if (approval?.status !== "standing" && approval?.status !== "consumed") return undefined;
  if (approval.review) return undefined;
  if (approval.target.branch !== branch) return undefined;
  return record.delivery?.completionOffers?.find(
    (offer) => offer.cardId === approval.card.id && offer.offerId === approval.card.offerId,
  )?.presentationRevision;
}

/** The saved story revision that carries the clicked card's revision now (`keptRevision`). */
function clickedStoryRevision(record: TaskRecord): number | undefined {
  return keptRevision(record, clickedShownRevision(record));
}

/**
 * The saved revision that carries a card's shown revision now, for a story
 * saved before saving kept the clicked revision: an accepted repair had the
 * host save the shown story again at the repaired version, with the same
 * words, as a new revision naming it by `refreshOf`, and the save pruned the
 * shown one (INF-8706: a batched merge after a repair filed none of its
 * clicked card's after-merge steps). The shown revision itself when no save carries it.
 */
function keptRevision(record: TaskRecord, shown: number | undefined): number | undefined {
  const ledger = record.delivery?.presentation;
  if (shown === undefined || !ledger) return shown;
  if (ledger.revisions.some((story) => story.revision === shown)) return shown;
  const refreshed = [ledger.published, ledger.publication, ledger.completion].find(
    (bound) => bound?.refreshOf === shown,
  );
  return refreshed && ledger.revisions.some((story) => story.revision === refreshed.revision)
    ? refreshed.revision
    : shown;
}

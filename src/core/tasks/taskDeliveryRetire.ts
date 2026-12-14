import { storyAtOrigin } from "@shared/presentationDestination";
import { currentChange, storyLedgers } from "../storage/changeProjection";
import type { TaskDelivery, TaskRecord } from "../storage/taskRecords";

/** An address change must not resurrect an old completion offer or review boundary. */
export function deliveryRetiredAtOrigin(
  task: TaskRecord,
  repoId: string,
  former: string,
  next: string | null,
): Partial<TaskDelivery> | undefined {
  const ledgers = task.repoId === repoId ? storyLedgers(task.delivery) : [];
  const kept = ledgers.filter((ledger) => {
    const story = ledger.revisions.at(-1);
    return (
      !story ||
      !storyAtOrigin(story.destination, former) ||
      storyAtOrigin(story.destination, next) ||
      (task.delivery?.publicationOrigin != null &&
        storyAtOrigin(story.destination, task.delivery.publicationOrigin))
    );
  });
  const retired = ledgers.filter((ledger) => !kept.includes(ledger));
  const offers = task.delivery?.completionOffers;
  const completionOffers = offers?.map((offer) => {
    const { destination: bound, presentationRevision } = offer;
    const moved = bound
      ? bound.repoId === repoId &&
        bound.origin === former &&
        task.delivery?.publicationOrigin !== former
      : presentationRevision !== undefined &&
        retired.some(
          (ledger) =>
            (ledger.branch ?? task.branch) === currentChange(task.delivery, task.branch).branch &&
            (ledger.revisions.at(-1)?.revision ?? 0) >= presentationRevision,
        );
    return moved && !offer.retired ? { ...offer, retired: true as const } : offer;
  });
  const approvals = task.delivery?.carefulApprovals;
  const carefulApprovals = approvals?.map((item) =>
    item.target.repoId === repoId &&
    item.target.origin === former &&
    task.delivery?.publicationOrigin !== former &&
    !item.ended
      ? { ...item, ended: true as const }
      : item,
  );
  const movedOffer = completionOffers?.some((offer, i) => offer !== offers?.[i]);
  const retireLedgers = task.repoId === repoId && (retired.length || movedOffer);
  if (
    !retireLedgers &&
    !movedOffer &&
    !carefulApprovals?.some((item, i) => item !== approvals?.[i])
  )
    return undefined;
  return {
    ...(retireLedgers
      ? { presentation: undefined, presentations: kept.length ? kept : undefined }
      : {}),
    ...(movedOffer ? { completionOffers } : {}),
    carefulApprovals,
  };
}

import { type Card, mergeEffectOf } from "@shared/cards";
import { heldMerges } from "@shared/mergeHeld";
import type { CardStore } from "../storage/cardStore";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import { JOB_BOUND_MS } from "./idleLadder";
import type { Witnesses } from "./reportSort";

/**
 * The typed fact that keeps a reworked merge card in its close-out wait
 * (INF-6241; docs/card-threads.md, "A reworked merge card"):
 *
 * - `job`: a background job of the crewmate's runs;
 * - `turn`: the crewmate's turn is running;
 * - `read`: the change has not been read since the crewmate's work ended,
 *   so a push from its shell is not known yet;
 * - `tip`: the task's working copy holds commits past the version the card
 *   shows that were never pushed (`TaskDelivery.unpushed`, INF-8206), or,
 *   on a local-only change, its committed tip read since the card's version
 *   was offered is no version the card offers (`TaskDelivery.localTip`,
 *   #483), so the captain would see the card before the version their reply
 *   asked for;
 * - `checks`: a check watch or a run watch stands on the task;
 * - `wake`: a wake waits for the crewmate on a lane that can deliver it.
 *
 * `job` and `turn` hold before the version is compared: a push may still
 * come from that work, and a read taken while it runs can miss it, so only
 * the read after that work ends decides whether the change moved. The job
 * hold ends at the background-job bound (`JOB_BOUND_MS`), as the idle
 * ladder's does: past it, a card with no newer version returns. The tip
 * hold ends at the same bound counted from the captain's reply, so a
 * crewmate that never pushes, or never shows its revised card, cannot keep
 * the card away for good.
 */
export type ReworkHold = "job" | "turn" | "read" | "tip" | "checks" | "wake";

/**
 * What holds the card, and whether the record already shows the newer
 * version with its checks watched: the timeline's note says the card waits
 * for those checks, whatever the crewmate's work holds it for meanwhile.
 */
export type ReworkVerdict = { hold: ReworkHold; checking: boolean };

export type ReworkHoldHost = {
  now(): number;
  tasks: Pick<TaskService, "get">;
  cardStore: Pick<CardStore, "lastAvailableOffer">;
  /** The read after the crewmate's newest turn has not finished (`CheckWatcher.afterTurnReadOwed`). */
  readOwed(record: TaskRecord): boolean;
  /** A background job of the crewmate's runs inside its bound (`IdleLadder.jobInBound`). */
  jobRunning(taskId: string): boolean;
  /** Read only at the wake step: gathering them scans cards and the inbox. */
  witnesses(
    taskId: string,
  ): Pick<Witnesses, "deliverable" | "accountHeld" | "outOfReach"> | undefined;
  /** The lane is stuck at its provider until the first mate answers. */
  stuck(taskId: string): boolean;
  /** The task's computer must be updated before it takes a turn. */
  waitsForUpdate(taskId: string): boolean;
};

/**
 * What holds a crewmate's merge card back at its close-out, or undefined
 * when it returns as every other card does. Only a merge card of the task's
 * own change, under a captain's reply, is ever held: while its crewmate's
 * work or the read after it is pending, while its working copy holds
 * commits past the card's version that were never pushed or, on a
 * local-only change, a commit its card does not offer yet, then while its
 * change is at a newer version than the one the card showed. Every fact is
 * read from the record, never from anyone's words, so a restart derives
 * the same hold.
 */
export function reworkHold(card: Card, host: ReworkHoldHost): ReworkVerdict | undefined {
  if (card.author !== "crewmate" || !card.taskId || !card.lifecycleId) return undefined;
  if (card.sentBackAt === undefined || !ownMerge(card)) return undefined;
  const record = host.tasks.get(card.taskId);
  if (!record || TaskService.isClosed(record)) return undefined;
  const delivery = record.delivery;
  if (!delivery || delivery.checkTarget) return undefined;
  // The version the stage showed the captain: a revision written since
  // reaches the stage only with the card's return.
  const shownOffer = host.cardStore.lastAvailableOffer(card.id, card.lifecycleId) ?? card.offerId;
  const offer = delivery.completionOffers?.find(
    (entry) => entry.cardId === card.id && entry.offerId === shownOffer,
  );
  if (!offer || offer.retired) return undefined;
  if (offer.destination && offer.destination.branch !== record.branch) return undefined;
  const newer = delivery.headSha !== undefined && delivery.headSha !== offer.headSha;
  const watched = delivery.ciWatch !== undefined || (delivery.runWatches?.length ?? 0) > 0;
  // The working copy's tip, when it is past both the card's version and the
  // pushed one: read against the pushed version the record holds now.
  const unpushed = delivery.unpushed;
  // A local change's committed tip, read since the shown version was
  // offered: held until the card's newest write offers that tip, which a
  // revision written while held does before it reaches the stage.
  const local = delivery.localTip;
  const written =
    card.offerId === shownOffer
      ? offer
      : delivery.completionOffers?.find(
          (entry) => entry.cardId === card.id && entry.offerId === card.offerId,
        );
  const tipAhead =
    ((unpushed !== undefined &&
      unpushed.pushed === delivery.headSha &&
      unpushed.head !== offer.headSha) ||
      (local !== undefined &&
        local.at >= offer.at &&
        local.head !== offer.headSha &&
        local.head !== written?.headSha)) &&
    host.now() - card.sentBackAt < JOB_BOUND_MS;
  const hold = holdOf(record, newer, watched, tipAhead, host);
  return hold ? { hold, checking: newer && watched } : undefined;
}

function holdOf(
  record: TaskRecord,
  newer: boolean,
  watched: boolean,
  tipAhead: boolean,
  host: ReworkHoldHost,
): ReworkHold | undefined {
  if (host.jobRunning(record.id)) return "job";
  if (record.activity === "running") return "turn";
  if (host.readOwed(record)) return "read";
  if (tipAhead) return "tip";
  if (!newer) return undefined;
  if (watched) return "checks";
  const lane = host.witnesses(record.id);
  // A wake the lane cannot deliver holds nothing: the card returns showing
  // what it can, and the thread says what holds the crewmate.
  if (
    lane?.deliverable &&
    !lane.accountHeld &&
    !lane.outOfReach &&
    !host.stuck(record.id) &&
    !host.waitsForUpdate(record.id)
  )
    return "wake";
  return undefined;
}

/**
 * A Merge of the task's own change, offered or taken off while the card is
 * behind (INF-4031); a merge of a pull request the task reviews is not one.
 */
export function ownMerge(card: Card): boolean {
  const merges = [...card.actions, ...(heldMerges(card.body) ?? [])]
    .map(mergeEffectOf)
    .filter((effect) => effect !== undefined);
  return merges.length > 0 && merges.every((effect) => effect.review === undefined);
}

/**
 * Whether a card waiting on its author is a merge card of its task's own
 * change, and whether that author posted an interim line since the captain
 * wrote (INF-8206): the idle ladder's reading of a thread under rework.
 */
export function ownMergeThread(
  card: Card | undefined,
  cardStore: Pick<CardStore, "interimSinceCaptain">,
): { interim: boolean } | undefined {
  if (!card || !ownMerge(card)) return undefined;
  return { interim: cardStore.interimSinceCaptain(card.id) };
}

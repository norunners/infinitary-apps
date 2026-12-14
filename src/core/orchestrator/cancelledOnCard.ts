import { CARD_REPLY_MAX_CHARS } from "@shared/cards";
import { resolveFirstmateCardId } from "../pi/cardTool";
import type { MergeAuthorization } from "../storage/taskRecordTypes";
import type { TaskService } from "../tasks/taskService";
import type { CardService } from "./cardService";
import type { TaskMoves } from "./taskMoves";

export type CancelledLineCards = Pick<CardService, "stored" | "replyAs">;

/**
 * The first mate cancelled an effect the captain chose on a card: the app
 * writes the first mate's why in that card's thread as its own reply, open
 * or closed (a closed card's line is a dated clarification). The line is the
 * first mate's words, never the app's, so it reads in the language the first
 * mate writes in. Answers whether it was written.
 */
export function writeCancelledLine(
  cards: CancelledLineCards,
  cardId: string,
  why: string,
): boolean {
  const id = cardId.trim();
  if (!cards.stored(id)) return false;
  return cards.replyAs({ actor: "firstmate" }, { cardId: id, text: why }).effect !== "refused";
}

/**
 * Why the first mate's why cannot be written as a thread line, checked
 * before the effect it explains is cancelled.
 */
export function cancelWhyRefusal(
  why: string | undefined,
  cards: string[],
  param = "why",
): string | undefined {
  const on = cards.join(", ");
  const text = why?.trim() ?? "";
  if (!text)
    // i18n-exempt: a tool answer served to the first mate
    return `the captain chose it on card ${on}; pass ${param}, which the app writes in that card's thread as your line.`;
  if (text.length > CARD_REPLY_MAX_CHARS)
    // i18n-exempt: a tool answer served to the first mate
    return `${param} is at most ${CARD_REPLY_MAX_CHARS} characters; say it shorter.`;
  return undefined;
}

/**
 * The cards whose captain clicks a merge approval holds: the standing one
 * and the approvals of the task's other pull requests queued behind it,
 * which end with it. An approval from the captain's words has no card.
 */
export function clickedMergeCards(approval: MergeAuthorization | undefined): string[] {
  if (approval?.status !== "standing") return [];
  return [approval, ...(approval.queued ?? [])]
    .filter((each) => each.issuer === "captain" && !each.fromWords && each.card?.id)
    .map((each) => each.card.id);
}

/** Writes the first mate's why on each card; answers the cards it wrote on. */
export function writeCancelledLines(
  cards: CancelledLineCards,
  cardIds: string[],
  why: string | undefined,
): string[] {
  if (!why?.trim()) return [];
  return [...new Set(cardIds)].filter((id) => writeCancelledLine(cards, id, why));
}

/**
 * The first mate's move_task: a move asked from the captain's choice on a
 * card keeps that card, so the first mate's cancel of it says why and the
 * app writes that in the card's thread (`writeCancelledLine`).
 */
export async function moveTaskAsked(
  supervisor: {
    cards: CancelledLineCards;
    moves: Pick<TaskMoves, "requestComputerMove" | "cancelComputerMove">;
  },
  tasks: Pick<TaskService, "get" | "resolve" | "placement">,
  ask: { taskId: string; computer: string | null; keep?: string[]; leaveBehind?: boolean },
  asked?: { fromCard?: string; why?: string },
): Promise<{ ok: boolean; text: string }> {
  const record = tasks.get(ask.taskId) ?? tasks.resolve(ask.taskId);
  const move = record?.shape?.computer_move;
  const why = asked?.why?.trim();
  if (ask.computer === null) {
    const refused = move?.card ? cancelWhyRefusal(why, [move.card]) : undefined;
    // i18n-exempt: a tool answer served to the first mate
    if (refused) return { ok: false, text: `Not cancelled: ${refused}` };
    const done = await supervisor.moves.cancelComputerMove(ask.taskId, "firstmate");
    if (!done.ok || !move?.card || !why) return done;
    return writeCancelledLine(supervisor.cards, move.card, why)
      ? {
          ...done,
          // i18n-exempt: a tool answer served to the first mate
          text: `${done.text} The app wrote your why as your line under card ${move.card}.`,
        }
      : done;
  }
  const named = asked?.fromCard?.trim();
  // The id the first mate gave emit_card, or the card's full id.
  const fromCard = named
    ? [named, resolveFirstmateCardId(named)].find((id) => supervisor.cards.stored(id))
    : undefined;
  // i18n-exempt: a tool answer served to the first mate
  if (named && !fromCard) return { ok: false, text: `Not moved: there is no card ${named}.` };
  const done = await supervisor.moves.requestComputerMove(
    ask.taskId,
    ask.computer,
    "firstmate",
    ask.keep,
    ask.leaveBehind === true,
  );
  // A move that crossed at once has nothing left to cancel; one still
  // waiting keeps the card its cancel is said on.
  const waiting = tasks.get(record?.id ?? ask.taskId)?.shape?.computer_move;
  if (done.ok && fromCard && record && waiting?.phase === "waiting")
    tasks.placement.setComputerMove(record.id, { ...waiting, card: fromCard });
  return done;
}

import type { Card } from "@shared/cards";
import type { CardServiceHost } from "./cardStackTypes";
import type { CardStage } from "./cardStage";
import { openReviewQuestions, reviewedTaskOf } from "./reviewCard";
import {
  type MergeBehind,
  settleCardFacts,
  settleFactsOwners,
  settleFactsTargetOf,
} from "./settleCardFacts";
import { withMergeLine } from "./settleWords";

/**
 * A card's host facts, kept in step with the task record (`CardService`'s
 * `refreshSettleFacts`): the fact strip, the words of the merge a card names
 * and a story note's merge line.
 */
export class CardFactsRefresh {
  /** The reading each merge card behind its change was last handed on at (`mergeFellBehind`). */
  private readonly toldBehind = new Map<string, string>();
  constructor(
    private readonly host: CardServiceHost,
    private readonly cards: Map<string, Card>,
    private readonly stage: CardStage,
    private readonly seams: {
      othersOpen: (taskId: string, except: string | undefined) => boolean;
      scheduleBroadcast: () => void;
    },
  ) {}

  refresh(taskIds?: readonly string[]): void {
    this.host.tasks.readProjection(() => this.inProjection(taskIds));
  }

  private inProjection(taskIds?: readonly string[]): void {
    const ownerFor = settleFactsOwners();
    let changed = false;
    const fellBehind = new Map<string, MergeBehind>();
    const refreshed = (card: Card): Card => {
      // A reviewer's own Review finding card draws its builder's facts (INF-4338).
      const taskId = reviewedTaskOf(card, this.host.tasks) ?? card.taskId;
      if (!taskId || (taskIds && !taskIds.includes(taskId))) return card;
      const line = this.host.mergedLine?.(card);
      if (line) {
        const body = withMergeLine(card.body, line);
        if (body !== card.body) card = { ...card, body };
      }
      return settleCardFacts(card, {
        facts: (part) => {
          const record = this.host.tasks.get(taskId);
          const target = settleFactsTargetOf(card, record);
          const read = () => this.host.settleFacts(taskId, part, target);
          return record
            ? this.host.tasks.projectedFact(record, ownerFor(part, target), read)
            : read();
        },
        othersOpen: () => this.seams.othersOpen(taskId, card.id),
        mergeLabel: (shown) => this.host.mergeLabel?.(shown),
        mergeAnyway: (shown) => this.host.mergeAnyway?.(shown) === true,
        ...(this.host.mergeBehind
          ? {
              behind: (shown: Card) => {
                const behind = this.host.mergeBehind?.(shown);
                if (behind) fellBehind.set(shown.id, behind);
                return behind;
              },
            }
          : {}),
        followups: () => this.host.followupNotice(taskId),
        reviewQuestions: () =>
          openReviewQuestions(this.cards.values(), taskId, this.host.tasks).map(
            (question) => question.title,
          ),
      });
    };
    for (const [id, card] of this.cards) {
      const next = refreshed(card);
      if (next !== card) {
        this.cards.set(id, next);
        this.host.cardStore.upsert(next);
        changed = true;
      }
      const { shown } = this.stage.of(next);
      if (shown) {
        const nextShown = refreshed(shown);
        if (nextShown !== shown) {
          this.stage.hold(next, { shown: nextShown });
          changed = true;
        }
      }
    }
    if (changed) this.seams.scheduleBroadcast();
    // The redraw or wake writes, so it runs once this read is over, and once
    // per card and reading: what it writes runs this pass again.
    const tell = this.host.mergeFellBehind;
    for (const [id, behind] of fellBehind) {
      const reading = `${behind.why}:${behind.shown}:${behind.current}:${behind.newest}:${behind.published}`;
      if (this.toldBehind.get(id) === reading) fellBehind.delete(id);
      else this.toldBehind.set(id, reading);
    }
    if (tell && fellBehind.size > 0)
      queueMicrotask(() => {
        for (const [id, behind] of fellBehind) if (this.cards.has(id)) tell(id, behind);
      });
  }
}

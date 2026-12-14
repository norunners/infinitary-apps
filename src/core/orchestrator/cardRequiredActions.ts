import type { Card } from "@shared/cards";
import { decidedCardWidth } from "../pi/cardWidth";
import type { CardEvidence } from "./cardEvidence";
import type { CardServiceHost } from "./cardStackTypes";
import { requiredActionCard, requiredActionProvenance } from "./requiredActionCard";

/** A plan step's captain-action card: when it shows, comes down and is redrawn (docs/required-actions.md, "A plan's steps"). */
export class CardRequiredActions {
  /**
   * Steps start_plan filed during the first mate's running turn. Their cards
   * wait for its end, so a link it makes by hand to work a step needs decides first
   * (docs/required-actions.md, "A plan's steps"). Kept in memory: after a
   * restart the gate sweep shows any that are ready.
   */
  private readonly stepsAwaitingTurnEnd = new Set<string>();

  constructor(
    private readonly host: CardServiceHost,
    private readonly cards: Map<string, Card>,
    private readonly evidence: CardEvidence,
    private readonly seams: {
      reviseBody: (id: string, body: string) => void;
      takeDown: (id: string, resolution: string) => void;
      placed: (card: Card) => void;
      scheduleBroadcast: () => void;
    },
  ) {}

  /** Steps the first mate's start_plan filed wait for its turn's end. */
  holdForTurn(taskIds: string[]): void {
    for (const taskId of taskIds) this.stepsAwaitingTurnEnd.add(taskId);
  }

  /** The first mate's turn ended: each step it held is shown. */
  presentHeld(): void {
    const steps = [...this.stepsAwaitingTurnEnd];
    this.stepsAwaitingTurnEnd.clear();
    for (const taskId of steps) this.presentRequiredAction(taskId);
  }

  /**
   * A shown step's card names the work waiting on it, and a plan's later
   * parts are filed after its card went up (docs/required-actions.md, "A
   * plan's steps"), so each sweep redraws the body once that work changes.
   * Only the body moves: its thread, title and choices stay.
   */
  refreshRequiredActionWaiters(taskId: string): void {
    const action = this.host.tasks.get(taskId)?.delivery?.captainAction;
    const shown = action ? this.cards.get(action.cardId) : undefined;
    if (!action || !shown || action.presentedGeneration !== action.generation) return;
    const next = requiredActionCard(
      taskId,
      action,
      shown.createdAt,
      requiredActionProvenance(this.host.tasks, this.host.cardStore),
    );
    this.seams.reviseBody(shown.id, next.body);
  }

  /**
   * A shown step whose card went up before the first mate linked the work it
   * needs comes down until that work is done; the sweep shows it again then
   * (docs/required-actions.md, "A plan's steps").
   */
  holdRequiredAction(taskId: string): void {
    const action = this.host.tasks.get(taskId)?.delivery?.captainAction;
    if (!action || !this.cards.has(action.cardId)) return;
    if (this.host.tasks.delivery.captainActionReady(taskId)) return;
    this.host.tasks.delivery.deferCaptainAction(taskId, { state: "blocked" });
    this.seams.takeDown(action.cardId, "waiting-on-work-it-needs");
  }

  /** Presentation state and the card commit together, so a crash cannot lose its first offer. */
  presentRequiredAction(taskId: string): boolean {
    if (this.stepsAwaitingTurnEnd.has(taskId)) return false;
    if (!this.host.tasks.delivery.captainActionReady(taskId)) return false;
    const current = this.host.tasks.get(taskId)?.delivery?.captainAction;
    // Reopening an already shown generation must not erase a pending reply.
    if (
      current &&
      current.presentedGeneration === current.generation &&
      this.cards.has(current.cardId)
    )
      return true;
    this.host.tasks.atomic(
      () => {
        const action = this.host.tasks.delivery.presentCaptainAction(taskId);
        if (!action) throw new Error("The required action is no longer ready.");
        const next = requiredActionCard(
          taskId,
          action,
          this.host.now(),
          requiredActionProvenance(this.host.tasks, this.host.cardStore),
        );
        const stamped = this.evidence.stamp({
          ...next,
          width: decidedCardWidth({ body: next.body }),
        });
        this.evidence.write(stamped, { basis: "put", source: "host", cause: "put" });
        return stamped.card;
      },
      (card) => {
        this.cards.set(card.id, card);
        this.seams.placed(card);
        this.seams.scheduleBroadcast();
      },
    );
    return true;
  }
}

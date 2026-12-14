import type { Card, CardAnswer, ChoiceCarriedRecord } from "@shared/cards";
import type { CardResolution, DuplicateResult, ResolutionHead } from "../storage/cardStore";
import type { CardEvidence } from "./cardEvidence";
import type { CardServiceHost } from "./cardStackTypes";

/**
 * What a card's resolution does and records: its task's `card_resolved`, the
 * close of a decision or answer task it answered, a duplicate stamp, and the
 * reads of the captain's resolutions (`CardService`).
 */
export class CardResolutions {
  constructor(
    private readonly host: CardServiceHost,
    private readonly cards: Map<string, Card>,
    private readonly evidence: CardEvidence,
    private readonly seams: {
      drop: (id: string) => void;
      syncGates: (card: Card) => void;
      scheduleBroadcast: () => void;
    },
  ) {}

  /**
   * The captain confirmed a card repeats an earlier one (WI-14,
   * flag_duplicate): the label is stamped write-once, and a duplicate still
   * on the stack closes with resolution `duplicate` and one feed line. No
   * card and no setting: the label is data for the duplicate metric.
   */
  flagDuplicate(
    input: { cardId: string; duplicateOf: string; note: string },
    within?: () => void,
  ): DuplicateResult {
    const open = this.cards.get(input.cardId);
    let observation: string | undefined;
    const result = this.host.tasks.together(() => {
      const result = this.host.cardStore.flagDuplicate(input);
      if (result.status === "flagged" && open) {
        this.host.cardStore.resolve(open.id, "duplicate");
        // The Firstmate's tool stamps the label the captain confirmed.
        observation = this.evidence.noteExit(open, "firstmate", "tool", {
          reason: "duplicate",
          duplicateOf: input.duplicateOf,
          ...(input.note.trim() ? { note: input.note.trim() } : {}),
        });
        within?.();
      }
      return result;
    });
    if (result.status !== "flagged") return result;
    if (open) {
      this.seams.drop(open.id);
      this.record(open, "closed", "captain", undefined, observation);
      this.seams.scheduleBroadcast();
    }
    this.host.broadcastEvent({
      type: "firstmate_note",
      text: `Closed "${result.card.title}" as a duplicate of "${result.original.title}".`,
    });
    return result;
  }

  /**
   * An explicit card resolution (P1): its task hears `card_resolved`,
   * and a decision task the Firstmate raised without a task closes with the
   * choice - answered on an action, cancelled on a dismiss, superseded when
   * the agent withdrew it.
   *
   * On an ANSWER task the captain's choice is also the CLOSE (Task B,
   * captain F2 A): the card was the deliverable, and answering it closes
   * the row `done/answered`, unless its crewmate declared the card
   * `continues` (INF-1226). Explicit Done also receipts a marked saved
   * answer. The corner never ends work: aside and saved-answer reads send
   * no author notification. Only an ordinary read or duplicate closure
   * reaches the live author, through the separate `tellCardClosed` path;
   * only the ordinary read acknowledges its note.
   * Returns whether it closed, because the click's ordinary round-trip to a
   * still-running crewmate has nowhere to go once the task is closed.
   * `observation` is the card evidence's record of the same resolution,
   * which the task's event names as that occurrence (its alias on
   * the unified timeline, docs/task-record.md).
   */
  private directionRetention:
    | ((cardId: string, action: string, actor: string, offerId?: string) => boolean)
    | undefined;

  setDirectionRetention(
    retains?: (cardId: string, action: string, actor: string, offerId?: string) => boolean,
  ): void {
    this.directionRetention = retains;
  }

  record(
    card: Card,
    action: string,
    by: "captain" | "firstmate" | "crewmate" | "host" = "captain",
    answers?: CardAnswer[],
    observation?: string,
    carried?: ChoiceCarriedRecord,
  ): boolean {
    const tasks = this.host.tasks;
    let closedAnswer = false;
    if (card.taskId && tasks.get(card.taskId)?.delivery?.captainAction) {
      if (action === "dismissed" || action === "defer")
        tasks.delivery.deferCaptainAction(card.taskId);
      tasks.capture.recordCardResolved(card.taskId, {
        cardId: card.id,
        title: card.title,
        action,
        actor: by,
        ...(answers ? { answers } : {}),
        ...(observation ? { observation } : {}),
        ...(carried ? { carried } : {}),
      });
      return false;
    }
    // A put-off choice (INF-3846 piece 3) answers nothing yet: the host
    // keeps the card, so its task stays as it is and its row stays open.
    // Read from the chosen action itself, as `answerTaskResponse` reads it.
    const putOff = card.actions.some((entry) => entry.id === action && entry.until !== undefined);
    if (card.taskId && tasks.get(card.taskId)) {
      tasks.capture.recordCardResolved(card.taskId, {
        cardId: card.id,
        title: card.title,
        action,
        actor: by,
        ...(answers ? { answers } : {}),
        ...(observation ? { observation } : {}),
        ...(carried ? { carried } : {}),
      });
      // This explicit resolution resynchronizes the captain gate, with
      // the action as its timeline reason. A real gate change restarts the
      // idle clock; putting a card aside never enters this path.
      this.seams.syncGates(card);
      if (!putOff) closedAnswer = this.host.closeAnsweredTask(card, action, by, carried);
    }
    const row = tasks.capture.openCardTaskFor(card.id);
    if (!row || putOff) return closedAnswer;
    if (this.directionRetention?.(card.id, action, by, card.offerId)) {
      tasks.placement.setGate(row.id, null, "the chosen direction is awaiting verified saving");
      return closedAnswer;
    }
    // A host card's row is the host's bookkeeping: its close is not news.
    const quiet = row.kind === "operation" ? { feed: false as const } : {};
    if (action === "dismissed") {
      tasks.close(row.id, {
        status: "dropped",
        reason: "cancelled",
        actor: "captain",
        text: "dismissed without a choice",
        ...quiet,
      });
    } else if (action === "closed") {
      tasks.close(row.id, {
        status: "dropped",
        reason: "superseded",
        actor: by,
        text: "withdrawn as obsolete",
        ...quiet,
      });
    } else {
      const label = card.actions.find((entry) => entry.id === action)?.label ?? action;
      tasks.close(row.id, {
        status: "done",
        reason: "answered",
        actor: by,
        text: `chose "${label}"`,
        ...quiet,
      });
    }
    this.host.broadcastCrewCounts();
    return closedAnswer;
  }

  /**
   * The cards the captain resolved since `since`, newest first, at most
   * `limit`: a dismissal (`close`) or one of the card's own actions.
   * Everything else that resolves a card - an emitter's close_card reason,
   * a duplicate stamp, a settled task retiring its cards - is the app or an
   * agent, not the captain.
   */
  captainResolutionsSince(since: number, limit: number): CardResolution[] {
    return this.captainResolutionHeadsSince(since)
      .slice(0, limit)
      .flatMap(({ cardId }) => this.resolutionOf(cardId) ?? []);
  }

  /**
   * The captain's resolutions since `since`, newest first, each without its
   * card's words: the one selection `captainResolutionsSince` reads too.
   * `resolutionOf` reads one whole for a reader that shows it.
   */
  captainResolutionHeadsSince(since: number): ResolutionHead[] {
    return this.host.cardStore
      .resolutionHeadsSince(since)
      .filter(({ action, actions }) => byCaptain(action, actions));
  }

  /** One resolved card whole, words and closing offer included. */
  resolutionOf(cardId: string): CardResolution | undefined {
    return this.host.cardStore.resolutionOf(cardId);
  }

  /**
   * Persisted closing offer and submitted answers for a single task read;
   * with `cardId`, only that card's; `app` takes the app's choice too, never a consent's reader.
   */
  newestResolutionForTask(taskId: string, cardId?: string, app = false) {
    return this.host.cardStore.resolvedSince(
      0,
      1,
      ({ card, offer, action, by }) =>
        (cardId === undefined || card.id === cardId) &&
        (app || by !== "host") &&
        byCaptain(action, offer?.actions ?? card.actions),
      taskId,
    )[0];
  }
}

/** A row of `close` or an offered action: never an agent's `script:` or the app's raw `host:`. */
function byCaptain(action: string, actions: Card["actions"]): boolean {
  return action === "close" || actions.some((entry) => entry.id === action);
}

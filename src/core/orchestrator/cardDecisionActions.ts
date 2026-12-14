import { type Card, onStage } from "@shared/cards";
import {
  type AutomaticChoiceFacts,
  automaticChoice,
  automaticChoiceNote,
  cardConsents,
  recommendedPicks,
} from "./automaticChoice";
import type { WakeChoice } from "./captainWakes";
import type { CardInteractionEvidence } from "./cardEvidence";
import { forCrewmate } from "./cardSubmissionValue";
import type { CrewCore } from "./crewCore";
import { SUPERVISOR_STEER } from "./crewRuntime";
import { reviewedTaskOf } from "./reviewCard";

export class CardDecisionActions {
  constructor(
    private readonly core: CrewCore,
    private readonly reviewChoice: (
      card: Card,
      reviewId: string,
      source: "host",
      choice: WakeChoice,
    ) => void,
  ) {}

  /**
   * Under Recommend defaults, a crewmate's card that was revised or came
   * back after the captain's reply takes its newest recommendation in each
   * question that still holds no pick or the app's last pick untouched
   * (`CardDrafts.prefill`); one the captain changed keeps their pick. A
   * card that no longer qualifies, or a setting that no longer recommends,
   * takes back the app's untouched picks.
   */
  recommendAgain(cardId: string): void {
    const card = this.core.cards.shown(cardId);
    if (!card?.taskId || !onStage(card)) return;
    const facts = this.decisionFacts(card);
    const picks = facts ? recommendedPicks(card, facts) : undefined;
    this.core.options.prefillCard?.(card.id, card.lifecycleId, picks ?? []);
  }

  /** The typed facts a Decision cards setting decides a crewmate's card by. */
  private decisionFacts(card: Card): AutomaticChoiceFacts | undefined {
    if (!card.taskId || !onStage(card) || card.status !== "ready") return undefined;
    const tasks = this.core.options.tasks;
    const record = tasks.get(card.taskId);
    if (!record) return undefined;
    // A reviewer's finding asks about the reviewed task, so that task's own
    // setting decides it, its override included.
    const reviewed = reviewedTaskOf(card, tasks);
    const setting = tasks.decisionCardsOf((reviewed && tasks.get(reviewed)) || record);
    return {
      setting,
      task: {
        status: record.status,
        kind: record.kind,
        repoKind: record.repoId ? this.core.options.repos.get(record.repoId)?.kind : undefined,
        unsafeDataReader: record.shape?.unsafe_data_reader === true,
      },
      ...cardConsents(record.delivery, card.id),
    };
  }

  /**
   * The app's own part in a crewmate's decision card as it first reaches
   * the stage (docs/fleet.md, "Decision cards"). In a project or task set
   * to Decide automatically, the card's default action and every proposed
   * answer, through the same resolution as a click, recorded as the host's,
   * never the captain's. Under Recommend defaults, the proposed answers are
   * picked in the card's draft and the card waits for the captain's press.
   * `automaticChoice` and `recommendedPicks` decide from typed facts alone;
   * a card they refuse stays for the captain, unpicked. Returns whether it
   * chose.
   */
  chooseAutomatically(cardId: string): boolean {
    const card = this.core.cards.shown(cardId);
    const facts = card && this.decisionFacts(card);
    if (!card?.taskId || !facts) return false;
    const tasks = this.core.options.tasks;
    const record = tasks.get(card.taskId);
    if (!record) return false;
    const picks = recommendedPicks(card, facts);
    if (picks) this.core.options.prefillCard?.(card.id, card.lifecycleId, picks);
    const chosen = automaticChoice(card, facts);
    if (!chosen) return false;
    const context = tasks.capture.decisionContext(card.taskId);
    const evidence: CardInteractionEvidence = {
      source: "host",
      ...(context ? { context } : { contextGap: "task-missing" }),
      ...(record.repoId ? { automatic: { ...chosen.mark, repoId: record.repoId } } : {}),
    };
    const action = chosen.action;
    const answers = chosen.answers.length ? chosen.answers : undefined;
    const closedAnswer = this.core.cards.resolve(
      card,
      action.id,
      action.id,
      answers,
      "host",
      evidence,
    );
    const automatic = chosen.mark;
    const choice: WakeChoice = {
      id: action.id,
      label: action.label,
      ...(answers ? { answers } : {}),
    };
    if (!closedAnswer && card.reviewTaskId) this.reviewChoice(card, card.taskId, "host", choice);
    else if (!closedAnswer)
      void this.core.steer
        .steerInternal(
          card.taskId,
          {
            facts: {
              kind: "card-choice",
              to: "crewmate",
              card: { title: card.title, id: card.id },
              choice: forCrewmate(choice),
              automatic,
            },
          },
          { ...SUPERVISOR_STEER, cardId: card.id },
        )
        .catch((caught: unknown) => {
          console.warn("[crew] automatic choice not delivered:", caught);
        });
    this.core.cards.put({
      ...automaticChoiceNote(card, chosen, facts.setting.source),
      createdAt: this.core.now(),
    });
    return true;
  }
}

import { decisionAnswerWords } from "@shared/decisionAnswerWords";
import type { DecisionQuestion } from "@shared/decisions";
import { DECISION_USE_IDS, type DecisionUseId } from "@shared/decisionUses";
import { describe, expect, it } from "vitest";
import { SAVED_RESET_QUESTION } from "../codex/autoSavedResets";
import { INSIDE_JOB_QUESTION } from "../integrations/insideJob";
import {
  type ReviewerChoiceModel,
  reviewerChoiceOptions,
  reviewerChoiceQuestions,
} from "../orchestrator/reviewerChoice";
import {
  type ComputerChoiceComputer,
  computerChoiceOptions,
  computerChoiceQuestions,
} from "../placed/computerChoice";
import { KIND_QUESTIONS } from "../routing/decisionKindClassifier";
import { ACTION_REVIEW_QUESTION } from "./actionReview";
import { CARD_READINGS } from "./cardReader";
import { CORRECTION_QUESTION } from "./correctionQuestion";
import { EVENT_SCREEN_QUESTION } from "./eventScreen";
import { tagQuestions } from "./tagQuestion";

/**
 * Intent: #683 - the Decisions row says what a decision model answered in
 * words, never an option id: every option of every question each use asks
 * has words, and two options of one question never read alike, except the
 * computers or models a question names, which all read as a named one.
 */

const computers: ComputerChoiceComputer[] = [
  {
    computerId: null,
    name: "MacBook Pro",
    here: true,
    status: "room",
    roomFor: 3,
    model: "anthropic-claude/claude-opus-5-5",
    continued: false,
  },
  {
    computerId: "0b6f3c2e-9d41-4a7e-8c15-2e7a90d4f6b3",
    name: "Mac mini",
    here: false,
    status: "busy",
    model: "anthropic-claude/claude-opus-5-5",
    continued: true,
  },
];

const models: ReviewerChoiceModel[] = [
  { key: "openai-codex/gpt-6.2-sol", name: "GPT-6.2 Sol", levels: ["high"] },
  {
    key: "anthropic-claude/claude-opus-5-5",
    name: "Opus 5.5",
    levels: ["high"],
    miss: "its allowance is spent",
  },
];

/**
 * Each use's question sets by the ids its own code asks them under. A
 * decision model that fills the row is asked the computer question's `cc13`
 * set (`QUESTION_FOR.native`), never the chat models' signals.
 */
const ASKED: Record<DecisionUseId, Record<string, DecisionQuestion>[]> = {
  kind: Object.values(KIND_QUESTIONS).map((question) => ({ kind: question })),
  "reply-checks": [{ correction: CORRECTION_QUESTION }],
  computer: [computerChoiceQuestions(computers)],
  reviewer: [reviewerChoiceQuestions(models), reviewerChoiceQuestions(models, "Critique on Sol")],
  "event-screen": [{ screen: EVENT_SCREEN_QUESTION }],
  "card-reader": [CARD_READINGS],
  "saved-reset": [{ reset: SAVED_RESET_QUESTION }],
  tags: [
    tagQuestions([
      { name: "frontend", description: "Work on the window's screens." },
      { name: "billing", description: "Anything about plans and payments." },
    ]).questions,
  ],
  "inside-job": [{ job: INSIDE_JOB_QUESTION }],
  "action-review": [{ review: ACTION_REVIEW_QUESTION }],
};

/** The options a question builds from the person's own computers or models. */
const NAMED = new Set([
  ...computerChoiceOptions(computers).map((option) => option.id),
  ...reviewerChoiceOptions(models).map((option) => option.id),
]);

describe("decisionAnswerWords", () => {
  it("covers every listed use", () => {
    expect(Object.keys(ASKED).sort()).toEqual([...DECISION_USE_IDS].sort());
  });

  for (const use of DECISION_USE_IDS) {
    it(`words every option of every question ${use} asks, each its own way`, () => {
      for (const questions of ASKED[use]) {
        for (const [question, asked] of Object.entries(questions)) {
          const options = [
            ...new Set([...Object.keys(asked.criteria), asked.abstain ?? ""]),
          ].filter(Boolean);
          const said = new Map<string, string[]>();
          for (const value of options) {
            const words = decisionAnswerWords(use, [{ question, value }]);
            expect(words, `${use} ${question} ${value}`).toEqual(expect.any(String));
            expect(words, `${use} ${question} ${value}`).not.toBe(value);
            said.set(words as string, [...(said.get(words as string) ?? []), value]);
          }
          for (const alike of said.values())
            if (alike.length > 1)
              expect(
                alike.every((value) => NAMED.has(value)),
                `${use} ${question} ${alike}`,
              ).toBe(true);
        }
      }
    });
  }
});

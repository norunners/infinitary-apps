import { z } from "zod";
import { quotaBudgetSchema } from "./budget";
import { formatNumber } from "./i18n/format.ts";
import * as m from "./i18n/messages.generated.ts";
import { slotSchema } from "./modelSlots";

/**
 * How a crewmate's model was chosen (INF-1714; docs/routing.md, "Why this
 * model"): the comparison its routing decision saved when it was made, never
 * recomputed from today's meters or settings. The task record shows it under
 * Why this model; the crew summary does not.
 */

/**
 * The crew allowance bands, in rank order (`SpendBand`, src/shared/quotaSignals.ts).
 * Routing's own `credits` band is published as `near_floor` with the
 * candidate's `onCredits` mark, so a view that reads this list strictly still
 * reads it (src/shared/contract-changes/major-16.md).
 */
export const crewBandSchema = z.enum(["room", "conserve", "near_floor", "unknown"]);
export type CrewBand = z.infer<typeof crewBandSchema>;

/** What decided the choice, as the routing record saved it. */
export const crewDecidedBySchema = z.enum([
  "named",
  "pinned",
  "band",
  "spend-priority",
  "recency",
  "runway-order",
  "only-candidate",
]);
export type CrewDecidedBy = z.infer<typeof crewDecidedBySchema>;

/**
 * How the reviewer placement changed which model a review got (INF-9161):
 * `kept` on the builder's provider, since every other provider's model at
 * its level was at or below the near-floor or on credits; `away` from it,
 * while a builder-provider model ranked ahead of the pick.
 */
export const reviewerOutcomeSchema = z.enum(["kept", "away"]);
export type ReviewerOutcomeKind = z.infer<typeof reviewerOutcomeSchema>;

/**
 * What became of one model a routing decision weighed, as the decision
 * saved it (INF-11730): `chosen`; `could-take` it, ranked below the pick;
 * `used-up` its allowance; `cannot-serve` this turn (pictures, room for the
 * brief); `not-reached`, placed only at levels the ladder never tried;
 * `reviewer`, left out as the builder's provider; `allowance`, passed over
 * by the reviewer placement at or below the near-floor; `turns`, it took
 * turns with the pick and sat this one out.
 */
export const candidateOutcomeSchema = z.enum([
  "chosen",
  "could-take",
  "used-up",
  "cannot-serve",
  "not-reached",
  "reviewer",
  "allowance",
  "turns",
]);
export type CandidateOutcome = z.infer<typeof candidateOutcomeSchema>;

/** One model the router ranked for the choice, with the reading behind it then. */
export const modelChoiceCandidateSchema = z.object({
  /** The model as `provider/id`, named through the one model-name lookup. */
  model: z.string(),
  picked: z.boolean(),
  band: crewBandSchema.optional(),
  /**
   * Its allowance was used up and it keeps going on the account's credits
   * (routing's `credits` band); its `band` then reads `near_floor`.
   */
  onCredits: z.literal(true).optional(),
  percentRemaining: z.number().optional(),
  /** The score it was ranked by, after placed work where placed work applied. */
  spendPriority: z.number().optional(),
  /** The score before placed work, when placed work changed it. */
  rawSpendPriority: z.number().optional(),
  /** The most allowance, in percentage points, unfinished work was estimated to use. */
  placedWorkPoints: z.number().optional(),
  measuredAt: z.number().optional(),
  resetsAtMs: z.number().optional(),
  /**
   * Its reading was its account's spending budget then (docs/quota.md, "A
   * spending budget"): the amount, period and what it had spent.
   */
  budget: quotaBudgetSchema.optional(),
  /** The model the reviewer placement passed over (`ModelChoice.reviewer`). */
  passedOver: z.literal(true).optional(),
  /**
   * What became of it; on a decision saved before INF-11730, read from its
   * saved status, and absent when that status names none.
   */
  outcome: candidateOutcomeSchema.optional(),
  /** The levels it was placed at then; absent on a decision saved before INF-11730. */
  levels: z.array(slotSchema).optional(),
});
export type ModelChoiceCandidate = z.infer<typeof modelChoiceCandidateSchema>;

/** `TaskDetail.modelChoice`: absent when the decision saved no comparison (before INF-1714). */
export const modelChoiceSchema = z.object({
  decidedBy: crewDecidedBySchema,
  floorPercent: z.number(),
  /** Ranked as the router ranked them: the picked one and those eligible beside it. */
  candidates: z.array(modelChoiceCandidateSchema),
  /**
   * Set when models with no allowance reading took turns for the choice
   * (INF-3782): the picked one was the one picked least recently.
   */
  turns: z.literal(true).optional(),
  /**
   * Set when the reviewer placement changed which model a review got
   * (INF-9161); the candidate it passed over carries `passedOver`.
   */
  reviewer: reviewerOutcomeSchema.optional(),
  /**
   * The models weighed at a level the ladder tried that could not take the
   * work - used up, or unable to serve this turn - each with its outcome
   * (INF-11730, the captain's "show them dimmed, with why"); on a decision
   * saved before it, those its saved status marks; absent when there are none.
   */
  dropped: z.array(modelChoiceCandidateSchema).optional(),
  /** How many offered models sat at no level; absent on a decision saved before INF-11730. */
  unplaced: z.number().int().nonnegative().optional(),
});
export type ModelChoice = z.infer<typeof modelChoiceSchema>;

/** Each allowance band, as the comparison names it. */
export function bandWords(band: CrewBand, floorPercent: number, onCredits?: boolean): string {
  if (onCredits) return "Allowance used up, keeps going on credits";
  switch (band) {
    case "room":
      return "Lasts until its reset";
    case "conserve":
      return "Runs out before its reset";
    case "near_floor":
      return `At ${floorPercent}% or less`;
    default:
      return "No current reading";
  }
}

/** Why a model in a lower band lost, after "which". */
function lowerBandClause(band: CrewBand, floorPercent: number, onCredits?: boolean): string {
  if (onCredits) return "had used up its allowance and would have spent credits";
  switch (band) {
    case "conserve":
      return "was projected to run out before its reset";
    case "near_floor":
      return `had ${floorPercent}% or less left`;
    default:
      return "had no current reading";
  }
}

/**
 * The one sentence on how the allowance decided between models; null where
 * the captain's own choice decided (`modelReasonLine` says that) or nothing
 * was compared.
 */
export function modelChoiceLine(
  choice: ModelChoice,
  modelName: (model: string) => string,
): string | null {
  const picked = choice.candidates.find((candidate) => candidate.picked);
  const runnerUp = choice.candidates.find((candidate) => !candidate.picked);
  const name = picked ? modelName(picked.model) : "It";
  const passed = choice.candidates.find((candidate) => candidate.passedOver);
  // The reviewer placement decided, so the ranking inside its pool did not:
  // never "the only model" while the passed-over one was eligible.
  if (choice.reviewer === "kept" && passed) {
    return passed.onCredits
      ? m.modelChoiceReviewKeptCredits({ model: modelName(passed.model) })
      : m.modelChoiceReviewKept({
          model: modelName(passed.model),
          floor: formatNumber(choice.floorPercent),
        });
  }
  if (choice.reviewer === "away" && passed)
    return m.modelChoiceReviewAway({ model: modelName(passed.model) });
  // Credits come only after every included allowance at this level.
  if (picked?.onCredits && choice.decidedBy !== "named" && choice.decidedBy !== "pinned")
    return `Every included allowance at this level was used up, so ${name} keeps going on credits.`;
  switch (choice.decidedBy) {
    case "band":
      return runnerUp?.band
        ? `${name} had more allowance to spare than ${modelName(runnerUp.model)}, which ${lowerBandClause(runnerUp.band, choice.floorPercent, runnerUp.onCredits)}.`
        : `${name} had more allowance to spare than the other models.`;
    case "spend-priority":
      return "Of the models with the same allowance outlook, its allowance was the most likely to go unused before its reset.";
    case "recency":
      return "It is the newest model in its line, with the same allowance outlook as the others.";
    case "runway-order":
      if (choice.turns) {
        return "No allowance is read for these models, so they take turns; it was the one picked least recently.";
      }
      return "No model had a current allowance reading, so the usual order decided.";
    case "only-candidate":
      return "It was the only model that could take this work.";
    default:
      return null;
  }
}

/** The task record's Why this model words (INF-1714). */
export const MODEL_WHY_WORDS = {
  summary: "Why this model",
  notRecorded: "Comparison not recorded",
} as const;

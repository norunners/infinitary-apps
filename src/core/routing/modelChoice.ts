import { quotaBudgetSchema } from "@shared/budget";
import {
  type CandidateOutcome,
  candidateOutcomeSchema,
  crewBandSchema,
  type ModelChoice,
  type ModelChoiceCandidate,
} from "@shared/modelChoice";
import { slotSchema } from "@shared/modelSlots";
import { compareBandRank } from "@shared/quotaSignals";
import { z } from "zod";
import type { DecisionStore, RoutingCandidateFact } from "../storage/decisionStore";
import type { TaskRecord } from "../storage/taskRecords";
import { chosen } from "./modelReason";

/**
 * How a task's crewmate got its model (`TaskDetail.modelChoice`, INF-1714):
 * the comparison its newest routing decision that chose something saved when
 * it was made - the same row `modelReasonOf` reads - so a later reading or a
 * restart never rewrites it. Absent when that row saved no selection (made
 * before INF-1714) or the crewmate runs on another model than it chose.
 */
export function modelChoiceOf(
  task: Pick<TaskRecord, "id" | "model">,
  decisions: Pick<DecisionStore, "routing" | "routingFacts">,
): ModelChoice | undefined {
  const decision = chosen(decisions, task.id);
  if (!decision?.provider || !decision.model) return undefined;
  const served = `${decision.provider}/${decision.model}`;
  if (task.model !== served) return undefined;
  const facts = decisions.routingFacts(decision.id);
  if (facts?.kind !== "routing-candidates" || !facts.selection) return undefined;
  const reviewer = facts.selection.reviewer;
  const candidateOf = (fact: RoutingCandidateFact): ModelChoiceCandidate => {
    // Routing's credits band is published as near_floor with its mark (`onCredits`).
    const onCredits = fact.band === "credits";
    const band = crewBandSchema.safeParse(onCredits ? "near_floor" : fact.band);
    const points = fact.charge?.windows.reduce((most, window) => Math.max(most, window.points), 0);
    const measuredAt = fact.measuredAt ?? fact.charge?.measuredAt;
    // A saved row is read, never trusted: an older or damaged one names no budget.
    const budget = quotaBudgetSchema.safeParse(fact.budget);
    const outcome = candidateOutcomeSchema.safeParse(fact.outcome ?? outcomeOfStatus(fact.status));
    const levels = z.array(slotSchema).safeParse(fact.levels);
    return {
      model: `${fact.provider}/${fact.model}`,
      picked: `${fact.provider}/${fact.model}` === served,
      ...(band.success ? { band: band.data } : {}),
      ...(onCredits ? { onCredits: true as const } : {}),
      ...(fact.percentRemaining !== undefined ? { percentRemaining: fact.percentRemaining } : {}),
      ...(fact.spendPriority !== undefined ? { spendPriority: fact.spendPriority } : {}),
      ...(fact.rawSpendPriority !== undefined && fact.rawSpendPriority !== fact.spendPriority
        ? { rawSpendPriority: fact.rawSpendPriority }
        : {}),
      ...(points ? { placedWorkPoints: points } : {}),
      ...(measuredAt !== undefined ? { measuredAt } : {}),
      ...(fact.resetsAtMs !== undefined ? { resetsAtMs: fact.resetsAtMs } : {}),
      ...(budget.success ? { budget: budget.data } : {}),
      ...(`${fact.provider}/${fact.model}` === reviewer?.passedOver
        ? { passedOver: true as const }
        : {}),
      ...(outcome.success ? { outcome: outcome.data } : {}),
      ...(levels.success ? { levels: levels.data } : {}),
    };
  };
  const candidates = facts.candidates
    .filter((fact) => fact.status.startsWith("picked") || fact.status.startsWith("eligible"))
    .sort(compareBandRank)
    .map(candidateOf);
  const dropped = facts.candidates
    .map(candidateOf)
    .filter((candidate) => candidate.outcome === "used-up" || candidate.outcome === "cannot-serve");
  return {
    decidedBy: facts.selection.decidedBy,
    floorPercent: facts.selection.floorPercent,
    candidates,
    ...(facts.selection.turns ? { turns: true as const } : {}),
    ...(reviewer ? { reviewer: reviewer.outcome } : {}),
    ...(dropped.length > 0 ? { dropped } : {}),
    ...(facts.unplaced !== undefined ? { unplaced: facts.unplaced } : {}),
  };
}

/**
 * A decision saved before outcomes (INF-11730) still says what became of each
 * model in its status, which the routing engine writes from a closed set of
 * forms (`routingEngine.ts`); a form it does not know says nothing. Order
 * matters: an eligible model's suffix says more than its prefix.
 */
// i18n-exempt: the routing engine's saved statuses, matched here and never shown
const STATUS_OUTCOMES: readonly (readonly [RegExp, CandidateOutcome])[] = [
  [/^picked/, "chosen"],
  [/^not reached$/, "not-reached"],
  [/^skipped: exhausted/, "used-up"],
  [/^skipped: cannot serve/, "cannot-serve"],
  [/avoided for the reviewer$/, "reviewer"],
  [/passed over for allowance$/, "allowance"],
  [/took turns$/, "turns"],
  [/^eligible/, "could-take"],
];

function outcomeOfStatus(status: string): CandidateOutcome | undefined {
  return STATUS_OUTCOMES.find(([form]) => form.test(status))?.[1];
}

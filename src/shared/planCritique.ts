import { isRepairAssessment } from "./checkRepair";

/**
 * A plan's critique (#426, docs/delivery-rigor.md "Critiquing a plan"): the
 * review-kind child of a planning task that the captain's Critique press
 * starts. It reads the plan card, never a branch, and its one report is its
 * verdict, so the code-review machinery leaves it out as it does a repair
 * assessment.
 */
export const PLAN_CRITIQUE_SOURCE = "host:plan-critique";

/** The id of the Critique action the host adds to a ready plan card. */
export const PLAN_CRITIQUE_ACTION = "critique";

export function isPlanCritique(
  shape: { kind?: string; kind_source?: string } | null | undefined,
): boolean {
  return shape?.kind === "review" && shape.kind_source === PLAN_CRITIQUE_SOURCE;
}

export const PLAN_CRITIQUE_SERIOUSNESS = ["serious", "worth-raising"] as const;
export const PLAN_CRITIQUE_WAYS = ["change-plan", "ask-captain"] as const;

/**
 * The critique's typed verdict, its task's `result_schema`: at most three
 * findings, each naming a part or a section of the card in `where`, never
 * only a file and line.
 */
export const PLAN_CRITIQUE_VERDICT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["verdict", "findings", "blocked_reason"],
  properties: {
    verdict: { type: "string", enum: ["clear", "findings", "blocked"] },
    findings: {
      type: "array",
      maxItems: 3,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "seriousness", "where", "sentence", "instead", "way", "evidence"],
        properties: {
          id: { type: "string" },
          seriousness: { type: "string", enum: [...PLAN_CRITIQUE_SERIOUSNESS] },
          where: { type: "string" },
          sentence: { type: "string" },
          instead: { type: "string" },
          way: { type: "string", enum: [...PLAN_CRITIQUE_WAYS] },
          evidence: { type: "string" },
        },
      },
    },
    blocked_reason: { type: "string" },
  },
} as const;

export type PlanCritiqueFinding = {
  id: string;
  seriousness: (typeof PLAN_CRITIQUE_SERIOUSNESS)[number];
  where: string;
  sentence: string;
  instead: string;
  way: (typeof PLAN_CRITIQUE_WAYS)[number];
  evidence: string;
};

export type PlanCritiqueVerdict = {
  verdict: "clear" | "findings" | "blocked";
  findings: PlanCritiqueFinding[];
  blocked_reason: string;
};

/**
 * The verdict a report's result carries, already checked against the
 * schema by the report intake; anything else reads as none.
 */
export function planCritiqueVerdictOf(result: unknown): PlanCritiqueVerdict | undefined {
  if (!result || typeof result !== "object") return undefined;
  const value = result as Partial<PlanCritiqueVerdict>;
  if (
    (value.verdict !== "clear" && value.verdict !== "findings" && value.verdict !== "blocked") ||
    !Array.isArray(value.findings)
  )
    return undefined;
  return {
    verdict: value.verdict,
    findings: value.findings,
    blocked_reason: typeof value.blocked_reason === "string" ? value.blocked_reason : "",
  };
}

/**
 * A review-kind child that reads no change of its builder's: a repair
 * assessment or a plan critique. Each answers once through its own owner,
 * and the code-review machinery - open reviews, verdicts, versions read,
 * review history - leaves it out.
 */
export function isHostAssessment(
  shape: { kind?: string; kind_source?: string } | null | undefined,
): boolean {
  return isRepairAssessment(shape) || isPlanCritique(shape);
}

import { type ModelReason, modelReasonSchema } from "@shared/modelReason";
import { namesOffering } from "@shared/modelSlots";
import { type ModelPin, servedModelKey } from "@shared/quota";
import type {
  DecisionStore,
  RoutingCandidateFact,
  RoutingDecision,
} from "../storage/decisionStore";
import type { TaskRecord } from "../storage/taskRecords";

/** The newest decision of a task that chose a model, at or before `at`. */
export function chosen(
  decisions: Pick<DecisionStore, "routing">,
  taskId: string,
  at = Number.POSITIVE_INFINITY,
): RoutingDecision | undefined {
  return decisions
    .routing({ taskIds: [taskId], chosen: true })
    .filter((decision) => decision.at <= at)
    .at(-1);
}

/**
 * Why a task's crewmate runs on its model (`TaskDetail.modelReason`,
 * FI3-427): the typed columns of its newest routing decision that chose
 * something - the same row `servedSlots` reads - beside the shape that
 * decision was made from. The reasons prose is never read. Absent when the
 * task never routed, when the row predates the rule column, or when the
 * session runs on another model than the decision chose (the record's
 * dispatched model is the one the captain sees named).
 */
export function modelReasonOf(
  task: Pick<TaskRecord, "id" | "model" | "shape" | "parentId">,
  sources: {
    decisions: Pick<DecisionStore, "routing"> & Partial<Pick<DecisionStore, "routingFacts">>;
    /** The models pinned in Settings now. */
    pins: () => readonly ModelPin[];
    /** A task's key by key or id; undefined when the record does not hold it. */
    keyOf: (ref: string) => string | undefined;
  },
): ModelReason | undefined {
  const decision = chosen(sources.decisions, task.id);
  if (!decision?.rule || !decision.provider || !decision.model) return undefined;
  const model = `${decision.provider}/${decision.model}`;
  if (task.model !== model) return undefined;
  const { shape } = task;
  const override = shape?.override_model_id;
  const basis = shape?.basis ? sources.keyOf(shape.basis) : undefined;
  const builder = shape?.kind === "review" && task.parentId ? task.parentId : undefined;
  const reviewOf = builder ? sources.keyOf(builder) : undefined;
  const builderProvider =
    decision.rule === "R9" && builder
      ? chosen(sources.decisions, builder, decision.at)?.provider
      : undefined;
  const asked = decision.bucket;
  const served = decision.served ?? decision.bucket;
  // The reviewer placement's own typed outcome (INF-9161), and the outcomes
  // a fall is read from (INF-11730), saved with the decision.
  const facts =
    decision.rule === "R9" || served !== asked
      ? sources.decisions.routingFacts?.(decision.id)
      : undefined;
  const candidates = facts?.kind === "routing-candidates" ? facts : undefined;
  const kept = decision.rule === "R9" && candidates?.selection?.reviewer?.outcome === "kept";
  const fell = served !== asked && candidates ? fellOf(candidates.candidates, asked) : undefined;
  const reason = modelReasonSchema.safeParse({
    rule: decision.rule,
    asked,
    served,
    ...(shape?.kind ? { work: shape.kind } : {}),
    ...(shape?.deliverable === "operation" ? { operation: true } : {}),
    ...(fell ? { fell } : {}),
    ...(decision.rule === "R2" && shape && shape.kind !== "unclear" ? { kind: shape.kind } : {}),
    ...((decision.rule === "R4" || decision.rule === "R6") && basis ? { basis } : {}),
    ...(decision.rule === "R1b" && shape?.escalation
      ? { escalatedFrom: sources.keyOf(shape.escalation.from) ?? shape.escalation.from }
      : {}),
    ...(reviewOf ? { reviewOf } : {}),
    ...(builderProvider && builderProvider !== decision.provider ? { elsewhere: true } : {}),
    ...(kept ? { kept: true } : {}),
    ...(decision.rule === "R0" &&
    override &&
    (decision.named ?? namesOffering(override, { provider: decision.provider, id: decision.model }))
      ? { named: true }
      : {}),
    ...(sources.pins().some((pin) => servedModelKey(pin) === model) ? { pinned: true } : {}),
  });
  return reason.success ? reason.data : undefined;
}

/**
 * Why no model at the level asked for took the work, from the outcomes the
 * decision saved for the models placed there; undefined on a decision saved
 * before outcomes, which never says more than that none could.
 */
function fellOf(
  candidates: readonly RoutingCandidateFact[],
  asked: string,
): ModelReason["fell"] | undefined {
  if (!candidates.some((fact) => fact.levels !== undefined)) return undefined;
  const there = candidates.filter((fact) => fact.levels?.some((level) => level === asked));
  if (there.length === 0) return "empty";
  if (there.every((fact) => fact.outcome === "used-up")) return "used-up";
  if (there.every((fact) => fact.outcome === "cannot-serve")) return "cannot-serve";
  return "mixed";
}

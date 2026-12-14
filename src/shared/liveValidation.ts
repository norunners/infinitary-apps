import { z } from "zod";
import { STANDING_WORDS_FROM } from "./holds";
import { reviewFindingSchema, reviewRiskSchema } from "./rigor";

/** Careful's closed facts. Judgment belongs to the builder and reviewer, never a prose parser. */
const words = z.string().trim().min(1).max(4000);
const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const id = z.string().regex(ID_RE);
const head = z.string().regex(/^[a-f0-9]{40,64}$/);
const revision = z.number().int().nonnegative();
/** What each verdict means is said once, in the Careful prompt every builder and reviewer is served. */
export const validationVerdictSchema = z.enum(["go", "no-go", "inconclusive", "no-surface"]);
export const validationScenarioSchema = z.object({
  id,
  source: words,
  importance: z.enum(["required", "supplementary"]),
  action: words,
  expected: words,
  adverse: words,
  environment: words,
  signal: words,
  /** The actual product, service or device the claim requires. */
  boundary: words,
  /**
   * INF-1824: what a run uses or reaches that needs the captain's consent, in
   * the check's own words. Declared, a run of this check needs its approval.
   */
  resources: words.optional(),
  /** What one run of this check costs; an approval covers runs that fit it. */
  cost: words.optional(),
  /**
   * The test, journey or manual step that observes this scenario, named at
   * plan time. Absent when no check the task can run reaches it: its gap
   * goes to the captain with the plan, before code (a planned gap).
   */
  observedBy: words.optional(),
});
export type ValidationScenario = z.infer<typeof validationScenarioSchema>;
export const validationObservationSchema = z.object({
  scenario: id,
  result: z.enum(["pass", "fail", "untested"]),
  live: z.boolean(),
  actual: words,
  evidence: z.array(id).max(32),
  standIns: z.array(words).max(20),
  unproven: z.array(words).max(20),
  attempted: z.array(words).max(20),
  missingCapability: words.optional(),
  reason: words.optional(),
});
/**
 * A run's observation of an unchanged scenario, carried from an earlier run
 * by its revision instead of restated (INF-11899 part F): the host copies
 * that run's observation, and its evidence stays kept on that run.
 */
export const carriedObservationSchema = z
  .object({ scenario: id, carriedFrom: revision.min(1) })
  .strict();
/** The observation as the record keeps it; `carriedFrom` names the run holding its evidence. */
export const keptObservationSchema = validationObservationSchema.extend({
  carriedFrom: revision.min(1).optional(),
});
export type ValidationObservation = z.infer<typeof keptObservationSchema>;

function formatBadEvidenceRef(
  obsIndex: number,
  refIndex: number,
  ref: string,
  ids: readonly string[],
): string {
  // i18n-exempt: served only to crewmates as a report tool refusal
  const shape =
    ref.includes("/") || ref.includes("\\")
      ? "a file path"
      : ref.includes(".")
        ? "a file name"
        : "not a valid evidence id";
  // i18n-exempt: served only to crewmates as a report tool refusal
  const available = ids.length ? `: ${ids.join(", ")}` : " (none declared)";
  // i18n-exempt: served only to crewmates as a report tool refusal
  return `observations[${obsIndex}].evidence[${refIndex}] ("${ref}") is ${shape}; it must name an evidence id from validation.evidence${available}.`;
}

/**
 * Checks a raw validation run payload for observation evidence references that
 * fail the id pattern (such as file paths or file names) before schema parsing,
 * so the refusal lists the ids declared in validation.evidence.
 */
export function observationEvidenceRefRefusal(input: unknown): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  const record = input as { kind?: unknown; observations?: unknown; evidence?: unknown };
  if (record.kind !== "run" || !Array.isArray(record.observations)) return undefined;
  const ids = Array.isArray(record.evidence)
    ? record.evidence
        .map((item) =>
          item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string"
            ? (item as { id: string }).id
            : "",
        )
        .filter((item) => item.length > 0)
    : [];
  const problems: string[] = [];
  for (const [obsIndex, obs] of record.observations.entries()) {
    if (!obs || typeof obs !== "object") continue;
    const refs = (obs as { evidence?: unknown }).evidence;
    if (!Array.isArray(refs)) continue;
    for (const [refIndex, ref] of refs.entries()) {
      if (typeof ref === "string" && !ID_RE.test(ref))
        problems.push(formatBadEvidenceRef(obsIndex, refIndex, ref, ids));
    }
  }
  return problems.length ? problems.join(" ") : undefined;
}
export const validationEvidenceSourceSchema = z.object({
  id,
  path: words,
  description: words,
  /** A recording's still frame, checked by the existing card-media owner. */
  poster: words.optional(),
});
export const validationEvidenceSchema = z.object({
  id,
  description: words,
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z
    .number()
    .int()
    .positive()
    .max(16 * 1024 * 1024),
  file: z.string().regex(/^[a-zA-Z0-9_-]+\.(png|jpg|webp|mp4|gif|txt|json|log)$/),
  /** An immutable text excerpt or rendered attachment, not the original mutable path. */
  text: z
    .string()
    .max(1024 * 1024)
    .optional(),
  picture: z.string().optional(),
  media: z.string().optional(),
  durationMs: z.number().int().positive().optional(),
  posterFile: z.string().optional(),
  posterDigest: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});
export type ValidationEvidence = z.infer<typeof validationEvidenceSchema>;
const runFields = {
  kind: z.literal("run"),
  id,
  head,
  scenarioRevision: revision,
  completion: z.enum(["complete", "interrupted", "unknown"]),
  verdict: validationVerdictSchema,
  reason: words,
  observations: z.array(z.union([validationObservationSchema, carriedObservationSchema])).max(100),
};
export const validationRunInputSchema = z.object({
  ...runFields,
  evidence: z.array(validationEvidenceSourceSchema).max(32),
});
export const validationRunSchema = z.object({
  ...runFields,
  observations: z.array(keptObservationSchema).max(100),
  evidence: z.array(validationEvidenceSchema).max(32),
  revision,
  deviceId: z.string().nullable(),
  at: z.number(),
  /** Check request ids that actually authorized this run, kept for the private audit. */
  checkApprovals: z.array(id).optional(),
});
export type ValidationRun = z.infer<typeof validationRunSchema>;
export const validationReviewSchema = z.object({
  kind: z.literal("review"),
  head,
  revision,
  code: z.enum(["clear", "findings", "blocked"]),
  /** The findings the code judgment rests on (INF-1875): the verdict is this record, never a line of the report. */
  findings: z.array(reviewFindingSchema).max(100).optional(),
  /** The reviewer's risk of merging the change as it stands, recorded beside the checks and never a hold. */
  risk: z.object({ level: reviewRiskSchema, why: words }).optional(),
  coverage: z.enum(["complete", "missing"]),
  coverageReason: words,
  effects: z.array(id).max(100),
  omitted: z.array(words).max(100),
  verdict: validationVerdictSchema,
  reason: words,
});
export type ValidationReview = z.infer<typeof validationReviewSchema>;
export const validationForgeWriteSchema = z.object({
  host: z.string().min(1).max(255),
  method: z.enum(["POST", "PATCH", "PUT", "DELETE"]),
  path: z.string().min(1).max(4096),
  /** SHA-256 of the exact JSON body bytes, absent only when the call has no body. */
  bodyDigest: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});
export type ValidationForgeWrite = z.infer<typeof validationForgeWriteSchema>;
export const validationEffectSchema = z.object({
  kind: z.literal("effect"),
  id,
  head,
  scenario: id,
  action: words,
  destination: words,
  audience: words,
  visibility: z.enum(["captain-only", "others", "uncertain"]),
  persistent: z.boolean(),
  purpose: words,
  lastingEffects: words,
  cleanup: words,
  access: words,
  /** A reproduction before the first edit has no changed code to clear. */
  preChange: z.boolean(),
  /** Only a task's own PR needed to obtain proof; never permits merge or marks proof accepted. */
  prerequisitePublication: z.boolean(),
  publication: z.object({ repoId: id, branch: words }).optional(),
  /** A declared forge write is bound to the exact call sent, not merely a permission id. */
  forgeWrite: validationForgeWriteSchema.optional(),
  /** Current consent to use after exact independent review: direction id, standing, or a kept yes card. */
  allowance: z.string().min(1).max(200).optional(),
  /**
   * INF-8125: the id of the finding that blocks in this version's review
   * whose evidence this effect gathers, such as a check run showing a
   * repaired test fails. A review that keeps that finding may clear the
   * effect; that clears neither the finding nor the code.
   */
  diagnosticFor: reviewFindingSchema.shape.id.optional(),
});
export const validationGapSchema = z.object({
  kind: z.literal("gap"),
  id,
  head,
  scenario: id,
  missingCapability: words,
  reason: words,
  alternatives: z
    .array(z.object({ attempted: words, result: words }))
    .min(1)
    .max(20),
  remedies: z.array(words).min(1).max(20),
  /**
   * INF-11899 part F: asked with the plan, before any run, for a required
   * scenario that names no `observedBy`. Not bound to a run or a version.
   */
  planned: z.boolean().optional(),
});
/**
 * INF-1824: one approval of a check's declared resources and cost per run,
 * kept by the check's id for every later run and version of the task while
 * the check declares the same resources and cost.
 */
export const validationCheckSchema = z.object({
  kind: z.literal("check"),
  id,
  head,
  scenario: id,
  /**
   * INF-4446: the yes on the task's Already allowed list that the crewmate
   * judged covers the check's declared resources and cost per run: a kept
   * yes's card, `standing` for the captain's standing override, or a `d:` direction id. The
   * approval rests on that yes, with no new card, while it stands.
   */
  allowance: z.string().min(1).max(200).optional(),
});
export const validationRequestSchema = z.discriminatedUnion("kind", [
  validationEffectSchema,
  validationGapSchema,
  validationCheckSchema,
]);
export type ValidationRequest = z.infer<typeof validationRequestSchema>;
export const validationPlanSchema = z.object({
  kind: z.literal("plan"),
  /** Compare-and-set, including zero for a task's first scenario set. */
  previousRevision: revision,
  reason: words,
  scenarios: z.array(validationScenarioSchema).max(100),
});
export const validationDecisionSchema = z.object({
  kind: z.literal("decision"),
  request: id,
  /** An already emitted ordinary decision on this task; only its exact chrome choice grants permission. */
  card: z.string().min(1).max(200),
  action: id,
});
export const validationEffectStateSchema = z.object({
  kind: z.literal("effect-state"),
  request: id,
  state: z.enum(["started", "succeeded", "failed", "unknown"]),
  evidence: words,
});
export const liveValidationInputSchema = z.discriminatedUnion("kind", [
  validationPlanSchema,
  validationRunInputSchema,
  validationReviewSchema,
  z.object({ kind: z.literal("request"), request: validationRequestSchema }),
  validationEffectStateSchema,
]);
export type LiveValidationInput = z.infer<typeof liveValidationInputSchema>;
export const keptValidationInputSchema = z.discriminatedUnion("kind", [
  validationPlanSchema,
  z.object({ ...runFields, evidence: z.array(validationEvidenceSchema).max(32) }),
  validationReviewSchema,
  z.object({ kind: z.literal("request"), request: validationRequestSchema }),
  validationDecisionSchema,
  validationEffectStateSchema,
]);
export type KeptValidationInput = z.infer<typeof keptValidationInputSchema>;

export const validationPermissionSchema = z.object({
  request: validationRequestSchema,
  scenario: validationScenarioSchema,
  state: z.enum([
    "requested",
    "approved",
    "declined",
    "expired",
    "started",
    "succeeded",
    "failed",
    "unknown",
  ]),
  at: z.number(),
  decision: z
    .object({
      card: z.string(),
      offer: z.string(),
      action: z.string(),
      lifecycle: z.string().optional(),
    })
    .optional(),
  answer: z.object({ at: z.number(), action: z.string(), label: z.string() }).optional(),
  outcome: words.optional(),
  /** Source of the approval, once granted: a kept card, standing override, or a direction the task's crew is served. */
  yes: z.string().min(1).max(200).optional(),
  /** The named source as of the request, never rebound to later words under the same id. */
  allowanceSnapshot: z
    .object({ at: z.number(), revision: z.number().int().positive().optional() })
    .optional(),
});
export type ValidationPermission = z.infer<typeof validationPermissionSchema>;
/** Private audit words; the allowance id remains in the typed record. */
export function validationConsentWords(permission: ValidationPermission): string | undefined {
  const { yes, answer } = permission;
  if (!yes) return undefined;
  const kind = yes.startsWith("d:")
    ? "Your standing direction"
    : yes === STANDING_WORDS_FROM
      ? "Your standing reply"
      : "Your yes on a card";
  return answer?.label ? `${kind}: “${answer.label}”` : kind;
}

export const liveValidationSchema = z.object({
  /** Changes to facts a reviewer reads, excluding judgments themselves. Older records start at zero. */
  stateRevision: revision.optional(),
  scenarioRevision: revision,
  scenarios: z.array(validationScenarioSchema),
  plans: z.array(
    z.object({
      revision,
      reason: words,
      scenarios: z.array(validationScenarioSchema),
      at: z.number(),
    }),
  ),
  runs: z.array(validationRunSchema),
  reviews: z.array(
    validationReviewSchema.extend({
      reviewer: z.string(),
      stateRevision: revision.optional(),
      at: z.number(),
      scenarioRevision: revision,
    }),
  ),
  permissions: z.array(validationPermissionSchema),
});
export type LiveValidation = z.infer<typeof liveValidationSchema>;
/** INF-1824: the host-drawn checklist's field, whose ticked values are the gaps the captain accepts. */
export const VALIDATION_GAPS_FIELD = "inf-accepted-gaps";
export const LIVE_VALIDATION_WORDS = {
  demonstrated: "Demonstrated for this version",
  noSurface: "No running surface",
  exception: "Proceeding without live proof",
  awaiting: "Awaiting live validation",
} as const;
export const emptyValidation = (): LiveValidation => ({
  scenarioRevision: 0,
  scenarios: [],
  plans: [],
  runs: [],
  reviews: [],
  permissions: [],
});
export const latestValidationRun = (state: LiveValidation | undefined) => state?.runs.at(-1);
export const validationRevision = (state: LiveValidation | undefined) =>
  latestValidationRun(state)?.revision ?? 0;
export const validationStateRevision = (state: LiveValidation | undefined) =>
  state?.stateRevision ?? 0;
export function validationAssignment(state: LiveValidation | undefined, head: string) {
  return {
    head,
    revision: validationRevision(state),
    scenarioRevision: state?.scenarioRevision ?? 0,
    stateRevision: validationStateRevision(state),
    effects:
      state?.permissions
        .filter((item) => item.request.kind === "effect")
        .map((item) => item.request.id) ?? [],
  };
}
export const validationPair = (head: string, revision: number) => `${head}:${revision}`;
/**
 * Whether two plan entries claim the same thing. `observedBy` names how a
 * scenario is observed, not what it claims, so naming or changing it keeps
 * carried proof, pending answers and effect starts (a planned gap checks the
 * observer itself, `standingGap`).
 */
export function sameScenario(a: ValidationScenario, b: ValidationScenario): boolean {
  return (Object.keys(validationScenarioSchema.shape) as (keyof ValidationScenario)[]).every(
    (key) => key === "observedBy" || a[key] === b[key],
  );
}
/** Why a scenario cannot take a planned gap, or undefined when it can. */
export function plannedGapProblem(scenario: ValidationScenario): string | undefined {
  // i18n-exempt: served only to crewmates as a report tool refusal
  if (scenario.importance !== "required")
    return `Scenario ${scenario.id} has importance ${scenario.importance}, not required; a gap covers only a required scenario.`;
  // i18n-exempt: served only to crewmates as a report tool refusal
  if (scenario.observedBy !== undefined)
    return `Scenario ${scenario.id} names what observes it (observedBy: ${JSON.stringify(scenario.observedBy)}), so its gap is asked from a run, not the plan: run it, and only if it cannot be observed record it untested and ask then. A planned gap is for a required scenario that names no observedBy.`;
  return undefined;
}

/**
 * A gap request the captain's answer can still count for (INF-11899 parts F
 * and G), the one rule for binding its card, its click and the proof-read
 * hold. A planned gap, asked with the plan before any run, stands while its
 * check reads the same and still takes a planned gap. A gap from a run stands
 * while its check reads the same and the run (the latest by default) leaves
 * it untested for the same missing capability and reason, whatever version
 * the request was asked at: a commit records no run, so a builder's fix while
 * the card waits keeps it, and an accepted gap holds for every later version
 * anyway. A rewording of that check, or a run that passes, fails or records
 * another gap for it, makes the card ask again; a rewording of another check
 * leaves this gap standing.
 */
export function standingGap(
  state: LiveValidation,
  permission: ValidationPermission,
  run: ValidationRun | undefined = latestValidationRun(state),
): boolean {
  if (permission.request.kind !== "gap") return false;
  const scenario = state.scenarios.find((item) => item.id === permission.scenario.id);
  if (!scenario || !sameScenario(permission.scenario, scenario)) return false;
  if (permission.request.planned) return plannedGapProblem(scenario) === undefined;
  const observation = run?.observations.find((item) => item.scenario === permission.scenario.id);
  return (
    run !== undefined &&
    run.verdict === "inconclusive" &&
    observation?.result === "untested" &&
    observation.missingCapability === permission.request.missingCapability &&
    observation.reason === permission.request.reason
  );
}

export function demonstrated(observation: ValidationObservation): boolean {
  return observation.result === "pass" && observation.live && observation.unproven.length === 0;
}
/**
 * INF-1824: an accepted gap is kept by the check's id through rewording,
 * plan changes and later versions; it ends only when that check runs and
 * fails or leaves the list of checks (`recordValidation`).
 */
export function acceptedGap(
  state: LiveValidation,
  scenario: string,
): ValidationPermission | undefined {
  return state.permissions.find(
    (permission) =>
      permission.state === "approved" &&
      permission.request.kind === "gap" &&
      permission.request.scenario === scenario,
  );
}
export function gapPermission(
  state: LiveValidation,
  scenario: ValidationScenario,
  observation: ValidationObservation,
): ValidationPermission | undefined {
  return observation.result === "untested" ? acceptedGap(state, scenario.id) : undefined;
}
/** The same resources and cost per run, which is all a check approval covers. */
export function sameCheckReach(a: ValidationScenario, b: ValidationScenario): boolean {
  return a.resources === b.resources && a.cost === b.cost;
}
/**
 * INF-9366 finding 2: the fields a check's own approval card shows (the
 * Check approval panel in `crewmateCards`), in the order it shows them.
 * The captain's click on that card counts while these are unchanged; the
 * check's other fields were never in front of them.
 */
export const SHOWN_CHECK_FIELDS = ["action", "resources", "cost"] as const;
/** The shown fields that differ between the check as asked and as planned now. */
export function changedShownCheck(
  asked: ValidationScenario,
  now: ValidationScenario,
): (typeof SHOWN_CHECK_FIELDS)[number][] {
  return SHOWN_CHECK_FIELDS.filter((key) => asked[key] !== now[key]);
}
/**
 * INF-1824: the approval kept on a check, current while it declares the same
 * reach and cost. INF-4446: and while the yes it rests on is still on the
 * task's Already allowed list (`kept`, the captain's yeses by card and when
 * each was given), so taking that yes back, or replacing it, ends it.
 */
export type ValidationAllowance = { card: string; at: number; revision?: number };

export function checkApproval(
  state: LiveValidation,
  scenario: ValidationScenario,
  kept: readonly ValidationAllowance[] = [],
): ValidationPermission | undefined {
  return state.permissions.find(
    (permission) =>
      permission.state === "approved" &&
      permission.request.kind === "check" &&
      permission.request.scenario === scenario.id &&
      sameCheckReach(permission.scenario, scenario) &&
      (permission.yes === undefined ||
        kept.some(
          (entry) =>
            entry.card === permission.yes &&
            entry.at === permission.answer?.at &&
            entry.revision === permission.allowanceSnapshot?.revision,
        )),
  );
}
/**
 * INF-4446: what a yes on a check's own approval card covers, as the one
 * record of the captain's yeses keeps it: the check's declared resources and
 * the cost of one run, the words its card showed.
 */
export function checkYesCovers(scenario: ValidationScenario): string {
  return `Runs of the check "${scenario.action}" that use only "${scenario.resources ?? ""}" and cost no more than "${scenario.cost ?? ""}" each`;
}
/** Closed contradictions, not a judgment of whether the evidence proves the claim. */
export function checkValidationRun(
  state: LiveValidation,
  run: Pick<
    ValidationRun,
    "scenarioRevision" | "observations" | "evidence" | "verdict" | "completion"
  >,
): string | undefined {
  if (run.scenarioRevision !== state.scenarioRevision) {
    const ids = state.scenarios.map((scenario) => scenario.id);
    const list = ids.length ? `: ${ids.join(", ")}` : " (none)";
    return `scenarioRevision is ${run.scenarioRevision}, and the current scenario revision is ${state.scenarioRevision} with ${ids.length} scenario${ids.length === 1 ? "" : "s"}${list}. Run the current scenarios and send scenarioRevision ${state.scenarioRevision}.`;
  }
  const ids = new Set(state.scenarios.map((scenario) => scenario.id));
  const observed = new Set(run.observations.map((item) => item.scenario));
  if (
    run.observations.length !== ids.size ||
    observed.size !== ids.size ||
    run.observations.some((item) => !ids.has(item.scenario))
  ) {
    const missing = state.scenarios
      .map((scenario) => scenario.id)
      .filter((scenarioId) => !observed.has(scenarioId));
    const unknown = [
      ...new Set(
        run.observations.map((item) => item.scenario).filter((scenarioId) => !ids.has(scenarioId)),
      ),
    ];
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const item of run.observations) {
      if (seen.has(item.scenario)) duplicates.add(item.scenario);
      seen.add(item.scenario);
    }
    const parts: string[] = [];
    // i18n-exempt: served only to crewmates as a report tool refusal
    if (missing.length) parts.push(`missing ${missing.join(", ")}`);
    // i18n-exempt: served only to crewmates as a report tool refusal
    if (unknown.length) parts.push(`unknown ${unknown.join(", ")}`);
    // i18n-exempt: served only to crewmates as a report tool refusal
    if (duplicates.size) parts.push(`duplicate ${[...duplicates].join(", ")}`);
    const expected = [...ids].join(", ") || "none";
    // i18n-exempt: served only to crewmates as a report tool refusal
    return `Record one observation for every scenario in revision ${state.scenarioRevision} (${expected}), including ones that could not run: ${parts.join("; ")}.`;
  }
  const evidence = new Set(run.evidence.map((item) => item.id));
  if (evidence.size !== run.evidence.length) return "Evidence identities must be unique.";
  const observationProblems: string[] = [];
  for (const observation of run.observations) {
    // A carried observation's evidence was checked and kept on the run it names.
    if (observation.carriedFrom !== undefined) continue;
    const unkept = observation.evidence.filter((ref) => !evidence.has(ref));
    if (unkept.length > 0) {
      const kept = [...evidence];
      // i18n-exempt: served only to crewmates as a report tool refusal
      observationProblems.push(
        `Observation for scenario ${observation.scenario} names evidence not kept in validation.evidence: ${unkept.join(", ")} (kept: ${kept.length ? kept.join(", ") : "none"}). Name kept evidence ids or add them to validation.evidence.`,
      );
    }
    // i18n-exempt: served only to crewmates as a report tool refusal
    if (observation.result !== "untested" && observation.evidence.length === 0)
      observationProblems.push(
        `Observation for scenario ${observation.scenario} is an executed result and needs kept evidence.`,
      );
    if (
      observation.result === "untested" &&
      (observation.live || !observation.reason || observation.attempted.length === 0)
    ) {
      const problems: string[] = [];
      // i18n-exempt: served only to crewmates as a report tool refusal
      if (observation.live) problems.push("live is true (must be false)");
      // i18n-exempt: served only to crewmates as a report tool refusal
      if (!observation.reason) problems.push("reason is missing");
      // i18n-exempt: served only to crewmates as a report tool refusal
      if (observation.attempted.length === 0)
        problems.push("attempted is empty (list at least one attempted alternative)");
      // i18n-exempt: served only to crewmates as a report tool refusal
      observationProblems.push(
        `Untested observation for scenario ${observation.scenario} cannot be recorded: ${problems.join("; ")}. Set live false and give attempted alternatives and a reason.`,
      );
    }
  }
  if (observationProblems.length > 0) return observationProblems.join(" ");
  return verdictContradiction(run.verdict, run, state.scenarios);
}
/**
 * The evidence an observation names, read from the run that kept it: a
 * carried observation's evidence stays on the run it was carried from.
 */
export function observationEvidence(
  state: Pick<LiveValidation, "runs"> | undefined,
  run: Pick<ValidationRun, "evidence"> | undefined,
  observation: Pick<ValidationObservation, "evidence" | "carriedFrom"> | undefined,
): ValidationEvidence[] {
  if (!observation) return [];
  const home =
    observation.carriedFrom === undefined
      ? run
      : state?.runs.find((item) => item.revision === observation.carriedFrom);
  return home?.evidence.filter((item) => observation.evidence.includes(item.id)) ?? [];
}

/**
 * The runs whose kept evidence a run's observations read: each earlier run
 * a carried observation names, then the run itself, last. Whatever serves,
 * shows or verifies a run's proof reads all of them.
 */
export function runWithCarried(
  state: Pick<LiveValidation, "runs"> | undefined,
  run: ValidationRun | undefined,
): ValidationRun[] {
  if (!run) return [];
  const homes = new Set(run.observations.map((item) => item.carriedFrom));
  return [...(state?.runs.filter((item) => item !== run && homes.has(item.revision)) ?? []), run];
}

/**
 * INF-11899 part F: a run waits for no proof read while a required scenario
 * in it is neither demonstrated live nor observed failing, nor covered by an
 * accepted gap or a gap request still current: a read of it could only say
 * inconclusive.
 * A no-surface run is never held; it needs the reviewer's reason. Returns
 * the scenarios that hold it, with what passes, or undefined.
 */
export function proofReadHold(
  state: LiveValidation | undefined,
  run: ValidationRun | undefined = latestValidationRun(state),
): { scenarios: string[]; words: string } | undefined {
  if (!state || !run || run.verdict === "no-surface") return undefined;
  const scenarios = scenariosOfRun(state, run)
    .filter((scenario) => {
      if (scenario.importance !== "required") return false;
      const observation = run.observations.find((item) => item.scenario === scenario.id);
      if (observation && (demonstrated(observation) || observation.result === "fail")) return false;
      if (observation && gapPermission(state, scenario, observation)) return false;
      // A request the captain's answer could no longer count for, for another
      // reason or a reworded check, does not release the run: it is asked again.
      return !state.permissions.some(
        (permission) =>
          permission.state === "requested" &&
          permission.request.scenario === scenario.id &&
          standingGap(state, permission, run),
      );
    })
    .map((scenario) => scenario.id);
  if (!scenarios.length) return undefined;
  // i18n-exempt: served only to agents as the report tool's receipt and a wake's missing fact
  return {
    scenarios,
    words: `Run ${run.revision} is held from the proof read: required scenario${scenarios.length === 1 ? "" : "s"} ${scenarios.join(", ")} ${scenarios.length === 1 ? "has" : "have"} no live observation and no current gap request, so a read could only say inconclusive. What passes: observe ${scenarios.length === 1 ? "it" : "each"} live in a new run that carries the unchanged scenarios with carriedFrom ${run.revision}, or, when no check you can run reaches it, record a gap request for it against this run, which leaves it untested; a request for another reason, or one whose check was reworded since, no longer counts, so ask again.`,
  };
}

/** The required scenarios a run holds no live proof of, an accepted gap's among them. */
export function unprovenRequired(
  run: Pick<ValidationRun, "observations">,
  scenarios: readonly ValidationScenario[],
): ValidationScenario[] {
  return scenarios.filter((scenario) => {
    if (scenario.importance !== "required") return false;
    const observation = run.observations.find((item) => item.scenario === scenario.id);
    return !observation || !demonstrated(observation);
  });
}
/**
 * The verdicts a run's own observations rule out: closed contradictions,
 * not a judgment of whether the evidence proves the claim. The run and
 * every review of it obey them alike (INF-3664), so a review never records
 * a verdict its run could not carry, which acceptance would refuse as a
 * mismatch: a gap the captain accepted is still missing proof, so its run
 * and its review stay inconclusive.
 */
export function verdictContradiction(
  verdict: ValidationRun["verdict"],
  run: Pick<ValidationRun, "observations" | "completion">,
  scenarios: readonly ValidationScenario[],
): string | undefined {
  if (verdict !== "no-go" && run.observations.some((item) => item.result === "fail"))
    return "An observed failure is no-go, never an exception or a pass.";
  if (
    verdict === "no-surface" &&
    run.observations.some(
      (item) =>
        item.result !== "untested" || item.live || item.missingCapability || item.unproven.length,
    )
  )
    return "No running surface contradicts an executed result.";
  const missing = unprovenRequired(run, scenarios).map((scenario) => scenario.id);
  if (
    verdict === "go" &&
    (run.completion !== "complete" || scenarios.length === 0 || missing.length > 0)
  ) {
    const reasons: string[] = [];
    // i18n-exempt: served only to agents as a report tool refusal
    if (run.completion !== "complete")
      reasons.push(`completion is ${run.completion} (must be complete)`);
    // i18n-exempt: served only to agents as a report tool refusal
    if (scenarios.length === 0) reasons.push("the plan has no scenarios");
    // i18n-exempt: served only to agents as a report tool refusal
    if (missing.length > 0)
      reasons.push(
        `this run lacks live proof for ${missing.length} required scenario${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}`,
      );
    // i18n-exempt: served only to agents as a report tool refusal
    return `Go requires completed live proof for every required scenario, but ${reasons.join("; ")}. Record verdict inconclusive until every required scenario has completed live proof.`;
  }
  return undefined;
}
/** The scenarios a run was recorded against: its own plan revision, which a later plan may have replaced. */
export function scenariosOfRun(
  state: LiveValidation,
  run: Pick<ValidationRun, "scenarioRevision">,
): ValidationScenario[] {
  return (
    state.plans.find((plan) => plan.revision === run.scenarioRevision)?.scenarios ?? state.scenarios
  );
}
/**
 * Whether a review leaves no coverage missing (INF-3883). A required
 * scenario the run left untested under the captain's accepted gap is not
 * omitted coverage: the captain's consent is the typed fact, so a review
 * whose only omissions are exactly such scenarios' ids still covers the
 * change. The gap stays missing proof and acceptance shows it as an
 * exception. Coverage missing with no omission named stays incomplete: the
 * app never reads the reviewer's reason.
 */
function reviewCovers(
  state: LiveValidation,
  review: ValidationReview,
  run: ValidationRun,
): boolean {
  if (review.coverage === "complete" && !review.omitted.length) return true;
  return (
    review.omitted.length > 0 &&
    review.omitted.every((omitted) => {
      const scenario = state.scenarios.find((item) => item.id === omitted);
      const observation = run.observations.find((item) => item.scenario === omitted);
      return (
        scenario?.importance === "required" &&
        observation !== undefined &&
        gapPermission(state, scenario, observation) !== undefined
      );
    })
  );
}
/**
 * Which part of a review holds acceptance, and who supplies it (INF-3717
 * piece 1): a refusal names the one thing missing, never the whole rule.
 */
function reviewGap(
  state: LiveValidation,
  review: ValidationReview | undefined,
  run: ValidationRun,
): { missing: string; by: ValidationSupplier } {
  if (!review)
    return {
      missing: `No independent review of run ${run.revision} at this version is recorded; the reviewer supplies it once your report of the run reaches it: the host returns that report to your open review, and the first mate starts a review when none is open.`,
      by: "reviewer",
    };
  if (review.code !== "clear")
    return {
      missing: `The review at this version did not clear the code (code: ${review.code}); the crewmate answers its findings and the reviewer reviews again.`,
      by: "crewmate",
    };
  if (!reviewCovers(state, review, run))
    return {
      missing: `The review at this version found coverage incomplete${review.omitted.length ? ` (omitted: ${review.omitted.join("; ")})` : ""}: ${review.coverageReason} The crewmate covers it and the reviewer reviews again.`,
      by: "crewmate",
    };
  return {
    missing: `The review's verdict (${review.verdict}) differs from the run's (${run.verdict}); the reviewer re-reads the run and records the verdict it supports, or the crewmate runs the scenarios again.`,
    by: "reviewer",
  };
}

/**
 * Who supplies the part of acceptance that is missing (INF-3717 piece 2):
 * the crewmate's own run or fix, or the independent reviewer, which the
 * host returns the crewmate's report to.
 */
export type ValidationSupplier = "crewmate" | "reviewer";
/**
 * Whether two versions hold the same files: the same version, or git read
 * the same tree id for both and the same change reading against the
 * default branch. Only commit messages, order or squashing can differ
 * between them, so no scenario can tell them apart.
 */
export type SameFiles = (a: string, b: string) => boolean;

/**
 * The same-files rule over the tree ids and change readings the home stored
 * by version (`TaskDelivery.versionTrees`, the stored readings). The tree
 * alone is not enough: a squash made with `git reset --soft` onto a moved
 * default branch keeps the reviewed tree but would undo that branch's newer
 * work on merge, and its change reading differs. A version missing either
 * fact, such as one an older computer read, matches only itself.
 */
export function sameFilesIn(
  trees: Readonly<Record<string, string>> | undefined,
  readingOf: (head: string) => string | undefined,
): SameFiles {
  return (a, b) => {
    if (a === b) return true;
    const reading = readingOf(a);
    return Boolean(trees?.[a] && trees[a] === trees[b] && reading && reading === readingOf(b));
  };
}

const exactVersion: SameFiles = (a, b) => a === b;

const MISSING_PROOF =
  "Required proof is missing without the captain's exception for this specific gap.";

/**
 * Proof accepted at a version (INF-2672): the latest run of the current
 * scenarios, judged by an independent review at that version. The run may
 * sit at an earlier version: a review at this version that judged it is
 * the reviewer's typed word that the difference since reaches none of its
 * scenarios, so a wording commit keeps the proof already run. A version
 * with the same files as the reviewed one (INF-7520) reads that review as
 * its own: nothing a scenario runs differs between them.
 */
export function acceptedValidation(
  state: LiveValidation | undefined,
  head: string | undefined,
  sameFiles: SameFiles = exactVersion,
): {
  ready: boolean;
  label?: string;
  reason: string;
  missing?: string;
  by?: ValidationSupplier;
} {
  const run = latestValidationRun(state);
  if (!state || !run || !head || run.scenarioRevision !== state.scenarioRevision)
    return {
      ready: false,
      reason: "This version needs live validation of the current scenarios.",
      missing: !run
        ? "No live validation run is recorded; the crewmate runs the current scenarios and records the run."
        : "The latest run does not cover the current scenarios; the crewmate runs them and records the run.",
      by: "crewmate",
    };
  const review =
    state.reviews.findLast((item) => item.head === head && item.revision === run.revision) ??
    state.reviews.findLast((item) => item.revision === run.revision && sameFiles(item.head, head));
  if (!review && !sameFiles(run.head, head))
    return {
      ready: false,
      reason:
        "This version needs live validation of the current scenarios, or an independent review that the earlier run still reaches it.",
      missing:
        "The latest run is at another version and no review at this version judged it; the crewmate runs the scenarios again, or the reviewer reviews that the earlier run still reaches this version.",
      by: "crewmate",
    };
  // INF-11899 part F: the proof read waits for the crewmate, never a reader.
  const hold = review ? undefined : proofReadHold(state, run);
  if (hold)
    return {
      ready: false,
      reason: MISSING_PROOF,
      missing: hold.words,
      by: "crewmate",
    };
  if (
    !review ||
    review.code !== "clear" ||
    !reviewCovers(state, review, run) ||
    review.verdict !== run.verdict
  )
    return {
      ready: false,
      reason: "This version and evidence need an independent review of coverage and proof.",
      ...reviewGap(state, review, run),
    };
  if (
    run.completion !== "complete" ||
    run.verdict === "no-go" ||
    run.observations.some((item) => item.result === "fail")
  )
    return {
      ready: false,
      reason: "Interrupted, unknown or failed validation cannot be accepted.",
      missing: `The latest run is ${run.completion !== "complete" ? run.completion : run.verdict === "no-go" ? "no-go" : "a failure"}; the crewmate fixes the cause and runs the scenarios again.`,
      by: "crewmate",
    };
  if (run.verdict === "no-surface")
    return { ready: true, label: LIVE_VALIDATION_WORDS.noSurface, reason: review.reason };
  let exception = false;
  for (const scenario of state.scenarios) {
    const observation = run.observations.find((item) => item.scenario === scenario.id);
    if (!observation)
      return {
        ready: false,
        reason: "A scenario has no observation.",
        missing: `Scenario ${scenario.id} has no observation in the latest run; the crewmate runs it.`,
        by: "crewmate",
      };
    if (scenario.importance === "supplementary" || demonstrated(observation)) continue;
    if (!gapPermission(state, scenario, observation))
      return {
        ready: false,
        reason: MISSING_PROOF,
        missing: `Scenario ${scenario.id} has no live proof and no exception for its gap; the crewmate drives it live, or asks the captain for an exception.`,
        by: "crewmate",
      };
    exception = true;
  }
  if (!state.scenarios.length)
    return {
      ready: false,
      reason: "An empty scenario set needs an accepted no-running-surface reason.",
      missing:
        "No scenario is planned and no run says there is no running surface; the crewmate plans scenarios or records a no-surface run for review.",
      by: "crewmate",
    };
  return {
    ready: true,
    label: exception ? LIVE_VALIDATION_WORDS.exception : LIVE_VALIDATION_WORDS.demonstrated,
    reason: review.reason,
  };
}

/** The run a recorded proof waits for a reader at, and the version it proves. */
export type ProofAwaitingReader = { run: number; head: string };

/**
 * The proof that waits for an independent reader (INF-6536 finding 3):
 * acceptance at the version the task last recorded validation for, or at
 * the latest run's own version while it has recorded none, names the reviewer as what is
 * missing. Whether a review is open to read it is the caller's typed fact.
 */
export function proofAwaitingReader(
  state: LiveValidation | undefined,
  head: string | undefined,
  sameFiles?: SameFiles,
): ProofAwaitingReader | undefined {
  const run = latestValidationRun(state);
  if (!run) return undefined;
  const at = head ?? run.head;
  const acceptance = acceptedValidation(state, at, sameFiles);
  return !acceptance.ready && acceptance.by === "reviewer"
    ? { run: run.revision, head: at }
    : undefined;
}

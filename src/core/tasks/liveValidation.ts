import type { CaptainAllowance } from "@shared/captainAllowances";
import { STANDING_WORDS_FROM } from "@shared/holds";
import {
  acceptedGap,
  changedShownCheck,
  checkApproval,
  checkValidationRun,
  emptyValidation,
  type KeptValidationInput,
  LIVE_VALIDATION_WORDS,
  type LiveValidation,
  latestValidationRun,
  plannedGapProblem,
  sameCheckReach,
  sameScenario,
  scenariosOfRun,
  standingGap,
  unprovenRequired,
  type ValidationAllowance,
  type ValidationObservation,
  type ValidationPermission,
  type ValidationRequest,
  type ValidationReview,
  type ValidationRun,
  type ValidationScenario,
  validationRevision,
  validationScenarioSchema,
  validationStateRevision,
  verdictContradiction,
} from "@shared/liveValidation";
import { findingsBlock } from "@shared/rigor";
import { appTool } from "../axi/appToolWords";

/**
 * INF-3664: a review's verdict obeys the rules its run's own record obeys,
 * so a proof read never records one the run could not carry. On INF-3617 a
 * reviewer read a run whose one gap the captain had accepted and recorded
 * go; acceptance, which needs the two verdicts to match, then sent the
 * builder back to prove again. The refusal names the run and, for an
 * accepted gap, the verdict it keeps.
 */
function reviewVerdictProblem(
  state: LiveValidation,
  run: ValidationRun,
  verdict: ValidationRun["verdict"],
): string | undefined {
  const scenarios = scenariosOfRun(state, run);
  const problem = verdictContradiction(verdict, run, scenarios);
  if (!problem) return undefined;
  const ruled = `${problem} Run ${run.revision}'s own record rules out ${verdict}, so a review of it cannot record it either; record the verdict that run can carry.`;
  if (verdict !== "go" || run.observations.some((item) => item.result === "fail")) return ruled;
  const accepted = unprovenRequired(run, scenarios)
    .filter((scenario) => acceptedGap(state, scenario.id))
    .map((scenario) => scenario.id);
  if (!accepted.length) return ruled;
  return `${ruled} The captain's accepted gap for ${accepted.join(", ")} leaves that proof missing, so the run and its review stay inconclusive; the host shows the gap as ${LIVE_VALIDATION_WORDS.exception}.`;
}

function missingAllowance(source: string): string {
  return `${source === STANDING_WORDS_FROM ? "No standing override of the captain's stands on this task now." : `No current consent from ${source} stands on this task.`} Name a current direction you are served, heard from the captain, by its d: id, standing for the task override, or a kept yes's card from Already allowed whose words cover the request; a direction whose served heard is false is no yes. Otherwise ask through ${appTool("emit_card")}.validation_request.`;
}

/** The project and branch a task publishes its change on. */
export type BranchPublication = { repoId: string; branch: string };

function publishesBranch(
  permission: ValidationPermission,
  publication: BranchPublication,
): permission is ValidationPermission & {
  request: Extract<ValidationPermission["request"], { kind: "effect" }>;
} {
  return (
    permission.request.kind === "effect" &&
    permission.request.prerequisitePublication &&
    permission.request.publication?.repoId === publication.repoId &&
    permission.request.publication.branch === publication.branch
  );
}

/**
 * A prerequisite publication of this project's branch that started and has
 * no known outcome. It holds every later publication of the branch until it
 * is reconciled, since a repeat could send it twice.
 */
export function unresolvedPublication(
  state: LiveValidation | undefined,
  publication: BranchPublication,
): ValidationPermission | undefined {
  return state?.permissions.find(
    (permission) =>
      publishesBranch(permission, publication) &&
      (permission.state === "started" || permission.state === "unknown"),
  );
}

/** States in which the captain's yes to publishing a branch still stands for its later versions. */
const BRANCH_APPROVAL_STATES: readonly ValidationPermission["state"][] = [
  "approved",
  "succeeded",
  "failed",
];

function changedRequestFields(
  previousRequest: ValidationRequest,
  nextRequest: ValidationRequest,
  previousScenario: ValidationScenario,
  nextScenario: ValidationScenario,
): string[] {
  const changed: string[] = [];
  const prevReq = previousRequest as Record<string, unknown>;
  const nextReq = nextRequest as Record<string, unknown>;
  const reqKeys = new Set([...Object.keys(prevReq), ...Object.keys(nextReq)]);
  for (const key of reqKeys) {
    if (JSON.stringify(prevReq[key]) !== JSON.stringify(nextReq[key]))
      changed.push(`request.${key}`);
  }
  for (const key of Object.keys(validationScenarioSchema.shape) as (keyof ValidationScenario)[]) {
    if (previousScenario[key] !== nextScenario[key]) changed.push(`scenario.${key}`);
  }
  return changed;
}

function gapMismatchReason(
  scenario: ValidationScenario,
  run: ValidationRun | undefined,
  observation: ValidationObservation | undefined,
  request: Extract<ValidationRequest, { kind: "gap" }>,
  head: string,
  scenarioRevision: number,
): string {
  // i18n-exempt: served only to crewmates as a report tool refusal
  if (scenario.importance !== "required")
    return `Scenario ${scenario.id} has importance ${scenario.importance}, not required; an exception covers only a required scenario's gap.`;
  // i18n-exempt: served only to crewmates as a report tool refusal
  if (!run)
    return `The current run recorded no gap for ${scenario.id} because no run is recorded yet. Record an inconclusive run with ${scenario.id} untested first.`;
  // i18n-exempt: served only to crewmates as a report tool refusal
  if (run.head !== head || run.scenarioRevision !== scenarioRevision)
    return `The latest run is for head ${run.head} at scenario revision ${run.scenarioRevision}, not current head ${head} at scenario revision ${scenarioRevision}, so the current version has no recorded gap for ${scenario.id}. Record an inconclusive run for ${head} at scenario revision ${scenarioRevision} first.`;
  // i18n-exempt: served only to crewmates as a report tool refusal
  if (run.verdict !== "inconclusive" || observation?.result !== "untested")
    return `The current run (verdict ${run.verdict}) recorded no gap for ${scenario.id} (observation result: ${observation?.result ?? "missing"}). An exception covers only an untested required scenario in an inconclusive run, never a failure.`;
  // i18n-exempt: served only to crewmates as a report tool refusal
  return `The current run recorded a gap for ${scenario.id} with missingCapability ${JSON.stringify(observation.missingCapability ?? "")} and reason ${JSON.stringify(observation.reason ?? "")}, which does not match request missingCapability ${JSON.stringify(request.missingCapability)} and reason ${JSON.stringify(request.reason)}. Send the exact missingCapability and reason recorded by the current run.`;
}

/** Pure transitions; TaskService is the only writer. Reports only consume consent the captain still keeps. */
export function recordValidation(
  previous: LiveValidation | undefined,
  input: KeptValidationInput,
  context: {
    head: string;
    deviceId: string | null;
    at: number;
    reviewer?: string;
    assignment?: {
      head: string;
      revision: number;
      scenarioRevision: number;
      stateRevision?: number;
      effects: string[];
    };
    decision?: { offer: string; lifecycle?: string };
    /** Current directions, standing override and kept yeses for this task. */
    allowances?: readonly (ValidationAllowance & Pick<CaptainAllowance, "words">)[];
    /** The task's project and branch now, which a publication approval is tied to. */
    publication?: BranchPublication;
  },
): LiveValidation {
  const state = structuredClone(previous ?? emptyValidation());
  function fail(reason: string): never {
    throw new Error(`Live validation refused: ${reason}`);
  }
  const currentAllowance = (permission: ValidationPermission) => {
    const { request, allowanceSnapshot } = permission;
    if (request.kind !== "effect" || !allowanceSnapshot) return undefined;
    return context.allowances?.find(
      (entry) =>
        entry.card === request.allowance &&
        entry.at === allowanceSnapshot.at &&
        entry.revision === allowanceSnapshot.revision,
    );
  };
  if (input.kind !== "review" && context.reviewer)
    fail("A reviewer judges proof, never records a builder's runs or permissions.");
  // INF-3751: a record an earlier build left with an expired approval its
  // plan declares again heals on its next write, before that write is judged.
  if (input.kind !== "review" && keepCheckApprovals(state))
    state.stateRevision = validationStateRevision(state) + 1;
  switch (input.kind) {
    case "plan": {
      if (input.previousRevision !== state.scenarioRevision)
        fail(
          `previousRevision is ${input.previousRevision}, and the current scenario revision is ${state.scenarioRevision}. Send previousRevision ${state.scenarioRevision} with your scenarios.`,
        );
      if (new Set(input.scenarios.map((item) => item.id)).size !== input.scenarios.length)
        fail("Scenario identities must be unique.");
      // INF-1824: an accepted gap lasts while its check is on the list.
      for (const permission of state.permissions) {
        if (permission.state !== "approved" || permission.request.kind !== "gap") continue;
        if (!input.scenarios.some((item) => item.id === permission.scenario.id))
          permission.state = "expired";
      }
      state.scenarioRevision++;
      state.scenarios = input.scenarios;
      keepCheckApprovals(state);
      retireShownChangedChecks(state);
      state.plans.push({
        revision: state.scenarioRevision,
        reason: input.reason,
        scenarios: input.scenarios,
        at: context.at,
      });
      break;
    }
    case "run": {
      if (!state.scenarioRevision) fail("Record scenarios before recording their run.");
      if (input.head !== context.head)
        fail(
          `head is ${input.head}, and this task's branch head is ${context.head}. Run validation on ${context.head} and send head ${context.head}.`,
        );
      const run = {
        ...input,
        observations: input.observations.map(
          (item): ValidationObservation =>
            "result" in item ? item : carryObservation(state, item, fail),
        ),
      };
      const problem = checkValidationRun(state, run);
      if (problem) fail(problem);
      const existing = state.runs.find((item) => item.id === run.id);
      if (existing) {
        const content = (kept: typeof run) =>
          JSON.stringify({
            ...kept,
            evidence: kept.evidence.map(({ id, digest, description, posterDigest }) => ({
              id,
              digest,
              description,
              posterDigest,
            })),
          });
        const {
          revision: _revision,
          deviceId: _device,
          at: _at,
          checkApprovals: _approvals,
          ...recorded
        } = existing;
        if (content(recorded) !== content(run))
          fail("A run identity cannot be reused for changed evidence or observations.");
        return state;
      }
      const checkApprovals: string[] = [];
      for (const scenario of state.scenarios) {
        const observation = run.observations.find((item) => item.scenario === scenario.id);
        // A carried observation ran under the approval its own run recorded.
        if (
          !scenario.resources ||
          observation?.result === "untested" ||
          observation?.carriedFrom !== undefined
        )
          continue;
        const approval = checkApproval(state, scenario, context.allowances);
        if (!approval)
          fail(
            `The check ${scenario.id} declares what it uses, and its run needs your approval of those resources and their cost per run first, resting on a yes the captain still keeps. Name a covering direction heard from the captain by its d: id, a kept yes's card, or ${STANDING_WORDS_FROM} for the captain's standing override as a new check request's allowance; otherwise ask through ${appTool("emit_card")}.validation_request. A run of this check that already passed at this version counts once it is approved: record that same run then, never run the check again only because it started first.`,
          );
        checkApprovals.push(approval.request.id);
      }
      // INF-1824: an accepted gap ends only when its check runs and fails.
      for (const permission of state.permissions) {
        if (permission.state !== "approved" || permission.request.kind !== "gap") continue;
        const observation = run.observations.find(
          (item) => item.scenario === permission.scenario.id,
        );
        if (observation?.result === "fail") permission.state = "expired";
      }
      state.runs.push({
        ...run,
        ...(checkApprovals.length ? { checkApprovals } : {}),
        revision: validationRevision(state) + 1,
        deviceId: context.deviceId,
        at: context.at,
      });
      break;
    }
    case "review": {
      const assigned = context.assignment;
      if (!context.reviewer || !assigned)
        fail("Only the independently assigned reviewer may judge validation.");
      if (input.head !== assigned.head || input.revision !== assigned.revision)
        fail("Judge only the version and evidence assigned to this review turn.");
      if (input.effects.some((id) => !assigned.effects.includes(id)))
        fail("Only effects assigned to this review may be cleared.");
      if (input.coverage === "complete" && input.omitted.length)
        fail("An omitted required scenario is incomplete coverage.");
      // The typed record is the verdict (INF-1875), so it cannot contradict
      // itself: a finding that blocks is not clear code, and code findings
      // rest on at least one finding.
      if (input.code === "clear" && findingsBlock(input.findings ?? []))
        fail("Code clear contradicts a finding that blocks; report code findings.");
      if (input.code === "findings" && !findingsBlock(input.findings ?? []))
        fail(
          "Code findings needs a finding that blocks (error, warning or ask-user); report code clear and keep the notes as findings.",
        );
      const judged = state.runs.find((run) => run.revision === input.revision);
      if (judged) {
        const problem = reviewVerdictProblem(state, judged, input.verdict);
        if (problem) fail(problem);
      }
      state.reviews.push({
        ...input,
        reviewer: context.reviewer,
        at: context.at,
        scenarioRevision: assigned.scenarioRevision,
        stateRevision: assigned.stateRevision ?? 0,
      });
      break;
    }
    case "request": {
      // A prerequisite publication is tied to the branch its version is
      // published from: a request that names none takes that branch, so its
      // approval covers the branch's later versions instead of asking again.
      const request =
        input.request.kind === "effect" &&
        input.request.prerequisitePublication &&
        !input.request.publication &&
        context.publication
          ? { ...input.request, publication: context.publication }
          : input.request;
      if (request.head !== context.head)
        fail(
          `request.head is ${request.head}, and this task's branch head is ${context.head}. Send request.head ${context.head}.`,
        );
      const scenario = state.scenarios.find((item) => item.id === request.scenario);
      if (!scenario) fail("Name a scenario in the current plan.");
      const existing = state.permissions.find((item) => item.request.id === request.id);
      if (existing) {
        if (
          JSON.stringify(existing.request) !== JSON.stringify(request) ||
          !sameScenario(existing.scenario, scenario)
        ) {
          const changed = changedRequestFields(
            existing.request,
            request,
            existing.scenario,
            scenario,
          );
          fail(
            `Request ${request.id} already exists with different ${changed.length ? changed.join(", ") : "fields"}. Use a new request.id for a changed request and a fresh captain answer.`,
          );
        }
        return state;
      }
      if (
        request.kind === "effect" &&
        request.prerequisitePublication &&
        request.allowance !== undefined
      )
        fail(
          `Prerequisite publication needs its own approval. Omit allowance and ask through ${appTool("emit_card")}.validation_request after exact review.`,
        );
      if (request.kind === "effect" && request.prerequisitePublication && request.publication) {
        const unresolved = unresolvedPublication(state, request.publication);
        if (unresolved)
          // i18n-exempt: served only to the crewmate as its report tool's refusal
          fail(
            `The publication ${unresolved.request.id} of ${request.publication.branch} has no known outcome. Read the host and record its outcome before another publication; never repeat it.`,
          );
        const current = context.publication;
        const covering = state.permissions.findLast(
          (other) =>
            request.publication !== undefined &&
            current?.repoId === request.publication.repoId &&
            current.branch === request.publication.branch &&
            publishesBranch(other, request.publication) &&
            other.request.destination === request.destination &&
            other.request.audience === request.audience &&
            BRANCH_APPROVAL_STATES.includes(other.state),
        );
        // INF-11911: the captain's yes to publishing this branch covers its
        // later versions, so asking again would only put up another card.
        if (covering)
          // i18n-exempt: served only to the crewmate as its report tool's refusal
          fail(
            `The captain's approval ${covering.request.id} already covers publishing ${request.publication.branch} to this destination and audience, at every later version, once the reviewer clears the code at that version. While nothing is open for the branch and that approval is unused or its publication failed, ${appTool("open_change")} consumes it at the cleared version. To push a branch that is already published, record effect-state started on ${covering.request.id} at the cleared version, push, then record its outcome. Ask with a new request only for another branch, project, destination or audience.`,
          );
      }
      if (request.kind === "effect" && request.diagnosticFor !== undefined) {
        if (request.prerequisitePublication)
          // i18n-exempt: served only to the crewmate as its report tool's refusal
          fail(
            "A diagnostic gathers evidence for a finding and never publishes the change. Ask for prerequisite publication without diagnosticFor.",
          );
        if (!holdsOpen(currentReview(state, context.head), request.diagnosticFor))
          // i18n-exempt: served only to the crewmate as its report tool's refusal
          fail(
            `diagnosticFor names a finding that blocks in the review of this version and its current evidence; that review holds no such finding ${request.diagnosticFor}.`,
          );
      }
      if (request.kind === "effect" && unresolvedWrite(state, request))
        fail(
          "An earlier identical write has an unknown outcome; reconcile it before asking again.",
        );
      const source = request.kind !== "gap" ? request.allowance : undefined;
      const yes =
        source === undefined
          ? undefined
          : context.allowances?.find((entry) => entry.card === source);
      if (source !== undefined && !yes) fail(missingAllowance(source));
      const allowanceSnapshot = yes
        ? { at: yes.at, ...(yes.revision === undefined ? {} : { revision: yes.revision }) }
        : undefined;
      if (request.kind === "check") {
        if (!scenario.resources || !scenario.cost)
          fail("A check approval names the check's declared resources and the cost of one run.");
        if (checkApproval(state, scenario, context.allowances))
          fail(
            "Your approval of this check already covers its runs while it declares the same resources and cost; run it without asking again.",
          );
        // INF-4446: a yes the captain already gave approves the check with no
        // new card; the crewmate judged it covers these resources and cost,
        // and the approval rests on that yes while it is kept.
        if (yes) {
          const approval: ValidationPermission = {
            request,
            scenario,
            state: "approved",
            at: context.at,
            answer: { at: yes.at, action: "kept-yes", label: yes.words },
            yes: yes.card,
            allowanceSnapshot,
          };
          if (newerNo(state, approval, yes.at))
            fail(
              `The captain declined this check after that yes; ask again through ${appTool("emit_card")}.validation_request.`,
            );
          state.permissions.push(approval);
          break;
        }
      }
      if (request.kind === "gap") {
        if (acceptedGap(state, scenario.id))
          fail("You already accepted this check's gap, and it stays accepted; do not ask again.");
        if (request.planned) {
          const problem = plannedGapProblem(scenario);
          if (problem) fail(problem);
          state.permissions.push({ request, scenario, state: "requested", at: context.at });
          break;
        }
        const run = latestValidationRun(state);
        const observation = run?.observations.find((item) => item.scenario === request.scenario);
        if (
          scenario.importance !== "required" ||
          run?.head !== context.head ||
          run.scenarioRevision !== state.scenarioRevision ||
          run.verdict !== "inconclusive" ||
          observation?.result !== "untested" ||
          request.missingCapability !== observation.missingCapability ||
          request.reason !== observation.reason
        )
          fail(
            gapMismatchReason(
              scenario,
              run,
              observation,
              request,
              context.head,
              state.scenarioRevision,
            ),
          );
      }
      state.permissions.push({
        request,
        scenario,
        state: "requested",
        at: context.at,
        ...(allowanceSnapshot ? { allowanceSnapshot } : {}),
      });
      break;
    }
    case "decision": {
      const permission = state.permissions.find((item) => item.request.id === input.request);
      if (
        !permission ||
        permission.state !== "requested" ||
        (permission.request.kind !== "gap" && permission.request.head !== context.head) ||
        !context.decision
      )
        fail("Bind an open decision to a current unanswered request.");
      // INF-1824: gaps of one version share one checklist card; any other
      // request keeps its own decision.
      const shared = state.permissions.filter(
        (other) =>
          other !== permission &&
          other.state === "requested" &&
          other.decision?.card === input.card,
      );
      if (
        shared.length &&
        (permission.request.kind !== "gap" ||
          shared.some(
            (other) =>
              other.request.kind !== "gap" || other.request.head !== permission.request.head,
          ))
      )
        fail("One decision approves only one validation request, or the gaps of one version.");
      if (permission.request.kind === "gap" && !standingGap(state, permission))
        fail("The required gap changed; report and ask about the current gap.");
      if (
        permission.request.kind === "effect" &&
        !permission.request.preChange &&
        !validationEffectClearance(state, context.head, permission.request)
      )
        fail(
          "The reviewer must clear the code, or keep open the finding a diagnostic serves, and clear this exact effect before the captain is asked.",
        );
      if (
        permission.request.kind === "effect" &&
        currentAllowance(permission) &&
        validationEffectClearance(state, context.head, permission.request)
      )
        fail(
          "Current consent already covers this reviewed action. Start the exact action without a card.",
        );
      permission.decision = { card: input.card, action: input.action, ...context.decision };
      break;
    }
    case "effect-state": {
      const permission = state.permissions.find((item) => item.request.id === input.request);
      if (!permission || permission.request.kind !== "effect")
        fail("Name a recorded validation effect.");
      if (
        input.state === "started" &&
        permission.request.prerequisitePublication &&
        permission.request.publication
      ) {
        const refusal = branchPublicationRefusal(
          state,
          permission,
          context.head,
          context.publication,
        );
        if (refusal) fail(refusal);
        // The version the captain was asked about keeps its scenario; a later
        // version rides the branch's approval whatever the plan now says.
        if (permission.request.head === context.head && permission.state === "approved") {
          const scenario = state.scenarios.find((item) => item.id === permission.request.scenario);
          if (!scenario || !sameScenario(permission.scenario, scenario))
            // i18n-exempt: served only to the crewmate as its report tool's refusal
            fail("The scenario changed; ask again.");
        }
      } else if (input.state === "started") {
        const named =
          permission.state === "requested" && !permission.decision
            ? permission.request.allowance
            : undefined;
        if (
          (permission.state !== "approved" && named === undefined) ||
          permission.request.head !== context.head
        )
          fail(
            "Only the current version's approved action may start, once. Reconcile unknown outcomes instead of repeating them.",
          );
        if (unresolvedWrite(state, permission.request))
          fail(
            "An earlier identical write has an unknown outcome; reconcile it instead of repeating it.",
          );
        if (
          (named !== undefined || !permission.request.preChange) &&
          !validationEffectClearance(state, context.head, permission.request)
        )
          fail(
            `The reviewer must clear this exact action ${permission.request.id} ("${permission.request.action}") at version ${context.head} before it starts. Without coverage, record a new request without the allowance for review and a card.`,
          );
        const scenario = state.scenarios.find((item) => item.id === permission.request.scenario);
        if (!scenario || !sameScenario(permission.scenario, scenario))
          fail("The scenario changed; ask again.");
        if (named !== undefined) {
          const yes = currentAllowance(permission);
          if (!yes) fail(missingAllowance(named));
          permission.yes = yes.card;
          permission.answer = { at: context.at, action: "kept-yes", label: yes.words };
        }
      } else if (permission.state !== "started" && permission.state !== "unknown")
        fail("An outcome belongs to an action already started, never an approval.");
      permission.state = input.state;
      permission.outcome = input.evidence;
      break;
    }
  }
  // An effect's lifecycle record (started, succeeded, failed, unknown)
  // gives the reviewer nothing new to read: its request and the captain's
  // answer already moved the state, so a report after it returns nothing.
  if (input.kind !== "review" && input.kind !== "effect-state")
    state.stateRevision = validationStateRevision(state) + 1;
  return state;
}

/**
 * INF-11899 part F: an unchanged scenario's observation carried from an
 * earlier run by its revision. The copy names the run its evidence is kept
 * on, the original one when that run carried it too.
 */
function carryObservation(
  state: LiveValidation,
  carried: { scenario: string; carriedFrom: number },
  fail: (reason: string) => never,
): ValidationObservation {
  const source = state.runs.find((item) => item.revision === carried.carriedFrom);
  if (!source)
    fail(
      // i18n-exempt: served only to crewmates as a report tool refusal
      `carriedFrom ${carried.carriedFrom} names no recorded run; the recorded runs are ${state.runs.map((item) => item.revision).join(", ") || "none"}. Carry from one of them, or observe ${carried.scenario} in this run.`,
    );
  const earlier = source.observations.find((item) => item.scenario === carried.scenario);
  const then = scenariosOfRun(state, source).find((item) => item.id === carried.scenario);
  const now = state.scenarios.find((item) => item.id === carried.scenario);
  if (!earlier || !then || !now)
    fail(
      // i18n-exempt: served only to crewmates as a report tool refusal
      `Run ${source.revision} holds no observation of ${carried.scenario}; observe it in this run.`,
    );
  if (!sameScenario(then, now))
    fail(
      // i18n-exempt: served only to crewmates as a report tool refusal
      `Scenario ${carried.scenario} changed since run ${source.revision} observed it (scenario revision ${source.scenarioRevision}, now ${state.scenarioRevision}), so its observation cannot be carried; observe it in this run.`,
    );
  return { ...earlier, carriedFrom: earlier.carriedFrom ?? source.revision };
}

export class StaleValidationDecisionError extends Error {}

/**
 * INF-4497 finding 3: whether a click is the approval of a checklist of
 * several gaps with none of its rows ticked. Such a click accepts nothing,
 * so the card refuses it rather than recording every gap declined.
 */
export function checklistApprovesNothing(
  state: LiveValidation,
  input: { card: string; offer: string; action: string; ticked: readonly string[] },
): boolean {
  const asked = state.permissions.filter(
    (permission) =>
      permission.state === "requested" &&
      permission.decision?.card === input.card &&
      permission.decision.offer === input.offer,
  );
  return (
    asked.length > 1 &&
    asked.some((permission) => permission.decision?.action === input.action) &&
    !asked.some((permission) => input.ticked.includes(permission.request.id))
  );
}

/** Only the captain's exact chrome action calls this, inside the card resolution transaction. */
export function decideValidation(
  state: LiveValidation,
  input: {
    card: string;
    offer: string;
    action: string;
    label: string;
    at: number;
    head: string;
    /** INF-1824: the rows ticked on a checklist of several gaps; the rest stay held. */
    ticked?: readonly string[];
  },
): LiveValidation {
  const next = structuredClone(state);
  const asked = next.permissions.filter(
    (permission) =>
      permission.state === "requested" &&
      permission.decision?.card === input.card &&
      permission.decision.offer === input.offer,
  );
  const checklist = asked.length > 1;
  for (const permission of asked) {
    const accepting =
      permission.decision?.action === input.action &&
      (!checklist || (input.ticked ?? []).includes(permission.request.id));
    if (accepting) {
      // INF-6250 finding 2: a yes to a check covers its later runs and
      // versions, so the version it was asked at does not bind the click; a
      // crewmate keeps working while the card waits. A gap's click, planned
      // or from a run, counts the same way while the gap it showed still
      // stands (`standingGap`), since an accepted gap holds for every later
      // version anyway (INF-11899 part G). An effect stays bound to one
      // exact version: an effect others can see is reviewed at it.
      if (permission.request.kind === "effect" && permission.request.head !== input.head)
        throw new StaleValidationDecisionError(
          "The validation request's version changed; ask again.",
        );
      // INF-9366 finding 2: a check's click counts while what its card showed
      // is unchanged; a plan that changed a shown field already expired the
      // ask (`retireShownChangedChecks`). An effect or a gap is asked about
      // its whole scenario.
      const scenario = next.scenarios.find((item) => item.id === permission.request.scenario);
      if (
        !scenario ||
        (permission.request.kind === "check"
          ? changedShownCheck(permission.scenario, scenario).length > 0
          : !sameScenario(permission.scenario, scenario))
      )
        throw new StaleValidationDecisionError("The validation scenario changed; ask again.");
      if (permission.request.kind === "gap" && !standingGap(next, permission))
        throw new StaleValidationDecisionError("The required gap changed; ask again.");
      if (
        permission.request.kind === "effect" &&
        !permission.request.preChange &&
        !validationEffectClearance(next, input.head, permission.request)
      )
        throw new StaleValidationDecisionError(
          "Code clearance for this exact effect changed; ask again after review.",
        );
    }
    permission.state = accepting ? "approved" : "declined";
    permission.answer = { at: input.at, action: input.action, label: input.label };
    // INF-4446: the captain's yes to a check is kept with their other yeses
    // (`TaskDeliveries.decideLiveValidation`), and the approval rests on it.
    if (accepting && permission.request.kind === "check") permission.yes = input.card;
    next.stateRevision = validationStateRevision(next) + 1;
  }
  return next;
}

/**
 * INF-1824 and INF-3751: a check approval covers the resources and cost per
 * run the captain approved, in the check's own words. It is approved while
 * the current plan declares those words for the check and expired otherwise:
 * a plan that changes them or drops the check expires it, and a plan that
 * declares them again restores it with no new question. Only the captain's
 * own approval is restored: a check ask expires answered only from approved,
 * since an ask whose card ended unanswered expires with no answer. Never past
 * the captain's newer no to the same words. Says whether it changed anything.
 */
function keepCheckApprovals(state: LiveValidation): boolean {
  let changed = false;
  for (const permission of state.permissions) {
    if (permission.request.kind !== "check") continue;
    const scenario = state.scenarios.find((item) => item.id === permission.request.scenario);
    const declared = scenario !== undefined && sameCheckReach(permission.scenario, scenario);
    if (permission.state === "approved" && !declared) {
      permission.state = "expired";
      changed = true;
    } else if (
      permission.state === "expired" &&
      permission.answer &&
      declared &&
      !newerNo(state, permission, permission.answer.at)
    ) {
      permission.state = "approved";
      changed = true;
    }
  }
  return changed;
}

/**
 * INF-9366 finding 2: an unanswered check ask whose plan now changes what its
 * card shows, or drops the check, expires with no answer when that plan is
 * recorded, so its crewmate learns then that it must ask again
 * (`retiredCheckAsks`) instead of at the captain's refused click. A change to
 * a field the card never showed keeps the ask.
 */
function retireShownChangedChecks(state: LiveValidation): void {
  for (const permission of state.permissions) {
    if (permission.state !== "requested" || permission.request.kind !== "check") continue;
    const scenario = state.scenarios.find((item) => item.id === permission.request.scenario);
    if (!scenario || changedShownCheck(permission.scenario, scenario).length)
      permission.state = "expired";
  }
}

/** A check ask a plan retired, with the card it was bound to and what that card showed differently. */
export type RetiredCheckAsk = {
  request: string;
  scenario: string;
  card?: { id: string; offer: string };
  /** The shown fields the plan changed; empty when the plan dropped the check. */
  changed: ReturnType<typeof changedShownCheck>;
};

/** The check asks waiting before a plan write that it expired (`retireShownChangedChecks`). */
export function retiredCheckAsks(
  previous: LiveValidation | undefined,
  next: LiveValidation,
): RetiredCheckAsk[] {
  return (previous?.permissions ?? []).flatMap((before) => {
    if (before.state !== "requested" || before.request.kind !== "check") return [];
    const after = next.permissions.find((item) => item.request.id === before.request.id);
    if (after?.state !== "expired" || after.answer) return [];
    const scenario = next.scenarios.find((item) => item.id === before.request.scenario);
    return [
      {
        request: before.request.id,
        scenario: before.request.scenario,
        ...(before.decision
          ? { card: { id: before.decision.card, offer: before.decision.offer } }
          : {}),
        changed: scenario ? changedShownCheck(before.scenario, scenario) : [],
      },
    ];
  });
}

/** The captain declined the same check and words at or after this approval. */
function newerNo(
  state: LiveValidation,
  approval: ValidationPermission,
  approvedAt: number,
): boolean {
  return state.permissions.some(
    (other) =>
      other !== approval &&
      other.state === "declined" &&
      other.request.kind === "check" &&
      other.request.scenario === approval.request.scenario &&
      sameCheckReach(other.scenario, approval.scenario) &&
      (other.answer?.at ?? other.at) >= approvedAt,
  );
}

function unresolvedWrite(
  state: LiveValidation,
  request: Extract<ValidationPermission["request"], { kind: "effect" }>,
): boolean {
  const write = request.forgeWrite;
  return state.permissions.some((other) => {
    if (
      other.request.id === request.id ||
      other.request.kind !== "effect" ||
      (other.state !== "started" && other.state !== "unknown")
    )
      return false;
    const previous = other.request.forgeWrite;
    if (!write) {
      // For a task-side action, match the exact declared action and destination,
      // not an interpretation of the words. Forge writes below bind the bytes.
      return (
        !previous &&
        (request.allowance !== undefined || other.request.allowance !== undefined) &&
        other.request.head === request.head &&
        other.request.action === request.action &&
        other.request.destination === request.destination
      );
    }
    return (
      previous?.host === write.host &&
      previous.method === write.method &&
      previous.path === write.path &&
      previous.bodyDigest === write.bodyDigest
    );
  });
}

/** The latest review of this version, its current evidence and its current scenarios. */
function currentReview(
  state: LiveValidation | undefined,
  head: string,
): ValidationReview | undefined {
  return state?.reviews.findLast(
    (review) =>
      review.head === head &&
      review.revision === validationRevision(state) &&
      review.scenarioRevision === state.scenarioRevision,
  );
}

export function validationCodeClearance(
  state: LiveValidation | undefined,
  head: string,
): ValidationReview | undefined {
  const review = currentReview(state, head);
  return review?.code === "clear" ? review : undefined;
}

/** Whether a review holds this finding as one that blocks. */
function holdsOpen(review: ValidationReview | undefined, finding: string): boolean {
  return (review?.findings ?? []).some((item) => item.id === finding && findingsBlock([item]));
}

/**
 * INF-8125: the review that clears this exact effect at this version. A
 * review that clears the code clears every effect it names. A review with
 * code findings clears only a diagnostic it names whose finding it still
 * holds as one that blocks, so the evidence that answers a finding can be
 * gathered while the finding, and with it the code, stays uncleared:
 * nothing that reads code clearance, such as accepted proof, publication
 * or the merge, changes.
 */
export function validationEffectClearance(
  state: LiveValidation | undefined,
  head: string,
  request: Extract<ValidationPermission["request"], { kind: "effect" }>,
): ValidationReview | undefined {
  const review = currentReview(state, head);
  if (!review?.effects.includes(request.id)) return undefined;
  if (review.code === "clear") return review;
  return review.code === "findings" &&
    request.diagnosticFor !== undefined &&
    holdsOpen(review, request.diagnosticFor)
    ? review
    : undefined;
}
/**
 * INF-11911: why this prerequisite publication cannot start at `head`, or
 * undefined when it can. The captain's approval is tied to the task's
 * project and branch (docs/delivery-rigor.md): `current` is the branch the
 * version is published from, the one the working copy has checked out or
 * open_change names, never only the task record's. At the version the
 * captain was asked about, an unused approval starts once the reviewer
 * cleared this exact effect, and a failed one may be retried once the code
 * there is cleared, since a new request for a covered branch is refused. At
 * a later version, an approval already approved, published or failed starts
 * once the reviewer clears the code there: the effect's destination and
 * audience were cleared when the captain was asked, and only the code
 * changed. A publication of the branch with no known outcome holds it.
 */
export function branchPublicationRefusal(
  state: LiveValidation,
  permission: ValidationPermission,
  head: string,
  current: BranchPublication | undefined,
): string | undefined {
  const { request } = permission;
  if (request.kind !== "effect" || !request.prerequisitePublication || !request.publication)
    // i18n-exempt: served only to the crewmate as its report tool's refusal
    return `${request.id} is not a prerequisite publication of a named branch.`;
  const { publication } = request;
  if (current?.repoId !== publication.repoId || current.branch !== publication.branch)
    // i18n-exempt: served only to the crewmate as its report tool's refusal
    return `The approval ${request.id} publishes ${publication.branch} of its project, and this version is published from ${current?.branch ?? "no branch"}${current && current.repoId !== publication.repoId ? " of another project" : ""}. Another branch or project asks with a new request.`;
  const unresolved = unresolvedPublication(state, publication);
  if (unresolved)
    // i18n-exempt: served only to the crewmate as its report tool's refusal
    return `The publication ${unresolved.request.id} of ${publication.branch} has no known outcome. Read the host and record its outcome before another publication; never repeat it.`;
  const asked = request.head === head;
  if (
    asked
      ? !["approved", "failed"].includes(permission.state)
      : !BRANCH_APPROVAL_STATES.includes(permission.state)
  )
    // i18n-exempt: served only to the crewmate as its report tool's refusal
    return permission.state === "succeeded"
      ? `The approval ${request.id} already published ${publication.branch} at ${head}; publish again only at a later version.`
      : `The approval ${request.id} is ${permission.state}, so it publishes nothing. Ask with a new request.`;
  const cleared =
    asked && permission.state === "approved"
      ? validationEffectClearance(state, head, request)
      : validationCodeClearance(state, head);
  if (!cleared)
    // i18n-exempt: served only to the crewmate as its report tool's refusal
    return `The reviewer must clear the code${asked && permission.state === "approved" ? ` and this exact action ${request.id}` : ""} at version ${head} before ${publication.branch} is published there under ${request.id}. Hand this version to review and start the publication once it is cleared.`;
  return undefined;
}

/** The newest approval that lets this project's branch publish `head` now (`branchPublicationRefusal`). */
export function branchPublication(
  state: LiveValidation | undefined,
  head: string,
  publication: BranchPublication | undefined,
): ValidationPermission | undefined {
  if (!state || !publication) return undefined;
  return state.permissions.findLast(
    (permission) =>
      publishesBranch(permission, publication) &&
      branchPublicationRefusal(state, permission, head, publication) === undefined,
  );
}

/**
 * The approved prerequisite publication open_change consumes at this
 * version: the one asked about at it and cleared there, or, on the same
 * project and branch, one `branchPublication` lets publish it. With
 * no change open yet, only an approval not yet used, or one whose
 * publication failed, opens one: a new request for a covered branch is
 * refused, so a failed opening has no other route to its draft. A change
 * whose branch was already published, such as one that merges in a batch,
 * keeps its own route.
 */
export function earlyPublication(
  state: LiveValidation | undefined,
  head: string,
  existing = false,
  publication?: BranchPublication,
): ValidationPermission | undefined {
  const exact = state?.permissions.find(
    (permission) =>
      permission.request.kind === "effect" &&
      permission.request.prerequisitePublication &&
      permission.request.head === head &&
      (permission.state === "approved" ||
        (existing && ["started", "unknown", "succeeded"].includes(permission.state))) &&
      validationCodeClearance(state, head)?.effects.includes(permission.request.id),
  );
  if (exact) return exact;
  const later = branchPublication(state, head, publication);
  return later && (existing || later.state === "approved" || later.state === "failed")
    ? later
    : undefined;
}

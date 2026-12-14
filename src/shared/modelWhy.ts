import { formatDate, formatNumber } from "./i18n/format.ts";
import * as m from "./i18n/messages.generated.ts";
import { levelWord } from "./levelWords";
import type { ModelChoice, ModelChoiceCandidate } from "./modelChoice";
import type { ModelReason } from "./modelReason";

/**
 * The words of the task record's Why this model drawing (INF-11730, the
 * captain's drawing A): the kind of work, then the level it asked for, then
 * the model, each step's value and one line on why. Every word comes from
 * the decision's saved facts; a fact the record does not hold says nothing.
 * Kind and level are named in words, never as the rule id or the
 * classifier's stamp, which stay in Observe.
 */

/** The work in words: the step's value and what about it set the level; null when the record cannot say. */
export function kindWords(reason: ModelReason): { word: string; note: string | null } | null {
  const word = kindWord(reason);
  return word ? { word, note: kindNote(reason) } : null;
}

/**
 * The kind a rule routes, for a reason saved before it kept the work's kind;
 * R2 says its kind itself, and R0, R1a, R1b and R11 route any kind.
 */
const RULE_KIND: Partial<Record<ModelReason["rule"], string>> = {
  R3: "implement",
  R4: "implement",
  R5: "fix",
  R6: "fix",
  R7: "chore",
  R8: "unclear",
  R9: "review",
  R10: "retrieval",
};

function kindWord(reason: ModelReason): string | null {
  if (reason.operation || reason.rule === "R12") return m.modelWhyKindOperation();
  return workKindWord(reason.work ?? reason.kind ?? RULE_KIND[reason.rule]);
}

/** A kind of work in words, as task classification names it; null for a kind this build does not know. */
export function workKindWord(kind: string | undefined): string | null {
  switch (kind) {
    case "plan":
      return m.modelWhyKindPlan();
    case "research":
      return m.modelWhyKindResearch();
    case "retrieval":
      return m.modelWhyKindLookup();
    case "reproduce":
      return m.modelWhyKindReproduce();
    case "implement":
      return m.modelWhyKindBuild();
    case "fix":
      return m.modelWhyKindFix();
    case "chore":
      return m.modelWhyKindMaintenance();
    case "review":
      return m.modelWhyKindReview();
    case "unclear":
      return m.modelWhyKindUnclear();
    default:
      return null;
  }
}

function kindNote(reason: ModelReason): string | null {
  switch (reason.rule) {
    case "R1b":
      return reason.escalatedFrom
        ? m.modelWhyKindStronger({ task: reason.escalatedFrom })
        : m.modelWhyKindStrongerUnnamed();
    case "R3":
      return m.modelWhyKindNoPlan();
    case "R4":
      return reason.basis
        ? m.modelWhyKindFromPlanIn({ task: reason.basis })
        : m.modelWhyKindFromPlan();
    case "R5":
      return m.modelWhyKindNotReproduced();
    case "R6":
      return reason.basis
        ? m.modelWhyKindReproducedIn({ task: reason.basis })
        : m.modelWhyKindReproduced();
    default:
      return reason.reviewOf ? m.modelWhyKindReviewOf({ task: reason.reviewOf }) : null;
  }
}

/** Why the level: what set it, or why the level asked for could not serve. */
export function levelNote(reason: ModelReason): string {
  if (reason.served !== reason.asked) {
    const level = levelWord(reason.asked);
    switch (reason.fell) {
      case "empty":
        return m.modelWhyLevelEmpty({ level });
      case "used-up":
        return m.modelWhyLevelUsedUp({ level });
      case "cannot-serve":
        return m.modelWhyLevelCannotServe({ level });
      default:
        return m.modelWhyLevelNoneCould({ level });
    }
  }
  if (reason.rule === "R1a") return m.modelWhyLevelPremium();
  if (reason.rule === "R1b") return m.modelWhyLevelStronger();
  return m.modelWhyLevelByKind({ level: levelWord(reason.asked) });
}

/**
 * Why the chosen model, in the Model step's one line: the person's own
 * choice first, then the reviewer placement, then what ranked it.
 */
export function modelNote(
  reason: ModelReason | undefined,
  choice: ModelChoice | undefined,
  modelName: (model: string) => string,
): string | null {
  if (reason?.rule === "R0" && reason.named) return m.modelWhyModelNamed();
  if (reason?.pinned || choice?.decidedBy === "pinned") return m.modelWhyModelPinned();
  if (choice?.decidedBy === "named") return m.modelWhyModelNamed();
  if (!choice) return null;
  const picked = choice.candidates.find((candidate) => candidate.picked);
  const passed = choice.candidates.find((candidate) => candidate.passedOver);
  if (choice.reviewer === "kept" && passed)
    return passed.onCredits
      ? m.modelChoiceReviewKeptCredits({ model: modelName(passed.model) })
      : m.modelChoiceReviewKept({
          model: modelName(passed.model),
          floor: formatNumber(choice.floorPercent),
        });
  if (choice.reviewer === "away" && passed)
    return m.modelChoiceReviewAway({ model: modelName(passed.model) });
  if (picked?.onCredits) return m.modelWhyModelCredits();
  // The runner-up is a model that could take it; one left out for the
  // reviewer or passed over never stands as the one the pick beat.
  const runnerUp = choice.candidates.find(
    (candidate) =>
      !candidate.picked &&
      (candidate.outcome === undefined || candidate.outcome === "could-take") &&
      !candidate.passedOver,
  );
  switch (choice.decidedBy) {
    case "only-candidate":
      return reason
        ? m.modelWhyModelOnly({ level: levelWord(reason.served) })
        : m.modelWhyModelOnlyUnleveled();
    case "band":
      return runnerUp
        ? m.modelWhyModelBand({ model: modelName(runnerUp.model) })
        : m.modelWhyModelBandOthers();
    case "spend-priority":
      return m.modelWhyModelSpend();
    case "recency":
      return m.modelWhyModelRecency();
    case "runway-order":
      return choice.turns ? m.modelWhyModelTurns() : m.modelWhyModelUsual();
    default:
      return null;
  }
}

/**
 * Why another model weighed at the level did not take the work, in its row
 * of the Model step; null for one that could take it and has nothing more
 * to say. `when` words a reset time.
 */
export function otherModelNote(
  candidate: ModelChoiceCandidate,
  choice: ModelChoice,
  when: (at: number) => string,
): string | null {
  switch (candidate.outcome) {
    case "used-up":
      return candidate.resetsAtMs !== undefined
        ? m.modelWhyOutcomeUsedUpUntil({ when: when(candidate.resetsAtMs) })
        : m.modelWhyOutcomeUsedUp();
    case "cannot-serve":
      return m.modelWhyOutcomeCannotServe();
    case "reviewer":
      return m.modelWhyOutcomeReviewer();
    case "allowance":
      return m.modelWhyOutcomeAllowance({ floor: formatNumber(choice.floorPercent) });
    case "turns":
      return m.modelWhyOutcomeTurns();
    default:
      break;
  }
  // A decision saved before outcomes still names the model its reviewer
  // placement passed over (INF-9161).
  if (candidate.passedOver)
    return choice.reviewer === "kept"
      ? m.modelWhyOutcomeAllowance({ floor: formatNumber(choice.floorPercent) })
      : m.modelWhyOutcomeReviewer();
  if (candidate.placedWorkPoints !== undefined)
    return m.modelWhyPlacedWork({
      points: formatNumber(candidate.placedWorkPoints, { maximumFractionDigits: 1 }),
    });
  return null;
}

/** Whether a weighed model could not take the work, so the drawing dims it. */
export function couldNotTake(candidate: ModelChoiceCandidate): boolean {
  if (candidate.picked) return false;
  if (candidate.outcome !== undefined)
    return candidate.outcome !== "could-take" && candidate.outcome !== "turns";
  return candidate.passedOver === true;
}

/** A reset's time on a 24-hour clock, the day too when it is not today. */
export function resetWhen(at: number, now = Date.now()): string {
  const day = new Date(at);
  const clock = `${String(day.getHours()).padStart(2, "0")}:${String(day.getMinutes()).padStart(2, "0")}`;
  return day.toDateString() === new Date(now).toDateString()
    ? clock
    : `${formatDate(day, { month: "short", day: "numeric" })}, ${clock}`;
}

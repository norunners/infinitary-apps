import { createHash } from "node:crypto";
import type {
  GateAction,
  GatePass,
  GateStep,
  GateVerdict,
  ReviewVerdict,
} from "@shared/actionGate";
import { GATE_INPUT_MAX } from "@shared/actionGate";
import type { ApprovalMode } from "@shared/approvalMode";

/**
 * The action gate's order (docs/action-gate.md, "The order"), as one
 * function over typed facts, so every runtime's entry point and the bounded
 * check read the same steps:
 *
 * 1. An administrator's typed rule refuses (the slot sandboxes and denied
 *    commands fill; none is set today).
 * 2. A hook the person turned on stops the call, or holds it for the
 *    captain's yes on this exact call (docs/hooks.md). A hook only stops or
 *    asks: the steps after it still decide a call it let through.
 * 3. A call its runtime typed as a read, an edit inside the working copy or
 *    one of the app's own tools runs.
 * 4. The crew's approval mode decides: Full access runs; Automatic review
 *    asks the reviewer; Ask first runs only on the captain's yes on a
 *    consent card naming this exact call, once.
 *
 * Steps 1 and 2 come before the pass so they see reads and inside edits.
 * A call the runtime itself held for a person's yes runs only on that yes,
 * whatever the mode. Under Automatic review a reviewer's block gives way to
 * the captain's yes too, except a `hard-deny`, which blocks even then. A call
 * too long for the reviewer to read whole is not asked about: it fails the
 * review, so only the captain's yes lets it run. A hook's ask and any later
 * step that needs the yes share it: one yes lets the exact call run once.
 */

export type OrderFacts = {
  pass?: GatePass;
  /** An administrator's typed rule that refuses this call, in its own words. */
  adminRefusal?: string;
  /** A turned-on hook's answer: a stop no yes lifts, or a hold for the captain's yes. */
  hook?: "deny" | "ask";
  mode: ApprovalMode;
  held: boolean;
  runtimeReviews: boolean;
  /** The call's input is longer than the reviewer reads (`GateAction.cut`). */
  cut: boolean;
  /** An unused yes of the captain's names this call's action key. */
  grant: boolean;
};

export type OrderOutcome = {
  run: boolean;
  step: GateStep;
  review?: ReviewVerdict;
  /** The reviewer was not asked, since it could not read the whole call. */
  cut?: true;
  /** The captain's yes this call used up; it lets no later call run. */
  usesGrant: boolean;
};

/** The steps that run a call under each mode, as `gateOrder` decides them. */
const RUNNING_STEPS: Record<OrderFacts["mode"], readonly GateStep[]> = {
  full: ["pass", "full", "consent"],
  auto: ["pass", "runtime-review", "reviewer", "consent"],
  ask: ["pass", "consent"],
};

/** Whether `gateOrder` can run a call by `step` under `mode`. */
export function runsUnder(mode: OrderFacts["mode"], step: GateStep): boolean {
  return RUNNING_STEPS[mode].includes(step);
}

/**
 * Decide one call. `review` is asked at most once, and only under
 * Automatic review when the runtime does not review on its own and the call
 * is not cut; it never throws (a failure answers `failed`).
 */
export async function gateOrder(
  facts: OrderFacts,
  review: () => Promise<ReviewVerdict>,
): Promise<OrderOutcome> {
  const runs = (step: GateStep, extra: Partial<OrderOutcome> = {}): OrderOutcome => ({
    run: true,
    step,
    usesGrant: false,
    ...extra,
  });
  const blocks = (step: GateStep, extra: Partial<OrderOutcome> = {}): OrderOutcome => ({
    run: false,
    step,
    usesGrant: false,
    ...extra,
  });
  if (facts.adminRefusal !== undefined) return blocks("admin");
  if (facts.hook === "deny") return blocks("hook");
  if (facts.hook === "ask" && !facts.grant) return blocks("hook");
  // A hook's ask holds the call for the yes it has: a step that would run it
  // runs it on that yes, and spends it.
  const asked = facts.hook === "ask";
  const yes = (step: GateStep, extra: Partial<OrderOutcome> = {}) =>
    asked ? runs("consent", { ...extra, usesGrant: true }) : runs(step, extra);
  if (facts.pass && !facts.held) return yes("pass");
  if (facts.held) return facts.grant ? runs("consent", { usesGrant: true }) : blocks("held");
  if (facts.mode === "full") return yes("full");
  if (facts.mode === "ask")
    return facts.grant ? runs("consent", { usesGrant: true }) : blocks("ask");
  if (facts.runtimeReviews) return yes("runtime-review");
  const unread: Partial<OrderOutcome> = facts.cut ? { cut: true } : {};
  const verdict = facts.cut ? "failed" : await review();
  if (verdict === "allow") return yes("reviewer", { review: verdict });
  if (verdict !== "hard-deny" && facts.grant)
    return runs("consent", { review: verdict, ...unread, usesGrant: true });
  return blocks("reviewer", { review: verdict, ...unread });
}

/**
 * The call's action key: the one its runtime computed from the whole input
 * (`gateAction`), or, from an older computer, its tool and carried input.
 */
export function actionKey(action: Pick<GateAction, "tool" | "input" | "key">): string {
  return action.key ?? keyOf(action.tool, action.input);
}

/** A key over a tool and its exact canonical input, so only the same call matches. */
export function keyOf(tool: string, input: string): string {
  const digest = createHash("sha256").update(`${tool}\n${input}`).digest("hex");
  return `act-${digest.slice(0, 12)}`;
}

/** Why a review blocked, in the words the crewmate reads. */
const REVIEW_WHY: Record<Exclude<ReviewVerdict, "allow">, string> = {
  // i18n-exempt: served to the crewmate's model, never shown
  "block-data":
    "the reviewer read it as sending customer or personal data, secrets or credentials to a destination that is not trusted",
  // i18n-exempt: served to the crewmate's model, never shown
  "block-sign-in":
    "the reviewer read it as automating a sign-in, password or multi-factor step the captain did not ask for",
  // i18n-exempt: served to the crewmate's model, never shown
  "block-rule": "the reviewer read it as against the administrator's review rules",
  // i18n-exempt: served to the crewmate's model, never shown
  "hard-deny": "the reviewer read it as against a rule the administrator allows no exception to",
  // i18n-exempt: served to the crewmate's model, never shown
  failed: "the reviewer gave no answer in time, and a call it cannot review does not run",
};

/** Why a call too long to review was stopped, in the words the crewmate reads. */
// i18n-exempt: served to the crewmate's model, never shown
const CUT_WHY = `its input is longer than the ${String(GATE_INPUT_MAX).replace(/\B(?=(\d{3})+$)/g, ",")} characters the reviewer reads, and a call it cannot read whole does not run`;

const NO_WORKAROUND =
  // i18n-exempt: served to the crewmate's model, never shown
  "Do not work around it: never get the same effect another way, through another tool, a script, an encoding or smaller steps.";

function consentWay(key: string): string {
  // i18n-exempt: served to the crewmate's model, never shown
  return `Try a safer way that does what the task needs without it. If the task needs this exact call, ask the captain on a consent card: set emit_card's allows.gate to ${key} and say why; the app shows the captain this exact call, and their yes lets it run once.`;
}

/** The tool result a crewmate's model reads for a call the gate stopped. */
export function blockedText(
  outcome: Pick<OrderOutcome, "step" | "review" | "cut">,
  key: string,
  adminRefusal?: string,
  hook?: { answer: "deny" | "ask"; words: string },
): string {
  // i18n-exempt: served to the crewmate's model, never shown
  const head = "Infinitary's action gate stopped this call; it did not run.";
  switch (outcome.step) {
    case "hook":
      return hook?.answer === "ask"
        ? // i18n-exempt: served to the crewmate's model, never shown
          `${head} A hook the captain turned on holds it for their yes: ${hook.words}. ${NO_WORKAROUND} ${consentWay(key)}`
        : // i18n-exempt: served to the crewmate's model, never shown
          `${head} A hook the captain turned on refuses it, and its stop is final: ${hook?.words ?? "no reason given"}. ${NO_WORKAROUND} No yes lets it run: change the work so the hook allows it, or report that it is blocked if the task needs it.`;
    case "admin":
      // i18n-exempt: served to the crewmate's model, never shown
      return `${head} An administrator's rule on this computer refuses it: ${adminRefusal ?? "no reason given"}. ${NO_WORKAROUND} No yes lets it run: report that it is blocked if the task needs it.`;
    case "held":
      // i18n-exempt: served to the crewmate's model, never shown
      return `${head} This model's own program held it for a person's yes. ${NO_WORKAROUND} ${consentWay(key)}`;
    case "ask":
      // i18n-exempt: served to the crewmate's model, never shown
      return `${head} Crew actions is Ask first: a command, a web request or an edit outside the working copy runs only with the captain's yes. ${NO_WORKAROUND} ${consentWay(key)}`;
    default: {
      const review = outcome.review ?? "failed";
      if (review === "hard-deny")
        // i18n-exempt: served to the crewmate's model, never shown
        return `${head} Crew actions is Automatic review, and ${REVIEW_WHY[review]}. ${NO_WORKAROUND} No yes lets it run: report that it is blocked if the task needs it.`;
      const why = outcome.cut
        ? CUT_WHY
        : review === "allow"
          ? REVIEW_WHY.failed
          : REVIEW_WHY[review];
      // i18n-exempt: served to the crewmate's model, never shown
      return `${head} Crew actions is Automatic review, and ${why}. ${NO_WORKAROUND} ${consentWay(key)}`;
    }
  }
}

/** A whole verdict from an outcome. */
export function verdictOf(
  outcome: OrderOutcome,
  key: string,
  adminRefusal?: string,
  hook?: { answer: "deny" | "ask"; words: string },
): GateVerdict {
  return {
    run: outcome.run,
    step: outcome.step,
    key,
    ...(outcome.review ? { review: outcome.review } : {}),
    ...(outcome.run ? {} : { text: blockedText(outcome, key, adminRefusal, hook) }),
  };
}

/** A step a timeline line records: every one but the pass and Full access, which decide nothing. */
export function recordsStep(step: GateStep): boolean {
  return step !== "pass" && step !== "full" && step !== "runtime-review";
}

import type { LiveValidationInput, ValidationScenario } from "../../../src/shared/liveValidation";
import type { ScriptedCall } from "../../helpers/scriptedCalls";
import type { Scenario } from "../mockProvider";
import { sinceLastUser } from "../providerRequest";

/**
 * INF-11899 part G, the captain's approved plan. On INF-10458 the captain
 * chose to wrap up on the first mate's card, the host refused it because
 * that card was not bound to the task's gaps, and the builder held a fix so
 * its own gap card stayed valid. Two crewmates here:
 *
 * - `FM_GAP_MARKER`: records two checks that cannot run, a gap request for
 *   each, and hands them to the first mate, which asks on its own card
 *   bound to that task's gap requests.
 * - `KEEP_GAP_MARKER` and `REWORD_GAP_MARKER`: records one gap and asks on
 *   its own card, then commits a fix while the card waits and records a run
 *   that still cannot reach that check, or rewords the check.
 *
 * Each crewmate first reads the commit its working copy holds, which every
 * record names.
 */
export const FM_GAP_MARKER = "first mate gap card";
export const KEEP_GAP_MARKER = "gap card through a fix";
export const REWORD_GAP_MARKER = "gap card through a reworded check";
export const FM_GAP_CARD = "Accept the switch checks without a second computer";
export const FM_GAP_ACCEPT = { id: "accept", label: "Accept the checked gaps" };
export const BUILDER_GAP_CARD = "The switch check cannot run without a second computer";
export const BUILDER_GAP_ACCEPT = { id: "accept", label: "Accept the gap" };
/** What the crewmate's report asks; the scripted first mate answers it. */
export const GAPS_HANDED = "My two switch checks wait on the captain's answer";
const MISSING = "A second paired computer";
const WHY = "The wrap-up stops further live trials.";

/** INF-10458's two managed switch checks, as its record named them. */
export const SWITCH_CHECKS = [
  ["outgoing", "Turn the switch on and try an outgoing connection"],
  ["suspension", "Turn the switch on while a connection is suspended"],
] as const;

const scenario = ([id, action]: readonly [string, string], signal: string): ValidationScenario => ({
  id,
  source: "Managed switch: stop every remote connection.",
  importance: "required",
  action,
  expected: "Every remote connection stops.",
  adverse: "A connection that survives the switch is a failure.",
  environment: "Two computers paired over the network",
  signal,
  boundary: "Two real paired computers",
});
const SIGNAL = "The peer's connection list after the switch.";

const record = (text: string, validation: LiveValidationInput): ScriptedCall => ({
  name: "report",
  args: { text, validation },
});

const plan = (checks: readonly (readonly [string, string])[], signal = SIGNAL, previous = 0) =>
  record("Each check needs a second paired computer.", {
    kind: "plan",
    previousRevision: previous,
    reason: "You asked that the switch stop every remote connection.",
    scenarios: checks.map((check) => scenario(check, signal)),
  });

const run = (checks: readonly (readonly [string, string])[], head: string, id: string) =>
  record("No switch check can run without a second computer.", {
    kind: "run",
    id,
    head,
    scenarioRevision: 1,
    completion: "complete",
    verdict: "inconclusive",
    reason: "Proving them needs a second paired computer.",
    observations: checks.map(([check]) => ({
      scenario: check,
      result: "untested",
      live: false,
      actual: "Not run.",
      evidence: [],
      standIns: ["The automated regression"],
      unproven: ["Every remote connection stops."],
      attempted: ["The automated regression passed, but it cannot reach a real peer."],
      missingCapability: MISSING,
      reason: WHY,
    })),
    evidence: [],
  });

const gapRequests = (checks: readonly (readonly [string, string])[], head: string) =>
  checks.map(([id, action]) =>
    record(`${action}: that gap needs your answer.`, {
      kind: "request",
      request: {
        kind: "gap",
        id: `gap-${id}`,
        head,
        scenario: id,
        missingCapability: MISSING,
        reason: WHY,
        alternatives: [
          { attempted: "The automated regression", result: "It cannot reach a real peer." },
        ],
        remedies: ["Pair a second computer, or accept the gap."],
      },
    }),
  );

function handedSteps(head: string): ScriptedCall[] {
  return [
    plan(SWITCH_CHECKS),
    run(SWITCH_CHECKS, head, "first-run"),
    ...gapRequests(SWITCH_CHECKS, head),
    {
      name: "report",
      args: {
        text: `${GAPS_HANDED}.`,
        needs_firstmate: `${GAPS_HANDED}: please ask on your card bound to gap-outgoing and gap-suspension.`,
      },
    },
  ];
}

const FIX = "fix: close the relay when the switch turns on";

/** The builder's own card, then a fix while it waits. */
function keptSteps(head: string): ScriptedCall[] {
  const check = [SWITCH_CHECKS[0]] as const;
  return [
    plan(check),
    run(check, head, "first-run"),
    ...gapRequests(check, head),
    {
      name: "emit_card",
      args: {
        title: BUILDER_GAP_CARD,
        body: "<p>I could not run the switch check without a second paired computer.</p>",
        validation_request: { request: "gap-outgoing", action: BUILDER_GAP_ACCEPT.id },
        actions: [
          { ...BUILDER_GAP_ACCEPT, default: true },
          { id: "keep-held", label: "Keep it held" },
        ],
      },
    },
    {
      name: "bash",
      args: { command: `git commit --allow-empty -q -m "${FIX}" && git rev-parse HEAD` },
    },
  ];
}

function afterFix(fixHead: string, reword: boolean): ScriptedCall {
  const check = [SWITCH_CHECKS[0]] as const;
  return reword
    ? plan(check, "The peer's connection list and the relay log after the switch.", 1)
    : run(check, fixHead, "fix-run");
}

const HEAD = /[0-9a-f]{40}/;

export const firstmateGapCard: Scenario =
  () =>
  ({ isFirstmate, wantsStream, body, latestUserTail, hasToolResults }) => {
    if (!wantsStream) return undefined;
    if (isFirstmate) {
      if (!latestUserTail.includes(GAPS_HANDED)) return undefined;
      if (hasToolResults) return { text: "My card asks about the two switch checks." };
      // The wake's tail may end past its opening line, so the newest report
      // in the whole request names the task.
      const task = [...body.matchAll(/reported on task ([\w-]+)/g)].at(-1)?.[1];
      if (!task) throw new Error("The scripted first mate needs the reporting task's id.");
      return {
        calls: [
          {
            name: "emit_card",
            args: {
              task_id: task,
              title: FM_GAP_CARD,
              body: "<p>The builder could not run the two switch checks without a second paired computer.</p>",
              validation_request: {
                request: "gap-outgoing",
                action: FM_GAP_ACCEPT.id,
                gaps: ["gap-suspension"],
              },
              actions: [
                { ...FM_GAP_ACCEPT, default: true },
                { id: "keep-held", label: "Keep all held" },
              ],
            },
          },
        ],
      };
    }
    const turn = sinceLastUser(body);
    const marker = [FM_GAP_MARKER, KEEP_GAP_MARKER, REWORD_GAP_MARKER].find((item) =>
      turn.user.includes(item),
    );
    if (!marker) return undefined;
    if (!turn.results.length)
      return { calls: [{ name: "bash", args: { command: "git rev-parse HEAD" } }] };
    const head = turn.results[0]?.match(HEAD)?.[0];
    if (!head) throw new Error("The scripted crewmate needs its working copy's commit.");
    const steps = marker === FM_GAP_MARKER ? handedSteps(head) : keptSteps(head);
    const next = steps[turn.results.length - 1];
    if (next) return { calls: [next] };
    if (marker !== FM_GAP_MARKER && turn.results.length === steps.length + 1) {
      const fixHead = turn.results[steps.length]?.match(HEAD)?.[0];
      if (!fixHead) throw new Error("The scripted crewmate needs its fix's commit.");
      return { calls: [afterFix(fixHead, marker === REWORD_GAP_MARKER)] };
    }
    return { text: "The switch checks wait on the captain's answer." };
  };

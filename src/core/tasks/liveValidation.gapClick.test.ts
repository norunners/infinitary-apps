/**
 * INF-11899 part G, the captain's approved plan, checked over every case up
 * to a bound on the real transitions (`recordValidation`,
 * `decideValidation`):
 *
 * 1. Only the captain's approval on the card and offer a gap was bound to
 *    records its exception, and on a checklist only the rows they ticked;
 *    any other card, offer or button records none.
 * 2. A waiting gap card's approval counts after any order of commits, plan
 *    revisions and runs exactly when that gap's check words are unchanged
 *    and the newest run still records the same gap.
 */
import type { LiveValidation, ValidationScenario } from "@shared/liveValidation";
import { describe, expect, it } from "vitest";
import { decideValidation, recordValidation, StaleValidationDecisionError } from "./liveValidation";

const HEADS = ["a", "b", "c", "d"].map((letter) => letter.repeat(40));
const MISSING = "A second paired computer";
const WHY = "The wrap-up stops further live trials.";
const check = (id: string): ValidationScenario => ({
  id,
  source: "Managed switch: stop every remote connection.",
  importance: "required",
  action: `Turn the switch on during ${id} and try its public actions.`,
  expected: "Every remote connection stops.",
  adverse: "A connection that survives the switch is a failure.",
  environment: "Two computers paired over the network",
  signal: "The peer's connection list after the switch.",
  boundary: "Two real paired computers",
});
const CHECKS = ["outgoing", "suspension", "startup"].map(check);
const ctx = (head: string) => ({ head, deviceId: null, at: 1 });

function planned(state: LiveValidation | undefined, scenarios: ValidationScenario[], head: string) {
  return recordValidation(
    state,
    {
      kind: "plan",
      previousRevision: state?.scenarioRevision ?? 0,
      reason: "Prove the switch.",
      scenarios,
    },
    ctx(head),
  );
}

type Outcome = "same-gap" | "other-gap" | "pass" | "fail";

/** A run at `head` where `subject` has `outcome` and every other check its original gap. */
function ran(state: LiveValidation, head: string, subject: string, outcome: Outcome, id: string) {
  const untested = (scenario: string, reason: string) => ({
    scenario,
    result: "untested" as const,
    live: false,
    actual: "Not run.",
    evidence: [],
    standIns: [],
    unproven: ["Every remote connection stops."],
    attempted: ["The automated regression"],
    missingCapability: MISSING,
    reason,
  });
  const observed = (outcome: Outcome) =>
    outcome === "same-gap"
      ? untested(subject, WHY)
      : outcome === "other-gap"
        ? untested(subject, "The second computer is away.")
        : {
            scenario: subject,
            result: outcome,
            live: true,
            actual: outcome === "pass" ? "Every connection stopped." : "The relay stayed up.",
            evidence: ["peer-list"],
            standIns: [],
            unproven: [],
            attempted: [],
          };
  return recordValidation(
    state,
    {
      kind: "run",
      id,
      head,
      scenarioRevision: state.scenarioRevision,
      completion: "complete",
      verdict: outcome === "fail" ? "no-go" : "inconclusive",
      reason: "Ran what could run.",
      observations: state.scenarios.map((scenario) =>
        scenario.id === subject ? observed(outcome) : untested(scenario.id, WHY),
      ),
      evidence:
        outcome === "pass" || outcome === "fail"
          ? [
              {
                id: "peer-list",
                description: "The peer's connection list",
                file: "peer-list.txt",
                digest: "e".repeat(64),
                bytes: 64,
              },
            ]
          : [],
    },
    ctx(head),
  );
}

/** Every check recorded, a run at the first version where none ran, and a gap request for each. */
function gapsAsked(): LiveValidation {
  const head = HEADS[0] as string;
  let state = ran(planned(undefined, CHECKS, head), head, "outgoing", "same-gap", "first");
  for (const scenario of CHECKS)
    state = recordValidation(
      state,
      {
        kind: "request",
        request: {
          kind: "gap",
          id: `gap-${scenario.id}`,
          head,
          scenario: scenario.id,
          missingCapability: MISSING,
          reason: WHY,
          alternatives: [{ attempted: "The automated regression", result: "It passed." }],
          remedies: ["Accept the gap, or keep the change held."],
        },
      },
      ctx(head),
    );
  return state;
}

function bound(state: LiveValidation, requests: string[], card: string, at: string) {
  let next = state;
  for (const request of requests)
    next = recordValidation(
      next,
      { kind: "decision", request, card, action: "accept" },
      { ...ctx(at), decision: { offer: `${card}-offer` } },
    );
  return next;
}

/** Every subset of `items`, the empty one included. */
function subsets<T>(items: readonly T[]): T[][] {
  return items.reduce<T[][]>(
    (all, item) => [...all, ...all.map((subset) => [...subset, item])],
    [[]],
  );
}

describe("INF-11899 part G, rule 1: only the bound card's approval records an exception, only for its ticked rows", () => {
  it("holds for every checklist of one to three gaps, every ticked set, button, card and offer", () => {
    let cases = 0;
    const ids = CHECKS.map((scenario) => `gap-${scenario.id}`);
    for (const size of [1, 2, 3]) {
      const asked = ids.slice(0, size);
      const state = bound(gapsAsked(), asked, "gap-card", HEADS[0] as string);
      for (const ticked of subsets(asked))
        for (const action of ["accept", "keep-held"])
          for (const card of ["gap-card", "wrap-up-card"])
            for (const offer of ["gap-card-offer", "older-offer"]) {
              cases += 1;
              const after = decideValidation(state, {
                card,
                offer,
                action,
                label: action,
                at: 5,
                head: HEADS[0] as string,
                ticked,
              });
              const onCard = card === "gap-card" && offer === "gap-card-offer";
              const expected = ids.filter(
                (id) =>
                  onCard &&
                  action === "accept" &&
                  asked.includes(id) &&
                  (size === 1 || ticked.includes(id)),
              );
              const approved = after.permissions
                .filter((item) => item.state === "approved")
                .map((item) => item.request.id);
              expect(approved, JSON.stringify({ size, ticked, action, card, offer })).toEqual(
                expected,
              );
            }
    }
    expect(cases).toBe(2 * 2 * 2 * (2 + 4 + 8));
  });
});

type Step =
  | "commit"
  | "reword-this"
  | "reword-other"
  | "run-same-gap"
  | "run-other-gap"
  | "run-pass"
  | "run-fail";
const STEPS: Step[] = [
  "commit",
  "reword-this",
  "reword-other",
  "run-same-gap",
  "run-other-gap",
  "run-pass",
  "run-fail",
];

/** Every order of `length` steps. */
function orders(length: number): Step[][] {
  if (length === 0) return [[]];
  return orders(length - 1).flatMap((order) => STEPS.map((step) => [...order, step]));
}

describe("INF-11899 part G, rule 2: a waiting gap card counts after any commit that leaves its gap standing", () => {
  it("holds for every order of up to three commits, plan revisions and runs", () => {
    let cases = 0;
    for (const length of [0, 1, 2, 3])
      for (const order of orders(length)) {
        cases += 1;
        let headIndex = 0;
        let state = bound(gapsAsked(), ["gap-outgoing"], "gap-card", HEADS[0] as string);
        let scenarios = CHECKS;
        // What the card showed still stands: the check's words, and the
        // newest run's gap for it. Worked out from the steps alone.
        let wordsKept = true;
        let newestRunKeepsGap = true;
        order.forEach((step, index) => {
          const head = HEADS[headIndex] as string;
          if (step === "commit") {
            headIndex += 1;
            return;
          }
          if (step === "reword-this" || step === "reword-other") {
            const target = step === "reword-this" ? "outgoing" : "startup";
            scenarios = scenarios.map((item) =>
              item.id === target ? { ...item, signal: `${item.signal} (${index})` } : item,
            );
            state = planned(state, scenarios, head);
            if (step === "reword-this") wordsKept = false;
            return;
          }
          const outcome = step.slice("run-".length) as Outcome;
          state = ran(state, head, "outgoing", outcome, `run-${index}`);
          newestRunKeepsGap = outcome === "same-gap";
        });
        const click = () =>
          decideValidation(state, {
            card: "gap-card",
            offer: "gap-card-offer",
            action: "accept",
            label: "Accept",
            at: 5,
            head: HEADS[headIndex] as string,
          });
        const where = order.join(" > ") || "nothing";
        if (wordsKept && newestRunKeepsGap)
          expect(
            click().permissions.find((item) => item.request.id === "gap-outgoing")?.state,
            where,
          ).toBe("approved");
        else expect(click, where).toThrow(StaleValidationDecisionError);
      }
    expect(cases).toBe(1 + 7 + 49 + 343);
  });
});

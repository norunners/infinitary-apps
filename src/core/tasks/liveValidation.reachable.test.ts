import {
  type LiveValidation,
  proofAwaitingReader,
  type ValidationObservation,
  type ValidationScenario,
} from "@shared/liveValidation";
import { describe, expect, it } from "vitest";
import { decideValidation, recordValidation } from "./liveValidation";

// INF-11899 part F (the captain's approved plan): plan live proof the checks
// can reach and judge it once. A scenario no check reaches goes to the
// captain with the plan, and a run waits for no proof read that could only
// say inconclusive.
const head = "a".repeat(40);
const later = "b".repeat(40);
const scenario: ValidationScenario = {
  id: "device-input",
  source: "Verify the keyboard action on the target device.",
  importance: "required",
  action: "Press the keyboard control on the target device.",
  expected: "The control responds once.",
  adverse: "Unavailable input is not a pass.",
  environment: "A disposable target device.",
  signal: "The device shows the action.",
  boundary: "Actual device input",
};
const ctx = { head, deviceId: null, at: 1 };
const plan = (scenarios: ValidationScenario[] = [scenario]) =>
  recordValidation(
    undefined,
    { kind: "plan", previousRevision: 0, reason: "The captain asked for device input.", scenarios },
    ctx,
  );

describe("reachable live proof", () => {
  const plannedGap = (state: LiveValidation) =>
    recordValidation(
      state,
      {
        kind: "request",
        request: {
          kind: "gap",
          id: "planned-device",
          head,
          scenario: scenario.id,
          missingCapability: "Actual target device",
          reason: "No check this task can run reaches the device.",
          alternatives: [
            { attempted: "Hermetic simulator", result: "It cannot reach the device." },
          ],
          remedies: ["Connect a disposable test device."],
          planned: true,
        },
      },
      ctx,
    );

  it("a scenario no check reaches takes its gap with the plan, before any run", () => {
    const asked = plannedGap(plan());
    expect(asked.permissions[0]?.state).toBe("requested");
    const bound = recordValidation(
      asked,
      { kind: "decision", request: "planned-device", card: "ask", action: "accept" },
      { ...ctx, head: later, decision: { offer: "shown-offer" } },
    );
    const accepted = decideValidation(bound, {
      card: "ask",
      offer: "shown-offer",
      action: "accept",
      label: "Accept this gap",
      head: later,
      at: 3,
    });
    expect(accepted.permissions[0]?.state).toBe("approved");
    const observed = recordValidation(
      plan(),
      {
        kind: "plan",
        previousRevision: 1,
        reason: "A manual press observes it.",
        scenarios: [{ ...scenario, observedBy: "A manual press on a test device" }],
      },
      ctx,
    );
    expect(() => plannedGap(observed)).toThrow("names what observes it");
    expect(() => plannedGap(plan([{ ...scenario, importance: "supplementary" }]))).toThrow(
      "not required",
    );
  });

  // Bounded check: every pair of required scenarios over four observations
  // and seven gap states, among them a request for another reason, which no
  // longer counts, and one asked at another version, which still does
  // (INF-11899 part G: a builder's fix keeps its waiting gap card), beside a
  // supplementary scenario's four observations (3,136 cases), on the real
  // acceptance reading.
  it("holds a run exactly while a required scenario lacks live proof, a failure and a current gap", () => {
    const kinds = ["live", "supporting", "fail", "untested"] as const;
    const gaps = [
      "none",
      "requested",
      "stale",
      "other-version",
      "approved",
      "declined",
      "expired",
    ] as const;
    const observe = (id: string, kind: (typeof kinds)[number]): ValidationObservation => ({
      scenario: id,
      result: kind === "fail" ? "fail" : kind === "untested" ? "untested" : "pass",
      live: kind === "live" || kind === "fail",
      actual: "Observed.",
      evidence: kind === "untested" ? [] : ["proof"],
      standIns: [],
      unproven: kind === "supporting" ? ["The real device"] : [],
      attempted: [],
      ...(kind === "untested" ? { missingCapability: "m", reason: "r" } : {}),
    });
    const required = ["first", "second"].map((id) => ({ ...scenario, id }));
    const extra = { ...scenario, id: "extra", importance: "supplementary" as const };
    let cases = 0;
    for (const [a, gapA] of kinds.flatMap((k) => gaps.map((g) => [k, g] as const)))
      for (const [b, gapB] of kinds.flatMap((k) => gaps.map((g) => [k, g] as const)))
        for (const c of kinds) {
          const pairs = [
            [required[0]!, a, gapA],
            [required[1]!, b, gapB],
          ] as const;
          const state: LiveValidation = {
            scenarioRevision: 1,
            scenarios: [...required, extra],
            plans: [{ revision: 1, reason: "r", scenarios: [...required, extra], at: 1 }],
            runs: [
              {
                kind: "run",
                id: "bounded",
                head,
                scenarioRevision: 1,
                completion: "complete",
                verdict: "inconclusive",
                reason: "r",
                observations: [...pairs.map(([s, k]) => observe(s.id, k)), observe(extra.id, c)],
                evidence: [],
                revision: 1,
                deviceId: null,
                at: 1,
              },
            ],
            reviews: [],
            permissions: pairs.flatMap(([s, , gap]) =>
              gap === "none"
                ? []
                : [
                    {
                      request: {
                        kind: "gap" as const,
                        id: `gap-${s.id}`,
                        head: gap === "other-version" ? later : head,
                        scenario: s.id,
                        missingCapability: "m",
                        reason: gap === "stale" ? "another reason" : "r",
                        alternatives: [{ attempted: "a", result: "r" }],
                        remedies: ["r"],
                      },
                      scenario: s,
                      state:
                        gap === "stale" || gap === "other-version" ? ("requested" as const) : gap,
                      at: 1,
                    },
                  ],
            ),
          };
          // A gap covers only a scenario the run leaves untested.
          const held = pairs.some(
            ([, kind, gap]) =>
              kind === "supporting" ||
              (kind === "untested" && !["requested", "other-version", "approved"].includes(gap)),
          );
          expect(proofAwaitingReader(state, head) === undefined).toBe(held);
          cases++;
        }
    expect(cases).toBe(3136);
  });
});

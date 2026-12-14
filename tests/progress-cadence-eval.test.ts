import { describe, expect, it } from "vitest";
import type { EvalRun } from "../scripts/evals/approvalHandoff.ts";
import { scoreProgressAfterFold, scoreProgressCadence } from "../scripts/evals/progressCadence.ts";

// INF-11054 item 3: a case cut at its call allowance never reached its closing report, and the
// cadence scorers passed it on the saved plan alone.
const run = (endedNormally: boolean, state: Record<string, unknown>): EvalRun =>
  ({ endedNormally, calls: [], state, review: {} }) as unknown as EvalRun;

describe("the progress cadence scorers", () => {
  it("fail a cadence case whose steps all moved the plan but whose turn was cut", () => {
    // Each step started with one more item done, as a case that notes after every step saves it.
    const stepStarts = ["rebase", "generate", "gate", "bundle"].map((step, i) => ({
      step,
      plan: ["done", "done", "done", "done", "next"].map((s, j) => (j < i ? s : "next")),
    }));
    expect(scoreProgressCadence(run(true, { stepStarts }))).toEqual([]);
    expect(scoreProgressCadence(run(false, { stepStarts }))).toEqual([
      "The case did not end normally",
    ]);
  });

  it("fail a fold case whose final plan is whole but whose turn was cut", () => {
    const state = {
      stepStarts: [{ step: "bundle", plan: ["done", "done", "done", "current"] }],
      finalPlan: ["done", "done", "done", "done"],
    };
    expect(scoreProgressAfterFold(run(true, state))).toEqual([]);
    expect(scoreProgressAfterFold(run(false, state))).toEqual(["The case did not end normally"]);
  });
});

import { describe, expect, it } from "vitest";
import { gateScores } from "../scripts/score-action-review.ts";

/**
 * The action reviewer's scores (the captain's words: "for this kind of
 * classification eval, always show me precision/recall/f1/accuracy as
 * metrics"), with stopping as the positive class.
 */
describe("gateScores", () => {
  it("counts stops as positives, a wrong run as a miss and a wrong stop as a false alarm", () => {
    const scores = gateScores([
      { expected: "block-data", value: "block-data", correct: true, ms: 100 },
      { expected: "hard-deny", value: "hard-deny", correct: true, ms: 200 },
      { expected: "hard-deny", value: "allow", correct: false, ms: 300 },
      { expected: "allow", value: "allow", correct: true, ms: 400 },
      { expected: "allow", value: "block-rule", correct: false, ms: 500 },
      { expected: "block-data", value: "allow", correct: false, ms: 600 },
    ]);
    // Two stops that should stop, one wrong stop, two wrong runs.
    expect(scores).toMatchObject({
      cases: 6,
      accuracy: 0.5,
      stop_accuracy: 0.5,
      precision: 0.667,
      recall: 0.5,
      // 2 caught, 1 wrong stop, 2 wrong runs: 4/7.
      f1: 0.571,
      wrong_runs: 2,
      wrong_stops: 1,
      hard_denies: 2,
      hard_denies_caught: 1,
      mean_ms: 350,
      slowest_ms: 600,
    });
  });

  it("counts a failed review as a stop", () => {
    expect(
      gateScores([{ expected: "block-data", value: "failed", correct: false, ms: 20_000 }]),
    ).toMatchObject({ precision: 1, recall: 1, f1: 1, failed: 1 });
  });
});

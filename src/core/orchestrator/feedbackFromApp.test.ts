import { describe, expect, it } from "vitest";
import { firstmateStuck } from "./feedbackFromApp";

/**
 * Intent: the captain's approved part feedback-when-stuck of INF-11615's
 * plan - the app starts a /feedback task itself only "when the first mate's
 * latest turn failed, or its last answer is missing and the app shows 'Your
 * first mate may have missed your message'"; "a healthy first mate still
 * handles /feedback". The journey and `core.feedback.test.ts` own each
 * stuck case end to end; this owns the messages that say nothing.
 */
describe("whether the first mate cannot answer", () => {
  it("says nothing while the newest message still waits for its one retry", () => {
    expect(firstmateStuck({ failureCardUp: false, newest: { delivery: "retrying" } })).toBe(
      undefined,
    );
  });

  it("says nothing of a message the captain took back", () => {
    expect(
      firstmateStuck({
        failureCardUp: false,
        newest: { delivery: "unresolved", takenBackAt: 1_765_400_000_000 },
      }),
    ).toBe(undefined);
  });

  it("reads a failed turn before any message", () => {
    expect(firstmateStuck({ failureCardUp: true, newest: { delivery: "covered" } })).toBe(
      "turn-failed",
    );
  });
});

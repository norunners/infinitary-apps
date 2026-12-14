import { describe, expect, it } from "vitest";
import { proofHolds, uncovered } from "../scripts/journey-status.ts";

// INF-10224's weekly audit, the captain's pick "Hold a change until the
// journeys its chooser names pass", and docs/testing.md's rule that a later
// version keeps a run's proof when the files that differ from the proved
// version reach none of that run's selection.
describe("the journeys the change requests", () => {
  const panel = "tests/e2e/now-panel.spec.ts";
  const crewmate = "tests/e2e/task-crewmate.spec.ts";
  const merge = "tests/e2e/request-merge.spec.ts";

  it("names the listed journeys a request leaves out", () => {
    // INF-9466's request ran 3 of the journeys its chooser listed.
    expect(uncovered([panel, crewmate, merge], [merge])).toEqual([panel, crewmate]);
    expect(uncovered([panel, crewmate], [crewmate, panel, merge])).toEqual([]);
  });

  it("keeps a proof whose later files reach none of the proved journeys", () => {
    expect(proofHolds([panel, crewmate], [panel, crewmate], [])).toBe(true);
    expect(proofHolds([panel], [panel, crewmate], [merge])).toBe(true);
  });

  it("drops a proof when later files reach a proved journey", () => {
    // INF-9567: a later commit reached a journey the earlier request proved.
    expect(proofHolds([panel, crewmate], [panel, crewmate], [crewmate])).toBe(false);
    // A proved journey the change no longer lists still counts as the proof's own.
    expect(proofHolds([panel], [panel, crewmate], [crewmate])).toBe(false);
  });

  it("drops a proof that never held a journey listed now", () => {
    expect(proofHolds([panel, merge], [panel, crewmate], [])).toBe(false);
  });

  // Bounded check of the rule, every case over four journeys: each of the
  // listed, proved and reached-since sets is any of the 16 subsets, 4,096
  // cases. The proof holds exactly when no journey is listed but unproved and
  // no proved journey is reached since.
  it("decides every case over four journeys by the rule", () => {
    const four = [panel, crewmate, merge, "tests/e2e/card-drafts.spec.ts"];
    const subset = (bits: number) => four.filter((_, at) => bits & (1 << at));
    for (let listed = 0; listed < 16; listed++)
      for (let proved = 0; proved < 16; proved++)
        for (let since = 0; since < 16; since++) {
          const expected = four.every(
            (_, at) =>
              !(listed & (1 << at) && !(proved & (1 << at))) && !(proved & since & (1 << at)),
          );
          expect(
            proofHolds(subset(listed), subset(proved), subset(since)),
            `${listed} ${proved} ${since}`,
          ).toBe(expected);
        }
  });
});

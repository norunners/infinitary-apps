/**
 * INF-9858, the captain: "why it took so long to submit after my ask? i almost
 * thought this is a totally different version". A card that resumes the
 * captain's ask names when it was made; wakes carry no times, so the brief
 * says when a task with the captain's words was filed.
 */
import { describe, expect, it } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { renderFiledAtLine } from "./intentBrief";

fakeCrewTimersEachTest();

describe("when the captain's ask was made", () => {
  it("writes the filing time in the captain's zone", () => {
    // 6:45 PM Pacific on Saturday, Dec 5, 2026 is 02:45 UTC on Dec 6.
    expect(renderFiledAtLine(Date.UTC(2026, 11, 6, 2, 45), "America/Los_Angeles")).toBe(
      "This task was filed Sat, Dec 5, 6:45 PM (America/Los_Angeles).",
    );
  });

  it("is in the brief of a task with the captain's words, and not of one without", async () => {
    const asked = fakeCrewmate();
    const withWords = setup(asked);
    const { taskId } = await withWords.supervisor.intake.commission({
      title: "Submit 2.4.0 for review",
      intent: intentOf("submit current ios testflight version for app store review"),
    });
    await tick();
    const filed = withWords.tasks.get(taskId)?.createdAt ?? 0;
    expect(asked.promptCalls[0] ?? "").toContain(renderFiledAtLine(filed));

    const fleet = fakeCrewmate();
    const noWords = setup(fleet);
    await noWords.supervisor.intake.commission({
      title: "Submit 2.4.0 for review",
      intent: { goal: "Submit 2.4.0 for App Store review.", userWords: "" },
    });
    await tick();
    expect(fleet.promptCalls[0] ?? "").toContain("The captain gave no words for this task");
    expect(fleet.promptCalls[0] ?? "").not.toContain("This task was filed");
  });
});

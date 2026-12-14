/**
 * Where an approved plan's parts came from (INF-9788 finding 1): the
 * captain's click on the plan card is each part's own origin, so its cards'
 * You chose line names that card, and a part that is itself a plan reads in
 * its brief what the captain chose and answered there (docs/card-authoring.md,
 * "The You asked line"; docs/task-graph.md, "An approved plan's chain").
 */
import { ANYTHING_ELSE_ANSWER } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { fakeCrewTimersEachTest, tick } from "../../../tests/helpers/crewHarness";
import { GUARD, plannerWithPlanCard } from "../../../tests/helpers/planCards";

fakeCrewTimersEachTest();

/** A part that is itself a plan, as a plan card declares one. */
const SECOND_PLAN = {
  id: "second-plan",
  title: "Plan the trim to 45,000 tokens",
  goal: "Plan a second pass that trims the crew's instructions to 45,000 tokens.",
  kind: "plan",
  needs: [],
};
const CARD_TITLE = "Build the Gemini sign-in in three parts";
const WRITTEN = "Keep the trim apart from the sign-in work.";

async function approvedPlan() {
  const h = await plannerWithPlanCard({
    parts: [GUARD, SECOND_PLAN],
    required_actions: [],
    body: '<fieldset><legend>How far to trim</legend><label><input type="radio" name="trim" value="45k" data-inf-recommended> To 45,000 tokens</label><label><input type="radio" name="trim" value="other" data-inf-write-in> Something else</label></fieldset>',
  });
  const answers = [
    { name: "trim", values: ["45k"], labels: ["To 45,000 tokens"], changed: true },
    { name: ANYTHING_ELSE_ANSWER, values: [], written: WRITTEN, changed: true },
  ];
  h.supervisor.cardActions.act(h.plan.id, "build", "chrome", { answers });
  await tick();
  const started = h.supervisor.startPlan(h.taskId);
  if ("refused" in started) throw new Error(started.refused);
  await tick();
  const partOf = (id: string) => {
    const entry = started.filed.find((filed) => filed.id === id);
    if (!entry) throw new Error(`${id} was not filed`);
    return entry.task;
  };
  return { h, partOf };
}

describe("an approved plan's parts and the click that approved them", () => {
  // INF-9788 finding 1: INF-9559, a plan filed from the captain's choice on INF-4201's plan card,
  // put its card up without naming that choice.
  it("saves the captain's approval as each part's origin, so its line names the plan card and the choice", async () => {
    const { h, partOf } = await approvedPlan();
    for (const id of [GUARD.id, SECOND_PLAN.id])
      expect(h.tasks.capture.originAbout(partOf(id).id)).toMatchObject({
        kind: "chose",
        card: CARD_TITLE,
        choice: "Approve and build",
        text: WRITTEN,
        through: 0,
      });
  });

  it("gives a part that is itself a plan the card, choice and answers it was approved with", async () => {
    const { h, partOf } = await approvedPlan();
    const part = partOf(SECOND_PLAN.id);
    expect(h.tasks.get(part.id)?.startedAt).not.toBeNull();
    const brief = h.crewmate.promptCalls.find((call) => call.includes(SECOND_PLAN.goal)) ?? "";
    const section = brief.slice(brief.indexOf("This work is built on"));
    expect(section).toContain(`This work is built on ${h.tasks.get(h.taskId)?.key}`);
    expect(section).toContain('The captain closed it by choosing "Approve and build".');
    expect(section).toContain("To 45,000 tokens");
    expect(section).toContain(WRITTEN);
  });
});

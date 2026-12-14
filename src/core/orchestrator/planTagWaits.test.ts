/**
 * A plan card's part and step that wait for a tag (INF-12051 finding 2, which the captain
 * started; docs/task-graph.md, "A part or step that waits for a tag"). The card names the same
 * tag wait update_task sets on filed work, moment tag and moment_tag, so the captain reads it
 * before approving and the first mate never has to add it after filing. That the filed wait
 * holds the part and the step until a matching tag holds the merge is tagWaits.test.ts's.
 */
import { describe, expect, it } from "vitest";
import { fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import { firstmateSeat } from "../../../tests/helpers/firstmateTools";
import {
  GOOGLE_REQUEST,
  GUARD,
  lines,
  plannerWithPlanCard,
  strip,
} from "../../../tests/helpers/planCards";
import { seedTask } from "../tasks/seedTask";

fakeCrewTimersEachTest();

const ALPHA = "^v[0-9]+\\.[0-9]+\\.[0-9]+-alpha";
/** A part that follows the guard into an alpha, as the admin guide's delivery did on Dec 10. */
const ANNOUNCE = {
  id: "announce",
  title: "Announce the guard in the changelog page",
  goal: "Say which alpha holds the guard.",
  kind: "chore",
  needs: [{ on: "guard" }],
  moment: "tag",
  moment_tag: ALPHA,
};
const SEND = {
  ...GOOGLE_REQUEST,
  id: "send-guide",
  title: "Send the customer the admin guide",
  prerequisites: ["guard"],
  moment: "tag",
};

describe("a plan card's part and step that wait for a tag", () => {
  it("names the tag wait among the part's and step's waits on the strip, never a start at approval", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD, ANNOUNCE], required_actions: [SEND] });
    expect(lines(strip(h.plan.body)).slice(1)).toEqual([
      "Starts when you approve this plan",
      "Starts after all of these:",
      "part 1 merges",
      `a tag matching ${ALPHA} holds that work`,
      "Asks you after all of these:",
      "part 1 merges",
      "a tag holds that work",
    ]);
  });

  it("names a step's tag wait on a plan card of steps alone, which draws no chart", async () => {
    const h = await plannerWithPlanCard({}, (harness) => {
      seedTask(harness.tasks, {
        id: "guard-fix",
        title: "Add the sign-in guard",
        status: "running",
      });
      return { required_actions: [{ ...SEND, prerequisites: ["guard-fix"], moment_tag: ALPHA }] };
    });
    expect(strip(h.plan.body)).toBe("");
    expect(lines(h.plan.body)).toContain(`Asks you after a tag matching ${ALPHA} holds that work`);
  });

  it("refuses moment_tag without moment tag, an expression that does not compile, and a wait no tag could hold", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD], required_actions: [] });
    const { moment: _tag, ...untagged } = ANNOUNCE;
    await expect(h.planCard({ parts: [GUARD, untagged], required_actions: [] })).rejects.toThrow(
      "part announce gives moment_tag without moment tag",
    );
    await expect(
      h.planCard({ parts: [GUARD, { ...ANNOUNCE, moment_tag: "^v[0-9" }], required_actions: [] }),
    ).rejects.toThrow('The tag expression "^v[0-9" is not a regular expression');
    // An answer never merges, so a tag can never hold what the part waits on.
    const research = { ...GUARD, id: "research", kind: "research" };
    await expect(
      h.planCard({
        parts: [research, { ...ANNOUNCE, needs: [{ on: "research" }] }],
        required_actions: [],
      }),
    ).rejects.toThrow("part announce waits for a tag but needs no part that ships a change");
    await expect(
      h.planCard({ parts: [GUARD], required_actions: [{ ...SEND, prerequisites: [] }] }),
    ).rejects.toThrow("step send-guide waits for a tag but needs no part that ships a change");
  });

  it("names the tag wait in start_plan's answer for each part and step it set it on", async () => {
    const { tools, tasks } = await firstmateSeat();
    seedTask(tasks, { id: "guard-fix", title: "Add the sign-in guard", status: "running" });
    seedTask(tasks, {
      id: "guide-plan",
      title: "Plan the admin guide's delivery",
      status: "completed",
      shape: { kind: "research", deliverable: "answer" },
    });
    tasks.delivery.declareRequiredActions("guide-plan", {
      cardId: "card-guide-plan",
      offerId: "offer-guide-plan",
      actions: [{ ...SEND, prerequisites: ["guard-fix"], moment: "tag", moment_tag: ALPHA }],
      chain: {
        parts: [
          {
            ...ANNOUNCE,
            kind: "chore",
            moment: "tag",
            needs: [{ on: "guard-fix", moment: "approved" }],
          },
        ],
        stepNeeds: {},
      },
    });

    const updateTask = tools.find((tool) => tool.name === "update_task");
    if (!updateTask) throw new Error("the first mate has no update_task");
    const { text } = await updateTask.run({
      task: "guide-plan",
      start_plan: {},
    } as never);
    const keyOf = (title: string) => tasks.list().find((row) => row.title === title)?.key;
    const guard = tasks.get("guard-fix")?.key;
    expect(text).toContain(
      `${keyOf(ANNOUNCE.title)} (announce): ${ANNOUNCE.title} - waits for ${guard}, a tag matching ${ALPHA} holding that merged work`,
    );
    expect(text).toContain(
      `${keyOf(SEND.title)} (send-guide): ${SEND.title} - its card shows when ${guard} is done and a tag matching ${ALPHA} holding that merged work is found`,
    );
  });
});

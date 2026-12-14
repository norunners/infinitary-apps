/**
 * A plan's step for the captain filed only for some answers (INF-10718's
 * finding 1, which the captain chose to start): an Android plan left out its
 * device-lab part when the captain chose emulators, yet still filed the
 * Firebase billing step that part needed, and the captain asked "wait didn't
 * i choose to NOT do this in the plan?". A step takes the same `when` as a
 * part, and start_plan's answer names each filed step no filed part needs
 * (docs/required-actions.md, "A plan's steps").
 */
import { newRequiredActionsSchema } from "@shared/requiredActions";
import { describe, expect, it } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { firstmateSeat } from "../../../tests/helpers/firstmateTools";
import {
  CHAIN,
  GOOGLE_REQUEST,
  GUARD,
  plannerWithPlanCard,
  strip,
} from "../../../tests/helpers/planCards";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import { bindTool } from "../session/tools";
import { seedTask } from "../tasks/seedTask";
import type { CrewmateSpec } from "./crewSession";

fakeCrewTimersEachTest();

const LAB = { question: "devices", values: ["lab"] };
const BILLING = {
  ...GOOGLE_REQUEST,
  id: "lab-billing",
  target: "Firebase",
  title: "Turn on Firebase billing for the device lab",
  when: LAB,
};
const DEVICE_LAB = {
  id: "device-lab",
  kind: "implement",
  title: "Run the journeys on the device lab",
  goal: "Run the Android journeys on real devices in the device lab.",
  when: LAB,
  needs: [{ on: "lab-billing" }],
};
const EMULATORS = {
  id: "emulators",
  kind: "implement",
  title: "Run the journeys on emulators",
  goal: "Run the Android journeys on emulators.",
  needs: [],
};
const DEVICES_QUESTION =
  '<fieldset data-inf-options-only><legend>Where should the journeys run?</legend><label><input type="radio" name="devices" value="lab" required> Real devices in a device lab</label><label><input type="radio" name="devices" value="emulators"> Emulators</label></fieldset>';
const ANDROID_PLAN = {
  body: `<p>Run the Android journeys.</p>${DEVICES_QUESTION}`,
  parts: [EMULATORS, DEVICE_LAB],
  required_actions: [BILLING],
};

describe("a plan's step with a when", () => {
  it("is left out and named when the answer misses it, and the part that needed it goes with it", async () => {
    const h = await plannerWithPlanCard(ANDROID_PLAN);
    h.supervisor.cardActions.act(h.plan.id, "build", "chrome", {
      answers: [{ name: "devices", values: ["emulators"], changed: true }],
    });
    await tick();
    const started = h.supervisor.startPlan(h.taskId);
    if ("refused" in started) throw new Error(started.refused);
    expect(started.filed.map((entry) => entry.id)).toEqual(["emulators"]);
    expect(started.left).toEqual([
      { id: "device-lab", why: "only when devices is lab; the captain answered emulators" },
      { id: "lab-billing", why: "only when devices is lab; the captain answered emulators" },
    ]);
    expect(h.steps()).toEqual([]);
  });

  it("hands its own part prerequisites to a kept part that needed it, leaving no wait on it", async () => {
    const lane = {
      id: "lab-lane",
      kind: "implement",
      title: "Reserve the device lab lane",
      goal: "Reserve a lane in the device lab.",
      needs: [],
    };
    const journeys = {
      id: "journeys",
      kind: "implement",
      title: "Run the Android journeys",
      goal: "Run the Android journeys.",
      needs: [{ on: "lab-billing" }],
    };
    const h = await plannerWithPlanCard({
      body: `<p>Run the Android journeys.</p>${DEVICES_QUESTION}`,
      parts: [lane, journeys],
      required_actions: [{ ...BILLING, prerequisites: ["lab-lane"] }],
    });
    h.supervisor.cardActions.act(h.plan.id, "build", "chrome", {
      answers: [{ name: "devices", values: ["emulators"], changed: true }],
    });
    await tick();
    const started = h.supervisor.startPlan(h.taskId);
    if ("refused" in started) throw new Error(started.refused);
    expect(started.filed.map((entry) => entry.id)).toEqual(["lab-lane", "journeys"]);
    expect(started.left).toEqual([
      { id: "lab-billing", why: "only when devices is lab; the captain answered emulators" },
    ]);
    const task = (id: string) => started.filed.find((entry) => entry.id === id)?.task;
    expect(h.tasks.graph.blockers(task("journeys")?.id ?? "").map((row) => row.id)).toEqual([
      task("lab-lane")?.id,
    ]);
    expect(h.steps()).toEqual([]);
  });

  it("is filed when the answer holds it, and include files it anyway, its task keeping no when", async () => {
    const h = await plannerWithPlanCard(ANDROID_PLAN);
    h.supervisor.cardActions.act(h.plan.id, "build", "chrome", {
      answers: [{ name: "devices", values: ["lab"], changed: true }],
    });
    await tick();
    const started = h.supervisor.startPlan(h.taskId);
    if ("refused" in started) throw new Error(started.refused);
    expect(started.filed.map((entry) => entry.id)).toEqual([
      "emulators",
      "device-lab",
      "lab-billing",
    ]);
    expect(started.left).toEqual([]);
    const lab = started.filed.find((entry) => entry.id === "device-lab")?.task;
    const billing = started.filed.find((entry) => entry.id === "lab-billing")?.task;
    expect(h.tasks.graph.blockers(lab?.id ?? "").map((row) => row.id)).toEqual([billing?.id]);
    const filedStep = h.tasks.get(billing?.id ?? "")?.delivery?.captainAction?.requirements[0];
    expect(filedStep?.action.id).toBe("lab-billing");
    expect(filedStep?.action).not.toHaveProperty("when");

    const h2 = await plannerWithPlanCard(ANDROID_PLAN);
    h2.supervisor.cardActions.act(h2.plan.id, "build", "chrome", {
      answers: [{ name: "devices", values: ["emulators"], changed: true }],
    });
    await tick();
    const included = h2.supervisor.startPlan(h2.taskId, {
      changes: [{ id: "lab-billing", include: true }],
    });
    if ("refused" in included) throw new Error(included.refused);
    expect(included.filed.map((entry) => entry.id)).toEqual(["emulators", "lab-billing"]);
    expect(included.unneeded).toEqual(["lab-billing"]);
  });

  it("reads on the plan card's strip as the option it names", async () => {
    const h = await plannerWithPlanCard(ANDROID_PLAN);
    const shown = strip(h.plan.body);
    const step = shown.slice(shown.indexOf(`<strong>${BILLING.title}</strong>`));
    expect(step).toContain("Only if you choose “Real devices in a device lab”");
  });

  // INF-10924 f2, the captain's pick "Show each step's condition in its steps list".
  it("reads in the steps list of a plan card without parts, which the host then draws", async () => {
    const h = await plannerWithPlanCard({
      body: `<p>Run the Android journeys.</p>${DEVICES_QUESTION}`,
      required_actions: [BILLING],
    });
    const panel = h.plan.body.slice(h.plan.body.indexOf("data-inf-plan-steps"));
    expect(panel).toContain(BILLING.title);
    expect(panel).toContain("Only if you choose “Real devices in a device lab”");

    const plain = await plannerWithPlanCard();
    expect(plain.plan.body).not.toContain("data-inf-plan-steps");
  });

  it("is refused on a card that is not a plan's", async () => {
    const crewmate = fakeCrewmate();
    const h = setup(crewmate);
    await h.supervisor.intake.commission({
      title: "Add the sign-in guard",
      intent: intentOf("add the sign-in guard"),
    });
    await tick();
    const emitCard = bindTool(EMIT_CARD_TOOL, h.specs.at(-1) as CrewmateSpec);
    await expect(
      emitCard.run({
        title: "Which guard",
        body: "<p>Which guard should it be?</p>",
        actions: [
          { id: "strict", label: "Strict", default: true },
          { id: "loose", label: "Loose" },
        ],
        required_actions: [BILLING],
      } as never),
    ).rejects.toThrow("step lab-billing carries when");
  });
});

// INF-10924 f1: no card but a plan's takes a step's when, nor does a change story's draft offer one.
describe("a step's when off a plan card", () => {
  it("is refused on the first mate's own card", async () => {
    const { tools } = await firstmateSeat();
    const emitCard = tools.find((tool) => tool.name === "emit_card");
    if (!emitCard) throw new Error("the first mate has no emit_card");
    await expect(
      emitCard.run({
        title: "Turn on Firebase billing",
        body: "<p>The device lab needs billing.</p>",
        required_actions: [BILLING],
      } as never),
    ).rejects.toThrow("step lab-billing carries when");
  });

  it("is not part of a change story's steps", () => {
    const [step] = newRequiredActionsSchema.parse([BILLING]);
    expect(step).not.toHaveProperty("when");
  });
});

describe("start_plan's answer", () => {
  it("names each filed step no filed part needs, and none a part needs", async () => {
    const { tools, tasks } = await firstmateSeat();
    const updateTask = tools.find((tool) => tool.name === "update_task");
    if (!updateTask) throw new Error("the first mate has no update_task");
    const plan = (
      id: string,
      offer: Parameters<typeof tasks.delivery.declareRequiredActions>[1],
    ) => {
      seedTask(tasks, {
        id,
        title: "Plan the Gemini sign-in",
        status: "completed",
        shape: { kind: "research", deliverable: "answer" },
      });
      tasks.delivery.declareRequiredActions(id, offer);
    };
    plan("orphan-plan", {
      cardId: "card-orphan-plan",
      offerId: "offer-orphan",
      actions: [GOOGLE_REQUEST],
      chain: { parts: [GUARD], stepNeeds: {} },
    });
    const { text } = await updateTask.run({ task: "orphan-plan", start_plan: {} } as never);
    expect(text).toContain("Step google-request: no filed part needs it");

    plan("chain-plan", {
      cardId: "card-chain-plan",
      offerId: "offer-chain",
      actions: [{ ...GOOGLE_REQUEST, prerequisites: [] }],
      chain: { parts: CHAIN.parts as never, stepNeeds: { "google-request": ["privacy-page"] } },
    });
    const chained = await updateTask.run({ task: "chain-plan", start_plan: {} } as never);
    expect(chained.text).toContain("Filed");
    expect(chained.text).not.toContain("no filed part needs it");
  });
});

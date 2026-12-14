import type { RequiredAction } from "@shared/requiredActions";
import { describe, expect, it } from "vitest";
import {
  decodeContext,
  drained,
  fakeClockEachTest,
  setup,
} from "../../../tests/helpers/firstmateHarness";
import { seedTask } from "../tasks/seedTask";

fakeClockEachTest();

async function closeFixture({ agent, supervisor, db }: ReturnType<typeof setup>): Promise<void> {
  await Promise.all([agent.dispose(), supervisor.disposeAll()]);
  db.close();
}

/** A step the captain alone can give on a website: a purchase, as the Workers Paid step was. */
const PURCHASE: RequiredAction = {
  id: "workers-paid",
  target: "the Cloudflare dashboard",
  title: "Upgrade the account to Workers Paid",
  consequence: "The worker stays on the free plan's request limit.",
  whyOnlyYou: "It charges your card each month.",
  instructions: ["Open Workers & Pages, then Plans.", "Choose Workers Paid and pay."],
  criterion: "The account's plan reads Workers Paid.",
  prerequisites: [],
  completion: { kind: "manual", label: "I upgraded it" },
};

function stepCard(f: ReturnType<typeof setup>, action: RequiredAction) {
  seedTask(f.tasks, { id: "plan-source", title: "Host the site", status: "completed" });
  f.tasks.delivery.declareRequiredActions(
    "plan-source",
    { cardId: "card-plan", offerId: "offer-plan", actions: [action] },
    true,
  );
  const step = f.tasks.listOpen().find((task) => task.delivery?.captainAction);
  if (!step) throw new Error("The step filed no task");
  f.supervisor.cards.presentRequiredAction(step.id);
  const card = f.supervisor.cards.snapshot().find((entry) => entry.taskId === step.id);
  if (!card) throw new Error("The step put up no card");
  return { step, card };
}

// INF-10718 finding 2, which the captain chose to start: website work is the
// crew's, done in its browser, and "A step card gains 'Do it in the crew's
// browser'. One click starts a task for it, instead of typing a reply."
describe("a step on a website", () => {
  it("offers the crew's browser, and its click asks the first mate to start that task", async () => {
    const f = setup();
    const { step, card } = stepCard(f, { ...PURCHASE, site: "dash.cloudflare.com" });
    expect(card.actions.map((action) => action.label)).toEqual([
      "Not now",
      "It failed",
      "Do it in the crew's browser",
      "I upgraded it",
      "Decline",
    ]);
    f.supervisor.cardActions.act(card.id, "crew-browser", "chrome");
    await drained(f.session, 1);
    expect(f.supervisor.cards.thread(card.id).messages.at(-1)).toMatchObject({
      who: "captain",
      text: "Do it in the crew's browser",
    });
    // The click completes nothing: the step waits until the task doing it replaces it.
    expect(f.tasks.get(step.id)?.status).toBe("open");
    expect(f.tasks.get(step.id)?.delivery?.captainAction?.state).not.toBe("confirmed");
    const about = decodeContext(f.session.prompts[0] as string).about;
    expect(about).toContain(`required captain action task_id ${step.id}`);
    expect(about).toContain(
      `Its "Do it in the crew's browser" choice asks the crew to do this step on dash.cloudflare.com in a task's browser`,
    );
    expect(about).toContain("then drop this step with replaced_by naming it");
    await closeFixture(f);
  });

  it("is offered on no step that names no website", async () => {
    const f = setup();
    const { card } = stepCard(f, PURCHASE);
    expect(card.actions.map((action) => action.id)).toEqual([
      "defer",
      "failed",
      "confirm",
      "app-decline",
    ]);
    const about = decodeContext(f.agent.buildContextBlock(undefined, undefined, card.id)).about;
    expect(about).not.toContain("in a task's browser");
    await Promise.resolve();
    await closeFixture(f);
  });
});

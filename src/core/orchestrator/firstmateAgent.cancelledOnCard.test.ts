import type { MergeAuthorization } from "@core/storage/taskRecordTypes";
import { describe, expect, it } from "vitest";
import { fakeClockEachTest, setup, tick, toolsOf } from "../../../tests/helpers/firstmateHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { seedTask } from "../tasks/seedTask";

fakeClockEachTest();

/**
 * INF-10198 finding 1, the captain's pick "Start a task now to build it":
 * when the crew cancels an effect the captain chose on a card, the app
 * writes in that card's thread who cancelled it and why. Beside a move
 * (taskMoves.test.ts), the captain's kept merge clicks end when the first
 * mate changes how the task merges, stops its crewmate or closes it; its
 * why is its line on each clicked card.
 */
async function clickedMerges() {
  const f = setup({ silent: true });
  await f.agent.converse(
    "stop merging the meter change on its own; I want to look first, or close it as finished",
  );
  const tools = toolsOf(f.specs);
  const task = seedTask(f.tasks, {
    id: "meter",
    title: "Read the meter in kilowatt-hours",
    status: "idle",
    shape: { kind: "implement", delivery_ask: "queue-pr" },
  });
  const card = (title: string) =>
    f.supervisor.cards.addFirstmateCard({ title, body: `<p>${title}.</p>`, actions: [] });
  const cards = [card("The meter reads kilowatt-hours"), card("The meter's help page says so")];
  const approval = (cardId: string, branch: string, head: string): MergeAuthorization => ({
    version: 1,
    id: `approval-${branch}`,
    generation: 1,
    issuer: "captain",
    at: 1,
    card: { id: cardId, offerId: `offer-${branch}`, actionId: "merge" },
    target: {
      repoId: "r1",
      host: "github.com",
      owner: "example",
      name: "meter",
      branch,
      delivery: "direct-pr",
      method: "squash",
    },
    approvedHead: head,
    proceedWithOpen: false,
    status: "standing",
    lineage: [],
  });
  const [first = "", second = ""] = cards;
  seedDelivery(f.tasks, task.id, {
    mergeAuthorization: {
      ...approval(first, "inf/meter-kwh-a1b2", "0f3c9a1e4b7d2c6a8e5f1b3d9c7a2e4f6b8d0c1a"),
      queued: [approval(second, "inf/meter-help-c3d4", "7b2e9d4c1a6f3e8b5d0c2a7f9e4b1d6c3a8f5e2b")],
    },
  });
  const call = async (tool: string, args: Record<string, unknown>) =>
    (await tools.get(tool)?.execute("call", { task: task.key, task_id: task.key, ...args }))
      ?.content[0]?.text;
  const lastLine = (cardId: string) => f.supervisor.cards.thread(cardId).messages.at(-1);
  return { f, task, cards, call, lastLine };
}

describe("a merge the captain chose on a card, ended by the first mate", () => {
  it("needs a reason to change how it merges, written on each clicked card as the first mate's line", async () => {
    const { f, task, cards, call, lastLine } = await clickedMerges();
    const refused = await call("update_task", { delivery: "direct-pr" });
    expect(refused).toBe(
      `Not updated: this edit ends the captain's merge click; the captain chose it on card ${cards.join(", ")}; pass reason, which the app writes in that card's thread as your line.`,
    );
    expect(f.tasks.get(task.id)?.delivery?.mergeAuthorization?.status).toBe("standing");

    const why = "You asked to look at the meter change before it merges, so I took back its merge.";
    const answer = await call("update_task", { delivery: "direct-pr", reason: why });
    await tick();

    expect(f.tasks.get(task.id)?.delivery?.mergeAuthorization?.status).toBe("invalidated");
    expect(answer).toContain(
      `The app wrote your reason as your line under card ${cards.join(", ")}`,
    );
    for (const cardId of cards)
      expect(lastLine(cardId)).toMatchObject({ who: "firstmate", text: why });
  });

  it("needs a closing sentence to stop its crewmate, written on each clicked card", async () => {
    const { f, task, cards, call, lastLine } = await clickedMerges();
    const refused = await call("interrupt_crewmate", { mode: "interrupt" });
    expect(refused).toBe(
      `Not interrupted: it ends the captain's merge click; the captain chose it on card ${cards.join(", ")}; pass closing_sentence, which the app writes in that card's thread as your line.`,
    );
    expect(f.tasks.get(task.id)?.delivery?.mergeAuthorization?.status).toBe("standing");

    const why = "I stopped the meter change to look at its help page first, which ends its merge.";
    const answer = await call("interrupt_crewmate", { mode: "interrupt", closing_sentence: why });
    await tick();

    expect(f.tasks.get(task.id)?.delivery?.mergeAuthorization?.status).toBe("revoked");
    expect(answer).toContain(
      `The app wrote your closing sentence as your line under card ${cards.join(", ")}`,
    );
    for (const cardId of cards)
      expect(lastLine(cardId)).toMatchObject({ who: "firstmate", text: why });
  });

  it("writes the closing sentence of the first mate's cancel on each clicked card", async () => {
    const { f, task, cards, call, lastLine } = await clickedMerges();
    const why = "You dropped the meter change, so neither of its merges goes ahead.";
    await call("interrupt_crewmate", { mode: "cancel", closing_sentence: why });
    await tick();

    expect(f.tasks.get(task.id)?.status).toBe("dropped");
    for (const cardId of cards)
      expect(lastLine(cardId)).toMatchObject({ who: "firstmate", text: why });
  });

  it("writes the closing sentence of the first mate's own close on each clicked card", async () => {
    const { f, task, cards, call, lastLine } = await clickedMerges();
    const why =
      "You called the meter change finished as it stands, so I closed it and neither merge goes ahead.";
    await call("settle_task", {
      mode: "done",
      why: "finished",
      evidence:
        "The meter reads kilowatt-hours in the crewmate's report, with its unit tests passing.",
      captain_words: "turn",
      closing_sentence: why,
    });
    await tick();

    expect(f.tasks.get(task.id)?.status).toBe("done");
    for (const cardId of cards)
      expect(lastLine(cardId)).toMatchObject({ who: "firstmate", text: why });
  });

  it("needs a closing sentence to close it as carried on, written on each clicked card", async () => {
    const { f, task, cards, call, lastLine } = await clickedMerges();
    const carrier = seedTask(f.tasks, {
      id: "meter-units",
      title: "Read the meter in any unit",
      status: "idle",
      shape: { kind: "implement", delivery_ask: "queue-pr" },
    });
    const carriedOn = { mode: "done", why: "carried_on", carried_by: carrier.key };
    const refused = await call("settle_task", carriedOn);
    expect(refused).toBe(
      `Not closed: it ends the captain's merge click; the captain chose it on card ${cards.join(", ")}; pass closing_sentence, which the app writes in that card's thread as your line.`,
    );
    expect(f.tasks.get(task.id)?.status).not.toBe("done");
    expect(f.tasks.get(task.id)?.delivery?.mergeAuthorization?.status).toBe("standing");

    const why =
      "The meter's units task carries this change on, so neither of its merges goes ahead.";
    await call("settle_task", { ...carriedOn, captain_words: "turn", closing_sentence: why });
    await tick();

    expect(f.tasks.get(task.id)?.status).toBe("done");
    for (const cardId of cards)
      expect(lastLine(cardId)).toMatchObject({ who: "firstmate", text: why });
  });
});

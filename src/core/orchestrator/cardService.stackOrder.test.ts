import type { Card } from "@shared/cards";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setup } from "../../../tests/helpers/cardServiceHarness";
import { seedTask } from "../tasks/seedTask";
import type { TaskService } from "../tasks/taskService";

// The captain's ask (INF-11095): "within each card priority group we order by
// task priority (important first)", and the approved plan's rank sources: a
// reviewer's finding card ranks by its builder, a first mate decision by the
// most urgent task its card named in related, a shared host card by the most
// urgent task it lists, any other card by its own task, and no task or an
// unknown task as normal (P2).

const question = (title: string) => ({
  title,
  body: `<p>${title}</p>`,
  actions: [
    { id: "yes", label: "Yes", default: true },
    { id: "no", label: "No" },
  ],
});
const note = (title: string) => ({ title, body: `<p>${title}</p>`, actions: [] });

/** A task at a priority, 0 urgent to 3 low, as the first mate's update_task sets it. */
function task(tasks: TaskService, id: string, title: string, priority: number): void {
  seedTask(tasks, { id, title, status: "running" });
  tasks.updateFields(id, { priority }, "firstmate");
}

describe("the stack orders each card priority group by task priority", () => {
  let clock = 1_000;
  const now = () => (clock += 1);
  beforeEach(() => {
    clock = 1_000;
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const titles = (cards: { snapshot(): Card[] }) => cards.snapshot().map((card) => card.title);

  it("puts an urgent task's card ahead of an older low one in its group, never above a higher group", () => {
    const { tasks, make } = setup(undefined, now);
    task(tasks, "low", "Rename the settings labels", 3);
    task(tasks, "urgent", "Repair the failing release check", 0);
    task(tasks, "asks", "Pick the docs theme", 3);
    const cards = make();
    cards.emitCrewmateCard("low", note("The labels are renamed"), "m");
    cards.emitCrewmateCard("urgent", note("The release check passes"), "m");
    cards.emitCrewmateCard("asks", question("Which docs theme?"), "m");
    cards.closeOut({ kind: "crewmate", taskId: "low" }, "report");
    cards.closeOut({ kind: "crewmate", taskId: "urgent" }, "report");
    cards.closeOut({ kind: "crewmate", taskId: "asks" }, "report");
    expect(titles(cards)).toEqual([
      "Which docs theme?",
      "The release check passes",
      "The labels are renamed",
    ]);
    cards.dispose();
  });

  it("ranks a reviewer's finding card by the builder it asks about", () => {
    const { tasks, make } = setup(undefined, now);
    task(tasks, "other", "Tidy the changelog", 1);
    task(tasks, "builder", "Fix the meter", 0);
    seedTask(tasks, {
      id: "review",
      title: "Review: Fix the meter",
      status: "running",
      parentId: "builder",
      shape: { kind: "review", kind_source: "host:review", basis: "builder" },
    });
    tasks.updateFields("review", { priority: 3 }, "firstmate");
    const cards = make();
    cards.emitCrewmateCard("other", question("Keep the old entries?"), "m");
    cards.emitCrewmateCard("review", { ...question("The meter reads twice"), asking: true }, "m");
    expect(titles(cards)).toEqual(["The meter reads twice", "Keep the old entries?"]);
    cards.dispose();
  });

  it("ranks a first mate decision with no task by the most urgent task it names", () => {
    const { tasks, make } = setup(undefined, now);
    task(tasks, "high", "Plan the payments work", 1);
    task(tasks, "urgent", "Repair the failing release check", 0);
    task(tasks, "low", "Rename the settings labels", 3);
    const cards = make();
    cards.emitCrewmateCard("high", question("Which payment methods?"), "m");
    const naming = cards.addFirstmateCard(question("Hold the release?"));
    const bare = cards.addFirstmateCard(question("Start the new week?"));
    tasks.capture.fileDecision({
      id: "d1",
      title: "Hold the release?",
      cardId: naming,
      related: ["low", "urgent"],
    });
    tasks.capture.fileDecision({ id: "d2", title: "Start the new week?", cardId: bare });
    // The release decision ranks P0 by the most urgent task it names; the one naming
    // no task ranks normal, after the older P1 card.
    expect(titles(cards)).toEqual([
      "Hold the release?",
      "Which payment methods?",
      "Start the new week?",
    ]);
    cards.dispose();
  });

  it("ranks a host card several tasks share by the most urgent task it lists", () => {
    const { tasks, make } = setup(undefined, now);
    task(tasks, "high", "Plan the payments work", 1);
    task(tasks, "urgent", "Repair the failing release check", 0);
    task(tasks, "low", "Rename the settings labels", 3);
    const cards = make();
    const shared = "card-secrets-use-shared";
    tasks.listedTasks.setReader((id) => (id === shared ? ["low", "urgent"] : []));
    const host = (id: string, title: string, taskId?: string) =>
      cards.hostCards.raiseHostCard({
        id,
        title,
        meta: "secrets",
        body: `<p>${title}</p>`,
        actions: [{ id: "deny", label: "Not now", default: true }],
        ...(taskId ? { taskId } : {}),
      });
    host("card-secrets-high", "Give a secret to the payments run?", "high");
    host(shared, "Give secrets to 2 programs?");
    // The shared card is newer, yet ranks P0 by the release task it lists.
    expect(titles(cards)).toEqual([
      "Give secrets to 2 programs?",
      "Give a secret to the payments run?",
    ]);
    cards.dispose();
  });

  it("ranks a card with no task, or a task the record does not know, as a normal task's", () => {
    const { tasks, make } = setup(undefined, now);
    task(tasks, "low", "Rename the settings labels", 3);
    task(tasks, "high", "Plan the payments work", 1);
    const cards = make();
    cards.emitCrewmateCard("low", question("Keep the old labels?"), "m");
    cards.hostCards.raiseHostCard({
      id: "card-host-attention",
      title: "Check the new setting",
      meta: "host",
      body: "<p>Look.</p>",
      actions: [{ id: "ok", label: "OK", variant: "primary", default: true }],
    });
    cards.emitCrewmateCard("high", question("Which payment methods?"), "m");
    const ids = new Map(cards.snapshot().map((card) => [card.title, card]));
    cards.put({ ...(ids.get("Which payment methods?") as Card), id: "card-gone", taskId: "gone" });
    const order = titles(cards);
    // Card priority first: the app's own question leads its own group (40).
    expect(order[0]).toBe("Check the new setting");
    // In the crew's group: P1, then the unknown task's card as P2, then P3.
    expect(order.slice(1)).toEqual([
      "Which payment methods?",
      "Which payment methods?",
      "Keep the old labels?",
    ]);
    expect(cards.snapshot()[2]?.id).toBe("card-gone");
    cards.dispose();
  });

  it("keeps a note put on top and a Not until return above an urgent task's card", () => {
    const { tasks, make } = setup(undefined, now);
    task(tasks, "low", "Rename the settings labels", 3);
    task(tasks, "urgent", "Repair the failing release check", 0);
    const cards = make();
    const later = cards.emitCrewmateCard("low", question("Keep the old labels?"), "m");
    cards.emitCrewmateCard("urgent", question("Ship the fix today?"), "m");
    cards.putOffs.keep(cards.get(later) as Card, "no", { kind: "word" });
    cards.putOffs.raiseCard(later);
    expect(titles(cards)).toEqual(["Keep the old labels?", "Ship the fix today?"]);
    cards.addRecordedFirstmateNote({ title: "Welcome aboard", body: "<p>Hi.</p>" }, () => {}, {
      onTop: true,
    });
    expect(titles(cards)).toEqual([
      "Welcome aboard",
      "Keep the old labels?",
      "Ship the fix today?",
    ]);
    cards.dispose();
  });

  it("pushes the stack again when a priority change moves its order, and not for a change that leaves it", () => {
    const { tasks, make, pushes } = setup(undefined, now);
    task(tasks, "low", "Rename the settings labels", 3);
    task(tasks, "high", "Plan the payments work", 1);
    const cards = make();
    cards.emitCrewmateCard("low", question("Keep the old labels?"), "m");
    cards.emitCrewmateCard("high", question("Which payment methods?"), "m");
    vi.runAllTimers();
    const pushed = pushes.length;
    expect(pushes.at(-1)?.map((card) => card.title)).toEqual([
      "Which payment methods?",
      "Keep the old labels?",
    ]);

    tasks.updateFields("low", { title: "Rename the settings labels again" }, "firstmate");
    vi.runAllTimers();
    expect(pushes).toHaveLength(pushed);

    tasks.updateFields("low", { priority: 0 }, "firstmate");
    vi.runAllTimers();
    expect(pushes).toHaveLength(pushed + 1);
    expect(pushes.at(-1)?.map((card) => card.title)).toEqual([
      "Keep the old labels?",
      "Which payment methods?",
    ]);
    cards.dispose();
  });
});

import { describe, expect, it, vi } from "vitest";
import { fakeClockEachTest, setup, toolsOf } from "../../../tests/helpers/firstmateHarness";
import { seedProject } from "../workspace/seedProject";
import { firstmateCardProjects } from "./cardProjects";

// The harness chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

/**
 * #311, part first-mate-card-project of the approved plan: a first mate card
 * shows the projects of the tasks its buttons act on (task_id) and names in
 * related, read when the card is served - the captain's answer "Only from
 * the tasks its buttons act on or it names". Driven through the real
 * emit_card over a scripted session.
 */
async function fleet() {
  const harness = setup({
    beforeBoot: ({ db }) => {
      seedProject(db, {
        id: "desktop",
        key: "APP",
        name: "Desktop client",
        path: "/fleet/desktop",
      });
      seedProject(db, { id: "website", key: "WEB", name: "Website", path: "/fleet/website" });
      seedProject(db, { id: "docs", key: "DOC", name: "Docs site", path: "/fleet/docs" });
    },
    seedTasks: [
      { id: "release", title: "Prepare the desktop release", repoId: "desktop", status: "idle" },
      { id: "updater", title: "Fix the desktop updater", repoId: "desktop", status: "idle" },
      { id: "copy", title: "Refresh the website copy", repoId: "website", status: "idle" },
      { id: "freeze", title: "Freeze the docs", repoId: "docs", status: "idle" },
    ],
  });
  const { agent, specs, tasks, supervisor } = harness;
  await agent.converse("what should ship this week?");
  const emit = async (card: Record<string, unknown>): Promise<string> => {
    const shown = await toolsOf(specs)
      .get("emit_card")
      ?.execute("emit", { body: "<p>It is ready.</p>", ...card });
    return shown?.content[0]?.text?.match(/\((card-fm-[^)]+)\)/)?.[1] ?? "";
  };
  const keys = (id: string) =>
    supervisor.cards
      .snapshot()
      .find((card) => card.id === id)
      ?.projects?.map((project) => project.key);
  const shown = (id: string) => supervisor.cards.snapshot().find((card) => card.id === id);
  const task = (id: string) => tasks.get(id) ?? expect.unreachable(id);
  return { tasks, emit, keys, shown, task };
}

const choices = [
  { id: "ship", label: "Ship it", default: true },
  { id: "hold", label: "Hold it" },
];

describe("a first mate card's projects", () => {
  it("names the project of the task its buttons act on, and no task", async () => {
    const { emit, shown, task } = await fleet();
    const id = await emit({ title: "Ship the release?", task_id: "release", actions: choices });
    expect(shown(id)?.projects).toEqual([
      { projectId: task("release").projectId, key: "APP", taskId: "release" },
    ]);
    // Its head still names no task (INF-2714).
    expect(shown(id)?.meta).toBe("firstmate");
  });

  it("leads with the acted-on task's project, then each named task's project once", async () => {
    const { emit, keys } = await fleet();
    const id = await emit({
      title: "Ship the copy with the release?",
      task_id: "copy",
      related: ["updater", "freeze", "release"],
      actions: choices,
    });
    expect(keys(id)).toEqual(["WEB", "APP", "DOC"]);
  });

  it("reads a note that acts on no task from the tasks it names", async () => {
    const { emit, keys } = await fleet();
    const id = await emit({ title: "The copy is ready", related: ["copy"] });
    expect(keys(id)).toEqual(["WEB"]);
  });

  it("has none when it acts on and names no task", async () => {
    const { emit, shown } = await fleet();
    const id = await emit({ title: "Nothing ships this week" });
    expect(shown(id)?.projects).toBeUndefined();
  });

  it("drops a named task that no longer resolves", async () => {
    const { tasks, emit, keys } = await fleet();
    const id = await emit({
      title: "Ship the release?",
      task_id: "release",
      related: ["copy"],
      actions: choices,
    });
    tasks.archive.discardFailedSpawn("copy");
    expect(keys(id)).toEqual(["APP"]);
  });

  // INF-10151's review: the related links on a task's record pile up from
  // every card about it and never go, so they are not the card's own list.
  it("shows only the tasks this card names, never an earlier card's on the same task", async () => {
    const { emit, keys } = await fleet();
    const earlier = await emit({
      title: "Ship the copy with the release?",
      task_id: "release",
      related: ["copy"],
      actions: choices,
    });
    const later = await emit({ title: "Retry the release?", task_id: "release", actions: choices });
    expect(keys(earlier)).toEqual(["APP", "WEB"]);
    expect(keys(later)).toEqual(["APP"]);
  });

  // A note revises through its answer line, a decision about no task through
  // a raised line on the decision filed for it.
  it.each([
    { kind: "note", card: { title: "The docs are frozen" } },
    { kind: "decision", card: { title: "Freeze the docs now?", actions: choices } },
  ])("follows a $kind about no task revised to stop naming a task", async ({ card }) => {
    const { emit, keys } = await fleet();
    const id = await emit({ ...card, related: ["freeze", "copy"] });
    expect(keys(id)).toEqual(["DOC", "WEB"]);
    await emit({ ...card, id, related: ["freeze"] });
    expect(keys(id)).toEqual(["DOC"]);
  });

  it("keeps a named task the host had already linked to the acted-on task", async () => {
    const { tasks, emit, keys } = await fleet();
    tasks.graph.link("release", "copy", "related", "host");
    const id = await emit({
      title: "Ship the copy with the release?",
      task_id: "release",
      related: ["copy"],
      actions: choices,
    });
    expect(keys(id)).toEqual(["APP", "WEB"]);
  });

  it("leaves a card that heads with its task's key alone", async () => {
    const { tasks } = await fleet();
    // A first mate card closing out a task heads with that task (`aboutTask`).
    const closing = {
      id: "card-fm-release",
      author: "firstmate" as const,
      meta: "Prepare the desktop release",
      taskId: "release",
    };
    expect(firstmateCardProjects(tasks, closing)).toBeUndefined();
  });
});

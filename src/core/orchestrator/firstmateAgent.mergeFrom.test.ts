/**
 * The first mate's merge_from (docs/task-record.md, "A typed result and
 * where a working copy starts"): spawn_crewmate, create_task and
 * update_task name the tasks whose work a new task combines, through the
 * first mate's own served tools, read back from the real task record.
 */
import { describe, expect, it } from "vitest";
import { fakeClockEachTest, setup } from "../../../tests/helpers/firstmateHarness";
import { readTaskQueryText } from "../../../tests/helpers/taskQueryText";
import { piToolsOf } from "../pi/toolSpec";
import { MERGE_FROM_START_AT_APPROVAL } from "../tasks/taskFieldEdits";
import { MERGE_FROM_BESIDE_BRANCH_FROM } from "../tasks/taskRelationships";

fakeClockEachTest();

type GraphTool = {
  name: string;
  execute: (
    id: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
    onUpdate?: unknown,
    ctx?: unknown,
  ) => Promise<{ content: { type: string; text?: string }[] }>;
};

// INF-10622 part firstmate-merge-from, the captain's "Yes, the first mate's
// tasks take a list too" on the plan for parts that combine.
describe("the first mate's merge_from", () => {
  async function served() {
    const harness = setup({
      seedTasks: [
        // Still running: the combining task waits for it.
        { id: "t-meter", title: "Cap the meter", status: "idle", branch: "inf/meter" },
        // Not started yet: it waits for it too.
        { id: "t-gauge", title: "Cap the gauge", status: "queued" },
        { id: "t-dial", title: "Cap the dial", status: "queued" },
      ],
    });
    await harness.agent.converse("combine the meter and gauge caps");
    const tools = piToolsOf(harness.specs[0]?.tools ?? []) as unknown as GraphTool[];
    /** The tool's answer, or the words it refused with. */
    const text = async (name: string, params: Record<string, unknown>) => {
      try {
        return (
          (
            await tools
              .find((tool) => tool.name === name)!
              .execute("c", params, undefined, undefined, {})
          ).content[0]?.text ?? ""
        );
      } catch (caught) {
        return caught instanceof Error ? caught.message : String(caught);
      }
    };
    return { ...harness, tools, text };
  }

  it("serves merge_from bare on all three tools, as branch_from is", async () => {
    const { tools } = await served();
    for (const name of ["spawn_crewmate", "create_task", "update_task"]) {
      const parameters = tools.find((tool) => tool.name === name) as unknown as {
        parameters: { properties: Record<string, unknown> };
      };
      expect(parameters.parameters.properties.merge_from, name).toEqual({
        type: "array",
        items: { type: "string" },
      });
    }
  });

  it("files a task that combines others, waiting for each one still open or running", async () => {
    const { tasks, text } = await served();
    const meter = tasks.get("t-meter")!;
    const gauge = tasks.get("t-gauge")!;
    const answer = await text("create_task", {
      title: "Combine the caps",
      goal: "Combine the meter and gauge caps.",
      user_words: "combine the meter and gauge caps",
      merge_from: [meter.key, gauge.id],
    });
    expect(answer).toContain('Planned SCR-4 "Combine the caps"');
    const combining = tasks.byKey("SCR-4")!;
    expect(combining.shape?.merge_from).toEqual([meter.key, gauge.key]);
    expect(combining.shape).not.toHaveProperty("branch_from");
    expect(
      tasks.graph
        .blockers(combining.id)
        .map((row) => row.id)
        .sort(),
    ).toEqual([meter.id, gauge.id].sort());
    const read = readTaskQueryText(await text("tasks", { key: combining.key }))[0];
    expect(read).toMatchObject({ merge_from: [meter.key, gauge.key] });
  });

  it("queues a spawn that combines running work instead of starting it", async () => {
    const { tasks, text } = await served();
    const meter = tasks.get("t-meter")!;
    const dial = tasks.get("t-dial")!;
    await text("spawn_crewmate", {
      title: "Combine meter and dial",
      goal: "Combine the meter and dial caps.",
      user_words: "combine the meter and dial caps",
      merge_from: [meter.key, dial.key],
    });
    const combining = tasks.list().find((task) => task.title === "Combine meter and dial")!;
    expect(combining.status).toBe("open");
    expect(combining.startedAt).toBeNull();
    expect(combining.shape?.merge_from).toEqual([meter.key, dial.key]);
    expect(
      tasks.graph
        .waitingOn(combining.id)
        .map((row) => row.id)
        .sort(),
    ).toEqual([meter.id, dial.id].sort());
  });

  it("refuses one task, an unknown or repeated task, and merge_from beside branch_from, filing nothing", async () => {
    const { tasks, text } = await served();
    const meter = tasks.get("t-meter")!;
    const gauge = tasks.get("t-gauge")!;
    const count = tasks.list().length;
    const file = (tool: string, extra: Record<string, unknown>) =>
      text(tool, { title: "Combine", goal: "Combine.", user_words: "combine", ...extra });
    for (const tool of ["create_task", "spawn_crewmate"]) {
      expect(await file(tool, { merge_from: [meter.key] }), tool).toContain(
        "merge_from names two or more tasks.",
      );
      expect(await file(tool, { merge_from: [meter.key, "SCR-404"] }), tool).toContain(
        'Unknown merge_from "SCR-404": name a task by its key.',
      );
      expect(await file(tool, { merge_from: [meter.key, meter.id] }), tool).toContain(
        `merge_from names ${meter.key} twice.`,
      );
      expect(
        await file(tool, { merge_from: [meter.key, gauge.key], branch_from: meter.key }),
        tool,
      ).toContain(MERGE_FROM_BESIDE_BRANCH_FROM);
    }
    expect(tasks.list()).toHaveLength(count);
  });

  it("sets and clears merge_from on unstarted work with update_task, never beside branch_from or on started work", async () => {
    const { tasks, text } = await served();
    const meter = tasks.get("t-meter")!;
    const gauge = tasks.get("t-gauge")!;
    await text("create_task", { title: "Combine", goal: "Combine.", user_words: "combine" });
    const combining = tasks.byKey("SCR-4")!;
    expect(
      await text("update_task", { task: combining.key, merge_from: [gauge.key, meter.key] }),
    ).toBe(
      `Updated ${combining.key}: combines ${gauge.key}, ${meter.key}, waits for ${gauge.key}, waits for ${meter.key}.`,
    );
    expect(tasks.get(combining.id)?.shape?.merge_from).toEqual([gauge.key, meter.key]);
    // Naming where it branches from beside what it combines is refused, and nothing changes.
    // The dial has not started, so branch_from alone would name it.
    expect(await text("update_task", { task: combining.key, branch_from: "t-dial" })).toContain(
      MERGE_FROM_BESIDE_BRANCH_FROM,
    );
    expect(tasks.get(combining.id)?.shape).not.toHaveProperty("branch_from");
    // An empty list clears it and removes no wait: link_tasks removes a wait.
    expect(await text("update_task", { task: combining.key, merge_from: [] })).toBe(
      `Updated ${combining.key}: merge_from cleared.`,
    );
    expect(tasks.get(combining.id)?.shape).not.toHaveProperty("merge_from");
    expect(tasks.graph.blockers(combining.id)).toHaveLength(2);
    // A started task's shape is the one its crewmate was briefed with.
    expect(
      await text("update_task", { task: meter.key, merge_from: [gauge.key, "t-dial"] }),
    ).toContain("merge_from can only change on open work that has not started.");
    expect(tasks.get(meter.id)?.shape?.merge_from).toBeUndefined();
  });

  it("refuses start_at_approval beside merge_from on filing and on update_task, in both orders", async () => {
    const { tasks, text } = await served();
    const meter = tasks.get("t-meter")!;
    const gauge = tasks.get("t-gauge")!;
    const count = tasks.list().length;
    expect(
      await text("create_task", {
        title: "Combine",
        goal: "Combine.",
        user_words: "combine",
        merge_from: [meter.key, gauge.key],
        start_at_approval: meter.key,
      }),
    ).toContain(`Nothing was filed. ${MERGE_FROM_START_AT_APPROVAL}`);
    expect(tasks.list()).toHaveLength(count);
    // A task that combines others takes no mark afterwards.
    await text("create_task", {
      title: "Combine",
      goal: "Combine.",
      user_words: "combine",
      merge_from: [meter.key, gauge.key],
    });
    const combining = tasks.byKey("SCR-4")!;
    expect(
      await text("update_task", { task: combining.key, start_at_approval: meter.key }),
    ).toContain(MERGE_FROM_START_AT_APPROVAL);
    expect(tasks.get(combining.id)?.shape).not.toHaveProperty("start_at_approval");
    // A task that starts at an approval takes no list afterwards.
    await text("create_task", {
      title: "Follow",
      goal: "Follow the meter.",
      user_words: "follow",
      blocked_by: [meter.key],
      start_at_approval: meter.key,
    });
    const following = tasks.byKey("SCR-5")!;
    expect(following.shape?.start_at_approval).toBe(meter.key);
    expect(
      await text("update_task", { task: following.key, merge_from: [meter.key, gauge.key] }),
    ).toContain(MERGE_FROM_START_AT_APPROVAL);
    expect(tasks.get(following.id)?.shape).not.toHaveProperty("merge_from");
  });
});

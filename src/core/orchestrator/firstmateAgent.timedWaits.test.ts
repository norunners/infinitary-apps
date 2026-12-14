import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeContext,
  fakeClockEachTest,
  setup,
  tick,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { readTaskQueryText } from "../../../tests/helpers/taskQueryText";

// This file is not about the utility-QoS clamp, so what the product spawns
// runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

/** Friday, Dec 11 2026, 8:00 PM on the West Coast: the evening #1162's reporter set the holds. */
const EVENING = Date.parse("2026-12-12T04:00:00Z");
const REASON = "quiet window for heavy runs";

/**
 * #1162: a task held until a set time showed when the hold was set but
 * neither the time nor the reason, and the first mate's own reads said no
 * more ("a set time", a since-only queue line, a UTC-only hold answer), so
 * a start time off by hours from the one its reason named went unnoticed.
 * Driven through the real agent's tools over the real task record: each
 * read names the time in the captain's zone with the reason given.
 */
describe("a time the first mate set reads in the captain's zone with its reason (#1162)", () => {
  let zone: string | undefined;
  beforeEach(() => {
    zone = process.env.TZ;
    process.env.TZ = "America/Los_Angeles";
    vi.setSystemTime(EVENING);
  });
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  const text = (answer: { content: { text?: string }[] } | undefined) =>
    answer?.content[0]?.text ?? "";

  it("names a started task's hold in its answer, crew_status, the context's crew row and tasks", async () => {
    const f = setup({
      silent: true,
      seedTasks: [{ id: "heavy", title: "Run the heavy benchmarks", status: "idle" }],
    });
    await f.agent.converse("hold the benchmarks until the quiet window");
    const tools = toolsOf(f.specs);
    const key = f.tasks.get("heavy")?.key ?? "heavy";
    const held = text(
      await tools.get("update_task")?.execute("hold", {
        task: key,
        // The time as a model often writes it: in UTC.
        hold: { until: "2026-12-13T11:30:00Z", reason: REASON },
        ask_id: f.tasks.capture.listAsks().at(-1)?.id,
      }),
    );
    expect(held).toContain(`Held ${key} until Sun, Dec 13, 3:30 AM PST: ${REASON}.`);
    expect(held).not.toContain("2026-12-13T11:30");

    const words = `held until Sun, Dec 13, 3:30 AM PST: ${REASON}`;
    const crew = JSON.parse(text(await tools.get("crew_status")?.execute("crew", {}))) as {
      taskId: string;
      hold?: string;
    }[];
    expect(crew.find((entry) => entry.taskId === "heavy")?.hold).toBe(words);
    const row = decodeContext(f.agent.buildContextBlock()).crew.find(
      (entry) => entry.task_id === "heavy",
    );
    expect(row?.hold).toBe(words);
    const byKey = readTaskQueryText(text(await tools.get("tasks")?.execute("read", { key })));
    expect(byKey[0]?.hold).toBe(words);
    const listed = readTaskQueryText(
      text(await tools.get("tasks")?.execute("list", { status: "active" })),
    );
    expect(listed.find((entry) => entry.key === key)?.hold).toBe(words);
    f.session.emitTurnEnd("Held.");
    f.session.resolveNextPrompt();
    await tick();
  });

  it("names a queued task's start time and reason in its answer, crew_status and tasks", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("run the benchmarks in the quiet window tonight");
    const tools = toolsOf(f.specs);
    const spawned = text(
      await tools.get("spawn_crewmate")?.execute("queue", {
        title: "Run the heavy benchmarks",
        goal: "The benchmarks run while nothing else does.",
        user_words: "run the benchmarks in the quiet window tonight",
        start_after: { at_time: "2026-12-12T11:30:00Z", reason: REASON },
      }),
    );
    expect(spawned).toContain("(its start time: Sat, Dec 12, 3:30 AM PST)");
    const queued = f.tasks.list().find((task) => task.title === "Run the heavy benchmarks");
    expect(queued?.gate).toEqual({
      kind: "at-time",
      until: Date.parse("2026-12-12T11:30:00Z"),
      reason: REASON,
    });

    const words = `starts Sat, Dec 12, 3:30 AM PST: ${REASON}`;
    const crew = JSON.parse(text(await tools.get("crew_status")?.execute("crew", {}))) as {
      taskId: string;
      gate?: string;
      hold?: string;
    }[];
    const entry = crew.find((row) => row.taskId === queued?.id);
    expect(entry?.gate).toBe("Waiting for its start time · since Dec 11, 8:00 PM");
    expect(entry?.hold).toBe(words);
    const byKey = readTaskQueryText(
      text(await tools.get("tasks")?.execute("read", { key: queued?.key })),
    );
    expect(byKey[0]?.hold).toBe(words);
    f.session.emitTurnEnd("Queued.");
    f.session.resolveNextPrompt();
    await tick();
  });

  it("refuses a start_after reason with no time to stand beside, and queues nothing", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("run the benchmarks once a high model has allowance");
    const before = f.tasks.list().length;
    await expect(
      toolsOf(f.specs)
        .get("spawn_crewmate")
        ?.execute("queue", {
          title: "Run the heavy benchmarks",
          goal: "The benchmarks run on a high model.",
          user_words: "run the benchmarks once a high model has allowance",
          start_after: { when_quota_resets: "bucket:high", reason: REASON },
        }),
    ).rejects.toThrow("start_after's reason goes with at_time only");
    expect(f.tasks.list()).toHaveLength(before);
    f.session.emitTurnEnd("Asked.");
    f.session.resolveNextPrompt();
    await tick();
  });
});

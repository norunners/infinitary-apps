/**
 * A task's short title (the captain's ask for crew labels showing "a short
 * max-3-word desc of the task"; INF-13224's approved plan, part
 * task-short-title; docs/task-record.md, "A task's short title"). Whoever
 * writes a title writes it - the first mate's spawn, planned task and title
 * edit, a crewmate's follow-up and program (crewmatePrograms.test.ts) - and one past its room is refused
 * naming the room and its length, with nothing filed or changed. The board
 * and a task's detail carry it. Each case drives the supervisor's intake,
 * the crewmate's own tools or the record's writers, and reads the record.
 */

import { SHORT_TITLE_MAX } from "@shared/taskTitle";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { firstmateSeat } from "../../../tests/helpers/firstmateTools";
import { GOOGLE_REQUEST, plannerWithPlanCard } from "../../../tests/helpers/planCards";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { fileFollowupToolFor } from "../pi/crewmateTaskTools";
import { bindTool } from "../session/tools";
import { seedTask } from "../tasks/seedTask";
import { TaskProtocol } from "../tasks/taskProtocol";
import { seedProject } from "../workspace/seedProject";
import type { CrewmateSpec } from "./crewSession";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// Four words, the plan's own example of one word too many.
const FOUR_WORDS = "Crew label setting choice";
// Three words, but 25 characters: one past the room.
const LONG_WORDS = "Internationalization ab c";

/** A crewmate on its first turn in "meter", with its follow-up tool bound. */
async function working() {
  const h = setup(fakeCrewmate());
  seedProject(h.db, {
    id: "meter",
    name: "meter",
    path: scratchDir("infinitary-meter-"),
    origin: "https://github.com/octo/meter.git",
    delivery: "direct-pr",
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Correct the meter",
    shortTitle: "Meter count",
    intent: intentOf("make the meter count every press"),
    repoId: "meter",
  });
  await tick();
  const followup = h.specs.at(-1)?.onFollowup;
  if (!followup) throw new Error("the crewmate's follow-up tool is not bound");
  return { ...h, taskId, followup };
}

describe("a task's short title", () => {
  it("is saved as its author wrote it, and the board and the task's detail carry it", async () => {
    expect(LONG_WORDS.length).toBe(SHORT_TITLE_MAX + 1);
    const h = await working();
    expect(h.tasks.get(h.taskId)?.shortTitle).toBe("Meter count");
    const planned = h.supervisor.intake.plan({
      title: "Choose what crew labels show",
      shortTitle: "Crew labels",
      intent: intentOf("let the captain choose what crew labels show"),
      repoId: "meter",
    });
    expect(planned.shortTitle).toBe("Crew labels");
    const followup = h.followup({
      title: "Name the meter's unit in its label",
      shortTitle: "Meter unit",
      goal: "The meter's label names its unit.",
      why: "The label shows a bare number.",
    });
    expect(followup).toContain("Filed follow-up");
    const filed = h.tasks.list().find((row) => row.title === "Name the meter's unit in its label");
    expect(filed?.shortTitle).toBe("Meter unit");
    const bare = h.supervisor.intake.plan({
      title: "Count presses while the meter sleeps",
      intent: intentOf("count presses while the meter sleeps"),
      repoId: "meter",
    });
    expect(bare.shortTitle).toBeNull();

    const protocol = new TaskProtocol({
      tasks: h.tasks,
      repos: h.repos,
      cards: { listOpen: () => [], snapshot: () => [] },
      startAttempt: (id) => h.tasks.starts.startAttemptOf(id),
      broadcastEvent: () => {},
      emit: () => {},
    });
    const row = (id: string) => protocol.board().tasks.find((task) => task.id === id);
    expect(row(planned.id)?.shortTitle).toBe("Crew labels");
    expect(row(filed?.id ?? "")?.shortTitle).toBe("Meter unit");
    expect(row(bare.id)).toBeDefined();
    expect(row(bare.id)?.shortTitle).toBeUndefined();
    expect(protocol.detail(planned.id).shortTitle).toBe("Crew labels");
    protocol.dispose();
  });

  it("past its room is refused to its author, naming the room and its length, and nothing is saved", async () => {
    const h = await working();
    const before = h.tasks.list().length;
    for (const [shortTitle, words, characters] of [
      [FOUR_WORDS, 4, FOUR_WORDS.length],
      [LONG_WORDS, 3, 25],
    ] as const) {
      const named = `The short title is ${words} words and ${characters} characters, and a short title holds at most 3 words and 24 characters`;
      // The first mate's spawn_crewmate and create_task.
      await expect(
        h.supervisor.intake.commission({
          title: "Choose what crew labels show",
          shortTitle,
          intent: intentOf("let the captain choose what crew labels show"),
          repoId: "meter",
        }),
      ).rejects.toThrow(`Nothing was spawned. ${named}`);
      expect(() =>
        h.supervisor.intake.plan({
          title: "Choose what crew labels show",
          shortTitle,
          intent: intentOf("let the captain choose what crew labels show"),
          repoId: "meter",
        }),
      ).toThrow(`Nothing was filed. ${named}`);
      // The first mate's update_task.
      expect(() => h.tasks.updateFields(h.taskId, { shortTitle }, "firstmate")).toThrow(named);
      // A crewmate's file_followup.
      expect(() =>
        h.followup({
          title: "Name the meter's unit in its label",
          shortTitle,
          goal: "The meter's label names its unit.",
          why: "The label shows a bare number.",
        }),
      ).toThrow(`Nothing was filed. ${named}`);
    }
    expect(h.tasks.list()).toHaveLength(before);
    expect(h.tasks.get(h.taskId)?.shortTitle).toBe("Meter count");
    // Exactly three words in exactly 24 characters fit, saved as written.
    const fits = "Internationalization a b";
    expect(fits.length).toBe(SHORT_TITLE_MAX);
    expect(
      h.supervisor.intake.plan({
        title: "Translate the meter",
        shortTitle: fits,
        intent: intentOf("translate the meter"),
        repoId: "meter",
      }).shortTitle,
    ).toBe(fits);
  });

  it("follows a title edit: a new one is saved, and a new title alone drops the old", async () => {
    const h = await working();
    expect(
      h.tasks.updateFields(
        h.taskId,
        { title: "Count every press on the meter", shortTitle: "Press count" },
        "firstmate",
      ),
    ).toContain('short title "Press count"');
    expect(h.tasks.get(h.taskId)?.shortTitle).toBe("Press count");
    // A new title without one: the old short title named the old title.
    expect(
      h.tasks.updateFields(h.taskId, { title: "Count presses while asleep" }, "firstmate"),
    ).toContain("short title cleared");
    expect(h.tasks.get(h.taskId)?.shortTitle).toBeNull();
    // A short title alone keeps the title.
    h.tasks.updateFields(h.taskId, { shortTitle: "Asleep presses" }, "firstmate");
    expect(h.tasks.get(h.taskId)).toMatchObject({
      title: "Count presses while asleep",
      shortTitle: "Asleep presses",
    });
    // An edit of other fields keeps it.
    h.tasks.updateFields(h.taskId, { priority: 1 }, "firstmate");
    expect(h.tasks.get(h.taskId)?.shortTitle).toBe("Asleep presses");
  });

  it("reaches update_task and spawn_crewmate through the first mate's own tools as they name it, short_title", async () => {
    const { tools, tasks } = await firstmateSeat();
    const tool = (name: string) => {
      const found = tools.find((candidate) => candidate.name === name);
      if (!found) throw new Error(`the first mate serves no ${name}`);
      return found;
    };
    seedTask(tasks, { id: "meter", title: "Count the meter's presses", status: "queued" });
    const { text } = await tool("update_task").run({
      task: "meter",
      title: "Count every press on the meter",
      short_title: "Press count",
    } as never);
    expect(text).toContain('short title "Press count"');
    expect(tasks.get("meter")?.shortTitle).toBe("Press count");
    await tool("spawn_crewmate").run({
      title: "Name the meter's unit in its label",
      short_title: "Meter unit",
      goal: "The meter's label names its unit.",
      user_words: "the meter's label should say its unit",
    } as never);
    const spawned = tasks.list().find((row) => row.title === "Name the meter's unit in its label");
    expect(spawned?.shortTitle).toBe("Meter unit");
  });

  it("reaches the follow-up through the crewmate's tool as it names it, short_title", async () => {
    const h = await working();
    const tool = bindTool(fileFollowupToolFor(), h.specs.at(-1) as CrewmateSpec);
    await tool.run({
      title: "Name the meter's unit in its label",
      short_title: "Meter unit",
      goal: "The meter's label names its unit.",
      why: "The label shows a bare number.",
    });
    const filed = h.tasks.list().find((row) => row.title === "Name the meter's unit in its label");
    expect(filed?.shortTitle).toBe("Meter unit");
  });

  it("files a plan part with the short title its plan card declared, and refuses one past its room", async () => {
    const part = (id: string, shortTitle?: string) => ({
      id,
      title: `Build the ${id} part`,
      ...(shortTitle ? { short_title: shortTitle } : {}),
      goal: `Build the ${id} part of the crew labels.`,
      kind: "implement",
      needs: [],
    });
    const h = await plannerWithPlanCard({
      parts: [part("short-title", "Short title"), part("label-choice")],
      required_actions: [],
    });
    await expect(
      h.planCard({
        id: "gemini-plan-too-long",
        parts: [part("too-long", FOUR_WORDS)],
        required_actions: [],
      }),
    ).rejects.toThrow(
      "parts[0].short_title: The short title is 4 words and 25 characters, and a short title holds at most 3 words and 24 characters",
    );
    h.supervisor.cardActions.act(h.plan.id, "build", "chrome", { answers: [] });
    await tick();
    const started = h.supervisor.startPlan(h.taskId, {});
    await tick();
    if ("refused" in started) throw new Error(started.refused);
    const filed = (id: string) =>
      h.tasks.get(started.filed.find((entry) => entry.id === id)?.task.id ?? "");
    expect(filed("short-title")?.shortTitle).toBe("Short title");
    expect(filed("label-choice")?.shortTitle).toBeNull();
  });

  it("follows start_plan's changes: replaced, dropped with a new title, kept with the same title, refused on a step", async () => {
    const part = (id: string, shortTitle: string) => ({
      id,
      title: `Build the ${id} part`,
      short_title: shortTitle,
      goal: `Build the ${id} part of the crew labels.`,
      kind: "implement",
      needs: [],
    });
    const h = await plannerWithPlanCard({
      parts: [
        part("record", "Short title"),
        part("setting", "Label choice"),
        part("docs", "Label docs"),
      ],
      required_actions: [GOOGLE_REQUEST],
    });
    h.supervisor.cardActions.act(h.plan.id, "build", "chrome", { answers: [] });
    await tick();
    const refused = h.supervisor.startPlan(h.taskId, {
      changes: [{ id: GOOGLE_REQUEST.id, short_title: "Google ask" }],
    });
    expect(refused).toEqual({
      refused: `changes may only drop or include step ${GOOGLE_REQUEST.id}, or replace its outside event.`,
    });
    const started = h.supervisor.startPlan(h.taskId, {
      changes: [
        { id: "record", short_title: "Record field" },
        { id: "setting", title: "Let a person choose crew labels" },
        { id: "docs", title: "Build the docs part" },
      ],
    });
    await tick();
    if ("refused" in started) throw new Error(started.refused);
    const filed = (id: string) =>
      h.tasks.get(started.filed.find((entry) => entry.id === id)?.task.id ?? "");
    expect(filed("record")?.shortTitle).toBe("Record field");
    expect(filed("setting")).toMatchObject({
      title: "Let a person choose crew labels",
      shortTitle: null,
    });
    expect(filed("docs")?.shortTitle).toBe("Label docs");
  });
});

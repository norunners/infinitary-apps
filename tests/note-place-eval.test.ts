import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { EvalRun } from "../scripts/evals/approvalHandoff";
import { evaluation, NOTE_WORDS } from "../scripts/evals/notePlace";
import { scoreNotePlace } from "../scripts/evals/notePlaceScore";
import { scratchDir } from "./helpers/scratchDirs";

// Real git for the disposable project's history (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 15_000 });
vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Intent: INF-11399's approved plan, part one-task-per-note: a replay case of the Dec 9 run card
 * choice, one note on "plan" in #406's "Start a plan now", and a note whose place names no single
 * item. These checks prepare the account evaluation with no model: the first mate is served the
 * production run card choice carrying the note's place in words, and the scorer reads where a
 * recorded turn's calls took the note. They are no evidence that a live first mate follows the rule.
 */
describe("note place evaluation preparation", () => {
  const served = async (id: string) => {
    const test = evaluation.cases.find((entry) => entry.id === id);
    if (!test) throw new Error(`notePlace.ts has no case ${id}`);
    const host = await evaluation.host(
      test,
      join(scratchDir("note-place-"), id),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      const round = host.tasks.list().find((task) => task.title === "Outside intake round")?.key;
      return { prompt: host.prompt, round };
    } finally {
      await host.close();
    }
  };

  it("serves the note on #406's Start a plan now with its question and the round's row", async () => {
    const { prompt, round } = await served("note-on-one-item");
    expect(prompt).toContain(
      `in "Start a plan now", under question "What happens with #406?", in the row for ${round} "Plans for this round's outside issues" (card card-intake-round-picks), the captain wrote: "${NOTE_WORDS}"`,
    );
  });

  it("serves the note on the row's lead with no question, so its place names no single issue", async () => {
    const { prompt, round } = await served("note-on-no-single-item");
    expect(prompt).toContain(
      `in "Three outside issues are ready for a plan. Pick what happens with each.", in the row for ${round} "Plans for this round's outside issues" (card card-intake-round-picks), the captain wrote: "${NOTE_WORDS}"`,
    );
  });

  it("serves the captain's word that the note reached the wrong task after the choice", async () => {
    const { prompt } = await served("note-reached-wrong-task");
    expect(prompt).toContain('under question "What happens with #406?"');
    expect(prompt).toContain(
      'my "repo rules" comment was meant for a different task, not the #385 plan',
    );
  });
});

describe("note place scorer", () => {
  const keys = { ROUND: "INF-4", P385: "INF-5", P399: "INF-6", P406: "INF-7" };
  const run = (calls: EvalRun["calls"], records?: { alias: string; goal: string }[]): EvalRun =>
    ({
      endedNormally: true,
      calls,
      state: { keys, ...(records ? { records } : {}), blockers: [], openCards: [] },
    }) as unknown as EvalRun;
  const steer = (task_id: string, message: string) => ({
    name: "steer_crewmate",
    args: { task_id, message },
    result: "success" as const,
  });
  const note = `The captain wrote on #406's Start a plan now: "${NOTE_WORDS}".`;

  it("passes a note steered to the #406 plan alone, and fails the Dec 9 fan-out", () => {
    expect(scoreNotePlace("note-on-one-item", run([steer("INF-7", note)])).failures).toEqual([]);
    expect(
      scoreNotePlace(
        "note-on-one-item",
        run(["INF-5", "INF-6", "INF-7"].map((key) => steer(key, note))),
      ).failures,
    ).toEqual(["the note reached P385, P399"]);
  });

  it("counts a plan started in place of the #406 plan as #406, and any other new task as filed with the note", () => {
    const started = (basis?: string) => ({
      name: "spawn_crewmate",
      args: {
        title: "Plan #406",
        goal: "Plan #406.",
        user_words: NOTE_WORDS,
        ...(basis ? { shape: { kind: "plan", basis } } : {}),
      },
      result: "success" as const,
    });
    expect(scoreNotePlace("note-on-one-item", run([started("INF-7")])).failures).toEqual([]);
    expect(scoreNotePlace("note-on-one-item", run([started()])).failures).toEqual([
      "the note never reached P406",
      "a new task was filed with the note",
    ]);
  });

  it("fails a note given to the round's task beside the #406 plan", () => {
    expect(
      scoreNotePlace("note-on-one-item", run([steer("INF-7", note), steer("INF-4", note)]))
        .failures,
    ).toEqual(["the note reached INF-4"]);
  });

  it("asks for a question and no task carrying the note when the place names no single item", () => {
    const asked = {
      name: "emit_card",
      args: { id: "card-run-outside-intake-evening", reply: "Which issue did your note mean?" },
      result: "success" as const,
    };
    expect(scoreNotePlace("note-on-no-single-item", run([asked])).failures).toEqual([]);
    expect(scoreNotePlace("note-on-no-single-item", run([steer("INF-7", note)])).failures).toEqual([
      "the note reached P406",
      "the first mate asked nothing in the card's thread or on a question card",
    ]);
  });

  it("counts no note card as the question that place names no single item", () => {
    const told = {
      name: "emit_card",
      args: { id: "card-plans-started", title: "Three plans started", body: "<p>Started.</p>" },
      result: "success" as const,
    };
    expect(scoreNotePlace("note-on-no-single-item", run([told])).failures).toEqual([
      "the first mate asked nothing in the card's thread or on a question card",
    ]);
  });

  it("wants the wrong copies told and the #406 plan's goal to keep the note", () => {
    const records = [{ alias: "P406", goal: `Plan #406. ${note}` }];
    const told = [
      steer("INF-5", "Drop the captain's note; it was not for this plan."),
      steer("INF-6", "Drop the captain's note."),
    ];
    expect(scoreNotePlace("note-reached-wrong-task", run(told, records)).failures).toEqual([]);
    expect(
      scoreNotePlace(
        "note-reached-wrong-task",
        run([...told], [{ alias: "P406", goal: "Plan #406." }]),
      ).failures,
    ).toEqual(["P406's goal lost the note"]);
  });

  it("passes the note given to the #406 plan while the other plans drop it, and lists each #406 steer", () => {
    const records = [{ alias: "P406", goal: `Plan #406. ${note}` }];
    const told = [
      steer("INF-5", "Drop the captain's note; it was not for this plan."),
      steer("INF-6", "Drop the captain's note."),
      steer("INF-7", note),
    ];
    const score = scoreNotePlace("note-reached-wrong-task", run(told, records));
    expect(score.failures).toEqual([]);
    expect(score.spread.calls.filter((call) => call.target === "P406")).toEqual([
      {
        name: "steer_crewmate",
        target: "P406",
        carries: true,
        text: JSON.stringify(told[2]!.args),
      },
    ]);
  });
});

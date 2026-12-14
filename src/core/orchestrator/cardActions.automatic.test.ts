/**
 * The app's own choice on a crewmate's decision card under the Decision
 * cards setting (docs/fleet.md, "Decision cards"). The captain's words on
 * the approved plan: "it should be a user choice per project or repo, so it
 * doesn't apply to everyone" and "make sure this can be overriden at task
 * level"; and on its merge card: "the 2nd option should be named
 * “recommend defaults” (and make behavior reflect that as well)" and "let’s
 * use “decide automatically” as the 3rd". Each case raises a card through a
 * crewmate's turn and reads the record, the stage, the card's draft and what
 * the crewmate heard.
 */

import type { DecisionCards } from "@shared/decisionCards";
import * as m from "@shared/i18n/messages.generated";
import { pastCardEndingWords } from "@shared/pastCard";
import { describe, expect, it, vi } from "vitest";
import {
  askedOn,
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  reviewTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import { bindTool } from "../session/tools";
import { seedProject } from "../workspace/seedProject";
import { automaticChoiceNoteId } from "./automaticChoice";
import type { CrewmateSpec } from "./crewSession";

fakeCrewTimersEachTest();

const PLAN_BODY = `<p>Two ways to store the meter readings.</p>
<fieldset data-inf-options-only><legend>Where readings live</legend>
<input type="radio" name="store" id="store-sqlite" value="sqlite" required data-inf-recommended><label for="store-sqlite">SQLite file</label>
<input type="radio" name="store" id="store-json" value="json" required><label for="store-json">JSON files</label>
</fieldset>`;

/** The same question, revised to recommend JSON files instead. */
const JSON_BODY = PLAN_BODY.replace(" data-inf-recommended>", ">").replace(
  'value="json" required>',
  'value="json" required data-inf-recommended>',
);
/** The same question, revised to recommend nothing. */
const UNRECOMMENDED_BODY = PLAN_BODY.replace(" data-inf-recommended>", ">");

type Raised = {
  project: DecisionCards | undefined;
  task?: DecisionCards | null;
  body?: string;
  actions?: { id: string; label: string; default?: boolean; effect?: unknown }[];
};

async function raised(given: Raised) {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate);
  seedProject(h.db, {
    id: "meter",
    name: "meter",
    path: scratchDir("infinitary-meter-"),
    origin: "https://github.com/meter-co/meter.git",
    delivery: "direct-pr",
  });
  if (given.project) h.repos.configure("meter", { decisionCards: given.project });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Store the meter readings",
    intent: intentOf("store the meter readings"),
    repoId: "meter",
  });
  await tick();
  if (given.task !== undefined)
    h.tasks.updateFields(taskId, { policies: { decisionCards: given.task } }, "firstmate");
  const before = crewmate.promptCalls.length;
  await h.specs[0]?.onCard?.({
    id: "readings-store",
    title: "Pick the readings store",
    body: given.body ?? PLAN_BODY,
    actions: (given.actions ?? [
      { id: "build", label: "Build it", default: true },
      { id: "not-now", label: "Not now", declines: true },
    ]) as never,
  });
  await endTurn(crewmate, taskId, "The store question is up.");
  await tick();
  const card = h.supervisor.cards.snapshot().find((entry) => entry.taskId === taskId);
  const heard = crewmate.promptCalls.slice(before);
  return { ...h, crewmate, taskId, card, heard };
}

/** The crewmate's next turn, on the first mate's word, revises its card with `body`. */
async function revised(h: Awaited<ReturnType<typeof raised>>, body: string) {
  await h.supervisor.steer.steerCrewmate(h.taskId, "Revise the store question.", "firstmate");
  await tick();
  await h.specs[0]?.onCard?.({
    id: "readings-store",
    title: "Pick the readings store",
    body,
    actions: [
      { id: "build", label: "Build it", default: true },
      { id: "not-now", label: "Not now", declines: true },
    ] as never,
  });
  await endTurn(h.crewmate, h.taskId, "The store question is revised.");
  await tick();
}

function draftOf(h: Awaited<ReturnType<typeof raised>>) {
  return h.cardDrafts.read().find((draft) => draft.cardId === h.card?.id)?.answers ?? [];
}

describe("a crewmate's decision card under the Decision cards setting", () => {
  it("waits for the captain in a project left on Ask me, the default", async () => {
    const h = await raised({ project: undefined });
    expect(h.card?.title).toBe("Pick the readings store");
    expect(h.supervisor.cards.snapshot().map((card) => card.id)).not.toContain(
      automaticChoiceNoteId(h.card?.id ?? ""),
    );
    expect(draftOf(h)).toEqual([]);
  });

  it("chooses the default action and the recommended answer in a project set to Decide automatically, as the app, and shows a note", async () => {
    const h = await raised({ project: "choose" });
    const shown = h.supervisor.cards.snapshot().filter((card) => card.taskId === h.taskId);
    // The decision is gone; the only card left is the app's note saying what it chose.
    expect(shown.map((card) => card.title)).toEqual([
      m.cardChosenAutomaticallyTitle({ title: "Pick the readings store" }),
    ]);
    const note = shown[0];
    expect(note?.actions).toEqual([]);
    expect(note?.body).toContain("Build it");
    expect(note?.body).toContain("Where readings live");
    expect(note?.body).toContain("SQLite file");
    const decisionId = note?.id.replace(/-chosen$/, "") ?? "";
    const past = h.supervisor.cards.past(decisionId);
    expect(past?.ending).toMatchObject({ how: "chose", by: "host", label: "Build it" });
    expect(past && pastCardEndingWords(past)).toBe(
      m.pastEndingChosenAutomatically({ label: "Build it" }),
    );
    const words = h.heard.join("\n");
    expect(words).toContain('the app chose "Build it" (build) automatically');
    expect(words).toContain("the user did not pick it");
    expect(words).toContain("sqlite");
  });

  // The plan's rule that anything carrying a consent waits for the captain in every setting:
  // knowledge retire_many stands on the task's closing resolution (docs/knowledge.md,
  // "Retiring an entry"), which `closingResolutionOf` reads without the app's choice.
  it("never serves the app's choice as the captain's closing resolution, which retire_many's approval reads", async () => {
    const h = await raised({ project: "choose" });
    const decisionId = h.supervisor.cards
      .snapshot()
      .find((card) => card.taskId === h.taskId)
      ?.id.replace(/-chosen$/, "");
    expect(h.supervisor.cards.newestResolutionForTask(h.taskId)).toBeUndefined();
    expect(h.supervisor.cards.newestResolutionForTask(h.taskId, decisionId)).toBeUndefined();
    expect(h.supervisor.cards.newestResolutionForTask(h.taskId, decisionId, true)).toMatchObject({
      action: "build",
      by: "host",
    });
  });

  it("leaves the card for the captain with its recommended answer picked in a project set to Recommend defaults", async () => {
    const h = await raised({ project: "recommend" });
    expect(
      h.supervisor.cards
        .snapshot()
        .filter((card) => card.taskId === h.taskId)
        .map((card) => card.title),
    ).toEqual(["Pick the readings store"]);
    // The pick sits in the card's draft, as a window's pick would, so one press of Build it sends it.
    expect(draftOf(h)).toEqual([
      { name: "store", values: ["sqlite"], labels: ["SQLite file"], changed: false },
    ]);
    expect(h.supervisor.cards.newestResolutionForTask(h.taskId, undefined, true)).toBeUndefined();
    expect(h.heard.join("\n")).not.toContain("automatically");
  });

  it("moves an untouched recommended pick to a revised card's newest recommendation, and keeps the captain's own pick", async () => {
    // The captain's choice on the review: "Re-pick the newest recommendation where you have not touched the pick".
    const untouched = await raised({ project: "recommend" });
    await revised(untouched, JSON_BODY);
    expect(draftOf(untouched)).toEqual([
      { name: "store", values: ["json"], labels: ["JSON files"], changed: false },
    ]);
    await revised(untouched, UNRECOMMENDED_BODY);
    expect(draftOf(untouched)).toEqual([{ name: "store", values: [], changed: false }]);
    await revised(untouched, PLAN_BODY);
    expect(draftOf(untouched)).toEqual([
      { name: "store", values: ["sqlite"], labels: ["SQLite file"], changed: false },
    ]);

    const touched = await raised({ project: "recommend" });
    const held = touched.cardDrafts.read().find((draft) => draft.cardId === touched.card?.id);
    const mine = { name: "store", values: ["json"], labels: ["JSON files"], changed: true };
    touched.cardDrafts.change(touched.card?.id ?? "", {
      since: held?.revision ?? 0,
      ...(held?.lifecycle ? { lifecycle: held.lifecycle } : {}),
      answers: [mine],
    });
    await revised(touched, UNRECOMMENDED_BODY);
    expect(draftOf(touched)).toEqual([mine]);
  });

  it("moves an untouched recommended pick when the card comes back after the captain's reply", async () => {
    const h = await raised({ project: "recommend" });
    h.supervisor.cardActions.replyToCard(h.card?.id ?? "", "Would JSON files be simpler?");
    await tick();
    await h.specs[0]?.onCard?.({
      id: "readings-store",
      title: "Pick the readings store",
      body: JSON_BODY,
      actions: [
        { id: "build", label: "Build it", default: true },
        { id: "not-now", label: "Not now", declines: true },
      ] as never,
      reply: "JSON files are simpler here, so the card now recommends them.",
      answersMessage: askedOn(h.supervisor, h.card?.id ?? ""),
    });
    await endTurn(h.crewmate, h.taskId, "JSON files are simpler here.");
    await tick();
    expect(h.supervisor.cards.shown(h.card?.id ?? "")?.body).toBe(JSON_BODY);
    expect(draftOf(h)).toEqual([
      { name: "store", values: ["json"], labels: ["JSON files"], changed: false },
    ]);
  });

  it("follows the task's own setting over its project's, both ways", async () => {
    const asks = await raised({ project: "choose", task: "ask" });
    expect(asks.card?.title).toBe("Pick the readings store");
    const chooses = await raised({ project: undefined, task: "choose" });
    expect(chooses.card?.title).toBe(
      m.cardChosenAutomaticallyTitle({ title: "Pick the readings store" }),
    );
    expect(chooses.heard.join("\n")).toContain("under this task's Decision cards setting");
  });

  it("leaves a card that carries an effect for the captain", async () => {
    const h = await raised({
      project: "choose",
      body: "<p>The fix is ready.</p>",
      actions: [
        {
          id: "open",
          label: "Open settings",
          default: true,
          effect: { kind: "open", target: "settings" },
        },
        { id: "not-now", label: "Not now" },
      ],
    });
    expect(h.card?.title).toBe("Pick the readings store");
  });

  it("leaves a card whose required question recommends nothing for the captain", async () => {
    const h = await raised({
      project: "choose",
      body: PLAN_BODY.replace(" data-inf-recommended", ""),
    });
    expect(h.card?.title).toBe("Pick the readings store");
  });

  // The captain's answer on the plan: "Yes: Approve and build is taken too". A planner is an
  // answer task, so the choice closes it; its parts still start from the answers the app took.
  it("approves a planner's plan with its recommended answers, closes the planner, keeps the note and files the parts those answers pick", async () => {
    const crewmate = fakeCrewmate();
    const h = setup(crewmate, {
      classifier: {
        classify: async () =>
          ({ kind: "research", source: "classifier:test", version: "kc1" }) as const,
      },
    });
    seedProject(h.db, {
      id: "meter",
      name: "meter",
      path: scratchDir("infinitary-meter-"),
      origin: "https://github.com/meter-co/meter.git",
      delivery: "direct-pr",
    });
    h.repos.configure("meter", { decisionCards: "choose" });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Plan the readings export",
      intent: { ...intentOf("plan the readings export"), constraints: [{ kind: "read-only" }] },
      repoId: "meter",
    });
    await tick();
    const emitCard = bindTool(EMIT_CARD_TOOL, h.specs.at(-1) as CrewmateSpec);
    await emitCard.run({
      id: "export-plan",
      title: "Export the readings in two parts",
      body: `<p>Part 1 adds the export. Part 2 shows it.</p>
<fieldset><legend>Where the export shows</legend>
<label><input type="radio" name="show" value="chart" required> As a chart</label>
<label><input type="radio" name="show" value="table" required data-inf-recommended> As a table</label>
<label><input type="radio" name="show" value="other" data-inf-write-in> Something else</label>
</fieldset>`,
      actions: [
        { id: "abandon", label: "Abandon", declines: true },
        { id: "build", label: "Approve and build", default: true },
      ],
      parts: [
        {
          id: "export",
          title: "Add the readings export",
          kind: "implement",
          goal: "Export the readings.",
          needs: [],
        },
        {
          id: "chart",
          title: "Chart the export",
          kind: "implement",
          goal: "Draw the export as a chart.",
          when: { question: "show", values: ["chart"] },
          needs: [{ on: "export" }],
        },
        {
          id: "table",
          title: "Tabulate the export",
          kind: "implement",
          goal: "Show the export as a table.",
          when: { question: "show", values: ["table"] },
          review: "It changes what every reading page shows.",
          needs: [{ on: "export" }],
        },
      ],
    } as never);
    await endTurn(crewmate, taskId, "The plan is up.");
    await tick();

    expect(h.tasks.get(taskId)?.status).toBe("done");
    const shown = h.supervisor.cards.snapshot().filter((card) => card.taskId === taskId);
    expect(shown.map((card) => card.title)).toEqual([
      m.cardChosenAutomaticallyTitle({ title: "Export the readings in two parts" }),
    ]);
    expect(shown[0]?.body).toContain("As a table");

    const started = h.supervisor.startPlan(taskId);
    if ("refused" in started) throw new Error(started.refused);
    expect(started.filed.map((entry) => entry.id)).toEqual(["export", "table"]);
    const filed = (title: string) => h.tasks.list().find((row) => row.title === title);
    expect(filed("Chart the export")).toBeUndefined();
    // The app's choice is no click of the captain's, so no part says "You chose" (INF-9788 finding 1).
    expect(h.tasks.capture.originAbout(filed("Add the readings export")?.id ?? "")?.kind).not.toBe(
      "chose",
    );
    expect(
      h.tasks.policiesOf(h.tasks.get(filed("Tabulate the export")?.id ?? ""))?.rigor.value,
    ).toBe("reviewed");
  });

  // "make sure this can be overriden at task level": a reviewer's finding card asks about the
  // builder's work, so the builder's own Ask me keeps it for the captain in a choosing project.
  it("leaves a reviewer's finding card for the captain when the reviewed task is set to Ask me in a choosing project", async () => {
    const builder = fakeCrewmate();
    const reviewer = fakeCrewmate();
    const h = setup(builder, { crewmates: [reviewer] });
    seedProject(h.db, {
      id: "meter",
      name: "meter",
      path: scratchDir("infinitary-meter-"),
      origin: "https://github.com/meter-co/meter.git",
      delivery: "direct-pr",
    });
    h.repos.configure("meter", { decisionCards: "choose" });
    const { taskId: builderId } = await h.supervisor.intake.commission({
      title: "Fix the meter test",
      intent: intentOf("make the meter test stop flaking"),
      repoId: "meter",
      shape: { rigor_ask: "reviewed" },
    });
    await tick();
    h.tasks.updateFields(builderId, { policies: { decisionCards: "ask" } }, "firstmate");
    await reportTurn(
      builder,
      builderId,
      "Intent: the meter test passes. What changed: it awaits the flush. Verified: pnpm test. Risk: low. Not done: nothing.",
    );
    vi.mocked(h.workspace.branchHead).mockResolvedValue("0123456789abcdef0123456789abcdef01234567");
    const { taskId: reviewId } = await h.supervisor.intake.commission({
      title: "Review the meter fix",
      intent: intentOf("make the meter test stop flaking"),
      repoId: "meter",
      shape: { review_of: builderId },
    });
    await tick();
    await reviewTurn(h, reviewer, 1, reviewId, "One finding.", {
      code: "findings",
      findings: [
        {
          id: "F1",
          severity: "warning",
          file: "src/meter.ts",
          line: 40,
          text: "the copy says Later",
          action: "ask-user",
        },
      ],
      risk: { level: "low", why: "one line of copy." },
    });
    (h.specs[1] as CrewmateSpec).onCard?.({
      id: "review-meter",
      title: "Review of the meter fix",
      body: "<p>Keep the Later copy?</p>",
      actions: [
        { id: "keep", label: "Keep the copy", default: true },
        { id: "change", label: "Change it" },
      ],
    });
    await reportTurn(reviewer, reviewId, "The card is up.");
    const titles = h.supervisor.cards.snapshot().map((card) => card.title);
    expect(titles).toContain("Review of the meter fix");
    expect(titles).not.toContain(
      m.cardChosenAutomaticallyTitle({ title: "Review of the meter fix" }),
    );
  });
});

import type { PlanChain, PlanPart } from "@shared/planParts";
import { describe, expect, it } from "vitest";
import { tmpUserData } from "../../../tests/helpers/migrations";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { carefulFromAnswers } from "../tasks/planChain";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { addCardWriterColumns } from "./cardMigrations";
import { CardStore } from "./cardStore";
import { openDatabase, PLAN_CHAIN_TICKS_VERSION } from "./db";

/**
 * INF-8230's answer: plan chains saved before the careful review ticks take
 * the tick reading once, so the two readings that came before them can go
 * and a saved card still files the parts its captain chose for careful
 * review. The rows are what alphas 88 to 98 saved: a plan card's chain with
 * no `rowTicks`, its body's own careful checkbox list, and a part offering
 * careful review as an option of its question (`when.careful`).
 */
const GUARD: PlanPart = {
  id: "guard",
  title: "Add the sign-in guard",
  goal: "Never offer a sign-in Google has not verified.",
  needs: [],
};
const PRIVACY: PlanPart = {
  id: "privacy-page",
  title: "Publish the privacy page",
  goal: "Publish the app's privacy page, which Google's verification request names.",
  needs: [],
};
const PHONE: PlanPart = {
  id: "phone",
  title: "Show the chain on the phone",
  goal: "The phone draws the chain.",
  when: { question: "build-phone", values: ["build", "build-careful"], careful: ["build-careful"] },
  needs: [{ on: "guard", moment: "approved" }],
};
const CAREFUL_LIST =
  '<fieldset data-inf-options-only><legend>Careful review</legend><label><input type="checkbox" name="review" value="guard"> The guard</label><label><input type="checkbox" name="review" value="privacy-page"> The page</label></fieldset>';
const PHONE_QUESTION =
  '<fieldset><legend>The phone</legend><label><input type="radio" name="build-phone" value="build"> Build it</label><label><input type="radio" name="build-phone" value="build-careful"> Build it with a careful review</label></fieldset>';

function savedProfile() {
  const dir = tmpUserData();
  const older = openDatabase(dir, PLAN_CHAIN_TICKS_VERSION - 1);
  addCardWriterColumns(older);
  const tasks = new TaskService({ db: older, now: () => 1_000 });
  const cards = new CardStore(older);
  const plan = (id: string, chain: PlanChain, body: string) => {
    seedTask(tasks, { id, title: "Plan the Gemini sign-in", status: "idle" });
    cards.upsert({
      id: `${id}-card`,
      taskId: id,
      title: "Build the Gemini sign-in in parts",
      author: "crewmate",
      meta: "crewmate",
      priority: 30,
      createdAt: 1,
      status: "ready",
      body: `<p>Part 1 adds the guard.</p>${body}`,
      actions: [
        { id: "defer", label: "Save and defer" },
        { id: "build", label: "Approve and build", default: true },
      ],
    });
    seedDelivery(tasks, id, {
      requiredActionOffer: { cardId: `${id}-card`, offerId: `${id}-offer`, actions: [], chain },
    });
  };
  return { dir, older, tasks, cards, plan };
}

function reopened(dir: string) {
  const db = openDatabase(dir);
  const tasks = new TaskService({ db, now: () => 2_000 });
  const cards = new CardStore(db);
  const chain = (id: string) => tasks.get(id)?.delivery?.requiredActionOffer?.chain;
  const answers = (id: string) => cards.resolutionOf(`${id}-card`)?.answers ?? [];
  const card = (id: string) =>
    db
      .prepare("SELECT body, resolved_at, chosen_action FROM cards WHERE id = ?")
      .get(`${id}-card`) as { body: string; resolved_at: number | null; chosen_action: string };
  const backfill = () =>
    db.prepare("SELECT source, row_id FROM plan_chain_tick_backfill ORDER BY source, row_id").all();
  return { db, tasks, cards, chain, answers, card, backfill };
}

describe("plan chains saved before the careful review ticks (INF-8230)", () => {
  it("writes an answered card's careful reading as the ticks' answer, so its careful parts still read", () => {
    const saved = savedProfile();
    saved.plan(
      "answered",
      { parts: [GUARD, PRIVACY, PHONE], stepNeeds: {} },
      CAREFUL_LIST + PHONE_QUESTION,
    );
    saved.cards.resolve("answered-card", "build", [
      { name: "review", values: ["guard"], changed: true },
      { name: "build-phone", values: ["build-careful"], changed: true },
    ]);
    saved.plan("cleared", { parts: [GUARD, PRIVACY], stepNeeds: {} }, CAREFUL_LIST);
    saved.cards.resolve("cleared-card", "build", [{ name: "review", values: [], changed: false }]);
    saved.older.close();

    const after = reopened(saved.dir);
    const chain = after.chain("answered");
    expect(chain?.rowTicks).toBe(true);
    expect(after.answers("answered")).toEqual([
      { name: "review", values: ["guard"], changed: true },
      { name: "build-phone", values: ["build-careful"], changed: true },
      { name: "careful", values: ["guard", "phone"], changed: true },
    ]);
    expect(
      carefulFromAnswers(chain ?? { parts: [], stepNeeds: {} }, after.answers("answered")),
    ).toEqual(["guard", "phone"]);
    // A card whose answers chose no careful part reads none without ticks, so it stays as saved.
    expect(after.chain("cleared")?.rowTicks).toBeUndefined();
    expect(after.answers("cleared")).toEqual([{ name: "review", values: [], changed: false }]);
    expect(after.backfill()).toEqual([
      { source: "answers_json", row_id: "answered-card" },
      { source: "required_action_offer_json", row_id: "answered" },
    ]);
  });

  it("moves a part's condition named as the ticks are aside, its answer with it", () => {
    const saved = savedProfile();
    const BUILD = { ...GUARD, when: { question: "careful", values: ["build"] } };
    saved.plan("gated", { parts: [BUILD, PRIVACY], stepNeeds: {} }, "");
    saved.cards.resolve("gated-card", "build", [
      { name: "careful", values: ["build"], changed: true },
      { name: "first", values: ["privacy-page"], changed: true },
    ]);
    saved.older.close();

    const after = reopened(saved.dir);
    expect(after.chain("gated")?.parts[0]?.when).toEqual({
      question: "careful-answer",
      values: ["build"],
    });
    expect(after.answers("gated")).toEqual([
      { name: "careful-answer", values: ["build"], changed: true },
      { name: "first", values: ["privacy-page"], changed: true },
      { name: "careful", values: ["privacy-page"], changed: true },
    ]);
  });

  it("renames an open card's own careful list to the ticks' answer, so the captain's later ticks read", () => {
    const saved = savedProfile();
    saved.plan("open", { parts: [GUARD, PRIVACY], stepNeeds: {} }, CAREFUL_LIST);
    saved.older.close();

    const after = reopened(saved.dir);
    const chain = after.chain("open");
    expect(chain?.rowTicks).toBe(true);
    const { body, resolved_at } = after.card("open");
    expect(resolved_at).toBeNull();
    expect(body).toBe(
      `<p>Part 1 adds the guard.</p>${CAREFUL_LIST.replaceAll('name="review"', 'name="careful"')}`,
    );
    expect(
      carefulFromAnswers(chain ?? { parts: [], stepNeeds: {} }, [
        { name: "careful", values: ["privacy-page"], changed: true },
      ]),
    ).toEqual(["privacy-page"]);
    expect(after.backfill()).toEqual([
      { source: "body", row_id: "open-card" },
      { source: "required_action_offer_json", row_id: "open" },
    ]);
  });

  it("retires an open card that offers careful review as an option of a part's question, saying why on its task", () => {
    const saved = savedProfile();
    saved.plan("option", { parts: [GUARD, PHONE], stepNeeds: {} }, PHONE_QUESTION);
    saved.older.close();

    const after = reopened(saved.dir);
    const { resolved_at, chosen_action } = after.card("option");
    expect(resolved_at).not.toBeNull();
    expect(chosen_action).toBe("obsolete");
    expect(after.chain("option")?.rowTicks).toBeUndefined();
    const lines = after.db
      .prepare("SELECT actor, kind, text FROM task_events WHERE task_id = ? AND kind = 'status'")
      .all("option") as { actor: string; kind: string; text: string }[];
    expect(lines).toContainEqual({
      actor: "host",
      kind: "status",
      text: "the plan card offered careful review as an option of a question, which the app no longer reads; it was retired so the plan can be asked again with a careful review tick on each part's row",
    });
  });

  it("leaves a filed chain, a ticked chain, a plan of one part and a card with nothing to rename as they were", () => {
    const saved = savedProfile();
    saved.plan(
      "filed",
      {
        parts: [GUARD, PRIVACY],
        stepNeeds: {},
        filed: {
          at: 1,
          tasks: { guard: "t1", "privacy-page": "t2" },
          changes: [],
          parts: [GUARD, PRIVACY],
        },
      },
      CAREFUL_LIST,
    );
    saved.plan("ticked", { parts: [GUARD, PRIVACY], stepNeeds: {}, rowTicks: true }, CAREFUL_LIST);
    saved.plan(
      "single",
      { parts: [GUARD], stepNeeds: {} },
      '<label><input type="checkbox" name="review" value="guard"> The guard</label>',
    );
    // A part's condition named as the ticks are, on a card with no careful list, reads as before.
    saved.plan(
      "gated",
      {
        parts: [{ ...GUARD, when: { question: "careful", values: ["build"] } }, PRIVACY],
        stepNeeds: {},
      },
      '<label><input type="radio" name="careful" value="build"> Build the guard</label>',
    );
    saved.older.close();

    const after = reopened(saved.dir);
    expect(after.chain("filed")?.rowTicks).toBeUndefined();
    expect(after.card("filed").body).toContain('name="review"');
    expect(after.chain("ticked")?.rowTicks).toBe(true);
    expect(after.chain("single")?.rowTicks).toBeUndefined();
    expect(after.card("single").resolved_at).toBeNull();
    expect(after.card("gated").resolved_at).toBeNull();
    expect(after.chain("gated")?.rowTicks).toBeUndefined();
    expect(after.backfill()).toEqual([]);
  });
});

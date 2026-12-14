import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { seedRepo } from "./githubStub";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { regionShot } from "./pictures";
import { seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import {
  PLAN_CRITIQUE_APPROVE,
  PLAN_CRITIQUE_CARD_TITLE,
  PLAN_CRITIQUE_CRITIC_REPORT,
  PLAN_CRITIQUE_FOLD,
  PLAN_CRITIQUE_MARKER,
  planCritique,
} from "./scenarios/planCritique";
import { cardReply, shownCard, shownEntry } from "./stack";
import { pressWindowKey } from "./windowKeys";

/**
 * Critique on a plan card (#426's plan, part critique-button;
 * docs/delivery-rigor.md, "Critiquing a plan"): a ready plan card offers
 * Critique left of its default, so ⌘2 presses it; the press closes and
 * approves nothing and starts a critic, whose typed verdict reaches the
 * planner once; the planner revises the same card, and its Critique line
 * says the critique read an earlier version and offers Critique again.
 *
 * Real: the app, the card, its footer and keys, the press, the critique's
 * start, routing and record, the verdict's intake and the planner's wake.
 * Stand-ins: the models (the mock provider): a scripted critic and planner
 * prove the host's side only; how a real critic reads a plan is scored by
 * the eval under `tests/plan-critique-eval/`.
 *
 * Pictures land in SHOT_DIR when it is set.
 */

const SHOTS = process.env.SHOT_DIR;
const PRESS_WORDS = "Look hard at the docs part";

test("Critique on a ready plan card starts a critique, closes nothing, and the planner revises the same card", async () => {
  const userDataDir = scratchDir("infinitary-plan-critique-");
  const repo = seedRepo(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: repo.repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: null,
    runsOn: null,
    delivery: "local-only",
    rigor: "standard",
  });
  db.close();
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [planCritique],
    userDataDir,
  });
  try {
    const { page, app } = launched;
    await resizeWindow(app, page, { width: 1200, height: 900 });
    const input = promptInput(page);
    await input.click();
    await input.fill(`${PLAN_CRITIQUE_MARKER} meterlab first paint`);
    await input.press("Enter");

    // The ready plan card offers Critique, right before its default.
    const card = shownCard(page, PLAN_CRITIQUE_CARD_TITLE);
    await expect(card).toBeVisible({ timeout: 60_000 });
    const critique = shownEntry(page).getByRole("button", {
      name: m.cardPlanCritique(),
      exact: true,
    });
    const approve = shownEntry(page).getByRole("button", { name: PLAN_CRITIQUE_APPROVE });
    await expect(critique).toBeVisible();
    const [critiqueBox, approveBox] = [await critique.boundingBox(), await approve.boundingBox()];
    expect(critiqueBox && approveBox && critiqueBox.x < approveBox.x).toBe(true);
    if (SHOTS) await regionShot(card, `${SHOTS}/after-plan-card-ready.png`);

    const taskId = await page.evaluate(async (title) => {
      const board = await window.infinitary.tasks.board();
      return board.tasks.find((task) => task.title.includes(title))?.id;
    }, "meterlab first paint");
    expect(taskId).toBeTruthy();

    // ⌘2 presses Critique, with the words in the card's reply field; the card stays up.
    await cardReply(page).field.fill(PRESS_WORDS);
    await pressWindowKey(app, "2", ["meta"]);
    await expect(card).toBeVisible();
    await expect(cardReply(page).field).toHaveValue("");

    // The critic's verdict reaches the planner once, and the planner revises the same card.
    await expect(
      cardBody(page, PLAN_CRITIQUE_CARD_TITLE).getByText(PLAN_CRITIQUE_FOLD),
    ).toBeVisible({ timeout: 60_000 });
    const line = cardBody(page, PLAN_CRITIQUE_CARD_TITLE).locator("[data-inf-plan-critique]");
    await expect(line).toContainText(
      (m.cardPlanCritiqueEarlier({ model: "" }).split(",")[1] ?? "").trim(),
    );
    await expect(
      shownEntry(page).getByRole("button", { name: m.cardPlanCritiqueAgain() }),
    ).toBeVisible();
    if (SHOTS) await regionShot(card, `${SHOTS}/after-plan-card-revised.png`);

    const detail = await page.evaluate(
      (id) => window.infinitary.tasks.detail(id),
      taskId as string,
    );
    // The press resolved nothing: the planning task is open and its card was never answered.
    expect(detail.status).not.toBe("done");
    expect(detail.events.some((event) => event.kind === "card_resolved")).toBe(false);
    const notes = detail.events.map((event) => event.text ?? "");
    expect(
      notes.some((text) =>
        text.includes("the plan's critique finished: 1 serious, 1 worth raising"),
      ),
    ).toBe(true);
    const critiqueId = await page.evaluate(async () => {
      const board = await window.infinitary.tasks.board();
      return board.tasks.find((task) => task.title.startsWith("Critique:"))?.id;
    });
    const critic = await page.evaluate(
      (id) => window.infinitary.tasks.detail(id),
      critiqueId as string,
    );
    // The critique is a review child of the planner that closed on its one verdict.
    expect(critic).toMatchObject({ status: "done", outcome: PLAN_CRITIQUE_CRITIC_REPORT });
  } finally {
    await launched.close();
  }
});

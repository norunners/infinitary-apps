import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { heroShot, windowShot } from "./pictures";
import { promptInput } from "./prompt";
import {
  STACK_NEW_CARD_ASK,
  STACK_NEW_CARD_TASK,
  STACK_NEW_CARD_TASK_ID,
  STACK_NEW_CARD_TITLE,
  STACK_PRIORITY_ASK,
  STACK_PRIORITY_TASK,
  stackTaskPriority,
} from "./scenarios/stackTaskPriority";
import { pagerAt, showCard, shownCard, stageAtRest } from "./stack";

// The captain's ask (INF-11095): "when new cards join the stack, do we use
// priority to order them?" and "within each card priority group we order by
// task priority (important first)", and the approved plan's "A new card or a
// priority change moves cards into place at once, and the card on screen
// stays shown".

type Seed = {
  readonly id: string;
  readonly task: string;
  readonly priority: number;
  readonly title: string;
  readonly decision?: true;
  /** Minutes before launch the card was raised. */
  readonly ago: number;
};

const seeds: readonly Seed[] = [
  {
    id: "settings",
    task: STACK_PRIORITY_TASK,
    priority: 3,
    title: "The settings labels are renamed",
    ago: 40,
  },
  {
    id: "release",
    task: STACK_NEW_CARD_TASK,
    priority: 0,
    title: "The release check passes again",
    ago: 30,
  },
  {
    id: "theme",
    task: "Pick the docs theme",
    priority: 2,
    title: "Which docs theme should ship?",
    decision: true,
    ago: 20,
  },
  {
    id: "onboarding",
    task: "Write the onboarding guide",
    priority: 2,
    title: "The onboarding guide draft is ready",
    ago: 10,
  },
];

const titleOf = (id: string) =>
  id === "joined" ? STACK_NEW_CARD_TITLE : (seeds.find((seed) => seed.id === id)?.title ?? id);

function seed(userDataDir: string): void {
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db, strict: true });
  const cards = new CardStore(db);
  const now = Date.now();
  for (const row of seeds) {
    const id = row.task === STACK_NEW_CARD_TASK ? STACK_NEW_CARD_TASK_ID : `task-${row.id}`;
    const task = seedTask(tasks, { id, title: row.task, status: "idle" });
    tasks.updateFields(task.id, { priority: row.priority }, "host");
    cards.upsert({
      id: `card-${row.id}`,
      title: row.title,
      body: `<p>${row.task}: ${row.title.toLowerCase()}</p>`,
      author: "crewmate",
      meta: "crewmate",
      taskId: task.id,
      // A crewmate card with buttons is 30, a note 15 (`cardPriority`, cardEmit.ts).
      priority: row.decision ? 30 : 15,
      status: "ready",
      actions: row.decision
        ? [
            { id: "slate", label: "Slate", default: true },
            { id: "paper", label: "Paper" },
          ]
        : [],
      createdAt: now - row.ago * 60_000,
    });
  }
  db.close();
}

/** A segment of the view switch beside the pager. */
const viewSwitch = (page: Page, to: "list" | "stack") =>
  page.locator(`[data-card-view-switch] [data-card-view="${to}"] button`);
const listRows = (page: Page) => page.locator("[data-card-list-resting]").getByRole("option");

/** The stack's order as the window holds it: the core's order, never re-sorted (`reconcileStack`). */
async function stackTitles(page: Page): Promise<string[]> {
  return page.evaluate(async () =>
    (await window.infinitary.cards.list()).map((card: { title: string }) => card.title),
  );
}

async function ask(page: Page, words: string): Promise<void> {
  const input = promptInput(page);
  await expect(input).toBeEnabled({ timeout: 30_000 });
  await input.click();
  await input.fill(words);
  await input.press("Enter");
}

// biome-ignore lint/correctness/noEmptyPattern: Playwright fixture signature.
test("each card priority group orders its cards by their task's priority, and a priority change or a new card re-sorts without moving the shown card", async ({}) => {
  const userDataDir = scratchDir("infinitary-stack-priority-");
  seed(userDataDir);
  const launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    scenarios: [stackTaskPriority],
  });
  // Pictures of the change, only when a task asks for them.
  const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
  try {
    const { page } = launched;
    const picture = async (name: string) => {
      if (!evidence) return;
      // The view switch fades the stack out behind the list: every motion that ends has ended.
      await page.evaluate(() =>
        Promise.all(
          document
            .getAnimations()
            .filter((motion) => motion.effect?.getComputedTiming().endTime !== Infinity)
            .map((motion) => motion.finished.catch(() => undefined)),
        ),
      );
      await windowShot(page, join(evidence, `${name}.png`));
    };
    const listed = async (name: string, order: readonly string[]) => {
      await viewSwitch(page, "list").click();
      await expect(listRows(page)).toContainText(order.map(titleOf));
      await picture(name);
      if (evidence && name === "list-order")
        await heroShot(launched.app, page, {
          region: page.locator("[data-card-list-resting]"),
          name: "cards-by-task-priority",
        });
      await viewSwitch(page, "stack").click();
    };

    await test.step("the decision leads its higher group; the notes follow by task priority, then oldest", async () => {
      await expect(shownCard(page, titleOf("theme"))).toBeVisible({ timeout: 30_000 });
      await expect
        .poll(() => stackTitles(page))
        .toEqual(["theme", "release", "onboarding", "settings"].map(titleOf));
      await listed("list-order", ["theme", "release", "onboarding", "settings"]);
      await expect(shownCard(page, titleOf("theme"))).toBeVisible();
    });

    await test.step("the low priority task's note is shown last", async () => {
      await showCard(page, titleOf("settings"));
      await expect(pagerAt(page, 4, 4)).toBeVisible();
      await stageAtRest(page);
      await picture("shown-before");
    });

    await test.step("the first mate makes its task urgent: the note moves up and stays shown", async () => {
      await ask(page, STACK_PRIORITY_ASK);
      // The window's own place first: only the task change's push moves it.
      await expect(pagerAt(page, 2, 4)).toBeVisible({ timeout: 30_000 });
      await expect
        .poll(() => stackTitles(page))
        .toEqual(["theme", "settings", "release", "onboarding"].map(titleOf));
      await expect(shownCard(page, titleOf("settings"))).toBeVisible();
      await stageAtRest(page);
      await picture("shown-after");
      await listed("list-after-change", ["theme", "settings", "release", "onboarding"]);
      await expect(shownCard(page, titleOf("settings"))).toBeVisible();
    });

    await test.step("a new first mate decision about an urgent task joins ahead of the older decision about a normal task, and the shown card stays", async () => {
      await ask(page, STACK_NEW_CARD_ASK);
      await expect
        .poll(() => stackTitles(page), { timeout: 30_000 })
        .toEqual(["joined", "theme", "settings", "release", "onboarding"].map(titleOf));
      await expect(pagerAt(page, 3, 5)).toBeVisible();
      await expect(shownCard(page, titleOf("settings"))).toBeVisible();
      await stageAtRest(page);
      await picture("shown-after-join");
      await listed("list-after-join", ["joined", "theme", "settings", "release", "onboarding"]);
      await expect(shownCard(page, titleOf("settings"))).toBeVisible();
    });
  } finally {
    await launched.close();
  }
});

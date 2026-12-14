import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import { leaveSettings } from "./handoverCards";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { shownCard } from "./stack";
import { pressWindowKey, runFromSearch } from "./windowKeys";

// Side-by-side views on wide windows (the captain's ask: "on ultra wide
// monitors ... all 3 views can show at the same time as columns? but
// keyboard control needs to be thoughtful here"), through the window's own
// keys: the list beside the card, the conversation in its place, each
// column taking the keyboard in turn and Esc going back the way it came;
// all three columns on a wider window, a maximized card over them, and the
// Appearance switch that keeps one view.

const seeds = [
  { id: "side-1", task: "Write the setup guide", title: "Approve the outline for the setup guide" },
  {
    id: "side-2",
    task: "Plan the payments work",
    title: "Which payment methods should the first release take?",
  },
  { id: "side-3", task: "Fix the rate limit on search", title: "Ship the rate limit fix today?" },
] as const;

function seed(userDataDir: string): void {
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db, strict: true });
  const cards = new CardStore(db);
  seeds.forEach((row, index) => {
    const task = seedTask(tasks, { id: `task-${row.id}`, title: row.task, status: "idle" });
    cards.upsert({
      id: row.id,
      title: row.title,
      body: `<p>${row.title}</p>`,
      author: "crewmate",
      meta: "crewmate",
      taskId: task.id,
      priority: 20,
      status: "ready",
      actions: [
        { id: "yes", label: "Approve", default: true },
        { id: "no", label: "Not now" },
      ],
      createdAt: Date.now() - (seeds.length - index) * 600_000,
    });
  });
  db.close();
}

const column = (page: Page, view: "list" | "stack" | "conversation") =>
  page.locator(`[data-view-column="${view}"]`);
/** The column that holds the keyboard, as the window's focus says. */
const focusedColumn = (page: Page) =>
  page.evaluate(
    () =>
      document.activeElement?.closest("[data-view-column]")?.getAttribute("data-view-column") ??
      null,
  );
const litViews = (page: Page) =>
  page
    .locator("[data-card-view-switch] [data-lit]")
    .evaluateAll((lit) => lit.map((segment) => segment.getAttribute("data-card-view")));
const underlined = (page: Page) =>
  page.locator("[data-card-view-switch] [data-focused]").getAttribute("data-card-view");
/** The horizontal centre of an element's box, in window px. */
const centreOf = async (page: Page, selector: string) => {
  const box = await page.locator(selector).first().boundingBox();
  return box ? Math.round(box.x + box.width / 2) : null;
};
const litRow = (page: Page) =>
  column(page, "list").locator('[role="option"][aria-selected="true"]');
/**
 * Runs the view command on that side: ⌥⌘← or ⌥⌘→ on a Mac, and from search
 * on a Ctrl system, where Ctrl+Alt and an arrow belongs to the desktop and
 * the command has no key (`views.left` in src/shared/keyboardCommands.ts).
 */
const stepView = (app: ElectronApplication, page: Page, side: "left" | "right") =>
  process.platform === "darwin"
    ? pressWindowKey(app, side === "left" ? "Left" : "Right", ["meta", "alt"])
    : runFromSearch(app, page, `views.${side}`);

// biome-ignore lint/correctness/noEmptyPattern: Playwright fixture signature.
test("a wide window walks the list, the card and the conversation as columns, and Esc goes back the way it came", async ({}) => {
  const userDataDir = scratchDir("infinitary-side-by-side-");
  seed(userDataDir);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    await expect(shownCard(page, seeds[0].title)).toBeVisible();
    // The default window holds one view.
    await expect(column(page, "list")).toHaveCount(0);

    // Two columns: the list rests beside the card.
    await resizeWindow(app, page, { width: 1920, height: 1040 });
    await expect(column(page, "list")).toBeVisible();
    await expect(column(page, "conversation")).toHaveCount(0);
    await expect.poll(() => litViews(page)).toEqual(["list", "stack"]);

    // ⌥⌘← puts the keyboard in the list; ↓ shows the lit row's card at once.
    await stepView(app, page, "left");
    await expect.poll(() => focusedColumn(page)).toBe("list");
    await expect.poll(() => underlined(page)).toBe("list");
    await page.keyboard.press("ArrowDown");
    await expect(litRow(page)).toContainText(seeds[1].title);
    await expect(shownCard(page, seeds[1].title)).toBeVisible();
    await expect(column(page, "list")).toBeVisible();

    // Enter puts the keyboard in the card's column; Esc goes back to the list.
    await page.keyboard.press("Enter");
    await expect.poll(() => focusedColumn(page)).toBe("stack");
    await expect.poll(() => underlined(page)).toBe("stack");
    await pressWindowKey(app, "Escape");
    await expect.poll(() => focusedColumn(page)).toBe("list");

    // ⌥⌘→ twice: the card, then the conversation, which swaps in for the list.
    await stepView(app, page, "right");
    await expect.poll(() => focusedColumn(page)).toBe("stack");
    await stepView(app, page, "right");
    await expect(column(page, "conversation")).toBeVisible();
    await expect(column(page, "list")).toHaveCount(0);
    await expect.poll(() => focusedColumn(page)).toBe("conversation");
    await expect.poll(() => litViews(page)).toEqual(["stack", "conversation"]);
    // The card stays where it was beside it, with the main message under it.
    await expect(shownCard(page, seeds[1].title)).toBeVisible();
    const cardCentre = await centreOf(page, '[data-view-column="stack"]');
    await expect.poll(() => centreOf(page, "[data-prompt-dock]")).toBe(cardCentre);

    // Esc in two columns closes the conversation and goes back to the card.
    await pressWindowKey(app, "Escape");
    await expect(column(page, "conversation")).toHaveCount(0);
    await expect(column(page, "list")).toBeVisible();
    await expect.poll(() => focusedColumn(page)).toBe("stack");

    // ⇧⌘U moves between the list and the card.
    await pressWindowKey(app, "U", ["meta", "shift"]);
    await expect.poll(() => focusedColumn(page)).toBe("list");
    await pressWindowKey(app, "U", ["meta", "shift"]);
    await expect.poll(() => focusedColumn(page)).toBe("stack");
  } finally {
    await launched.close();
  }
});

// biome-ignore lint/correctness/noEmptyPattern: Playwright fixture signature.
test("a wider window stands all three columns, a maximized card covers them, and the switch in Appearance keeps one view", async ({}) => {
  const userDataDir = scratchDir("infinitary-side-by-side-three-");
  seed(userDataDir);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    await expect(shownCard(page, seeds[0].title)).toBeVisible();
    await resizeWindow(app, page, { width: 2600, height: 1200 });
    await expect(column(page, "list")).toBeVisible();
    await expect(column(page, "conversation")).toBeVisible();
    await expect.poll(() => litViews(page)).toEqual(["list", "stack", "conversation"]);

    // From three columns with the card last focused and no conversation
    // opened, it stays beside the card, and the change of width moves no focus.
    await pressWindowKey(app, "U", ["meta", "shift"]);
    await pressWindowKey(app, "U", ["meta", "shift"]);
    await expect.poll(() => focusedColumn(page)).toBe("stack");
    await resizeWindow(app, page, { width: 1920, height: 1200 });
    await expect(column(page, "list")).toHaveCount(0);
    await expect(column(page, "conversation")).toBeVisible();
    expect(await focusedColumn(page)).toBe("stack");
    await resizeWindow(app, page, { width: 2600, height: 1200 });
    await expect(column(page, "list")).toBeVisible();

    // The conversation always stands in three columns: Esc there goes back to the card.
    await stepView(app, page, "right");
    await expect.poll(() => focusedColumn(page)).toBe("conversation");
    await pressWindowKey(app, "Escape");
    await expect.poll(() => focusedColumn(page)).toBe("stack");
    await expect(column(page, "conversation")).toBeVisible();

    // Maximize takes the whole window; Esc restores it and the columns.
    await shownCard(page, seeds[0].title).locator("[data-card-size-toggle]").click();
    await expect(page.locator("[data-card-layer][data-card-maximized]")).toBeVisible();
    await expect(column(page, "list")).toHaveCount(0);
    await expect(column(page, "conversation")).toHaveCount(0);
    await pressWindowKey(app, "Escape");
    await expect(page.locator("[data-card-layer][data-card-maximized]")).toHaveCount(0);
    await expect(column(page, "list")).toBeVisible();
    await expect(column(page, "conversation")).toBeVisible();

    // On a maximized card a view key restores it and puts the keyboard in the column asked for.
    await shownCard(page, seeds[0].title).locator("[data-card-size-toggle]").click();
    await expect(page.locator("[data-card-layer][data-card-maximized]")).toBeVisible();
    await stepView(app, page, "left");
    await expect(page.locator("[data-card-layer][data-card-maximized]")).toHaveCount(0);
    await expect.poll(() => focusedColumn(page)).toBe("list");

    // Fewer columns keep the one the keyboard was last in: the list, then the conversation.
    await resizeWindow(app, page, { width: 1920, height: 1200 });
    await expect(column(page, "conversation")).toHaveCount(0);
    await expect(column(page, "list")).toBeVisible();
    await expect.poll(() => focusedColumn(page)).toBe("list");
    await resizeWindow(app, page, { width: 2600, height: 1200 });
    await expect(column(page, "conversation")).toBeVisible();
    await stepView(app, page, "right");
    await stepView(app, page, "right");
    await expect.poll(() => focusedColumn(page)).toBe("conversation");
    await resizeWindow(app, page, { width: 1920, height: 1200 });
    await expect(column(page, "list")).toHaveCount(0);
    await expect(column(page, "conversation")).toBeVisible();
    await resizeWindow(app, page, { width: 2600, height: 1200 });

    // Back from Settings, the keyboard is not pulled into the column last asked for.
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await leaveSettings(page);
    await expect(column(page, "conversation")).toBeVisible();
    expect(await focusedColumn(page)).toBeNull();

    // From three columns with the card last focused, the conversation stays beside it.
    await pressWindowKey(app, "U", ["meta", "shift"]);
    await pressWindowKey(app, "U", ["meta", "shift"]);
    await expect.poll(() => focusedColumn(page)).toBe("stack");
    await resizeWindow(app, page, { width: 1920, height: 1200 });
    await expect(column(page, "list")).toHaveCount(0);
    await expect(column(page, "conversation")).toBeVisible();
    expect(await focusedColumn(page)).toBe("stack");
    await resizeWindow(app, page, { width: 2600, height: 1200 });

    // Turned off in Appearance, the same window shows one view.
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Appearance", exact: true }).click();
    const sideBySide = page.locator('[data-setting="side-by-side-views"]').getByRole("switch");
    await expect(sideBySide).toHaveAttribute("aria-checked", "true");
    await sideBySide.click();
    await expect
      .poll(
        async () =>
          (await page.evaluate(() => window.infinitary.settings.getPreferences())).appearance
            .sideBySideViews,
      )
      .toBe(false);
    await leaveSettings(page);
    await expect(shownCard(page, seeds[0].title)).toBeVisible();
    await expect(column(page, "list")).toHaveCount(0);
    await expect(column(page, "conversation")).toHaveCount(0);
  } finally {
    await launched.close();
  }
});

import { expect, type FrameLocator, type Locator, type Page, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import {
  FIND_LABEL,
  MAXIMIZE_LABEL,
  PUT_ASIDE_LABEL,
  RESTORE_LABEL,
} from "../../src/renderer/src/design/cards/cardSizeWords";
import { POINT_AT } from "../../src/shared/cardNotes";
import type { Card } from "../../src/shared/cards";
import { scratchDir } from "../helpers/scratchDirs";
import { ANY_CARD_BODY_SELECTOR, cardBody } from "./frames";
import { launchApp } from "./launch";
import { type Rect, resizeWindow, settled, within } from "./layout";
import { promptInput } from "./prompt";
import { expandDock, openGroup, pressRow, recordCard } from "./rails";
import {
  cardLeave,
  cardReply,
  cardScroller,
  cardSurface,
  clickInBody,
  closeQuestion,
  showCard,
  shownCard,
  shownEntry,
  stageAtRest,
} from "./stack";
import { boardCard, boardEntry, boardFocusOn, boardsOnStage, hideBoard } from "./taskBoard";
import {
  focusedRegion,
  focusOn,
  pressKey,
  pressWindowKey,
  regionAfter,
  runFromSearch,
} from "./windowKeys";

/**
 * A card made almost full screen and given back (design skill ResponseCard,
 * "Maximize"; FI3-1133's approved plan, extent A): the size control beside
 * Close, or Maximize or restore card in command search, gives the shown card
 * the window below its top bar, with the main message aside and the open
 * side panels beside it while it keeps a Full card's width (#362); Restore, or an Escape nothing in the card used, gives it back the
 * same card - its page, its answer, its reply and its reading place intact.
 */

const READ = "Compare the two launch plans";
const THREADED = "Pick the release window";
const PARTS = 24;

function card(id: string, title: string, priority: number): Card {
  return {
    id,
    author: "firstmate",
    meta: "firstmate",
    priority,
    title,
    body:
      `<p>I recommend the second plan: it keeps billing and login in one release.</p>` +
      `<fieldset><legend>Which plan should ship?</legend>` +
      `<label><input type="radio" name="plan" value="one"> Ship Tuesday</label>` +
      `<label><input type="radio" name="plan" value="two"> Wait a week</label>` +
      `<label><input type="radio" name="plan" value="else" data-inf-write-in> Something else</label></fieldset>` +
      Array.from(
        { length: PARTS },
        (_, n) =>
          `<p data-part="${n + 1}">Part ${n + 1}. The first plan ships the login fix on Tuesday, and the second waits a week for the billing review so both land together.</p>`,
      ).join(""),
    status: "ready",
    createdAt: Date.now(),
    actions: [
      { id: "later", label: "Save for later", variant: "secondary" },
      { id: "go", label: "Approve", variant: "primary", default: true },
    ],
  };
}

const sizeControl = (page: Page, label: string) =>
  shownEntry(page).getByRole("button", { name: label, exact: true });

const box = (page: Page, selector: string): Promise<Rect> =>
  page.locator(selector).evaluate((element) => element.getBoundingClientRect().toJSON());

/**
 * Whether a side panel is drawn once its rail has finished moving: a rail
 * folding away turns hidden only at the end of its slide (design/styles.css),
 * so a reading during the slide still finds it drawn.
 */
const drawn = (panel: Locator) =>
  panel.evaluate(async (element) => {
    const rail = element.closest("[data-rail]");
    await Promise.all((rail?.getAnimations() ?? []).map((motion) => motion.finished));
    return element.checkVisibility({ visibilityProperty: true });
  });

const windowBox = (page: Page): Promise<Rect> =>
  page.evaluate(() => ({ x: 0, y: 0, width: innerWidth, height: innerHeight }));

/**
 * Whether the part of the body numbered `part` lies in the visible part of
 * the card's body: the body's page draws whole, and the card scrolls it.
 */
async function partInView(page: Page, frame: FrameLocator, part: number): Promise<boolean> {
  const seen = await shownEntry(page)
    .locator("[data-card-body]")
    .evaluate((scroller, bodySelector) => {
      const page = scroller.querySelector(bodySelector);
      if (!page) return null;
      const top = scroller.getBoundingClientRect().top - page.getBoundingClientRect().top;
      return { top, bottom: top + scroller.clientHeight };
    }, ANY_CARD_BODY_SELECTOR);
  if (!seen) return false;
  const at = await frame
    .locator(`[data-part="${part}"]`)
    .evaluate((element) => element.getBoundingClientRect().top);
  return at >= seen.top - 1 && at <= seen.bottom;
}

async function partAtTop(page: Page, frame: FrameLocator): Promise<number> {
  for (let part = 1; part <= PARTS; part++) if (await partInView(page, frame, part)) return part;
  return 0;
}

test("a card maximizes into the window and comes back with its page, answers, reply and place", async () => {
  test.setTimeout(150_000);
  const userDataDir = scratchDir("infinitary-card-maximize-");
  const db = openDatabase(userDataDir);
  try {
    seedTask(new TaskService({ db, strict: true }), {
      id: "maximize-launch",
      title: "Prepare the launch checklist",
      status: "queued",
      startPolicy: "on-request",
    });
    const store = new CardStore(db);
    store.upsert(card("card-read", READ, 30));
    store.upsert(card("card-threaded", THREADED, 20));
    store.appendMessage({ cardId: "card-threaded", who: "captain", text: "Keep them together." });
    store.appendMessage({ cardId: "card-threaded", who: "firstmate", text: "Kept beside it." });
  } finally {
    db.close();
  }
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    await resizeWindow(app, page, { width: 1280, height: 820 });
    await showCard(page, READ);
    const frame = cardBody(page, READ);
    const answer = frame.getByRole("radio", { name: "Wait a week" });
    const reply = cardReply(page).field;
    const surface = cardSurface(page);
    let usual: Rect = { x: 0, y: 0, width: 0, height: 0 };

    await test.step("Maximize gives the same card the window, with the panels and the main message aside", async () => {
      await clickInBody(answer);
      await expect(answer).toBeChecked();
      await reply.fill("draft beside the card");
      // The body's page is the same document after every change of size.
      await frame.locator("body").evaluate(() => {
        (window as unknown as { kept?: string }).kept = "this page";
      });
      await shownEntry(page)
        .locator("[data-card-body]")
        .evaluate((scroller) => {
          scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) / 2;
        });
      usual = await settled(page, () =>
        surface.evaluate((e) => e.getBoundingClientRect().toJSON()),
      );
      const reading = await partAtTop(page, frame);
      expect(reading).toBeGreaterThan(1);

      await sizeControl(page, MAXIMIZE_LABEL).click();
      await expect(sizeControl(page, RESTORE_LABEL)).toBeFocused();
      await expect(promptInput(page)).toBeHidden();
      await expect(page.locator('[data-side-panel="now"]')).toBeHidden();
      const big = await settled(page, () =>
        surface.evaluate((e) => e.getBoundingClientRect().toJSON()),
      );
      expect(big.width).toBeGreaterThan(usual.width);
      expect(big.height).toBeGreaterThan(usual.height);
      expect(within(big, await windowBox(page))).toEqual([]);
      const bar = await box(page, "[data-topbar]");
      expect(big.y).toBeGreaterThanOrEqual(bar.y + bar.height);
      // The pager keeps its own lane under the card.
      expect(within(await box(page, "[data-card-pager]"), await windowBox(page))).toEqual([]);
      expect((await box(page, "[data-card-pager]")).y).toBeGreaterThanOrEqual(big.y + big.height);
      await expect.poll(() => partInView(page, frame, reading)).toBe(true);
      await expect(answer).toBeChecked();
      await expect(reply).toHaveValue("draft beside the card");
      expect(
        await frame
          .locator("body")
          .evaluate(() => (window as unknown as { kept?: string }).kept ?? null),
      ).toBe("this page");
    });

    await test.step("Tab and Shift+Tab go round the card and its pager", async () => {
      // INF-1879 places the one minus after Maximize, retaining the whole focus round.
      await pressKey(sizeControl(page, PUT_ASIDE_LABEL), "Shift+Tab");
      await expect(sizeControl(page, RESTORE_LABEL)).toBeFocused();
      // Find in this card's magnifying glass stands just before Maximize.
      await page.keyboard.press("Shift+Tab");
      await expect(sizeControl(page, FIND_LABEL)).toBeFocused();
      // Point at leads a replyable card's head, before Find (INF-9039).
      await page.keyboard.press("Shift+Tab");
      await expect(sizeControl(page, POINT_AT)).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect
        .poll(() =>
          page.evaluate(() => document.activeElement?.closest("[data-card-pager]") !== null),
        )
        .toBe(true);
      await page.keyboard.press("Tab");
      await expect(sizeControl(page, POINT_AT)).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(sizeControl(page, FIND_LABEL)).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(sizeControl(page, RESTORE_LABEL)).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(sizeControl(page, PUT_ASIDE_LABEL)).toBeFocused();
    });

    await test.step("Escape restores the maximized card without a leaving question", async () => {
      await pressKey(sizeControl(page, RESTORE_LABEL), "Escape");
      await expect(sizeControl(page, MAXIMIZE_LABEL)).toBeFocused();
      await expect(promptInput(page)).toBeVisible();
      await expect(page.locator('[data-side-panel="now"]')).toBeVisible();
      const back = await settled(page, () =>
        surface.evaluate((e) => e.getBoundingClientRect().toJSON()),
      );
      expect(back.width).toBe(usual.width);
      await expect(answer).toBeChecked();
      await expect(reply).toHaveValue("draft beside the card");
      expect(
        await frame
          .locator("body")
          .evaluate(() => (window as unknown as { kept?: string }).kept ?? null),
      ).toBe("this page");
    });

    await test.step("command search maximizes it, and Go to the main message restores it first", async () => {
      await runFromSearch(app, page, "cards.maximize");
      await expect(sizeControl(page, RESTORE_LABEL)).toBeFocused();
      await expect(promptInput(page)).toBeHidden();
      await pressWindowKey(app, "l", ["meta"]);
      await expect(promptInput(page)).toBeFocused();
      await expect(sizeControl(page, MAXIMIZE_LABEL)).toBeVisible();
    });

    await test.step("paging leaves maximize, and a thread stays beside a maximized card", async () => {
      await sizeControl(page, MAXIMIZE_LABEL).click();
      await expect(promptInput(page)).toBeHidden();
      await page.getByRole("button", { name: "Next card" }).click();
      await expect(shownCard(page, THREADED)).toBeVisible();
      await expect(promptInput(page)).toBeVisible();
      await sizeControl(page, MAXIMIZE_LABEL).click();
      await expect(promptInput(page)).toBeHidden();
      const pair = shownEntry(page).locator("[data-card-pair]");
      await expect(pair).toBeVisible();
      await expect(shownEntry(page).getByText("Kept beside it.")).toBeVisible();
      await sizeControl(page, RESTORE_LABEL).click();
      await expect(promptInput(page)).toBeVisible();
      await expect(pair).toBeVisible();
    });
  } finally {
    await launched.close();
  }
});

/**
 * #362's approved plan ("Keep them beside every maximized view while the
 * card has room"; question 2, "Full card width, 1,040 px; panels stay from
 * 1,787 px windows"): Maximize keeps the open side panels while the room
 * between them holds a Full card, and folds them in a narrower window.
 */
test("a maximized card stands between the open side panels in a wide window, and folds them in a narrower one", async () => {
  test.setTimeout(150_000);
  const userDataDir = scratchDir("infinitary-card-maximize-panels-");
  const db = openDatabase(userDataDir);
  try {
    seedTask(new TaskService({ db, strict: true }), {
      id: "maximize-panels",
      title: "Prepare the launch checklist",
      status: "queued",
      startPolicy: "on-request",
    });
    new CardStore(db).upsert(card("card-read", READ, 30));
  } finally {
    db.close();
  }
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    await resizeWindow(app, page, { width: 1920, height: 1040 });
    await expandDock(page, "now");
    await expandDock(page, "activity");
    await showCard(page, READ);
    const surface = cardSurface(page);
    const tasks = page.locator('[data-side-panel="now"]');
    const activity = page.locator('[data-side-panel="activity"]');
    const usual = await settled(page, () =>
      surface.evaluate((e) => e.getBoundingClientRect().toJSON()),
    );

    await test.step("at 1,920 px the card takes the room between both panels and the window's height", async () => {
      await sizeControl(page, MAXIMIZE_LABEL).click();
      await expect(promptInput(page)).toBeHidden();
      await expect.poll(() => drawn(tasks)).toBe(true);
      await expect.poll(() => drawn(activity)).toBe(true);
      const big = await settled(page, () =>
        surface.evaluate((e) => e.getBoundingClientRect().toJSON()),
      );
      // The room's exact width is cardGeometry's unit tests' to state.
      expect(big.width).toBeGreaterThan(usual.width);
      expect(big.height).toBeGreaterThan(usual.height);
      const left = await box(page, '[data-side-panel="activity"]');
      const right = await box(page, '[data-side-panel="now"]');
      expect(big.x).toBeGreaterThanOrEqual(left.x + left.width);
      expect(big.x + big.width).toBeLessThanOrEqual(right.x);
      const bar = await box(page, "[data-topbar]");
      expect(big.y).toBeGreaterThanOrEqual(bar.y + bar.height);
      expect(within(big, await windowBox(page))).toEqual([]);
    });

    await test.step("F6 reaches the open panels from the maximized card", async () => {
      await focusOn(sizeControl(page, RESTORE_LABEL));
      const seen: (string | null)[] = [];
      let at = await focusedRegion(page);
      for (let step = 0; step < 6 && !seen.includes("card"); step++) {
        at = await regionAfter(app, page, at, "F6");
        seen.push(at);
      }
      expect(seen.filter((region) => region?.startsWith("panel"))).not.toEqual([]);
    });

    await test.step("Tab from a panel beside the card enters it at its first control, and Shift+Tab at its last", async () => {
      const intoCard = async (start: Locator, key: "Tab" | "Shift+Tab") => {
        await focusOn(start);
        for (let step = 0; step < 40; step++) {
          await page.keyboard.press(key);
          const at = await page.evaluate(() => {
            const active = document.activeElement;
            if (!active?.closest("[data-card-layer]")) return null;
            return active.getAttribute("aria-label") ?? active.textContent ?? "";
          });
          if (at !== null) return at;
        }
        return null;
      };
      expect(await intoCard(activity.getByRole("button").first(), "Tab")).toBe(POINT_AT);
      const last = await intoCard(tasks.getByRole("button").last(), "Shift+Tab");
      expect(last).not.toBeNull();
      expect(last).not.toBe(POINT_AT);
      await page.keyboard.press("Tab");
      await expect(sizeControl(page, POINT_AT)).toBeFocused();
    });

    await test.step("Escape restores it beside the panels and brings the main message back", async () => {
      await focusOn(sizeControl(page, RESTORE_LABEL));
      await page.keyboard.press("Escape");
      await expect(sizeControl(page, MAXIMIZE_LABEL)).toBeFocused();
      await expect(promptInput(page)).toBeVisible();
      await expect(tasks).toBeVisible();
      const back = await settled(page, () =>
        surface.evaluate((e) => e.getBoundingClientRect().toJSON()),
      );
      expect(back.width).toBe(usual.width);
    });

    await test.step("at 1,440 px, under a Full card's room between them, the panels fold and the card takes the window", async () => {
      await resizeWindow(app, page, { width: 1440, height: 875 });
      await sizeControl(page, MAXIMIZE_LABEL).click();
      await expect(promptInput(page)).toBeHidden();
      await expect.poll(() => drawn(tasks)).toBe(false);
      await expect.poll(() => drawn(activity)).toBe(false);
      const big = await settled(page, () =>
        surface.evaluate((e) => e.getBoundingClientRect().toJSON()),
      );
      expect(within(big, await windowBox(page))).toEqual([]);
      expect(big.width).toBeGreaterThan(usual.width);
      await sizeControl(page, RESTORE_LABEL).click();
      await expect(tasks).toBeVisible();
    });
  } finally {
    await launched.close();
  }
});

test("a task's record, a past card and the task board maximize too, and Escape restores before it hides", async () => {
  test.setTimeout(150_000);
  const userDataDir = scratchDir("infinitary-card-maximize-held-");
  const db = openDatabase(userDataDir);
  let key = "";
  try {
    key = seedTask(new TaskService({ db, strict: true }), {
      id: "maximize-record",
      title: "Prepare the launch checklist",
      status: "queued",
      startPolicy: "on-request",
    }).key;
    const store = new CardStore(db);
    store.upsert(card("card-past", READ, 30));
    store.resolve("card-past", "later");
  } finally {
    db.close();
  }
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    await resizeWindow(app, page, { width: 1280, height: 820 });

    await test.step("a task's record", async () => {
      await expandDock(page, "now");
      await openGroup(page, "backlog");
      await pressRow(page, key);
      await expect(recordCard(page)).toBeVisible();
      await sizeControl(page, MAXIMIZE_LABEL).click();
      await expect(promptInput(page)).toBeHidden();
      // Escape on a record waits until it has come forward (docs/keyboard.md).
      await stageAtRest(page);
      await page.keyboard.press("Escape");
      await expect(sizeControl(page, MAXIMIZE_LABEL)).toBeFocused();
      await expect(recordCard(page)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(recordCard(page)).toHaveCount(0);
    });

    await test.step("a past card", async () => {
      await page.evaluate((id) => window.infinitary.cards.showPast(id), "card-past");
      const past = shownEntry(page).locator("[data-past-strip]");
      await expect(past).toBeVisible();
      await sizeControl(page, MAXIMIZE_LABEL).click();
      await expect(promptInput(page)).toBeHidden();
      await sizeControl(page, RESTORE_LABEL).click();
      await expect(promptInput(page)).toBeVisible();
      await shownEntry(page).getByRole("button", { name: "Hide", exact: true }).click();
      await expect(past).toHaveCount(0);
    });

    await test.step("the task board: an Escape in its page restores it, and the next hides it", async () => {
      // Find with no words uses no Escape. Opened on a tile instead, the
      // board's page gives focus back to that tile, and its summary takes
      // the first Escape (docs/task-board.md).
      await runFromSearch(app, page, "panel:now/board-find");
      const find = boardEntry(page).locator("[data-board-find]");
      await expect.poll(() => boardFocusOn(page, find)).toBe(true);
      await expect(find).toHaveValue("");
      await sizeControl(page, MAXIMIZE_LABEL).click();
      await expect(promptInput(page)).toBeHidden();
      await expect(hideBoard(page)).toBeVisible();
      await pressKey(find, "Escape");
      await expect(sizeControl(page, MAXIMIZE_LABEL)).toBeVisible();
      await expect(promptInput(page)).toBeVisible();
      await expect(boardCard(page)).toBeVisible();
      await pressKey(find, "Escape");
      await expect(boardsOnStage(page)).toHaveCount(0);
    });
  } finally {
    await launched.close();
  }
});

test("under Vim keys, Escape on a maximized card goes to the card and stops there, and Maximize or restore card gives the size back", async () => {
  // INF-4176: under a preset with plain keys, an Escape from the card's
  // size control, a footer button or its reply restored a maximized card,
  // while one from its body only went to the card. The captain's rule: Esc
  // goes to the card and stops there; Ctrl+W O or Restore gives the size back.
  test.setTimeout(150_000);
  const userDataDir = scratchDir("infinitary-card-maximize-vim-");
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert(card("card-read", READ, 30));
  } finally {
    db.close();
  }
  const launched = await launchApp({ userDataDir, withMockProvider: true, keys: "vim" });
  try {
    const { app, page } = launched;
    await resizeWindow(app, page, { width: 1280, height: 820 });
    await showCard(page, READ);
    const reply = cardReply(page).field;
    const maximized = async () => {
      await expect(sizeControl(page, RESTORE_LABEL)).toBeVisible();
      await expect(promptInput(page)).toBeHidden();
    };

    // Maximize or restore card runs from command search: its Vim key, Ctrl+W O,
    // is the window's close key on Linux.
    await test.step("Escape right after Maximize or restore card goes to the card, which stays maximized", async () => {
      await runFromSearch(app, page, "cards.maximize");
      await expect(sizeControl(page, RESTORE_LABEL)).toBeFocused();
      await pressWindowKey(app, "Escape");
      await expect(shownEntry(page)).toBeFocused();
      await maximized();
    });

    await test.step("j moves the cursor and the view follows, and an Escape hides it while staying maximized", async () => {
      // INF-9440 (vim-default): j shows and moves the cursor, and the view follows at its edge.
      const frame = cardBody(page, READ);
      await pressWindowKey(app, "j");
      await expect(frame.locator("[data-inf-cursor]")).toBeVisible();
      await expect(page.locator('[data-visual-keys="cursor"]')).toBeVisible();
      const top = await cardScroller(page).evaluate((e) => e.scrollTop);
      // G jumps the cursor to the end of the long body so the view follows it down.
      await pressWindowKey(app, "G", ["shift"]);
      await expect.poll(() => cardScroller(page).evaluate((e) => e.scrollTop)).toBeGreaterThan(top);
      await pressWindowKey(app, "Escape");
      await expect(frame.locator("[data-inf-cursor]")).toHaveCount(0);
      await expect(shownEntry(page)).toBeFocused();
      await maximized();
    });

    await test.step("Escape from a footer button goes to the card", async () => {
      await focusOn(shownEntry(page).getByRole("button", { name: "Approve" }));
      await pressWindowKey(app, "Escape");
      await expect(shownEntry(page)).toBeFocused();
      await maximized();
    });

    await test.step("Escape from the card's reply goes to the card and keeps the draft", async () => {
      await reply.fill("draft beside the card");
      await expect(reply).toBeFocused();
      await pressWindowKey(app, "Escape");
      await expect(shownEntry(page)).toBeFocused();
      await maximized();
      await expect(reply).toHaveValue("draft beside the card");
    });

    await test.step("Maximize or restore card gives the size back", async () => {
      await runFromSearch(app, page, "cards.maximize");
      await expect(sizeControl(page, MAXIMIZE_LABEL)).toBeFocused();
      await expect(promptInput(page)).toBeVisible();
    });

    await test.step("the task board: an Escape in its page goes to the card, which stays maximized", async () => {
      await runFromSearch(app, page, "panel:now/board-find");
      const find = boardEntry(page).locator("[data-board-find]");
      await expect.poll(() => boardFocusOn(page, find)).toBe(true);
      await sizeControl(page, MAXIMIZE_LABEL).click();
      await maximized();
      await pressKey(find, "Escape");
      await expect(shownEntry(page)).toBeFocused();
      await maximized();
      await expect(boardCard(page)).toBeVisible();
    });
  } finally {
    await launched.close();
  }
});

test("a maximized card whose body overflows by a few pixels stays inside the window", async () => {
  // INF-6510: a body that still scrolls a little once the card is maximized
  // left the stage's shell at its unmaximized height plus that little, while
  // the card's surface filled the room a maximized card has; the stage centred
  // the short shell, so the surface hung past the window's foot with its
  // buttons cut off.
  test.setTimeout(150_000);
  const userDataDir = scratchDir("infinitary-card-maximize-snug-");
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      ...card("card-snug", READ, 30),
      body: `<p>I recommend the second plan.</p><div data-spacer style="height: 900px"></div>`,
    });
  } finally {
    db.close();
  }
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    await resizeWindow(app, page, { width: 1280, height: 760 });
    await showCard(page, READ);
    const frame = cardBody(page, READ);
    const scroller = cardScroller(page);
    const responseCard = shownEntry(page).locator("[data-response-card]");
    const overflow = () => scroller.evaluate((e) => e.scrollHeight - e.clientHeight);
    const OVER = 6;

    await test.step("its body is set to overflow the maximized card by a few pixels", async () => {
      await sizeControl(page, MAXIMIZE_LABEL).click();
      await expect(promptInput(page)).toBeHidden();
      const over = await settled(page, overflow);
      expect(over).toBeGreaterThan(OVER);
      await frame.locator("[data-spacer]").evaluate((spacer, by) => {
        spacer.style.height = `${spacer.getBoundingClientRect().height - by}px`;
      }, over - OVER);
      await expect.poll(overflow).toBeGreaterThanOrEqual(OVER - 1);
      await expect.poll(overflow).toBeLessThanOrEqual(OVER + 1);
      await sizeControl(page, RESTORE_LABEL).click();
      await expect(promptInput(page)).toBeVisible();
      await expect.poll(overflow).toBeGreaterThan(OVER + 1);
    });

    await test.step("maximized again, the whole card and its buttons lie inside the window", async () => {
      await sizeControl(page, MAXIMIZE_LABEL).click();
      await expect(promptInput(page)).toBeHidden();
      const shown = await settled(page, () =>
        responseCard.evaluate((e) => e.getBoundingClientRect().toJSON()),
      );
      expect(await overflow()).toBeGreaterThan(1);
      expect(within(shown, await windowBox(page))).toEqual([]);
      const bar = await box(page, "[data-topbar]");
      expect(shown.y).toBeGreaterThanOrEqual(bar.y + bar.height);
      const approve = await shownEntry(page)
        .getByRole("button", { name: "Approve" })
        .evaluate((e) => e.getBoundingClientRect().toJSON());
      expect(within(approve, shown)).toEqual([]);
    });
  } finally {
    await launched.close();
  }
});

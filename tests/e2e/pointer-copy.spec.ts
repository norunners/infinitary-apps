import { expect, type Locator, type Page, test } from "@playwright/test";
import { ANNOTATE, POINT_AT } from "../../src/shared/cardNotes";
import * as m from "../../src/shared/i18n/messages.generated";
import { cardBody, cardBodyElement } from "./frames";
import { launchApp } from "./launch";
import { atRest } from "./layout";
import { mainProcessSettled } from "./mainProcess";
import { promptInput } from "./prompt";
import {
  POINTER_COPY_PARAGRAPH,
  POINTER_COPY_PROMPT,
  POINTER_COPY_TITLE,
  pointerCopy,
} from "./scenarios/pointerCopy";
import { shownCard } from "./stack";
import { focusOn, pressKey, untilFocused } from "./windowKeys";
import {
  clipboardWords,
  DISPOSABLE_DESKTOP,
  holdOnClipboard,
  pickInMenu,
  rightClickAt,
  shownMenus,
  shownPlacements,
  watchWindowMenus,
} from "./windowMenu";

/** Words already on the clipboard, which no copy in this journey writes. */
const EARLIER_WORDS = "words copied before the journey";
/** What the captain types in the message box before pasting into it. */
const TYPED = "About the card: ";

/**
 * Intent: INF-7969's approved plan, part pointer-copy. A right-click on selected words anywhere in
 * the window opens the window's own menu with Copy, a right-click in a text field adds Cut, Paste
 * and Select all, a right-click on nothing opens none, and Copy beside a card's Annotate copies the
 * selected words whole, as the copy key does, not the note's shortened excerpt.
 * Portable: the system clipboard only on the disposable Linux CI desktop (`watchWindowMenus`).
 */
test("selected words copy with the pointer: Copy beside Annotate and the window's right-click menu", async () => {
  const a = await launchApp({ withMockProvider: true, scenarios: [pointerCopy()] });
  try {
    const prompt = promptInput(a.page);
    await prompt.fill(POINTER_COPY_PROMPT);
    await pressKey(prompt, "Enter");
    await expect(shownCard(a.page, POINTER_COPY_TITLE)).toBeVisible();
    await mainProcessSettled(a.app);
    await watchWindowMenus(a.app);
    await holdOnClipboard(a.app, EARLIER_WORDS);
    const frame = cardBody(a.page, POINTER_COPY_TITLE);
    const paragraph = frame.locator("p").first();

    // A right-click on nothing selected, outside a text field, opens no menu.
    const empty = await frameCorner(a.page);
    const rightClicks = await countRightClicks(a.page);
    await rightClickAt(a.page, empty);
    await expect.poll(rightClicks).toBe(1);
    await mainProcessSettled(a.app);
    expect(await shownMenus(a.app)).toEqual([]);

    // Selected words offer Copy beside Annotate; Copy copies all of them, past a note's excerpt.
    await focusOn(cardBodyElement(a.page, POINTER_COPY_TITLE));
    await paragraph.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
    });
    await paragraph.dispatchEvent("pointerup");
    const copy = a.page.getByRole("button", { name: new RegExp(`^${m.cardNoteCopy()}`) });
    await copy.click();
    await expect(
      a.page.getByRole("button", { name: new RegExp(`^${m.cardNoteCopied()}`) }),
    ).toBeVisible();
    await expect.poll(() => clipboardWords(a.app)).toBe(POINTER_COPY_PARAGRAPH);
    // The words stay selected, and Annotate still opens the note on them.
    const stillSelected = await frame.locator("body").evaluate(() => getSelection()?.toString());
    expect(stillSelected).toBe(POINTER_COPY_PARAGRAPH);

    // A right-click on the selected words opens the window's menu with Copy alone.
    await holdOnClipboard(a.app, EARLIER_WORDS);
    await rightClickAt(a.page, await wordsCenter(a.page));
    await expect.poll(() => shownMenus(a.app)).toEqual([[{ id: "copy", enabled: true }]]);
    await pickInMenu(a.app, "copy");
    await expect.poll(() => clipboardWords(a.app)).toBe(POINTER_COPY_PARAGRAPH);

    // Shift+F10 and the menu key open the same menu at the selected words, not the pointer.
    // Of the desktops a journey runs on, only Linux has a key for a menu.
    const words = await wordsBox(a.page);
    for (const key of process.platform === "linux" ? ["Shift+F10", "ContextMenu"] : []) {
      const before = (await shownMenus(a.app)).length;
      await pressKey(cardBodyElement(a.page, POINTER_COPY_TITLE), key);
      await expect.poll(async () => (await shownMenus(a.app)).length).toBe(before + 1);
      expect((await shownMenus(a.app)).at(-1)).toEqual([{ id: "copy", enabled: true }]);
      const placed = (await shownPlacements(a.app)).at(-1);
      expect(placed?.sourceType).toBe("keyboard");
      expect(placed?.x).toBeGreaterThanOrEqual(Math.floor(words.left));
      expect(placed?.x).toBeLessThanOrEqual(Math.ceil(words.right));
      expect(placed?.y).toBeGreaterThanOrEqual(Math.floor(words.top));
      expect(placed?.y).toBeLessThanOrEqual(Math.ceil(words.bottom));
    }
    await paragraph.dispatchEvent("pointerup");
    await a.page.getByRole("button", { name: new RegExp(`^${ANNOTATE}`) }).click();
    await expect(a.page.getByRole("dialog", { name: new RegExp(`^${ANNOTATE} `) })).toBeVisible();
    await pressKey(a.page.getByRole("dialog", { name: new RegExp(`^${ANNOTATE} `) }), "Escape");
    // The closed editor hands focus back to Point at a frame later, which would take it from the field.
    await untilFocused(a.page.getByRole("button", { name: new RegExp(`^${POINT_AT}`) }));

    // In a text field the menu holds Cut, Copy, Paste and Select all as the field allows them,
    // and Paste puts the copied words at the caret.
    await prompt.fill(TYPED);
    await focusOn(prompt);
    const field = await prompt.boundingBox();
    if (!field) throw new Error("the message box has no box");
    const shown = (await shownMenus(a.app)).length;
    await rightClickAt(a.page, { x: field.x + field.width - 60, y: field.y + field.height / 2 });
    await expect.poll(async () => (await shownMenus(a.app)).length).toBe(shown + 1);
    const fieldMenu = (await shownMenus(a.app)).at(-1);
    expect(fieldMenu?.map((row) => (row === "separator" ? row : row.id))).toEqual([
      "cut",
      "copy",
      "paste",
      "separator",
      "select-all",
    ]);
    // Nothing is selected in the field, so there is nothing to cut or copy.
    const can = (id: string) =>
      fieldMenu?.some((row) => row !== "separator" && row.id === id && row.enabled);
    expect([can("cut"), can("copy"), can("select-all")]).toEqual([false, false, true]);
    // The clipboard holds the copied words, so Paste can be picked and puts them at the caret.
    // Only the disposable desktop's clipboard is the one Electron's edit flags read.
    if (DISPOSABLE_DESKTOP) {
      expect(can("paste")).toBe(true);
      await pickInMenu(a.app, "paste");
      await expect(prompt).toHaveValue(`${TYPED}${POINTER_COPY_PARAGRAPH}`);
    }
  } finally {
    await a.close();
  }
});

/**
 * The card's body frame once its page has drawn, whose box is where the body shows. The card shows
 * before its body draws, and the frame first takes its page's full height inside the card's old,
 * shorter body, reaching under the reply row below it; only the drawing grows the card to hold it.
 * A corner read in between lands on the reply row, where the body never hears the click.
 */
function drawnBody(page: Page): Locator {
  return cardBody(page, POINTER_COPY_TITLE).owner();
}

/** A point in the card's body below its words, where a right-click lands on nothing. */
async function frameCorner(page: Page): Promise<{ x: number; y: number }> {
  await atRest(drawnBody(page));
  const box = await drawnBody(page).boundingBox();
  if (!box) throw new Error("the card's body has no box");
  return { x: box.x + box.width - 8, y: box.y + box.height - 4 };
}

/** The card's first paragraph's box, in the window's own coordinates. */
async function wordsBox(
  page: Page,
): Promise<{ left: number; top: number; right: number; bottom: number }> {
  await atRest(drawnBody(page));
  const box = await drawnBody(page).boundingBox();
  const words = await cardBody(page, POINTER_COPY_TITLE)
    .locator("p")
    .first()
    .evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    });
  if (!box) throw new Error("the card's body has no box");
  return {
    left: box.x + words.left,
    top: box.y + words.top,
    right: box.x + words.right,
    bottom: box.y + words.bottom,
  };
}

/** The middle of the card's first paragraph, in the window's own coordinates. */
async function wordsCenter(page: Page): Promise<{ x: number; y: number }> {
  const words = await wordsBox(page);
  return { x: (words.left + words.right) / 2, y: (words.top + words.bottom) / 2 };
}

/** Counts the right-clicks the card's body hears from now on, so a journey knows one landed. */
async function countRightClicks(page: Page): Promise<() => Promise<number>> {
  const body = cardBody(page, POINTER_COPY_TITLE).locator("body");
  await body.evaluate(() => {
    const own = window as { rightClicks?: number };
    own.rightClicks = 0;
    addEventListener("contextmenu", () => {
      own.rightClicks = (own.rightClicks ?? 0) + 1;
    });
  });
  return () => body.evaluate(() => (window as { rightClicks?: number }).rightClicks ?? 0);
}

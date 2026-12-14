import { SMALLEST_WINDOW } from "@shared/smallestWindow";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { messageBox, messageBoxLocator } from "./prompt";
import { APP_WINDOW, openSize, openWindow } from "./window";

/**
 * Once the message box reaches its height cap and scrolls, every edit it
 * makes itself keeps the caret's line inside its visible area (outside
 * issue #1400: after Shift+Enter at the end of a tall draft, the new line
 * stayed below the box until an arrow key; docs/composer.md, "Growth and
 * reflow"). Chromium scrolls a textarea to its caret after a typed key, but
 * not after the field's own scripted edits.
 *
 * Every line here is a few short words, so none wraps, and the caret's line
 * is its count of line breaks before it: its box is read from the field's
 * own padding and line height, never from the code under test.
 *
 * The window in a page has no platform mark, so it keeps a Mac's keys
 * (src/renderer/src/design/core/desktop.ts): ⌘ is Meta, ⌥ is Alt.
 */

function field(): HTMLTextAreaElement {
  const box = messageBox();
  if (!box) throw new Error("The window drew no message box");
  return box;
}

/** Where the caret's line stands against the box's visible area, in pixels of its scroll area. */
function caretPlace() {
  const box = field();
  const style = getComputedStyle(box);
  const line = Number.parseFloat(style.lineHeight);
  const caret = box.selectionEnd;
  const index = box.value.slice(0, caret).split("\n").length - 1;
  const top = Number.parseFloat(style.paddingTop) + index * line;
  const bottom = top + line;
  const shownTop = box.scrollTop;
  const shownBottom = box.scrollTop + box.clientHeight;
  return {
    scrolls: box.scrollHeight > box.clientHeight + 1,
    // Half a pixel for the cap's fractional height (8 lines of 24.8 px).
    inView: top >= shownTop - 0.5 && bottom <= shownBottom + 0.5,
    line: index + 1,
    top,
    bottom,
    shownTop,
    shownBottom,
  };
}

/** Waits for the caret's line to show inside a box that scrolls, naming the step that lost it. */
async function caretShows(step: string): Promise<void> {
  await expect
    .poll(() => {
      const place = caretPlace();
      return place.scrolls && place.inView ? step : `${step}: ${JSON.stringify(place)}`;
    })
    .toBe(step);
}

/** Hides the caret's line by scrolling the box to the end away from it. */
function scrollAwayFromCaret(): void {
  const box = field();
  const place = caretPlace();
  box.scrollTop = place.top > box.scrollHeight / 2 ? 0 : box.scrollHeight;
  expect(caretPlace().inView).toBe(false);
}

async function emptyAndFocus(): Promise<void> {
  await userEvent.fill(messageBoxLocator(), "");
  await userEvent.click(messageBoxLocator());
}

test("the message box keeps its caret in view after Shift+Enter at both window sizes, and after its other own edits", async () => {
  // One window per page, as the captain keeps one.
  const bridge = fakeBridge(subscribed(freshHome()));
  bridge.answer("inf:converse", { ok: true });
  await openSize();
  await openWindow(bridge);
  await expect.poll(() => messageBox()?.disabled).toBe(false);

  // Section: Shift+Enter at the end of a tall draft, at the default and the smallest window.
  for (const size of [APP_WINDOW, SMALLEST_WINDOW]) {
    await page.viewport(size.width, size.height);
    await emptyAndFocus();
    // Typed as a person does, a line at a time: the box grows to its cap
    // (8 lines at the default window, about 4 at the smallest), then scrolls.
    for (let line = 1; line <= 12; line++) {
      if (line > 1) {
        await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
        if (caretPlace().scrolls) await caretShows(`${size.width}: Shift+Enter to line ${line}`);
      }
      await userEvent.keyboard(`line ${line}`);
    }
    expect(field().value.split("\n")).toHaveLength(12);
    await caretShows(`${size.width}: typed line 12`);
  }

  // Section: the box's other own edits, wherever the caret is.
  await page.viewport(APP_WINDOW.width, APP_WINDOW.height);
  await emptyAndFocus();
  const lines = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`);
  for (const [i, line] of lines.entries()) {
    if (i > 0) await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    await userEvent.keyboard(line);
  }
  await caretShows("typed twelve lines");

  // Shift+Enter in the middle, with the box scrolled to the end.
  const endOfLine2 = "line 1\nline 2".length;
  field().setSelectionRange(endOfLine2, endOfLine2);
  scrollAwayFromCaret();
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
  expect(field().value.split("\n")[2]).toBe("");
  await caretShows("Shift+Enter on line 2");

  // Option+Enter at the end, with the box scrolled to the top.
  field().setSelectionRange(field().value.length, field().value.length);
  scrollAwayFromCaret();
  await userEvent.keyboard("{Alt>}{Enter}{/Alt}");
  expect(field().value.endsWith("line 12\n")).toBe(true);
  await caretShows("Option+Enter at the end");

  // A paste the box rewrites from Windows line endings.
  scrollAwayFromCaret();
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", "pasted a\r\npasted b");
  field().dispatchEvent(
    new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
  );
  expect(field().value.endsWith("line 12\npasted a\npasted b")).toBe(true);
  await caretShows("a rewritten paste");

  // Undo takes the paste back, and redo brings it again.
  scrollAwayFromCaret();
  await userEvent.keyboard("{Meta>}z{/Meta}");
  expect(field().value.endsWith("line 12\n")).toBe(true);
  await caretShows("undo");
  scrollAwayFromCaret();
  await userEvent.keyboard("{Meta>}{Shift>}z{/Shift}{/Meta}");
  expect(field().value.endsWith("pasted a\npasted b")).toBe(true);
  await caretShows("redo");

  // Ctrl+U takes the last line's words; Ctrl+Y types them back.
  await userEvent.keyboard("{Control>}u{/Control}");
  expect(field().value.endsWith("pasted a\n")).toBe(true);
  scrollAwayFromCaret();
  await userEvent.keyboard("{Control>}y{/Control}");
  expect(field().value.endsWith("pasted a\npasted b")).toBe(true);
  await caretShows("Ctrl+Y");
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});

import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { CARET_BLINK_MS } from "../../src/renderer/src/app/caretBlink";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { messageBox, messageBoxLocator } from "./prompt";
import { openWindow } from "./window";

/**
 * The text cursor blinks for 10 s after the last key, press or move of
 * focus, then holds steady (docs/renderer.md, "The text cursor"): each blink
 * repaints the window and keeps the graphics process drawing for half a
 * second after it. The captain's pick: "Blink for 10 seconds after typing or
 * a click, then hold steady".
 */

/** How the message box's cursor moves: `auto` blinks, `manual` holds steady. */
function cursor(): string {
  const box = messageBox();
  if (!box) throw new Error("the message box is missing");
  return getComputedStyle(box).getPropertyValue("caret-animation");
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const steadyWithin = (ms: number, message: string) =>
  expect.poll(cursor, { timeout: ms, interval: 100, message }).toBe("manual");

test("the message box's cursor blinks for 10 seconds after a key, a click or focus, then holds steady", async () => {
  const bridge = fakeBridge(subscribed(freshHome()));
  await openWindow(bridge);
  await expect.poll(() => messageBox()?.disabled).toBe(false);

  // Section: a click starts the blink, and a key within the stretch starts it over.
  await userEvent.click(messageBoxLocator());
  expect(document.activeElement).toBe(messageBox());
  expect(cursor(), "just after a click").toBe("auto");
  await wait(CARET_BLINK_MS * 0.6);
  expect(cursor(), "within the click's stretch").toBe("auto");
  await userEvent.keyboard("a");
  await wait(CARET_BLINK_MS * 0.6);
  expect(cursor(), "past the click's stretch, within the key's").toBe("auto");
  await steadyWithin(CARET_BLINK_MS * 0.4 + 2_000, "once the key's stretch ends");

  // Section: steady, a key blinks it again.
  await userEvent.keyboard("b");
  expect(cursor(), "just after a key").toBe("auto");
  await steadyWithin(CARET_BLINK_MS + 2_000, "a stretch after the key");

  // Section: focus coming to the box, as it does when the window comes back to the front.
  messageBox()?.blur();
  messageBox()?.focus();
  expect(cursor(), "just after focus comes to the box").toBe("auto");
  await steadyWithin(CARET_BLINK_MS + 2_000, "a stretch after focus came");

  // Section: steady, a click blinks it again.
  await userEvent.click(messageBoxLocator());
  expect(cursor(), "just after a click").toBe("auto");
  expect(messageBox()?.value).toBe("ab");
  expect([...new Set(bridge.unanswered)]).toEqual([]);
}, 90_000);

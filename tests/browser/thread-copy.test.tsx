import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { answerStack, SHOWN_ENTRY } from "./stack";
import { openWindow } from "./window";

/**
 * Words copied from a card's thread carry no time (#494): the captain
 * triple-clicked the first mate's answer to copy the folder it named, and
 * the paste ended with the line's time glued to the folder.
 */

const TITLE = "Install the new printer profile";
const REPLY = "Which folder is the printer's settings folder?";
const ANSWER = "It is /Library/Printers/Office/Settings on that Mac.";

// Headless Chromium's private clipboard, exercised by the normal keys, never the person's clipboard.
const modifier = navigator.platform.includes("Mac") ? "Meta" : "Control";

/** What the copy key put on the clipboard, read back by pasting it into a field of the test's own. */
async function copied(): Promise<string> {
  await userEvent.keyboard(`{${modifier}>}c{/${modifier}}`);
  const sink = document.createElement("div");
  sink.contentEditable = "true";
  Object.assign(sink.style, {
    position: "fixed",
    left: "0",
    bottom: "0",
    width: "240px",
    height: "40px",
  });
  document.body.append(sink);
  let plain: string | undefined;
  sink.addEventListener(
    "paste",
    (event) => {
      plain = event.clipboardData?.getData("text/plain") ?? "";
      event.preventDefault();
    },
    { once: true },
  );
  await userEvent.click(sink);
  await userEvent.keyboard(`{${modifier}>}v{/${modifier}}`);
  await expect.poll(() => plain).toBeDefined();
  sink.remove();
  return plain ?? "";
}

test("a thread line copied by a triple-click holds its words without the line's time", async () => {
  const home = subscribed(await seededHome({ title: TITLE, reply: REPLY, answer: ANSWER }));
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  await page.viewport(1280, 820);
  await openWindow(bridge);
  await expect.element(page.getByRole("region", { name: TITLE, exact: true })).toBeVisible();
  const answer = () =>
    document.querySelector<HTMLElement>(`${SHOWN_ENTRY} [data-thread-message="firstmate"]`);
  await expect.poll(() => answer()?.textContent ?? "").toContain(ANSWER);

  // The line still shows its time beside the words.
  expect(answer()?.innerText).toMatch(/\d{1,2}:\d{2}/);

  // A triple-click on the words selects the whole line, as a person copying it does.
  await userEvent.tripleClick(page.getByText(ANSWER), { position: { x: 2, y: 6 } });
  expect((await copied()).trimEnd()).toBe(ANSWER);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});

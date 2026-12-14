import * as m from "@shared/i18n/messages.generated";
import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { answerStack, bodyDrawn, cardBodyFrame, inCardBody, inShown, stageAtRest } from "./stack";
import { openWindow } from "./window";

/**
 * Answering a card with Find open leaves the card's body where the person
 * put it (docs/keyboard.md, "Finding in the shown card": only opening the
 * field, new words and a step bring the current match into sight). The bug
 * this holds, from a Vim take of a decision card: the match came into sight
 * in the card's page, which never grew after, so Find kept it "on its way";
 * the first tick changed the footer's answers line, Find read the card again
 * and pulled the body back up to the match, and the next key pulled it back
 * down. Data: a body long enough to scroll, the found words in its first
 * paragraph and its questions at its foot. Completion: after a tick and a
 * pick, each read again by Find, the body has not moved; after a step, the
 * match is in the body's sight again.
 */

const TITLE = "Pick the spring launch plan";
const BODY =
  "<p>Every level is ready except the cave, which needs one more pass.</p>" +
  Array.from(
    { length: 16 },
    (_, i) => `<p>Note ${i + 1}: the build passed its frame budget on every test device.</p>`,
  ).join("") +
  "<fieldset><legend>When should it ship?</legend>" +
  '<label><input type="radio" name="when" value="friday"> This Friday</label>' +
  '<label><input type="radio" name="when" value="next"> Next Friday</label>' +
  "</fieldset>" +
  "<fieldset><legend>Which stores?</legend>" +
  '<label><input type="checkbox" name="stores" value="steam"> Steam</label>' +
  '<label><input type="checkbox" name="stores" value="switch"> Nintendo Switch</label>' +
  "</fieldset>";

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** The box that scrolls the card's page in the window: the nearest scrolling one around its frame. */
function bodyScroller(): HTMLElement {
  const frame = cardBodyFrame(TITLE);
  for (let at = frame?.parentElement; at && at !== document.body; at = at.parentElement) {
    const overflow = getComputedStyle(at).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && at.scrollHeight > at.clientHeight)
      return at;
  }
  throw new Error("The card's body does not scroll");
}

/** The found words' box in the window, from the card's page. */
async function matchBox(): Promise<{ top: number; bottom: number }> {
  const box = await inCardBody(TITLE, () => {
    const range = CSS.highlights.get("inf-find-current")?.values().next().value as
      | Range
      | undefined;
    const rect = range?.getBoundingClientRect();
    return rect ? { top: rect.top, height: rect.height } : null;
  });
  if (!box) throw new Error("The card's page lights no current match");
  const frame = cardBodyFrame(TITLE)?.getBoundingClientRect();
  if (!frame) throw new Error("The card's page is not drawn");
  return { top: frame.top + box.top, bottom: frame.top + box.top + box.height };
}

async function matchInSight(): Promise<boolean> {
  const match = await matchBox();
  const sight = bodyScroller().getBoundingClientRect();
  return match.top >= sight.top && match.bottom <= sight.bottom;
}

test("ticking and picking with Find open leave the card's body where it is", async () => {
  const home = subscribed(await seededHome({ title: TITLE, body: BODY }));
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  // A window whose card body scrolls.
  await page.viewport(1280, 640);
  await openWindow(bridge);
  await expect.element(page.getByRole("region", { name: TITLE, exact: true })).toBeVisible();
  await bodyDrawn(TITLE);
  await stageAtRest();
  const { FrameController } = await import("../../src/renderer/src/plugins/frames/frameController");

  // Every mark Find sends a card's page, so a test can wait until each answer has landed.
  const marks: Promise<unknown>[] = [];
  const findMark = FrameController.prototype.findMark;
  const marking = vi.spyOn(FrameController.prototype, "findMark").mockImplementation(function (
    this: InstanceType<typeof FrameController>,
    ...args: Parameters<typeof findMark>
  ) {
    const answer = findMark.apply(this, args);
    marks.push(answer);
    return answer;
  });
  /** Runs `act`, then returns once Find has read the card again and its page answered. */
  async function readAgainAfter(act: () => Promise<unknown>): Promise<void> {
    const before = marks.length;
    await act();
    await expect.poll(() => marks.length).toBeGreaterThan(before);
    await Promise.all(marks);
    await nextFrame();
    await nextFrame();
  }

  try {
    await userEvent.click(page.getByRole("button", { name: m.uiCardFind(), exact: true }));
    const field = page.getByRole("textbox", { name: m.uiCardFindField(), exact: true });
    await expect.element(field).toHaveFocus();
    await readAgainAfter(() => userEvent.fill(field, "cave"));
    const count = () => inShown("[data-card-find-count]").textContent;
    await expect.poll(count).toBe(m.uiCardFindCount({ current: "1", total: "1" }));
    expect(await matchInSight()).toBe(true);

    // The person scrolls down to the questions; the match leaves sight.
    const scroller = bodyScroller();
    scroller.scrollTop = scroller.scrollHeight;
    await nextFrame();
    await nextFrame();
    const rest = scroller.scrollTop;
    expect(rest).toBeGreaterThan(0);
    expect(await matchInSight()).toBe(false);

    // A tick changes the footer's answers line: Find reads the card again.
    await readAgainAfter(() =>
      inCardBody(TITLE, () =>
        document.querySelector<HTMLInputElement>('input[value="steam"]')?.click(),
      ),
    );
    expect(
      await inCardBody(
        TITLE,
        () => document.querySelector<HTMLInputElement>('input[value="steam"]')?.checked,
      ),
    ).toBe(true);
    expect(scroller.scrollTop).toBe(rest);

    // So does a pick.
    await readAgainAfter(() =>
      inCardBody(TITLE, () =>
        document.querySelector<HTMLInputElement>('input[value="next"]')?.click(),
      ),
    );
    expect(scroller.scrollTop).toBe(rest);
    expect(await matchInSight()).toBe(false);
    await expect.poll(count).toBe(m.uiCardFindCount({ current: "1", total: "1" }));

    // A step still brings the match into sight.
    await userEvent.click(page.getByRole("button", { name: m.uiCardFindNext(), exact: true }));
    await expect.poll(matchInSight).toBe(true);
  } finally {
    marking.mockRestore();
  }
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});

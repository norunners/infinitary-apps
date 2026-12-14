import type { PanelCommand } from "@shared/keyboard";
import { keymapSnapshot, presetKeymap } from "@shared/keymap";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { command, cursorChar, cursorDrawn, strip } from "./cardVisual";
import { seededHome } from "./freshHome";
import { bodyDrawn, inCardBody, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * The captain's report on a card whose options a tradeoff chart draws: "here
 * when i press "space" it doesn't select the option. that's
 * counter-intuitive." Under Vim keys the cursor sat on a chart option's
 * words, and Space scrolled the card instead of picking it. On a chart,
 * } lands on an option's chart words, and Space, a digit and Enter pick the
 * option as they do on a labelled one, and the options' labels the chart
 * moves out of view take no cursor. The seed
 * (tests/helpers/browserHomes/card-cursor-chart.ts) asks two charted
 * questions: "cover" (nothing, words) and "when" (alpha, stable).
 */
const TITLE = "What the release note covers";

/** The chart option the cursor's character sits in, and whether its box draws. */
const underCursor = () =>
  inCardBody(TITLE, () => {
    const el = document.querySelector<HTMLElement>("[data-inf-cursor]");
    if (!el) return null;
    const x = Number.parseFloat(el.style.left) + 2 - window.scrollX;
    const y = Number.parseFloat(el.style.top) + 2 - window.scrollY;
    el.style.visibility = "hidden";
    const under = document.elementFromPoint(x, y);
    el.style.visibility = "";
    return {
      mark:
        under?.closest("[data-inf-tradeoff-pick]")?.getAttribute("data-inf-tradeoff-pick") ?? null,
      height: Number.parseFloat(el.style.height),
    };
  });
const checked = (name: string) =>
  inCardBody(
    TITLE,
    (question) =>
      document.querySelector<HTMLInputElement>(`input[name="${question}"]:checked`)?.value ?? null,
    name,
  );

test("on a tradeoff chart under Vim keys, }, Space, a digit and Enter pick the option under the cursor", async () => {
  const bridge = fakeBridge(await seededHome());
  const vim = { saved: presetKeymap("vim"), unreadable: false };
  bridge.answer("inf:keyboard:keymap", keymapSnapshot(vim, 1));
  bridge.answer("inf:keyboard:panels", (panels) =>
    keymapSnapshot(vim, 1, panels as PanelCommand[]),
  );
  await openSize();
  await openWindow(bridge);
  await bodyDrawn(TITLE);
  await stageAtRest();
  const entry = document.querySelector<HTMLElement>('[data-stage-entry="shown"]');
  if (!entry) throw new Error("missing shown card");
  entry.focus();

  // } lands on the recommended option's words on the chart, not its hidden label, and the strip offers Pick.
  await userEvent.keyboard("w");
  await expect.poll(() => cursorDrawn(TITLE)).toBe(true);
  command(bridge, "cards.next-question");
  await expect.poll(underCursor).toEqual({ mark: "nothing", height: expect.any(Number) });
  expect((await underCursor())?.height).toBeGreaterThan(0);
  await expect.poll(() => strip()?.textContent).toContain("Pick and next");

  // Space picks the chart option under the cursor and leaves the cursor there.
  await userEvent.keyboard(" ");
  await expect.poll(() => checked("cover")).toBe("nothing");
  expect((await underCursor())?.mark).toBe("nothing");

  // 2 picks the second option and carries the cursor to its words on the chart.
  await userEvent.keyboard("2");
  await expect.poll(() => checked("cover")).toBe("words");
  await expect.poll(async () => (await underCursor())?.mark).toBe("words");

  // w past the chart's last words steps through "Only the What's New words, once", the
  // "User experience" axis, then the visible Something else row, never into the
  // options' labels the chart moved out of view.
  const steps: string[] = [];
  for (let presses = 0; presses < 9; presses++) {
    await userEvent.keyboard("w");
    steps.push(await cursorChar(TITLE));
  }
  expect(steps).toEqual(["t", "W", "N", "w", ",", "o", "U", "e", "S"]);
  await userEvent.keyboard("2");
  await expect.poll(async () => (await underCursor())?.mark).toBe("words");

  // Enter keeps that pick and goes to the next question's recommended option on its chart.
  await userEvent.keyboard("{Enter}");
  await expect.poll(async () => (await underCursor())?.mark).toBe("alpha");
  expect(await checked("cover")).toBe("words");
  expect(await checked("when")).toBe(null);

  // Enter on the last question's chart option picks it and goes on to the default button.
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => checked("when")).toBe("alpha");
  await expect
    .poll(() => (document.activeElement as HTMLElement | null)?.textContent ?? "")
    .toContain("Approve");
});

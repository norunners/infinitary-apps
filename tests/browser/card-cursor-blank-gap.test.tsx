import type { PanelCommand } from "@shared/keyboard";
import { keymapSnapshot, presetKeymap } from "@shared/keymap";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { cursorDrawn } from "./cardVisual";
import { seededHome } from "./freshHome";
import { bodyDrawn, inCardBody, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * The captain's report on a merge card: under Vim keys, k from the Checked
 * heading made the cursor vanish. Above that heading sat a Before and After
 * table holding only pictures, and k landed on the line break between the
 * table's section and the heading, which lays out at no size. k now lands on
 * the nearest words above that draw. The seed
 * (tests/helpers/browserHomes/card-cursor-blank-gap.ts) writes that shape.
 */
const TITLE = "Repair merges on its own";

/** The cursor's box and the element under its first character. */
const cursorAt = () =>
  inCardBody(TITLE, () => {
    const el = document.querySelector<HTMLElement>("[data-inf-cursor]");
    if (!el) return null;
    const top = Number.parseFloat(el.style.top);
    const height = Number.parseFloat(el.style.height);
    el.style.visibility = "hidden";
    const under = document.elementFromPoint(
      Number.parseFloat(el.style.left) + 2 - window.scrollX,
      top + 2 - window.scrollY,
    );
    el.style.visibility = "";
    return { top, height, tag: under?.tagName ?? null, text: under?.textContent ?? null };
  });

test("k from a heading under a table of pictures lands on the words above, never on a blank", async () => {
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

  await userEvent.keyboard("w");
  await expect.poll(() => cursorDrawn(TITLE)).toBe(true);
  for (let presses = 0; presses < 12 && (await cursorAt())?.text !== "Checked"; presses++) {
    await userEvent.keyboard("j");
  }
  const heading = await cursorAt();
  expect(heading?.text).toBe("Checked");

  // k lands on the table's column names, the nearest words above, drawn at a line's height.
  await userEvent.keyboard("k");
  await expect.poll(async () => (await cursorAt())?.tag).toBe("TH");
  const header = await cursorAt();
  if (!heading || !header) throw new Error("cursor hidden");
  expect(header.height).toBeGreaterThan(0);
  expect(header.top).toBeLessThan(heading.top);

  // A second k climbs on to the heading above the table.
  await userEvent.keyboard("k");
  await expect.poll(async () => (await cursorAt())?.text).toBe("Before and after");
  expect((await cursorAt())?.height).toBeGreaterThan(0);
});

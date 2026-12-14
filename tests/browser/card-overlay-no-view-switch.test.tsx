import { CARD_OVERLAY_ATTRIBUTE } from "@shared/cardOverlay";
import type { Card } from "@shared/cards";
import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { type FakeBridge, fakeBridge } from "./bridge";
import { seededHome } from "./freshHome";
import { answerStack, stageAtRest } from "./stack";
import { openWindow } from "./window";

/**
 * The card overlay shows only the stack (the captain on the quiet view
 * switch in the floating window: "don't even render this in the floating
 * overlay. over there it should be always the card stack view, with no
 * alternatives"): its pager has no view switch beside it, and neither the
 * list look the window keeps nor a panel wide enough for columns takes the
 * overlay off its one card. Answering a card is where the window's list
 * comes back to rest, so the test answers one.
 */

const TITLES = ["Merge the login fix", "Turn on nightly backups", "Rename the release branch"];
/** The panel's width (`OVERLAY_WIDTH`, src/shared/cardOverlay.ts). */
const PANEL_WIDTH = 592;
/** A panel past the window's widest column band, as on a large display (`columnBand`). */
const WIDE_PANEL = 2400;
const HEIGHT = 900;

/** The overlay at rest on one card, alone: no switch, no resting list, no column beside it. */
async function expectStackAlone(bridge: FakeBridge, title: string, at: string) {
  await expect.element(page.getByRole("region", { name: title, exact: true })).toBeVisible();
  await stageAtRest();
  await expect.element(page.getByRole("button", { name: "Next card", exact: true })).toBeVisible();
  expect(document.querySelector("[data-card-view-switch]"), `a view switch ${at}`).toBeNull();
  expect(document.querySelector("[data-card-list-resting]"), `a resting list ${at}`).toBeNull();
  expect(document.querySelector('[data-window-region="column"]'), `a column ${at}`).toBeNull();
  expect([...new Set(bridge.unanswered)]).toEqual([]);
}

test("the overlay shows its cards one at a time, with no view switch, while the window keeps the list, on a panel of any width", async () => {
  const seeded = await seededHome({ titles: TITLES });
  const prefs = seeded["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const home = {
    ...seeded,
    "inf:shell:preferences": {
      ...prefs,
      appearance: { ...prefs.appearance, cardView: "list" as const, sideBySideViews: true },
    },
  };
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  // The core takes an answered card off its list and tells every view.
  let cards = home["inf:cards:list"] as Card[];
  bridge.answer("inf:cards:act", (id) => {
    cards = cards.filter((card) => card.id !== id);
    const held = cards;
    bridge.answer("inf:cards:list", held);
    setTimeout(() => bridge.push("inf:cards", held));
    return {};
  });
  bridge.answer("inf:overlay:start", { cardId: null });
  bridge.answer("inf:overlay:ready", { ok: true });
  bridge.answer("inf:overlay:pointer", { ok: true });
  bridge.answer("inf:overlay:wide", { ok: true });
  bridge.answer("inf:overlay:hide", { ok: true });
  document.documentElement.setAttribute(CARD_OVERLAY_ATTRIBUTE, "");
  await page.viewport(PANEL_WIDTH, HEIGHT);
  await openWindow(bridge);
  await expectStackAlone(bridge, TITLES[0] ?? "", "on opening");

  await userEvent.click(page.getByRole("button", { name: "Approve", exact: true }));
  await expectStackAlone(bridge, TITLES[1] ?? "", "after a card is answered");

  await page.viewport(WIDE_PANEL, HEIGHT);
  await expectStackAlone(bridge, TITLES[1] ?? "", "on a wide panel");
});

import type { Card } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome } from "./freshHome";
import { answerStack, bodyDrawn, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * INF-13019, the captain: "the \"1 new\" mark won't go away and isn't
 * clickable". When the shown card is the only new one, "1 new" is a button
 * that sends its sighting at once, the press itself saying someone is there,
 * so it works from the keyboard even in a window that never counted as in front.
 */

const TITLE = "Sampler result";

function listedCard(home: Awaited<ReturnType<typeof seededHome>>): Card {
  const listed = home["inf:cards:list"];
  if (!Array.isArray(listed) || listed.length !== 1)
    throw new Error("The seeded home lists no single card");
  return listed[0] as Card;
}

const newButton = () => document.querySelector<HTMLButtonElement>("[data-card-new]");

test('pressing the shown card\'s own "1 new" by the keyboard marks it read', async () => {
  const home = await seededHome({ title: TITLE });
  const card = listedCard(home);
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  // The window never counts as in front, so no sighting goes on its own.
  Object.defineProperty(document, "hasFocus", { configurable: true, value: () => false });
  window.dispatchEvent(new Event("blur"));
  try {
    await openSize();
    await openWindow(bridge);
    await bodyDrawn(TITLE);
    await stageAtRest();
    await expect.poll(() => newButton()?.textContent).toBe(m.uiCardStackNew({ count: 1 }));
    expect(newButton()?.getAttribute("aria-description")).toBe(m.uiCardStackMarkShownRead());
    expect(bridge.requests("inf:cards:seen-update")).toEqual([]);

    newButton()?.focus();
    await userEvent.keyboard("{Enter}");

    await expect
      .poll(() => bridge.requests("inf:cards:seen-update"))
      .toEqual([[card.id, card.lifecycleId, card.currentUpdateId]]);
    await expect.poll(() => newButton()).toBeNull();
  } finally {
    Reflect.deleteProperty(document, "hasFocus");
  }
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});

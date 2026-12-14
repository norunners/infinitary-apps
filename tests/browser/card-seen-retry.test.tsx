import type { Card } from "@shared/cards";
import { expect, test } from "vitest";
import { fakeBridge } from "./bridge";
import { seededHome } from "./freshHome";
import { answerStack, bodyDrawn, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * INF-13019: a sighting the first mate did not take was never sent again, so
 * the card the captain was reading stayed "1 new". While the same update
 * stays drawn in front with someone there, the window sends it again.
 */

const TITLE = "Sampler result";

function listedCard(home: Awaited<ReturnType<typeof seededHome>>): Card {
  const listed = home["inf:cards:list"];
  if (!Array.isArray(listed) || listed.length !== 1)
    throw new Error("The seeded home lists no single card");
  return listed[0] as Card;
}

const newMark = () =>
  [...document.querySelectorAll('[role="status"]')].find((el) =>
    /^\d+ new$/.test(el.textContent ?? ""),
  );

test("a refused sighting of the shown card goes again, and the card then reads as seen", async () => {
  const home = await seededHome({ title: TITLE });
  const card = listedCard(home);
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  let refusals = 1;
  bridge.answer("inf:cards:seen-update", () => {
    if (refusals > 0) {
      refusals -= 1;
      throw new Error("The link to the first mate dropped");
    }
    return { ok: true };
  });
  Object.defineProperty(document, "hasFocus", { configurable: true, value: () => true });
  try {
    await openSize();
    await openWindow(bridge);
    await bodyDrawn(TITLE);
    await stageAtRest();

    const sighting = [card.id, card.lifecycleId, card.currentUpdateId];
    await expect.poll(() => bridge.requests("inf:cards:seen-update")).toEqual([sighting]);
    // Refused, the card is new again until the sighting goes again.
    await expect.poll(() => newMark()?.textContent).toBe("1 new");
    await expect
      .poll(() => bridge.requests("inf:cards:seen-update"), { timeout: 10_000 })
      .toEqual([sighting, sighting]);
    await expect.poll(() => newMark()).toBeUndefined();
  } finally {
    Reflect.deleteProperty(document, "hasFocus");
  }
});

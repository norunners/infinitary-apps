import type { Card } from "@shared/cards";
import type { Appearance, ShellPreferences } from "@shared/preferences";
import type { TaskBoard } from "@shared/tasks";
import { expect, test } from "vitest";
import { stackEntry } from "../../src/renderer/src/app/stack";
import { useShellStore } from "../../src/renderer/src/app/store";
import { openTask } from "../../src/renderer/src/plugins/point/openTask";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * With Default card size at Maximized every entry opens maximized, and only
 * Restore, Escape and Go to the main message restore a visit
 * (docs/card-authoring.md, "Default card size"). An outside report (#1321)
 * found a Now panel row's card opening at its usual size: the row points at
 * its task's card through `openTask`, as the panel's point does after its
 * click gate, and pointing at the card already in front, or at a put-aside
 * card brought back onto an empty stage, restored it.
 */

const maximized = () => document.querySelector("[data-card-layer][data-card-maximized]") !== null;
const front = () => stackEntry(useShellStore.getState())?.id ?? null;

/** The row of the task waiting on `cardId`, as the Now panel's row hands it on. */
function rowOf(board: TaskBoard, cardId: string): { taskId: string; cardId: string } {
  const listed = board.tasks.find((t) => t.waitingCardId === cardId);
  if (!listed) throw new Error(`The board lists no task waiting on ${cardId}`);
  return { taskId: listed.id, cardId };
}

test("a Now panel row keeps a maximized card maximized when it points at the card in front or brings a put-aside one back", async () => {
  const home = subscribed(await seededHome());
  const board = home["inf:tasks:board"] as TaskBoard;
  const bridge = fakeBridge(home);
  const listed = home["inf:cards:list"];
  if (!Array.isArray(listed)) throw new Error("The home reads no cards");
  let cards = listed as Card[];
  bridge.answer("inf:cards:list", () => cards);
  bridge.answer("inf:cards:minimize", (id, minimized) => {
    cards = cards.map((card) => {
      if (card.id !== id) return card;
      const { minimized: _was, ...rest } = card;
      return (minimized ? { ...rest, minimized: true } : rest) as Card;
    });
    return { ok: true };
  });
  bridge.answer("inf:cards:seen-update", { ok: true });
  const read = home["inf:settings:appearance:get"] as Appearance;
  const appearance: Appearance = { ...read, defaultCardSize: "maximized" };
  bridge.answer("inf:settings:appearance:get", () => appearance);
  const prefs = home["inf:shell:preferences"] as ShellPreferences;
  bridge.answer("inf:shell:preferences", () => ({ ...prefs, appearance }));
  await openSize();
  await openWindow(bridge);

  // The seed's one card on the stage, and the one it put aside.
  const shownCard = cards.find((card) => !card.minimized)?.id;
  const asideCard = cards.find((card) => card.minimized)?.id;
  if (!shownCard || !asideCard) throw new Error("The home seeds no shown and put-aside card");

  // Section: the waiting card opens maximized.
  await expect.poll(front).toBe(shownCard);
  await stageAtRest();
  await expect.poll(maximized).toBe(true);

  // Section: its row points at the card already in front, which stays maximized.
  await openTask(rowOf(board, shownCard));
  await stageAtRest();
  expect(front()).toBe(shownCard);
  expect(maximized()).toBe(true);

  // Section: with every card put aside, a row brings its put-aside card back maximized.
  cards = cards.map((card) => ({ ...card, minimized: true }) as Card);
  bridge.push("inf:cards", cards);
  await expect.poll(front).toBeNull();
  await openTask(rowOf(board, asideCard));
  await expect.poll(front).toBe(asideCard);
  await stageAtRest();
  expect(maximized()).toBe(true);
});

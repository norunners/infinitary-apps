import type { Card } from "@shared/cards";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { reconcileStack, shownEntry } from "./stack";
import { useShellStore } from "./store";
import { card, DECIDE, resetShell } from "./storeTestKit";

// The approved plan for the captain's ask (INF-11095): a task priority change
// re-sorts the stack the core sends "without moving the card on screen". The
// rule: a push that only reorders the stack never changes the shown card.
// A bounded check: every stack of one to five cards, every card shown, and
// every order of the same cards the core could send next, run on the window's
// own store and `reconcileStack`.

const BOUND = 5;

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, index) =>
    permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [
      item,
      ...rest,
    ]),
  );
}

beforeEach(resetShell);
afterEach(resetShell);

describe("a reorder never changes the shown card", () => {
  it(`keeps the shown card for every reorder of every stack up to ${BOUND} cards`, () => {
    let cases = 0;
    for (let size = 1; size <= BOUND; size++) {
      const stack: Card[] = Array.from({ length: size }, (_, index) =>
        card({
          id: `card-${index}`,
          status: "ready",
          title: `Card ${index}`,
          actions: index % 2 === 0 ? DECIDE : [],
          createdAt: 1_000 + index,
        }),
      );
      for (let shown = 0; shown < size; shown++)
        for (const order of permutations(stack)) {
          resetShell();
          const store = useShellStore.getState();
          store.applyCards(stack);
          for (let step = 0; step < shown; step++) useShellStore.getState().nextCard();
          const before = shownEntry(useShellStore.getState())?.id;
          expect(before).toBe(`card-${shown}`);
          const reconciled = reconcileStack(useShellStore.getState(), order);
          expect(reconciled.lostCard).toBe(false);
          useShellStore.getState().applyCards(order);
          expect(shownEntry(useShellStore.getState())?.id, order.map((c) => c.id).join()).toBe(
            before,
          );
          cases++;
        }
    }
    // Every shown card of every order: 1 + 2*2 + 3*6 + 4*24 + 5*120.
    expect(cases).toBe(719);
  });
});

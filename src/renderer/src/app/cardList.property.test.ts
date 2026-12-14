import type { Card } from "@shared/cards";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type ConversationEntry,
  conversationShown,
  LIST_LEAST,
  listLines,
  type OpenRecord,
  reconcileStack,
  type StackState,
  shownEntry,
  stackOf,
} from "./stack";
import { useShellStore } from "./store";
import { card, DECIDE, resetShell } from "./storeTestKit";

// The card list view (the captain's ask on INF-8704: "switch between the
// stack view and the list view ... jump straight to a card i want to handle
// - once i dealt with that card, it comes back to the list view"), and the
// approved plan's two rules: the list draws the stack's entries in the
// pager's order, and an entry open in front of the list returns to it once
// it leaves - to the conversation first when the conversation opened it.

/** A small seeded generator (mulberry32), so every run tries the same cases. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pickFrom = <T>(next: () => number, items: readonly T[]): T =>
  items[Math.floor(next() * items.length)] as T;

const T0 = Date.UTC(2026, 10, 2, 9, 0);
const CASES = 400;

/** A stack as people meet it: decisions and notes from the crew and the first mate, some put aside. */
function stackCards(next: () => number, count: number): Card[] {
  return Array.from({ length: count }, (_, index) =>
    card({
      id: `card-${index}`,
      status: "ready",
      title: `Card ${index}`,
      author: pickFrom(next, ["crewmate", "firstmate", "host"] as const),
      priority: pickFrom(next, [10, 20, 30]),
      actions: next() < 0.6 ? DECIDE : [],
      createdAt: T0 + Math.floor(next() * 86_400_000),
      ...(next() < 0.2 ? { minimized: true } : {}),
    }),
  );
}

/** Views the window holds at the front: a task's record, opened from a card or not. */
function heldViews(next: () => number, cards: readonly Card[]): OpenRecord[] {
  const records: OpenRecord[] = [];
  if (next() < 0.4) {
    const from = next() < 0.5 ? cards[Math.floor(next() * cards.length)] : undefined;
    records.push({ taskId: "task-1", ...(from ? { from: { cardId: from.id } } : {}) });
  }
  return records;
}

beforeEach(resetShell);
afterEach(resetShell);

describe("the list's order", () => {
  it("draws every entry of the stack and nothing else, each row opening the card at its pager place", async () => {
    // Read after the store, which builds the stack's slice from it.
    const { cardsPutAside } = await import("./stackActions");
    const next = seededRandom(8704);
    for (let run = 0; run < CASES; run++) {
      resetShell();
      const cards = stackCards(next, 1 + Math.floor(next() * 7));
      const records = heldViews(next, cards);
      useShellStore.setState({
        cards,
        records,
        cardsSeeded: true,
        cardView: "list",
        listOpen: false,
      });
      const s = useShellStore.getState();
      const { entries, aside } = listLines(s, cardsPutAside(s));
      const onStack = cards.filter((item) => !item.minimized).map((item) => item.id);
      const held = records.map(() => "record:task-1");
      expect(new Set(entries.map((entry) => entry.id))).toEqual(new Set([...held, ...onStack]));
      expect(entries).toHaveLength(held.length + onStack.length);
      // Put aside, newest first.
      expect(aside.map((item) => item.id)).toEqual(
        cards
          .filter((item) => item.minimized)
          .sort((a, b) => b.createdAt - a.createdAt)
          .map((item) => item.id),
      );
      entries.forEach((entry, row) => {
        useShellStore.getState().openListRow(row);
        const now = useShellStore.getState();
        // The pager reads `cardIndex + 1 / count`: the row's place is the pager's.
        expect(now.cardIndex).toBe(row);
        expect(shownEntry(now)?.id).toBe(entry.id);
        expect(now.listOpen).toBe(true);
        useShellStore.getState().showList();
      });
    }
  });
});

describe("a lone entry", () => {
  it("shows open whenever the list is asked for, from the switch or going back, and the list rests with two or more", () => {
    const next = seededRandom(8743);
    for (let run = 0; run < CASES; run++) {
      resetShell();
      const cards = stackCards(next, 1 + Math.floor(next() * 3)).map((item) => ({
        ...item,
        minimized: undefined,
      }));
      const records = heldViews(next, cards);
      useShellStore.setState({
        cards,
        records,
        cardsSeeded: true,
        cardView: next() < 0.5 ? "list" : "stack",
        listOpen: next() < 0.5,
      });
      const lone = records.length + cards.length < LIST_LEAST;
      // The switch, as ⇧⌘U or the List segment sends it.
      useShellStore.getState().setCardView("list");
      expect(useShellStore.getState().listOpen).toBe(lone);
      // Back to the list, as Esc from a card opened from it sends it.
      useShellStore.setState({ listOpen: true });
      useShellStore.getState().showList();
      expect(useShellStore.getState().listOpen).toBe(lone);
    }
  });
});

describe("the return rule", () => {
  it("shows the list, lit where the stack would show a card, once the open entry leaves; the conversation that opened it first", () => {
    const next = seededRandom(1460);
    for (let run = 0; run < CASES; run++) {
      const cards = stackCards(next, 2 + Math.floor(next() * 5)).map((item) => ({
        ...item,
        minimized: undefined,
      }));
      // The conversation: none, shown, or standing behind a card one of
      // its tiles opened, with the list as it stood when the tile was pressed.
      const opened = next() < 0.3 ? pickFrom(next, cards).id : undefined;
      const tilePressedOnOpenList = next() < 0.5;
      const conversation: ConversationEntry | null = opened
        ? { opened, listOpen: tilePressedOnOpenList }
        : next() < 0.3
          ? {}
          : null;
      const prev: StackState = {
        cards,
        records: [],
        cardIndex: Math.floor(next() * cards.length),
        unreadCardIds: cards.filter(() => next() < 0.5).map((item) => item.id),
        heldBackCardIds: [],
        cardsSeeded: true,
        cardView: "list",
        // A tile's card is shown open in front of the list.
        listOpen: opened ? true : next() < 0.7,
        conversation,
      };
      const active = stackOf(prev)[prev.cardIndex];
      // The owner's next list: some cards handled, the shown one often, and maybe one new.
      const kept = cards.filter((item) => (item.id === active?.id ? next() < 0.4 : next() < 0.75));
      const arriving = next() < 0.3 ? [card({ id: "new", status: "ready", createdAt: T0 })] : [];
      const after = [...arriving, ...kept];

      const list = reconcileStack(prev, after).state;
      const stack = reconcileStack({ ...prev, cardView: "stack" }, after).state;
      const lit = stackOf({ ...list, cards: after, records: list.records ?? [] });
      const stays = after.some((item) => item.id === active?.id);

      // Whatever happens, the list lights the entry the stack view would show.
      expect(list.cardIndex).toBe(stack.cardIndex);
      if (lit.length < LIST_LEAST) {
        // A lone entry shows open, as the stack shows it.
        expect(list.listOpen).toBe(true);
      } else if (stays) {
        // Arrivals, departures elsewhere and replies move nothing.
        expect(list.listOpen).toBe(prev.listOpen);
      } else if (opened !== undefined && opened === active?.id) {
        // A card a conversation tile opened returns to the conversation,
        // over the list as it stood when the tile was pressed.
        expect(list.listOpen).toBe(tilePressedOnOpenList);
      } else {
        expect(list.listOpen).toBe(false);
      }
      if (opened !== undefined && opened === active?.id && !stays) {
        expect(list.conversation).toEqual({ opened: undefined });
        expect(conversationShown(list)).toBe(true);
      } else {
        // The state names the conversation only when it changes.
        expect("conversation" in list ? list.conversation : conversation).toBe(conversation);
      }
      // A row only lit on the resting list is still new.
      const litId = lit[list.cardIndex]?.id;
      if (!list.listOpen && litId && prev.unreadCardIds.includes(litId))
        expect(list.unreadCardIds).toContain(litId);
    }
  });

  it("shows the list once a held view open in front of it is put away, unless it returns to its card; a lit held row put away opens nothing", () => {
    const next = seededRandom(4460);
    for (let run = 0; run < CASES; run++) {
      resetShell();
      const cards = stackCards(next, 1 + Math.floor(next() * 5)).map((item) => ({
        ...item,
        minimized: undefined,
      }));
      const from = next() < 0.5 ? pickFrom(next, cards) : undefined;
      const records: OpenRecord[] = [
        { taskId: "task-1", ...(from ? { from: { cardId: from.id } } : {}) },
      ];
      const unreadCardIds = cards.filter(() => next() < 0.5).map((item) => item.id);
      const base = { cards, records, cardIndex: 0, unreadCardIds, cardsSeeded: true };

      useShellStore.setState({ ...base, cardView: "stack" });
      useShellStore.getState().closeRecord();
      const stack = useShellStore.getState();

      resetShell();
      const open = next() < 0.5;
      useShellStore.setState({ ...base, cardView: "list", listOpen: open });
      useShellStore.getState().closeRecord();
      const list = useShellStore.getState();

      expect(list.cardIndex).toBe(stack.cardIndex);
      const lone = stackOf(list).length < LIST_LEAST;
      expect(list.listOpen).toBe(lone || (open && from !== undefined));
      const litId = shownEntry(list)?.id;
      if (!list.listOpen && litId && unreadCardIds.includes(litId))
        expect(list.unreadCardIds).toContain(litId);
    }
  });
});

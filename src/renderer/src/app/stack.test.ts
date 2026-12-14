import { describe, expect, it } from "vitest";
import { centerView, offeredViews, shownCard, viewBeside } from "./stack";
import { card, DECIDE } from "./storeTestKit";

describe("shownCard", () => {
  it("picks the card at cardIndex among visible cards", () => {
    const stack = [
      card({ id: "n1", status: "ready", title: "One", body: "a" }),
      card({ id: "n2", status: "ready", actions: DECIDE, title: "Two", body: "b" }),
    ];
    expect(shownCard(stack, 0)?.id).toBe("n1");
    expect(shownCard(stack, 1)?.id).toBe("n2");
    expect(shownCard(stack, 9)?.id).toBe("n2");
  });
});

describe("the center views", () => {
  // INF-10197's approved plan: one row, List · Stack · Conversation; List leaves
  // with fewer than two cards, and the ends of the row stop the walk.
  const decision = (id: string) => card({ id, status: "ready", actions: DECIDE });

  it("offers the list only with two cards or more, and stops at either end", () => {
    const one = { cards: [decision("a")], heldBackCardIds: [], records: [] };
    const two = { ...one, cards: [decision("a"), decision("b")] };
    expect(offeredViews(one)).toEqual(["stack", "conversation"]);
    expect(offeredViews(two)).toEqual(["list", "stack", "conversation"]);
    expect(viewBeside(offeredViews(one), "stack", -1)).toBeUndefined();
    expect(viewBeside(offeredViews(two), "stack", -1)).toBe("list");
    expect(viewBeside(offeredViews(two), "conversation", 1)).toBeUndefined();
  });

  it("names the conversation while it is shown, and the stack while a card it opened is", () => {
    const s = { cards: [decision("a"), decision("b")], heldBackCardIds: [], records: [] };
    expect(centerView({ ...s, conversation: {} })).toBe("conversation");
    expect(centerView({ ...s, conversation: { opened: "a" } })).toBe("stack");
    expect(centerView({ ...s, conversation: null, cardView: "list" })).toBe("list");
  });
});

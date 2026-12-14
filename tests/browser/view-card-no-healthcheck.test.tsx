import type { CardNote } from "@shared/cardNotes";
import type { Card, CardAction } from "@shared/cards";
import type { ThisMac } from "@shared/devices";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { bodyDrawn, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * INF-10325's approved plan, part health-checks-once, from an outside request
 * about slow clicks on a computer that controls the first mate's over a
 * high-latency link: a card shown, seen and answered there asks the first
 * mate's computer no healthcheck. The window reads what that computer takes
 * from `ThisMac`, which the view's program fills from each welcome
 * (docs/view.md, "What the cards there read"; the welcome side is
 * `src/main/view/viewBackend.test.ts`). The healthcheck here never answers, so
 * a sighting or a press that waits on it never goes; the press carries a note
 * from the card's field, the path that asked before.
 */

const TITLE = "Pick the harbour";
const BODY_WORDS = "The south harbour is open after the tide.";
const SOUTH: CardAction = { id: "south", label: "South harbour", default: true };

/** A computer controlling the first mate on Mac mini, whose welcome listed every card change. */
const VIEW: ThisMac = {
  role: "view",
  name: "Mac mini",
  address: "192.168.1.20",
  joinedAt: Date.now() - 3_600_000,
  contact: "in-reach",
  readOnly: null,
  heardAt: Date.now(),
  caughtUp: 0,
  cardAnnotations: true,
  notePlaces: true,
  choiceAttachments: true,
  crewmateFiles: true,
  seenUpdates: true,
  cardDrafts: true,
};

const NOTE: CardNote = {
  start: 0,
  key: "p:0",
  kind: "paragraph",
  excerpt: BODY_WORDS,
  comment: "Only after the evening tide",
  line: 1,
};

test("a card shown, seen and answered with a note on a view asks its home no healthcheck", async () => {
  const home = subscribed(
    await seededHome({ title: TITLE, body: `<p>${BODY_WORDS}</p>`, actions: [SOUTH] }),
  );
  const card = (home["inf:cards:list"] as Card[]).find((each) => each.title === TITLE) as Card;
  const bridge = fakeBridge(home);
  bridge.answer("inf:devices:this-mac", VIEW);
  bridge.answer("inf:app:healthcheck", () => new Promise(() => {}));
  bridge.answer("inf:cards:seen-update", { ok: true });
  bridge.answer("inf:cards:act", {});
  await openSize();
  await openWindow(bridge);
  // Its key hint joins the name once a note waits in the field.
  const button = page.getByRole("button", { name: new RegExp(`^${SOUTH.label}`) });
  await expect.element(button).toBeVisible();
  await bodyDrawn(TITLE);
  await stageAtRest();

  // Seen: the sighting goes as one request, with no healthcheck before it.
  await expect.poll(() => bridge.requests("inf:cards:seen-update").length).toBeGreaterThan(0);
  expect(bridge.requests("inf:cards:seen-update")[0]?.[0]).toBe(card.id);

  // Answered: a note waiting in the card's field goes with the press.
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  useShellStore.setState((s) => ({ replyNotes: { ...s.replyNotes, [card.id]: [NOTE] } }));
  await userEvent.click(button);
  await expect.poll(() => bridge.requests("inf:cards:act").length).toBe(1);
  const [cardId, actionId, , value] = bridge.requests("inf:cards:act")[0] ?? [];
  expect([cardId, actionId]).toEqual([card.id, SOUTH.id]);
  expect((value as { notes?: CardNote[] } | undefined)?.notes?.map((n) => n.comment)).toEqual([
    NOTE.comment,
  ]);

  expect(bridge.requests("inf:app:healthcheck")).toEqual([]);
});

import type { ConversationPageRequest, ConversationRound } from "@shared/conversation";
import { CREWMATE_WORDS } from "@shared/crewTranscript";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { CREWMATE_FILES_TASK as TASK_ID } from "../fixtures/crewmateTabFiles";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * A long conversation draws only the rounds near its box (the long-lists
 * part of the plan for long tasks: "make both conversation lists draw only
 * the rows on screen") and keeps what it did when it drew every round
 * (docs/composer.md, "The conversation"): Find in this card finds in every
 * round read, the reader's place holds while rounds above are drawn for the
 * first time, and coming back from another entry lands on the round left.
 */

const ROUNDS = 400;
const PAGE = 100;

/** A reply of one to eight sentences, so rounds stand at many heights, as real replies do. */
const replyOf = (n: number) =>
  Array.from(
    { length: 1 + (n % 8) },
    (_, i) => `The gauge read ${(2 + ((n + i) % 7) * 0.3).toFixed(1)} m at harbour mark ${n}.`,
  ).join(" ");

/** Every round, newest first, as the core pages them; every other one a line typed under a card. */
const rounds: ConversationRound[] = Array.from({ length: ROUNDS }, (_, i) => {
  const n = ROUNDS - i;
  const at = Date.UTC(2026, 10, 1) + n * 90_000;
  if (n % 2 === 0)
    return {
      id: `r${n}`,
      at,
      kind: "message",
      you: `How deep is the harbour at reading ${n}?`,
      reply: { text: replyOf(n), eligibility: "completed" },
    };
  return {
    id: `r${n}`,
    at,
    kind: "reply",
    card: { id: `card-${n}`, title: `Gauge reading ${n}`, presentation: "note" },
    you: `Keep reading ${n} in the log.`,
    answer: { who: "firstmate", text: replyOf(n), at: at + 1_000 },
  };
});

const frames = () =>
  new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(undefined))));

test("a long conversation draws the rounds near its box and keeps Find and the reader's place", async () => {
  const bridge = fakeBridge(subscribed(await seededHome()));
  // Older pages never come, so the hundred newest stay the rounds read and most are never drawn.
  const older = new Promise<void>(() => {});
  bridge.answer("inf:conversation:thread", async (request?: ConversationPageRequest) => {
    const from = request?.before ? rounds.findIndex((r) => r.id === request.before?.id) + 1 : 0;
    if (from > 0) await older;
    return { rounds: rounds.slice(from, from + PAGE), more: from + PAGE < ROUNDS };
  });
  await openSize();
  await openWindow(bridge);
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  const find = await import("../../src/renderer/src/cards/cardFind");
  useShellStore.getState().openConversation();
  const list = () => document.querySelector<HTMLElement>("[data-conversation-rounds]");
  await expect.poll(() => list()?.getAttribute("data-conversation-rounds")).toBe(`${PAGE}`);
  await stageAtRest();
  const scroller = () => {
    let at = document.querySelector("[data-conversation]")?.parentElement ?? null;
    while (
      at &&
      !(at.scrollHeight > at.clientHeight + 1 && getComputedStyle(at).overflowY !== "visible")
    )
      at = at.parentElement;
    if (!at) throw new Error("No scroller holds the conversation");
    return at;
  };
  const drawn = () => [
    ...(list()?.querySelectorAll<HTMLElement>("[data-conversation-round]") ?? []),
  ];
  const roundAt = (id: string) =>
    list()?.querySelector<HTMLElement>(`[data-conversation-round="${CSS.escape(id)}"]`) ?? null;
  /** The first drawn round whose top is in the box, and where it stands. */
  const anchor = () => {
    const box = scroller().getBoundingClientRect();
    const round = drawn().find((r) => r.getBoundingClientRect().top >= box.top);
    if (!round) throw new Error("No round in the box");
    return { id: round.dataset.conversationRound ?? "", top: round.getBoundingClientRect().top };
  };

  // It opens at its newest round, drawing a screenful or so of the hundred read.
  await expect.poll(() => roundAt("r400") !== null).toBe(true);
  expect(drawn().length).toBeLessThan(40);
  expect(roundAt("r310")).toBeNull();

  // Scrolling up through rounds never drawn, each drawn round stays where the scroll put it:
  // their heights, unlike the estimate, never move what the reader sees.
  for (let step = 0; step < 12; step += 1) {
    const was = anchor();
    scroller().scrollTop -= 300;
    await frames();
    await frames();
    const now = roundAt(was.id)?.getBoundingClientRect().top;
    expect(now, `round ${was.id} after step ${step}`).toBeDefined();
    expect(
      Math.abs((now ?? 0) - (was.top + 300)),
      `round ${was.id} moved by more than the scroll`,
    ).toBeLessThan(2);
  }

  // Find in this card finds in a round read but not drawn, as it did when every round drew.
  // The words come after the field has opened, as a person types them.
  find.openCardFind(false);
  await frames();
  find.setCardFindWords("harbour mark 310.");
  await expect.poll(() => find.useCardFind.getState().total).toBeGreaterThan(0);
  await expect
    .poll(() => roundAt("r310")?.getBoundingClientRect().top ?? Infinity)
    .toBeLessThan(scroller().getBoundingClientRect().bottom);
  find.closeCardFind();
  // Closed, it draws only the rounds near the one it found again.
  await expect.poll(() => drawn().length).toBeLessThan(40);
  expect(roundAt("r310")).not.toBeNull();

  // Another entry over the conversation and back: it lands on the round the reader left,
  // read from the middle, with rounds of every height above it.
  scroller().scrollTop = scroller().scrollHeight / 2;
  await frames();
  await frames();
  const left = anchor();
  useShellStore.getState().openCrewmateView(TASK_ID);
  await expect.element(page.getByRole("textbox", { name: CREWMATE_WORDS.field })).toBeVisible();
  await expect.poll(list).toBeNull();
  useShellStore.getState().closeCrewmateView(TASK_ID);
  await expect.poll(() => roundAt(left.id) !== null).toBe(true);
  await stageAtRest();
  await frames();
  expect(Math.abs((roundAt(left.id)?.getBoundingClientRect().top ?? 0) - left.top)).toBeLessThan(2);
});

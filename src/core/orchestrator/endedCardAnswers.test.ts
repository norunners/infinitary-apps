/**
 * A reply under an ended card goes to its author as under an open card
 * (docs/card-authoring.md, "A card its author ended while the captain had
 * seen it"). Outside issue #364 found the author could not answer it: the
 * first mate heard the captain's words with no card named, its closing
 * words never reached the thread, an answer naming the captain's message was
 * refused as written on a closed card, and the answer check's retry named
 * the card by its id. The cases replay that issue: the captain sends a
 * follow-up from the message box of a card its author ended while they had
 * it in front of them.
 */

import { describe, expect, it, vi } from "vitest";
import {
  decodeContext,
  drained,
  fakeClockEachTest,
  setup,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { cardLookups } from "./answerDeliveryCheck";

fakeClockEachTest();

const TITLE = "The lab plan is already in your project";
const FOLLOWUP = "one more thing about the lab plan: who builds it";
const ANSWER = "Crewmate twelve builds the lab plan.";

/** The first mate's own card, seen by the captain and then ended by the first mate. */
async function endedFirstmateCard() {
  const h = setup();
  h.supervisor.addFirstmateCard({
    title: TITLE,
    body: "<p>The lab plan is planned in your project already.</p>",
    actions: [{ id: "ok", label: "That's what I meant", default: true }],
  });
  const card = h.supervisor.cards.snapshot()[0];
  if (!card?.offerId) throw new Error("the first mate's card did not go up");
  h.supervisor.cards.seen(card.id, card.offerId);
  h.supervisor.closeCard(card.id, { kind: "firstmate" }, "The plan is being built.");
  if (!h.supervisor.cards.ended.has(card.id)) throw new Error("the card did not stay up ended");
  h.supervisor.cardActions.replyToCard(card.id, FOLLOWUP);
  await drained(h.session, 1);
  const asked = h.supervisor.cards.thread(card.id).messages.at(-1);
  if (asked?.who !== "captain") throw new Error("the captain's follow-up is not in the thread");
  return { ...h, card, asked: asked.id };
}

describe("a reply under an ended card reaches its author as under an open one (#364)", () => {
  it("serves the first mate the card it is about and how to answer it, with no sign-off", async () => {
    const h = await endedFirstmateCard();
    const about = decodeContext(h.session.prompts[0] as string).about;
    expect(about).toContain(`about: card ${h.card.id}`);
    expect(about).toContain("stays on the captain's screen marked ended");
    expect(about).toContain(`answers_message ${h.asked}`);
    // The card already ended, so there is nothing left to sign off.
    expect(about).not.toContain("signs_off");
    expect(h.supervisor.cards.owed(h.card.id)).toBe("firstmate");
  });

  it("takes the first mate's answer naming the captain's message in the card's thread", async () => {
    const h = await endedFirstmateCard();
    const result = await toolsOf(h.specs)
      .get("emit_card")
      ?.execute("c1", { id: h.card.id, title: TITLE, reply: ANSWER, answers_message: h.asked });
    expect(result?.content[0]?.text).toContain(
      `it answers the captain's message ${h.asked} and ends that question`,
    );
    const line = h.supervisor.cards.thread(h.card.id).messages.at(-1);
    expect(line).toMatchObject({ who: "firstmate", text: ANSWER, answersMessage: h.asked });
    expect(line?.clarification).toBeUndefined();
    expect(h.supervisor.cards.owed(h.card.id)).toBe("closed");
    // The card stays up ended; the answer did not put it back as an open card.
    expect(h.supervisor.cards.ended.has(h.card.id)).toBe(true);
    expect(h.supervisor.cards.snapshot().some((card) => card.id === h.card.id)).toBe(false);
  });

  it("writes the first mate's closing words under the ended card", async () => {
    const h = await endedFirstmateCard();
    h.session.emitTurnEnd(ANSWER);
    h.session.resolveNextPrompt();
    await vi.waitFor(() =>
      expect(h.supervisor.cards.thread(h.card.id).messages.at(-1)).toMatchObject({
        who: "firstmate",
        text: ANSWER,
      }),
    );
  });

  it("names the ended card by its title for the answer check", async () => {
    const h = await endedFirstmateCard();
    expect(cardLookups(h.supervisor.cards).cardTitle(h.card.id)).toBe(TITLE);
  });
});

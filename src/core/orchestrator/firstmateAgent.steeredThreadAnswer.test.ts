import { describe, expect, it, vi } from "vitest";
import {
  crewCard,
  drained,
  fakeClockEachTest,
  setup,
  tick,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { ANSWER_MISSING_OPENING } from "./captainWakes";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

type Fixture = ReturnType<typeof setup>;
const finish = async (f: Fixture, text = "Noted.") => {
  f.session.emitTurnEnd(text);
  f.session.resolveNextPrompt();
  await tick();
};
const states = (f: Fixture) => f.tasks.capture.listAsks().map((ask) => ask.delivery);
const note = (id: string, title: string) => ({ id, title, body: "<p>Here is the answer.</p>" });
const noticeOf = (f: Fixture) =>
  f.supervisor.cards.snapshot().find((card) => card.id.startsWith("card-ask-"));
const retries = (f: Fixture) =>
  f.session.prompts.filter((prompt) => prompt.includes(ANSWER_MISSING_OPENING));

// INF-11151: on Antigravity a steer's read is told only when the turn ends,
// so a thread answer naming the message with answers_message, and no
// ask_id, was counted for no message; the retry then raised "Your first
// mate may have missed your message" for a question it had answered.
describe("a thread answer to a message steered in before its read is told (INF-11151)", () => {
  const hostCard = {
    ...crewCard("card-host-1", "", "Sign-in renewed", "Renewed."),
    taskId: undefined,
    author: "host" as const,
    meta: "app",
  };
  const steerUnder = async (f: Fixture, cardId: string, text: string) => {
    f.session.holdSteers();
    vi.advanceTimersByTime(1_000);
    f.supervisor.cardActions.replyToCard(cardId, text);
    await tick();
    return f.supervisor.cards.thread(cardId).messages.at(-1)?.id ?? 0;
  };

  it("covers the message the line answers on someone else's card, with no retry and no notice", async () => {
    const f = setup({ silent: true, seedCards: [hostCard] });
    await f.agent.converse("first question");
    const asked = await steerUnder(f, "card-host-1", "which sign-in was it?");
    await toolsOf(f.specs).get("emit_card")?.execute("c1", {
      id: "card-host-1",
      reply: "The Claude sign-in on this Mac.",
      answers_message: asked,
    });
    await toolsOf(f.specs).get("emit_card")?.execute("c2", note("first", "First answer"));
    f.session.readSteers();
    await finish(f);
    await tick();
    expect(states(f)).toEqual(["covered", "covered"]);
    expect(f.tasks.capture.listAsks()[1]?.deliveryFacts.entries).toEqual([
      expect.objectContaining({ outcome: "action", kind: "reply", ref: "card-host-1" }),
    ]);
    expect(f.session.prompts).toHaveLength(1);
    expect(retries(f)).toEqual([]);
    expect(noticeOf(f)).toBeUndefined();
  });

  it("keeps none of this turn's facts for the message when the session hands it back unread", async () => {
    const f = setup({ silent: true, seedCards: [hostCard] });
    await f.agent.converse("first question");
    const asked = await steerUnder(f, "card-host-1", "which sign-in was it?");
    await toolsOf(f.specs).get("emit_card")?.execute("c1", {
      id: "card-host-1",
      reply: "The Claude sign-in on this Mac.",
      answers_message: asked,
    });
    await toolsOf(f.specs).get("emit_card")?.execute("c2", note("first", "First answer"));
    await finish(f);
    const second = f.tasks.capture.listAsks()[1];
    expect(f.tasks.capture.getAsk(second?.id ?? "")).toMatchObject({
      delivery: "pending",
      deliveryFacts: { entries: [] },
    });
    await drained(f.session, 2);
    expect(f.session.prompts[1]).toContain("which sign-in was it?");
  });

  it("covers the message the line answers on the first mate's own card", async () => {
    const f = setup({ silent: true });
    await f.agent.converse("did we move the google integration to the company?");
    const card = {
      id: "google-ownership",
      title: "Google sign-in ownership: partly moved",
      body: "<p>Partly: the publisher moved, the project did not.</p>",
      answering: true,
    };
    await toolsOf(f.specs).get("emit_card")?.execute("c0", card);
    const cardId =
      f.supervisor.cards.snapshot().find((shown) => shown.title === card.title)?.id ?? "";
    const asked = await steerUnder(f, cardId, "is that a cosmetic or a legal problem?");
    await toolsOf(f.specs)
      .get("emit_card")
      ?.execute("c1", {
        ...card,
        id: cardId,
        reply: "It is more than cosmetic, but nothing is blocked.",
        answers_message: asked,
      });
    f.session.readSteers();
    await finish(f, "Answered in the thread.");
    await tick();
    expect(states(f)).toEqual(["covered", "covered"]);
    expect(f.tasks.capture.listAsks()[1]?.deliveryFacts.entries).toEqual([
      expect.objectContaining({ outcome: "action", kind: "reply", ref: cardId }),
    ]);
    expect(f.session.prompts).toHaveLength(1);
    expect(retries(f)).toEqual([]);
    expect(noticeOf(f)).toBeUndefined();
  });
});

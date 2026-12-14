import type { Card } from "@shared/cards";
import { ENDED_CLOSE_LABEL } from "@shared/endedCard";
import { describe, expect, it } from "vitest";
import { setup } from "../../../tests/helpers/cardServiceHarness";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { TaskDelivery } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { taskResultResponse } from "./answerTaskResponse";
import { type AskEnding, askEndingOf } from "./askEnding";
import type { CardService } from "./cardService";

/**
 * A decision the captain's reply settled ends its choices (#454: on 0.8.14
 * the author answered a decision card with a reply in its thread, and its
 * choices stayed pressable afterwards; the captain's pick on INF-11646:
 * "Marked settled by your reply, your words kept as its answer"). The
 * fixture is INF-11646's lab: a real task record, card store and message
 * ending with one clock, a crewmate's decision on an answer task offering
 * Use CSV and Use JSON, and the captain's answer typed in its thread.
 */

const QUESTION =
  '<fieldset data-inf-options-only><legend>Which format?</legend><label><input type="radio" name="format" value="csv"> CSV</label><label><input type="radio" name="format" value="json"> JSON</label></fieldset>';
const CAPTAIN_LINE = "go with JSON, and include the timestamps";
const ANSWER = "JSON with timestamps it is.";
const REASON = "the report exports JSON with timestamps";
const MERGE = {
  id: "merge",
  label: "Merge",
  default: true,
  effect: { kind: "merge", after: "close" },
} as const;

function fixture(
  options: {
    continues?: boolean;
    actions?: Parameters<CardService["emitCrewmateCard"]>[1]["actions"];
    allows?: boolean;
    validationRequest?: boolean;
  } = {},
) {
  const clock = { t: 1_000 };
  const f = setup(undefined, () => clock.t);
  const later = () => {
    clock.t += 1_000;
  };
  let ending: AskEnding | undefined;
  // The answer task's close, as `DeclaredCloses.closeAnsweredTask` decides it.
  const cards: CardService = f.make(
    undefined,
    (card, response, action) => ending?.captainResponded(card, response, action),
    {
      closeAnsweredTask: (card, action, by) => {
        const record = card.taskId ? f.tasks.get(card.taskId) : undefined;
        if (!card.taskId || !taskResultResponse(card, record, action, by)) return false;
        f.tasks.close(card.taskId, { status: "done", reason: "answered", actor: "captain" });
        return true;
      },
    },
  );
  ending = askEndingOf(f.tasks, cards);
  seedTask(f.tasks, {
    id: "plan",
    title: "Plan the export format",
    status: "running",
    shape: { kind: "plan", deliverable: "answer" },
  });
  seedTask(f.tasks, { id: "other", title: "Another task", status: "running" });
  later();
  const id = cards.emitCrewmateCard(
    "plan",
    {
      title: "Which export format should the report use?",
      body: `<p>I recommend CSV.</p>${QUESTION}`,
      actions: options.actions ?? [
        { id: "csv", label: "Use CSV", default: true },
        { id: "json", label: "Use JSON" },
      ],
      answering: true,
      asking: true,
      ...(options.continues === false ? {} : { continues: true }),
    },
    "Plan the export format",
    "model",
  );
  if (options.allows) {
    const offer = cards.get(id)?.offerId as string;
    f.tasks.delivery.offerAllowance("plan", id, { offer, action: "csv", covers: "Use the CSV" });
  }
  if (options.validationRequest) {
    // A live validation question the card asks, as the task record keeps it
    // once the crewmate's emit_card names validation_request.
    const offer = cards.get(id)?.offerId as string;
    seedDelivery(f.tasks, "plan", {
      liveValidation: {
        ...noSurfaceProof("head"),
        permissions: [
          {
            request: { kind: "check", id: "export-check", head: "head" },
            state: "requested",
            at: clock.t,
            decision: { card: id, offer, action: "csv" },
          },
        ],
      } as unknown as TaskDelivery["liveValidation"],
    });
  }
  cards.closeOut({ kind: "crewmate", taskId: "plan" }, "idle");
  later();
  const card = cards.get(id) as Card;
  const shown = cards.snapshot().find((entry) => entry.id === id);
  if (shown?.lifecycleId && shown.currentUpdateId) {
    cards.seenUpdate(id, shown.lifecycleId, shown.currentUpdateId);
  }
  later();
  const asked = cards.addMessage(id, "captain", CAPTAIN_LINE).id;
  later();
  /** What the window was last pushed: the stack the views draw. */
  const pushed = () => {
    cards.flushBroadcast();
    return f.pushes.at(-1) ?? [];
  };
  const drawn = () => pushed().find((entry) => entry.id === id);
  return { ...f, cards, card, asked, drawn };
}

describe("a decision the captain's reply settled", () => {
  it("loses its choices and stays ended with the settled line, while the task that continues goes on", () => {
    const f = fixture();
    expect(f.drawn()?.actions.map((action) => action.label)).toEqual([
      "Use JSON",
      "Use CSV",
      "Decline",
    ]);
    const receipt = f.cards.replyFromCrewmate("plan", {
      cardId: f.card.id,
      text: ANSWER,
      answersMessage: f.asked,
      settles: REASON,
    });
    expect(receipt).toContain("settles the card");
    expect(receipt).toContain("Go on with the work");
    expect(f.drawn()).toMatchObject({
      actions: [],
      noteDone: { label: ENDED_CLOSE_LABEL },
      ended: { by: "crewmate", reason: REASON },
    });
    expect(f.drawn()?.ended?.line).toBe(
      "Settled by your reply: the report exports JSON with timestamps. Nothing on it waits on you.",
    );
    expect(f.tasks.get("plan")?.status).toBe("active");
    // The ended record keeps the captain's message as the answer.
    const past = f.cardStore.past(f.card.id);
    expect(past?.ending).toMatchObject({ how: "chose", actionId: "settled-by-reply" });
    expect(past?.answers).toEqual([
      { name: "anything_else", values: [], changed: true, written: CAPTAIN_LINE },
    ]);
    expect(f.cards.thread(f.card.id).messages.map((m) => [m.who, m.text])).toEqual([
      ["captain", CAPTAIN_LINE],
      ["crewmate", ANSWER],
    ]);
  });

  it("closes an answer task as answered when the card does not continue", () => {
    const f = fixture({ continues: false });
    const receipt = f.cards.replyFromCrewmate("plan", {
      cardId: f.card.id,
      text: ANSWER,
      answersMessage: f.asked,
      settles: REASON,
    });
    expect(receipt).toContain("Your task closes as answered");
    expect(f.tasks.get("plan")).toMatchObject({ status: "done", closedReason: "answered" });
    expect(f.drawn()).toMatchObject({ actions: [], ended: { by: "crewmate" } });
  });

  it("counts as the captain's answer: the same question asked again is refused with their words", () => {
    const f = fixture();
    f.cards.replyFromCrewmate("plan", {
      cardId: f.card.id,
      text: ANSWER,
      answersMessage: f.asked,
      settles: REASON,
    });
    expect(() =>
      f.cards.emitCrewmateCard(
        "plan",
        {
          title: "Which format should the export use?",
          body: `<p>Asking again.</p>${QUESTION}`,
          actions: [{ id: "go", label: "Go", default: true }],
          asking: true,
        },
        "Plan the export format",
        "model",
      ),
    ).toThrow(/already answered this question[\s\S]*go with JSON, and include the timestamps/);
  });

  it("refuses the mark and writes nothing on an interim line, another task's card, a merge card, a card with a marked yes or one a live validation question waits on", () => {
    const tries = [
      { name: "interim line", f: fixture(), taskId: "plan", interim: true },
      { name: "another task's card", f: fixture(), taskId: "other", interim: false },
      { name: "merge card", f: fixture({ actions: [MERGE] }), taskId: "plan", interim: false },
      { name: "marked yes", f: fixture({ allows: true }), taskId: "plan", interim: false },
      {
        name: "validation question",
        f: fixture({ validationRequest: true }),
        taskId: "plan",
        interim: false,
      },
    ];
    for (const { name, f, taskId, interim } of tries) {
      const before = f.drawn()?.actions.map((action) => action.id);
      const receipt = f.cards.replyFromCrewmate(taskId, {
        cardId: f.card.id,
        text: ANSWER,
        answersMessage: f.asked,
        settles: REASON,
        ...(interim ? { interim: true } : {}),
      });
      expect(receipt, name).toMatch(/^Nothing was written: /);
      expect(
        f.cards.thread(f.card.id).messages.map((m) => m.who),
        name,
      ).toEqual(["captain"]);
      expect(
        f.drawn()?.actions.map((action) => action.id),
        name,
      ).toEqual(before);
      expect(f.drawn()?.ended, name).toBeUndefined();
      expect(f.tasks.get("plan")?.status, name).toBe("active");
    }
  });

  it("ends the first mate's own decision the same way, from its emit_card reply", () => {
    const f = fixture();
    const id = f.cards.addFirstmateCard({
      title: "Which project should the report live in?",
      body: "<p>Harbor or Lighthouse.</p>",
      actions: [
        { id: "harbor", label: "Harbor", default: true },
        { id: "lighthouse", label: "Lighthouse" },
      ],
      asking: true,
    });
    const asked = f.cards.addMessage(id, "captain", "put it in Lighthouse").id;
    const settled = f.cards.threads.settleFromFirstmate({
      cardId: id,
      text: "Lighthouse it is.",
      answersMessage: asked,
      settles: "the report lives in Lighthouse",
    });
    expect(settled.text).toContain("settles the card");
    expect(f.cards.get(id)).toBeUndefined();
    expect(f.cardStore.past(id)?.ending).toMatchObject({
      how: "chose",
      actionId: "settled-by-reply",
    });
  });
});

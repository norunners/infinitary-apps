/**
 * A question the captain already answered, through a real CrewSupervisor
 * (tests/helpers/crewHarness.ts): the crewmate's own emit_card on a computer
 * with and without the `card-asks-again` change, and a builder's report
 * while its reviewer's Review finding card is up (INF-6523 parts 3 and 4).
 */
import { DECLINE_ACTION_ID } from "@shared/cardLeave";
import { type Card, withAnythingElse } from "@shared/cards";
import { describe, expect, it } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import type { CrewMachines } from "../placed/crewMachines";
import { bindTool } from "../session/tools";
import { seedTask } from "../tasks/seedTask";
import type { CrewmateSpec } from "./crewSession";

fakeCrewTimersEachTest();

// The incident's question: a reviewer asked it again under a new card id.
const QUESTION = {
  title: "Review of INF-6521: one question waits",
  body: `<p>The change keeps words the captain placed.</p><fieldset><legend>Keep the words?</legend><label><input type="radio" name="placed-kept-words" value="fix-now" data-inf-recommended> Fix the words now</label><label><input type="radio" name="placed-kept-words" value="leave"> Leave as built</label><label><input type="radio" name="placed-kept-words" value="other" data-inf-write-in> Something else</label></fieldset>`,
  actions: [
    { id: "send", label: "Send my answer", default: true },
    { id: "not-now", label: "Not now", declines: true as const },
  ],
};
const ANSWERS = [
  { name: "placed-kept-words", values: ["fix-now"], labels: ["Fix the words now"], changed: true },
];

/** A crewmate whose task runs on another computer that does or does not list the change. */
async function crewmateOnMini(listsAsksAgain: boolean) {
  const machines = {
    computers: () => ["mini"],
    ready: () => true,
    nameOf: () => "Mac mini",
    placeOf: () => ({ label: "Mac mini", where: "on Mac mini", who: "Mac mini" }),
    takesSharedCards: () => true,
    listsChange: (_machine: string, change: string) =>
      change === "card-asks-again" && listsAsksAgain,
    signInWait: () => undefined,
    signInsOf: async () => undefined,
    takesRepoless: () => true,
    served: async () => undefined,
    accountOf: () => undefined,
    cutOffOf: () => undefined,
  } as unknown as CrewMachines;
  const crewmate = fakeCrewmate();
  const h = setup(crewmate, { machines });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Keep placed words",
    intent: intentOf("keep the words I placed"),
  });
  await tick();
  h.tasks.placement.setDevice(taskId, "mini");
  const emitCard = bindTool(EMIT_CARD_TOOL, h.specs.at(-1) as CrewmateSpec);
  return { ...h, crewmate, taskId, emitCard };
}

describe("a question the captain already answered, through the crew", () => {
  it.each([
    [true, "refuses"],
    [false, "lets through"],
  ])("with the change listed %s, the home %s the repeat", async (lists) => {
    const h = await crewmateOnMini(lists);
    await h.emitCard.run({ ...QUESTION, id: "a" });
    const first = h.supervisor.cards.snapshot().find((card) => card.taskId === h.taskId) as Card;
    h.supervisor.cards.resolve(first, "send", "send", ANSWERS);
    const again = h.emitCard.run({ ...QUESTION, id: "b", title: "The wording question" });
    if (lists)
      await expect(again).rejects.toThrow(`already answered this question on card "${first.id}"`);
    else {
      await again;
      expect(h.supervisor.cards.snapshot().map((card) => card.title)).toContain(
        "The wording question",
      );
    }
  });

  it.each([
    ["names", "is up", true],
    ["leaves out", "was answered", false],
  ])(
    "the builder's report wake %s the reviewer's question card that %s",
    async (_names, _state, up) => {
      const crewmate = fakeCrewmate();
      const { supervisor, tasks, ledger } = setup(crewmate);
      const { taskId } = await supervisor.intake.commission({
        title: "Keep placed words",
        intent: intentOf("keep the words I placed"),
      });
      await tick();
      seedTask(tasks, {
        id: "review-1",
        title: "Review",
        status: "idle",
        parentId: taskId,
        shape: { kind: "review", kind_source: "host:review", basis: taskId },
      });
      const card = supervisor.cards.emitCrewmateCard("review-1", { ...QUESTION, id: "a" }, "m");
      supervisor.cards.closeOut({ kind: "crewmate", taskId: "review-1" }, "report");
      if (!up)
        supervisor.cards.resolve(supervisor.cards.shown(card) as Card, "send", "send", ANSWERS);
      crewmate.emit({ type: "assistant_delta", taskId, text: "Pushed the fix." });
      crewmate.emit({ type: "turn_end", taskId, usage: { input: 10, output: 2 } });
      crewmate.finishPrompt();
      await tick();
      // The sort may keep this report quiet while a question card is up; its
      // record holds the wake either way.
      const report = ledger.find((text) => text.includes(`reported on task ${taskId}`));
      expect(report).toContain("Pushed the fix.");
      const sentence = `Its reviewer's Review finding card is on the captain's screen: ${card} "${QUESTION.title}". The app already handed those findings to the reviewer and sends the captain's choice to this task, so ask nobody for a card about them.`;
      if (up) expect(report).toContain(sentence);
      else expect(report).not.toContain("Review finding card");
    },
  );

  // INF-1879: putting a card aside changes what is visible, not who owes
  // the choice or whether the first mate reads a finished outcome once.
  it.each(["decision", "note"] as const)(
    "preserves the captain's turn for a put-aside %s",
    async (kind) => {
      const crewmate = fakeCrewmate();
      const { supervisor, specs, tasks, ops, sorts } = setup(crewmate);
      const { taskId } = await supervisor.intake.commission({
        title: "Keep placed words",
        intent: intentOf("keep the words I placed"),
      });
      await tick();
      const id = supervisor.cards.emitCrewmateCard(
        taskId,
        kind === "decision"
          ? QUESTION
          : {
              title: "The placed words are kept",
              body: "<p>The task keeps the words beside their finding.</p>",
              actions: [],
            },
        "Keep placed words",
      );
      supervisor.cards.closeOut({ kind: "crewmate", taskId }, "report");
      supervisor.cards.setMinimized(id, true);
      await specs[0]?.onReport?.("The placed words are kept.", undefined, { finished: true });
      await endTurn(crewmate, taskId);
      expect(sorts.at(-1)?.rule).toBe(kind === "decision" ? "captain-card" : "answer-up");
      if (kind === "decision") {
        const record = tasks.get(taskId);
        if (!record) throw new Error("Missing builder");
        expect(supervisor.postures.workPosture(record)).toEqual({
          state: "idle",
          reason: "captain",
        });
      } else {
        expect(ops.at(-1)).toContain("note is put aside");
        expect(ops.at(-1)).not.toContain("on the captain's screen");
      }
    },
  );

  // INF-9684 part 3 (#597): Decline on a crewmate card settles the question
  // through the real CrewSupervisor and emit_card tool, quoting typed words.
  it("refuses a repeated question after captain Decline with typed words and allows asks_again", async () => {
    const h = await crewmateOnMini(true);
    const card = {
      title: QUESTION.title,
      body: QUESTION.body,
      actions: [
        { id: "send", label: "Send my answer", default: true },
        { id: "skip", label: "Skip it" },
      ],
    };
    await h.emitCard.run({ ...card, id: "a" });
    const first = h.supervisor.cards.snapshot().find((entry) => entry.taskId === h.taskId) as Card;
    const typed = "INF-9001 already moved the launch to the full checklist";
    h.supervisor.cards.resolve(
      first,
      DECLINE_ACTION_ID,
      DECLINE_ACTION_ID,
      withAnythingElse([], typed),
    );
    await expect(
      h.emitCard.run({ ...card, id: "b", title: "Second ask after Decline" }),
    ).rejects.toThrow(
      new RegExp(
        `the captain declined every choice on card "${first.id}"[\\s\\S]*Their words: "${typed}"[\\s\\S]*asks_again \\{card: "${first.id}", why\\}`,
      ),
    );
    expect(h.supervisor.cards.snapshot().map((entry) => entry.title)).not.toContain(
      "Second ask after Decline",
    );
    await h.emitCard.run({
      ...card,
      id: "b",
      title: "Second ask after Decline",
      asks_again: { card: first.id, why: "INF-9001 was reverted." },
    });
    expect(h.supervisor.cards.snapshot().map((entry) => entry.title)).toContain(
      "Second ask after Decline",
    );
  });
});

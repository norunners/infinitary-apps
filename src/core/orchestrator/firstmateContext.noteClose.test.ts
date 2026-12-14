/**
 * INF-11523: the captain's Done on a saved answer reached the first mate as
 * "read the note (Got it)" when its turn's context was built while the
 * answer's crewmate was still being stopped, before the task's close was
 * recorded. The rule (`finished-answers-reach-the-first-mate.md`): a note's
 * close line says "marked the answer Done" for a saved answer's Done and
 * "read the note (Got it)" for any other note, whichever comes first, the
 * context or the close's record.
 */
import { describe, expect, it, vi } from "vitest";
import {
  decodeContext,
  fakeClockEachTest,
  setup,
  tick,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";

fakeClockEachTest();

const DONE = "marked the answer Done";
const GOT_IT = "read the note (Got it)";

type Press = "done-on-the-answer" | "got-it-on-an-earlier-answer" | "got-it-on-a-plain-note";
type Moment = "before-the-close-is-recorded" | "after-the-close-is-recorded";

/**
 * An answer task with its crewmate live: the crewmate shows a note, then its
 * saved answer, and reports. The captain presses `press`'s note, then Done on
 * the saved answer when `press` was on the other note, and the first mate's
 * context is built at `moment`. The task's close waits for its crewmate to
 * stop, so it is not yet recorded when the presses return. Returns the
 * context's line for the pressed note.
 */
async function closeLine(press: Press, moment: Moment) {
  const { agent, supervisor, crewSpecs, tasks } = setup({});
  const { taskId } = await supervisor.intake.commission({
    title: "Check the issue 12 reply against the guide",
    intent: {
      goal: "Say whether the issue 12 reply follows the reply guide",
      userWords: "does the issue 12 reply follow our guide?",
      constraints: [{ kind: "read-only" }],
    },
    shape: { kind: "research" },
  });
  await vi.waitFor(() => expect(crewSpecs).toHaveLength(1));
  const onCard = crewSpecs[0]?.callbacks?.onCard;
  await onCard?.({
    title: "The reply opens with the summary",
    body: "<p>The summary line is first, as the guide asks.</p>",
    actions: [],
    ...(press === "got-it-on-an-earlier-answer" ? { answering: true } : {}),
  });
  await onCard?.({
    title: "The issue 12 reply lacks the thanks line",
    body: "<p>The guide asks every reply to thank the reporter; this one does not.</p>",
    actions: [],
    answering: true,
  });
  await toolsOf(crewSpecs).get("report")?.execute("r1", {
    text: "The answer is on its card.",
    summary: "The reply lacks the thanks line.",
  });
  const [answer, other] = [
    "The issue 12 reply lacks the thanks line",
    "The reply opens with the summary",
  ].map((title) => supervisor.cards.openCardsFor(taskId).find((card) => card.title === title));
  if (!answer || !other) throw new Error("the crewmate's notes are not up");
  // The saved answer's one button is Done; every other note's is Got it.
  expect(supervisor.cards.answerNoteForTask(taskId)?.id).toBe(answer.id);
  const pressed = press === "done-on-the-answer" ? answer : other;
  supervisor.pressNote(pressed.id);
  if (pressed !== answer) supervisor.pressNote(answer.id);
  if (moment === "after-the-close-is-recorded")
    await vi.waitFor(() =>
      expect(tasks.get(taskId)).toMatchObject({ status: "done", closedReason: "answered" }),
    );
  else expect(tasks.get(taskId)?.status).toBe("active");
  const lines = (decodeContext(agent.buildContextBlock()).captain_resolutions ?? []) as string[];
  const line = lines.find((entry) => entry.startsWith(`- card ${pressed.id} `));
  await tick();
  return line;
}

describe("the first mate's line for a note the captain closed", () => {
  // Bounded check: every press a note's close can be (Done on the saved
  // answer, Got it on an earlier answering note, Got it on a plain note)
  // against both moments the context can be built in.
  const presses: [Press, string][] = [
    ["done-on-the-answer", DONE],
    ["got-it-on-an-earlier-answer", GOT_IT],
    ["got-it-on-a-plain-note", GOT_IT],
  ];
  const moments: Moment[] = ["before-the-close-is-recorded", "after-the-close-is-recorded"];
  for (const [press, said] of presses)
    for (const moment of moments)
      it(`says "${said}" for ${press}, built ${moment}`, async () => {
        const line = await closeLine(press, moment);
        expect(line?.split("): ").at(-1)).toBe(`${said}, just now`);
      });
});

/**
 * The rule the captain's words set for Critique on a plan card (#426's plan,
 * part critique-button): no order of Critique presses closes the plan or
 * approves it. A bounded check on the real path: every sequence of up to
 * three steps - a Critique press, a press with words, the critic's verdict,
 * the planner revising its card - runs through the real `CardActions.act`,
 * card emit, critique start and settle. After each step the plan card is
 * still up under its id, no card_resolved is on the planner's record, the
 * planning task is open, and it has no children but its critiques, so no
 * plan part was filed. Where Critique is offered and how many critiques
 * started is worked out here from the steps alone: a press starts one while
 * none runs and none finished on the version shown.
 */

import { isPlanCritique, PLAN_CRITIQUE_ACTION } from "@shared/planCritique";
import { describe, expect, it } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { initOverflowDir } from "../overflow";
import { seedProject } from "../workspace/seedProject";

fakeCrewTimersEachTest();
initOverflowDir(scratchDir("plan-critique-bounded-overflow-"));

const STEPS = ["press", "press-words", "verdict", "revise"] as const;
type Step = (typeof STEPS)[number];
const BOUND = 3;

function* sequences(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of sequences(length - 1)) for (const step of STEPS) yield [...head, step];
}

const PLAN = {
  id: "meter-plan",
  title: "Plan: read the meter on its first paint",
  actions: [
    { id: "build", label: "Build it", default: true },
    { id: "later", label: "Save and defer" },
  ],
};
const bodyAt = (revision: number) => `<p>The plan reads the meter, revision ${revision}.</p>`;

const VERDICT = {
  verdict: "findings",
  findings: [
    {
      id: "F1",
      seriousness: "serious",
      where: "whole plan",
      sentence: "A second read path beside the poll can disagree with it.",
      instead: "Start the poll at once.",
      way: "change-plan",
      evidence: "The plan's body says the poll starts after the window shows.",
    },
  ],
  blocked_reason: "",
};

/** What the steps alone say: whether a critique runs, which revision it and the last finished one read, how many started. */
type Expected = {
  running: boolean;
  startedAt: number | undefined;
  doneAt: number | undefined;
  started: number;
  revision: number;
};

function expectedAfter(state: Expected, step: Step): Expected {
  switch (step) {
    case "press":
    case "press-words":
      return offered(state)
        ? { ...state, running: true, startedAt: state.revision, started: state.started + 1 }
        : state;
    case "verdict":
      return state.running ? { ...state, running: false, doneAt: state.startedAt } : state;
    case "revise":
      return { ...state, revision: state.revision + 1 };
  }
}

/** Critique is offered while none runs and none finished on the revision shown. */
function offered(state: Expected): boolean {
  return !state.running && state.doneAt !== state.revision;
}

async function run(steps: readonly Step[]): Promise<void> {
  const planner = fakeCrewmate();
  const critics = [fakeCrewmate(), fakeCrewmate(), fakeCrewmate()];
  const h = setup(planner, {
    crewmates: critics,
    routedModel: { provider: "fm-mock", id: "mock-1" },
  });
  seedProject(h.db, {
    id: "meter",
    name: "meter",
    path: scratchDir("infinitary-meter-"),
    origin: "https://github.com/meter-co/meter.git",
    delivery: "direct-pr",
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Plan the meter's first paint",
    intent: {
      ...intentOf("plan reading the meter on its first paint"),
      constraints: [{ kind: "read-only" }],
    },
    repoId: "meter",
    shape: { kind: "plan" },
  });
  await tick();
  await h.specs[0]?.onCard?.({ ...PLAN, body: bodyAt(0) } as never);
  await endTurn(planner, taskId, "The plan is up.");
  await tick();
  const shown = () => h.supervisor.cards.snapshot().find((entry) => entry.taskId === taskId);
  const cardId = shown()?.id;
  expect(cardId).toBeTruthy();
  const children = () => h.tasks.graph.children(taskId);
  const critiques = () => children().filter((child) => isPlanCritique(child.shape));

  let state: Expected = {
    running: false,
    startedAt: undefined,
    doneAt: undefined,
    started: 0,
    revision: 0,
  };
  for (const [index, step] of steps.entries()) {
    const at = `${steps.join(" > ")} (step ${index + 1})`;
    let pressAnswer: { answer: unknown; startsOne: boolean } | undefined;
    if (step === "press" || step === "press-words") {
      const startsOne = offered(state);
      // A press where Critique is not offered is the stale button a slow window could send.
      const answer = await (async () =>
        h.supervisor.cardActions.act(
          cardId as string,
          PLAN_CRITIQUE_ACTION,
          "chrome",
          step === "press-words"
            ? {
                answers: [
                  {
                    name: "anything_else",
                    values: [],
                    changed: true,
                    written: "Look hard at the poll",
                  },
                ],
              }
            : undefined,
        ))().catch((caught: unknown) => ({ refused: String(caught) }));
      // A press on a card that offers no Critique is refused and changes nothing.
      pressAnswer = { answer, startsOne };
      await tick();
      if (startsOne) {
        const critique = critiques().at(-1);
        // Its start hands the plan card over as a file read from disk, which the fake clock alone does not
        // finish: the wait is bounded by the real clock (`hrtime`, which the fake timers leave alone), and
        // the fake clock moves at most 40 ticks.
        const briefed = () => {
          const spec = h.specs.findIndex((entry) => entry.taskId === critique?.id);
          return (critics[spec - 1]?.promptCalls.length ?? 0) > 0;
        };
        const deadline = process.hrtime.bigint() + 20_000_000_000n;
        for (let round = 0, ticks = 0; !briefed(); round += 1) {
          if (process.hrtime.bigint() > deadline) break;
          await new Promise((resolve) => setImmediate(resolve));
          if (round % 50 === 0 && ticks < 40) {
            ticks += 1;
            await tick();
          }
        }
        expect(briefed(), `${at}: the critic never heard its brief`).toBe(true);
      }
      state = expectedAfter(state, step);
    } else if (step === "verdict") {
      const critique = critiques().find((child) => h.tasks.get(child.id)?.status === "active");
      if (critique) {
        const spec = h.specs.findIndex((entry) => entry.taskId === critique.id);
        const critic = critics[spec - 1];
        if (spec < 1 || !critic) throw new Error(`${at}: the critic never opened`);
        await h.specs[spec]?.onReport?.("Critiqued the plan.", undefined, { result: VERDICT });
        await reportTurn(critic, critique.id, "Critiqued the plan.");
        await tick();
        // The findings start a planner turn; it ends without changing the card.
        if (h.tasks.get(taskId)?.status === "active") await endTurn(planner, taskId);
        await tick();
      }
      state = expectedAfter(state, step);
    } else {
      // A planner revises its card in a turn of its own, here one the first mate's words start.
      await h.supervisor.steer.steerCrewmate(taskId, "Revise the plan.", "firstmate");
      await tick();
      await h.specs[0]?.onCard?.({ ...PLAN, body: bodyAt(state.revision + 1) } as never);
      await endTurn(planner, taskId, "Revised the plan.");
      await tick();
      state = expectedAfter(state, step);
    }

    const card = shown();
    expect(card?.id, at).toBe(cardId);
    expect(card?.body ?? "", at).toContain(bodyAt(state.revision));
    expect(
      h.tasks.timeline(taskId).filter((event) => event.kind === "card_resolved"),
      at,
    ).toEqual([]);
    expect(h.tasks.get(taskId)?.status, at).toBe("active");
    expect(
      children().filter((child) => !isPlanCritique(child.shape)),
      at,
    ).toEqual([]);
    expect(critiques(), at).toHaveLength(state.started);
    expect(
      card?.actions.some((action) => action.critique),
      at,
    ).toBe(offered(state));
    expect(card?.actions.find((action) => action.default)?.id, at).toBe("build");
    if (pressAnswer)
      expect(pressAnswer.answer, at).toEqual(
        pressAnswer.startsOne ? {} : { refused: expect.stringContaining("not offered") },
      );
  }
}

describe("no order of Critique presses closes or approves the plan", () => {
  const all = [1, 2, BOUND].flatMap((length) => [...sequences(length)]);

  it(`holds for every sequence of up to ${BOUND} steps (${all.length} sequences)`, async () => {
    for (const steps of all) await run(steps);
  }, 300_000);
});

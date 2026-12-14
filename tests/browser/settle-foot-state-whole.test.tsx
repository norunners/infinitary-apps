import { expect, test } from "vitest";
import { fakeBridge } from "./bridge";
import { seededHome } from "./freshHome";
import { answerStack, bodyDrawn, inFrameTitled, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * A merge card's foot state reads whole whenever the row has room for it
 * (INF-10868). The state's padding keeps its focus ring clear of its words
 * and its margin takes that padding back, so the row decides whether the
 * reference fits beside the states from the words alone. A cap on the
 * state's padded box would cut "Checks passed" to "Checks pass..." on a card
 * where the reference leaves the words their room but not the padding's.
 *
 * The foot's width follows the card's, so the test narrows the strip's own
 * box step by step, from wide enough for the state and the reference on one
 * row down to the state's own width, and reads the state at every step.
 */

const TITLE = "The meter test reads after the write";
/** A long reference: the Lines cell with its generated count, as on a regenerated-tables change. */
const LINES = { added: 1530, deleted: 214, generated: { added: 602375, deleted: 2906 } };

type Sweep = {
  /** Strip widths at which the state was cut though it would fit the row alone. */
  cutWidths: number[];
  /** Whether the reference sat under the states at the narrowest step and beside them at the widest. */
  refBelowAtNarrowest: boolean;
  refBelowAtWidest: boolean;
  /** At half the state's width: whether it ends in an ellipsis, and how far its words reach past the states box. */
  cutWhenNarrower: boolean;
  wordsPastStates: number;
};

/** Runs inside the facts frame, so it closes over nothing. */
async function sweep(): Promise<Sweep> {
  await document.fonts.ready;
  const facts = document.querySelector<HTMLElement>(".inf-facts");
  const states = document.querySelector<HTMLElement>(".inf-foot-states");
  const state = document.querySelector<HTMLElement>('.inf-foot-state[data-fact="checks"]');
  const ref = document.querySelector<HTMLElement>(".inf-foot-ref");
  if (!facts || !states || !state || !ref) throw new Error("The facts drew no foot line");
  const refBelow = () => ref.getBoundingClientRect().top >= states.getBoundingClientRect().bottom;
  const at = (width: number) => {
    facts.style.width = `${width}px`;
  };
  try {
    // The state's padded box where nothing presses on it. Chromium draws the
    // ellipsis for any overflow, a fraction of a pixel too, which the whole
    // pixels of scrollWidth round away, so a box narrower than this counts too.
    at(10_000);
    const whole = state.getBoundingClientRect().width;
    const cut = () =>
      state.scrollWidth > state.clientWidth || state.getBoundingClientRect().width < whole;
    // At least what the state needs alone, so every row from here up fits it.
    const own = Math.ceil(whole);
    const widest = own + Math.ceil(ref.getBoundingClientRect().width) + 64;
    const cutWidths: number[] = [];
    for (let width = own; width <= widest; width += 0.5) {
      at(width);
      if (cut()) cutWidths.push(width);
    }
    at(own);
    const refBelowAtNarrowest = refBelow();
    at(widest);
    const refBelowAtWidest = refBelow();
    at(own / 2);
    const padding = Number.parseFloat(getComputedStyle(state).paddingRight);
    const wordsPastStates =
      state.getBoundingClientRect().right - padding - states.getBoundingClientRect().right;
    return {
      cutWidths,
      refBelowAtNarrowest,
      refBelowAtWidest,
      cutWhenNarrower: cut(),
      wordsPastStates,
    };
  } finally {
    facts.style.width = "";
  }
}

test("a merge card's foot state reads whole while the reference can move to the next row", async () => {
  const home = await seededHome({ title: TITLE, merge: "Merge", lines: LINES });
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  await openSize();
  await openWindow(bridge);
  await bodyDrawn(TITLE);
  await stageAtRest();
  await expect
    .poll(() => inFrameTitled(`${TITLE} facts`, () => document.body.textContent ?? ""))
    .toContain("generated");

  const read = await inFrameTitled(`${TITLE} facts`, sweep);
  // The sweep crossed the point where the reference moves under the states.
  expect(read.refBelowAtNarrowest).toBe(true);
  expect(read.refBelowAtWidest).toBe(false);
  expect(read.cutWidths).toEqual([]);
  // A state wider than the whole row still ends in an ellipsis inside it.
  expect(read.cutWhenNarrower).toBe(true);
  expect(read.wordsPastStates).toBeLessThanOrEqual(0.5);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});

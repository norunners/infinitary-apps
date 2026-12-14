import { expect, test } from "vitest";
import { newestAnswers } from "./useFollowAdded";

/**
 * docs/view.md, "Following along": the welcome's asks overlap when one answers slowly, and the
 * join chips follow the shell's newest answer, so an answer to an earlier ask that arrives after a
 * later ask's answer never replaces it. A bounded check over every order of up to five asks and
 * their answers, each ask answering at most once and some never answering.
 */

const MOST_ASKS = 5;

type Step = { ask: number } | { answer: number };

/** Each order of `asks` asks, made one after another, with answers to any of them in between. */
function* orders(
  asks: number,
  steps: Step[] = [],
  asked = 0,
  answered: number[] = [],
): Generator<Step[]> {
  if (asked === asks) yield steps;
  if (asked < asks) yield* orders(asks, [...steps, { ask: asked + 1 }], asked + 1, answered);
  for (let ask = 1; ask <= asked; ask++)
    if (!answered.includes(ask))
      yield* orders(asks, [...steps, { answer: ask }], asked, [...answered, ask]);
}

test("an answer to an earlier ask never replaces a later ask's answer, in any order up to five asks", () => {
  let cases = 0;
  const wrong: string[] = [];
  for (let asks = 1; asks <= MOST_ASKS; asks++) {
    for (const steps of orders(asks)) {
      cases++;
      const shown: number[] = [];
      const answerTo = newestAnswers<number>((said) => shown.push(said));
      const takers: ((said: number) => void)[] = [];
      let newest = 0;
      for (const step of steps) {
        if ("ask" in step) {
          takers.push(answerTo());
          continue;
        }
        // Each ask's answer is its own number, so the newest answered ask is the largest seen.
        takers[step.answer - 1]?.(step.answer);
        newest = Math.max(newest, step.answer);
        if (shown.at(-1) !== newest) {
          wrong.push(
            `${JSON.stringify(steps)}: showed ${shown.at(-1)} after answer ${step.answer}`,
          );
          break;
        }
      }
    }
  }
  // Every order of 1 to 5 asks: 2 + 7 + 37 + 266 + 2431, counted apart from this enumeration.
  expect(cases).toBe(2743);
  expect(wrong.slice(0, 3)).toEqual([]);
});

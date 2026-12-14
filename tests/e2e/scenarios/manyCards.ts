import type { Scenario } from "../mockProvider";

/**
 * Enough cards that the conversation's Cards list is taller than its card:
 * the first mate puts each "review N" ask on a note card, so a journey can
 * answer some and leave the rest waiting (docs/composer.md "The conversation").
 */
export const reviewAsk = (n: number) => `please put review ${n} on a card`;
export const reviewTitle = (n: number) => `Review ${n} of the release notes`;

export const manyCards: Scenario =
  () =>
  ({ isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
    if (!isFirstmate || !wantsStream) return undefined;
    const match = /please put review (\d+) on a card/.exec(latestUserTail);
    if (!match) return undefined;
    const n = Number(match[1]);
    return hasToolResults
      ? { text: `Review ${n} is on a card for you.` }
      : {
          calls: [
            {
              name: "emit_card",
              args: { title: reviewTitle(n), body: `<p>Release notes review number ${n}.</p>` },
            },
          ],
        };
  };

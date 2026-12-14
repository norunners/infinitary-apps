import { describe, expect, it } from "vitest";
import { rowsInView } from "./windowedRows";

/**
 * Formal verification, bounded check (INF-10069's approved plan, part
 * long-lists: "draw only the rows on screen"): for every list of up to five
 * rows of heights 0, 1 or 3, every gap, box, overscan and scroll place up to
 * past the list's end, the rows drawn are exactly the rows that touch the
 * box widened by the overscan, and the space left above, the drawn rows and
 * the space left below add up to the whole list. The expected answer is
 * worked out here row by row, never by the code under check.
 */

const HEIGHTS = [0, 1, 3];
const MAX_ROWS = 5;

function* lists(length: number): Generator<number[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const rest of lists(length - 1)) for (const h of HEIGHTS) yield [...rest, h];
}

describe("rowsInView, every case up to five rows", () => {
  it("draws exactly the rows touching the widened box, and its spaces add up to the list", () => {
    let cases = 0;
    for (let length = 0; length <= MAX_ROWS; length += 1)
      for (const heights of lists(length))
        for (const gap of [0, 2])
          for (const height of [0, 1, 4])
            for (const overscan of [0, 2])
              for (const fromEnd of [false, true]) {
                const tops: number[] = [];
                const total =
                  heights.reduce((sum, h) => sum + h, 0) + gap * Math.max(0, length - 1);
                for (let top = 0; top <= total + 3; top += 1) tops.push(top);
                for (const top of fromEnd ? [0] : tops) {
                  cases += 1;
                  const got = rowsInView({ heights, gap, top, height, overscan, fromEnd });
                  const boxTop = fromEnd ? Math.max(0, total - height) : top;
                  const from = boxTop - overscan;
                  const to = boxTop + height + overscan;
                  const touching: number[] = [];
                  let offset = 0;
                  const offsets: number[] = [];
                  heights.forEach((h, i) => {
                    offsets.push(offset);
                    if (offset <= to && offset + h >= from) touching.push(i);
                    offset += h + gap;
                  });
                  const drawn = Array.from(
                    { length: got.end - got.start },
                    (_, i) => got.start + i,
                  );
                  const label = JSON.stringify({ heights, gap, top, height, overscan, fromEnd });
                  if (length === 0) {
                    expect(got, label).toEqual({ start: 0, end: 0, before: 0, after: 0 });
                    continue;
                  }
                  if (touching.length > 0) expect(drawn, label).toEqual(touching);
                  else if (from > total) expect(drawn, label).toEqual([length - 1]);
                  else expect(drawn, label).toEqual([]);
                  const drawnHeight =
                    drawn.reduce((sum, i) => sum + (heights[i] ?? 0), 0) +
                    gap * Math.max(0, drawn.length - 1);
                  expect(got.before + drawnHeight + got.after, label).toBe(total);
                  if (drawn.length > 0) expect(got.before, label).toBe(offsets[got.start]);
                }
              }
    // Each run covers the same bound, so a change in the count means the bound moved.
    expect(cases).toBeGreaterThan(20_000);
  });

  it("opens a long list at its end with a screenful drawn, not the whole list", () => {
    // The long thread of the scoreboard: 2,000 rows of about 24 px in a 600 px box.
    const heights = Array.from({ length: 2_000 }, (_, i) => 20 + (i % 9));
    const got = rowsInView({ heights, gap: 0, top: 0, height: 600, overscan: 600, fromEnd: true });
    expect(got.end).toBe(2_000);
    expect(got.end - got.start).toBeLessThan(60);
  });
});

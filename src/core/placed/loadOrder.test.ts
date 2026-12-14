import { describe, expect, it } from "vitest";
import { addReading, percentile90 } from "./loadOrder";

// INF-11418, the captain's "P90 of all memory usage reads so far": a run counts at the
// nearest-rank 90th percentile of its readings, the least reading at or above nine in ten.
describe("a run's 90th-percentile memory reading", () => {
  const gib = 1024 ** 3;
  const sortedFrom = (readings: number[]) => {
    const sorted: number[] = [];
    for (const bytes of readings) addReading(sorted, bytes);
    return sorted;
  };

  it("is the ninth smallest of ten readings and the eighteenth of twenty, whatever order they came in", () => {
    const ten = [7, 3, 10, 1, 9, 2, 8, 4, 6, 5].map((n) => n * gib);
    expect(percentile90(sortedFrom(ten))).toBe(9 * gib);
    const twenty = [12, 4, 19, 7, 1, 16, 9, 20, 3, 14, 6, 18, 11, 2, 17, 8, 13, 5, 15, 10].map(
      (n) => n * gib,
    );
    expect(percentile90(sortedFrom(twenty))).toBe(18 * gib);
  });

  it("is the one reading there is, and nothing before the first", () => {
    expect(percentile90(sortedFrom([3 * gib]))).toBe(3 * gib);
    expect(percentile90([])).toBe(0);
  });
});

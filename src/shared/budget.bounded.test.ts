import { afterEach, describe, expect, it } from "vitest";
import {
  type AccountBudget,
  type BudgetPeriod,
  budgetPeriod,
  budgetReading,
  SPEND_PERIODS,
} from "./budget";

/**
 * Bounded checks of a spending budget's two rules (docs/quota.md, "A spending
 * budget"; INF-9941's plan, part 2, with the captain's "missing spend is
 * never zero").
 *
 * 1. A budget's reading never treats missing spend as zero: a period with
 *    records none of which is priced gives no reading, records with no price
 *    or no token counts beside priced ones mark it partial, and only a period
 *    with no records reads as nothing spent.
 * 2. A budget's period is exactly the calendar day, the week from Monday, or
 *    the month holding the moment, in local time, across daylight saving.
 */

const zone = process.env.TZ;
afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

describe("a budget's reading", () => {
  const BUDGETS = [0.01, 1, 10, 1_000_000];
  // The priced records' costs a ledger can sum: a Free model's zero, cents, the budget and past it.
  const COSTS = [0, 0.004, 0.5, 9.99, 10, 25];
  /** The percent left for each budget at each cost, worked out by hand, in COSTS' order. */
  const LEFT: Record<number, number[]> = {
    0.01: [100, 60, 0, 0, 0, 0],
    1: [100, 99.6, 50, 0, 0, 0],
    10: [100, 99.96, 95, 0.1, 0, 0],
    1_000_000: [100, 99.9999996, 99.99995, 99.999001, 99.999, 99.9975],
  };
  const MAX_RECORDS = 4;

  it("is no reading for unpriced records, partial beside priced ones, and nothing spent only with no records", () => {
    let cases = 0;
    for (const usd of BUDGETS)
      for (const period of SPEND_PERIODS) {
        const budget: AccountBudget = { usd, period };
        for (let records = 0; records <= MAX_RECORDS; records++)
          for (let priced = 0; priced <= records; priced++)
            for (let unpriced = 0; unpriced <= records - priced; unpriced++) {
              const uncounted = records - priced - unpriced;
              // A ledger with no priced record sums to null; with some, to one of the costs.
              for (const cost of priced === 0 ? [null] : COSTS) {
                cases++;
                const reading = budgetReading(budget, { cost, records, unpriced, uncounted });
                const label = JSON.stringify({ usd, records, priced, unpriced, uncounted, cost });
                if (records > 0 && priced === 0) {
                  expect(reading, label).toBeUndefined();
                  continue;
                }
                // No records at all is the one way to nothing spent: the whole budget left.
                const left = cost === null ? 100 : (LEFT[usd]?.[COSTS.indexOf(cost)] as number);
                expect(reading, label).toMatchObject({
                  spent: cost ?? 0,
                  partial: unpriced + uncounted > 0,
                });
                expect(reading?.leftPercent, label).toBeCloseTo(left, 9);
              }
            }
      }
    // Every budget, period and split of up to four records, each priced split at every cost.
    expect(cases).toBe(1_620);
  });

  it("reads no spend at all as nothing spent", () => {
    expect(budgetReading({ usd: 5, period: "day" }, undefined)).toEqual({
      leftPercent: 100,
      spent: 0,
      partial: false,
    });
  });
});

describe("a budget's period", () => {
  // Zones with a one-hour and a half-hour daylight saving change, one south of
  // the equator, one with none, and one whose change falls at midnight.
  const ZONES = [
    "America/Los_Angeles",
    "Europe/Berlin",
    "Australia/Lord_Howe",
    "Asia/Kolkata",
    "America/Santiago",
  ];
  const DAY_MS = 86_400_000;

  /** The local calendar date's day number, worked out in UTC so no local rule enters it. */
  const dayNumber = (at: number) => {
    const date = new Date(at);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
  };
  /** Which period an instant falls in: 1 January 1970 was a Thursday, so +3 starts weeks on Monday. */
  const periodKey = (period: BudgetPeriod, at: number) => {
    if (period === "day") return dayNumber(at);
    if (period === "week") return Math.floor((dayNumber(at) + 3) / 7);
    const date = new Date(at);
    return date.getFullYear() * 12 + date.getMonth();
  };

  it("holds exactly the instants of the moment's local day, Monday week or month", () => {
    let cases = 0;
    for (const tz of ZONES) {
      process.env.TZ = tz;
      // Every day of two years, at its first instant, its noon and its last, in local time.
      for (let day = 0; day < 731; day++) {
        const midnight = new Date(2026, 0, 1 + day).getTime();
        const next = new Date(2026, 0, 2 + day).getTime();
        for (const now of [midnight, new Date(2026, 0, 1 + day, 12).getTime(), next - 1])
          for (const period of SPEND_PERIODS) {
            cases++;
            const { start, end } = budgetPeriod(period, now);
            const key = periodKey(period, now);
            const label = `${tz} ${period} ${new Date(now).toString()}`;
            expect(start <= now && now < end, label).toBe(true);
            // The first instant in the period and the one before it is not; the last and the one after.
            expect(periodKey(period, start), label).toBe(key);
            expect(periodKey(period, start - 1), label).not.toBe(key);
            expect(periodKey(period, end - 1), label).toBe(key);
            expect(periodKey(period, end), label).not.toBe(key);
          }
      }
    }
    expect(cases).toBe(5 * 731 * 3 * 3);
  });
});

import { z } from "zod";
import type { CustomModelCost } from "./customApi";
import type { AccountSpend } from "./quota";

/**
 * A spending budget (docs/quota.md, "A spending budget"; INF-9941's plan,
 * part 2): US dollars per calendar day, week or month, in the home's local
 * time, weeks from Monday, set on an account Infinitary reads no allowance
 * for. The home turns the period's estimated spend in its usage ledger into
 * a reading in an allowance reader's shape, so routing weighs the account
 * as measured and the spent-allowance hold pauses it at the budget.
 */
export const SPEND_PERIODS = ["day", "week", "month"] as const;
export type BudgetPeriod = (typeof SPEND_PERIODS)[number];

export const accountBudgetSchema = z.object({
  usd: z.number().finite().positive(),
  period: z.enum(SPEND_PERIODS),
});
export type AccountBudget = z.infer<typeof accountBudgetSchema>;

/** The reading's window id: one that bounds the whole account (`classifyProviderWindows`). */
export const SPEND_WINDOW_ID = "budget";

/**
 * What a budget row says beside its window, so the row, Why this model and
 * the spent-start card can name the budget: the amount and period, the
 * priced spend counted against it, and whether records with no price or no
 * token counts were left out of that sum.
 */
export const quotaBudgetSchema = accountBudgetSchema.extend({
  spent: z.number().nonnegative(),
  partial: z.boolean(),
});
export type QuotaBudget = z.infer<typeof quotaBudgetSchema>;

/**
 * The calendar period holding `now`, in the local time of the process that
 * reads it: from local midnight of the day, of the week's Monday or of the
 * month's first day, to the next one. Built from calendar fields, so a day
 * across a daylight saving change is 23 or 25 hours long.
 */
export function budgetPeriod(period: BudgetPeriod, now: number): { start: number; end: number } {
  const at = new Date(now);
  const y = at.getFullYear();
  const mo = at.getMonth();
  const d = at.getDate();
  if (period === "month")
    return { start: new Date(y, mo, 1).getTime(), end: new Date(y, mo + 1, 1).getTime() };
  // getDay is 0 on Sunday; a week starts on Monday.
  const back = period === "week" ? (at.getDay() + 6) % 7 : 0;
  const length = period === "week" ? 7 : 1;
  return {
    start: new Date(y, mo, d - back).getTime(),
    end: new Date(y, mo, d - back + length).getTime(),
  };
}

/**
 * The reading a budget gives for one period's spend, or none.
 * Missing spend is never read as zero: with records and none of them
 * priced there is no reading; records with no price or no token counts
 * beside priced ones leave the sum a lower bound, marked `partial`. A
 * period with no records at all has spent nothing.
 */
export function budgetReading(
  budget: AccountBudget,
  spend: Pick<AccountSpend, "cost" | "records" | "unpriced" | "uncounted"> | undefined,
): { leftPercent: number; spent: number; partial: boolean } | undefined {
  const records = spend?.records ?? 0;
  if (records > 0 && (spend?.cost === null || spend?.cost === undefined)) return undefined;
  const spent = records > 0 ? Math.max(0, spend?.cost ?? 0) : 0;
  const partial = records > 0 && (spend?.unpriced ?? 0) + (spend?.uncounted ?? 0) > 0;
  const leftPercent = Math.max(0, Math.min(100, (100 * (budget.usd - spent)) / budget.usd));
  return { leftPercent, spent, partial };
}

/** A model priced Free: every price the person stated is zero, as the form's Free box says. */
export function pricedFree(cost: CustomModelCost | undefined): boolean {
  return (
    cost?.input === 0 &&
    cost.output === 0 &&
    (cost.cacheRead ?? 0) === 0 &&
    (cost.cacheWrite ?? 0) === 0
  );
}

/**
 * Whether a custom connection's models let a budget count its spend: every
 * model needs a price or Free (`unpriced` lists one with neither), and a
 * connection whose models are all Free has nothing to count.
 */
export function budgetCounts(
  models: readonly { cost?: CustomModelCost | undefined; unpriced?: boolean }[],
): "counts" | "unpriced" | "free" {
  if (models.some((model) => model.unpriced)) return "unpriced";
  if (models.length > 0 && models.every((model) => pricedFree(model.cost))) return "free";
  return "counts";
}

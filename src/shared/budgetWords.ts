import type { AccountBudget, BudgetPeriod, QuotaBudget } from "./budget";
import { formatUsd } from "./i18n/format.ts";
import * as m from "./i18n/messages.generated.ts";

/** Whole dollars as typed, cents otherwise; a spend under one cent keeps its first digits. */
export const budgetDollars = (usd: number) =>
  formatUsd(
    usd,
    Number.isInteger(usd)
      ? 0
      : usd > 0 && usd < 0.01
        ? Math.min(6, 1 - Math.floor(Math.log10(usd)))
        : 2,
  );

const PER: Record<BudgetPeriod, (input: { amount: string }) => string> = {
  day: m.settingsBudgetPerDay,
  week: m.settingsBudgetPerWeek,
  month: m.settingsBudgetPerMonth,
};

const SPENT: Record<BudgetPeriod, (input: { spent: string; amount: string }) => string> = {
  day: m.settingsBudgetSpentDay,
  week: m.settingsBudgetSpentWeek,
  month: m.settingsBudgetSpentMonth,
};

/** A budget as a person set it: "$10 a week". */
export function budgetWords(budget: AccountBudget): string {
  return PER[budget.period]({ amount: budgetDollars(budget.usd) });
}

/**
 * What a budget has spent this period: "$4.20 of $10 this week", or "at
 * least" that much when replies with no price or no token counts were left
 * out of the sum (docs/quota.md, "A spending budget").
 */
export function budgetSpentWords(budget: QuotaBudget): string {
  const spent = budgetDollars(budget.spent);
  return SPENT[budget.period]({
    spent: budget.partial ? m.settingsBudgetAtLeast({ amount: spent }) : spent,
    amount: budgetDollars(budget.usd),
  });
}

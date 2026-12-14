import { z } from "zod";
import type { AccountView } from "./accounts";
import type { ActionLine } from "./actions";
import { type AccountBudget, accountBudgetSchema } from "./budget";
import { formatUsd } from "./costLimit";

/**
 * The catalog line for an account's spending budget (docs/quota.md, "A
 * spending budget"): asked, since a budget only paces work and holds the
 * account the way a spent allowance does.
 */
export const budgetLines = {
  "account-budget": {
    area: "intelligence",
    tier: "asked",
    change: "inf:accounts:budget",
    current: "inf:accounts:list",
    value: z.strictObject({
      accountId: z.string().min(1),
      budget: accountBudgetSchema.nullable(),
    }),
    // i18n-exempt: served to the first mate, a model, never shown
    line: "Set an account's spending budget when asked: {usd, period} in estimated US dollars per day, week or month (calendar periods in the home computer's time, weeks from Monday), or null to remove it. Only the home computer's own custom connections without an allowance reader, OpenRouter and Amazon Bedrock take one, and a custom connection needs a price or Free on each model first. Routing then weighs the account against an even pace to its budget, and holds it once the budget is spent until the period resets.",
    toRequest: (v) => [v.accountId, v.budget],
    readValue: (c) => ({
      accounts: (c as AccountView[]).map((a) => ({
        id: a.id,
        provider: a.providerId,
        budget: a.budget ?? null,
      })),
    }),
    done: (v) => {
      const budget = v.budget as AccountBudget | null;
      // i18n-exempt: served to the first mate, a model, never shown
      return budget
        ? `account ${v.accountId} budget ${formatUsd(budget.usd)} per ${budget.period}`
        : `account ${v.accountId} budget removed`;
    },
  },
} as const satisfies Record<string, ActionLine>;

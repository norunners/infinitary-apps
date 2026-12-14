import { OPENROUTER_PROVIDER_ID } from "@shared/budgetProviders";
import type { AccountSpend } from "@shared/quota";
import { describe, expect, it } from "vitest";
import { budgetRow } from "../quota/budgetRows";
import { buildModelsCatalog } from "../quota/catalog";
import { parseCodexUsage } from "../quota/providers/codex";
import { route } from "./routingEngine";

/**
 * Routing by a spending budget (docs/routing.md, "Models no allowance is
 * read for"; INF-9941's plan, part 2): a budgeted connection is weighed as
 * measured, so behind an even pace to its budget it ranks ahead of a
 * subscription on pace, ahead of it it yields, and spent it serves nothing.
 */

const PROVIDER = "fm-custom-0123456789abcdef";
const custom = { provider: PROVIDER, id: "operator-model", name: "Operator model" };
const codex = { provider: "openai-codex", id: "gpt-6-astra", name: "GPT-6 Astra" };
// Noon local: half of the budget's day has passed.
const AT = new Date(2026, 10, 18, 12).getTime();

// A Codex week half used with half of it left: on an even pace.
const codexRow = {
  provider: "codex",
  label: "Codex",
  accountId: "codex-personal",
  status: "ok" as const,
  stale: false,
  windows: parseCodexUsage(
    {
      plan_type: "pro",
      rate_limit: {
        primary_window: {
          used_percent: 50,
          reset_after_seconds: 3.5 * 86_400,
          limit_window_seconds: 604_800,
        },
      },
    },
    AT,
  ).windows,
};

/** Who serves a medium start once the connection's $10 day budget has spent `spent` by noon. */
function serves(spent: number) {
  const ledger: AccountSpend[] = [
    { accountId: "acct_gateway", cost: spent, records: 3, unpriced: 0, uncounted: 0 },
  ];
  const budget = budgetRow(
    {
      accountId: "acct_gateway",
      providerId: PROVIDER,
      providerLabel: "Team gateway",
      label: "Team gateway",
      budget: { usd: 10, period: "day" },
    },
    () => ledger,
    AT,
  );
  if (!budget) throw new Error("A priced day gives a reading");
  const models = [custom, codex];
  const catalog = buildModelsCatalog(
    models,
    [budget, codexRow],
    new Date(AT).toISOString(),
    AT,
  ).models;
  return route({
    catalog,
    available: models,
    slotted: models.map((model) => ({ provider: model.provider, id: model.id, slot: "medium" })),
    pins: [],
    bucket: "medium",
  }).choice;
}

describe("a budgeted connection beside a subscription on pace", () => {
  it("serves the start while its spending is behind an even pace to the budget", () => {
    expect(serves(2)).toEqual({ provider: custom.provider, id: custom.id });
  });

  it("yields once its spending is ahead of that pace", () => {
    expect(serves(8)).toEqual({ provider: codex.provider, id: codex.id });
  });

  it("serves nothing once the budget is spent", () => {
    expect(serves(10)).toEqual({ provider: codex.provider, id: codex.id });
    expect(serves(12)).toEqual({ provider: codex.provider, id: codex.id });
  });
});

/**
 * Two OpenRouter accounts on the home, one with a $10 day budget that has
 * spent $2 by noon, behind an even pace. The captain's answer on this
 * change's review (INF-10023): a provider is measured by budget only while
 * every enabled account of it has one, so the account without a budget
 * keeps ranking as one no allowance is read for.
 */
function openRouterServes(budgeted: readonly string[]) {
  const openrouter = {
    provider: OPENROUTER_PROVIDER_ID,
    id: "openai/gpt-oss-120b",
    name: "gpt-oss-120b",
  };
  const ledger: AccountSpend[] = budgeted.map((accountId) => ({
    accountId,
    cost: 2,
    records: 3,
    unpriced: 0,
    uncounted: 0,
  }));
  const rows = budgeted.flatMap((accountId) => {
    const row = budgetRow(
      {
        accountId,
        providerId: OPENROUTER_PROVIDER_ID,
        providerLabel: "OpenRouter",
        label: accountId,
        budget: { usd: 10, period: "day" },
      },
      () => ledger,
      AT,
    );
    return row ? [row] : [];
  });
  const models = [openrouter, codex];
  const catalog = buildModelsCatalog(
    models,
    [...rows, codexRow],
    new Date(AT).toISOString(),
    AT,
    (provider) => (provider === OPENROUTER_PROVIDER_ID ? ["or-work", "or-personal"] : undefined),
  ).models;
  return route({
    catalog,
    available: models,
    slotted: models.map((model) => ({ provider: model.provider, id: model.id, slot: "medium" })),
    pins: [],
    bucket: "medium",
  }).choice;
}

describe("a provider with a budget on only some of its accounts", () => {
  it("ranks as today, after the subscription, while one account has no budget", () => {
    expect(openRouterServes(["or-work"])).toEqual({ provider: codex.provider, id: codex.id });
  });

  it("is weighed by its budgets once every account has one", () => {
    expect(openRouterServes(["or-work", "or-personal"])).toEqual({
      provider: OPENROUTER_PROVIDER_ID,
      id: "openai/gpt-oss-120b",
    });
  });
});

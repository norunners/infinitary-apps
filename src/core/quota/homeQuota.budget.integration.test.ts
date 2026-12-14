import { budgetPeriod } from "@shared/budget";
import { OPENROUTER_PROVIDER_ID } from "@shared/budgetProviders";
import { describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ownAllowance } from "../accounts/ownAccounts";
import { absentKeychain } from "../host";
import { fixture, input, vault } from "../pi/customApiAccountsFixture";
import { UsageStore } from "../storage/usageStore";
import { startHomeQuota } from "./homeQuota";

/**
 * A spending budget on a custom connection (docs/quota.md, "A spending
 * budget"; INF-9941's plan, part 2): the home turns the period's priced
 * spend in its usage ledger into a reading, so the connection's model joins
 * the catalog as measured and a spent budget holds the account until the
 * period ends. Missing spend is never zero.
 *
 * Real parts: the account vault and its custom connection owner, the
 * home's allowance readings, its usage ledger and model catalog, and the
 * hold. Stand-in: the gateway (a local server) that checks the model.
 */

// Integration (docs/test-cohorts.md): each case starts a local server.
vi.setConfig({ testTimeout: 20_000 });

const MODEL = "operator-model";
/** The person's price for the model, in US dollars per million tokens. */
const PRICED = { input: 3, output: 15 };

/** A home with one checked connection whose model has `cost`, or no price with null. */
async function home(cost: { input?: number; output?: number } | null = PRICED) {
  const api = await fixture();
  const world = vault();
  const db = freshDatabase();
  const usage = new UsageStore(db);
  const root = scratchDir("budget-home-");
  const served = { read: () => undefined, retryDeferred: async () => {} } as never;
  const allowance = ownAllowance(
    { vault: world.vault, served, readAccount: async () => {} },
    {
      access: async () => undefined,
      configDir: () => `${root}/.claude`,
      keychain: absentKeychain,
      mayAsk: true,
    },
  );
  const homeQuota = startHomeQuota({
    standIns: {},
    db,
    own: { vault: world.vault, served, allowance },
    auth: { catalogModels: () => [] } as never,
    broadcast: () => {},
  });
  const base = input(api.baseUrl);
  const draft = world.vault.customPrepare({
    ...base,
    label: "Team gateway",
    models: base.models.map((model) => ({ ...model, ...(cost ? { cost } : {}) })),
  });
  await world.vault.customCheck(draft.draftId ?? "", MODEL);
  const account = await world.vault.customSave(draft.draftId ?? "", false);
  return {
    vault: world.vault,
    homeQuota,
    account,
    /** One reply on the connection now, as the ledger records a turn: a cost, or none when unpriced. */
    reply(costUsd: number | undefined, counted = true) {
      usage.record({
        taskId: "budget-task",
        accountId: account.id,
        model: { provider: account.providerId, id: MODEL },
        usage: {
          ...(counted ? { input: 1_000, output: 200 } : {}),
          ...(costUsd !== undefined ? { cost: costUsd, costSource: "listed-prices" as const } : {}),
        },
        at: Date.now(),
      });
    },
    row: () =>
      homeQuota.quota.latest()?.providers.find((provider) => provider.accountId === account.id),
    catalogRow: () =>
      homeQuota.quota
        .latestModels()
        ?.models.find((model) => model.provider === account.providerId && model.id === MODEL),
  };
}

describe("a spending budget on a custom connection", () => {
  it("reads the day's priced spend as the allowance left, and its model joins the catalog as measured", async () => {
    const run = await home();
    await run.homeQuota.quota.refresh("demand");
    expect(run.row()).toBeUndefined();
    expect(run.catalogRow()).toBeUndefined();

    await run.homeQuota.setBudget(run.account.id, { usd: 10, period: "day" });
    const { end } = budgetPeriod("day", Date.now());
    expect(run.row()).toMatchObject({
      status: "ok",
      label: "Team gateway",
      windows: [{ id: "budget", percentRemaining: 100, resetsAtMs: end }],
      budget: { usd: 10, period: "day", spent: 0, partial: false },
    });
    expect(run.catalogRow()).toMatchObject({ effectivePercentRemaining: 100 });

    run.reply(7.5);
    run.reply(undefined, false);
    await run.homeQuota.quota.refresh("demand");
    expect(run.row()?.windows).toMatchObject([{ percentRemaining: 25 }]);
    expect(run.row()?.budget).toEqual({ usd: 10, period: "day", spent: 7.5, partial: true });
    expect(run.catalogRow()).toMatchObject({ effectivePercentRemaining: 25 });
    expect(run.vault.cutOff(run.account.id)).toBeUndefined();
  });

  it("holds the account at a spent budget until the day ends, and a larger budget ends the hold", async () => {
    const run = await home();
    await run.homeQuota.setBudget(run.account.id, { usd: 5, period: "day" });
    run.reply(6);
    await run.homeQuota.quota.refresh("demand");
    expect(run.row()?.windows).toMatchObject([{ percentRemaining: 0 }]);
    expect(run.vault.cutOff(run.account.id)).toMatchObject({
      class: "no_headroom",
      resetsAt: budgetPeriod("day", Date.now()).end,
    });

    await run.homeQuota.setBudget(run.account.id, { usd: 20, period: "day" });
    expect(run.row()?.windows).toMatchObject([{ percentRemaining: 70 }]);
    expect(run.vault.cutOff(run.account.id)).toBeUndefined();
  });

  // A month's whole read can stall the window (docs/usage.md, "A pay-per-use
  // account's month"), so a month budget adds to the month line's folded read.
  it("reads a month budget from the month line's folded read, adding each refresh's new replies", async () => {
    const run = await home();
    const wholePeriod = vi.spyOn(UsageStore.prototype, "spendBetween");
    try {
      await run.homeQuota.setBudget(run.account.id, { usd: 10, period: "month" });
      run.reply(2);
      await run.homeQuota.quota.refresh("demand");
      expect(run.row()?.budget).toEqual({ usd: 10, period: "month", spent: 2, partial: false });
      run.reply(3);
      await run.homeQuota.quota.refresh("demand");
      expect(run.row()?.budget).toEqual({ usd: 10, period: "month", spent: 5, partial: false });
      expect(run.row()?.windows).toMatchObject([
        { percentRemaining: 50, resetsAtMs: budgetPeriod("month", Date.now()).end },
      ]);
      expect(wholePeriod).not.toHaveBeenCalled();
    } finally {
      wholePeriod.mockRestore();
    }
  });

  it("reads no allowance from replies with no price, so the model stays out of the catalog", async () => {
    const run = await home();
    await run.homeQuota.setBudget(run.account.id, { usd: 10, period: "month" });
    run.reply(undefined);
    run.reply(undefined, false);
    await run.homeQuota.quota.refresh("demand");
    expect(run.row()).toBeUndefined();
    expect(run.catalogRow()).toBeUndefined();
  });

  it("refuses a budget while a model has no price", async () => {
    const run = await home(null);
    await expect(
      run.homeQuota.setBudget(run.account.id, { usd: 10, period: "week" }),
    ).rejects.toThrow(MODEL);
    expect(run.vault.budget(run.account.id)).toBeUndefined();
  });

  it("refuses a budget on a connection whose models are all Free", async () => {
    const run = await home({ input: 0, output: 0 });
    await expect(
      run.homeQuota.setBudget(run.account.id, { usd: 10, period: "week" }),
    ).rejects.toThrow("Free");
    expect(run.vault.budget(run.account.id)).toBeUndefined();
  });
});

/**
 * The captain's answer on this change's review (INF-10023): OpenRouter and
 * Amazon Bedrock list each model once for all of a provider's accounts, so
 * the home measures them by budget only while every enabled account has
 * one, and a second account without a budget keeps ranking as today.
 */
describe("a spending budget on one of two OpenRouter accounts", () => {
  it("leaves OpenRouter out of the catalog until every account has a budget", async () => {
    const world = vault();
    const db = freshDatabase();
    const root = scratchDir("budget-openrouter-home-");
    const served = { read: () => undefined, retryDeferred: async () => {} } as never;
    const allowance = ownAllowance(
      { vault: world.vault, served, readAccount: async () => {} },
      {
        access: async () => undefined,
        configDir: () => `${root}/.claude`,
        keychain: absentKeychain,
        mayAsk: true,
      },
    );
    const homeQuota = startHomeQuota({
      standIns: {},
      db,
      own: { vault: world.vault, served, allowance },
      auth: { catalogModels: () => [] } as never,
      broadcast: () => {},
    });
    const bridge = {
      notify: () => {},
      prompt: async () => "sk-or-v1-0000000000000000",
      openExternal: async () => {},
    };
    const work = await world.vault.add(OPENROUTER_PROVIDER_ID, "api_key", bridge);
    const personal = await world.vault.add(OPENROUTER_PROVIDER_ID, "api_key", bridge);
    const openRouterRows = () =>
      homeQuota.quota
        .latestModels()
        ?.models.filter((model) => model.provider === OPENROUTER_PROVIDER_ID) ?? [];

    await homeQuota.setBudget(work.id, { usd: 10, period: "day" });
    expect(
      homeQuota.quota.latest()?.providers.find((row) => row.accountId === work.id)?.windows,
    ).toMatchObject([{ id: "budget", percentRemaining: 100 }]);
    expect(openRouterRows()).toEqual([]);
    // A rebuild with no new reading (a model list landed) keeps the rule too.
    homeQuota.quota.recatalog();
    expect(openRouterRows()).toEqual([]);

    await homeQuota.setBudget(personal.id, { usd: 5, period: "week" });
    expect(openRouterRows().length).toBeGreaterThan(0);
    expect(openRouterRows()[0]).toMatchObject({ effectivePercentRemaining: 100 });
  });
});

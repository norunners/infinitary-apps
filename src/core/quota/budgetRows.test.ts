import type { AccountView } from "@shared/accounts";
import type { BudgetPeriod } from "@shared/budget";
import type { CustomApiView } from "@shared/customApi";
import type { AccountSpend, QuotaProviderView } from "@shared/quota";
import type { ComputerSignIns } from "@shared/signIns";
import { describe, expect, it } from "vitest";
import { type BudgetAccount, budgetRow, withBudgetRows } from "./budgetRows";

/**
 * A spending budget's row (docs/quota.md, "A spending budget"; INF-9941's
 * plan, part 2): one budget per connection, counting its turns on every
 * computer, read in an allowance reader's shape.
 */

const HOME_ID = "acct_home_gateway";
const COPY_ID = "acct_copy_on_mini";
const PROVIDER = "fm-custom-team-gateway";
// Wednesday 18 November 2026, 3pm local.
const NOW = new Date(2026, 10, 18, 15).getTime();

const account = (budget: BudgetAccount["budget"], extra: Partial<BudgetAccount> = {}) => ({
  accountId: HOME_ID,
  providerId: PROVIDER,
  providerLabel: "Team gateway",
  label: "Team gateway",
  budget,
  ...extra,
});

/** The ledger's rows for a period, as `UsageStore.spendBetween` returns them. */
const ledger =
  (rows: AccountSpend[]) =>
  (_period: BudgetPeriod): AccountSpend[] =>
    rows;

describe("a budget's row", () => {
  it("counts the connection's turns booked on the home and on its copies on other computers against one budget", () => {
    const row = budgetRow(
      account({ usd: 10, period: "week" }, { copies: [COPY_ID] }),
      ledger([
        { accountId: HOME_ID, cost: 1.5, records: 3, unpriced: 0, uncounted: 0 },
        { accountId: COPY_ID, cost: 2.5, records: 2, unpriced: 0, uncounted: 1 },
        { accountId: "acct_someone_else", cost: 40, records: 9, unpriced: 0, uncounted: 0 },
      ]),
      NOW,
    );
    expect(row).toMatchObject({
      provider: PROVIDER,
      label: "Team gateway",
      accountId: HOME_ID,
      status: "ok",
      measuredAt: NOW,
      budget: { usd: 10, period: "week", spent: 4, partial: true },
    });
    // One account-wide window: 60% left, from Monday 16 November to Monday 23 November.
    expect(row?.windows).toMatchObject([
      {
        id: "budget",
        percentRemaining: 60,
        startsAtMs: new Date(2026, 10, 16).getTime(),
        resetsAtMs: new Date(2026, 10, 23).getTime(),
      },
    ]);
  });

  it("gives no row for a connection whose models are all Free, or whose period's records have no price", () => {
    const priced = ledger([{ accountId: HOME_ID, cost: 3, records: 1, unpriced: 0, uncounted: 0 }]);
    expect(budgetRow(account({ usd: 10, period: "day" }, { allFree: true }), priced, NOW)).toBe(
      undefined,
    );
    const unpriced = ledger([
      { accountId: HOME_ID, cost: null, records: 2, unpriced: 1, uncounted: 1 },
    ]);
    expect(budgetRow(account({ usd: 10, period: "day" }), unpriced, NOW)).toBeUndefined();
  });

  it("reads a copy's priced turns when the home's own are unpriced", () => {
    const row = budgetRow(
      account({ usd: 20, period: "month" }, { copies: [COPY_ID] }),
      ledger([
        { accountId: HOME_ID, cost: null, records: 2, unpriced: 2, uncounted: 0 },
        { accountId: COPY_ID, cost: 5, records: 1, unpriced: 0, uncounted: 0 },
      ]),
      NOW,
    );
    expect(row?.budget).toEqual({ usd: 20, period: "month", spent: 5, partial: true });
    expect(row?.windows[0]?.percentRemaining).toBe(75);
  });
});

describe("a home budget laid on a computer's copies", () => {
  const homeRow = budgetRow(
    account({ usd: 10, period: "day" }),
    ledger([{ accountId: HOME_ID, cost: 9, records: 4, unpriced: 0, uncounted: 0 }]),
    NOW,
  ) as QuotaProviderView;
  const copyAccount: AccountView = {
    id: COPY_ID,
    providerId: "fm-custom-team-gateway-mini",
    kind: "api_key",
    label: "Team gateway",
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: NOW - 86_400_000,
  };
  const copyView = {
    accountId: COPY_ID,
    label: "Team gateway",
    home: { name: HOME_ID, state: "current" },
  } as CustomApiView;
  const mini = (quota: ComputerSignIns["quota"]): ComputerSignIns => ({
    providers: [],
    accounts: [copyAccount],
    quota,
    custom: [copyView],
  });

  it("gives the copy the home's budget row under its own account and provider", () => {
    const laid = withBudgetRows(
      mini(null),
      (id) => (id === HOME_ID ? homeRow : undefined),
      () => undefined,
      NOW,
    );
    expect(laid?.quota?.providers).toMatchObject([
      {
        provider: "fm-custom-team-gateway-mini",
        accountId: COPY_ID,
        windows: [{ id: "budget", percentRemaining: 10 }],
        budget: { usd: 10, spent: 9 },
      },
    ]);
  });

  it("holds the copy with the home's own hold until the day ends, the same hold at every reading", () => {
    const MIDNIGHT = new Date(2026, 10, 19).getTime();
    // The home began holding the account at 1pm, when the day's spend first reached the budget.
    const homeHold = {
      class: "no_headroom" as const,
      since: NOW - 2 * 3_600_000,
      resetsAt: MIDNIGHT,
    };
    const spentAt = (at: number) =>
      budgetRow(
        account({ usd: 10, period: "day" }),
        ledger([{ accountId: HOME_ID, cost: 12, records: 5, unpriced: 0, uncounted: 0 }]),
        at,
      ) as QuotaProviderView;
    const copyHold = (at: number) =>
      withBudgetRows(
        mini(null),
        () => spentAt(at),
        () => homeHold,
        at,
      )?.accounts.find((entry) => entry.id === COPY_ID)?.cutOff;
    // Two quota refreshes five minutes apart lay one hold: the first mate hears of it once.
    expect(copyHold(NOW)).toEqual(homeHold);
    expect(copyHold(NOW + 5 * 60_000)).toEqual(homeHold);
    // Budget left, or a home hold that is not the budget's: the copy stays unheld.
    expect(
      withBudgetRows(
        mini(null),
        () => homeRow,
        () => undefined,
        NOW,
      )?.accounts.find((entry) => entry.id === COPY_ID)?.cutOff,
    ).toBeUndefined();
    expect(
      withBudgetRows(
        mini(null),
        () => spentAt(NOW),
        () => ({ class: "signed_out", since: NOW }),
        NOW,
      )?.accounts.find((entry) => entry.id === COPY_ID)?.cutOff,
    ).toBeUndefined();
  });

  it("keeps a reading the computer took itself for the copy", () => {
    const own: QuotaProviderView = {
      provider: "fm-custom-team-gateway-mini",
      label: "Team gateway",
      accountId: COPY_ID,
      status: "ok",
      stale: false,
      windows: [
        {
          ...(homeRow.windows[0] as QuotaProviderView["windows"][number]),
          id: "seven_day",
          percentRemaining: 80,
        },
      ],
    };
    const signIns = mini({
      generatedAt: new Date(NOW).toISOString(),
      fetchedAt: NOW,
      providers: [own],
    });
    expect(
      withBudgetRows(
        signIns,
        () => homeRow,
        () => undefined,
        NOW,
      ),
    ).toBe(signIns);
  });
});

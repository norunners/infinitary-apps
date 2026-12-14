import type { AccountView } from "@shared/accounts";
import {
  type AccountBudget,
  type BudgetPeriod,
  budgetPeriod,
  budgetReading,
  SPEND_WINDOW_ID,
} from "@shared/budget";
import * as m from "@shared/i18n/messages.generated";
import type { AccountSpend, QuotaProviderView } from "@shared/quota";
import type { ComputerSignIns } from "@shared/signIns";
import { buildWindow } from "./pace";

/**
 * One account with a spending budget, as the home reads it
 * (docs/quota.md, "A spending budget"): its own id and every id its turns are
 * booked under on a computer that runs work (`copies`, a home connection's
 * copies there), and whether it has nothing to count (`allFree`, every model
 * of a custom connection priced Free).
 */
export type BudgetAccount = {
  accountId: string;
  providerId: string;
  /** The row's provider name: a custom connection's own label, or OpenRouter's or Amazon Bedrock's. */
  providerLabel: string;
  label: string;
  budget: AccountBudget;
  copies?: readonly string[];
  allFree?: boolean;
};

/** The spend of several booked ids added up as one; a cost stays null only while none is priced. */
export function addSpend(
  rows: readonly AccountSpend[],
  ids: readonly string[],
): Omit<AccountSpend, "accountId"> {
  const wanted = new Set(ids);
  let cost: number | null = null;
  let records = 0;
  let unpriced = 0;
  let uncounted = 0;
  for (const row of rows) {
    if (!wanted.has(row.accountId)) continue;
    if (row.cost !== null) cost = (cost ?? 0) + row.cost;
    records += row.records;
    unpriced += row.unpriced;
    uncounted += row.uncounted;
  }
  return { cost, records, unpriced, uncounted };
}

/**
 * The allowance row a budget gives at `now`, or none: one account-wide
 * window, left = budget less the period's priced spend, resetting at the
 * period's end, measured now. No row when nothing could be counted - every
 * model Free, or records with none priced - so the account ranks as one no
 * allowance is read for, never as zero spent.
 */
export function budgetRow(
  account: BudgetAccount,
  spendFor: (period: BudgetPeriod) => readonly AccountSpend[],
  now: number,
): QuotaProviderView | undefined {
  if (account.allFree) return undefined;
  const { start, end } = budgetPeriod(account.budget.period, now);
  const spend = addSpend(spendFor(account.budget.period), [
    account.accountId,
    ...(account.copies ?? []),
  ]);
  const reading = budgetReading(account.budget, spend);
  if (!reading) return undefined;
  return {
    provider: account.providerId,
    label: account.providerLabel,
    accountId: account.accountId,
    accountLabel: account.label,
    status: "ok",
    stale: false,
    measuredAt: now,
    windows: [
      buildWindow({
        id: SPEND_WINDOW_ID,
        label: m.settingsBudgetWindow(),
        percentRemaining: reading.leftPercent,
        resetsAtMs: end,
        startsAtMs: start,
        windowSeconds: (end - start) / 1000,
        now,
      }),
    ],
    budget: { ...account.budget, spent: reading.spent, partial: reading.partial },
  };
}

/** A home connection's copy on a computer that runs work: its account id there and the home's. */
export type BudgetCopy = { accountId: string; home: string };

/** The copies of the home's connections a computer says it holds (`CustomApiView.home`). */
export function budgetCopiesOf(signIns: ComputerSignIns | null | undefined): BudgetCopy[] {
  return (signIns?.custom ?? []).flatMap((view) =>
    view.home && view.accountId ? [{ accountId: view.accountId, home: view.home.name }] : [],
  );
}

/**
 * What a computer said, with the home's budget rows laid on its copies of
 * the home's connections, so routing there weighs a copy by the one budget
 * its home connection holds. A row the computer read itself for that
 * account, an allowance reader's there, wins. A spent budget also lays the
 * home's standing no_headroom hold on the copy's account until the period
 * ends, since placed work reads the copy's cut-off, not the home's
 * (docs/quota.md, "A spending budget"). The home's hold keeps the moment it
 * began across readings, and the first mate hears of a hold once per that
 * moment, so the copy's must keep it too.
 */
export function withBudgetRows(
  signIns: ComputerSignIns | null,
  rowOf: (homeAccountId: string) => QuotaProviderView | undefined,
  holdOf: (homeAccountId: string) => AccountView["cutOff"],
  now: number,
): ComputerSignIns | null {
  if (!signIns) return signIns;
  const read = new Set(
    (signIns.quota?.providers ?? []).flatMap((row) =>
      row.accountId && row.windows.length > 0 ? [row.accountId] : [],
    ),
  );
  const laid: QuotaProviderView[] = [];
  const held = new Map<string, NonNullable<AccountView["cutOff"]>>();
  for (const copy of budgetCopiesOf(signIns)) {
    if (read.has(copy.accountId)) continue;
    const account = signIns.accounts.find((entry) => entry.id === copy.accountId);
    const row = rowOf(copy.home);
    if (!account || !row) continue;
    const hold = holdOf(copy.home);
    const resetsAt = row.windows[0]?.resetsAtMs;
    // Only the hold the budget set: it ends where the budget's period does.
    if (
      !account.cutOff &&
      hold?.class === "no_headroom" &&
      resetsAt !== undefined &&
      hold.resetsAt === resetsAt &&
      resetsAt > now
    )
      held.set(account.id, { class: "no_headroom", since: hold.since, resetsAt });
    laid.push({
      ...row,
      provider: account.providerId,
      label: account.label,
      accountId: account.id,
      accountLabel: account.label,
    });
  }
  if (laid.length === 0) return signIns;
  const ids = new Set(laid.map((row) => row.accountId));
  const quota = signIns.quota ?? {
    generatedAt: new Date(now).toISOString(),
    fetchedAt: now,
    providers: [],
  };
  return {
    ...signIns,
    accounts: signIns.accounts.map((account) => {
      const cutOff = held.get(account.id);
      return cutOff ? { ...account, cutOff } : account;
    }),
    quota: {
      ...quota,
      providers: [
        ...quota.providers.filter((row) => !row.accountId || !ids.has(row.accountId)),
        ...laid,
      ],
    },
  };
}

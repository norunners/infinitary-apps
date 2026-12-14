import { formatUsd } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { BEDROCK_PROVIDER_ID } from "@shared/providers";
import type { AccountSpend } from "@shared/quota";

/**
 * The signed-in providers billed by use with nothing that reads their
 * allowance, whose rows say their month; every custom connection without an
 * allowance reader says it on its own block.
 */
const PAY_PER_USE_PROVIDERS: readonly string[] = ["openrouter", BEDROCK_PROVIDER_ID];

/** Whether a signed-in account's row says its month, on the desktop and the phone alike. */
export const rowSaysMonth = (account: { providerId: string; allowanceReader?: string }) =>
  PAY_PER_USE_PROVIDERS.includes(account.providerId) && !account.allowanceReader;

/** Cents, except that a spend under one cent keeps its first digits, so it never reads as $0.00. */
const dollars = (cost: number) =>
  formatUsd(cost, cost > 0 && cost < 0.01 ? Math.min(6, 1 - Math.floor(Math.log10(cost))) : 2);

/**
 * The words of a pay-per-use row's month (docs/usage.md, "A pay-per-use
 * account's month"), in order: the estimate, what it leaves out, and which
 * models have no price. A reply with no price or no tokens is counted,
 * never read as free.
 */
export function spendParts(
  row: AccountSpend | undefined,
  unpricedModels: readonly string[] = [],
): string[] {
  const parts: string[] = [];
  if (!row || row.records === 0) parts.push(m.settingsSpendNothing());
  else {
    parts.push(
      row.cost === null
        ? m.settingsSpendNoEstimate()
        : m.settingsSpendMonth({ amount: dollars(row.cost) }),
    );
    if (row.unpriced > 0) parts.push(m.settingsSpendNoPrice({ count: row.unpriced }));
    if (row.uncounted > 0) parts.push(m.settingsSpendNoCounts({ count: row.uncounted }));
  }
  const [only] = unpricedModels;
  if (unpricedModels.length === 1 && only) parts.push(m.settingsSpendModelNoPrice({ model: only }));
  else if (unpricedModels.length > 1)
    parts.push(m.settingsSpendModelsNoPrice({ count: unpricedModels.length }));
  return parts;
}

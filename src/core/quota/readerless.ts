import { type CustomApiView, isCustomApiProvider } from "@shared/customApi";
import type { AccountVault } from "../pi/accountVault";

/** A saved custom connection with a token command and no allowance reader. */
export type CustomTokenConnection = {
  accountId: string;
  providerId: string;
  label: string;
};

/**
 * One computer's enabled custom connections that connect with a token
 * command and have no allowance reader yet, from its account rows and its
 * custom connections as it holds or reports them: what the first mate's
 * allowance line lists beside Claude Code access so the first mate can
 * offer a reader (docs/quota.md, "Offering a reader"), by one rule on every
 * computer.
 */
export function readerlessOf(
  accounts: readonly { id: string; providerId: string; label: string; enabled: boolean }[],
  custom: readonly Pick<
    CustomApiView,
    "accountId" | "enabled" | "tokenCommand" | "allowanceReader"
  >[],
): CustomTokenConnection[] {
  const byId = new Map(
    accounts
      .filter((account) => account.enabled && isCustomApiProvider(account.providerId))
      .map((account) => [account.id, account]),
  );
  if (byId.size === 0) return [];
  return custom.flatMap((view) => {
    if (!view.accountId || !view.enabled || !view.tokenCommand || view.allowanceReader) return [];
    const account = byId.get(view.accountId);
    if (!account) return [];
    return [{ accountId: account.id, providerId: account.providerId, label: account.label }];
  });
}

/**
 * Enabled custom connections on this computer that connect with a token
 * command and have no allowance reader yet (`readerlessOf`), read from its
 * own store.
 */
export function customTokenConnectionsWithoutReader(
  vault: Pick<AccountVault, "list" | "customViews">,
): CustomTokenConnection[] {
  const accounts = vault.list();
  // Its custom views are read only when it holds a custom connection to list.
  if (!accounts.some((account) => account.enabled && isCustomApiProvider(account.providerId)))
    return [];
  let views: ReturnType<AccountVault["customViews"]>;
  try {
    views = vault.customViews();
  } catch {
    return [];
  }
  return readerlessOf(accounts, views);
}

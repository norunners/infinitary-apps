import { rmSync } from "node:fs";
import { join } from "node:path";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { keepsOneAccount } from "@shared/providers";
import type { ComputerSignIns } from "@shared/signIns";
import type { AccountVault } from "../pi/accountVault";
import {
  ANTIGRAVITY_TIER_FILE,
  holdsAntigravityFolder,
  wipeAntigravityFolder,
} from "./antigravityFolder";

/**
 * Antigravity on one account, on agy's own sign-in (docs/antigravity-client.md,
 * "One account on agy's own sign-in"): Google asked that the integration use
 * the sign-in the agy program keeps and that Infinitary manage none of its
 * own. While `keepsOneAccount` holds, each computer keeps one Antigravity
 * account, and a saved setup from a version with several accounts or folder
 * sign-ins moves once, at start (`settleAntigravityAccounts`).
 */

/** What the keeper choice reads of each Antigravity account. */
export type KeeperCandidate = {
  id: string;
  enabled: boolean;
  createdAt: number;
  /** The provider's active account (its pin, `accountMode: "one_active"`). */
  active: boolean;
  /** Already on agy's own sign-in: no folder sign-in of Infinitary's. */
  onAgySignIn: boolean;
};

/**
 * The one Antigravity account a computer keeps: the active one; with none
 * active, one already on agy's own sign-in; else the oldest enabled one;
 * else the oldest. Ties go to the oldest, then the lower id, so every
 * reader of the same accounts keeps the same one.
 */
export function antigravityKeeper(candidates: readonly KeeperCandidate[]): string | undefined {
  const oldest = (pool: readonly KeeperCandidate[]) =>
    [...pool].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))[0]?.id;
  return (
    oldest(candidates.filter((each) => each.active)) ??
    oldest(candidates.filter((each) => each.onAgySignIn)) ??
    oldest(candidates.filter((each) => each.enabled)) ??
    oldest(candidates)
  );
}

/** What one start's move did: the account kept and the ones it removed; nothing when nothing changed. */
export type AntigravitySettled = { kept: string; label: string; removed: string[] };

/**
 * Moves this computer's saved Antigravity setup onto one account on agy's own
 * sign-in, once, before any Antigravity run: the kept account
 * (`antigravityKeeper`) keeps its id, name, model slots, Use on and pin, and
 * its folder sign-in, if any, is wiped and deleted with its plan tier, so it
 * binds to agy's own sign-in. Every other Antigravity account leaves through
 * the vault's own remove path, whose logout wipes its folder sign-in and
 * sends agy nothing while Antigravity keeps one account. A setup already on
 * one account with no folder changes nothing and answers nothing, so the move
 * runs at every start and acts once.
 */
export async function settleAntigravityAccounts(
  vault: Pick<AccountVault, "list" | "pinnedAccount" | "setPin" | "remove">,
  accountsDir: string,
): Promise<AntigravitySettled | undefined> {
  if (!keepsOneAccount(ANTIGRAVITY_PROVIDER_ID)) return undefined;
  const accounts = vault.list(ANTIGRAVITY_PROVIDER_ID);
  if (accounts.length === 0) return undefined;
  const dirOf = (id: string) => join(accountsDir, ANTIGRAVITY_PROVIDER_ID, id);
  const active = vault.pinnedAccount(ANTIGRAVITY_PROVIDER_ID);
  const kept = antigravityKeeper(
    accounts.map((account) => ({
      id: account.id,
      enabled: account.enabled,
      createdAt: account.createdAt,
      active: account.id === active,
      onAgySignIn: !holdsAntigravityFolder(dirOf(account.id)),
    })),
  );
  const keeper = accounts.find((account) => account.id === kept);
  if (!keeper) return undefined;
  const others = accounts.filter((account) => account.id !== keeper.id);
  const keeperHeldFolder = holdsAntigravityFolder(dirOf(keeper.id));
  if (others.length === 0 && !keeperHeldFolder) {
    if (active !== keeper.id) vault.setPin(ANTIGRAVITY_PROVIDER_ID, keeper.id);
    return undefined;
  }
  const removed: string[] = [];
  for (const other of others) {
    try {
      await vault.remove(other.id);
      removed.push(other.id);
    } catch {
      // The next start tries again: the account is still listed.
    }
  }
  if (keeperHeldFolder) {
    wipeAntigravityFolder(dirOf(keeper.id));
    // The tier named the folder's sign-in; agy's own is read at the next check.
    rmSync(join(dirOf(keeper.id), ANTIGRAVITY_TIER_FILE), { force: true });
  }
  if (vault.pinnedAccount(ANTIGRAVITY_PROVIDER_ID) !== keeper.id)
    vault.setPin(ANTIGRAVITY_PROVIDER_ID, keeper.id);
  return { kept: keeper.id, label: keeper.label, removed };
}

/**
 * A computer's report as the home reads it while Antigravity keeps one
 * account: an older computer that runs work still holds several Antigravity
 * accounts until it updates, and the home lists and runs only the one it
 * would keep (`antigravityKeeper`), with that computer's other Antigravity
 * rows, readings and model lists left out. Its Antigravity provider says
 * `oneAccount`, which an older computer never sends, so its chip and rows
 * offer no second account, and its kept row names no login, so no card asks
 * to move it into a folder of its own. Every other provider's rows come back
 * unchanged.
 */
export function oneAntigravityRow(signIns: ComputerSignIns | null): ComputerSignIns | null {
  if (!signIns || !keepsOneAccount(ANTIGRAVITY_PROVIDER_ID)) return signIns;
  const marked = signIns.providers.some(
    (provider) => provider.id === ANTIGRAVITY_PROVIDER_ID && provider.oneAccount !== true,
  )
    ? {
        ...signIns,
        providers: signIns.providers.map((provider) =>
          provider.id === ANTIGRAVITY_PROVIDER_ID
            ? { ...provider, oneAccount: true as const }
            : provider,
        ),
      }
    : signIns;
  return withoutOtherRows(marked);
}

function withoutOtherRows(signIns: ComputerSignIns): ComputerSignIns {
  const rows = signIns.accounts.filter((account) => account.providerId === ANTIGRAVITY_PROVIDER_ID);
  if (rows.length < 2)
    return rows.some((row) => row.antigravityLogin !== undefined)
      ? { ...signIns, accounts: signIns.accounts.map(withoutLogin) }
      : signIns;
  const kept = antigravityKeeper(
    rows.map((row) => ({
      id: row.id,
      enabled: row.enabled,
      createdAt: row.createdAt,
      active: row.pinned,
      onAgySignIn: row.antigravityLogin !== "own-folder",
    })),
  );
  const hidden = new Set(rows.flatMap((row) => (row.id === kept ? [] : [row.id])));
  return {
    ...signIns,
    accounts: signIns.accounts.filter((account) => !hidden.has(account.id)).map(withoutLogin),
    quota: signIns.quota
      ? {
          ...signIns.quota,
          providers: signIns.quota.providers.filter(
            (row) => row.accountId === undefined || !hidden.has(row.accountId),
          ),
        }
      : null,
    ...(signIns.served
      ? { served: signIns.served.filter((row) => !hidden.has(row.accountId)) }
      : {}),
    ...(signIns.limitRefused
      ? { limitRefused: signIns.limitRefused.filter((row) => !hidden.has(row.accountId)) }
      : {}),
  };
}

/**
 * An older computer's Antigravity row without the login it names: on one
 * account there is no folder of its own to move into, so a row saying
 * `terminal` must not ask for that sign-in (`asksOwnFolderSignIn`).
 */
function withoutLogin<T extends { providerId: string; antigravityLogin?: unknown }>(row: T): T {
  if (row.providerId !== ANTIGRAVITY_PROVIDER_ID || row.antigravityLogin === undefined) return row;
  const { antigravityLogin: _login, ...rest } = row;
  return rest as T;
}

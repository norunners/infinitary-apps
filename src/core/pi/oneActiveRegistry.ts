import { isOneActiveProvider, keepsOneAccount, PROVIDER_CATALOG } from "@shared/providers";
import type { AccountRecord } from "./accountRecord";

export type OneActiveRegistryState = {
  accounts: AccountRecord[];
  pins: Record<string, string>;
  oneActiveMigrated?: string[];
};

/**
 * Marks a one-active provider as migrated when an account is added and
 * activates the first connected account by itself.
 */
export function activateAddedOneActive(
  registry: OneActiveRegistryState,
  providerId: string,
  accountId: string,
  isFirstOfProvider: boolean,
): void {
  if (!isOneActiveProvider(providerId)) return;
  const migrated = new Set(registry.oneActiveMigrated ?? []);
  migrated.add(providerId);
  registry.oneActiveMigrated = [...migrated];
  if (isFirstOfProvider && !registry.pins[providerId]) {
    registry.pins[providerId] = accountId;
  }
}

/**
 * Clears the active pin when a one-active provider's active account is paused,
 * leaving none active until the captain chooses one. A provider that keeps one
 * account (`keepsOneAccount`) offers no choice, so resuming its account makes
 * it active again.
 */
export function pinOneActiveOnPause(
  registry: OneActiveRegistryState,
  providerId: string,
  accountId: string,
  enabled: boolean,
): void {
  if (!enabled && isOneActiveProvider(providerId) && registry.pins[providerId] === accountId) {
    delete registry.pins[providerId];
  }
  if (enabled && keepsOneAccount(providerId) && !registry.pins[providerId]) {
    registry.pins[providerId] = accountId;
  }
}

/** Parses the optional `oneActiveMigrated` field from a loaded registry file. */
export function readOneActiveMigrated(raw: unknown): { oneActiveMigrated?: string[] } {
  if (!Array.isArray(raw)) return {};
  return { oneActiveMigrated: raw.filter((id): id is string => typeof id === "string") };
}

/**
 * One-time migration for accounts connected before one-active mode existed:
 * pins the earliest-created enabled account of each one-active provider that
 * has no pin, and records the provider so a later pause or removal stays
 * unpinned across restarts. Returns true if the registry was modified.
 */
export function migrateOneActivePins(registry: OneActiveRegistryState): boolean {
  if (registry.accounts.length === 0) return false;
  const migrated = new Set(registry.oneActiveMigrated ?? []);
  let changed = false;
  for (const entry of PROVIDER_CATALOG) {
    if (!isOneActiveProvider(entry.id) || migrated.has(entry.id)) continue;
    const ofProvider = registry.accounts
      .filter((account) => account.providerId === entry.id)
      .sort((a, b) => a.createdAt - b.createdAt);
    if (ofProvider.length === 0) continue;
    migrated.add(entry.id);
    if (!registry.pins[entry.id]) {
      const earliest = ofProvider.find((account) => account.enabled);
      if (earliest) registry.pins[entry.id] = earliest.id;
    }
    changed = true;
  }
  if (changed) {
    registry.oneActiveMigrated = [...migrated];
  }
  return changed;
}

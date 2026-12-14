import type { AccountView } from "@shared/accounts";
import { type QuotaSnapshotView, READING_STALE_AFTER_MS } from "@shared/quota";
import type { ComputerServedModel, ComputerSignIns } from "@shared/signIns";

/**
 * What every account rule reads of one computer's own accounts, in one
 * shape on every computer, the home included (docs/quota.md, "Which
 * account serves"; docs/helper.md, "A new feature"): each account's row,
 * its allowance reading and the models each account lists. A computer that
 * runs work sends it inside its sign-ins report (`signInsReport`); the home
 * builds its own with the same function (`ownAccountFacts`) and reads it in
 * process. The rules read both through `reportedAccountPool`.
 */
export type AccountFacts = Pick<ComputerSignIns, "accounts" | "quota" | "served">;

/** Where one computer's own account facts are read. */
export type AccountFactsSource = {
  /** Its account rows (`AccountVault.views` for a report, `viewsNow` for a rule choosing now). */
  rows: () => readonly AccountView[];
  vault: {
    availableModelsByAccount: () => readonly {
      accountId: string;
      models: readonly ComputerServedModel[];
    }[];
  };
  /** Its newest allowance reading, with what it lays over it; null before the first. */
  allowance: () => QuotaSnapshotView | null;
};

/**
 * One computer's own account facts, the one function every computer builds
 * them with. Each part is read from its source when a rule reads it, so a
 * rule that reads only the rows reads no model list. `served` is every
 * account's own list, whole: a report bounds it for the wire
 * (`servedForHome`) where it is sent.
 */
export function ownAccountFacts(source: AccountFactsSource): AccountFacts {
  return {
    get accounts() {
      return [...source.rows()];
    },
    get quota() {
      return source.allowance();
    },
    get served() {
      return source.vault.availableModelsByAccount().map((row) => ({
        accountId: row.accountId,
        models: row.models.map((model) => ({ ...model })),
      }));
    },
  };
}

/**
 * A computer's allowance reading as the rules read it at `now`, by one
 * staleness rule for every computer, the home included: a row whose
 * reading is older than `READING_STALE_AFTER_MS` (the age a pushed reading
 * turns stale at the home) is marked stale with when
 * it was measured, so routing reads it as unknown (`routingRow`), never as
 * room or as spent, as the home reads a row it could not read again
 * (`mergeStaleProviders`). A row with no measuring time stays as it is.
 */
export function readingNow(
  snapshot: QuotaSnapshotView | null | undefined,
  now: number,
): QuotaSnapshotView | undefined {
  if (!snapshot) return undefined;
  let changed = false;
  const providers = snapshot.providers.map((row) => {
    const measured = row.measuredAt ?? snapshot.fetchedAt;
    if (row.stale || measured === undefined || now - measured <= READING_STALE_AFTER_MS) return row;
    changed = true;
    return { ...row, stale: true, measuredAt: measured };
  });
  return changed ? { ...snapshot, providers } : snapshot;
}

import { SLOTS, type Slot } from "@shared/modelSlots";
import {
  answersOnCredits,
  isAllowanceProvider,
  type ModelsCatalogView,
  type QuotaProviderView,
  type QuotaSnapshotView,
  servedModelKey,
} from "@shared/quota";
import { allowanceSpent } from "@shared/quotaSignals";
import { effectiveFromProvider } from "../quota/catalog";
import type { RoutingPool } from "./router";
import type { PiModelRef } from "./routingEngine";

/** What a quota-reset gate reads, each only when its ref needs it. */
export type QuotaGateReads = {
  /** The routing pool: every model a sign-in serves now. */
  availableModels: () => PiModelRef[];
  /** The slots one offering sits in (`ModelSlots.slotsOf`), empty when it is off. */
  slotsOf: (ref: PiModelRef) => readonly Slot[];
  quota: {
    latest: () => Pick<QuotaSnapshotView, "providers"> | undefined;
    latestModels: () => Pick<ModelsCatalogView, "models"> | undefined;
  };
  /**
   * Whether an account's Use on lets it serve the gated task's work
   * (`AccountSelector.allows`): a reading of an account it leaves out never
   * clears a provider's gate. Absent, every account's reading counts.
   */
  allows?: (accountId: string) => boolean;
};

/**
 * A gate's reads from one computer's routing pool (`CrewMachines.served`):
 * the models it serves, and its catalog and readings as read where they
 * run; the slots are the Models board's, which is the home's alone.
 */
export function poolGateReads(
  pool: Pick<RoutingPool, "available" | "catalog" | "readings">,
  slotsOf: QuotaGateReads["slotsOf"],
  allows?: QuotaGateReads["allows"],
): QuotaGateReads {
  return {
    availableModels: () => pool.available,
    slotsOf,
    quota: {
      latest: () => ({ providers: pool.readings ?? [] }),
      latestModels: () => ({ models: pool.catalog }),
    },
    ...(allows ? { allows } : {}),
  };
}

/**
 * Whether a quota-reset ref names a scope `quotaGateCleared` can ever
 * evaluate, or the gate would rot unclearable (R1).
 */
export function quotaGateRefValid(ref: string): boolean {
  return ref.startsWith("bucket:")
    ? SLOTS.includes(ref.slice("bucket:".length) as Slot)
    : isAllowanceProvider(ref);
}

/**
 * Whether a quota-reset gate's scope has headroom again (R1). A bucket ref
 * clears when any available model placed in that slot has headroom, or
 * unknown headroom - uncertainty stays eligible - so a slot no model sits
 * in clears only once one is placed there, never on a reset. A provider
 * ref clears when any of its windows has headroom. Either counts only the
 * readings of accounts whose Use on serves the task (`allows`), and either
 * clears, too, on an account that keeps going on credits
 * (`answersOnCredits`).
 */
export function quotaGateCleared(ref: string, reads: QuotaGateReads): boolean {
  const allowed = (provider: QuotaProviderView) =>
    provider.accountId === undefined || reads.allows?.(provider.accountId) !== false;
  if (ref.startsWith("bucket:")) {
    const bucket = ref.slice("bucket:".length) as Slot;
    const catalog = reads.quota.latestModels()?.models ?? [];
    return reads.availableModels().some((model) => {
      if (!reads.slotsOf(model).includes(bucket)) return false;
      const row = catalog.find((entry) => servedModelKey(entry) === servedModelKey(model));
      // The catalog row is the best of every account's readings; once an
      // account the task's Use on leaves out holds a reading of the row's
      // provider, the accounts it lets in are judged by the catalog's own
      // per-model rule (`effectiveFromProvider`), and none of them measured
      // yet stays eligible, as the catalog skips an unmeasurable reading.
      const readings = (row ? (reads.quota.latest()?.providers ?? []) : []).filter(
        (provider) => provider.provider === row?.provider,
      );
      if (readings.some((provider) => !allowed(provider))) {
        const now = Date.now();
        const measured = readings
          .filter(allowed)
          .map((provider) => effectiveFromProvider(provider, now, model.id))
          .filter((effective) => effective.effectivePercentRemaining !== undefined);
        return measured.length === 0 || measured.some((effective) => !allowanceSpent(effective));
      }
      // A spent allowance that keeps going on credits serves (INF-4104).
      return !(row && allowanceSpent(row));
    });
  }
  return (
    reads.quota
      .latest()
      ?.providers.some(
        (provider) => provider.provider === ref && allowed(provider) && hasRoom(provider),
      ) ?? false
  );
}

/** A reading with a window that has headroom, or unknown headroom, or one that keeps going on credits. */
function hasRoom(provider: QuotaProviderView): boolean {
  return (
    answersOnCredits(provider) ||
    provider.windows.some(
      (window) => typeof window.percentRemaining !== "number" || window.percentRemaining > 0,
    )
  );
}

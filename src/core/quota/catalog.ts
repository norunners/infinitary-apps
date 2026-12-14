import { takesBudget } from "@shared/budgetProviders";
import { isCustomApiProvider } from "@shared/customApi";
import type { CatalogModelView, ModelsCatalogView, QuotaProviderView } from "@shared/quota";
import { allowanceProviderOf, answersOnCredits } from "@shared/quota";
import {
  allowanceSpent,
  compareSpendRank,
  providerScopes,
  type ScopeSignals,
} from "@shared/quotaSignals";
import type { QuotaCatalogModel } from "./auth";

type EffectiveView = {
  effectivePercentRemaining?: number;
  paceStatus?: CatalogModelView["paceStatus"];
  spendPriority?: number;
  lastsThroughReset?: boolean;
  /** Spent, and the account answers on credits (`answersOnCredits`). */
  onCredits?: true;
  /**
   * Read from a held Claude row's last reading (`routingRow`): when that
   * reading was measured, so a routing record can name its age.
   */
  heldReadingAt?: number;
};

/**
 * A Claude row held after a rejected sign-in the renewal did not fix
 * (docs/quota.md, "A rejected sign-in is held"): carried forward stale with
 * a `renewal_*` reason. `renewal_succeeded` is excluded: it marks a fresh
 * reading, and a later failure that carries that row forward with no reason
 * of its own keeps the old marker.
 */
function heldClaudeRow(provider: QuotaProviderView): boolean {
  return (
    provider.provider === "claude" &&
    provider.status === "ok" &&
    provider.stale &&
    provider.measuredAt !== undefined &&
    provider.reason !== undefined &&
    provider.reason.startsWith("renewal_") &&
    provider.reason !== "renewal_succeeded"
  );
}

/**
 * The row routing reads, or nothing when routing reads it as unknown. A
 * fresh row as it is; a held Claude row as if measured, through only the
 * windows of its last reading whose known reset is still ahead, so the
 * account can get the turn that renews it while its allowance is real;
 * every other stale row (a 429 wait, a network failure) nothing. The
 * Subscriptions row still draws the stale row through `providerScopes`,
 * which derives nothing from it.
 */
export function routingRow(
  provider: QuotaProviderView | undefined,
  nowMs: number,
): QuotaProviderView | undefined {
  if (provider?.status !== "ok") return undefined;
  if (!provider.stale) return provider;
  if (!heldClaudeRow(provider)) return undefined;
  const windows = provider.windows.filter(
    (window) => window.resetsAtMs !== undefined && window.resetsAtMs > nowMs,
  );
  if (windows.length === 0) return undefined;
  return { ...provider, stale: false, windows };
}

/**
 * How a routing record or the first mate's allowance line names a held
 * reading, so none passes it off as fresh: when it was measured, as an age
 * in whole minutes.
 */
export function heldReadingNote(heldReadingAt: number, nowMs: number): string {
  // i18n-exempt: a routing record's words, read by the first mate's model, never shown as is.
  return `held reading, measured ${Math.max(0, Math.round((nowMs - heldReadingAt) / 60_000))}m ago`;
}

/**
 * Does a model-scoped quota window (a "model:<slug>" scope) apply to this
 * catalog model? Conservative on purpose: the slug's normalized tokens must
 * appear contiguously inside the model id's ("fable" in claude-fable-5;
 * "opus" in claude-opus-4-5). A vendor codename that matches nothing falls
 * back to the account-wide scope rather than a guessed narrowing.
 */
export function scopeAppliesToModel(scope: string, modelId: string): boolean {
  const slug = scope.replace(/^model:/, "");
  const tokens = (value: string) =>
    value.toLowerCase().replace(/[._:]/g, "-").split("-").filter(Boolean);
  const slugTokens = tokens(slug);
  const idTokens = tokens(modelId);
  if (slugTokens.length === 0) return false;
  outer: for (let start = 0; start <= idTokens.length - slugTokens.length; start++) {
    for (let offset = 0; offset < slugTokens.length; offset++) {
      if (idTokens[start + offset] !== slugTokens[offset]) continue outer;
    }
    return true;
  }
  return false;
}

function modelScope(
  provider: QuotaProviderView,
  nowMs: number,
  modelId?: string,
): ScopeSignals | undefined {
  const view = providerScopes(provider, nowMs);
  if (modelId) {
    const match = view.scopes.find(
      (candidate) =>
        candidate.scope.startsWith("model:") && scopeAppliesToModel(candidate.scope, modelId),
    );
    if (match) return match;
  }
  return view.allModels;
}

/** When the least headroom resets, or when the last spent bound with a known future reset does. */
export function limitingResetOf(
  provider: QuotaProviderView,
  nowMs: number,
  modelId?: string,
): number | undefined {
  const row = routingRow(provider, nowMs);
  if (!row) return undefined;
  const scope = modelScope(row, nowMs, modelId);
  if (!scope) return undefined;
  if (scope.effectivePercentRemaining !== undefined && scope.effectivePercentRemaining <= 0) {
    const bounds = new Set(scope.boundedBy);
    let latest: number | undefined;
    for (const { id, percentRemaining, resetsAtMs } of row.windows) {
      if (
        bounds.has(id) &&
        percentRemaining !== undefined &&
        percentRemaining <= 0 &&
        resetsAtMs !== undefined &&
        Number.isFinite(resetsAtMs) &&
        resetsAtMs > (latest ?? nowMs)
      ) {
        latest = resetsAtMs;
      }
    }
    return latest;
  }
  return row.windows.find((window) => window.id === scope.limitingWindowId)?.resetsAtMs;
}

/**
 * One account row's effective view for a model: the account-wide scope
 * (windows that jointly bound every model), narrowed by a model-scoped
 * window when one names this model. Model windows never drag the
 * account-wide minimum down for OTHER models - that is the scope rule.
 */
export function effectiveFromProvider(
  provider: QuotaProviderView | undefined,
  nowMs: number,
  modelId?: string,
): EffectiveView {
  const row = routingRow(provider, nowMs);
  if (!row) return {};
  const scope = modelScope(row, nowMs, modelId);
  if (!scope) return {};
  // The pace label keeps the pre-existing display ladder over the scope's
  // own windows (ahead - the conserve signal - outranks the rest).
  const scopeWindowIds = new Set(scope.boundedBy);
  const paces = row.windows
    .filter((window) => scopeWindowIds.has(window.id))
    .map((window) => window.pace)
    .filter((value): value is NonNullable<typeof value> => Boolean(value));
  const paceStatus = paces.includes("ahead")
    ? "ahead"
    : paces.includes("behind")
      ? "behind"
      : paces.includes("on_pace")
        ? "on_pace"
        : paces.includes("unknown")
          ? "unknown"
          : undefined;
  return {
    ...(scope.effectivePercentRemaining !== undefined
      ? { effectivePercentRemaining: scope.effectivePercentRemaining }
      : {}),
    ...(paceStatus ? { paceStatus } : {}),
    ...(scope.spendPriority !== undefined ? { spendPriority: scope.spendPriority } : {}),
    ...(scope.runway.status === "through_reset"
      ? { lastsThroughReset: true }
      : scope.runway.status === "unknown"
        ? {}
        : { lastsThroughReset: false }),
    ...(scope.effectivePercentRemaining !== undefined &&
    scope.effectivePercentRemaining <= 0 &&
    answersOnCredits(row)
      ? { onCredits: true as const }
      : {}),
    ...(row !== provider && row.measuredAt !== undefined ? { heldReadingAt: row.measuredAt } : {}),
  };
}

/**
 * What an account pick reads of one account row, as read at `nowMs`
 * (`effectiveFromProvider`): whether each scope - every model's, then each a
 * model window names - is spent, and whether the account answers on credits.
 * A wait compares it, so a window's reset that passes changes it with no new
 * reading.
 */
export function spentScopes(provider: QuotaProviderView, nowMs: number): unknown[] {
  const row = routingRow(provider, nowMs);
  if (!row) return [];
  const view = providerScopes(row, nowMs);
  return [
    answersOnCredits(row),
    ...[view.allModels, ...view.scopes].flatMap((scope) =>
      scope
        ? [
            [
              scope.scope,
              scope.effectivePercentRemaining !== undefined && scope.effectivePercentRemaining <= 0,
            ],
          ]
        : [],
    ),
  ];
}

/** Included allowance first, then credits, then a spent allowance. */
function creditsRank(effective: EffectiveView): number {
  return allowanceSpent(effective) ? 2 : effective.onCredits ? 1 : 0;
}

/**
 * With N accounts per provider (broker phase 2), a model's catalog signals
 * are the BEST account's - the routing engine picks the model, then the
 * account-selection step picks which account serves it. Best is the highest
 * spend priority when any account has one (that is the account with paid
 * allowance on track to expire unused), an account projected to last
 * through its resets before one projected to run out, and highest
 * effective remaining otherwise; an unmeasurable signal is never ranked as
 * zero.
 */
function effectiveAcrossAccounts(
  rows: QuotaProviderView[],
  nowMs: number,
  modelId: string,
): EffectiveView {
  let best: EffectiveView = {};
  for (const row of rows) {
    const effective = effectiveFromProvider(row, nowMs, modelId);
    if (effective.effectivePercentRemaining === undefined) continue;
    // Credits come after every included allowance, and before a spent one.
    if (
      best.effectivePercentRemaining !== undefined &&
      creditsRank(effective) !== creditsRank(best)
    ) {
      if (creditsRank(effective) < creditsRank(best)) best = effective;
      continue;
    }
    const order = compareSpendRank(effective, best);
    const wins =
      best.effectivePercentRemaining === undefined ||
      order < 0 ||
      (order === 0 &&
        effective.spendPriority === undefined &&
        effective.effectivePercentRemaining > best.effectivePercentRemaining);
    if (wins) best = effective;
  }
  if (best.effectivePercentRemaining !== undefined) return best;
  // No measurable account: fall back to the first row's pace-only view.
  return rows.length > 0 ? effectiveFromProvider(rows[0], nowMs, modelId) : {};
}

/**
 * The catalog's spend order without its last tiebreak, the id's A to Z
 * order: 0 for models that read the same allowance alike, such as one
 * provider's models on one shared reading.
 */
export function compareSpendOrder(a: CatalogModelView, b: CatalogModelView): number {
  return compareSpendRank(a, b) || runwayRank(b) - runwayRank(a);
}

function runwayRank(model: CatalogModelView): number {
  if (typeof model.effectivePercentRemaining === "number") return model.effectivePercentRemaining;
  return -1;
}

/**
 * Marks each model whose allowance is spent but an account of its provider
 * answers on credits (`answersOnCredits`), and unmarks the rest: the catalog
 * a fixture supplies and the one built from readings are marked alike, and
 * a switch turned off unmarks at once.
 */
export function markCredits(
  catalog: ModelsCatalogView,
  providers: QuotaProviderView[],
): ModelsCatalogView {
  const credited = new Set(
    providers.filter((row) => answersOnCredits(row)).map((row) => row.provider),
  );
  return {
    ...catalog,
    models: catalog.models.map((model) => {
      const { onCredits: _was, ...rest } = model;
      const spent =
        typeof model.effectivePercentRemaining === "number" && model.effectivePercentRemaining <= 0;
      return spent && credited.has(model.provider) ? { ...rest, onCredits: true } : rest;
    }),
  };
}

/**
 * The allowance row id a served provider's rows carry: its quota provider's,
 * or the provider's own id for one Infinitary reads no allowance for - a
 * custom connection, OpenRouter or Amazon Bedrock - whose only rows with
 * windows are an allowance reader's or a spending budget's (docs/quota.md,
 * "A spending budget").
 */
export function allowanceRowProviderOf(provider: string): string | undefined {
  return allowanceProviderOf(provider) ?? (takesBudget(provider) ? provider : undefined);
}

/**
 * `payPerUseAccounts` names the enabled accounts of an OpenRouter or Amazon
 * Bedrock provider where they are known (the home's own). A provider with
 * several accounts is measured only while every one of them has a budget
 * reading, so an account without one keeps ranking as one no allowance is
 * read for (docs/routing.md); a provider's models are one catalog row, so
 * a measured row would carry the unread account too.
 */
export function buildModelsCatalog(
  models: QuotaCatalogModel[],
  providers: QuotaProviderView[],
  generatedAt: string,
  nowMs?: number,
  payPerUseAccounts?: (provider: string) => readonly string[] | undefined,
): ModelsCatalogView {
  const at =
    nowMs ?? (Number.isFinite(Date.parse(generatedAt)) ? Date.parse(generatedAt) : Date.now());
  const byQuotaId = new Map<string, QuotaProviderView[]>();
  for (const provider of providers) {
    const rows = byQuotaId.get(provider.provider) ?? [];
    rows.push(provider);
    byQuotaId.set(provider.provider, rows);
  }
  const measured = (quotaId: string): boolean => {
    const rows = byQuotaId.get(quotaId);
    if (isCustomApiProvider(quotaId)) return rows !== undefined;
    const read = new Set(
      (rows ?? []).flatMap((row) =>
        row.accountId && row.windows.length > 0 ? [row.accountId] : [],
      ),
    );
    const accounts = payPerUseAccounts?.(quotaId);
    if (accounts) return accounts.length > 0 && accounts.every((id) => read.has(id));
    return rows?.some((row) => row.windows.length > 0) ?? false;
  };
  const catalog: CatalogModelView[] = models.flatMap((model) => {
    const quotaId = allowanceRowProviderOf(model.provider);
    if (!quotaId) return [];
    // A pay-per-use model has a row only while a reader or a budget reads
    // its account; without one it stays a model no allowance is read for
    // (docs/routing.md). Amazon Bedrock always has a row, which says how it
    // bills, so only one with windows counts.
    if (takesBudget(quotaId) && !measured(quotaId)) return [];
    // When a held reading was measured is a routing record's fact, not the catalog's.
    const { heldReadingAt: _held, ...effective } = effectiveAcrossAccounts(
      byQuotaId.get(quotaId) ?? [],
      at,
      model.id,
    );
    return [
      {
        provider: quotaId,
        id: model.id,
        label: model.name,
        ...effective,
      },
    ];
  });
  // Spend-priority order: the scope whose paid
  // allowance is most on track to expire unused comes first, among models
  // projected to last through their resets before those projected to run
  // out (INF-898). Models without a measurable signal keep runway order
  // among themselves - unknown is not zero, and headroom is still real
  // evidence.
  catalog.sort(
    (a, b) =>
      compareSpendOrder(a, b) || `${a.provider}/${a.id}`.localeCompare(`${b.provider}/${b.id}`),
  );
  return { generatedAt, models: catalog };
}

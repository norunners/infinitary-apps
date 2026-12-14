import { dirname, join } from "node:path";
import { InMemoryCredentialStore, type ThinkingLevelMap } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";

import { BEDROCK_PROVIDER_ID, PROVIDER_CATALOG } from "@shared/providers";
import type { BedrockClaudeSetup } from "../claude/claudeAccess";
import { bedrockAccountProvider } from "./bedrock";
import type { BedrockResolver } from "./bedrockConnection";
import { googleAiPlanGuards } from "./googleAiPlanGuard";
import { storedKeyOnly } from "./storedKeyOnly";

/**
 * The one place Infinitary creates a Pi ModelRuntime, so the live-catalog policy
 * is a single decision rather than one per call site.
 *
 * Pi serves models from two layers: the static catalog bundled in pi-ai, and
 * a pi.dev overlay merged over it. The overlay is fetched only when network
 * is allowed, so without it Infinitary's model lists are frozen to whatever
 * pi-ai shipped (that is how grok-4.6 went missing). It adds one
 * unauthenticated, ETag-revalidated GET per signed-in provider per 4h, and
 * one more per press of an account's Check for new models, which forces it
 * inside that window (captain-approved 2026-12-03; docs/architecture.md §1
 * egress list).
 *
 * Captain's hard requirements: a failing pi.dev must never be visible, and
 * nothing the person does may wait on a catalog read (lean model lists,
 * 2026-09-23, docs/model-lists.md). So the runtime is created OFFLINE - the
 * bundled catalog plus the overlay this store last fetched - and returned
 * at once; the network refresh runs in the background and only ever adds
 * to the list when it lands. Every failure mode - network error, timeout,
 * non-200, malformed payload - leaves the offline catalog in place rather
 * than erroring, hanging, or emptying the list. modelRuntime.test.ts proves
 * each of those against a stand-in pi.dev.
 *
 * Pi carries most of that itself: a per-provider refresh failure is
 * collected, not thrown, and the overlay stays as it was. What it does not
 * carry: its fetch is unbounded, so the background refresh is bounded
 * here, and a bound that aborts the refresh cuts the availability pass
 * riding the same signal short, so that pass runs again offline below.
 *
 * A create that still rejects is an account-store fault (an unreadable auth
 * file, a broken models.json), not a catalog one: it propagates, because
 * swallowing it would hide a broken account behind a working-looking one.
 *
 * The overlay's CONTENT gets one correction here too: getModel serves defs
 * through withHonestReasoning (below), because a live def can claim
 * `reasoning: true` while its thinkingLevelMap pins no level to a provider
 * effort token - and Pi's openai-responses driver, which unlike
 * openai-completions has no supportsReasoningEffort gate, then passes the
 * session's thinking level through as `reasoningEffort` and the provider
 * fails the whole turn with a 400.
 */

/**
 * The bound on the background catalog refresh. Nothing waits on it: account
 * attachment awaits only the offline create, so an unreachable pi.dev costs
 * app start nothing.
 */
export const MODEL_REFRESH_TIMEOUT_MS = 30_000;

/**
 * Pi's own freshness window for a pi.dev overlay: a refresh inside it sends
 * no request. It is Pi's `REMOTE_CATALOG_REFRESH_INTERVAL_MS`, which its
 * package does not export; review the two together on a Pi upgrade.
 */
export const PI_CATALOG_WINDOW_MS = 4 * 60 * 60 * 1000;

export type ModelRuntimeOptions = {
  authPath: string;
  modelsPath: string;
  /**
   * Where Pi keeps this runtime's pi.dev overlay cache. Defaults to
   * `models-store.json` beside `modelsPath`; a per-account runtime that
   * reads the app-scoped models.json names its own store here so the
   * overlay still lands per account (docs/architecture.md §16.3).
   */
  modelsStorePath?: string;
  /** Test seam: point the catalog overlay at a stand-in pi.dev. */
  catalogBaseUrl?: string;
  /** Called once the background refresh has settled, landed or not. */
  onCatalogRefreshed?: () => void;
  /** A connection-owned runtime reads no ambient credentials/config/catalog. */
  connectionProvider?: string;
  /** Only a connected Bedrock account can own this runtime. */
  bedrockAccount?: boolean;
  bedrockUrl?: string;
  bedrockRecheckPending?: () => boolean;
  bedrockProfileUnavailable?: (unavailable: boolean) => void;
  /** How an organization address's name is looked up; tests stand in for DNS. */
  bedrockResolve?: BedrockResolver;
  /** Claude Code's Bedrock settings, which the sign-in starts from. */
  bedrockClaudeSetup?: () => Promise<BedrockClaudeSetup | undefined>;
};

/**
 * A def that says `reasoning: true` but whose thinkingLevelMap maps no level
 * to a provider effort token cannot actually accept a reasoning parameter,
 * so it is served as non-reasoning and no `reasoningEffort` ever reaches the
 * provider. The live pi.dev def for xai/grok-build-0.1 is the proven case:
 * `{ off: null, minimal: null }` on the openai-responses api, where Pi
 * treats every ABSENT key as pass-through and the provider 400s the whole
 * turn - "Model grok-build-0.1 does not support parameter reasoningEffort"
 * (captain dogfood 2026-09-01, twice, zero tokens served). A map with any
 * concrete token (grok-4.6's low/medium/high/xhigh) and a def with no map
 * at all (the widely working pass-through default) stay untouched. The
 * asymmetry is deliberate: wrongly suppressing an optional effort knob costs
 * a little quality, wrongly sending it hard-fails every turn on the model.
 */
export function withHonestReasoning<
  M extends { reasoning: boolean; thinkingLevelMap?: ThinkingLevelMap },
>(model: M): M {
  if (!model.reasoning || !model.thinkingLevelMap) return model;
  const usable = Object.values(model.thinkingLevelMap).some((value) => typeof value === "string");
  return usable ? model : { ...model, reasoning: false };
}

/**
 * The stand-in pi.dev every runtime's catalog asks when its own options name
 * none: an unpackaged run's `INFINITARY_PI_CATALOG_URL` (`standIns.ts`), so a check of
 * a live catalog request reaches a local server from every runtime the app
 * makes, never the real pi.dev. Unset, Pi asks pi.dev itself.
 */
let catalogStandIn: string | undefined;

/** Points every runtime made from now on at `url`; the answer puts back the one before. */
export function standInCatalog(url: string | undefined): () => void {
  const before = catalogStandIn;
  catalogStandIn = url;
  return () => {
    catalogStandIn = before;
  };
}

export async function createModelRuntime(options: ModelRuntimeOptions): Promise<ModelRuntime> {
  const catalogBaseUrl = options.catalogBaseUrl ?? catalogStandIn;
  const base = {
    authPath: options.authPath,
    modelsPath: options.connectionProvider || options.bedrockAccount ? null : options.modelsPath,
    ...(options.connectionProvider
      ? { credentials: new InMemoryCredentialStore(), refreshOnCreate: false }
      : {}),
    ...(options.modelsStorePath ? { modelsStorePath: options.modelsStorePath } : {}),
    ...(catalogBaseUrl ? { catalogBaseUrl } : {}),
  };
  // Offline: the bundled catalog and this store's last overlay, no network.
  const runtime = await ModelRuntime.create({ ...base, allowModelNetwork: false });
  if (options.connectionProvider) connectionProviders.set(runtime, options.connectionProvider);
  // Pi starts refreshes of its own that nobody awaits (registering a
  // provider fires one), and it calls them through this property, so it is
  // wrapped before any registration below and every refresh is tracked.
  const refresh = runtime.refresh?.bind(runtime);
  let registering: Promise<unknown>[] | undefined;
  if (refresh)
    runtime.refresh = (refreshOptions) => {
      const work = tracked(
        refresh(
          options.connectionProvider
            ? { ...refreshOptions, allowNetwork: false, providers: [options.connectionProvider] }
            : refreshOptions,
        ),
      );
      registering?.push(work);
      return work;
    };
  const snapshot = runtime.getAvailableSnapshot.bind(runtime);
  const allows = (model: ModelDef) =>
    options.bedrockAccount
      ? model.provider === BEDROCK_PROVIDER_ID && model.api === "bedrock-converse-stream"
      : model.provider !== BEDROCK_PROVIDER_ID && model.api !== "bedrock-converse-stream";
  runtime.getAvailableSnapshot = () =>
    options.bedrockRecheckPending?.() ? [] : snapshot().filter(allows);
  // Until an availability pass runs, a provider just registered is listed
  // without its own narrowing (a Bedrock account's checked list, a key only
  // from the store): as the provider it replaces last passed its check, or
  // whole when none did. Registering fires an unscoped refresh whose pass
  // applies that narrowing, and from then on Pi's rebuilds keep a provider
  // that narrows its own list to its last pass
  // (patches/@earendil-works__pi-coding-agent@1.10.0.patch). So exactly the
  // refreshes the registrations fire are awaited and no other starts beside
  // them: a pass started later supersedes theirs and can land only after this
  // returns. Every runtime kind registers the Google AI plan guards first; a
  // Bedrock account's runtime serves no other provider, so beside the guards
  // it registers only its own.
  const settleRegistrations = async (register: () => void) => {
    registering = [];
    register();
    const fired = registering;
    registering = undefined;
    await Promise.all(fired);
  };
  await settleRegistrations(() => {
    for (const guard of googleAiPlanGuards()) runtime.registerNativeProvider(guard);
  });
  if (options.bedrockAccount) {
    const stock = runtime.getProvider(BEDROCK_PROVIDER_ID);
    if (!stock) throw new Error("Amazon Bedrock models could not be loaded.");
    await settleRegistrations(() =>
      runtime.registerNativeProvider(
        bedrockAccountProvider(stock, {
          test: options.bedrockUrl,
          profileUnavailable: options.bedrockProfileUnavailable,
          ...(options.bedrockResolve ? { resolve: options.bedrockResolve } : {}),
          ...(options.bedrockClaudeSetup ? { claudeSetup: options.bedrockClaudeSetup } : {}),
        }),
      ),
    );
  } else if (!options.connectionProvider) {
    await settleRegistrations(() => keepKeysInTheStore(runtime));
  }
  const getAuth = runtime.getAuth.bind(runtime);
  runtime.getAuth = ((model, overrides) => {
    const provider = typeof model === "string" ? model : model.provider;
    if (Boolean(options.bedrockAccount) !== (provider === BEDROCK_PROVIDER_ID))
      return Promise.resolve(undefined);
    if (typeof model !== "string" && model.api === "bedrock-converse-stream") {
      if (
        !options.bedrockAccount ||
        !runtime.getAvailableSnapshot().some((checked) => checked.id === model.id)
      )
        return Promise.resolve(undefined);
    }
    return typeof model === "string" ? getAuth(model, overrides) : getAuth(model, overrides);
  }) as typeof runtime.getAuth;
  // Every session resolves its routed model through getModel, so this one
  // wrap is the request-parameter correction for the whole app.
  const getModel = runtime.getModel.bind(runtime);
  runtime.getModel = (providerId: string, modelId: string) => {
    if (options.connectionProvider && providerId !== options.connectionProvider) return undefined;
    const model = getModel(providerId, modelId);
    return model &&
      allows(model) &&
      (!options.bedrockAccount ||
        runtime.getAvailableSnapshot().some((checked) => checked.id === modelId))
      ? withHonestReasoning(model)
      : undefined;
  };
  if (!options.connectionProvider && !options.bedrockAccount)
    void refreshCatalogInBackground(runtime, options.onCatalogRefreshed);
  return runtime;
}

/**
 * Every offered Pi provider signed in with a key takes it from the account's
 * own store alone (`storedKeyOnly`). Amazon Bedrock is left out: its account
 * runtime registers its own sign-in (`bedrock.ts`), and no other runtime
 * serves it.
 */
function keepKeysInTheStore(runtime: ModelRuntime): void {
  for (const entry of PROVIDER_CATALOG) {
    if (entry.backend !== "pi" || entry.id === BEDROCK_PROVIDER_ID) continue;
    const stock = runtime.getProvider(entry.id);
    if (!stock?.auth.apiKey) continue;
    runtime.registerNativeProvider(storedKeyOnly(stock));
  }
}

/**
 * A runtime that only keeps Pi's live catalog for providers no account signs
 * in to, such as the catalog a custom connection's Reasoning profiles come
 * from (docs/custom-api.md). Pi fetches a provider's pi.dev catalog only
 * while it holds a credential for it, so `fetch` lends it a stand-in one:
 * the catalog request is unauthenticated and carries no key, and this
 * runtime never serves a model or sends a request to a provider. The
 * overlay it fetched is kept at `modelsStorePath`, so the next launch reads
 * it offline at once, and Pi's own 4h interval bounds how often it asks.
 */
export async function createCatalogRuntime(options: {
  modelsStorePath?: string;
  /** Test seam: point the catalog overlay at a stand-in pi.dev. */
  catalogBaseUrl?: string;
}): Promise<{
  runtime: ModelRuntime;
  fetch: (providers: readonly string[], stop?: AbortSignal) => Promise<void>;
}> {
  const credentials = new InMemoryCredentialStore();
  const catalogBaseUrl = options.catalogBaseUrl ?? catalogStandIn;
  const runtime = await ModelRuntime.create({
    // No models.json: the catalog stays Pi's own, never a person's config.
    modelsPath: options.modelsStorePath
      ? join(dirname(options.modelsStorePath), "catalog-only-models.json")
      : null,
    ...(options.modelsStorePath ? { modelsStorePath: options.modelsStorePath } : {}),
    ...(catalogBaseUrl ? { catalogBaseUrl } : {}),
    credentials,
    refreshOnCreate: true,
    allowModelNetwork: false,
  });
  // The guard's registration fires a refresh of Pi's own; awaiting it keeps
  // it from landing after this runtime is handed out.
  const refresh = runtime.refresh.bind(runtime);
  const fired: Promise<unknown>[] = [];
  runtime.refresh = (refreshOptions) => {
    const work = tracked(refresh(refreshOptions));
    fired.push(work);
    return work;
  };
  for (const guard of googleAiPlanGuards()) runtime.registerNativeProvider(guard);
  runtime.refresh = refresh;
  await Promise.all(fired);
  runtime.getModel = () => undefined;
  runtime.getAuth = (async () => undefined) as ModelRuntime["getAuth"];
  const fetch = (providers: readonly string[], stop?: AbortSignal) =>
    tracked(
      (async () => {
        for (const provider of providers)
          await credentials.modify(
            provider,
            async (current) => current ?? { type: "api_key", key: "catalog-only" },
          );
        await runtime.refresh({
          providers: [...providers],
          signal: AbortSignal.any([
            AbortSignal.timeout(MODEL_REFRESH_TIMEOUT_MS),
            ...(stop ? [stop] : []),
          ]),
        });
      })().catch(() => {
        // A failed or stopped refresh keeps the stored catalog; the next ask retries.
      }),
    );
  return { runtime, fetch };
}

/** The one provider a connection-owned runtime serves, read by `modelLookup`. */
const connectionProviders = new WeakMap<ModelRuntime, string>();

type ModelDef = NonNullable<ReturnType<ModelRuntime["getModel"]>>;

/**
 * `getModel` for a read that resolves many models at once. Pi's getModel
 * rebuilds the provider's whole catalog to find one model, so calling it
 * once per listed model costs the square of the catalog size; with
 * OpenRouter's 401 models that blocked the main process for seconds right
 * after a key sign-in (INF-803). This lists each provider's catalog once
 * and answers every lookup from it, with the same defs `getModel` serves:
 * the first match by id, corrected by withHonestReasoning, and nothing for
 * a provider a connection-owned runtime does not serve. Make one per read,
 * never keep it: the catalog grows when a refresh lands.
 */
export function modelLookup(
  runtime: ModelRuntime,
): (providerId: string, modelId: string) => ModelDef | undefined {
  const connectionProvider = connectionProviders.get(runtime);
  const byProvider = new Map<string, Map<string, ModelDef>>();
  return (providerId, modelId) => {
    if (connectionProvider && providerId !== connectionProvider) return undefined;
    let defs = byProvider.get(providerId);
    if (!defs) {
      defs = new Map();
      for (const model of runtime.getModels(providerId))
        if (!defs.has(model.id)) defs.set(model.id, model);
      byProvider.set(providerId, defs);
    }
    const model = defs.get(modelId);
    return model && withHonestReasoning(model);
  };
}

const refreshing = new Set<Promise<unknown>>();

function tracked<T>(work: Promise<T>): Promise<T> {
  refreshing.add(work);
  const settle = () => refreshing.delete(work);
  work.then(settle, settle);
  return work;
}

/**
 * Resolves once every catalog refresh any runtime started has settled. A
 * refresh writes the runtime's overlay store when it lands, so whoever
 * removes that store's directory (a test's scratch directory) waits here
 * first, or the late write puts the directory back.
 */
export async function catalogRefreshesSettled(): Promise<void> {
  while (refreshing.size > 0) await Promise.allSettled([...refreshing]);
}

/**
 * Starts an account runtime's unscoped pi.dev refresh, tracked for
 * `catalogRefreshesSettled`. Pi fetches a provider's catalog only while it
 * holds a credential for it, and its own post-sign-in refresh is offline, so
 * a sign-in that lands after the runtime was created runs this again or the
 * provider's pi.dev-only models never load until a restart. Unscoped, so
 * Pi's availability pass narrows Copilot and key providers again. `force`
 * asks pi.dev even inside Pi's own 4-hour window, for a person's Check for
 * new models (docs/model-lists.md, "Checking one account now"). It answers
 * whether the network refresh landed, uncut and with no provider failing.
 */
export function refreshCatalogInBackground(
  runtime: ModelRuntime,
  onRefreshed?: () => void,
  options: { force?: boolean } = {},
): Promise<boolean> {
  return tracked(refreshInBackground(runtime, onRefreshed, options.force === true));
}

/**
 * The pi.dev refresh, off every path that waits. Network is Pi's own call
 * (`PI_OFFLINE` switches it off, as e2e does). While it runs, a provider
 * that narrows its own list keeps what its last availability pass allowed. A
 * bound that cuts the refresh short cuts its own pass too, which rides the
 * same signal, so such a provider's models the overlay landed before the cut
 * would wait for the next pass: that pass runs offline here - the list may
 * grow when the overlay lands, never shrink because it did not.
 */
async function refreshInBackground(
  runtime: ModelRuntime,
  onRefreshed: (() => void) | undefined,
  force: boolean,
): Promise<boolean> {
  let cut = true;
  let landed = false;
  try {
    const result = await runtime.refresh({
      signal: AbortSignal.timeout(MODEL_REFRESH_TIMEOUT_MS),
      ...(force ? { force } : {}),
    });
    cut = result.aborted;
    landed = !result.aborted && result.errors.size === 0;
  } catch {
    // A failed refresh leaves the offline catalog, and its pass runs again below.
  }
  if (cut) await runtime.refresh({ allowNetwork: false }).catch(() => undefined);
  try {
    onRefreshed?.();
  } catch {
    // A listener's failure is its own; the catalog is already in place.
  }
  return landed;
}

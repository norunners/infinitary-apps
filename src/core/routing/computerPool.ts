import { type AccountView, standingCutOff } from "@shared/accounts";
import { OPENROUTER_PROVIDER_ID } from "@shared/budgetProviders";
import { isCustomApiProvider } from "@shared/customApi";
import type { ReasoningCapabilities } from "@shared/modelSlots";
import { type QuotaProviderView, type QuotaWindowView, servedModelKey } from "@shared/quota";
import { type ComputerSignIns, type DeviceSignIns, signInPlace } from "@shared/signIns";
import { withheldModelsOf } from "../computers/accountChoice";
import { readingNow } from "../computers/accountFacts";
import type { QuotaCatalogModel } from "../quota/auth";
import { allowanceRowProviderOf, buildModelsCatalog } from "../quota/catalog";
import type { RoutingPool } from "./router";

/**
 * What a computer that runs work can serve a task, from what it last said
 * of its own sign-ins (docs/helper.md, "Its own sign-ins"): the routing pool
 * a task that runs there is routed among, and the account there that serves
 * each provider and each model. Nothing of this Mac's sign-ins enters it.
 * This file only shapes the pool; which account serves is the one rule
 * every computer's accounts are chosen by (`PoolChoice`, docs/quota.md
 * "Which account serves").
 */
export type ComputerPool = RoutingPool & {
  /** The account there a pick takes for each provider, by provider id. */
  accounts: ReadonlyMap<string, string>;
  /**
   * The account there a pick takes for each model it lists, by
   * provider/id. A model no account there serves now has none, so its
   * provider's account ranks it. Absent for a computer too old to list
   * what it serves.
   */
  modelAccounts?: ReadonlyMap<string, string>;
  /**
   * Every account there that serves each model, by provider/id: each one
   * that lists it. Absent for a computer too old to list what it serves.
   */
  servedBy?: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * The same pool with each model's account chosen again, passing over the
   * accounts `passing` names for a model (one that already failed to open
   * it), so a preview and its binding name the same account.
   */
  passingOver?: (passing: (key: string, account: string) => boolean) => ComputerPool;
  /** Whether an account there serves the model now, as a pick reads it (`AccountSelector.servesNow`). */
  servesNow?: (account: string | undefined, model: { provider: string; id: string }) => boolean;
};

/**
 * A computer's pool as the crew reads it (`CrewMachines.served`): it can
 * always choose again past a failed open and say whether an account serves
 * now, so a reroute there is never judged against a pool that cannot.
 */
export type ServedPool = ComputerPool & Required<Pick<ComputerPool, "passingOver" | "servesNow">>;

/**
 * How a computer's pool binds its accounts, from the one account rule
 * (`choiceThere`): whether an account serves at all, so its provider's
 * models are offered, and the account a pick takes for a provider or for
 * one model there.
 */
export type PoolChoice = {
  serves: (account: AccountView) => boolean;
  /**
   * Whether a standing spent allowance alone keeps the account from serving
   * (`AccountSelector.heldOnlySpent`). Its provider's models stay in the
   * pool with its reading laid at no room until the hold's reset
   * (`heldReadings`), as this Mac lays a refusal over its own meter, so
   * routing reads the spent allowance and a start it stops says so.
   */
  heldSpent?: (account: AccountView) => boolean;
  account: (provider: string, model?: string) => string | undefined;
};

/**
 * Models a computer serves that this Mac's board should list, tagged with
 * that computer: its checked custom models, and every model it serves that
 * no account on this Mac offers (`here`, this Mac's own board rows). It
 * goes by model, never by provider or by this Mac's catalog, so Gemini 4
 * Neon served there stays listed once this Mac's own Gemini account is
 * paused (#706). Slot keys stay provider/id, so a custom id minted there
 * never collides with one minted here.
 */
export function computerBoardModels(
  devices: readonly DeviceSignIns[],
  here: readonly { models: readonly { provider: string; id: string }[] }[],
): {
  accountId: string;
  accountLabel: string;
  providerId: string;
  place: string;
  models: {
    provider: string;
    id: string;
    name?: string;
    reasoningCapabilities?: ReasoningCapabilities;
  }[];
}[] {
  const rows: {
    accountId: string;
    accountLabel: string;
    providerId: string;
    place: string;
    models: {
      provider: string;
      id: string;
      name?: string;
      reasoningCapabilities?: ReasoningCapabilities;
    }[];
  }[] = [];
  const offeredHere = new Set(here.flatMap((row) => row.models.map(servedModelKey)));
  for (const device of devices) {
    const signIns = device.signIns;
    if (!signIns) continue;
    const place = signInPlace(device).who;
    for (const view of signIns.custom ?? []) {
      const account = signIns.accounts.find((row) => row.id === view.accountId);
      if (!account || !view.enabled || !isCustomApiProvider(account.providerId)) continue;
      const models = view.models
        .filter((model) => model.checked)
        .map((model) => ({
          provider: account.providerId,
          id: model.id,
          reasoningCapabilities: signIns.served
            ?.find((row) => row.accountId === account.id)
            ?.models.find((row) => row.provider === account.providerId && row.id === model.id)
            ?.reasoningCapabilities,
        }));
      if (models.length === 0) continue;
      rows.push({
        accountId: `${device.deviceId}:${account.id}`,
        accountLabel: view.label,
        providerId: account.providerId,
        place,
        models,
      });
    }
    for (const served of signIns.served ?? []) {
      const account = signIns.accounts.find((row) => row.id === served.accountId);
      if (!account || isCustomApiProvider(account.providerId)) continue;
      const models = served.models
        .filter((model) => !offeredHere.has(servedModelKey(model)))
        .map((model) => {
          const { speeds, speedsUntil, ...rest } = model;
          return {
            ...rest,
            ...(speeds && speedsUntil !== undefined && speedsUntil > Date.now() ? { speeds } : {}),
          };
        });
      if (models.length === 0) continue;
      rows.push({
        accountId: `${device.deviceId}:${account.id}`,
        accountLabel: account.label,
        providerId: account.providerId,
        place,
        models,
      });
    }
  }
  return rows;
}

/**
 * The pool, built from the computer's word and this Mac's provider-wide
 * catalog (`models`, which needs no sign-in to list): every catalog model
 * of a provider the computer holds an account that serves, and every model
 * an account there says it serves that the catalog lacks, with that
 * computer's own reading of the allowance, so a spent subscription there is
 * skipped and one with allowance to spare there is spent first. A computer
 * that has said nothing serves nothing.
 */
export function computerPool(
  who: string,
  signIns: ComputerSignIns | null | undefined,
  models: readonly QuotaCatalogModel[],
  nowMs: number,
  choice: PoolChoice,
): ComputerPool {
  const accounts = new Map<string, string>();
  const offering = (account: AccountView) =>
    choice.serves(account) || choice.heldSpent?.(account) === true;
  const serving = signIns?.accounts.filter(offering) ?? [];
  // A provider whose serving accounts a pick passes over (all spent, say)
  // still ranks by one of them, the pin first, so routing reads its spent
  // allowance and holds the work rather than losing the provider. An
  // account that serves comes before one a spent allowance holds.
  const fallback = [...serving].sort(
    (a, b) =>
      Number(choice.serves(b)) - Number(choice.serves(a)) || Number(b.pinned) - Number(a.pinned),
  );
  for (const account of fallback)
    if (!accounts.has(account.providerId))
      accounts.set(account.providerId, choice.account(account.providerId) ?? account.id);
  // OpenRouter joins this Mac's catalog only while one of its own accounts
  // has a spending budget; a computer still routes it from its own list.
  const listed = models.filter((model) => model.provider !== OPENROUTER_PROVIDER_ID);
  const extra: QuotaCatalogModel[] = [];
  const seen = new Set(
    listed
      .filter((model) => accounts.has(model.provider))
      .map((model) => `${model.provider}/${model.id}`),
  );
  const add = (provider: string, id: string, name = id) => {
    const key = `${provider}/${id}`;
    if (seen.has(key) || !accounts.has(provider)) return;
    seen.add(key);
    extra.push({ provider, id, name });
  };
  // Checked custom models are this computer's own. The home catalog lists none.
  for (const view of signIns?.custom ?? []) {
    const account = signIns?.accounts.find((row) => row.id === view.accountId);
    if (!account || !offering(account) || !view.enabled) continue;
    if (!isCustomApiProvider(account.providerId)) continue;
    for (const model of view.models) if (model.checked) add(account.providerId, model.id);
  }
  // A model this Mac's catalog lacks takes the computer's own word, by model
  // and not by provider: OpenRouter's whole list, and Gemini 4 Neon when this
  // Mac's catalog keeps only its shipped Gemini row (#706). `add` skips the
  // catalog's own models.
  for (const row of signIns?.served ?? []) {
    const account = signIns?.accounts.find((entry) => entry.id === row.accountId);
    if (!account || !offering(account)) continue;
    for (const model of row.models) {
      if (isCustomApiProvider(model.provider)) continue;
      add(model.provider, model.id, model.name ?? model.id);
    }
  }
  const offered = [...listed.filter((model) => accounts.has(model.provider)), ...extra];
  const quota = readingNow(signIns?.quota, nowMs);
  const readings = heldReadings(
    quota?.providers ?? [],
    serving.filter((account) => !choice.serves(account)),
    nowMs,
  );
  const catalog = buildModelsCatalog(
    offered,
    readings,
    quota?.generatedAt ?? new Date(nowMs).toISOString(),
    nowMs,
  ).models;
  const describedKeys = new Set(catalog.map((model) => servedModelKey(model)));
  const providers = [...accounts.keys()];
  const count = `${offered.length} ${offered.length === 1 ? "model" : "models"}`;
  return {
    available: offered.map((model) => ({ provider: model.provider, id: model.id })),
    catalog,
    ...(quota ? { readings } : {}),
    accounts,
    place: who,
    note: `${who}'s own sign-ins (${providers.length > 0 ? providers.join(", ") : "none"}): ${count}`,
    withheld: withheldModelsOf(signIns, nowMs, (account) =>
      listed.filter((model) => model.provider === account.providerId),
    ),
    // Only a model the pool's catalog gives no row: Gemini 4 Neon added above
    // is ranked by this computer's Antigravity reading, OpenRouter's is not.
    unowned: extra
      .filter((model) => !isCustomApiProvider(model.provider))
      .filter((model) => !describedKeys.has(servedModelKey(model)))
      .map(({ provider, id }) => ({ provider, id })),
  };
}

/**
 * What a computer says each account serves, with this Mac's catalog for the
 * provider of an account that lists no models: one on protocol 2.6.0
 * through 8.1.0 lists none for its Claude account, so a task set to run
 * there takes that provider's catalog for it, as it did before it routed
 * among the computer's own lists. Automatic placement never fills one in.
 */
export function catalogWhereUnlisted(
  signIns: ComputerSignIns | null,
  models: readonly QuotaCatalogModel[],
): ComputerSignIns | null {
  if (!signIns?.served?.some((row) => row.models.length === 0)) return signIns;
  return {
    ...signIns,
    served: signIns.served.map((row) => {
      if (row.models.length > 0) return row;
      const providerId = signIns.accounts.find(
        (account) => account.id === row.accountId,
      )?.providerId;
      return { ...row, models: models.filter((model) => model.provider === providerId) };
    }),
  };
}

/** Automatic placement never expands a sign-in into the home's provider catalog. */
export function actualComputerPool(
  who: string,
  signIns: ComputerSignIns | null,
  models: readonly QuotaCatalogModel[],
  nowMs: number,
  choice: PoolChoice,
):
  | (ComputerPool & {
      modelAccounts: ReadonlyMap<string, string>;
      servedBy: ReadonlyMap<string, ReadonlySet<string>>;
    })
  | null {
  if (!signIns?.served) return null;
  const serving = new Set(
    signIns.accounts
      .filter((account) => choice.serves(account) || choice.heldSpent?.(account) === true)
      .map((account) => account.id),
  );
  const actual = new Map(
    signIns.served
      .filter((row) => serving.has(row.accountId))
      .flatMap((row) =>
        row.models.map((model) => [`${model.provider}/${model.id}`, model] as const),
      ),
  );
  const described = models.filter((model) => actual.has(`${model.provider}/${model.id}`));
  const servedBy = new Map<string, Set<string>>();
  for (const row of signIns.served)
    if (serving.has(row.accountId))
      for (const model of row.models) {
        const key = `${model.provider}/${model.id}`;
        servedBy.set(key, (servedBy.get(key) ?? new Set()).add(row.accountId));
      }
  const modelAccounts = new Map<string, string>();
  for (const key of servedBy.keys()) {
    const slash = key.indexOf("/");
    const account = choice.account(key.slice(0, slash), key.slice(slash + 1));
    if (account !== undefined) modelAccounts.set(key, account);
  }
  // computerPool's catalog expansion is safe with exactly this computer's identities.
  const pool = computerPool(who, signIns, described, nowMs, choice);
  return {
    ...pool,
    modelAccounts,
    servedBy,
    available: pool.available.filter((model) => actual.has(`${model.provider}/${model.id}`)),
    // The catalog names a provider by its allowance id (claude, codex, grok), as routing reads it.
    catalog: pool.catalog.filter((model) => actual.has(servedModelKey(model))),
  };
}

/**
 * A computer's readings with each held account's laid at no room until its
 * hold's reset: the computer carries a spent allowance on the account's row
 * (`AccountView.cutOff`) while its own reading of that account can still show
 * room, and this Mac lays the same refusal over its own meter (`noteCutOff`).
 * An account with no reading of its own gets one, so its allowance reads
 * spent, never unknown.
 */
export function heldReadings(
  readings: readonly QuotaProviderView[],
  held: readonly AccountView[],
  nowMs: number,
): QuotaProviderView[] {
  const holds = new Map<string, number | undefined>();
  for (const account of held) {
    const cutOff = standingCutOff(account, nowMs);
    if (cutOff?.class === "no_headroom") holds.set(account.id, cutOff.resetsAt);
  }
  if (holds.size === 0) return [...readings];
  const window = (resetsAt: number | undefined): QuotaWindowView => ({
    id: HELD_SPENT_WINDOW,
    label: HELD_SPENT_WINDOW,
    percentRemaining: 0,
    ...(resetsAt !== undefined ? { resetsAtMs: resetsAt } : {}),
  });
  const laid = readings.map((row): QuotaProviderView => {
    if (!row.accountId || !holds.has(row.accountId)) return row;
    // A held account never serves, on credits or otherwise, until the hold
    // ends, as it never did while it was left out of the pool; a reading
    // that is stale or failed bounds nothing, so only the hold does.
    const { keepGoingOnCredits: _credits, ...rest } = row;
    const read = row.status === "ok" && !row.stale ? row.windows : [];
    return {
      ...rest,
      status: "ok",
      stale: false,
      windows: [...read, window(holds.get(row.accountId))],
    };
  });
  const read = new Set(readings.flatMap((row) => (row.accountId ? [row.accountId] : [])));
  for (const account of held) {
    const quotaId = allowanceRowProviderOf(account.providerId);
    if (!holds.has(account.id) || read.has(account.id) || !quotaId) continue;
    laid.push({
      provider: quotaId,
      label: account.label,
      accountId: account.id,
      accountLabel: account.label,
      status: "ok",
      stale: false,
      windows: [window(holds.get(account.id))],
    });
  }
  return laid;
}

/** The window a held account's laid reading adds; never shown, read only by routing. */
const HELD_SPENT_WINDOW = "held-spent";

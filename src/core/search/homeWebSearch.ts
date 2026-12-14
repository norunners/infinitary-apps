import { CODEX_PROVIDER_ID } from "@shared/providers";
import type { CatalogModelView, Slot } from "@shared/quota";
import {
  SEARCH_SERVICES,
  type SearchService,
  WEB_SEARCH_PLAN_PROVIDERS,
  type WebSearchChoice,
  type WebSearchPlanRow,
} from "@shared/webSearch";
import { orderCandidates } from "../routing/candidates";
import type { PiModelRef } from "../routing/routingEngine";
import type { SessionBinding, SessionFactory } from "../session/session";
import type { SearchKeys } from "./searchKeys";
import { webSearchRows } from "./webSearchRows";
import {
  HomeWebSearch,
  type RowSearch,
  type WebSearchCaller,
  type WebSearchServiceOptions,
} from "./webSearchService";

/**
 * The home's Web search list (docs/web-search.md): its own crewmates' rows
 * run on the home's accounts (`webSearchRows`), a plan row on an account the
 * account policy picks, except that a crewmate's own row runs on its own
 * account when this home holds it.
 */
export type HomeWebSearchOptions = {
  choice(): WebSearchChoice;
  /** This home's accounts of a provider, as the vault lists them. */
  accounts(providerId: string): { id: string; enabled: boolean }[];
  sessions: Partial<Record<"pi" | "claude", SessionFactory>>;
  bindAccount(accountId: string, providerId: string): Promise<SessionBinding>;
  /** The account policy's pick for a task's work on a provider (`selectForSpawn`). */
  selectAccount(taskId: string, providerId: string): Promise<string | undefined>;
  availableModels(): Array<PiModelRef & { slot?: Slot }>;
  catalog(): CatalogModelView[];
  /**
   * The routable pool and catalog of a computer that runs work for one of
   * its tasks, from that computer's own sign-ins (`CrewMachines.served`, its
   * slots applied as `availableModels` applies the home's); absent, a task
   * there reads the home's.
   */
  poolThere?(
    deviceId: string,
    taskId: string,
  ): Promise<{ available: Array<PiModelRef & { slot?: Slot }>; catalog: CatalogModelView[] }>;
  recordUsage: WebSearchServiceOptions["recordUsage"];
  /** Where Exa Free is asked (`exaFreeUrl`). */
  exaUrl: string;
  /** The services the person added with their own keys, searched here through Secrets. */
  services?: Pick<SearchKeys, "search">;
  fetch?: typeof fetch;
};

export function homeWebSearch(options: HomeWebSearchOptions): HomeWebSearch {
  /** The cheapest model of a provider that work may use in a pool, as a question's walk orders them. */
  const modelIn = (
    row: WebSearchPlanRow,
    available: Array<PiModelRef & { slot?: Slot }>,
    catalog: CatalogModelView[],
  ): { provider: string; id: string } | undefined => {
    const providerId = WEB_SEARCH_PLAN_PROVIDERS[row];
    const model = orderCandidates({
      available: available.filter((model) => model.provider === providerId),
      catalog,
      buckets: ["low", "medium", "high"],
    }).models[0];
    // The walk can hand back the pool's own entry, slot and all; a session and its usage take the reference alone.
    return model && { provider: model.provider, id: model.id };
  };
  const modelOf = (row: WebSearchPlanRow) =>
    modelIn(row, options.availableModels(), options.catalog());
  const modelsIn = (
    pick: (row: WebSearchPlanRow) => { provider: string; id: string } | undefined,
  ) => {
    const codex = pick("codex");
    const claude = pick("claude");
    return { ...(codex ? { codex } : {}), ...(claude ? { claude } : {}) };
  };
  const poolThere = options.poolThere;
  /** The crewmate's own account when this home holds it and the row is its own, else the policy's pick. */
  const accountFor = async (
    caller: WebSearchCaller,
    row: WebSearchPlanRow,
  ): Promise<string | undefined> => {
    const providerId = WEB_SEARCH_PLAN_PROVIDERS[row];
    if (
      caller.own === row &&
      caller.accountId &&
      options.accounts(providerId).some((account) => account.id === caller.accountId)
    )
      return caller.accountId;
    return options.selectAccount(caller.taskId, providerId);
  };
  const services = options.services;
  const serviceRows: Partial<Record<SearchService, RowSearch>> = services
    ? Object.fromEntries(
        SEARCH_SERVICES.map((service) => [
          service,
          (_caller: WebSearchCaller, query: string, signal?: AbortSignal) =>
            services.search(service, query, signal),
        ]),
      )
    : {};
  return new HomeWebSearch({
    choice: options.choice,
    connected: (row) =>
      options.accounts(WEB_SEARCH_PLAN_PROVIDERS[row]).some((account) => account.enabled),
    rows: {
      ...webSearchRows({
        sessions: options.sessions,
        bind: async (caller, row) => {
          const accountId = await accountFor(caller, row);
          if (!accountId) return undefined;
          return row === "claude"
            ? { backend: "claude", accountId }
            : options.bindAccount(accountId, CODEX_PROVIDER_ID);
        },
        modelOf,
        exaUrl: options.exaUrl,
        ...(options.fetch ? { fetch: options.fetch } : {}),
      }),
      ...serviceRows,
    },
    models: () => modelsIn(modelOf),
    ...(poolThere
      ? {
          // A computer whose pool cannot be read is answered no model, so its rows skip.
          modelsThere: async (deviceId: string, taskId: string) => {
            const pool = await poolThere(deviceId, taskId).catch(() => undefined);
            return pool ? modelsIn((row) => modelIn(row, pool.available, pool.catalog)) : {};
          },
        }
      : {}),
    recordUsage: options.recordUsage,
  });
}

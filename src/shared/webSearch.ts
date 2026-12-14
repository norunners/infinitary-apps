import { z } from "zod";
import {
  type BackendId,
  CLAUDE_PROVIDER_ID,
  CODEX_PROVIDER_ID,
  type CrewSearch,
  crewSearchFor,
} from "./providers";

/**
 * The search services a person adds to the list with a key of their own
 * (INF-10079's approved plan, part 4): Brave Search, and Exa under the
 * person's own key, apart from Exa Free. Each is added at most once.
 */
export const SEARCH_SERVICES = ["brave", "exa-key"] as const;
export type SearchService = (typeof SEARCH_SERVICES)[number];
export const searchServiceSchema = z.enum(SEARCH_SERVICES);

/**
 * The Web search list in Settings → Intelligence (INF-10079's approved plan,
 * parts 3 and 4; docs/web-search.md): the places a crewmate's web search may
 * go. Codex and Claude are the person's own plans and show while an account
 * of theirs is connected; the services the person added follow, in the order
 * added; Exa Free, Exa's public search with no account, always shows and
 * comes last. `listedRows` gives one choice's order.
 */
export const WEB_SEARCH_ROWS = ["codex", "claude", ...SEARCH_SERVICES, "exa"] as const;
export type WebSearchRow = (typeof WEB_SEARCH_ROWS)[number];

/** Each row's name in the answers a crewmate reads and the lines that show its search. */
// i18n-exempt: served to a crewmate model; the rows' own names
export const WEB_SEARCH_SOURCE_NAMES: Record<WebSearchRow, string> = {
  codex: "Codex",
  claude: "Claude",
  brave: "Brave Search",
  "exa-key": "Exa",
  exa: "Exa Free",
};

export const webSearchRowSchema = z.enum(WEB_SEARCH_ROWS);

export function isSearchService(row: WebSearchRow): row is SearchService {
  return (SEARCH_SERVICES as readonly string[]).includes(row);
}

/** A plan row's provider: an account of it serves that row's searches. */
export const WEB_SEARCH_PLAN_PROVIDERS = {
  codex: CODEX_PROVIDER_ID,
  claude: CLAUDE_PROVIDER_ID,
} as const satisfies Partial<Record<WebSearchRow, string>>;
export type WebSearchPlanRow = keyof typeof WEB_SEARCH_PLAN_PROVIDERS;

/**
 * The choice: each row's switch, a row never switched absent, and the
 * services added, in the order added. An absent switch is allowed:
 * connected plans start allowed, an added service starts allowed, and Exa
 * Free starts allowed (the captain's `exa_default` answer on the plan),
 * since it answers only when nothing above it can. A service's key is never
 * part of it: `SettingsStore` keeps only its Secrets reference, beside it.
 */
export const webSearchChoiceSchema = z
  .object({
    codex: z.boolean(),
    claude: z.boolean(),
    brave: z.boolean(),
    "exa-key": z.boolean(),
    exa: z.boolean(),
    added: z.array(searchServiceSchema),
  })
  .partial();
export type WebSearchChoice = z.infer<typeof webSearchChoiceSchema>;

/** The rows of a choice in list order: plans, the services added in the order added, Exa Free. */
export function listedRows(choice: WebSearchChoice): WebSearchRow[] {
  const added = [...new Set(choice.added ?? [])];
  return ["codex", "claude", ...added, "exa"];
}

/** Whether a row's switch is on under a choice. */
export function rowAllowed(choice: WebSearchChoice, row: WebSearchRow): boolean {
  return choice[row] !== false;
}

/**
 * The list as Settings draws it: the rows shown, in order, each with its
 * switch, an added service's row saying when its service refused its key;
 * then the services the person may still add, while Secrets can keep a key
 * here (an older home answers neither).
 */
export const webSearchViewSchema = z.object({
  rows: z.array(
    z.object({
      id: webSearchRowSchema,
      allowed: z.boolean(),
      refused: z.literal(true).optional(),
    }),
  ),
  addable: z.array(searchServiceSchema).optional(),
});
export type WebSearchView = z.infer<typeof webSearchViewSchema>;

/**
 * The list shown: a plan row only while connected, each added service, Exa
 * Free always, last. `refused` names the services whose key was refused;
 * `canKeep` is whether this home can keep a key in Secrets.
 */
export function webSearchView(
  choice: WebSearchChoice,
  connected: (row: WebSearchPlanRow) => boolean,
  services: { refused: (service: SearchService) => boolean; canKeep: boolean } = {
    refused: () => false,
    canKeep: false,
  },
): WebSearchView {
  const rows = listedRows(choice).filter(
    (row) => row === "exa" || isSearchService(row) || connected(row),
  );
  return {
    rows: rows.map((id) => ({
      id,
      allowed: rowAllowed(choice, id),
      ...(isSearchService(id) && services.refused(id) ? { refused: true as const } : {}),
    })),
    ...(services.canKeep
      ? { addable: SEARCH_SERVICES.filter((service) => !rows.includes(service)) }
      : {}),
  };
}

/**
 * What one search with an added service came to, as a computer that runs
 * work hears it from the home: the pages, or whether the service was
 * limited, refused the key or failed, in fixed words.
 */
export const serviceSearchOutcomeSchema = z.object({
  searched: z.boolean(),
  sources: z
    .array(
      z.object({
        title: z.string().max(2_000),
        url: z.string().max(8_000),
        excerpt: z.string().max(8_000),
      }),
    )
    .max(20),
  limited: z.literal(true).optional(),
  refused: z.literal(true).optional(),
  failure: z.string().max(500).optional(),
});
export type ServiceSearchOutcome = z.infer<typeof serviceSearchOutcomeSchema>;

/** Why a service was not added: no key typed, no Secrets in this run, or Secrets could not keep it now. */
export const webSearchAddProblemSchema = z.enum(["empty", "no-secrets", "secrets-locked"]);
export type WebSearchAddProblem = z.infer<typeof webSearchAddProblemSchema>;

/** What adding a service answers: the list as it now stands, or why nothing was added. */
export const webSearchAddedSchema = z.discriminatedUnion("added", [
  z.object({ added: z.literal(true), view: webSearchViewSchema }),
  z.object({ added: z.literal(false), problem: webSearchAddProblemSchema }),
]);
export type WebSearchAdded = z.infer<typeof webSearchAddedSchema>;

/** The row a crewmate's own provider is, when it is one. */
export function ownSearchRow(
  providerId: string | undefined,
  backend: BackendId,
): WebSearchPlanRow | undefined {
  if (backend === "claude") return "claude";
  if (backend === "pi" && providerId === CODEX_PROVIDER_ID) return "codex";
  return undefined;
}

/**
 * The rows one search may go to, in the order it tries them: the crewmate's
 * own provider's row first when it is on, then every other row that is on,
 * in the list's order, a plan row or an added service only while it can
 * serve. A row that is off, or a service not added, is never among them,
 * whatever else holds: this is the rule that no query reaches a row that is
 * off (`webSearchRoute.test.ts` checks it in every case). The own row needs
 * no connected account here: the crewmate runs on one.
 */
export function searchOrder(
  choice: WebSearchChoice,
  serves: (row: Exclude<WebSearchRow, "exa">) => boolean,
  own?: WebSearchPlanRow,
): WebSearchRow[] {
  const listed = listedRows(choice).filter(
    (row) => row !== own && rowAllowed(choice, row) && (row === "exa" || serves(row)),
  );
  return own && rowAllowed(choice, own) ? [own, ...listed] : listed;
}

/**
 * What a crewmate session is served for web search as it opens: the search
 * its words name, whether its provider's own search stays (Claude's client
 * WebSearch, Codex's app search), and whether it gets the app's routed
 * `web_search`. A Claude crewmate whose row is on keeps WebSearch; one whose
 * row is off loses it and gets `web_search` while any other row is on.
 * Every Pi crewmate gets `web_search` while a row it may reach is on, and
 * Antigravity's program keeps its own search, which the app cannot route.
 */
export type ServedWebSearch = {
  words: CrewSearch | null;
  providerSearch: boolean;
  routed: boolean;
};

export const ROUTED_SEARCH: CrewSearch = { tool: "web_search" }; // i18n-exempt: a tool's own name

export function servedWebSearch(
  choice: WebSearchChoice,
  serves: (row: Exclude<WebSearchRow, "exa">) => boolean,
  providerId: string | undefined,
  backend: BackendId,
): ServedWebSearch {
  if (backend === "antigravity")
    return { words: crewSearchFor(providerId, backend), providerSearch: true, routed: false };
  const own = ownSearchRow(providerId, backend);
  if (backend === "claude" && own && rowAllowed(choice, own))
    return { words: crewSearchFor(providerId, backend), providerSearch: true, routed: false };
  const routed = searchOrder(choice, serves, own).length > 0;
  return { words: routed ? ROUTED_SEARCH : null, providerSearch: false, routed };
}

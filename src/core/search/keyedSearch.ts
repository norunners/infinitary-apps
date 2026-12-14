import { settingFrom } from "@shared/envSettings";
import type { SearchService } from "@shared/webSearch";
import { WEB_SEARCH_MAX_SOURCES, type WebSource } from "../pi/codexSearch";

/**
 * The search services a person adds with a key of their own (docs/web-search.md,
 * "Services you add"): each one's request, and its answers read as pages, a
 * limit, a refused key or a failure, typed per service from its own API's
 * documents. Only the query, the count and the key go out; the key reaches a
 * request only inside Secrets' broker (`searchKeys.ts`).
 */

/** How many pages each service is asked for, as Exa Free is. */
export const KEYED_SEARCH_RESULTS = 5;

/** The longest excerpt and title kept of one page, in characters, and the longest address. */
const EXCERPT_CHARACTERS = 500;
const TITLE_CHARACTERS = 300;
const URL_CHARACTERS = 2_000;

/** One search's wall clock. */
export const KEYED_SEARCH_TIMEOUT_MS = 30_000;

/** What one keyed search came to. */
export type KeyedOutcome = {
  searched: boolean;
  sources: WebSource[];
  /** The service is limited for now: a rate limit, a monthly quota or credits spent. */
  limited?: true;
  /** The service refused the key: it is wrong, revoked or has no plan. */
  refused?: true;
  /** Why the search failed otherwise, in fixed words; the service's own never pass. */
  failure?: string;
};

type KeyedService = {
  /** The service's own address. */
  url: string;
  /** The setting naming a stand-in on this computer, for an unpackaged run. */
  standIn: string;
  request(url: string, query: string, key: string): { url: string; init: RequestInit };
  answer(status: number, body: string): KeyedOutcome;
};

// i18n-exempt: served to a crewmate model
const failed = (failure: string): KeyedOutcome => ({ searched: false, sources: [], failure });
const LIMITED: KeyedOutcome = { searched: false, sources: [], limited: true };
const REFUSED: KeyedOutcome = { searched: false, sources: [], refused: true };

function parsed(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** Brave marks the query's words in a description with `<strong>`; the excerpt is plain text. */
function plain(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function sourcesOf(
  items: unknown,
  page: (item: Record<string, unknown>) => { title: string; url: string; excerpt: string },
): WebSource[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => record(item))
    .filter((item): item is Record<string, unknown> => item !== undefined)
    .map(page)
    .map((source) => ({
      title: (source.title.trim() || source.url).slice(0, TITLE_CHARACTERS),
      url: source.url.trim(),
      excerpt: source.excerpt.replace(/\s+/g, " ").trim().slice(0, EXCERPT_CHARACTERS),
    }))
    .filter((source) => /^https?:\/\//.test(source.url) && source.url.length <= URL_CHARACTERS)
    .slice(0, WEB_SEARCH_MAX_SOURCES);
}

/**
 * Brave Search's Web Search API: a GET with the query in `q` and the key in
 * `X-Subscription-Token`, pages under `web.results`. An invalid key answers
 * 422 `SUBSCRIPTION_TOKEN_INVALID` and a key with no plan 404
 * `SUBSCRIPTION_NOT_FOUND`; a rate or monthly quota limit answers 429 and
 * spent credit or a usage cap the person set 402.
 */
const BRAVE: KeyedService = {
  url: "https://api.search.brave.com/res/v1/web/search",
  standIn: "BRAVE_SEARCH_URL",
  request: (url, query, key) => {
    const address = new URL(url);
    address.searchParams.set("q", query);
    address.searchParams.set("count", String(KEYED_SEARCH_RESULTS));
    return {
      url: address.toString(),
      init: {
        method: "GET",
        // i18n-exempt: a media type and the service's header name
        headers: { Accept: "application/json", "X-Subscription-Token": key },
      },
    };
  },
  answer: (status, body) => {
    const code = text(record(record(parsed(body))?.error)?.code);
    if (status === 401 || status === 403 || status === 404 || code === "SUBSCRIPTION_TOKEN_INVALID")
      return REFUSED;
    if (status === 429 || status === 402) return LIMITED;
    // i18n-exempt: served to a crewmate model
    if (status !== 200) return failed(`Brave Search answered ${status}`);
    const reply = record(parsed(body));
    // i18n-exempt: served to a crewmate model
    if (!reply) return failed("Brave Search sent an answer that is not JSON");
    return {
      searched: true,
      sources: sourcesOf(record(reply.web)?.results, (item) => ({
        title: plain(text(item.title)),
        url: text(item.url),
        excerpt: plain(text(item.description)),
      })),
    };
  },
};

/**
 * Exa's search API under the person's key: a POST to `/search` with the key
 * in `x-api-key`, asking for each page's highlights. An invalid key answers
 * 401 and one without access to search 403; spent credits or a budget answer
 * 402 and a rate limit 429.
 */
const EXA_KEY: KeyedService = {
  url: "https://api.exa.ai/search",
  standIn: "EXA_SEARCH_URL",
  request: (url, query, key) => ({
    url,
    init: {
      method: "POST",
      headers: {
        // i18n-exempt: media types and the service's header name
        "Content-Type": "application/json",
        Accept: "application/json",
        "x-api-key": key,
      },
      body: JSON.stringify({
        query,
        numResults: KEYED_SEARCH_RESULTS,
        contents: { highlights: true },
      }),
    },
  }),
  answer: (status, body) => {
    if (status === 401 || status === 403) return REFUSED;
    if (status === 429 || status === 402) return LIMITED;
    // i18n-exempt: served to a crewmate model
    if (status !== 200) return failed(`Exa answered ${status}`);
    const reply = record(parsed(body));
    // i18n-exempt: served to a crewmate model
    if (!reply) return failed("Exa sent an answer that is not JSON");
    return {
      searched: true,
      sources: sourcesOf(reply.results, (item) => ({
        title: text(item.title),
        url: text(item.url),
        excerpt: Array.isArray(item.highlights)
          ? item.highlights.map(text).join(" ")
          : text(item.text) || text(item.summary),
      })),
    };
  },
};

export const KEYED_SERVICES: Record<SearchService, KeyedService> = {
  brave: BRAVE,
  "exa-key": EXA_KEY,
};

/**
 * Where a service is asked. An unpackaged run may name a stand-in on this
 * computer (`INFINITARY_BRAVE_SEARCH_URL`, `INFINITARY_EXA_SEARCH_URL`), an
 * http address on 127.0.0.1 or localhost, so a test's search and its key
 * reach no real network; a packaged app never reads either.
 */
export function keyedServiceUrl(
  service: SearchService,
  packaged: boolean,
  env = process.env,
): string {
  const { url, standIn } = KEYED_SERVICES[service];
  return localStandIn(packaged, standIn, env) ?? url;
}

/** A stand-in address an unpackaged run names for a search service, when it is on this computer. */
export function localStandIn(
  packaged: boolean,
  setting: string,
  env: NodeJS.ProcessEnv,
): string | undefined {
  const named = packaged ? undefined : settingFrom(env, setting)?.trim();
  return named && /^http:\/\/(127\.0\.0\.1|localhost):\d+(\/.*)?$/.test(named) ? named : undefined;
}

/** One search on a service with the key: never throws; a limit, a refusal or a failure says which. */
export async function keyedSearch(
  service: SearchService,
  input: { url: string; query: string; key: string },
  options: { fetch?: typeof fetch; signal?: AbortSignal } = {},
): Promise<KeyedOutcome> {
  const definition = KEYED_SERVICES[service];
  const send = options.fetch ?? fetch;
  const request = definition.request(input.url, input.query, input.key);
  let status: number;
  let body: string;
  try {
    const response = await send(request.url, {
      ...request.init,
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.any([
        AbortSignal.timeout(KEYED_SEARCH_TIMEOUT_MS),
        ...(options.signal ? [options.signal] : []),
      ]),
    });
    status = response.status;
    body = await response.text();
  } catch (caught) {
    // The error's own words can carry the address with the query; only its kind passes.
    const kind = caught instanceof Error ? caught.name : "error";
    // i18n-exempt: served to a crewmate model
    return failed(`the service could not be reached (${kind})`);
  }
  return definition.answer(status, body);
}

import { WEB_SEARCH_MAX_SOURCES, type WebSearchOutcome, type WebSource } from "../pi/codexSearch";
import { localStandIn } from "./keyedSearch";

/**
 * Exa Free: Exa's public search over its MCP address, with no account and no
 * key (docs/web-search.md). The request carries the query and the number of
 * pages wanted, nothing else of the crewmate's. The request and the reply's
 * shape follow pi-web-access's `exa.ts` (MIT).
 */
export const EXA_FREE_URL = "https://mcp.exa.ai/mcp?tools=web_search_exa";

/** How many pages Exa Free is asked for. */
export const EXA_FREE_RESULTS = 5;

/** The longest excerpt kept of one page's highlights, in characters. */
const EXCERPT_CHARACTERS = 500;

/** One search's wall clock. */
export const EXA_TIMEOUT_MS = 30_000;

export type ExaOutcome = Pick<WebSearchOutcome, "searched" | "sources" | "failure"> & {
  /** Exa said its free search is limited for now: a 429, or its `rateLimited` mark on an answer. */
  limited?: true;
};

/**
 * Where Exa Free is asked. An unpackaged run may name a stand-in on this
 * computer with `INFINITARY_EXA_URL`, an http address on 127.0.0.1 or
 * localhost, so a test's search reaches no real network; a packaged app never
 * reads it.
 */
export function exaFreeUrl(packaged: boolean, env = process.env): string {
  return localStandIn(packaged, "EXA_URL", env) ?? EXA_FREE_URL;
}

/** The request's body: the query and the count, and nothing else. */
export function exaRequestBody(query: string): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "web_search_exa", arguments: { query, numResults: EXA_FREE_RESULTS } },
  });
}

type RpcReply = {
  result?: {
    content?: { type?: string; text?: string }[];
    isError?: boolean;
    _meta?: Record<string, unknown>;
  };
  error?: { code?: number; message?: string };
};

/** The JSON-RPC reply in an answer: a `data:` line of an event stream, or the body itself. */
function rpcReply(body: string): RpcReply | undefined {
  const candidates = [
    ...body
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim()),
    body,
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const parsed = JSON.parse(candidate) as RpcReply;
      if (parsed && (parsed.result || parsed.error)) return parsed;
    } catch {
      // Not JSON: the next line may be.
    }
  }
  return undefined;
}

/** Pages in Exa's text answer: blocks opening `Title:`, each with its `URL:` and highlights or text. */
export function exaSources(text: string): WebSource[] {
  return text
    .split(/(?=^Title: )/m)
    .map((block) => {
      const title = block.match(/^Title: (.+)/m)?.[1]?.trim() ?? "";
      const url = block.match(/^URL: (.+)/m)?.[1]?.trim() ?? "";
      // i18n-exempt: Exa's own field names
      const textAt = block.indexOf("\nText: ");
      const highlights = block.match(/\nHighlights:\s*\n/);
      const content =
        textAt >= 0
          ? block.slice(textAt + 7)
          : highlights?.index !== undefined
            ? block.slice(highlights.index + highlights[0].length)
            : "";
      const excerpt = content
        .replace(/\n---\s*$/, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, EXCERPT_CHARACTERS);
      return { title: title || url, url, excerpt };
    })
    .filter((source) => /^https?:\/\//.test(source.url))
    .slice(0, WEB_SEARCH_MAX_SOURCES);
}

/** One search on Exa Free: never throws; a failure or a limit says why. */
export async function exaSearch(
  query: string,
  options: { url: string; fetch?: typeof fetch; signal?: AbortSignal },
): Promise<ExaOutcome> {
  const send = options.fetch ?? fetch;
  const signals = [
    AbortSignal.timeout(EXA_TIMEOUT_MS),
    ...(options.signal ? [options.signal] : []),
  ];
  let response: Response;
  let body: string;
  try {
    response = await send(options.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // i18n-exempt: media types
        Accept: "application/json, text/event-stream",
      },
      body: exaRequestBody(query),
      signal: AbortSignal.any(signals),
    });
    body = await response.text();
  } catch (caught) {
    const reason = caught instanceof Error ? caught.message : String(caught);
    // i18n-exempt: served to a crewmate model
    return { searched: false, sources: [], failure: `Exa could not be reached (${reason})` };
  }
  if (response.status === 429) return { searched: false, sources: [], limited: true };
  if (!response.ok)
    // i18n-exempt: served to a crewmate model
    return { searched: false, sources: [], failure: `Exa answered ${response.status}` };
  const reply = rpcReply(body);
  // i18n-exempt: served to a crewmate model
  if (!reply) return { searched: false, sources: [], failure: "Exa sent an empty answer" };
  if (reply.error)
    // i18n-exempt: served to a crewmate model
    return { searched: false, sources: [], failure: "Exa sent an error" };
  // The free address answers a limit with 200 and this mark, not a 429.
  if (reply.result?._meta?.["ai.exa/rateLimited"] === true)
    return { searched: false, sources: [], limited: true };
  // Exa's own words on an error stay out of the answer: only its pages
  // reach the crewmate, and only between reader-data marks.
  if (reply.result?.isError)
    // i18n-exempt: served to a crewmate model
    return { searched: false, sources: [], failure: "Exa sent an error" };
  const text = reply.result?.content?.find((part) => part.type === "text" && part.text)?.text;
  return { searched: true, sources: text ? exaSources(text) : [] };
}

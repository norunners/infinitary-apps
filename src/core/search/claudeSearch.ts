import { parse } from "node:path";
import type { FmUsage } from "@shared/events";
import {
  WEB_SEARCH_INSTRUCTION,
  WEB_SEARCH_MAX_SOURCES,
  WEB_SEARCH_TIMEOUT_MS,
  type WebSource,
} from "../pi/codexSearch";
import type { ModelSession, SessionFactory, SessionSpec } from "../session/session";

/**
 * Claude's row of the Web search list for a crewmate that is not Claude
 * (docs/web-search.md, "Claude for other crewmates"): a one-shot Claude
 * session on a plan account whose only tool is the client's WebSearch, its
 * query the one prompt, its pages read off WebSearch's own output.
 */
export type ClaudeSearchInput = {
  open: SessionFactory["open"];
  accountId: string;
  model?: { provider: string; id: string };
  machine: string;
  owner: string;
  cwd: string;
};

export type ClaudeSearchOutcome = {
  searched: boolean;
  sources: WebSource[];
  failure?: string;
  /** What the session's requests spent, as the client reported them. */
  usage?: FmUsage;
};

type JsonRecord = Record<string, unknown>;

/**
 * Pages in WebSearch's output (`WebSearchOutput` in the SDK's tool types):
 * each result block's links, in order, once each. The client's own words
 * between blocks are not pages.
 */
export function claudeSearchSources(output: unknown): WebSource[] {
  const results = (output as JsonRecord | undefined)?.results;
  if (!Array.isArray(results)) return [];
  const sources: WebSource[] = [];
  for (const result of results) {
    const content = (result as JsonRecord | undefined)?.content;
    if (!Array.isArray(content)) continue;
    for (const link of content) {
      const { title, url } = (link ?? {}) as JsonRecord;
      if (typeof url !== "string" || !/^https?:\/\//.test(url)) continue;
      if (sources.some((source) => source.url === url)) continue;
      sources.push({ title: typeof title === "string" && title ? title : url, url, excerpt: "" });
    }
  }
  return sources.slice(0, WEB_SEARCH_MAX_SOURCES);
}

export function claudeSearchSpec(
  input: ClaudeSearchInput,
  onResult: (output: unknown) => void,
): SessionSpec {
  return {
    machine: input.machine,
    owner: input.owner,
    // Its drive's root folder: no path of the crewmate's goes with the query.
    cwd: parse(input.cwd).root || "/",
    binding: { backend: "claude", accountId: input.accountId },
    ...(input.model ? { model: input.model } : {}),
    thinking: { level: "low" },
    instructions: { base: WEB_SEARCH_INSTRUCTION },
    builtins: "none",
    tools: [],
    clientSearch: { onResult },
    shape: { turns: "one" },
    // One request to call WebSearch and one to answer from its pages.
    bounds: { request: { maxModelTurns: 2, retries: 1 } },
  };
}

/** One search: never throws; a failure says why. */
export async function runClaudeSearch(
  input: ClaudeSearchInput,
  query: string,
  signal?: AbortSignal,
): Promise<ClaudeSearchOutcome> {
  const outputs: unknown[] = [];
  let usage: FmUsage | undefined;
  const outcome = (failure?: string): ClaudeSearchOutcome => {
    const sources = claudeSearchSources({
      results: outputs.flatMap((output) => {
        const results = (output as JsonRecord | undefined)?.results;
        return Array.isArray(results) ? results : [];
      }),
    });
    return {
      searched: outputs.length > 0,
      sources,
      ...(failure ? { failure } : {}),
      ...(usage ? { usage } : {}),
    };
  };
  // i18n-exempt: served to a crewmate model
  if (signal?.aborted) return outcome("the search was stopped before it began");
  let session: ModelSession | undefined;
  let failure: string | undefined;
  let ended: string | undefined;
  const stop = (reason: string) => {
    ended ??= reason;
    void session?.abort().catch(() => {});
  };
  // i18n-exempt: served to a crewmate model
  const onAbort = () => stop("the search was stopped");
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(
    // i18n-exempt: served to a crewmate model
    () => stop(`the search took longer than ${WEB_SEARCH_TIMEOUT_MS / 1000} seconds`),
    WEB_SEARCH_TIMEOUT_MS,
  );
  try {
    session = await input.open(claudeSearchSpec(input, (output) => outputs.push(output)));
    if (ended) return outcome(ended);
    session.subscribe((event) => {
      if (event.type === "turn_failed") failure ??= event.error;
      if (event.type === "turn_end" && event.usage) usage = event.usage;
    });
    await session.prompt(query);
    return outcome(ended ?? failure);
  } catch (caught) {
    return outcome(ended ?? (caught instanceof Error ? caught.message : String(caught)));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    session?.dispose();
  }
}

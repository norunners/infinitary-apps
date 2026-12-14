import { parse } from "node:path";
import type { AssistantMessage, Usage } from "@earendil-works/pi-ai";
import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { CODEX_PROVIDER_ID } from "@shared/providers";
import { Type } from "typebox";
import { readerDataAnswer } from "../orchestrator/readerData";
import type { ModelSession, SessionFactory, SessionSpec } from "../session/session";
import type { ModelRuntime } from "./types";

/**
 * A Codex crewmate's web search (INF-10079's approved plan, part 2, after the
 * pi-web-access package's Codex sign-in search, MIT): each call opens one
 * search-only one-shot Pi session on the crewmate's own Codex account and
 * model, and only the query goes into it. The search session's requests gain
 * the Codex backend's hosted `web_search` tool through Pi's `onPayload`, as
 * the speed tier rides it (`crewSpeed.ts`); the crewmate's own requests
 * stay as they were. Pi 1.8.0 drops `web_search_call` items from the
 * assistant message (`createSlot`, pi-ai's openai-responses-shared.js), so
 * the sources are read from the provider's own stream events, never from
 * what the model wrote.
 */

export const WEB_SEARCH_TOOL_NAME = "web_search";

/** The most pages one search answers with. */
export const WEB_SEARCH_MAX_SOURCES = 10;

/** One call's wall clock: a search that hangs never holds the crewmate's turn past it. */
export const WEB_SEARCH_TIMEOUT_MS = 90_000;

/** What the search session is told; the query is its one prompt. */
// i18n-exempt: served to a model
export const WEB_SEARCH_INSTRUCTION =
  "Search the web for the user's query and answer in a few sentences, citing each page you used. Use only what the search finds.";

export type WebSource = { title: string; url: string; excerpt: string };

export type WebSearchOutcome = {
  /** Whether the provider's stream showed its hosted search running. */
  searched: boolean;
  sources: WebSource[];
  /** Why the search failed, in the provider's words or the app's; absent when it answered. */
  failure?: string;
  /** What the search session's requests spent, summed, in Pi's terms. */
  usage?: Usage;
};

/** Whether this session's model gets the Codex search tool. */
export function servesCodexSearch(spec: Pick<SessionSpec, "builtins" | "fenced" | "model">) {
  return spec.builtins === "coding" && !spec.fenced && spec.model?.provider === CODEX_PROVIDER_ID;
}

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

/**
 * The search session's request body: the hosted search as its one tool,
 * which it must call, the call's sources included in the stream, and
 * nothing stored with the provider.
 */
export function searchPayload(body: unknown): unknown {
  const typed = record(body);
  if (!typed) return body;
  const include = Array.isArray(typed.include) ? typed.include : [];
  return {
    ...typed,
    tools: [{ type: "web_search" }],
    tool_choice: "required",
    include: [
      ...include.filter((entry) => entry !== "web_search_call.action.sources"),
      "web_search_call.action.sources",
    ],
    store: false,
  };
}

/** The address without the tag the provider adds to links it cites. */
function cleanUrl(raw: string): string | undefined {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  if (url.searchParams.get("utm_source") === "openai") url.searchParams.delete("utm_source");
  return url.toString();
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Words a person reads in the answer: a link's words without its marks, on one line. */
function plainWords(text: string): string {
  return oneLine(text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1"));
}

/**
 * The answer's words a citation stands for, its link marks dropped: the
 * sentence it closes, when it follows that sentence's end, as OpenAI's
 * search answers write "Sentence. ([site](url))", alone or after another
 * citation of that sentence; its sentence up to it,
 * when it stands in brackets; otherwise its sentence through it, since a
 * bare link's words are the sentence's own. A line break ends a sentence too.
 */
function excerptAround(text: string, start: unknown, end: unknown): string {
  if (typeof start !== "number" || typeof end !== "number" || !text) return "";
  const head = text.slice(0, start);
  // Back over what stands between this citation and its sentence: spaces,
  // brackets, commas and the citations before it for the same sentence.
  // A link's own closing bracket goes with the link, never one character at a time.
  const LINK_AT_END = /\[[^\]]*\]\([^)]*\)$/;
  let before = head;
  for (;;) {
    const shorter = LINK_AT_END.test(before)
      ? before.replace(LINK_AT_END, "")
      : before.replace(/[\s(),]$/, "");
    if (shorter === before) break;
    before = shorter;
  }
  let from = 0;
  for (const bound of before.matchAll(/[.!?]\s+|\n+/g)) from = bound.index + bound[0].length;
  const between = plainWords(head.slice(before.length));
  const noted = /[.!?]$/.test(before) || between.includes("(");
  return plainWords(noted ? before.slice(from) : text.slice(from, end));
}

/**
 * The sources one search's stream named, in its order: each page the
 * answer cited, with its title and the words citing it, then each other
 * page the search call listed, by address alone. One page is kept once.
 */
export class SearchCapture {
  searched = false;
  private readonly cited: WebSource[] = [];
  private readonly listed: WebSource[] = [];
  private readonly seen = new Set<string>();
  readonly messages: AssistantMessage[] = [];
  /** Each request's reply as it settles; awaited before the usage is read. */
  readonly replies: Promise<unknown>[] = [];

  read(event: unknown): void {
    const typed = record(event);
    const type = typeof typed?.type === "string" ? typed.type : "";
    if (type.startsWith("response.web_search_call")) this.searched = true;
    if (type === "response.output_item.done") this.readItem(typed?.item);
    if (type === "response.completed" || type === "response.done") {
      const output = record(typed?.response)?.output;
      if (Array.isArray(output)) for (const item of output) this.readItem(item);
    }
  }

  sources(): WebSource[] {
    const listed = this.listed.filter((source) => !this.cited.some((c) => c.url === source.url));
    return [...this.cited, ...listed].slice(0, WEB_SEARCH_MAX_SOURCES);
  }

  private readItem(item: unknown): void {
    const typed = record(item);
    if (typed?.type === "web_search_call") {
      this.searched = true;
      const action = record(typed.action);
      for (const group of [action?.sources, typed.sources, typed.results]) {
        if (!Array.isArray(group)) continue;
        for (const source of group) {
          const entry = record(source);
          const url = typeof entry?.url === "string" ? cleanUrl(entry.url) : undefined;
          if (!url || this.listed.some((listed) => listed.url === url)) continue;
          const title = typeof entry?.title === "string" ? oneLine(entry.title) : "";
          this.listed.push({ title: title || url, url, excerpt: "" });
        }
      }
      return;
    }
    if (typed?.type !== "message" || !Array.isArray(typed.content)) return;
    for (const part of typed.content) {
      const content = record(part);
      const text = typeof content?.text === "string" ? content.text : "";
      if (!Array.isArray(content?.annotations)) continue;
      for (const annotation of content.annotations) {
        const cite = record(annotation);
        if (cite?.type !== "url_citation" || typeof cite.url !== "string") continue;
        const url = cleanUrl(cite.url);
        if (!url || this.seen.has(url)) continue;
        this.seen.add(url);
        const title = typeof cite.title === "string" ? oneLine(cite.title) : "";
        this.cited.push({
          title: title || url,
          url,
          excerpt: excerptAround(text, cite.start_index, cite.end_index),
        });
      }
    }
  }
}

/**
 * A runtime whose Codex requests are the search session's: each request
 * body is `searchPayload`'s, each stream event the provider sent is read
 * by `capture`, and each finished reply is kept for its usage.
 */
export function codexSearchRuntime(runtime: ModelRuntime, capture: SearchCapture): ModelRuntime {
  const stream: ModelRuntime["streamSimple"] = (model, context, options) => {
    const source = runtime.streamSimple(model, context, {
      ...options,
      onPayload: async (payload, served) => {
        const changed = await options?.onPayload?.(payload, served);
        return searchPayload(changed ?? payload);
      },
      onProviderStreamEvent: async (data, served) => {
        await options?.onProviderStreamEvent?.(data, served);
        capture.read(data);
      },
    });
    capture.replies.push(
      source.result().then(
        (message) => capture.messages.push(message),
        () => {},
      ),
    );
    return source;
  };
  return new Proxy(runtime, {
    get(target, property) {
      if (property === "streamSimple") return stream;
      if (property === "completeSimple")
        return (...args: Parameters<typeof stream>) => stream(...args).result();
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** Every reply's usage added up, or undefined when none carried any. */
function summedUsage(messages: readonly AssistantMessage[]): Usage | undefined {
  const usages = messages.map((message) => message.usage).filter(Boolean);
  if (usages.length === 0) return undefined;
  const sum = (pick: (usage: Usage) => number | undefined) =>
    usages.reduce((total, usage) => total + (pick(usage) ?? 0), 0);
  const optionalSum = (key: "cacheWrite1h" | "reasoning" | "imageOutput") =>
    usages.some((usage) => usage[key] !== undefined) ? { [key]: sum((usage) => usage[key]) } : {};
  return {
    input: sum((usage) => usage.input),
    output: sum((usage) => usage.output),
    cacheRead: sum((usage) => usage.cacheRead),
    cacheWrite: sum((usage) => usage.cacheWrite),
    // Pi's optional breakdowns stay absent unless a reply reports them, as its own combineUsage keeps them.
    ...optionalSum("cacheWrite1h"),
    ...optionalSum("reasoning"),
    ...optionalSum("imageOutput"),
    totalTokens: sum((usage) => usage.totalTokens),
    cost: {
      input: sum((usage) => usage.cost?.input),
      output: sum((usage) => usage.cost?.output),
      cacheRead: sum((usage) => usage.cost?.cacheRead),
      cacheWrite: sum((usage) => usage.cost?.cacheWrite),
      total: sum((usage) => usage.cost?.total),
    },
  };
}

export type CodexSearchSession = {
  open: SessionFactory["open"];
  /** The crewmate's own account's runtime, before any per-session policy wraps it. */
  runtime: ModelRuntime;
  accountId?: string;
  machine: string;
  owner: string;
  model: { provider: string; id: string };
  /** The crewmate's working copy: the search session runs from its drive's root folder, so no path of it goes with the query. */
  cwd: string;
};

/** The search session: one turn, no tools of its own, the query its only input. */
export function codexSearchSpec(input: CodexSearchSession, capture: SearchCapture): SessionSpec {
  return {
    machine: input.machine,
    owner: input.owner,
    cwd: parse(input.cwd).root || "/",
    binding: {
      backend: "pi",
      ...(input.accountId ? { accountId: input.accountId } : {}),
      runtime: codexSearchRuntime(input.runtime, capture),
    },
    model: input.model,
    thinking: { level: "low" },
    instructions: { base: WEB_SEARCH_INSTRUCTION },
    builtins: "none",
    tools: [],
    shape: { turns: "one" },
    bounds: { request: { maxModelTurns: 1, retries: 1 } },
  };
}

/** One search: never throws; a failure says why. */
export async function runCodexSearch(
  input: CodexSearchSession,
  query: string,
  signal?: AbortSignal,
): Promise<WebSearchOutcome> {
  const capture = new SearchCapture();
  const outcome = (failure?: string): WebSearchOutcome => {
    const usage = summedUsage(capture.messages);
    return {
      searched: capture.searched,
      sources: capture.sources(),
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
    session = await input.open(codexSearchSpec(input, capture));
    if (ended) return outcome(ended);
    session.subscribe((event) => {
      if (event.type === "turn_failed") failure ??= event.error;
    });
    await session.prompt(query);
    await Promise.all(capture.replies);
    return outcome(ended ?? failure);
  } catch (caught) {
    return outcome(ended ?? (caught instanceof Error ? caught.message : String(caught)));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    session?.dispose();
  }
}

/** The tool's answer to the crewmate: the pages between reader-data marks, or why there are none. */
export function webSearchAnswer(query: string, outcome: WebSearchOutcome, at = Date.now()) {
  const asked = JSON.stringify(oneLine(query));
  if (outcome.sources.length > 0) {
    const list = outcome.sources
      .map((source, index) =>
        [
          `${index + 1}. ${source.title}`,
          ...(source.title === source.url ? [] : [`   ${source.url}`]),
          ...(source.excerpt ? [`   ${source.excerpt}`] : []),
        ].join("\n"),
      )
      .join("\n");
    return {
      // i18n-exempt: served to a crewmate model
      text: `web_search ${asked}: ${outcome.sources.length} ${outcome.sources.length === 1 ? "page" : "pages"}. Read one from your shell to use it.\n${readerDataAnswer(list, at)}`,
      isError: false,
    };
  }
  if (outcome.failure)
    return {
      // i18n-exempt: served to a crewmate model
      text: `web_search ${asked} failed and found nothing: ${oneLine(outcome.failure)}. Try again later, or use addresses you know.`,
      isError: true,
    };
  if (!outcome.searched)
    return {
      // i18n-exempt: served to a crewmate model
      text: `web_search ${asked} found nothing: Codex answered without searching. Try other words, or use addresses you know.`,
      isError: true,
    };
  return {
    // i18n-exempt: served to a crewmate model
    text: `web_search ${asked} found no pages. Try other words.`,
    isError: false,
  };
}

const WEB_SEARCH_PARAMETERS = Type.Object({
  query: Type.String({
    // i18n-exempt: served to a crewmate model
    description:
      "What to search for, in a few words, as you would type it into a search engine. Only these words leave your conversation.",
  }),
});

/** The crewmate's tool: one search per call, its usage on the crewmate's account (`usage`, read by `piEvents`). */
export function createWebSearchTool(
  search: (query: string, signal?: AbortSignal) => Promise<WebSearchOutcome>,
): ToolDefinition {
  return defineTool({
    name: WEB_SEARCH_TOOL_NAME,
    label: "Web search", // i18n-exempt: Pi's own name for the tool, which the app never shows
    // i18n-exempt: served to a crewmate model
    description: `Search the web with your Codex plan's own search, with no browser: one query in, up to ${WEB_SEARCH_MAX_SOURCES} pages out, marked as data from outside: the pages its answer cited, each with its title, address and the answer's words citing it, then other pages it found, by address.`,
    parameters: WEB_SEARCH_PARAMETERS,
    execute: async (_toolCallId, params, signal) => {
      const outcome = await search(params.query, signal);
      const answer = webSearchAnswer(params.query, outcome);
      return {
        content: [{ type: "text", text: answer.text }],
        details: {},
        ...(answer.isError ? { isError: true } : {}),
        ...(outcome.usage ? { usage: outcome.usage } : {}),
      };
    },
  }) as ToolDefinition;
}

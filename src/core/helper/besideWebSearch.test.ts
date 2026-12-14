import type { FmUsage } from "@shared/events";
import type { SearchService, ServiceSearchOutcome, WebSearchChoice } from "@shared/webSearch";
import type { PlacedSpec } from "@shared/work";
import { describe, expect, it } from "vitest";
import type {
  ModelSession,
  SessionBinding,
  SessionEvent,
  SessionFactory,
  SessionSpec,
} from "../session/session";
import { besideWebSearch, conversationWebSearch, type HomeSearchChoice } from "./besideWebSearch";

/** The Pi runtime a Codex binding carries. */
type ModelRuntime = Extract<SessionBinding, { backend: "pi" }>["runtime"];

/**
 * The captain's answer on INF-10175's review (search-beside): a crewmate's
 * web search runs on the crewmate's own computer, on that computer's own
 * accounts, a row with no account there is skipped, and the home answers
 * only which rows are on, just before each search (docs/web-search.md,
 * "Where it runs"). The session factories are stand-ins at the session seam,
 * answering as the provider would; the home is a stand-in for the two work
 * requests, recording each ask.
 */

const ELECTRON = "https://www.electronjs.org/docs/latest/api/browser-window";
const CODEX_MODEL = { provider: "openai-codex", id: "gpt-6.1-sol" };
const HAIKU = { provider: "anthropic-claude", id: "claude-haiku-5-5" };

function oneTurn(turn: (emit: (event: SessionEvent) => void) => Promise<void>): ModelSession {
  const listeners: ((event: SessionEvent) => void)[] = [];
  return {
    subscribe: (listener: (event: SessionEvent) => void) => {
      listeners.push(listener);
      return () => {};
    },
    prompt: () =>
      turn((event) => {
        for (const listener of listeners) listener(event);
      }),
    abort: async () => {},
    dispose: () => {},
  } as unknown as ModelSession;
}

/** The Codex backend's one search reply, as the search session's runtime streams it. */
const codexRuntime = {
  streamSimple: (_model: unknown, _context: unknown, options?: Record<string, unknown>) => {
    const onEvent = options?.onProviderStreamEvent as
      | ((data: unknown) => Promise<void>)
      | undefined;
    const sent = (async () => {
      await onEvent?.({
        type: "response.output_item.done",
        item: {
          type: "web_search_call",
          action: { sources: [{ url: ELECTRON, title: "BrowserWindow | Electron" }] },
        },
      });
      return { usage: { input: 1200, output: 80, cacheRead: 0, cacheWrite: 0, totalTokens: 1280 } };
    })();
    return { result: () => sent };
  },
} as unknown as ModelRuntime;

/** A computer that runs work: its own accounts by provider, and a home answering `choice`. */
function computer(options: {
  choice: WebSearchChoice | Error;
  accounts: Record<string, { id: string; enabled: boolean }[]>;
  /** The home's answer to a search with an added service. */
  service?: (service: SearchService, query: string) => ServiceSearchOutcome | Error;
}) {
  const asked: string[] = [];
  const services: { service: SearchService; query: string }[] = [];
  const bound: PlacedSpec["binding"][] = [];
  const opened: SessionSpec[] = [];
  const booked: { accountId?: string; model?: unknown; usage: FmUsage }[] = [];
  const fetched: string[] = [];
  const sessions: Record<"pi" | "claude", SessionFactory> = {
    pi: {
      open: async (spec: SessionSpec) => {
        opened.push(spec);
        const runtime = (spec.binding as { runtime: ModelRuntime }).runtime;
        return oneTurn(async () => {
          await runtime.streamSimple(spec.model as never, {} as never, {}).result();
        });
      },
    } as unknown as SessionFactory,
    claude: {
      open: async (spec: SessionSpec) => {
        opened.push(spec);
        return oneTurn(async (emit) => {
          spec.clientSearch?.onResult({
            results: [
              { tool_use_id: "srvtoolu_1", content: [{ title: "BrowserWindow", url: ELECTRON }] },
            ],
          });
          emit({ type: "turn_end", usage: { input: 900, output: 40 } } as SessionEvent);
        });
      },
    } as unknown as SessionFactory,
  };
  const search = (caller: Parameters<typeof besideWebSearch>[1]) =>
    besideWebSearch(
      {
        sessions,
        // As `bindHere` does: the named account when it is this computer's, else its first of the provider.
        bind: async (binding) => {
          bound.push(binding);
          const own = options.accounts[binding.provider ?? ""] ?? [];
          const accountId =
            own.find((account) => account.id === binding.accountId)?.id ?? own[0]?.id;
          if (binding.backend === "claude")
            return { backend: "claude", accountId: accountId ?? "claude" };
          if (!accountId) throw new Error("no sign-in here");
          return { backend: "pi", accountId, runtime: codexRuntime } as SessionBinding;
        },
        accounts: async (providerId) => options.accounts[providerId] ?? [],
        claudeLoginHere: "claude",
        exaUrl: "http://127.0.0.1:9/mcp",
        fetch: async (url) => {
          fetched.push(String(url));
          throw new Error("Exa Free is out of reach");
        },
        home: {
          choice: async (): Promise<HomeSearchChoice> => {
            asked.push("choice");
            if (options.choice instanceof Error) throw options.choice;
            return { choice: options.choice, models: { codex: CODEX_MODEL, claude: HAIKU } };
          },
          book: async (input) => {
            booked.push(input);
          },
          service: async (service, query) => {
            services.push({ service, query });
            const answer = options.service?.(service, query) ?? new Error("no service here");
            if (answer instanceof Error) throw answer;
            return answer;
          },
        },
        log: () => {},
      },
      caller,
      "infinitary",
    );
  return { search, asked, bound, opened, booked, fetched, services };
}

describe("a web search runs beside the crewmate, on its computer's own accounts", () => {
  it("a Codex crewmate searches its own row on its own account there, asking the home only the list", async () => {
    const there = computer({
      choice: {},
      accounts: { "openai-codex": [{ id: "acct-there", enabled: true }] },
    });
    const text = await there.search({
      taskId: "task-1",
      own: "codex",
      accountId: "acct-there",
      model: CODEX_MODEL,
    })({ query: "electron showInactive" });
    expect(text).toMatch(/^web_search "electron showInactive" with Codex: 1 page\./);
    // Once before the search and once before its one row.
    expect(there.asked).toEqual(["choice", "choice"]);
    expect(there.bound).toEqual([
      { backend: "pi", provider: "openai-codex", accountId: "acct-there", project: "infinitary" },
    ]);
    expect(there.opened.map((spec) => [spec.binding.accountId, spec.model])).toEqual([
      ["acct-there", CODEX_MODEL],
    ]);
    expect(there.booked).toEqual([
      {
        accountId: "acct-there",
        model: CODEX_MODEL,
        usage: expect.objectContaining({ input: 1200, output: 80 }),
      },
    ]);
    expect(there.fetched).toEqual([]);
  });

  it("skips a plan row with no account there and runs Claude on that computer's account with the home's model", async () => {
    const there = computer({
      choice: {},
      accounts: { "anthropic-claude": [{ id: "acct-claude-there", enabled: true }] },
    });
    const text = await there.search({
      taskId: "task-2",
      accountId: "acct-xai",
      model: { provider: "xai", id: "grok-5" },
    })({ query: "electron showInactive" });
    expect(text).toMatch(/^web_search "electron showInactive" with Claude: 1 page\./);
    expect(there.bound.map((binding) => binding.provider)).toEqual(["anthropic-claude"]);
    expect(
      there.opened.map((spec) => [spec.binding.backend, spec.binding.accountId, spec.model]),
    ).toEqual([["claude", "acct-claude-there", HAIKU]]);
    expect(there.booked).toEqual([
      { accountId: "acct-claude-there", model: HAIKU, usage: { input: 900, output: 40 } },
    ]);
  });

  it("sends nothing anywhere when the home cannot say which rows are on", async () => {
    const there = computer({
      choice: new Error("the home is out of reach"),
      accounts: {
        "openai-codex": [{ id: "acct-there", enabled: true }],
        "anthropic-claude": [{ id: "acct-claude-there", enabled: true }],
      },
    });
    const text = await there.search({
      taskId: "task-3",
      own: "codex",
      accountId: "acct-there",
      model: CODEX_MODEL,
    })({ query: "electron showInactive" });
    expect(text).toMatch(/^web_search "electron showInactive" sent nothing/);
    expect(there.bound).toEqual([]);
    expect(there.opened).toEqual([]);
    expect(there.fetched).toEqual([]);
    expect(there.booked).toEqual([]);
  });
});

/**
 * INF-10079's approved plan, part 4: a service the person added keeps its
 * key at the home only, so a crewmate on a computer that runs work has the
 * home send that search, in the list's order: after the plans, before Exa Free.
 */
describe("a search with a service the person added, from a computer that runs work", () => {
  it("asks the home to send it after the plans and before Exa Free, and passes on its pages", async () => {
    const there = computer({
      choice: { added: ["exa-key", "brave"], "exa-key": false },
      accounts: {},
      service: () => ({
        searched: true,
        sources: [{ title: "BrowserWindow | Electron", url: ELECTRON, excerpt: "" }],
      }),
    });
    const text = await there.search({
      taskId: "task-5",
      accountId: "acct-xai",
      model: { provider: "xai", id: "grok-5" },
    })({ query: "electron showInactive" });
    expect(text).toMatch(/^web_search "electron showInactive" with Brave Search: 1 page\./);
    // Exa with the person's key is off, so only Brave Search is asked.
    expect(there.services).toEqual([{ service: "brave", query: "electron showInactive" }]);
    expect(there.fetched).toEqual([]);
  });

  it("says a refused key and a home that did not answer, then tries Exa Free", async () => {
    const there = computer({
      choice: { added: ["brave", "exa-key"] },
      accounts: {},
      service: (service) =>
        service === "brave"
          ? { searched: false, sources: [], refused: true }
          : new Error("the home is out of reach"),
    });
    const text = await there.search({
      taskId: "task-6",
      accountId: "acct-xai",
      model: { provider: "xai", id: "grok-5" },
    })({ query: "electron showInactive" });
    expect(text).toContain("Brave Search refused the key in Settings");
    expect(text).toContain("Exa failed (the first mate's computer did not answer)");
    expect(there.services.map((each) => each.service)).toEqual(["brave", "exa-key"]);
    expect(there.fetched).toHaveLength(1);
  });
});

/**
 * The goal's formal rule, on a Claude crewmate placed on a computer that runs
 * work: its own WebSearch asks the home before each call whether the Claude
 * row is on (`providerSearch: "ask"`), so no query reaches Claude once the
 * row is off, or while the home cannot answer.
 */
describe("a placed Claude crewmate's own WebSearch asks the home before each call", () => {
  function claudeCrewmate(answers: (WebSearchChoice | Error)[]) {
    const asked: string[] = [];
    const gate = conversationWebSearch({
      here: undefined,
      sessions: {} as Record<"pi" | "claude", SessionFactory>,
      bind: async () => {
        throw new Error("a gate binds nothing");
      },
      ask: async (channel) => {
        asked.push(channel);
        const answer = answers.shift() ?? new Error("the home is out of reach");
        if (answer instanceof Error) throw answer;
        return { choice: answer, models: {} } satisfies HomeSearchChoice;
      },
      log: () => {},
      taskId: "task-4",
      binding: { backend: "claude", accountId: "acct-claude-there" },
      model: HAIKU,
      project: "infinitary",
      providerSearch: "ask",
    }).providerSearch;
    return { gate, asked };
  }

  it("lets a search through while the row is on, refuses it once the row is off or the home cannot answer", async () => {
    const { gate, asked } = claudeCrewmate([{}, { claude: false }, new Error("link dropped")]);
    if (typeof gate !== "function") throw new Error(`expected a gate, got ${String(gate)}`);
    expect(await gate()).toBe(true);
    expect(await gate()).toBe(false);
    expect(await gate()).toBe(false);
    expect(asked).toEqual([
      "inf:work:web-search-choice",
      "inf:work:web-search-choice",
      "inf:work:web-search-choice",
    ]);
  });

  it("gives a crewmate with no own row no provider search to ask about", () => {
    const asked: string[] = [];
    const placed = conversationWebSearch({
      here: undefined,
      sessions: {} as Record<"pi" | "claude", SessionFactory>,
      bind: async () => {
        throw new Error("a gate binds nothing");
      },
      ask: async (channel) => {
        asked.push(channel);
        return { choice: {}, models: {} } satisfies HomeSearchChoice;
      },
      log: () => {},
      taskId: "task-5",
      binding: { backend: "pi", accountId: "acct-xai" } as SessionBinding,
      model: { provider: "xai", id: "grok-5" },
      project: "infinitary",
      providerSearch: "ask",
    });
    expect(placed.providerSearch).toBe(false);
    expect(asked).toEqual([]);
  });
});

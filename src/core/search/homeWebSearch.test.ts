import type { FmUsage } from "@shared/events";
import type { WebSearchChoice } from "@shared/webSearch";
import { describe, expect, it } from "vitest";
import type {
  ModelSession,
  SessionBinding,
  SessionEvent,
  SessionFactory,
  SessionSpec,
} from "../session/session";
import { homeWebSearch } from "./homeWebSearch";

/** The Pi runtime a Codex binding carries. */
type ModelRuntime = Extract<SessionBinding, { backend: "pi" }>["runtime"];

/**
 * INF-10079's approved plan, part 3: a plan row searches on the crewmate's
 * own account when the row is its own and this home holds that account,
 * otherwise on the account the account policy picks, and the search is
 * counted on the account it ran on (docs/web-search.md, "The sources").
 * The session factories are stand-ins at the session seam: each records
 * the spec it was asked to open and answers as the provider would.
 */

const ELECTRON = "https://www.electronjs.org/docs/latest/api/browser-window";
const CODEX_MODEL = { provider: "openai-codex", id: "gpt-6.1-sol" };

/** A one-turn session that runs `turn` when prompted and hands its events to subscribers. */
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
function codexRuntime(): ModelRuntime {
  return {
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
        return {
          usage: { input: 1200, output: 80, cacheRead: 0, cacheWrite: 0, totalTokens: 1280 },
        };
      })();
      return { result: () => sent };
    },
  } as unknown as ModelRuntime;
}

function home(options: {
  choice: WebSearchChoice;
  accounts: Record<string, { id: string; enabled: boolean }[]>;
  picks: Record<string, string>;
}) {
  const opened: SessionSpec[] = [];
  const bound: { accountId: string; providerId: string }[] = [];
  const booked: { taskId: string; accountId?: string; model?: unknown; usage: FmUsage }[] = [];
  const pi: SessionFactory = {
    open: async (spec: SessionSpec) => {
      opened.push(spec);
      const runtime = (spec.binding as { runtime: ModelRuntime }).runtime;
      return oneTurn(async () => {
        await runtime.streamSimple(spec.model as never, {} as never, {}).result();
      });
    },
  } as unknown as SessionFactory;
  const claude: SessionFactory = {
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
  } as unknown as SessionFactory;
  const service = homeWebSearch({
    choice: () => options.choice,
    accounts: (providerId) => options.accounts[providerId] ?? [],
    sessions: { pi, claude },
    bindAccount: async (accountId, providerId) => {
      bound.push({ accountId, providerId });
      return { backend: "pi", accountId, runtime: codexRuntime() } as SessionBinding;
    },
    selectAccount: async (_taskId, providerId) => options.picks[providerId],
    availableModels: () => [
      { provider: "openai-codex", id: "gpt-6.1-sol", slot: "high" },
      { provider: "openai-codex", id: "gpt-6.1-mini", slot: "low" },
      { provider: "anthropic-claude", id: "claude-opus-5-5", slot: "high" },
      { provider: "anthropic-claude", id: "claude-haiku-5-5", slot: "low" },
    ],
    catalog: () => [],
    recordUsage: (input) => booked.push(input),
    exaUrl: "http://127.0.0.1:9/mcp",
    fetch: async () => {
      throw new Error("Exa Free must not be asked here");
    },
  });
  return { service, opened, bound, booked };
}

describe("a plan row's search runs on the right account and is counted there", () => {
  it("a Codex crewmate whose account this home holds searches on that account and its own model", async () => {
    const { service, opened, bound, booked } = home({
      choice: {},
      accounts: {
        "openai-codex": [
          { id: "acct-own", enabled: true },
          { id: "acct-other", enabled: true },
        ],
      },
      picks: { "openai-codex": "acct-other" },
    });
    const answer = await service.search(
      { taskId: "task-1", own: "codex", accountId: "acct-own", model: CODEX_MODEL },
      "electron showInactive",
    );
    expect(answer.source).toBe("codex");
    expect(answer.text).toContain("with Codex: 1 page");
    expect(bound).toEqual([{ accountId: "acct-own", providerId: "openai-codex" }]);
    expect(opened.map((spec) => [spec.binding.accountId, spec.model])).toEqual([
      ["acct-own", CODEX_MODEL],
    ]);
    expect(booked).toEqual([
      {
        taskId: "task-1",
        accountId: "acct-own",
        model: CODEX_MODEL,
        usage: expect.objectContaining({ input: 1200, output: 80 }),
      },
    ]);
  });

  it("a crewmate on another provider searches Codex on the policy's pick and the cheapest Codex model", async () => {
    const { service, opened, booked } = home({
      choice: {},
      accounts: { "openai-codex": [{ id: "acct-picked", enabled: true }] },
      picks: { "openai-codex": "acct-picked" },
    });
    const answer = await service.search(
      { taskId: "task-2", accountId: "acct-xai", model: { provider: "xai", id: "grok-5" } },
      "electron showInactive",
    );
    expect(answer.source).toBe("codex");
    const mini = { provider: "openai-codex", id: "gpt-6.1-mini" };
    expect(opened.map((spec) => [spec.binding.accountId, spec.model])).toEqual([
      ["acct-picked", mini],
    ]);
    expect(booked.map(({ accountId, model }) => ({ accountId, model }))).toEqual([
      { accountId: "acct-picked", model: mini },
    ]);
  });

  it("the Claude row runs a WebSearch-only session on the policy's pick and counts it there", async () => {
    const { service, opened, booked } = home({
      choice: { codex: false },
      accounts: {
        "openai-codex": [{ id: "acct-codex", enabled: true }],
        "anthropic-claude": [{ id: "acct-claude", enabled: true }],
      },
      picks: { "anthropic-claude": "acct-claude" },
    });
    const answer = await service.search(
      { taskId: "task-3", own: "codex", accountId: "acct-codex", model: CODEX_MODEL },
      "electron showInactive",
    );
    expect(answer.source).toBe("claude");
    expect(answer.text).toContain(ELECTRON);
    const haiku = { provider: "anthropic-claude", id: "claude-haiku-5-5" };
    expect(
      opened.map((spec) => [spec.binding.backend, spec.binding.accountId, spec.model]),
    ).toEqual([["claude", "acct-claude", haiku]]);
    expect(opened[0]?.clientSearch).toBeDefined();
    expect(booked).toEqual([
      {
        taskId: "task-3",
        accountId: "acct-claude",
        model: haiku,
        usage: { input: 900, output: 40 },
      },
    ]);
  });
});

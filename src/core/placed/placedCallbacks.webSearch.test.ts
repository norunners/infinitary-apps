import type { SearchService, WebSearchChoice } from "@shared/webSearch";
import { describe, expect, it } from "vitest";
import { crewWebSearch } from "../orchestrator/crewWebSearch";
import { HomeWebSearch } from "../search/webSearchService";
import type { SessionBinding } from "../session/session";
import { answerCall, type CallbackReach, type CallingTask } from "./placedCallbacks";
import type { PlacedSession } from "./placedSession";

/**
 * The captain's answer on INF-10175's review (search-beside): a crewmate on
 * a computer that runs work searches there, and the home answers only which
 * rows are on, as they stand when asked, and books what a search there spent
 * under the task (docs/web-search.md, "Where it runs").
 */

const CODEX_MODEL = { provider: "openai-codex", id: "gpt-6.1-sol" };
const MINI = { provider: "openai-codex", id: "gpt-6.1-mini" };

function home(choice: WebSearchChoice, lists: (change: string) => boolean = () => true) {
  const booked: unknown[] = [];
  const sent: { service: SearchService; query: string }[] = [];
  const service = (which: SearchService) => async (_caller: unknown, query: string) => {
    sent.push({ service: which, query });
    return {
      searched: true,
      sources: [
        { title: "BrowserWindow | Electron", url: "https://www.electronjs.org/docs", excerpt: "" },
      ],
    };
  };
  const search = new HomeWebSearch({
    choice: () => choice,
    connected: () => true,
    models: () => ({ codex: MINI }),
    rows: { brave: service("brave"), "exa-key": service("exa-key") },
    recordUsage: (input) => booked.push(input),
  });
  // The callbacks a Codex crewmate placed on another computer is opened with.
  const callbacks = crewWebSearch(
    {
      webSearch: search,
      machines: { listsChange: (_machine: string, change: string) => lists(change) } as never,
    },
    "task-1",
    { taskId: "task-1", machineId: "studio", cwd: "/work", model: CODEX_MODEL } as never,
    { backend: "pi", accountId: "acct-there", runtime: {} } as unknown as SessionBinding,
  );
  const placed: CallingTask = {
    task: "task-1",
    deviceId: "studio",
    ledger: { begin: () => {} } as unknown as CallingTask["ledger"],
    live: async () => ({ callbacks }) as unknown as PlacedSession,
  };
  const reach = { host: () => undefined } as unknown as CallbackReach;
  const ask = (
    channel:
      | "inf:work:web-search-choice"
      | "inf:work:web-search-usage"
      | "inf:work:web-search-service",
    request: object,
  ) => answerCall(reach, placed, channel, { callId: "call-1", ...request });
  return { ask, booked, sent };
}

describe("the home's answers to a search run on a computer that runs work", () => {
  it("answers the list as it stands when asked, and the model a plan row searches with", async () => {
    const choice: WebSearchChoice = {};
    const { ask } = home(choice);
    expect(await ask("inf:work:web-search-choice", {})).toEqual({
      choice: {},
      models: { codex: MINI },
    });
    choice.exa = false;
    expect(await ask("inf:work:web-search-choice", {})).toEqual({
      choice: { exa: false },
      models: { codex: MINI },
    });
  });

  it("books a search's usage under the task, on the account and model it ran on there", async () => {
    const { ask, booked } = home({});
    const usage = { input: 1200, output: 80, cacheRead: 0, cacheWrite: 0, totalTokens: 1280 };
    expect(
      await ask("inf:work:web-search-usage", {
        accountId: "acct-there",
        model: CODEX_MODEL,
        usage,
      }),
    ).toEqual({ ok: true });
    expect(booked).toEqual([
      { taskId: "task-1", accountId: "acct-there", model: CODEX_MODEL, usage },
    ]);
  });

  it("answers every row off to a session served no web search", async () => {
    const placed: CallingTask = {
      task: "task-2",
      deviceId: "studio",
      ledger: { begin: () => {} } as unknown as CallingTask["ledger"],
      live: async () => ({ callbacks: {} }) as unknown as PlacedSession,
    };
    const reach = { host: () => undefined } as unknown as CallbackReach;
    expect(
      await answerCall(reach, placed, "inf:work:web-search-choice", { callId: "call-2" }),
    ).toEqual({ choice: { codex: false, claude: false, exa: false }, models: {} });
  });

  // INF-10079's approved plan, part 4: only the home keeps an added service's key, so it sends that search.
  it("sends a search with an added service only while it is added and on, as the list stands when asked", async () => {
    const choice: WebSearchChoice = { added: ["brave"] };
    const { ask, sent } = home(choice);
    const brave = { service: "brave", query: "electron showInactive" };
    expect(await ask("inf:work:web-search-service", brave)).toMatchObject({
      searched: true,
      sources: [{ url: "https://www.electronjs.org/docs" }],
    });
    expect(await ask("inf:work:web-search-service", { ...brave, service: "exa-key" })).toEqual({
      searched: false,
      sources: [],
      failure: "it is off in Settings",
    });
    choice.brave = false;
    expect(await ask("inf:work:web-search-service", brave)).toMatchObject({ searched: false });
    expect(sent).toEqual([brave]);
  });

  it("sends none for a computer that does not list the added services", async () => {
    const { ask, sent } = home({ added: ["brave"] }, (change) => change !== "web-search-services");
    expect(
      await ask("inf:work:web-search-service", { service: "brave", query: "electron" }),
    ).toMatchObject({ searched: false });
    expect(sent).toEqual([]);
  });
});

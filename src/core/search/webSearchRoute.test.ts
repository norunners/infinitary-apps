import type { BackendId } from "@shared/providers";
import {
  type SearchService,
  WEB_SEARCH_ROWS,
  type WebSearchChoice,
  type WebSearchPlanRow,
  type WebSearchRow,
} from "@shared/webSearch";
import { describe, expect, it } from "vitest";
import { crewWebSearch } from "../orchestrator/crewWebSearch";
import { placedProviderSearch } from "../placed/placedSpecs";
import { LOCAL_MACHINE_ID, type SessionBinding } from "../session/session";
import {
  HomeWebSearch,
  type RowSearchOutcome,
  type WebSearchCaller,
  WebSearchService,
} from "./webSearchService";

/**
 * The rule INF-10079's approved plan, part 3, sets for the Web search list:
 * a web search never sends its query to a row whose switch is off when that
 * row is asked. A bounded check: every case below runs on the real routing
 * code, and the expected answer is the rule itself, read off the switches at
 * the moment each row is asked. The search runs on the crewmate's own
 * computer: at the home it reads the saved list itself, and on a computer
 * that runs work it asks the home for it, an answer that arrives later.
 */

/** Where the search runs: at the home, or beside a crewmate on a computer that asks the home. */
const PLACES = ["home", "beside"] as const;

/** A row's switch as saved: on, off, or never switched (which starts on). */
const SWITCHES = [true, false, undefined] as const;

function everyChoice(): WebSearchChoice[] {
  const choices: WebSearchChoice[] = [];
  for (const codex of SWITCHES)
    for (const claude of SWITCHES)
      for (const exa of SWITCHES) {
        const choice: WebSearchChoice = {};
        if (codex !== undefined) choice.codex = codex;
        if (claude !== undefined) choice.claude = claude;
        if (exa !== undefined) choice.exa = exa;
        choices.push(choice);
      }
  return choices;
}

/** The crewmates that may search: a Codex one, a Claude one, one on another Pi provider, and Antigravity. */
const CREWMATES: { provider: string; backend: BackendId; own?: WebSearchPlanRow }[] = [
  { provider: "openai-codex", backend: "pi", own: "codex" },
  { provider: "anthropic-claude", backend: "claude", own: "claude" },
  { provider: "xai", backend: "pi" },
  { provider: "google-antigravity", backend: "antigravity" },
];

/** Which plan rows have an account connected on the crewmate's computer. */
const CONNECTED: Record<WebSearchPlanRow, boolean>[] = [
  { codex: false, claude: false },
  { codex: true, claude: false },
  { codex: false, claude: true },
  { codex: true, claude: true },
];

type Answer = "pages" | "none" | "failure" | "limited" | "refused";
const ANSWERS: Answer[] = ["pages", "none", "failure", "limited"];

function outcomeOf(answer: Answer): RowSearchOutcome {
  if (answer === "pages")
    return {
      searched: true,
      sources: [{ title: "BrowserWindow", url: "https://www.electronjs.org/docs", excerpt: "" }],
    };
  if (answer === "none") return { searched: true, sources: [] };
  if (answer === "failure") return { searched: false, sources: [], failure: "the service is down" };
  if (answer === "refused") return { searched: false, sources: [], refused: true };
  return { searched: false, sources: [], limited: true };
}

/** A switch the person turns off while the search runs: after the n-th row is asked, `row` goes off. */
type Turn = { after: number; row: WebSearchRow } | undefined;
const TURNS: Turn[] = [
  undefined,
  ...[1, 2].flatMap((after) => WEB_SEARCH_ROWS.map((row) => ({ after, row }))),
];

describe("no web search reaches a row that is off", () => {
  it("in every choice, crewmate, connection, row answer and mid-search switch", async () => {
    let cases = 0;
    for (const saved of everyChoice())
      for (const crewmate of CREWMATES)
        for (const connected of CONNECTED)
          for (const codex of ANSWERS)
            for (const claude of ANSWERS)
              for (const exa of ANSWERS)
                for (const turn of TURNS)
                  for (const place of PLACES) {
                    const choice: WebSearchChoice = { ...saved };
                    const asked: { row: WebSearchRow; on: boolean }[] = [];
                    const answers: Partial<Record<WebSearchRow, Answer>> = { codex, claude, exa };
                    const row =
                      (id: WebSearchRow) =>
                      async (_caller: WebSearchCaller): Promise<RowSearchOutcome> => {
                        asked.push({ row: id, on: choice[id] !== false });
                        if (turn && asked.length === turn.after) choice[turn.row] = false;
                        return outcomeOf(answers[id] ?? "none");
                      };
                    const service = new WebSearchService({
                      // Beside a crewmate the list is the home's answer, a copy taken when asked.
                      choice: place === "home" ? () => choice : async () => structuredClone(choice),
                      connected: (plan) => connected[plan],
                      rows: { codex: row("codex"), claude: row("claude"), exa: row("exa") },
                      recordUsage: () => {},
                    });
                    await service.search(
                      { taskId: "task-1", ...(crewmate.own ? { own: crewmate.own } : {}) },
                      "electron showInactive",
                    );
                    for (const call of asked)
                      expect(call, JSON.stringify(saved)).toEqual({ ...call, on: true });
                    // Each row is asked at most once per search.
                    expect(new Set(asked.map((call) => call.row)).size).toBe(asked.length);
                    cases += 1;
                  }
    // 27 choices, 4 crewmates, 4 connections, 64 answer sets, 11 switch moments, 2 places.
    expect(cases).toBe(27 * 4 * 4 * 64 * 11 * 2);
  });

  it("serves a crewmate its own provider's search only while that row is on, here or on another computer, until the switch goes off", async () => {
    for (const saved of everyChoice())
      for (const crewmate of CREWMATES)
        for (const connected of CONNECTED)
          for (const here of [true, false]) {
            const choice: WebSearchChoice = { ...saved };
            const service = new HomeWebSearch({
              choice: () => choice,
              connected: (plan) => connected[plan],
              models: () => ({}),
              rows: {
                codex: async () => outcomeOf("pages"),
                claude: async () => outcomeOf("pages"),
                exa: async () => outcomeOf("pages"),
              },
              recordUsage: () => {},
            });
            const binding = (
              crewmate.backend === "pi"
                ? { backend: "pi", accountId: "acct-1", runtime: {} }
                : { backend: crewmate.backend, accountId: "acct-1" }
            ) as SessionBinding;
            const served = crewWebSearch(
              {
                webSearch: service,
                machines: { listsChange: () => true } as never,
              },
              "task-1",
              {
                taskId: "task-1",
                machineId: here ? LOCAL_MACHINE_ID : "device-2",
                cwd: "/work",
                model: { provider: crewmate.provider, id: "a-model" },
              } as never,
              binding,
            );
            const what = JSON.stringify({ saved, crewmate, here });
            const keepsOwn = served.providerSearch !== false;
            if (crewmate.own && keepsOwn) {
              expect(saved[crewmate.own], what).not.toBe(false);
              // A session that keeps its own plan's search, here or there, asks the row before each search.
              expect(typeof served.providerSearch, what).toBe("function");
            }
            // A Codex crewmate's own search always goes through the routed tool, which reads the list at each call.
            if (crewmate.own === "codex") expect(served.providerSearch).toBe(false);
            const gate = served.providerSearch;
            if (typeof gate === "function" && crewmate.own) {
              expect(gate(), what).toBe(true);
              // The session opened; then the person turns its row off; its next search asks and is refused.
              choice[crewmate.own] = false;
              expect(gate(), what).toBe(false);
              // A computer that runs work is told to ask its home before each search.
              if (!here) expect(placedProviderSearch(gate), what).toBe("ask");
            }
            // There the list it asks for is the home's as it stands now.
            if (!here && (served.onWebSearch || served.providerSearch)) {
              expect((await served.webSearchChoice?.())?.choice, what).toEqual(choice);
              if (crewmate.own) {
                choice[crewmate.own] = false;
                expect((await served.webSearchChoice?.())?.choice[crewmate.own], what).toBe(false);
              }
            }
          }
  });
});

/**
 * Part 4 of the same plan adds the services a person adds with a key (Brave
 * Search, Exa with their key), each a row between the plans and Exa Free:
 * the rule now reads "a row that is off" as a row whose switch is off or a
 * service that is not added, at the moment it is asked.
 */
const ADDED: SearchService[][] = [
  [],
  ["brave"],
  ["exa-key"],
  ["brave", "exa-key"],
  ["exa-key", "brave"],
];

/** Codex and Claude as one switch each, on or off; the services and Exa Free on, off or never switched. */
function everyChoiceWithServices(): WebSearchChoice[] {
  const choices: WebSearchChoice[] = [];
  for (const plans of [true, false])
    for (const brave of SWITCHES)
      for (const exaKey of SWITCHES)
        for (const exa of SWITCHES)
          for (const added of ADDED) {
            const choice: WebSearchChoice = { codex: plans, claude: !plans, added: [...added] };
            if (brave !== undefined) choice.brave = brave;
            if (exaKey !== undefined) choice["exa-key"] = exaKey;
            if (exa !== undefined) choice.exa = exa;
            choices.push(choice);
          }
  return choices;
}

/** A change the person makes while the search runs: a switch goes off, or a service is removed. */
type Change = { after: number; row: WebSearchRow; remove?: true } | undefined;
const CHANGES: Change[] = [
  undefined,
  ...[1, 2].flatMap((after) => [
    ...WEB_SEARCH_ROWS.map((row) => ({ after, row })),
    { after, row: "brave" as const, remove: true as const },
    { after, row: "exa-key" as const, remove: true as const },
  ]),
];

/** A service's row is on when it is added and its switch is not off; any other row when its switch is not off. */
function isOn(choice: WebSearchChoice, row: WebSearchRow): boolean {
  if (choice[row] === false) return false;
  return row === "brave" || row === "exa-key" ? (choice.added ?? []).includes(row) : true;
}

describe("no web search reaches a row that is off, with the services a person adds", () => {
  it("in every choice, added services and their order, crewmate, service answer and mid-search change", async () => {
    let cases = 0;
    const SERVICE_ANSWERS: Answer[] = ["pages", "none", "limited", "refused"];
    for (const saved of everyChoiceWithServices())
      for (const crewmate of CREWMATES)
        for (const brave of SERVICE_ANSWERS)
          for (const exaKey of SERVICE_ANSWERS)
            for (const change of CHANGES)
              for (const place of PLACES) {
                const choice: WebSearchChoice = structuredClone(saved);
                const asked: { row: WebSearchRow; on: boolean }[] = [];
                const answers: Record<WebSearchRow, Answer> = {
                  codex: "none",
                  claude: "failure",
                  brave,
                  "exa-key": exaKey,
                  exa: "pages",
                };
                const row =
                  (id: WebSearchRow) =>
                  async (_caller: WebSearchCaller): Promise<RowSearchOutcome> => {
                    asked.push({ row: id, on: isOn(choice, id) });
                    if (change && asked.length === change.after) {
                      if (change.remove) {
                        // Removing a service forgets its switch too, as the settings store does.
                        choice.added = (choice.added ?? []).filter((each) => each !== change.row);
                        delete choice[change.row];
                      } else choice[change.row] = false;
                    }
                    return outcomeOf(answers[id]);
                  };
                const service = new WebSearchService({
                  choice: place === "home" ? () => choice : async () => structuredClone(choice),
                  connected: () => true,
                  rows: {
                    codex: row("codex"),
                    claude: row("claude"),
                    brave: row("brave"),
                    "exa-key": row("exa-key"),
                    exa: row("exa"),
                  },
                  recordUsage: () => {},
                });
                await service.search(
                  { taskId: "task-1", ...(crewmate.own ? { own: crewmate.own } : {}) },
                  "electron showInactive",
                );
                for (const call of asked)
                  expect(call, JSON.stringify({ saved, change })).toEqual({ ...call, on: true });
                expect(new Set(asked.map((call) => call.row)).size).toBe(asked.length);
                cases += 1;
              }
    // 270 choices, 4 crewmates, 16 service answer pairs, 15 changes, 2 places.
    expect(cases).toBe(270 * 4 * 16 * 15 * 2);
  });

  it("sends a search a computer that runs work asks for only while its service is added and on at the home", async () => {
    let cases = 0;
    for (const saved of everyChoiceWithServices())
      for (const asked of ["brave", "exa-key"] as const) {
        const sent: SearchService[] = [];
        const service = new HomeWebSearch({
          choice: () => saved,
          connected: () => true,
          models: () => ({}),
          rows: {
            codex: async () => outcomeOf("pages"),
            claude: async () => outcomeOf("pages"),
            brave: async () => {
              sent.push("brave");
              return outcomeOf("pages");
            },
            "exa-key": async () => {
              sent.push("exa-key");
              return outcomeOf("pages");
            },
            exa: async () => outcomeOf("pages"),
          },
          recordUsage: () => {},
        });
        await service.searchService("task-1", asked, "electron showInactive");
        expect(sent, JSON.stringify({ saved, asked })).toEqual(isOn(saved, asked) ? [asked] : []);
        cases += 1;
      }
    expect(cases).toBe(270 * 2);
  });
});

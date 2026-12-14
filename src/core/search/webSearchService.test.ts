import type { WebSearchChoice, WebSearchRow } from "@shared/webSearch";
import { describe, expect, it } from "vitest";
import { type RowSearchOutcome, WebSearchService } from "./webSearchService";

/**
 * INF-10079's approved plan, part 3: a crewmate searches with its own
 * provider's row when that row is on, otherwise with the first row on in the
 * list; results come back between reader-data marks naming the row; a
 * rate-limited Exa Free reads as limited for now, never the browser; and a
 * search is counted on the account it ran on.
 */

const PAGE = {
  title: "BrowserWindow | Electron",
  url: "https://www.electronjs.org/docs/latest/api/browser-window",
  excerpt: "Shows the window but doesn't focus on it.",
};

function service(
  choice: WebSearchChoice,
  answers: Partial<Record<WebSearchRow, RowSearchOutcome>>,
  connected = { codex: true, claude: true },
) {
  const asked: WebSearchRow[] = [];
  const booked: unknown[] = [];
  const row = (id: WebSearchRow) => async () => {
    asked.push(id);
    return answers[id] ?? { searched: true, sources: [] };
  };
  const search = new WebSearchService({
    choice: () => choice,
    connected: (plan) => connected[plan],
    rows: { codex: row("codex"), claude: row("claude"), exa: row("exa") },
    recordUsage: (input) => booked.push(input),
    now: () => 0,
  });
  return { search, asked, booked };
}

describe("the routed web search", () => {
  it("asks a Codex crewmate's own row first and names it in the answer", async () => {
    const { search, asked } = service(
      {},
      { codex: { searched: true, sources: [PAGE] } },
      { codex: false, claude: true },
    );
    const answer = await search.search({ taskId: "task-1", own: "codex" }, "electron showInactive");
    expect(asked).toEqual(["codex"]);
    expect(answer.text).toMatch(/^web_search "electron showInactive" with Codex: 1 page\./);
    expect(answer.text).toContain(PAGE.url);
    expect(answer.text).toContain("[[reader-data fence=");
    expect(answer.source).toBe("codex");
  });

  it("goes to the first row on in the list for a crewmate on another provider", async () => {
    const { search, asked } = service(
      { codex: false },
      { claude: { searched: true, sources: [PAGE] } },
    );
    const answer = await search.search({ taskId: "task-1" }, "electron showInactive");
    expect(asked).toEqual(["claude"]);
    expect(answer.text).toMatch(/with Claude: 1 page/);
  });

  it("says Exa Free is limited for now and points away from the browser", async () => {
    const { search, asked } = service(
      { codex: false, claude: false },
      { exa: { searched: false, sources: [], limited: true } },
    );
    const answer = await search.search({ taskId: "task-1" }, "electron showInactive");
    expect(asked).toEqual(["exa"]);
    expect(answer.isError).toBe(true);
    expect(answer.text).toBe(
      'web_search "electron showInactive" found nothing: Exa Free is limited for now. Try again in a while, or use addresses you know; never open a browser to search.',
    );
  });

  it("sends nothing when every row is off", async () => {
    const { search, asked } = service({ codex: false, claude: false, exa: false }, {});
    const answer = await search.search({ taskId: "task-1" }, "electron showInactive");
    expect(asked).toEqual([]);
    expect(answer.text).toContain("sent nothing");
    expect(answer.text).toContain("Settings > Intelligence > Web search");
  });

  it("counts a search on the account it ran on", async () => {
    const usage = { input: 1200, output: 80 };
    const { search, booked } = service(
      {},
      {
        codex: {
          searched: true,
          sources: [PAGE],
          usage,
          accountId: "acct-codex-2",
          model: { provider: "openai-codex", id: "gpt-6.1-sol" },
        },
      },
    );
    await search.search({ taskId: "task-1" }, "electron showInactive");
    expect(booked).toEqual([
      {
        taskId: "task-1",
        accountId: "acct-codex-2",
        model: { provider: "openai-codex", id: "gpt-6.1-sol" },
        usage,
      },
    ]);
  });
});

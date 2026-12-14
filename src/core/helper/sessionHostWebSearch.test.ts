import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { placed, sessionHostHooks } from "../../../tests/helpers/sessionHostWorld";

/**
 * The captain's answer on INF-10175's review (search-beside): on a computer
 * that runs work, a crewmate's `web_search` runs there, beside it, and asks
 * the home only which rows are on, just before each search; a query never
 * travels to the home, and a row that is off is never asked
 * (docs/web-search.md, "Where it runs"). Exa Free is a stand-in on this
 * computer answering as Exa's public search does.
 */

sessionHostHooks();

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

async function exaStandIn() {
  const bodies: string[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      bodies.push(body);
      const result = {
        content: [
          {
            type: "text",
            text: "Title: BrowserWindow | Electron\nURL: https://www.electronjs.org/docs/latest/api/browser-window\nHighlights:\nShows the window but doesn't focus on it.\n",
          },
        ],
      };
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.end(
        `event: message\ndata: ${JSON.stringify({ result, jsonrpc: "2.0", id: 1 })}\n\n`,
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  stops.push(() => new Promise((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/mcp?tools=web_search_exa`, bodies };
}

async function searchThere(choice: Record<string, boolean>) {
  const exa = await exaStandIn();
  const at = await placed({
    webSearch: { accounts: async () => [], claudeLoginHere: "claude", exaUrl: exa.url },
  });
  at.home.answer("inf:work:web-search-choice", { choice, models: {} });
  at.spec.tools = [...at.spec.tools, "web_search"];
  await at.open();
  const tool = at.opened[0]?.tools?.find((served) => served.name === "web_search");
  expect(tool).toBeDefined();
  const output = await tool?.run({ query: "electron showInactive" });
  const text = typeof output === "string" ? output : (output as { text: string }).text;
  return { text, exa, asked: at.home.effects.map((effect) => effect.channel) };
}

describe("a crewmate's web search on a computer that runs work", () => {
  it("runs there and asks the home only the list", async () => {
    const { text, exa, asked } = await searchThere({});
    expect(text).toMatch(/^web_search "electron showInactive" with Exa Free: 1 page\./);
    expect(exa.bodies).toHaveLength(1);
    expect(JSON.parse(exa.bodies[0] ?? "{}").params.arguments.query).toBe("electron showInactive");
    // Once before the search and once before Exa Free, the one row this computer can ask.
    const searchAsks = asked.filter((channel) => channel.startsWith("inf:work:web-search"));
    expect(searchAsks).toEqual(["inf:work:web-search-choice", "inf:work:web-search-choice"]);
  });

  it("sends nothing when the home has the row off", async () => {
    const { text, exa } = await searchThere({ exa: false });
    expect(text).toMatch(/^web_search "electron showInactive" sent nothing/);
    expect(exa.bodies).toEqual([]);
  });
});

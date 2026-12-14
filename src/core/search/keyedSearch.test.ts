import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { keyedSearch, keyedServiceUrl } from "./keyedSearch";

/**
 * INF-10079's approved plan, part 4: Brave Search and Exa with the person's
 * own key, each with its request, errors and limit answers typed per
 * service. The stand-ins are local HTTP servers answering in the shapes each
 * service's API documents (Brave's Web Search API, Exa's `/search`).
 */

type Seen = {
  method: string | undefined;
  url: string | undefined;
  headers: IncomingMessage["headers"];
  body: string;
};

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (stops.length) await stops.pop()?.();
});

async function standIn(status: number, answer: unknown, path: string) {
  const seen: Seen[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      seen.push({ method: request.method, url: request.url, headers: request.headers, body });
      response.statusCode = status;
      response.setHeader("content-type", "application/json");
      response.end(typeof answer === "string" ? answer : JSON.stringify(answer));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  stops.push(() => new Promise((resolve) => server.close(() => resolve())));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, seen };
}

const BRAVE_PATH = "/res/v1/web/search";
const EXA_PATH = "/search";
const KEY = "BSA-invented-key-for-tests";

/** Brave's documented answer: pages under `web.results`, the query's words in `<strong>`. */
const BRAVE_PAGES = {
  type: "search",
  query: { original: "electron showInactive" },
  web: {
    type: "search",
    results: [
      {
        title: "BrowserWindow | Electron",
        url: "https://www.electronjs.org/docs/latest/api/browser-window",
        description:
          "<strong>win.showInactive</strong>() Shows the window but doesn&#x27;t focus on it.",
        language: "en",
      },
      { title: "Not a page", url: "javascript:alert(1)", description: "" },
    ],
  },
};

const braveError = (status: number, code: string) => ({
  type: "ErrorResponse",
  error: { id: "invented-error-id", status, code, detail: "Invented detail.", meta: {} },
  time: 1_765_000_000,
});

/** Exa's documented answer: pages under `results`, each with its highlights. */
const EXA_PAGES = {
  requestId: "invented-request",
  results: [
    {
      id: "https://www.electronjs.org/docs/latest/api/browser-window",
      title: "BrowserWindow | Electron",
      url: "https://www.electronjs.org/docs/latest/api/browser-window",
      publishedDate: "2025-01-14T00:00:00.000Z",
      author: null,
      highlights: ["#### `win.showInactive()`", "Shows the window but doesn't focus on it."],
      highlightScores: [0.41, 0.38],
    },
  ],
  costDollars: { total: 0.005 },
};

const PAGE = {
  title: "BrowserWindow | Electron",
  url: "https://www.electronjs.org/docs/latest/api/browser-window",
};

describe("Brave Search with the person's key", () => {
  it("sends the query and the key in its own header, and reads the pages as plain text", async () => {
    const brave = await standIn(200, BRAVE_PAGES, BRAVE_PATH);
    const outcome = await keyedSearch("brave", {
      url: brave.url,
      query: "electron showInactive",
      key: KEY,
    });
    expect(outcome).toEqual({
      searched: true,
      sources: [
        { ...PAGE, excerpt: "win.showInactive() Shows the window but doesn't focus on it." },
      ],
    });
    const [request] = brave.seen;
    expect(request?.method).toBe("GET");
    expect(request?.headers["x-subscription-token"]).toBe(KEY);
    const sent = new URL(request?.url ?? "", "http://127.0.0.1");
    expect(sent.pathname).toBe(BRAVE_PATH);
    expect(Object.fromEntries(sent.searchParams)).toEqual({
      q: "electron showInactive",
      count: "5",
    });
  });

  it("reads an invalid key or one with no plan as refused, and a rate limit, quota or spent credit as limited", async () => {
    const answers: [number, string, string][] = [
      [422, "SUBSCRIPTION_TOKEN_INVALID", "refused"],
      [404, "SUBSCRIPTION_NOT_FOUND", "refused"],
      [429, "RATE_LIMITED", "limited"],
      [429, "QUOTA_LIMITED", "limited"],
      [402, "CREDIT_EXHAUSTED", "limited"],
      [402, "USAGE_LIMIT_EXCEEDED", "limited"],
    ];
    for (const [status, code, reads] of answers) {
      const brave = await standIn(status, braveError(status, code), BRAVE_PATH);
      const outcome = await keyedSearch("brave", { url: brave.url, query: "electron", key: KEY });
      expect(outcome, code).toEqual({ searched: false, sources: [], [reads]: true });
    }
  });

  it("says only the status of another error, never the service's own words", async () => {
    const brave = await standIn(500, braveError(500, "INTERNAL_ERROR"), BRAVE_PATH);
    expect(await keyedSearch("brave", { url: brave.url, query: "electron", key: KEY })).toEqual({
      searched: false,
      sources: [],
      failure: "Brave Search answered 500",
    });
  });
});

describe("Exa with the person's key", () => {
  it("posts the query, the count and a highlights ask with the key in its own header", async () => {
    const exa = await standIn(200, EXA_PAGES, EXA_PATH);
    const outcome = await keyedSearch("exa-key", {
      url: exa.url,
      query: "electron showInactive",
      key: KEY,
    });
    expect(outcome).toEqual({
      searched: true,
      sources: [
        { ...PAGE, excerpt: "#### `win.showInactive()` Shows the window but doesn't focus on it." },
      ],
    });
    const [request] = exa.seen;
    expect(request?.method).toBe("POST");
    expect(request?.url).toBe(EXA_PATH);
    expect(request?.headers["x-api-key"]).toBe(KEY);
    expect(JSON.parse(request?.body ?? "")).toEqual({
      query: "electron showInactive",
      numResults: 5,
      contents: { highlights: true },
    });
  });

  it("reads an invalid or unpermitted key as refused, and spent credit or a rate limit as limited", async () => {
    const answers: [number, string][] = [
      [401, "refused"],
      [403, "refused"],
      [402, "limited"],
      [429, "limited"],
    ];
    for (const [status, reads] of answers) {
      const exa = await standIn(
        status,
        { requestId: "invented", error: "Invented error." },
        EXA_PATH,
      );
      const outcome = await keyedSearch("exa-key", { url: exa.url, query: "electron", key: KEY });
      expect(outcome, String(status)).toEqual({ searched: false, sources: [], [reads]: true });
    }
  });
});

describe("either service", () => {
  it("says a service that cannot be reached failed, without the address that carries the query", async () => {
    const closed = await standIn(200, {}, BRAVE_PATH);
    await stops.pop()?.();
    const outcome = await keyedSearch("brave", {
      url: closed.url,
      query: "a private query",
      key: KEY,
    });
    expect(outcome.searched).toBe(false);
    expect(outcome.failure).toMatch(/^the service could not be reached/);
    expect(outcome.failure).not.toContain("private");
  });

  it("asks a local stand-in only in an unpackaged run, and only one on this computer", () => {
    const env = {
      INFINITARY_BRAVE_SEARCH_URL: "http://127.0.0.1:4100/res/v1/web/search",
      INFINITARY_EXA_SEARCH_URL: "https://stand-in.example/search",
    };
    expect(keyedServiceUrl("brave", false, env)).toBe("http://127.0.0.1:4100/res/v1/web/search");
    expect(keyedServiceUrl("brave", true, env)).toBe(
      "https://api.search.brave.com/res/v1/web/search",
    );
    expect(keyedServiceUrl("exa-key", false, env)).toBe("https://api.exa.ai/search");
  });
});

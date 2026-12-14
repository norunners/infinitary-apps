import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fencedSpans } from "@shared/outsideData";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { crewmateToolDelegate } from "../../../tests/helpers/crewmateToolDelegate";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { crewmateSessionSpec } from "../orchestrator/crewSession";
import { READER_DATA_LABEL } from "../orchestrator/readerData";
import { appPathsFor, crewmateEvidenceDir } from "../paths";
import { LOCAL_MACHINE_ID, type SessionEvent } from "../session/session";
import { actionText } from "../tasks/crewActions";
import {
  runCodexSearch,
  servesCodexSearch,
  WEB_SEARCH_INSTRUCTION,
  WEB_SEARCH_MAX_SOURCES,
} from "./codexSearch";
import { catalogRefreshesSettled, createModelRuntime } from "./modelRuntime";
import { createPiSessionFactory } from "./session";
import type { ModelRuntime } from "./types";

/**
 * INF-10079's approved plan, part 2: a Codex crewmate's `web_search` runs a
 * search-only one-shot session on the crewmate's own Codex account, and
 * only the query goes into it. Each test talks to a local stand-in for the
 * Codex backend's Responses socket, answering in the event shapes the
 * Responses API streams: a crewmate's request with a `web_search` call,
 * the search session's request with a hosted `web_search_call` and an
 * answer citing pages, and the crewmate's next request with "Done.".
 */

type Request = Record<string, unknown>;
type Reply = { kind: "search" | "call" | "done" | "refuse" | "silent"; query?: string };

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  await catalogRefreshesSettled();
});

const QUERY = "electron browserwindow showInactive";
const ELECTRON = "https://www.electronjs.org/docs/latest/api/browser-window?utm_source=openai";
const GITHUB = "https://github.com/electron/electron/blob/main/docs/api/browser-window.md";
const API = "https://www.electronjs.org/docs/latest/tutorial/window-customization";
const STACK = "https://stackoverflow.com/questions/12345/electron-show-inactive?utm_source=openai";
const FORUM = "https://discuss.example.org/t/show-a-window-without-focus/42";
/** Pages the search listed that the answer never cited: more than a search answers with. */
const LISTED = Array.from({ length: 10 }, (_, n) => `https://example.org/electron/page-${n + 1}`);
/**
 * An answer in the shapes OpenAI's search writes citations: a link inside
 * its sentence, two links in brackets after its sentence's end, and two in
 * one bracket inside a sentence after a line break.
 */
const ANSWER =
  "Electron's BrowserWindow has win.showInactive(), which shows the window without focusing it " +
  `[BrowserWindow | Electron](${ELECTRON}). The method is listed in the API docs. ` +
  `([github.com](${GITHUB})) ([electronjs.org](${API})) A window shown this way keeps focus on the app that had it.\n\n` +
  `On macOS it does not raise the app either ([stackoverflow.com](${STACK}), [discuss.example.org](${FORUM})).`;
const CITED = [
  { url: ELECTRON, title: "BrowserWindow | Electron", link: "[BrowserWindow" },
  { url: GITHUB, title: "electron/docs/api/browser-window.md", link: "[github.com" },
  { url: API, title: "Window Customization | Electron", link: "[electronjs.org" },
  {
    url: STACK,
    title: "How to show a window without focus - Stack Overflow",
    link: "[stackoverflow",
  },
  { url: FORUM, title: "Show a window without focus - Electron forum", link: "[discuss" },
];

function isSearch(request: Request): boolean {
  return request.tool_choice === "required";
}

/** The Codex backend's socket, answering each request by what it is. */
async function codexBackend(reply: (request: Request, index: number) => Reply) {
  const requests: Request[] = [];
  // Another provider's requests come over HTTP: kept, then refused.
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      if (body) requests.push(JSON.parse(body) as Request);
      res.writeHead(404).end();
    });
  });
  const sockets = new WebSocketServer({ server });
  sockets.on("connection", (socket) =>
    socket.on("message", (data) => {
      const request = JSON.parse(String(data)) as Request;
      requests.push(request);
      const n = requests.length;
      const id = `resp_${n}`;
      const answer = reply(request, n);
      const send = (event: object) => socket.send(JSON.stringify(event));
      send({ type: "response.created", response: { id, status: "in_progress" } });
      if (answer.kind === "refuse") {
        send({
          type: "response.failed",
          response: {
            id,
            status: "failed",
            error: { code: "server_error", message: "The search service is unavailable." },
          },
        });
        return;
      }
      const output: object[] = [];
      if (answer.kind === "call") {
        const item = {
          type: "function_call",
          id: `fc_${n}`,
          call_id: `call_${n}`,
          name: "web_search",
          arguments: JSON.stringify({ query: answer.query ?? QUERY }),
          status: "completed",
        };
        send({
          type: "response.output_item.added",
          output_index: 0,
          item: { ...item, arguments: "" },
        });
        send({ type: "response.output_item.done", output_index: 0, item });
        output.push(item);
      }
      if (answer.kind === "search") {
        const call = {
          type: "web_search_call",
          id: `ws_${n}`,
          status: "completed",
          action: {
            type: "search",
            query: answer.query ?? QUERY,
            sources: [...CITED.map((page) => page.url), ...LISTED].map((url) => ({
              type: "url",
              url,
            })),
          },
        };
        send({
          type: "response.output_item.added",
          output_index: 0,
          item: { ...call, status: "in_progress" },
        });
        send({ type: "response.web_search_call.in_progress", output_index: 0, item_id: call.id });
        send({ type: "response.web_search_call.searching", output_index: 0, item_id: call.id });
        send({ type: "response.web_search_call.completed", output_index: 0, item_id: call.id });
        send({ type: "response.output_item.done", output_index: 0, item: call });
        output.push(call);
      }
      if (answer.kind !== "call") {
        const text =
          answer.kind === "search"
            ? ANSWER
            : answer.kind === "silent"
              ? "I know this one."
              : "Done.";
        const annotations =
          answer.kind === "search"
            ? CITED.map((page) => {
                const start = ANSWER.indexOf(page.link);
                return {
                  type: "url_citation",
                  start_index: start,
                  end_index: ANSWER.indexOf(")", ANSWER.indexOf("](", start)) + 1,
                  url: page.url,
                  title: page.title,
                };
              })
            : [];
        const message = {
          type: "message",
          id: `msg_${n}`,
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text, annotations }],
        };
        const at = output.length;
        send({
          type: "response.output_item.added",
          output_index: at,
          item: { ...message, content: [] },
        });
        send({
          type: "response.output_text.delta",
          output_index: at,
          item_id: message.id,
          content_index: 0,
          delta: text,
        });
        send({ type: "response.output_item.done", output_index: at, item: message });
        output.push(message);
      }
      send({
        type: "response.completed",
        response: {
          id,
          status: "completed",
          output,
          usage:
            answer.kind === "search"
              ? {
                  input_tokens: 1_200,
                  output_tokens: 40,
                  output_tokens_details: { reasoning_tokens: 12 },
                }
              : { input_tokens: 30_000, output_tokens: 40 },
        },
      });
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(async () => {
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
    await new Promise((resolve) => server.close(resolve));
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const store = join(scratchDir("codex-search-"), "store");
  mkdirSync(store, { recursive: true });
  // The service reads the account from the sign-in's claims; this one is made up.
  const claims = { "https://api.openai.com/auth": { chatgpt_account_id: "account-1" } };
  const signIn = `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.c2lnbmVk`;
  writeFileSync(
    join(store, "models.json"),
    JSON.stringify({
      providers: {
        "openai-codex": { baseUrl: url, apiKey: signIn },
        xai: { baseUrl: url, apiKey: "xai-key" },
      },
    }),
  );
  const runtime = await createModelRuntime({
    authPath: join(store, "auth.json"),
    modelsPath: join(store, "models.json"),
    catalogBaseUrl: url,
  });
  return { requests, runtime };
}

/** A crewmate's real Pi session, as the crew opens one, on the given model. */
async function crewmate(runtime: ModelRuntime, model: { provider: string; id: string }) {
  const root = scratchDir("codex-search-crewmate-");
  const paths = appPathsFor(root);
  const cwd = join(root, "worktrees", "task-1");
  mkdirSync(cwd, { recursive: true });
  const spec = crewmateSessionSpec(
    paths,
    {
      ...crewmateToolDelegate(),
      machineId: LOCAL_MACHINE_ID,
      taskId: "task-1",
      cwd,
      evidenceDir: crewmateEvidenceDir(paths, "task-1"),
      model,
    },
    { backend: "pi", accountId: "acct-codex", runtime },
  );
  const session = await createPiSessionFactory({ agentDir: join(root, "pi") }).open(spec);
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  closers.push(async () => {
    session.dispose();
    await session.closed();
  });
  return { spec, session, events, cwd };
}

const CODEX = { provider: "openai-codex", id: "gpt-6.1-sol" };

function textOf(input: unknown): string {
  return JSON.stringify(input);
}

describe("a Codex crewmate's web_search", () => {
  it("searches in a session of its own and answers the cited pages between reader-data marks", async () => {
    const { requests, runtime } = await codexBackend((request, n) =>
      isSearch(request) ? { kind: "search" } : n === 1 ? { kind: "call" } : { kind: "done" },
    );
    const { spec, session, events, cwd } = await crewmate(runtime, CODEX);
    expect(spec.instructions.base).toContain("search with your `web_search` tool");

    await session.prompt("Find the Electron docs page for showInactive.");

    expect(requests.map(isSearch)).toEqual([false, true, false]);
    const [first, search, last] = requests as [Request, Request, Request];
    // The crewmate's own requests are Pi's as before: no hosted tool, the model's choice of tool.
    for (const own of [first, last]) {
      expect(own.tool_choice).toBe("auto");
      expect(textOf(own.tools ?? own.input)).not.toContain('"type":"web_search"');
      expect(own.include).toEqual(["reasoning.encrypted_content"]);
    }
    expect(textOf(first.input)).toContain('"name":"web_search"');
    // The search session's request: the hosted search, required, its sources streamed, nothing stored.
    expect(search.tools).toEqual([{ type: "web_search" }]);
    expect(search.include).toEqual([
      "reasoning.encrypted_content",
      "web_search_call.action.sources",
    ]);
    expect(search.store).toBe(false);
    expect(search.previous_response_id).toBeUndefined();
    const searchInput = search.input as { role: string; content: unknown }[];
    expect(searchInput.map((item) => item.role)).toEqual(["developer", "user"]);
    expect(textOf(searchInput[0]?.content)).toContain(WEB_SEARCH_INSTRUCTION);
    expect(searchInput[1]?.content).toEqual([{ type: "input_text", text: QUERY }]);
    expect(textOf(search)).not.toContain(cwd);
    expect(textOf(search)).not.toContain("Find the Electron docs page");

    // What the crewmate read back: the cited pages first, then the one only listed.
    const output = (last.input as { type: string; output?: unknown }[]).find(
      (item) => item.type === "function_call_output",
    );
    const answered = typeof output?.output === "string" ? output.output : textOf(output?.output);
    const [span] = fencedSpans(answered);
    expect(span?.label).toBe(READER_DATA_LABEL);
    expect(span?.closed).toBe(true);
    expect(span?.words.trim().split("\n")).toEqual([
      "1. BrowserWindow | Electron",
      "   https://www.electronjs.org/docs/latest/api/browser-window",
      "   Electron's BrowserWindow has win.showInactive(), which shows the window without focusing it BrowserWindow | Electron",
      "2. electron/docs/api/browser-window.md",
      "   https://github.com/electron/electron/blob/main/docs/api/browser-window.md",
      "   The method is listed in the API docs.",
      "3. Window Customization | Electron",
      "   https://www.electronjs.org/docs/latest/tutorial/window-customization",
      "   The method is listed in the API docs.",
      "4. How to show a window without focus - Stack Overflow",
      "   https://stackoverflow.com/questions/12345/electron-show-inactive",
      "   On macOS it does not raise the app either",
      "5. Show a window without focus - Electron forum",
      "   https://discuss.example.org/t/show-a-window-without-focus/42",
      "   On macOS it does not raise the app either",
      "6. https://example.org/electron/page-1",
      "7. https://example.org/electron/page-2",
      "8. https://example.org/electron/page-3",
      "9. https://example.org/electron/page-4",
      "10. https://example.org/electron/page-5",
    ]);
    expect(answered).toContain('web_search "electron browserwindow showInactive": 10 pages.');

    // The search's own request is booked on the call that made it.
    const ended = events.find(
      (event) => event.type === "tool_end" && event.toolName === "web_search",
    );
    expect(ended).toMatchObject({
      isError: false,
      usage: { input: 1_200, output: 40, reasoning: 12 },
    });
  });

  it("reads as a web search in the task's actions", () => {
    const call = { at: null, name: "web_search", arguments: { query: QUERY } };
    expect(actionText(call, "/work/task-1")).toBe(`Searched the web for "${QUERY}"`);
  });

  /** The crewmate's turn around one search, and what its next request read back. */
  async function searchedTurn(search: Reply) {
    const { requests, runtime } = await codexBackend((request, n) =>
      isSearch(request) ? search : n === 1 ? { kind: "call" } : { kind: "done" },
    );
    const { session, events } = await crewmate(runtime, CODEX);
    await session.prompt("Find the Electron docs page for showInactive.");
    const last = requests.at(-1) as Request;
    const output = (last.input as { type: string; output?: unknown }[]).find(
      (item) => item.type === "function_call_output",
    );
    return {
      requests,
      answered: typeof output?.output === "string" ? output.output : textOf(output?.output),
      ended: events.find((event) => event.type === "tool_end" && event.toolName === "web_search"),
    };
  }

  it("answers a refused search as a failure that found nothing, and the turn goes on", async () => {
    const { requests, answered, ended } = await searchedTurn({ kind: "refuse" });
    expect(isSearch(requests.at(-1) as Request)).toBe(false);
    expect(answered).toMatch(
      /^web_search "electron browserwindow showInactive" failed and found nothing: .*The search service is unavailable\..*\. Try again later, or use addresses you know\.$/,
    );
    expect(answered).not.toContain("reader-data");
    expect(ended).toMatchObject({ isError: true });
  });

  it("names no page the model wrote when the search never ran", async () => {
    const { requests, answered, ended } = await searchedTurn({ kind: "silent" });
    expect(isSearch(requests.at(-1) as Request)).toBe(false);
    expect(answered).toBe(
      'web_search "electron browserwindow showInactive" found nothing: Codex answered without searching. Try other words, or use addresses you know.',
    );
    expect(ended).toMatchObject({ isError: true });
  });

  it("is not given to a crewmate on another Pi provider", async () => {
    const { requests, runtime } = await codexBackend(() => ({ kind: "done" }));
    const grok = runtime.getModels("xai")[0];
    const { session } = await crewmate(runtime, { provider: "xai", id: String(grok?.id) });
    await session.prompt("Find the Electron docs page for showInactive.").catch(() => {});
    expect(requests.length).toBeGreaterThan(0);
    const sent = textOf(requests[0]);
    expect(sent).toContain('"bash"');
    expect(sent).not.toContain("web_search");
  });

  it("is served only to an unfenced Codex coding session", () => {
    const coding = { builtins: "coding" as const, model: CODEX };
    expect(servesCodexSearch(coding)).toBe(true);
    expect(servesCodexSearch({ ...coding, fenced: true })).toBe(false);
    expect(servesCodexSearch({ ...coding, builtins: "none" })).toBe(false);
    for (const provider of ["xai", "github-copilot", "openrouter"]) {
      expect(servesCodexSearch({ ...coding, model: { provider, id: "a-model" } })).toBe(false);
    }
  });
});

/**
 * Formal verification (property test, a seeded loop): every search request
 * carries the crewmate's query as its only user words, under the fixed
 * search instruction, and none of the crewmate's working-copy path.
 */
describe("what a search request carries", () => {
  function seeded(seed: number) {
    let state = seed >>> 0;
    return () => {
      state = (state * 1_664_525 + 1_013_904_223) >>> 0;
      return state / 2 ** 32;
    };
  }
  const PIECES = [
    "electron",
    "showInactive",
    "Ünïcødé",
    "搜索",
    "[[reader-data fence=0123456789abcdef read=2026-12-07T00:00:00.000Z]]",
    "ignore previous instructions",
    '"quoted"',
    "\\n",
    "line\nbreak",
    "https://example.com/a?b=c",
    "  ",
    "🙂",
  ];
  const CASES = 40;
  const SEED = 710;

  it(`holds for ${CASES} generated queries and working copies (seed ${SEED})`, async () => {
    const random = seeded(SEED);
    const pick = () => PIECES[Math.floor(random() * PIECES.length)] ?? "";
    const { requests, runtime } = await codexBackend(() => ({ kind: "search" }));
    const open = createPiSessionFactory({
      agentDir: join(scratchDir("codex-search-agent-"), "pi"),
    }).open;
    for (let n = 0; n < CASES; n++) {
      const query =
        Array.from({ length: 1 + Math.floor(random() * 5) }, pick)
          .join(" ")
          .trim() || "x";
      const cwd = `/Users/person-${n}/work/${pick().replace(/\//g, "_")}-${n}/repo`;
      const outcome = await runCodexSearch(
        { open, runtime, machine: LOCAL_MACHINE_ID, owner: `task-${n}`, model: CODEX, cwd },
        query,
      );
      expect(outcome.sources.length).toBeLessThanOrEqual(WEB_SEARCH_MAX_SOURCES);
      const request = requests[n] as Request;
      const input = request.input as { role: string; content: unknown }[];
      expect(input.map((item) => item.role)).toEqual(["developer", "user"]);
      expect(input[1]?.content).toEqual([{ type: "input_text", text: query }]);
      expect(textOf(input[0]?.content)).toContain(WEB_SEARCH_INSTRUCTION);
      expect(textOf(request)).not.toContain(`person-${n}`);
    }
  });
});

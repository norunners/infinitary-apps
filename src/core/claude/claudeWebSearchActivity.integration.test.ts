import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { sdkBundledClaudeClient, writeMockClaudeClient } from "../../../tests/e2e/mockClaudeClient";
import {
  answerText,
  beginAnthropicStream,
  finishAnthropicStream,
  type StubApi,
  type StubRequest,
  startStubApi,
  writeAnthropicEvent,
  writeAnthropicToolUse,
} from "../../../tests/helpers/anthropicDialect";
import { crewmateToolDelegate } from "../../../tests/helpers/crewmateToolDelegate";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { crewmateSessionSpec } from "../orchestrator/crewSession";
import { appPathsFor, crewmateSessionsDir } from "../paths";
import { LOCAL_MACHINE_ID } from "../session/session";
import { SessionRecordStore } from "../storage/sessionRecordStore";
import type { TaskRecord } from "../storage/taskRecords";
import { CrewActions } from "../tasks/crewActions";
import { resolveClaudeExecutable } from "./claudeCli";
import { CLAUDE_WEB_SEARCH_TOOL } from "./claudeClientTools";
import { CLAUDE_MODEL_PROVIDER } from "./claudeQueryCore";
import { resetStoreLeasesForTest } from "./claudeStoreLease";
import { createClaudeSessionFactory } from "./session";

/**
 * INF-10175's goal: a task's activity lines name the source a web search
 * went to. A Claude crewmate's own WebSearch names Claude only once Claude
 * answers it; one the Web search list's switch refused (`claudeWebSearchGate`)
 * sent nothing, so its line names no source. Run on the client the product
 * would run (the installed one, else the SDK's own), boxed
 * (`tests/e2e/mockClaudeClient.ts` turn mode) against a local stub API, and
 * read back from the session record the app keeps, as the task's activity
 * reads it.
 */

// One client start and three answers, as claudeToolNames.integration.test.ts measured.
vi.setConfig({ testTimeout: 15_000 });

const MODEL = "claude-haiku-4-5";
const QUERY = "electron showInactive";
const ELECTRON = "https://www.electronjs.org/docs/latest/api/browser-window";

let api: StubApi;

beforeAll(async () => {
  api = await startStubApi();
});

afterAll(async () => {
  await api.close();
});

const stores: SessionRecordStore[] = [];

afterEach(async () => {
  resetStoreLeasesForTest();
  await Promise.all(stores.splice(0).map((store) => store.flushed()));
});

/** The client's own WebSearch request: one server search tool, which Anthropic runs. */
const isClientSearch = (request: StubRequest) =>
  (request.body.tools ?? []).some((tool) =>
    String((tool as { type?: string }).type ?? "").startsWith("web_search"),
  );

/** One page, as Anthropic's server search answers the client's WebSearch request. */
function answerSearch(request: StubRequest, res: ServerResponse): void {
  beginAnthropicStream(res, 42, request.n);
  writeAnthropicEvent(res, "content_block_start", {
    type: "content_block_start",
    index: 0,
    content_block: { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: {} },
  });
  writeAnthropicEvent(res, "content_block_delta", {
    type: "content_block_delta",
    index: 0,
    delta: { type: "input_json_delta", partial_json: JSON.stringify({ query: QUERY }) },
  });
  writeAnthropicEvent(res, "content_block_stop", { type: "content_block_stop", index: 0 });
  writeAnthropicEvent(res, "content_block_start", {
    type: "content_block_start",
    index: 1,
    content_block: {
      type: "web_search_tool_result",
      tool_use_id: "srvtoolu_1",
      content: [
        {
          type: "web_search_result",
          title: "BrowserWindow | Electron",
          url: ELECTRON,
          encrypted_content: "e2e",
          page_age: null,
        },
      ],
    },
  });
  writeAnthropicEvent(res, "content_block_stop", { type: "content_block_stop", index: 1 });
  finishAnthropicStream(res, "end_turn", 7);
}

/** The model's side: search once with WebSearch, then end the turn. */
function searchesOnce(callId: string): void {
  let asked = false;
  api.answer((request: StubRequest, res: ServerResponse) => {
    if (isClientSearch(request)) return answerSearch(request, res);
    if (!asked) {
      asked = true;
      beginAnthropicStream(res, 42, request.n);
      writeAnthropicToolUse(res, 0, {
        id: callId,
        name: CLAUDE_WEB_SEARCH_TOOL,
        args: { query: QUERY },
      });
      finishAnthropicStream(res, "tool_use", 7);
      return;
    }
    answerText(request, res, "Searched.");
  });
}

/** A Claude crewmate's turn that searches once, with the Claude row on or off; its activity lines. */
async function activityAfterSearch(rowOn: boolean, callId: string) {
  const home = scratchDir("infinitary-claude-web-search-activity-home-");
  const stub = writeMockClaudeClient(home, {
    turns: {
      baseUrl: api.url,
      credential: "subscription",
      maxRetries: 0,
      client: resolveClaudeExecutable() ?? sdkBundledClaudeClient(),
    },
  });
  const cwd = join(home, "worktrees", "repo");
  mkdirSync(cwd, { recursive: true });
  execFileSync("git", ["init", "-q", cwd]);
  const paths = appPathsFor(scratchDir("infinitary-claude-web-search-activity-app-"));
  const records = crewmateSessionsDir(paths, "task-1");
  const store = new SessionRecordStore(records);
  stores.push(store);
  const factory = createClaudeSessionFactory({
    configDir: join(home, ".claude"),
    env: () => ({ PATH: process.env.PATH ?? "", HOME: home, INFINITARY_CLAUDE_CLI: stub }),
    clock: { now: () => Date.now(), register: () => () => {} },
    log: () => {},
    records: () => store,
  });
  const asked: string[] = [];
  const spec = crewmateSessionSpec(
    paths,
    {
      ...crewmateToolDelegate(),
      // The Web search list's Claude switch, asked before each WebSearch call.
      providerSearch: () => {
        asked.push("switch");
        return rowOn;
      },
      machineId: LOCAL_MACHINE_ID,
      taskId: "task-1",
      cwd,
      model: { provider: CLAUDE_MODEL_PROVIDER, id: MODEL },
    },
    { backend: "claude", accountId: "acct_claude" },
  );
  const first = api.requests.length;
  searchesOnce(callId);
  const session = await factory.open(spec);
  try {
    await session.prompt("Find the showInactive docs.");
  } finally {
    session.dispose();
    await session.closed();
  }
  await store.flushed();
  const requests = api.requests.slice(first);
  const actions = new CrewActions({ recordDirOf: () => records, appTools: new Set() })
    .of({ id: "task-1", worktreeDir: cwd } as TaskRecord)
    .map((action) => action.text);
  return { actions, asked, searched: requests.filter(isClientSearch).length };
}

it("a WebSearch the Claude switch refused names no source, and sends nothing to search", async () => {
  const { actions, asked, searched } = await activityAfterSearch(false, "toolu_search_off");
  expect(asked).toEqual(["switch"]);
  expect(searched).toBe(0);
  expect(actions).toContain(`Searched the web for "${QUERY}"`);
  expect(actions.join("\n")).not.toContain("with Claude");
});

it("a WebSearch Claude answered names Claude", async () => {
  const { actions, asked, searched } = await activityAfterSearch(true, "toolu_search_on");
  expect(asked).toEqual(["switch"]);
  expect(searched).toBe(1);
  expect(actions).toContain(`Searched the web with Claude for "${QUERY}"`);
});

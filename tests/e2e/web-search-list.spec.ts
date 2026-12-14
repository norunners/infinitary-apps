import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { FIRSTMATE_PERSONA } from "../../src/core/pi/piResources";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import {
  seedAccountAuth,
  seedAccountRegistry,
  seedAccountRoot,
  seedAccountStore,
} from "./accountFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { isTaskRequest, requestToolNames, sinceLastUser } from "./providerRequest";
import { readSavedData } from "./savedData";
import {
  WEB_SEARCH_CREW_MARKER,
  WEB_SEARCH_NO_TOOL_REPORT,
  WEB_SEARCH_QUERIES,
  webSearchCrew,
} from "./scenarios/webSearchCrew";
import { focusOn, pressKey, pressWindowKey } from "./windowKeys";

/**
 * INF-10079's approved plan, part 3: the Web search list in Settings >
 * Intelligence (docs/web-search.md). Codex and Claude show while their plans
 * are connected, Exa Free always shows last, every row starts allowed, and a
 * switch turns a row off by keyboard and stays off after a restart. A
 * crewmate on another provider searches with the first allowed row, Exa Free
 * gets only the query, and once Exa Free is off no query reaches it.
 */

let launched: LaunchedApp | undefined;
const stops: (() => Promise<void>)[] = [];

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  while (stops.length) await stops.pop()?.();
});

/** A Codex and a Claude plan account, both on. */
function seedPlans(userDataDir: string): void {
  seedAccountRoot(userDataDir);
  seedAccountStore(userDataDir, "openai-codex", "acct-codex");
  seedAccountAuth(userDataDir, "openai-codex", "acct-codex", {
    "openai-codex": {
      type: "oauth",
      access: "a",
      refresh: "r",
      expires: Date.now() + 30 * 24 * 60 * 60 * 1000,
    },
  });
  seedAccountStore(userDataDir, "anthropic-claude", "acct-claude");
  seedAccountRegistry(userDataDir, [
    {
      id: "acct-codex",
      providerId: "openai-codex",
      kind: "subscription_oauth",
      label: "Personal",
      enabled: true,
      createdAt: Date.parse("2026-08-01T00:00:00Z"),
    },
    {
      id: "acct-claude",
      providerId: "anthropic-claude",
      kind: "subscription_oauth",
      label: "Personal",
      enabled: true,
      createdAt: Date.parse("2026-08-02T00:00:00Z"),
    },
  ]);
}

async function openIntelligence(app: LaunchedApp): Promise<Locator> {
  await pressWindowKey(app.app, ",", ["meta"]);
  const tab = app.page.locator('[role="tab"][id$="-tab-subscriptions"]');
  await focusOn(tab);
  await pressKey(tab, "Enter");
  const list = app.page.locator("[data-intelligence-block='web-search']");
  await expect(list).toBeVisible();
  return list;
}

const switchOf = (list: Locator, name: string) =>
  list.getByRole("switch", { name: m.settingsWebSearchAllow({ source: name }) });

const savedChoice = (userDataDir: string) =>
  readSavedData(userDataDir, (db) => new SettingsStore(db).getWebSearch());

test("the Web search list shows connected plans and Exa Free, and a switch turned off by keyboard stays off", async () => {
  const userDataDir = scratchDir("infinitary-web-search-list-");
  seedPlans(userDataDir);
  launched = await launchApp({ userDataDir, withMockProvider: true });
  const { homeDir } = launched;
  let list = await openIntelligence(launched);
  // It sits right after Models.
  await expect(
    launched.page.locator(
      "[data-intelligence-block='models'] + [data-intelligence-block='web-search']",
    ),
  ).toHaveCount(1);
  const rows = list.locator("[data-setting-row]");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("Codex");
  await expect(rows.nth(0)).toContainText(m.settingsWebSearchCodexUses());
  await expect(rows.nth(0)).toContainText(m.settingsWebSearchCodexWhere());
  await expect(rows.nth(1)).toContainText("Claude");
  await expect(rows.nth(1)).toContainText(m.settingsWebSearchClaudeWhere());
  await expect(rows.nth(2)).toContainText(m.settingsWebSearchExaName());
  await expect(rows.nth(2)).toContainText(m.settingsWebSearchExaWhere());
  for (const name of ["Codex", "Claude", m.settingsWebSearchExaName()])
    await expect(switchOf(list, name)).toHaveAttribute("aria-checked", "true");

  const codex = switchOf(list, "Codex");
  await pressKey(codex, "Space");
  await expect(codex).toHaveAttribute("aria-checked", "false");
  await expect.poll(() => savedChoice(userDataDir)).toEqual({ codex: false });
  // Tab walks on through the list's switches.
  await launched.page.keyboard.press("Tab");
  await expect(switchOf(list, "Claude")).toBeFocused();
  await launched.page.keyboard.press("Tab");
  await expect(switchOf(list, m.settingsWebSearchExaName())).toBeFocused();

  await launched.close();
  launched = await launchApp({ userDataDir, homeDir, withMockProvider: true });
  list = await openIntelligence(launched);
  await expect(switchOf(list, "Codex")).toHaveAttribute("aria-checked", "false");
  await expect(switchOf(list, "Claude")).toHaveAttribute("aria-checked", "true");
  await expect(switchOf(list, m.settingsWebSearchExaName())).toHaveAttribute(
    "aria-checked",
    "true",
  );
});

test("with no plan connected the Web search list shows only Exa Free", async () => {
  launched = await launchApp({ withMockProvider: true });
  const list = await openIntelligence(launched);
  const rows = list.locator("[data-setting-row]");
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0)).toContainText(m.settingsWebSearchExaName());
  await expect(rows.nth(0)).toContainText(m.settingsWebSearchExaUses());
});

/** A stand-in for Exa's public address that keeps each request and holds its first answer until `release`. */
async function exaStandIn() {
  const bodies: { body: string; headers: Record<string, unknown> }[] = [];
  let release: () => void = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", async () => {
      bodies.push({ body, headers: { ...request.headers } });
      await released;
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
  return { url: `http://127.0.0.1:${port}/mcp?tools=web_search_exa`, bodies, release };
}

async function commission(page: Page, title: string): Promise<void> {
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
  await input.press("Enter");
}

/** The crewmate requests of the task with this title. */
const crewRequests = (app: LaunchedApp, title: string) =>
  (app.mockProvider?.requestBodies() ?? []).filter(
    (body) => !body.includes(FIRSTMATE_PERSONA) && isTaskRequest(body, title),
  );

test("a crewmate searches with Exa Free while it is allowed, and no query reaches it once it is off", async () => {
  const exa = await exaStandIn();
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [webSearchCrew],
    env: { INFINITARY_EXA_URL: exa.url },
  });
  const app = launched;
  const first = `Electron ${WEB_SEARCH_CREW_MARKER}`;
  await commission(app.page, first);
  // The first search reaches the stand-in; the person turns Exa Free off before it answers.
  await expect.poll(() => exa.bodies.length, { timeout: 45_000 }).toBe(1);
  expect(JSON.parse(exa.bodies[0]?.body ?? "")).toEqual({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "web_search_exa", arguments: { query: WEB_SEARCH_QUERIES[0], numResults: 5 } },
  });
  expect(exa.bodies[0]?.headers.authorization).toBeUndefined();
  expect(exa.bodies[0]?.headers.cookie).toBeUndefined();
  const list = await openIntelligence(app);
  const exaSwitch = switchOf(list, m.settingsWebSearchExaName());
  await pressKey(exaSwitch, "Space");
  await expect(exaSwitch).toHaveAttribute("aria-checked", "false");
  await expect.poll(() => savedChoice(app.userDataDir)).toEqual({ exa: false });
  await pressKey(exaSwitch, "Escape");
  await expect(promptInput(app.page)).toBeVisible();
  exa.release();

  const answered = async () => {
    const last = crewRequests(app, first).at(-1);
    return last ? sinceLastUser(last).results : [];
  };
  await expect.poll(async () => (await answered()).length, { timeout: 45_000 }).toBeGreaterThan(1);
  const [found, refused] = await answered();
  expect(found).toMatch(/^web_search "electron showInactive" with Exa Free: 1 page\./);
  expect(found).toContain("https://www.electronjs.org/docs/latest/api/browser-window");
  expect(found).toContain("[[reader-data fence=");
  expect(refused).toMatch(/^web_search "electron showInactive focus" sent nothing: /);
  // The second search was refused at the app: only the first reached the stand-in.
  expect(exa.bodies).toHaveLength(1);

  // A crewmate that opens with nothing allowed has no web_search tool and reads the no-search words.
  const second = `Electron docs again ${WEB_SEARCH_CREW_MARKER}`;
  await commission(app.page, second);
  await expect.poll(() => crewRequests(app, second).length, { timeout: 45_000 }).toBeGreaterThan(1);
  const opening = crewRequests(app, second)[0] ?? "";
  expect(requestToolNames(opening)).not.toContain("web_search");
  expect(opening).toContain("You have no web search tool");
  expect(crewRequests(app, second).at(-1)).toContain(WEB_SEARCH_NO_TOOL_REPORT);
  expect(exa.bodies).toHaveLength(1);
});

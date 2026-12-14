import { readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { FIRSTMATE_PERSONA } from "../../src/core/pi/piResources";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import type { LaunchedApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { isTaskRequest, sinceLastUser } from "./providerRequest";
import { readSavedData } from "./savedData";
import {
  WEB_SEARCH_CREW_MARKER,
  WEB_SEARCH_QUERIES,
  webSearchCrew,
} from "./scenarios/webSearchCrew";
import { launchSecrets } from "./secretsHarness";
import { settingRow, settingsSection } from "./settings";
import { focusOn, pressKey, pressWindowKey, runFromSearch, typeInto } from "./windowKeys";

/**
 * INF-10079's approved plan, part 4 (docs/web-search.md, "Services you
 * add"): under the Web search list the person adds Brave Search and Exa with
 * their own API key, by keyboard, each key in a hidden field and kept in
 * Secrets, never in a file of the data folder. Each service becomes a row
 * after the plans and before Exa Free; a crewmate's search tries them in that
 * order, each with its own key in its own header, a refused key and a limit
 * pass the search on, and the refused key says so on its row. Remove asks on
 * its row and forgets the key. The services and Exa Free are local stand-ins
 * answering in each API's documented shapes; Secrets is the harness's
 * disposable custody.
 */

const BRAVE_KEY = "BSA-invented-brave-key-for-the-journey";
const EXA_KEY = "invented-exa-key-for-the-journey";
const ELECTRON = "https://www.electronjs.org/docs/latest/api/browser-window";

type Seen = { url: string; headers: IncomingHttpHeaders; body: string };

const stops: (() => Promise<void>)[] = [];
let launched: LaunchedApp | undefined;
test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  while (stops.length) await stops.pop()?.();
});

/** A stand-in answering its n-th request with `answers[n]`, the last one again after. */
async function standIn(answers: { status: number; type?: string; body: string }[], path: string) {
  const seen: Seen[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      seen.push({ url: request.url ?? "", headers: request.headers, body });
      const answer = answers[Math.min(seen.length - 1, answers.length - 1)];
      response.writeHead(answer?.status ?? 500, {
        "Content-Type": answer?.type ?? "application/json",
      });
      response.end(answer?.body ?? "");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  stops.push(() => new Promise((resolve) => server.close(() => resolve())));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, seen };
}

const BRAVE_REFUSED = {
  status: 422,
  body: JSON.stringify({
    type: "ErrorResponse",
    error: { status: 422, code: "SUBSCRIPTION_TOKEN_INVALID", detail: "Invalid token." },
  }),
};
const EXA_LIMITED = { status: 429, body: JSON.stringify({ error: "Rate limit exceeded." }) };
const EXA_PAGES = {
  status: 200,
  body: JSON.stringify({
    requestId: "invented",
    results: [
      {
        title: "BrowserWindow | Electron",
        url: ELECTRON,
        highlights: ["Shows the window but doesn't focus on it."],
      },
    ],
  }),
};
const EXA_FREE_PAGES = {
  status: 200,
  type: "text/event-stream",
  body: `event: message\ndata: ${JSON.stringify({
    result: {
      content: [
        {
          type: "text",
          text: `Title: BrowserWindow | Electron\nURL: ${ELECTRON}\nHighlights:\nShows the window.\n`,
        },
      ],
    },
    jsonrpc: "2.0",
    id: 1,
  })}\n\n`,
};

async function openIntelligence(app: LaunchedApp): Promise<Locator> {
  await pressWindowKey(app.app, ",", ["meta"]);
  const tab = app.page.locator('[role="tab"][id$="-tab-subscriptions"]');
  await focusOn(tab);
  await pressKey(tab, "Enter");
  const list = app.page.locator("[data-intelligence-block='web-search']");
  await expect(list).toBeVisible();
  return list;
}

/** Adds a service by keyboard: its add button, the key typed into the hidden field, Enter. */
async function addByKeys(list: Locator, service: string, name: string, key: string) {
  const add = list.locator(`[data-web-search-add="${service}"]`);
  await focusOn(add);
  await pressKey(add, "Enter");
  const field = list.getByLabel(m.settingsWebSearchKeyField({ service: name }));
  await expect(field).toBeFocused();
  await expect(field).not.toHaveAttribute("type", "text");
  await typeInto(field, key);
  await expect(list.locator("[data-web-search-form]")).not.toContainText(key);
  await pressKey(field, "Enter");
  await expect(list.locator("[data-web-search-form]")).toHaveCount(0);
  await expect(list.locator(`[data-web-search-remove="${service}"]`)).toBeFocused();
}

/** Every file under a folder whose bytes hold `text`. */
function filesHolding(folder: string, text: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    const stat = statSync(path, { throwIfNoEntry: false });
    if (!stat) continue;
    if (stat.isDirectory()) found.push(...filesHolding(path, text));
    else if (stat.isFile() && readFileSync(path).includes(text)) found.push(path);
  }
  return found;
}

async function commission(page: Page, title: string): Promise<void> {
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
  await input.press("Enter");
}

test("the person adds Brave Search and Exa with their keys by keyboard, a crewmate searches them in order, and Remove forgets the key", async () => {
  test.setTimeout(4 * 60_000);
  const brave = await standIn([BRAVE_REFUSED], "/res/v1/web/search");
  const exa = await standIn([EXA_LIMITED, EXA_PAGES], "/search");
  const exaFree = await standIn([EXA_FREE_PAGES], "/mcp?tools=web_search_exa");
  const userDataDir = scratchDir("infinitary-web-search-services-");
  launched = await launchSecrets({
    userDataDir,
    scenarios: [webSearchCrew],
    env: {
      INFINITARY_BRAVE_SEARCH_URL: brave.url,
      INFINITARY_EXA_SEARCH_URL: exa.url,
      INFINITARY_EXA_URL: exaFree.url,
    },
  });
  const app = launched;
  const list = await openIntelligence(app);
  const rows = list.locator("[data-setting-row]");

  await test.step("Escape closes the key form and gives the keyboard back to its add button", async () => {
    await expect(list).toContainText(m.settingsWebSearchAddHeading());
    const add = list.locator('[data-web-search-add="brave"]');
    await focusOn(add);
    await pressKey(add, "Enter");
    const field = list.getByLabel(m.settingsWebSearchKeyField({ service: "Brave Search" }));
    await expect(field).toBeFocused();
    await pressKey(field, "Escape");
    await expect(list.locator("[data-web-search-form]")).toHaveCount(0);
    await expect(add).toBeFocused();
    await expect(app.page.locator("[data-intelligence-block='web-search']")).toBeVisible();
  });

  await test.step("both services are added by keys, after the plans and before Exa Free", async () => {
    await addByKeys(list, "brave", "Brave Search", BRAVE_KEY);
    await addByKeys(list, "exa-key", "Exa", EXA_KEY);
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText("Brave Search");
    await expect(rows.nth(0)).toContainText(m.settingsWebSearchBraveWhere());
    await expect(rows.nth(1)).toContainText(m.settingsWebSearchExaKeyWhere());
    await expect(rows.nth(2)).toContainText(m.settingsWebSearchExaName());
    // Each service is added once: nothing is left to add.
    await expect(list.locator("[data-web-search-add]")).toHaveCount(0);
    expect(readSavedData(userDataDir, (db) => new SettingsStore(db).getWebSearch())).toEqual({
      added: ["brave", "exa-key"],
    });
    expect(filesHolding(userDataDir, BRAVE_KEY)).toEqual([]);
    expect(filesHolding(userDataDir, EXA_KEY)).toEqual([]);
    await pressKey(list.locator('[data-web-search-remove="exa-key"]'), "Escape");
  });

  const title = `Electron ${WEB_SEARCH_CREW_MARKER}`;
  await test.step("a crewmate's search tries Brave Search, then Exa, then Exa Free, each with its own key", async () => {
    await commission(app.page, title);
    const answered = () => {
      const last = (app.mockProvider?.requestBodies() ?? [])
        .filter((body) => !body.includes(FIRSTMATE_PERSONA) && isTaskRequest(body, title))
        .at(-1);
      return last ? sinceLastUser(last).results : [];
    };
    await expect.poll(() => answered().length, { timeout: 60_000 }).toBeGreaterThan(1);
    const [first, second] = answered();
    // Brave refused its key and Exa was limited, so Exa Free answered the first.
    expect(first).toMatch(/^web_search "electron showInactive" with Exa Free: 1 page\./);
    // The second found its page with Exa, after Brave Search refused again.
    expect(second).toMatch(/^web_search "electron showInactive focus" with Exa: 1 page\./);
    expect(second).toContain(ELECTRON);
    expect(brave.seen.map((each) => each.headers["x-subscription-token"])).toEqual([
      BRAVE_KEY,
      BRAVE_KEY,
    ]);
    expect(
      brave.seen.map((each) => new URL(each.url, "http://127.0.0.1").searchParams.get("q")),
    ).toEqual(WEB_SEARCH_QUERIES);
    expect(exa.seen.map((each) => each.headers["x-api-key"])).toEqual([EXA_KEY, EXA_KEY]);
    expect(exa.seen.map((each) => JSON.parse(each.body).query)).toEqual(WEB_SEARCH_QUERIES);
    expect(exaFree.seen).toHaveLength(1);
    expect(exaFree.seen[0]?.headers["x-api-key"]).toBeUndefined();
  });

  await test.step("the refused key says so on its row", async () => {
    const again = await openIntelligence(app);
    await expect(again.locator('[data-web-search-refused="brave"]')).toHaveText(
      m.settingsWebSearchRefused({ service: "Brave Search" }),
    );
    await expect(again.locator('[data-web-search-refused="exa-key"]')).toHaveCount(0);
  });

  await test.step("Secrets keeps each key for its service, offering Manage in Intelligence", async () => {
    await runFromSearch(app.app, app.page, "settings.secrets");
    const secret = settingsSection(app.page, "secrets").locator("li[data-secret-row]", {
      hasText: m.settingsWebSearchKeyLabel({ service: "Exa" }),
    });
    const summary = secret.locator(":scope > details > summary");
    await focusOn(summary);
    await pressKey(summary, "Enter");
    await expect(secret.locator('[data-secrets-kept="web-search"]')).toContainText(
      m.settingsSecretsKeptWebSearch(),
    );
    await pressKey(
      secret.getByRole("button", { name: m.settingsSecretsManageInIntelligence() }),
      "Enter",
    );
    await expect(app.page.locator('[data-web-search-remove="brave"]')).toBeFocused();
  });

  await test.step("Remove asks on its row, by keys, and forgets the key", async () => {
    const row = settingRow(app.page, "web-search-brave");
    await pressKey(app.page.locator('[data-web-search-remove="brave"]'), "Enter");
    await expect(row).toContainText(m.settingsWebSearchRemoveWarning({ service: "Brave Search" }));
    const confirm = row.locator('[data-web-search-confirm="brave"]');
    await expect(confirm).toBeFocused();
    // Keep changes nothing and gives focus back to Remove.
    await pressKey(row.getByRole("button", { name: m.settingsWebSearchKeep() }), "Enter");
    await expect(row).not.toContainText(
      m.settingsWebSearchRemoveWarning({ service: "Brave Search" }),
    );
    await expect(app.page.locator('[data-web-search-remove="brave"]')).toBeFocused();
    await pressKey(app.page.locator('[data-web-search-remove="brave"]'), "Enter");
    await expect(confirm).toBeFocused();
    await pressKey(confirm, "Enter");
    await expect(row).toHaveCount(0);
    await expect(app.page.locator('[data-web-search-add="brave"]')).toBeFocused();
    expect(readSavedData(userDataDir, (db) => new SettingsStore(db).getWebSearch())).toEqual({
      added: ["exa-key"],
    });
    await runFromSearch(app.app, app.page, "settings.secrets");
    const secrets = settingsSection(app.page, "secrets");
    await expect(
      secrets.locator("li[data-secret-row]", {
        hasText: m.settingsWebSearchKeyLabel({ service: "Exa" }),
      }),
    ).toHaveCount(1);
    await expect(
      secrets.locator("li[data-secret-row]", {
        hasText: m.settingsWebSearchKeyLabel({ service: "Brave Search" }),
      }),
    ).toHaveCount(0);
  });
});

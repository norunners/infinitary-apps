import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { integrationKeys } from "../../../tests/helpers/integrationKeys";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { searchKeys } from "./searchKeys";

/**
 * INF-10079's approved plan, part 4: a search service the person adds with
 * their own key keeps that key in Secrets as a key the app keeps for its own
 * service, never in a settings file; each search uses it through Secrets
 * with no question, a refused key says so on its row, and Remove forgets it.
 * Secrets is the real controller over disposable custody, the settings the
 * real store, and Brave Search a local HTTP stand-in.
 */

const KEY = "BSA-invented-key-for-tests";

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (stops.length) await stops.pop()?.();
});

/** A Brave stand-in answering each request with `answer()`. */
async function brave(answer: () => { status: number; body: unknown }) {
  const seen: IncomingMessage["headers"][] = [];
  const server = createServer((request, response) => {
    seen.push(request.headers);
    const { status, body } = answer();
    response.statusCode = status;
    response.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  stops.push(() => new Promise((resolve) => server.close(() => resolve())));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/res/v1/web/search`,
    seen,
  };
}

const PAGES = {
  status: 200,
  body: {
    type: "search",
    web: {
      results: [
        {
          title: "BrowserWindow | Electron",
          url: "https://www.electronjs.org/docs/latest/api/browser-window",
          description: "Shows the window but doesn't focus on it.",
        },
      ],
    },
  },
};
const INVALID = {
  status: 422,
  body: { type: "ErrorResponse", error: { status: 422, code: "SUBSCRIPTION_TOKEN_INVALID" } },
};
const RATE_LIMITED = {
  status: 429,
  body: { type: "ErrorResponse", error: { status: 429, code: "RATE_LIMITED" } },
};

function setup(url: string) {
  const secrets = integrationKeys();
  const db = openInMemoryDatabase();
  const settings = new SettingsStore(db);
  const keys = searchKeys({
    keys: secrets.keys,
    settings,
    urls: { brave: url, "exa-key": "http://127.0.0.1:9/search" },
  });
  const savedText = () => JSON.stringify(db.prepare("SELECT key, value FROM settings").all());
  return { secrets, db, settings, keys, savedText };
}

describe("a search service's key", () => {
  it("is kept in Secrets as the Web search list's hidden entry, and the settings keep only its reference", async () => {
    const stand = await brave(() => PAGES);
    const { secrets, settings, keys, savedText } = setup(stand.url);
    expect(await keys.add("brave", `  ${KEY}\n`)).toEqual({ added: true });
    const [entry] = await secrets.entries();
    expect(settings.getWebSearchKeys()).toEqual([{ service: "brave", ref: entry?.ref }]);
    expect(settings.getWebSearch()).toEqual({ added: ["brave"] });
    expect(savedText()).not.toContain(KEY);
    const view = await secrets.keys.view();
    expect(view.entries.find((each) => each.ref === entry?.ref)).toMatchObject({
      kept: true,
      consumer: "web-search",
      label: "Web search: Brave Search",
    });
  });

  it("is sent only to the service, trimmed, with no question, and each use is a line in Secrets' history", async () => {
    const stand = await brave(() => PAGES);
    const { secrets, keys } = setup(stand.url);
    await keys.add("brave", KEY);
    const outcome = await keys.search("brave", "electron showInactive");
    expect(outcome.searched).toBe(true);
    expect(outcome.sources.map((source) => source.url)).toEqual([
      "https://www.electronjs.org/docs/latest/api/browser-window",
    ]);
    expect(stand.seen.map((headers) => headers["x-subscription-token"])).toEqual([KEY]);
    // No exact-use question: adding the service was the consent.
    expect(secrets.cards).toEqual([]);
    const { history } = await secrets.keys.view();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ state: "completed", signIn: true });
  });

  it("marks the row refused when the service refuses the key, leaves it for a limit, and clears it after a search that works", async () => {
    let next: { status: number; body: unknown } = INVALID;
    const stand = await brave(() => next);
    const { settings, keys } = setup(stand.url);
    await keys.add("brave", KEY);
    expect(await keys.search("brave", "electron")).toMatchObject({ refused: true });
    expect(settings.getWebSearchKeys()[0]?.refused).toBe(true);
    next = RATE_LIMITED;
    expect(await keys.search("brave", "electron")).toMatchObject({ limited: true });
    expect(settings.getWebSearchKeys()[0]?.refused).toBe(true);
    next = PAGES;
    expect(await keys.search("brave", "electron")).toMatchObject({ searched: true });
    expect(settings.getWebSearchKeys()[0]?.refused).toBeUndefined();
  });

  it("is forgotten when the service is removed, and a service not added sends nothing", async () => {
    const stand = await brave(() => PAGES);
    const { secrets, settings, keys } = setup(stand.url);
    await keys.add("brave", KEY);
    await keys.remove("brave");
    expect(await secrets.entries()).toEqual([]);
    expect(settings.getWebSearchKeys()).toEqual([]);
    expect(await keys.search("brave", "electron")).toMatchObject({ searched: false });
    expect(stand.seen).toEqual([]);
  });

  it("replaces the key of a service added again and forgets the old one", async () => {
    const stand = await brave(() => PAGES);
    const { secrets, settings, keys } = setup(stand.url);
    await keys.add("brave", "BSA-invented-first-key");
    await keys.add("brave", KEY);
    const entries = await secrets.entries();
    expect(entries).toHaveLength(1);
    expect(settings.getWebSearchKeys()).toEqual([{ service: "brave", ref: entries[0]?.ref }]);
    await keys.search("brave", "electron");
    expect(stand.seen.map((headers) => headers["x-subscription-token"])).toEqual([KEY]);
  });

  it("keeps the services, their switches and a newer build's service through a build that rewrites the list without them", async () => {
    // Release and alpha builds share one data folder: one without added
    // services rewrites the `web-search` row whole, and a newer one may add a
    // service this build cannot name.
    const stand = await brave(() => PAGES);
    const { secrets, db, settings, keys } = setup(stand.url);
    await keys.add("brave", KEY);
    settings.setWebSearchRow("brave", false);
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)").run(
      "web-search",
      JSON.stringify({ codex: false, claude: false }),
    );
    expect(settings.getWebSearch()).toEqual({
      codex: false,
      claude: false,
      brave: false,
      added: ["brave"],
    });

    const newer = await secrets.keys.keepHidden({
      label: "Web search: a newer service",
      value: Buffer.from("invented-newer-key", "utf8"),
      consumer: "web-search",
    });
    const row = db
      .prepare("SELECT value FROM settings WHERE key = ?")
      .get("web-search-services") as {
      value: string;
    };
    const saved = JSON.parse(row.value) as { services: unknown[] };
    db.prepare("UPDATE settings SET value = ? WHERE key = ?").run(
      JSON.stringify({ services: [...saved.services, { service: "a-newer-service", ref: newer }] }),
      "web-search-services",
    );
    await secrets.keys.view();
    expect((await secrets.entries()).map((entry) => entry.ref)).toContain(newer);
    expect(settings.getWebSearch()).toEqual({
      codex: false,
      claude: false,
      brave: false,
      added: ["brave"],
    });
    settings.setWebSearchRow("brave", true);
    expect(settings.readWebSearchKeys()?.map((each) => each.service)).toEqual([
      "brave",
      "a-newer-service",
    ]);
  });

  it("lists and adds services beside an entry a newer build wrote in another shape, keeps it, and then forgets no key", async () => {
    // A server a newer build may add takes an address, not a key.
    const stand = await brave(() => PAGES);
    const { secrets, db, settings, keys } = setup(stand.url);
    await keys.add("brave", KEY);
    const other = { service: "a-newer-server", address: "http://192.168.1.20:8080" };
    const row = db
      .prepare("SELECT value FROM settings WHERE key = ?")
      .get("web-search-services") as { value: string };
    const saved = JSON.parse(row.value) as { services: unknown[] };
    db.prepare("UPDATE settings SET value = ? WHERE key = ?").run(
      JSON.stringify({ services: [...saved.services, other] }),
      "web-search-services",
    );
    expect(settings.getWebSearch()).toEqual({ added: ["brave"] });
    expect(await keys.add("exa-key", "invented-exa-key")).toEqual({ added: true });
    expect(settings.getWebSearch()).toEqual({ added: ["brave", "exa-key"] });
    const written = db
      .prepare("SELECT value FROM settings WHERE key = ?")
      .get("web-search-services") as { value: string };
    expect((JSON.parse(written.value) as { services: unknown[] }).services).toContainEqual(other);
    const left = await secrets.keys.keepHidden({
      label: "Web search: Brave Search",
      value: Buffer.from("invented-left-key", "utf8"),
      consumer: "web-search",
    });
    await secrets.keys.view();
    expect((await secrets.entries()).map((entry) => entry.ref)).toContain(left);
  });

  it("refuses an empty key, and a run that keeps no Secrets", async () => {
    const stand = await brave(() => PAGES);
    const { keys } = setup(stand.url);
    expect(await keys.add("brave", "  \n")).toEqual({ added: false, problem: "empty" });
    const none = searchKeys({
      keys: { ...integrationKeys().keys, shown: () => false, registerBroker: () => {} } as never,
      settings: new SettingsStore(openInMemoryDatabase()),
      urls: { brave: stand.url, "exa-key": stand.url },
    });
    expect(none.canKeep()).toBe(false);
    expect(await none.add("brave", KEY)).toEqual({ added: false, problem: "no-secrets" });
  });

  it("left in Secrets by an add the settings never saved is forgotten when Secrets opens, but none while the saved list cannot be read", async () => {
    const leftOver = async (secrets: ReturnType<typeof integrationKeys>) =>
      secrets.keys.keepHidden({
        label: "Web search: Brave Search",
        value: Buffer.from(KEY, "utf8"),
        consumer: "web-search",
      });
    const fresh = integrationKeys();
    const swept = await leftOver(fresh);
    searchKeys({
      keys: fresh.keys,
      settings: new SettingsStore(openInMemoryDatabase()),
      urls: { brave: "http://127.0.0.1:9/", "exa-key": "http://127.0.0.1:9/" },
    });
    await fresh.keys.view();
    expect((await fresh.entries()).map((entry) => entry.ref)).not.toContain(swept);

    const damaged = integrationKeys();
    const kept = await leftOver(damaged);
    const db = openInMemoryDatabase();
    db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(
      "web-search-services",
      JSON.stringify({ services: "not a list" }),
    );
    searchKeys({
      keys: damaged.keys,
      settings: new SettingsStore(db),
      urls: { brave: "http://127.0.0.1:9/", "exa-key": "http://127.0.0.1:9/" },
    });
    await damaged.keys.view();
    expect((await damaged.entries()).map((entry) => entry.ref)).toContain(kept);
  });
});

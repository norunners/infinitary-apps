import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { CLAUDE_CLIENT_MISSING_TEXT } from "@shared/claudeClient";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type AccountBackend, statusFromHealth } from "../accounts/accountBackend";
import { CLAUDE_HAIKU_CATALOG_VERSION, type ClaudeModelRow } from "../claude/claudeModelCatalog";
import { CLAUDE_MODELS } from "../claude/claudeModels";
import { acquireSessionLease, resetStoreLeasesForTest } from "../claude/claudeStoreLease";
import { KiroAccountBackend, type KiroCommand } from "../kiro/kiroAccountBackend";
import { catalogRefreshesSettled, standInCatalog } from "../pi/modelRuntime";
import { PiAccountBackend } from "../pi/piAccountBackend";
import type { QuotaHttp } from "../quota/http";
import { createAccountStore, SETTINGS_READ_GAP_TICKS } from "./accountStore";

/**
 * A Claude account's models keep their names through the account store
 * (INF-713): the Models board names a model by the account's own name for it
 * until the first allowance read builds the quota catalog, so a store that
 * dropped them showed "claude-opus-5-5" for as long as that read took.
 */

afterEach(() => resetStoreLeasesForTest());

/** A Claude credential that reads healthy, with no keychain and no client. */
const claudeCredential: AccountBackend = {
  id: "claude",
  authTypes: () => ["oauth"],
  login: async () => {},
  logout: async () => undefined,
  health: async () => ({
    state: "healthy",
    authType: "oauth",
    stamp: { login: "this-mac-login", written: "file:1", client: CLAUDE_HAIKU_CATALOG_VERSION },
  }),
  renew: async () => ({ outcome: "renewed" }),
  status: async () => statusFromHealth({ state: "healthy", authType: "oauth" }),
  binding: () => ({ via: "default-login" }),
};

const bridge = { prompt: async () => "answer", notify: () => {}, openExternal: async () => {} };

it("reads a restored Kiro account's models in its own folder without another sign-in", async () => {
  const dir = scratchDir("infinitary-kiro-store-");
  const reads: string[] = [];
  let model = "before";
  const run: KiroCommand = async (args, root) => {
    if (args[0] === "whoami") return '{"accountType":"BuilderId"}';
    if (args[0] === "chat") {
      reads.push(root);
      if (!model) return '{"models":[]}';
      return JSON.stringify({ models: [{ model_id: model, model_name: "Kiro model" }] });
    }
    return "";
  };
  const openStore = () =>
    createAccountStore(
      { accountsDir: join(dir, "accounts") },
      {
        backends: [new KiroAccountBackend({ run })],
        packaged: false,
        claudeConfigDir: () => join(dir, "claude-config"),
        rail: { protectedIds: () => [] },
      },
    );
  const first = openStore();
  const account = await first.vault.add("kiro", "oauth", { ...bridge, prompt: async () => "free" });
  const binding = first.vault.binding(account.id);
  if (binding.via !== "kiro-root") throw new Error("Expected a Kiro account folder.");

  model = "after";
  const restored = openStore();
  await restored.vault.warm();
  expect(reads).toEqual([binding.rootDir]);
  await restored.served.refreshAll();
  expect(restored.vault.availableModelsByAccount()).toMatchObject([
    { accountId: account.id, models: [{ provider: "kiro", id: "after", name: "Kiro model" }] },
  ]);
  expect(reads).toEqual([binding.rootDir, binding.rootDir]);

  model = "new";
  await restored.refreshCatalogs({ clientLists: true });
  expect(restored.vault.availableModels()).toMatchObject([{ provider: "kiro", id: "new" }]);

  model = "";
  expect(await restored.checkAccount(account.id)).toBe("failed");
  expect(restored.vault.availableModels()).toMatchObject([{ provider: "kiro", id: "new" }]);
});

const CLIENT_ROWS: ClaudeModelRow[] = [
  { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default (recommended)" },
  { value: "fable", resolvedModel: "claude-fable-5-1", displayName: "Fable 5.1" },
  { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5" },
  { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet 5.5" },
  { value: "haiku", resolvedModel: "claude-haiku-5-5", displayName: "Haiku 5.5" },
  { value: "claude-opus-4-8", resolvedModel: "claude-opus-4-8", displayName: "Opus 4.8" },
];

async function claudeStore() {
  const dir = scratchDir("infinitary-account-store-");
  const store = createAccountStore(
    { accountsDir: join(dir, "accounts") },
    {
      backends: [claudeCredential],
      packaged: false,
      claudeConfigDir: () => join(dir, "claude-config"),
      claudeList: {
        read: async () => CLIENT_ROWS,
        clientVersion: async () => CLAUDE_HAIKU_CATALOG_VERSION,
      },
      rail: { protectedIds: () => [] },
    },
  );
  const account = await store.vault.add(CLAUDE_PROVIDER_ID, "oauth", bridge);
  await store.vault.status(account.id, { refresh: true });
  return { ...store, accountId: account.id };
}

/** What the account serves, as the Models board reads it: each model's id and name. */
function servedNames(store: Awaited<ReturnType<typeof claudeStore>>) {
  const row = store.vault.availableModelsByAccount().find((r) => r.accountId === store.accountId);
  return row?.models.map((model) => ({ id: model.id, name: model.name }));
}

describe("a Claude account's models keep their names", () => {
  it("names the shipped list before the client's catalog is read", async () => {
    const store = await claudeStore();
    expect(store.served.read(store.accountId)).toBeUndefined();
    expect(servedNames(store)).toEqual(
      CLAUDE_MODELS.map((model) => ({ id: model.id, name: model.name })),
    );
  });

  it("names each model the client's catalog served, older generations included", async () => {
    const store = await claudeStore();
    await store.served.refresh(store.accountId);
    const read = store.served.read(store.accountId);
    expect(read?.models.map((model) => model.id)).toContain("claude-opus-4-8");
    expect(servedNames(store)).toEqual(
      read?.models.map((model) => ({ id: model.id, name: model.name })),
    );
    expect(servedNames(store)?.every((model) => model.name && model.name !== model.id)).toBe(true);
  });
});

// The claude-folder answer "always": each Claude account uses only its own
// login, so its model list is read in its own folder.
describe("a Claude account's model list", () => {
  it("is read in the account's own folder, never the default login's", async () => {
    const dir = scratchDir("infinitary-account-store-");
    const ownFolder = join(dir, ".claude-infinitary-a1b2c3d4");
    const readIn: string[] = [];
    const store = createAccountStore(
      { accountsDir: join(dir, "accounts") },
      {
        backends: [
          { ...claudeCredential, binding: () => ({ via: "own-folder", configDir: ownFolder }) },
        ],
        packaged: false,
        claudeConfigDir: () => join(dir, ".claude"),
        claudeList: {
          read: async (configDir) => {
            readIn.push(configDir);
            return CLIENT_ROWS;
          },
          clientVersion: async () => CLAUDE_HAIKU_CATALOG_VERSION,
        },
        rail: { protectedIds: () => [] },
      },
    );
    const account = await store.vault.add(CLAUDE_PROVIDER_ID, "oauth", bridge);
    await store.served.refresh(account.id);
    expect(readIn).toEqual([ownFolder]);
  });
});

/**
 * INF-8664's approved plan, part 2 ("Read every account's model list on one
 * schedule"): Claude's list joins the catalog pass, a read a session's hold
 * deferred lands at the next allowance read, and opening Settings reads an
 * account again only once its last read is ten minutes old.
 */
const TEN_MINUTES = SETTINGS_READ_GAP_TICKS * 60_000;

const SONNET_5_6: ClaudeModelRow = {
  value: "claude-sonnet-5-6",
  resolvedModel: "claude-sonnet-5-6",
  displayName: "Sonnet 5.6",
};

/** A Claude account whose stand-in client lists `rows` and counts each list it was asked for. */
async function countedClaudeStore() {
  const dir = scratchDir("infinitary-account-store-");
  const configDir = join(dir, "claude-config");
  const client = {
    rows: CLIENT_ROWS,
    reads: [] as number[],
    /** The words the client fails with, if it does. */
    fails: undefined as string | undefined,
  };
  let clock = Date.parse("2026-12-03T09:00:00Z");
  const store = createAccountStore(
    { accountsDir: join(dir, "accounts") },
    {
      backends: [claudeCredential],
      packaged: false,
      claudeConfigDir: () => configDir,
      claudeList: {
        read: async () => {
          client.reads.push(clock);
          if (client.fails) throw new Error(client.fails);
          return client.rows;
        },
        clientVersion: async () => CLAUDE_HAIKU_CATALOG_VERSION,
      },
      rail: { protectedIds: () => [] },
      now: () => clock,
    },
  );
  const account = await store.vault.add(CLAUDE_PROVIDER_ID, "oauth", bridge);
  await store.vault.status(account.id, { refresh: true });
  const servedIds = () => store.served.read(account.id)?.models.map((model) => model.id) ?? [];
  const advance = (ms: number) => {
    clock += ms;
  };
  return {
    ...store,
    accountId: account.id,
    configDir,
    client,
    servedIds,
    advance,
    now: () => clock,
  };
}

describe("when a Claude account's list is read again", () => {
  it("this Mac's catalog pass reads the client's list; a work computer's pass leaves it to its own schedule", async () => {
    const store = await countedClaudeStore();
    await store.served.refresh(store.accountId);
    store.client.rows = [SONNET_5_6, ...CLIENT_ROWS];

    await store.refreshCatalogs();
    expect(store.client.reads).toHaveLength(1);
    expect(store.servedIds()).not.toContain("claude-sonnet-5-6");

    await store.refreshCatalogs({ clientLists: true });
    expect(store.client.reads).toHaveLength(2);
    expect(store.servedIds()).toContain("claude-sonnet-5-6");
  });

  it("lists a model the client gained while a session held its store at the next allowance read, not the next day", async () => {
    const store = await countedClaudeStore();
    await store.served.refresh(store.accountId);
    store.client.rows = [SONNET_5_6, ...CLIENT_ROWS];

    const release = await acquireSessionLease(store.configDir);
    await store.refreshCatalogs({ clientLists: true });
    // The session still holds the store when an allowance reading lands.
    await store.served.retryDeferred();
    expect(store.client.reads).toHaveLength(1);
    expect(store.servedIds()).not.toContain("claude-sonnet-5-6");

    release();
    await store.served.retryDeferred();
    expect(store.client.reads).toHaveLength(2);
    expect(store.servedIds()).toContain("claude-sonnet-5-6");

    // A read that ran is not repeated at the reading after.
    await store.served.retryDeferred();
    expect(store.client.reads).toHaveLength(2);
  });

  it("reads once for two Settings opens inside ten minutes, and again once ten minutes have passed", async () => {
    const store = await countedClaudeStore();
    await store.readStale(TEN_MINUTES);
    store.advance(TEN_MINUTES - 1);
    await store.readStale(TEN_MINUTES);
    expect(store.client.reads).toHaveLength(1);

    store.advance(1);
    await store.readStale(TEN_MINUTES);
    expect(store.client.reads).toHaveLength(2);
  });

  /**
   * Formal verification, property test: "Opening Settings reads an
   * account's model list exactly when the last read of it that ran started
   * ten minutes or more ago, or none has run." Each case is a seeded run of
   * Settings opens, catalog passes, a session taking or leaving the store
   * and the clock moving between 0 and 15 minutes.
   */
  it("opening Settings reads a list exactly when its last read that ran is ten minutes old or none ran", async () => {
    let seed = 0x5eed_8664;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let run = 0; run < 40; run += 1) {
      resetStoreLeasesForTest();
      const store = await countedClaudeStore();
      let release: (() => void) | undefined;
      for (let step = 0; step < 25; step += 1) {
        const pick = random();
        if (pick < 0.45) {
          const lastRan = store.client.reads.at(-1);
          const due =
            release === undefined &&
            (lastRan === undefined || store.now() - lastRan >= TEN_MINUTES);
          const before = store.client.reads.length;
          await store.readStale(TEN_MINUTES);
          expect(store.client.reads.length - before, `run ${run}, step ${step}`).toBe(due ? 1 : 0);
        } else if (pick < 0.6) {
          await store.refreshCatalogs({ clientLists: true });
        } else if (pick < 0.75) {
          if (release) {
            release();
            release = undefined;
          } else release = await acquireSessionLease(store.configDir);
        } else store.advance(Math.floor(random() * 15 * 60_000));
      }
      release?.();
    }
  });
});

/**
 * INF-8664's approved plan, part 3: Check for new models reads one
 * account's list now and the row says "Checked just now" or why it failed.
 */
describe("Check for new models on one account", () => {
  it("lists a model the client gained since the last read and answers checked", async () => {
    const store = await countedClaudeStore();
    await store.served.refresh(store.accountId);
    store.client.rows = [SONNET_5_6, ...CLIENT_ROWS];

    expect(await store.checkAccount(store.accountId)).toBe("checked");
    expect(store.client.reads).toHaveLength(2);
    expect(store.servedIds()).toContain("claude-sonnet-5-6");
  });

  it("answers busy while a session holds the account's store, and reads nothing", async () => {
    const store = await countedClaudeStore();
    const release = await acquireSessionLease(store.configDir);
    expect(await store.checkAccount(store.accountId)).toBe("busy");
    expect(store.client.reads).toHaveLength(0);
    release();
  });

  it("names a missing client, and any other failure as failed", async () => {
    const store = await countedClaudeStore();
    store.client.fails = CLAUDE_CLIENT_MISSING_TEXT;
    expect(await store.checkAccount(store.accountId)).toBe("missing");
    store.client.fails = "the client exited with code 1";
    expect(await store.checkAccount(store.accountId)).toBe("failed");
  });

  it("has nothing to check for a paused account or one that is gone", async () => {
    const store = await countedClaudeStore();
    expect(await store.checkAccount("acct_gone")).toBe("none");
    await store.vault.setEnabled(store.accountId, false);
    expect(await store.checkAccount(store.accountId)).toBe("none");
    expect(store.client.reads).toHaveLength(0);
  });
});

/**
 * The captain's answer on the review of part 3, "Ask pi.dev now on each
 * press, no tokens": a press on a Pi account asks pi.dev even inside Pi's
 * own 4-hour window, the schedule's reads do not, and a catalog that did
 * not land fails the check before the account's own list is read. The real
 * Pi backend asks a stand-in pi.dev, so what Pi itself sends is what counts.
 */
describe("Check for new models on a Pi account", () => {
  const cleanups: (() => Promise<void> | void)[] = [];
  afterEach(async () => {
    // The account's runtime writes its overlay store into the test's folder
    // after a refresh returns, so the folder's cleanup waits for it.
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    await catalogRefreshesSettled();
    vi.unstubAllEnvs();
  });

  /** A stand-in pi.dev: Pi's catalog answer, counted, newer than Pi's bundled one. */
  async function startPiDev() {
    const catalog = {
      served: [{ id: "grok-9.9", name: "Grok 9.9", api: "openai-responses" }],
      failing: false,
      asked: 0,
    };
    const server = createServer((_request, response) => {
      catalog.asked += 1;
      if (catalog.failing) {
        response.writeHead(500);
        response.end("down");
        return;
      }
      response.writeHead(200, {
        "content-type": "application/json",
        "last-modified": new Date(Date.now() + 60_000).toUTCString(),
      });
      response.end(JSON.stringify(catalog.served));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    );
    cleanups.push(standInCatalog(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
    return catalog;
  }

  async function grokStore() {
    vi.stubEnv("PI_OFFLINE", undefined);
    const catalog = await startPiDev();
    const dir = scratchDir("infinitary-account-store-");
    const pi = new PiAccountBackend();
    const listReads: string[] = [];
    // Shaped like xAI's own models answer, which Grok's list reads.
    const http: QuotaHttp = async (url) => {
      listReads.push(url);
      return {
        status: 200,
        json: { object: "list", data: catalog.served.map(({ id }) => ({ id })) },
      };
    };
    const store = createAccountStore(
      { accountsDir: join(dir, "accounts") },
      {
        pi,
        packaged: false,
        claudeConfigDir: () => join(dir, "claude-config"),
        http,
        rail: { protectedIds: () => [] },
      },
    );
    const account = await store.vault.add("xai", "api_key", {
      ...bridge,
      prompt: async () => "disposable-test-key",
    });
    cleanups.push(() => pi.settled(account.id));
    const grokIds = async () =>
      (await store.vault.runtimeFor(account.id)).getModels("xai").map((model) => model.id);
    // The sign-in's own refresh asks pi.dev once, which opens Pi's window.
    await grokIds();
    await catalogRefreshesSettled();
    return { ...store, catalog, listReads, grokIds, accountId: account.id };
  }

  it("asks pi.dev on a press inside Pi's window, and never on the schedule's reads", async () => {
    const store = await grokStore();
    const opened = store.catalog.asked;
    expect(opened).toBeGreaterThan(0);
    store.catalog.served = [
      ...store.catalog.served,
      { id: "grok-9.10", name: "Grok 9.10", api: "openai-responses" },
    ];

    await store.readAccount(store.accountId);
    await store.readStale(0);
    expect(store.catalog.asked).toBe(opened);
    expect(await store.grokIds()).not.toContain("grok-9.10");

    const listReadsBefore = store.listReads.length;
    expect(await store.checkAccount(store.accountId)).toBe("checked");
    expect(store.catalog.asked).toBe(opened + 1);
    expect(await store.grokIds()).toContain("grok-9.10");
    expect(store.listReads.length).toBe(listReadsBefore + 1);
  });

  it("answers failed when pi.dev fails a press, without reading the account's own list", async () => {
    const store = await grokStore();
    store.catalog.failing = true;
    const listReadsBefore = store.listReads.length;
    expect(await store.checkAccount(store.accountId)).toBe("failed");
    expect(store.listReads.length).toBe(listReadsBefore);
  });
});

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import type { QuotaProviderView, QuotaSnapshotView } from "@shared/quota";
import { devicePlace } from "@shared/signIns";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type AccountBackend, statusFromHealth } from "../accounts/accountBackend";
import { createOwnAccounts } from "../accounts/ownAccounts";
import { CLAUDE_HAIKU_CATALOG_VERSION, type ClaudeModelRow } from "../claude/claudeModelCatalog";
import { acquireSessionLease, resetStoreLeasesForTest } from "../claude/claudeStoreLease";
import type { Computer } from "../computers/computers";
import { absentKeychain } from "../host";
import { ActivityStore } from "../storage/activityStore";
import { openInMemoryDatabase } from "../storage/db";
import { limitingResetOf } from "./catalog";
import { CLAUDE_ASK_INTERVAL_MS } from "./fetchQuota";
import { quotaContextLine, startHomeQuota } from "./homeQuota";

// No allowance request leaves the test: Claude's usage answers as its
// recorded shape does, and every other request is refused.
vi.mock("./http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./http")>();
  return {
    ...actual,
    createQuotaHttp: () => async (url: string) =>
      url === "https://api.anthropic.com/api/oauth/usage"
        ? {
            status: 200,
            json: {
              five_hour: {
                utilization: 27,
                resets_at: new Date(Date.now() + 2 * 3_600_000).toISOString(),
              },
            },
          }
        : { status: 503 },
  };
});

afterEach(() => resetStoreLeasesForTest());

const bridge = { prompt: async () => "answer", notify: () => {}, openExternal: async () => {} };

const ROWS: ClaudeModelRow[] = [
  { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5" },
  { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet 5.5" },
];

/**
 * The home's wiring as the app makes it (src/core/services.ts): a list read
 * that settles rebuilds the catalog and pushes the snapshot again, and a
 * deferred list read is tried again at each allowance read. Two Claude
 * accounts, each with its own store, both held by a session.
 */
async function heldHome(
  options: {
    held?: boolean;
    plan?: string;
    computers?: () => readonly Pick<Computer, "place" | "signIns">[];
  } = {},
) {
  const dir = scratchDir("infinitary-home-quota-");
  const claude: AccountBackend = {
    id: "claude",
    authTypes: () => ["oauth"],
    login: async () => {},
    logout: async () => undefined,
    health: async () => ({
      state: "healthy",
      authType: "oauth",
      stamp: { login: "login", written: "file:1", client: CLAUDE_HAIKU_CATALOG_VERSION },
    }),
    renew: async () => ({ outcome: "renewed" }),
    status: async () => statusFromHealth({ state: "healthy", authType: "oauth" }),
    binding: (account) => ({ via: "own-folder", configDir: join(dir, account.accountId) }),
  };
  const reads: string[] = [];
  let pushes = 0;
  let onSettled = () => {};
  const store = createOwnAccounts({
    paths: { accountsDir: join(dir, "accounts") },
    store: {
      backends: [claude],
      packaged: false,
      claudeConfigDir: () => join(dir, "default"),
      claudeList: {
        read: async (configDir) => {
          reads.push(configDir);
          return ROWS;
        },
        clientVersion: async () => CLAUDE_HAIKU_CATALOG_VERSION,
      },
      rail: { protectedIds: () => [] },
      onSettled: () => onSettled(),
    },
    claude: {
      access: async () => undefined,
      keychain: absentKeychain,
      mayAsk: true,
    },
  });
  const first = await store.vault.add(CLAUDE_PROVIDER_ID, "oauth", bridge);
  const second = await store.vault.add(CLAUDE_PROVIDER_ID, "oauth", bridge);
  const ids = [first.id, second.id];
  // Each account's login, as Claude Code saves it in the account's own folder.
  const login = (accountId: string, plan: string) => {
    mkdirSync(join(dir, accountId), { recursive: true });
    writeFileSync(
      join(dir, accountId, ".credentials.json"),
      JSON.stringify({
        claudeAiOauth: {
          accessToken: `access-${accountId}`,
          expiresAt: Date.now() + 3_600_000,
          subscriptionType: plan,
        },
      }),
    );
  };
  if (options.plan) for (const id of ids) login(id, options.plan);
  const releases =
    options.held === false
      ? []
      : [
          await acquireSessionLease(join(dir, first.id)),
          await acquireSessionLease(join(dir, second.id)),
        ];
  const home = startHomeQuota({
    standIns: {},
    db: openInMemoryDatabase(),
    own: store,
    auth: { catalogModels: () => [] } as never,
    broadcast: () => {
      pushes += 1;
    },
    ...(options.computers ? { computers: options.computers } : {}),
  });
  // A cap on pushes, so a wiring that loops fails this test instead of hanging it.
  onSettled = () => {
    if (pushes < 100) home.quota.recatalog();
  };
  return { store, home, reads, pushes: () => pushes, releases, ids, login, dir };
}

/** Lets every promise the reads chained settle; a loop on microtasks alone never stops. */
async function settle() {
  for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

// INF-8671 review: a deferred read's settle pushes the snapshot again, so a
// retry started from the push started itself, and two held stores read in
// turn froze the core.
describe("a list read a session's hold deferred", () => {
  it("is tried again once per allowance read, never by the push its own settle makes", async () => {
    const home = await heldHome();
    await home.home.quota.refresh("startup");
    // A Settings open reads one account, then the other: each read is
    // deferred and its settle pushes the snapshot, and nothing starts again.
    await home.store.served.refresh(home.ids[0] as string);
    await home.store.served.refresh(home.ids[1] as string);
    await settle();
    expect(home.pushes()).toBe(3);

    // The next allowance read pushes once and tries both again, each settle
    // pushing once.
    await home.home.quota.refresh("interval");
    await settle();
    expect(home.pushes()).toBe(6);
    expect(home.reads).toEqual([]);

    home.releases[0]?.();
    await home.home.quota.refresh("interval");
    await settle();
    expect(home.reads).toHaveLength(1);
  });
});

// INF-8664's approved plan, part 2: an allowance reading naming another plan
// than the account's previous reading reads that account's list once.
describe("a Claude account's plan", () => {
  it("reads the account's list once when a reading names a new plan, and not for the first or an unchanged one", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const home = await heldHome({ held: false, plan: "pro" });
      const [changed, kept] = home.ids as [string, string];
      const readsOf = (accountId: string) =>
        home.reads.filter((folder) => folder === join(home.dir, accountId)).length;
      await home.home.quota.refresh("startup");
      await settle();
      expect([readsOf(changed), readsOf(kept)]).toEqual([0, 0]);

      // Past Claude's ask interval, so each account is read again.
      home.login(changed, "max");
      vi.setSystemTime(Date.now() + CLAUDE_ASK_INTERVAL_MS);
      await home.home.quota.refresh("interval");
      await settle();
      expect([readsOf(changed), readsOf(kept)]).toEqual([1, 0]);

      vi.setSystemTime(Date.now() + CLAUDE_ASK_INTERVAL_MS);
      await home.home.quota.refresh("interval");
      await settle();
      expect([readsOf(changed), readsOf(kept)]).toEqual([1, 0]);
    } finally {
      vi.useRealTimers();
    }
  });
});

// INF-11511: a panel reading v_feed_v1 never receives a Claude account's
// sign-in email in a feed line, while the line still says which account it
// means - an account removed before the app restarted included.
describe("the names a Claude sign-in goes by in the published views", () => {
  it("keeps a removed account's name past a restart, after this computer's accounts and those of a computer that runs work", async () => {
    const dir = scratchDir("infinitary-home-quota-names-");
    const emails = new Map<string, string>();
    const claude: AccountBackend = {
      id: "claude",
      authTypes: () => ["oauth"],
      login: async () => {},
      logout: async () => undefined,
      health: async (account) => ({
        state: "healthy",
        authType: "oauth",
        stamp: { login: "login", written: "file:1", client: CLAUDE_HAIKU_CATALOG_VERSION },
        ...(emails.has(account.accountId)
          ? { identity: { label: emails.get(account.accountId) } }
          : {}),
      }),
      renew: async () => ({ outcome: "renewed" }),
      status: async () => statusFromHealth({ state: "healthy", authType: "oauth" }),
      binding: (account) => ({ via: "own-folder", configDir: join(dir, account.accountId) }),
    };
    const store = createOwnAccounts({
      paths: { accountsDir: join(dir, "accounts") },
      store: {
        backends: [claude],
        packaged: false,
        claudeConfigDir: () => join(dir, "default"),
        claudeList: {
          read: async () => ROWS,
          clientVersion: async () => CLAUDE_HAIKU_CATALOG_VERSION,
        },
        rail: { protectedIds: () => [] },
      },
      claude: { access: async () => undefined, keychain: absentKeychain, mayAsk: true },
    });
    const home = await store.vault.add(CLAUDE_PROVIDER_ID, "oauth", bridge);
    const work = await store.vault.add(CLAUDE_PROVIDER_ID, "oauth", bridge);
    emails.set(home.id, "sam@example.com");
    emails.set(work.id, "sam@work.example.org");
    // The client's read names each sign-in, and the vault takes it as the label.
    for (const id of [home.id, work.id]) await store.vault.health(id, { refresh: true });
    expect(store.vault.list(CLAUDE_PROVIDER_ID).map((account) => account.label)).toEqual([
      "sam@example.com",
      "sam@work.example.org",
    ]);
    const db = openInMemoryDatabase();
    const start = (computers: Pick<Computer, "place" | "signIns">[] = []) =>
      startHomeQuota({
        standIns: {},
        db,
        own: store,
        auth: { catalogModels: () => [] } as never,
        broadcast: () => {},
        computers: () => computers,
      });
    await start().quota.refresh("startup");
    new ActivityStore(db).record({
      kind: "info",
      text: "Your first mate is answering again on sam@example.com.",
    });

    await store.vault.remove(home.id);
    const mini: Pick<Computer, "place" | "signIns"> = {
      place: devicePlace([{ id: "mini", name: "Mac mini" }], "mini"),
      signIns: {
        now: () => ({
          accounts: [
            {
              id: "acct_mini",
              providerId: CLAUDE_PROVIDER_ID,
              label: "alex@example.net",
              enabled: true,
              onTerminalLogin: false,
              onAccess: false,
              spent: false,
            },
          ],
          allowance: null,
        }),
      } as unknown as Computer["signIns"],
    };
    const restarted = start([mini]);
    await restarted.quota.refresh("startup");
    expect(restarted.quota.latest()?.panelSignInNames).toEqual([
      { signIn: "sam@work.example.org", name: "Account 1" },
      { signIn: "alex@example.net", name: "Account 2" },
      { signIn: "sam@example.com", name: "Account 3" },
    ]);
    expect(db.prepare("SELECT text FROM v_feed_v1").all()).toEqual([
      { text: "Your first mate is answering again on Account 3." },
    ]);
  });
});

const READ_AT = Date.parse("2026-12-08T07:59:00Z");
const SESSION_RESET = Date.parse("2026-12-08T10:00:00Z");
const WEEKLY_RESET = Date.parse("2026-12-12T21:00:00Z");
const OPUS_RESET = Date.parse("2026-12-13T21:00:00Z");
const SESSION = { id: "five_hour", label: "Current session", windowSeconds: 18_000 };
const WEEKLY = { id: "seven_day", label: "All models", windowSeconds: 604_800 };
const OPUS = { ...WEEKLY, id: "seven_day_opus", label: "Opus" };

function claudeAllowance(windows: QuotaProviderView["windows"]): QuotaProviderView {
  return { provider: "claude", label: "Claude", status: "ok", stale: false, windows };
}

it("serves an absolute local reset only for spent accounts with a future reset (approved quota reset plan)", () => {
  const session = { ...SESSION, resetsAtMs: SESSION_RESET };
  const snapshot: QuotaSnapshotView = {
    fetchedAt: READ_AT,
    generatedAt: new Date(READ_AT).toISOString(),
    providers: [
      {
        ...claudeAllowance([
          { ...session, percentRemaining: 0 },
          { ...WEEKLY, percentRemaining: 0, resetsAtMs: WEEKLY_RESET },
        ]),
        accountLabel: "Work",
      },
      { ...claudeAllowance([{ ...session, percentRemaining: 4 }]), accountLabel: "Personal" },
      {
        ...claudeAllowance([{ ...session, percentRemaining: 0, resetsAtMs: READ_AT }]),
        accountLabel: "Old reading",
      },
    ],
  };
  using now = vi.spyOn(Date, "now").mockReturnValue(READ_AT);
  // Spend priority already varies with time; this check owns the reset wording, not the score.
  const served = () =>
    quotaContextLine(snapshot, undefined, "America/Los_Angeles").replaceAll(
      / \(spend priority -?[\d.]+\)/g,
      "",
    );
  const beforeMidnight = served();
  expect(beforeMidnight).toBe(
    "claude/Work 0% (resets Sat, Dec 12, 1:00 PM PST); claude/Personal 4%; claude/Old reading 0%",
  );
  now.mockReturnValue(READ_AT + 120_000);
  expect(served()).toBe(beforeMidnight);
});

it("bounded check: no exhausted scope announces a reset before a later exhausted bound (approved quota reset plan)", () => {
  const models = [undefined, "claude-opus-5-5", "claude-sonnet-5-5"];
  const nonBinding = {
    id: "extra_usage",
    label: "Extra usage",
    percentRemaining: 0,
    resetsAtMs: OPUS_RESET + 86_400_000,
  };
  const resets = [
    undefined,
    Number.POSITIVE_INFINITY,
    READ_AT - 1,
    READ_AT,
    SESSION_RESET,
    WEEKLY_RESET,
    OPUS_RESET,
  ];
  for (const sessionAt of resets) {
    for (const weeklyAt of resets) {
      for (const opusAt of resets) {
        const session = { ...SESSION, percentRemaining: 0, resetsAtMs: sessionAt };
        const weekly = { ...WEEKLY, percentRemaining: 0, resetsAtMs: weeklyAt };
        for (const remaining of [0, 4]) {
          const opus = { ...OPUS, percentRemaining: remaining, resetsAtMs: opusAt };
          for (const windows of [
            [session, weekly, opus, nonBinding],
            [nonBinding, opus, weekly, session],
          ]) {
            const allowance = claudeAllowance(windows);
            for (const model of models) {
              const bounds = [sessionAt, weeklyAt];
              if (model === "claude-opus-5-5" && remaining === 0) bounds.push(opusAt);
              const expected = [OPUS_RESET, WEEKLY_RESET, SESSION_RESET].find((at) =>
                bounds.includes(at),
              );
              expect(limitingResetOf(allowance, READ_AT, model)).toBe(expected);
            }
          }
        }
      }
    }
  }
});

// INF-11366's plan, part 2 (gap 10): the line served to the first mate
// follows the home's own accounts with each computer that runs work's, as
// the computer port says them.
it("serves the first mate's allowance line with each computer that runs work's accounts after the home's", async () => {
  const refusedAt = Date.parse("2026-12-04T17:40:00.000Z");
  const miniAccess = {
    provider: "claude",
    label: "Claude",
    accountId: "acct_mini_access",
    accountLabel: "Claude Code access",
    status: "not_measured",
    reason: "claude_access",
    stale: false,
    windows: [],
  } as QuotaProviderView;
  const mini: Pick<Computer, "place" | "signIns"> = {
    place: devicePlace([{ id: "mini", name: "Mac mini" }], "mini"),
    signIns: {
      now: () => ({
        accounts: [],
        allowance: {
          generatedAt: new Date(refusedAt).toISOString(),
          fetchedAt: refusedAt,
          providers: [miniAccess],
        },
        limitRefused: [{ accountId: "acct_mini_access", at: refusedAt }],
        readerless: [],
      }),
    } as unknown as Computer["signIns"],
  };
  const { home, releases } = await heldHome({ held: false, computers: () => [mini] });
  expect(releases).toEqual([]);
  expect(home.contextLine()).toContain(
    "claude/Claude Code access on Mac mini not measured (account acct_mini_access: Claude Code access with no allowance reader, refused for its limit at 2026-12-04T17:40:00.000Z, reader offer none;",
  );
});

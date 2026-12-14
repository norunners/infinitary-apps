import type { AccountView } from "@shared/accounts";
import type { QuotaProviderView, QuotaSnapshotView } from "@shared/quota";
import { providerScopes } from "@shared/quotaSignals";
import { describe, expect, it, vi } from "vitest";
import { choiceOver } from "../../../tests/helpers/accountSelectors";
import { Flagship } from "../orchestrator/flagship";
import type { ModelRuntime } from "../pi/types";
import { effectiveFromProvider } from "../quota/catalog";
import { quotaContextLine } from "../quota/homeQuota";
import { parseClaudeUsage } from "../quota/providers/claude";
import { mergeStaleProviders } from "../quota/quotaService";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { SettingsStore } from "../storage/settingsStore";
import { type AccountPool, AccountSelector } from "./accountRouter";
import { computerPool } from "./computerPool";
import { PlacedWorkScores } from "./placedWork";

// INF-8807 part 2, the captain's approved plan: routing reads a held Claude row (stale after a
// renewal that did not renew) through each window of its last reading whose known reset is still
// ahead, as if measured; after its weekly reset it is quota unknown again; every other stale row
// stays unknown. The shapes are INF-8795's: one account held with 20% weekly left as of its last
// reading, four other accounts fresh at 3-6% weekly left.

const MINUTE = 60_000;
/** The held account's last fresh reading, 4:42 PM Pacific. */
const LAST_READ = Date.parse("2026-12-03T00:42:00Z");
/** Its renewal came back unchanged at 4:47 PM; routing reads at 5:17 PM, 35 minutes after. */
const HELD_AT = Date.parse("2026-12-03T00:47:00Z");
const NOW = Date.parse("2026-12-03T01:17:00Z");
/** The session window reset at 5 PM, between the last reading and now. */
const SESSION_RESET = "2026-12-03T01:00:00Z";
const WEEKLY_RESET = "2026-12-04T19:00:00Z";
const AFTER_WEEKLY_RESET = Date.parse(WEEKLY_RESET) + MINUTE;

const HELD = "acct_held";
const FRESH = [
  ["acct_a", 6],
  ["acct_b", 5],
  ["acct_c", 4],
  ["acct_d", 3],
] as const;

/** A Claude usage answer as the vendor sends it, read by the real parser. */
function reading(accountId: string, weeklyLeft: number, at: number): QuotaProviderView {
  const parsed = parseClaudeUsage(
    {
      limits: [
        { kind: "session", group: "session", percent: 40, resets_at: SESSION_RESET },
        {
          kind: "weekly_all",
          group: "weekly",
          percent: 100 - weeklyLeft,
          resets_at: WEEKLY_RESET,
        },
        {
          kind: "weekly_scoped",
          group: "weekly",
          percent: 47,
          resets_at: WEEKLY_RESET,
          scope: { model: { id: null, display_name: "Fable" } },
        },
      ],
    },
    at,
  );
  return {
    provider: "claude",
    label: "Claude",
    accountId,
    accountLabel: accountId,
    plan: "Max",
    status: "ok",
    stale: false,
    measuredAt: at,
    windows: parsed.windows,
  };
}

/** The home's snapshot after the held account's renewal came back with `reason`, carried by the real merge. */
function snapshot(
  reason: string | undefined,
  status: QuotaProviderView["status"] = "unavailable",
  lastReason?: string,
  freshAt = NOW - 2 * MINUTE,
) {
  const fresh = FRESH.map(([id, left]) => reading(id, left, freshAt));
  const last = reading(HELD, 20, LAST_READ);
  const before: QuotaSnapshotView = {
    generatedAt: new Date(LAST_READ).toISOString(),
    fetchedAt: LAST_READ,
    providers: [lastReason ? { ...last, reason: lastReason } : last, ...fresh],
  };
  const failed: QuotaProviderView = {
    provider: "claude",
    label: "Claude",
    accountId: HELD,
    accountLabel: HELD,
    status,
    stale: false,
    windows: [],
    ...(reason ? { reason } : {}),
  };
  return mergeStaleProviders(
    {
      generatedAt: new Date(HELD_AT).toISOString(),
      fetchedAt: HELD_AT,
      providers: [failed, ...fresh],
    },
    before,
    HELD_AT,
  );
}

const ids = [HELD, ...FRESH.map(([id]) => id)];

function pool(): AccountPool {
  return {
    list: () => ids.map((id) => ({ id, providerId: "anthropic-claude", label: id, enabled: true })),
    pinnedAccount: () => undefined,
    connectedSync: () => true,
    withheldReason: () => undefined,
    markSelected: () => {},
  };
}

async function homePick(latest: QuotaSnapshotView, model = "claude-fable-5-2") {
  const db = openInMemoryDatabase();
  const selector = new AccountSelector({
    pool: pool(),
    quota: { latest: () => latest },
    flagshipAccountId: () => null,
    decisions: new DecisionStore(db),
  });
  const picked = await selector.selectForSpawn("task-1", "anthropic-claude", { model });
  const row = db
    .prepare(
      "SELECT reasons_json, facts_json FROM decisions WHERE kind = 'account' AND task_id = ?",
    )
    .get("task-1") as { reasons_json: string; facts_json: string };
  return {
    picked,
    reasons: JSON.parse(row.reasons_json) as string[],
    facts: JSON.parse(row.facts_json) as {
      candidates: { accountId: string; heldReadingAt?: number }[];
    },
  };
}

function computerPick(latest: QuotaSnapshotView, at: number) {
  const accounts: AccountView[] = ids.map((id) => ({
    id,
    providerId: "anthropic-claude",
    kind: "subscription_oauth",
    label: id,
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: 1,
  }));
  return computerPool(
    "Mac mini",
    { providers: [], accounts, quota: latest },
    [{ provider: "anthropic-claude", id: "claude-fable-5-2", name: "Claude Fable 5.2" }],
    at,
    choiceOver("Mac mini", { providers: [], accounts, quota: latest }, () => at),
  ).accounts.get("anthropic-claude");
}

describe("a held Claude account's last reading in routing", () => {
  it("is picked on the home over four fresh accounts at 3-6%, and the record names it held", async () => {
    const latest = snapshot("renewal_unchanged");
    const held = latest.providers.find((row) => row.accountId === HELD);
    expect(held).toMatchObject({ stale: true, reason: "renewal_unchanged", measuredAt: LAST_READ });

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    try {
      const { picked, reasons, facts } = await homePick(latest);
      expect(picked).toBe(HELD);
      expect(reasons).toContain(`${HELD}: held reading, measured 35m ago`);
      expect(facts.candidates.find((row) => row.accountId === HELD)?.heldReadingAt).toBe(LAST_READ);
      expect(
        facts.candidates.filter((row) => row.heldReadingAt !== undefined).map((r) => r.accountId),
      ).toEqual([HELD]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ranks the model on its account for crew routing, naming when the held reading was measured", () => {
    const db = openInMemoryDatabase();
    const scores = new PlacedWorkScores(db, new SettingsStore(db));
    const latest = snapshot("renewal_unchanged");
    const [ranked] = scores.catalog(
      [{ provider: "claude", id: "claude-fable-5-2", label: "Claude Fable 5.2" }],
      latest.providers,
      NOW,
      () => HELD,
      scores.data(NOW),
    );
    expect(ranked).toMatchObject({
      accountId: HELD,
      effectivePercentRemaining: 20,
      measuredAt: LAST_READ,
      heldReadingAt: LAST_READ,
      resetsAtMs: Date.parse(WEEKLY_RESET),
    });
  });

  it("tells the first mate its percent is a held reading, with its age", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    try {
      expect(quotaContextLine(snapshot("renewal_unchanged"))).toMatch(
        /claude\/acct_held 20%[^;]* \(held reading, measured 35m ago\)/,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("seats the first mate on it by headroom, and the seat's record names the held reading", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    try {
      const latest = snapshot("renewal_unchanged");
      const db = openInMemoryDatabase();
      let pinned: string | null = null;
      const accounts = ids.map((id) => ({
        id,
        providerId: "anthropic-claude",
        label: id,
        enabled: true,
        connected: true,
      }));
      const flagship = new Flagship({
        vault: {
          list: () => accounts,
          get: (accountId) => accounts.find((account) => account.id === accountId),
          connectedSync: () => true,
          servesSync: () => true,
          withheldReason: () => undefined,
          withheldDetail: () => undefined,
          keepsGoingOnCredits: () => false,
          cutOff: () => undefined,
          tryAgain: () => false,
          runtimeFor: async () => ({}) as unknown as ModelRuntime,
          binding: () => ({ via: "own-folder" }),
        },
        settings: {
          getFirstmateAccount: () => pinned,
          setFirstmateAccount: (accountId) => {
            pinned = accountId;
          },
        },
        quota: { latest: () => latest },
        baseRuntime: {} as unknown as ModelRuntime,
        decisions: new DecisionStore(db),
      });
      expect(flagship.resolveAccountId("anthropic-claude")).toBe(HELD);
      const row = db
        .prepare(
          "SELECT reasons_json FROM decisions WHERE kind = 'account' AND task_id = 'firstmate'",
        )
        .get() as { reasons_json: string };
      expect(JSON.parse(row.reasons_json)).toContain(`${HELD}: held reading, measured 35m ago`);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is picked on a computer that runs work from the same readings", () => {
    expect(computerPick(snapshot("renewal_unchanged"), NOW)).toBe(HELD);
  });

  it("counts only its weekly windows once the session window has reset", () => {
    const held = snapshot("renewal_unchanged").providers.find((row) => row.accountId === HELD);
    expect(effectiveFromProvider(held, NOW)).toMatchObject({
      effectivePercentRemaining: 20,
      heldReadingAt: LAST_READ,
    });
    // Before the session window reset, its 60% left counts too, and the weekly 20% still bounds.
    expect(effectiveFromProvider(held, Date.parse(SESSION_RESET) - MINUTE)).toMatchObject({
      effectivePercentRemaining: 20,
    });
  });

  it("is quota unknown again after its weekly reset, on the home and the computer", async () => {
    const latest = snapshot("renewal_unchanged");
    const held = latest.providers.find((row) => row.accountId === HELD);
    expect(effectiveFromProvider(held, AFTER_WEEKLY_RESET)).toEqual({});
    // That computer's report then reads the other accounts again, as the home reads its own: a
    // reading older than 30 minutes is unknown on every computer alike (INF-11370, report age).
    const reported = snapshot(
      "renewal_unchanged",
      undefined,
      undefined,
      AFTER_WEEKLY_RESET - 2 * MINUTE,
    );
    expect(computerPick(reported, AFTER_WEEKLY_RESET)).not.toBe(HELD);
  });

  it("does not count a window with no reset time", () => {
    const held = snapshot("renewal_unchanged").providers.find((row) => row.accountId === HELD);
    if (!held) throw new Error("no held row");
    const timeless = {
      ...held,
      windows: held.windows.map(({ resetsAtMs: _reset, ...window }) => window),
    };
    expect(effectiveFromProvider(timeless, NOW)).toEqual({});
  });

  it.each([
    ["a 429 wait", "rate_limited", "rate_limited", undefined],
    ["a network failure", undefined, "unavailable", undefined],
    // The carried row keeps the earlier reading's marker when the failure names no reason.
    [
      "a network failure after a renewal that worked",
      undefined,
      "unavailable",
      "renewal_succeeded",
    ],
  ] as const)("stays unknown after %s", async (_case, reason, status, lastReason) => {
    const latest = snapshot(reason, status, lastReason);
    const held = latest.providers.find((row) => row.accountId === HELD);
    expect(held?.stale).toBe(true);
    expect(effectiveFromProvider(held, NOW)).toEqual({});
    expect(computerPick(latest, NOW)).not.toBe(HELD);
  });

  it("leaves a sign-in refused again after renewal unread, with no windows to count", () => {
    const latest = snapshot("rejected_after_renewal", "auth_required");
    const held = latest.providers.find((row) => row.accountId === HELD);
    expect(held).toMatchObject({ status: "auth_required", stale: false, windows: [] });
    expect(effectiveFromProvider(held, NOW)).toEqual({});
  });

  it("still derives nothing for the Subscriptions row, which draws it stale", () => {
    const held = snapshot("renewal_unchanged").providers.find((row) => row.accountId === HELD);
    if (!held) throw new Error("no held row");
    expect(providerScopes(held, NOW)).toEqual({ combined: false, scopes: [] });
  });
});

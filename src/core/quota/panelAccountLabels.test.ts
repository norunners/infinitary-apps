import { panelQuotaSnapshot, type QuotaProviderView, type QuotaSnapshotView } from "@shared/quota";
import { describe, expect, it } from "vitest";
import { type AppDatabase, openInMemoryDatabase } from "../storage/db";
import { QuotaSnapshotStore } from "../storage/quotaSnapshotStore";
import { UsageStore } from "../storage/usageStore";
import { stampPanelAccountLabels } from "./panelAccountLabels";

/**
 * The ask: a panel or a card reading `quota.snapshot`, `v_quota_windows_v1`
 * or `v_usage_v1` never receives a Claude account's sign-in email as its
 * account label, while two accounts of one provider can still be told apart.
 * The vault labels a Claude account with that email, so every reading below
 * does too.
 */

const claudeRow = (accountId: string, email: string): QuotaProviderView => ({
  provider: "claude",
  label: "Claude",
  accountId,
  accountLabel: email,
  account: email,
  status: "ok",
  stale: false,
  windows: [],
});

const codexRow = (accountId: string, label: string): QuotaProviderView => ({
  provider: "codex",
  label: "Codex",
  accountId,
  accountLabel: label,
  status: "ok",
  stale: false,
  windows: [],
});

const reading = (providers: QuotaProviderView[]): QuotaSnapshotView => ({
  generatedAt: "2026-12-10T00:00:00.000Z",
  fetchedAt: 1_796_860_800_000,
  providers,
});

const namesOf = (snapshot: QuotaSnapshotView) =>
  snapshot.providers.map((row) => row.panelAccountLabel);

describe("stampPanelAccountLabels", () => {
  it("names a Claude account by its place in Settings, paused ones counted, and keeps every other label", () => {
    const stamped = stampPanelAccountLabels(
      reading([
        claudeRow("acct-claude-home", "sam@example.com"),
        codexRow("acct-codex-team", "Team"),
        claudeRow("acct-claude-work", "sam@work.example.org"),
        // Removed from the vault after the read: no place to name it by.
        claudeRow("acct-claude-gone", "old@example.com"),
        { provider: "grok", label: "Grok", status: "unavailable", stale: false, windows: [] },
      ]),
      ["acct-claude-home", "acct-claude-paused", "acct-claude-work"],
    );
    expect(namesOf(stamped)).toEqual(["Account 1", "Team", "Account 3", undefined, undefined]);
    // Settings still reads the label the vault keeps.
    expect(stamped.providers.map((row) => row.accountLabel)).toEqual([
      "sam@example.com",
      "Team",
      "sam@work.example.org",
      "old@example.com",
      undefined,
    ]);
  });

  it("renames an account whose place moved since the reading was last named", () => {
    const earlier = stampPanelAccountLabels(reading([claudeRow("acct-b", "b@example.com")]), [
      "acct-a",
      "acct-b",
    ]);
    expect(namesOf(earlier)).toEqual(["Account 2"]);
    expect(namesOf(stampPanelAccountLabels(earlier, ["acct-b"]))).toEqual(["Account 1"]);
    expect(namesOf(stampPanelAccountLabels(earlier, []))).toEqual([undefined]);
  });
});

/**
 * Bounded check of the ask over every vault of up to four accounts, each a
 * Claude or Codex account that is on or paused, or a Claude account removed
 * after the read: 781 vaults. Each runs the stamp, the panel read and both
 * published views on one real database.
 */
const KINDS = ["claude", "claude-paused", "claude-removed", "codex", "codex-paused"] as const;
type Kind = (typeof KINDS)[number];
const MOST_ACCOUNTS = 4;

function* vaults(prefix: Kind[] = []): Generator<Kind[]> {
  yield prefix;
  if (prefix.length === MOST_ACCOUNTS) return;
  for (const kind of KINDS) yield* vaults([...prefix, kind]);
}

function all<T>(db: AppDatabase, sql: string): T[] {
  return db.prepare(sql).all() as T[];
}

describe("every vault of up to four accounts", () => {
  it("never names a Claude account by its email, on a panel or in either view, and keeps two apart", () => {
    const db = openInMemoryDatabase();
    const store = new QuotaSnapshotStore(db);
    const usage = new UsageStore(db);
    for (let place = 0; place < MOST_ACCOUNTS; place++)
      usage.record({
        taskId: "firstmate",
        accountId: `acct-${place}`,
        usage: { input: 10, output: 1 },
        at: 1_796_860_800_000 + place,
      });
    let cases = 0;
    for (const kinds of vaults()) {
      cases++;
      const emails = kinds.map((_, place) => `person${place}@example.com`);
      const claudeIds = kinds.flatMap((kind, place) =>
        kind === "claude" || kind === "claude-paused" ? [`acct-${place}`] : [],
      );
      const rows = kinds.flatMap((kind, place): QuotaProviderView[] => {
        if (kind === "claude" || kind === "claude-removed")
          return [claudeRow(`acct-${place}`, emails[place] ?? "")];
        if (kind === "codex") return [codexRow(`acct-${place}`, `Team ${place}`)];
        return [];
      });
      const stamped = stampPanelAccountLabels(reading(rows), claudeIds);
      const panel = panelQuotaSnapshot(stamped);
      store.record(stamped);
      const windows = all<{ provider: string; account_label: string | null }>(
        db,
        "SELECT provider, account_label FROM v_quota_windows_v1",
      );
      const usageLabels = all<{ account_label: string | null }>(
        db,
        "SELECT account_label FROM v_usage_v1 ORDER BY at",
      );
      const label = `vault ${JSON.stringify(kinds)}`;

      const seen = JSON.stringify({ panel, windows, usageLabels });
      for (const email of emails) expect(seen, label).not.toContain(email);

      const claudeNames = (panel?.providers ?? [])
        .filter((row) => row.provider === "claude")
        .map((row) => row.accountLabel);
      const named = claudeNames.filter((name) => name !== undefined);
      expect(new Set(named).size, label).toBe(named.length);
      expect(named.length, label).toBe(kinds.filter((kind) => kind === "claude").length);

      expect(
        panel?.providers.filter((row) => row.provider === "codex").map((row) => row.accountLabel),
        label,
      ).toEqual(kinds.flatMap((kind, place) => (kind === "codex" ? [`Team ${place}`] : [])));

      expect(windows, label).toEqual(
        (panel?.providers ?? []).map((row) => ({
          provider: row.provider,
          account_label: row.accountLabel ?? null,
        })),
      );
      expect(usageLabels, label).toEqual(
        Array.from({ length: MOST_ACCOUNTS }, (_, place) => ({
          account_label:
            stamped.providers.find((row) => row.accountId === `acct-${place}`)?.panelAccountLabel ??
            null,
        })),
      );
    }
    expect(cases).toBe(781);
    db.close();
  });
});

import type { QuotaSnapshotView } from "@shared/quota";
import { describe, expect, it } from "vitest";
import { readingNow } from "./accountFacts";

const MINUTE = 60_000;
const NOW = Date.parse("2026-12-09T20:00:00Z");

function snapshot(fetchedAt: number, rows: QuotaSnapshotView["providers"]): QuotaSnapshotView {
  return { generatedAt: new Date(fetchedAt).toISOString(), fetchedAt, providers: rows };
}

function claudeRow(accountId: string, measuredAt?: number) {
  return {
    provider: "claude",
    label: "Claude",
    accountId,
    status: "ok" as const,
    stale: false,
    windows: [{ id: "five_hour", label: "5h", percentRemaining: 60 }],
    ...(measuredAt !== undefined ? { measuredAt } : {}),
  };
}

// INF-11370 (INF-11366's plan, part 1): a computer's report is read by the
// same staleness rule as the home's own reading, 30 minutes on every computer.
describe("a reading as the account rules read it", () => {
  it("reads a row measured more than 30 minutes ago as stale, with when it was measured, on every computer", () => {
    const fresh = claudeRow("acct_fresh", NOW - 29 * MINUTE);
    const old = claudeRow("acct_old", NOW - 31 * MINUTE);
    const read = readingNow(snapshot(NOW - 31 * MINUTE, [fresh, old]), NOW);

    expect(read?.providers.find((row) => row.accountId === "acct_fresh")).toEqual(fresh);
    expect(read?.providers.find((row) => row.accountId === "acct_old")).toEqual({
      ...old,
      stale: true,
      measuredAt: NOW - 31 * MINUTE,
    });
  });

  it("reads a row with no measuring time of its own by when the reading was taken", () => {
    const read = readingNow(snapshot(NOW - 45 * MINUTE, [claudeRow("acct_a")]), NOW);

    expect(read?.providers[0]?.stale).toBe(true);
    expect(read?.providers[0]?.measuredAt).toBe(NOW - 45 * MINUTE);
  });

  it("leaves a reading younger than 30 minutes as it was sent", () => {
    const sent = snapshot(NOW - 10 * MINUTE, [claudeRow("acct_a")]);

    expect(readingNow(sent, NOW)).toBe(sent);
    expect(readingNow(null, NOW)).toBeUndefined();
  });
});

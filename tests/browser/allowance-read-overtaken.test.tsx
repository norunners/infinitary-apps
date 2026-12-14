import type { AccountView } from "@shared/accounts";
import type { QuotaSnapshotView } from "@shared/quota";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { afterNextFrame, held } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * A Settings read that a push overtook (docs/connection.md, "Pacing and
 * liveness"): on a slow link the home sends a push ahead of a long answer
 * that has not begun, so the answer a view reads can be older than the push
 * it already showed. Review of #356's fix found the allowance snapshot applied such an
 * answer over the push.
 */

const CODEX = "acct_codex";
const ACCOUNTS: AccountView[] = [
  {
    id: CODEX,
    providerId: "openai-codex",
    kind: "subscription_oauth",
    label: "Personal",
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: Date.parse("2026-08-01T00:00:00Z"),
  },
];

/** The account's reading, with its weekly window `percent` left. */
function reading(percent: number): QuotaSnapshotView {
  return {
    generatedAt: new Date().toISOString(),
    fetchedAt: Date.now(),
    providers: [
      {
        provider: "codex",
        label: "Codex",
        accountId: CODEX,
        accountLabel: "Personal",
        plan: "Plus",
        status: "ok",
        stale: false,
        windows: [
          {
            id: "weekly",
            label: "weekly",
            percentRemaining: percent,
            resetText: "resets Fri",
            pace: "ahead",
          },
        ],
      },
    ],
  };
}

test("the allowance snapshot read a push overtook keeps the pushed reading", async () => {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:accounts:list", ACCOUNTS);
  const reads: ReturnType<typeof held<QuotaSnapshotView>>[] = [];
  bridge.answer("inf:quota:snapshot", () => {
    const read = held<QuotaSnapshotView>();
    reads.push(read);
    return read.promise;
  });
  // A home with no allowance read only on a press answers the tab's opening with none.
  bridge.answer("inf:quota:opened", null);
  await openSize();
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Intelligence", exact: true }));
  const meter = () =>
    document.querySelector(`[data-account-row="${CODEX}"] [role="img"][aria-label^="weekly"]`);
  await expect.poll(() => reads.length).toBeGreaterThan(0);

  const before = reads.length;
  bridge.push("inf:quota", reading(40));
  await expect.poll(() => meter()?.getAttribute("aria-label")).toContain("40");
  // Only the reads sent before the push answer older; a read sent after it reads it.
  for (const read of reads.slice(0, before)) read.resolve(reading(90));
  await afterNextFrame();
  expect(meter()?.getAttribute("aria-label")).toContain("40");
});

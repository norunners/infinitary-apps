import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { severalAntigravityAccounts } from "./severalAntigravity";
import { APP_WINDOW, openWindow } from "./window";

// Intent: INF-9071 part 2 (approved plan, first_account=own-folder) —
// an Antigravity row's "Sign in with another Google account" menu item says it
// signs into that row's own folder and leaves Terminal's Antigravity untouched;
// a legacy terminal row shows its terminal login sub-line and inline Sign in
// button, while an own-folder row shows its own-folder sub-line and no inline Sign in.

test("Antigravity rows show own-folder vs terminal login and updated Sign in with another detail", async () => {
  await page.viewport(APP_WINDOW.width, APP_WINDOW.height);
  const home = severalAntigravityAccounts(freshHome());
  const ownFolderAccount = {
    id: "acct_agy_own",
    providerId: ANTIGRAVITY_PROVIDER_ID,
    kind: "subscription_oauth" as const,
    label: "Antigravity Own",
    enabled: true,
    connected: true,
    pinned: true,
    createdAt: 1_700_000_000_000,
    plan: "Google AI Pro",
    antigravityLogin: "own-folder" as const,
  };
  const terminalAccount = {
    id: "acct_agy_term",
    providerId: ANTIGRAVITY_PROVIDER_ID,
    kind: "subscription_oauth" as const,
    label: "Antigravity Legacy",
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: 1_700_000_000_100,
    plan: "Google AI Pro",
    antigravityLogin: "terminal" as const,
  };
  const bridge = fakeBridge({
    ...home,
    "inf:accounts:list": [ownFolderAccount, terminalAccount],
    "inf:quota:opened": {
      generatedAt: new Date().toISOString(),
      fetchedAt: Date.now(),
      providers: [
        {
          provider: "antigravity",
          accountId: ownFolderAccount.id,
          accountLabel: ownFolderAccount.label,
          label: "Antigravity",
          status: "ok" as const,
          stale: false,
          measuredAt: Date.now() - 60_000,
          windows: [
            {
              id: "seven_day",
              label: "Weekly",
              percentRemaining: 84,
              resetsAtMs: Date.now() + 4 * 24 * 60 * 60_000,
            },
          ],
        },
        {
          provider: "antigravity",
          accountId: terminalAccount.id,
          accountLabel: terminalAccount.label,
          label: "Antigravity",
          status: "ok" as const,
          stale: false,
          measuredAt: Date.now() - 60_000,
          windows: [
            {
              id: "seven_day",
              label: "Weekly",
              percentRemaining: 50,
              resetsAtMs: Date.now() + 4 * 24 * 60 * 60_000,
            },
          ],
        },
      ],
    },
  });
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Intelligence", exact: true }));

  const ownRow = await shown(`[data-account-row="${ownFolderAccount.id}"]`);
  expect(ownRow.innerText).toContain("signed in for Infinitary only");
  expect(ownRow.querySelector("button")?.innerText).not.toBe("Sign in");

  const termRow = await shown(`[data-account-row="${terminalAccount.id}"]`);
  expect(termRow.innerText).toContain("the Antigravity sign-in your terminal uses");
  expect(termRow.innerText).toContain("Sign in");

  const menuBtn = ownRow.querySelector<HTMLButtonElement>("button[aria-haspopup='menu']");
  if (!menuBtn) throw new Error("Row menu button not found");
  await userEvent.click(menuBtn);
  await expect.element(page.getByText("Sign in with another Google account")).toBeVisible();
  await expect
    .element(
      page.getByText(
        "Signs into this row's own folder; your terminal's Antigravity stays as it is",
      ),
    )
    .toBeVisible();
});

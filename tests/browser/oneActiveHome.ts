import type { AccountView } from "@shared/accounts";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { severalAntigravityAccounts } from "./severalAntigravity";
import { APP_WINDOW, openWindow } from "./window";

/** An Antigravity account as the home lists one signed into its own folder. */
export const account = (
  id: string,
  label: string,
  pinned: boolean,
  createdAt: number,
): AccountView => ({
  id,
  providerId: ANTIGRAVITY_PROVIDER_ID,
  kind: "subscription_oauth",
  label,
  enabled: true,
  connected: true,
  pinned,
  createdAt,
  plan: "Google AI Pro",
  antigravityLogin: "own-folder",
});

/**
 * Opens Settings -> Intelligence on a home that keeps `listed` as the app's core would.
 * `refusePin` refuses every switch the window asks for; `pinElsewhere` makes an account the one
 * in use as another window would, seen at the window's next read of the list.
 */
export async function openIntelligence(listed: AccountView[], refusePin = false) {
  await page.viewport(APP_WINDOW.width, APP_WINDOW.height);
  let accounts = listed;
  const bridge = fakeBridge(severalAntigravityAccounts(freshHome()));
  bridge.answer("inf:accounts:list", () => accounts);
  bridge.answer("inf:accounts:pin", (providerId, id) => {
    if (refusePin) throw new Error("Antigravity could not switch accounts");
    accounts = accounts.map((row) =>
      row.providerId === providerId ? { ...row, pinned: row.id === id } : row,
    );
    return { ok: true };
  });
  bridge.answer("inf:accounts:set-enabled", (id, enabled) => {
    accounts = accounts.map((row) => (row.id === id ? { ...row, enabled } : row));
    return { ok: true };
  });
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Intelligence", exact: true }));
  const pinElsewhere = (id: string) => {
    accounts = accounts.map((row) => ({ ...row, pinned: row.id === id }));
  };
  return { bridge, pinElsewhere };
}

/** The one switch question under the group, while it is up. */
export const question = () => document.querySelector("[data-one-active-confirm]");

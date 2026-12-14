import type { AccountView } from "@shared/accounts";
import type { DeviceSignIns } from "@shared/signIns";
import { describe, expect, it } from "vitest";
import type { CoreServices } from "./coreServices";
import { webSearchSettingsView } from "./settingsChannels";
import { openInMemoryDatabase } from "./storage/db";
import { SettingsStore } from "./storage/settingsStore";

/**
 * INF-10175's goal: the Web search list shows a switch for Codex and for
 * Claude while that plan is connected. A crewmate on a computer that runs
 * work searches with that computer's own account (docs/web-search.md, "Where
 * it runs"), so an account held only there shows its row too, and the person
 * can turn it off.
 */

const account = (id: string, providerId: string, enabled = true): AccountView => ({
  id,
  providerId,
  kind: "subscription_oauth",
  label: "Personal",
  enabled,
  connected: true,
  pinned: false,
  createdAt: Date.parse("2026-08-01T00:00:00Z"),
});

/** A computer that runs work, as the home's sign-ins view draws it after it said its accounts. */
const computer = (accounts: AccountView[]): DeviceSignIns => ({
  deviceId: "mini",
  name: "Mac mini",
  onThisMac: false,
  reach: "in-reach",
  signIns: { providers: [], accounts, quota: null },
});

function view(home: AccountView[], there: AccountView[] | null) {
  const settings = new SettingsStore(openInMemoryDatabase());
  const services = {
    settings,
    vault: { list: (providerId: string) => home.filter((row) => row.providerId === providerId) },
    deviceSignIns: { view: () => (there ? [computer(there)] : []) },
    webSearchKeys: { canKeep: () => false },
  } as unknown as Pick<CoreServices, "settings" | "vault" | "deviceSignIns" | "webSearchKeys">;
  return webSearchSettingsView(services).rows.map((row) => row.id);
}

describe("the Web search list's plan rows", () => {
  it("shows a plan row for an account only a computer that runs work holds", () => {
    expect(view([], [account("acct-codex", "openai-codex")])).toEqual(["codex", "exa"]);
    expect(
      view([account("acct-claude", "anthropic-claude")], [account("acct-codex", "openai-codex")]),
    ).toEqual(["codex", "claude", "exa"]);
  });

  it("leaves out a plan whose only account there is paused, or a computer that said nothing", () => {
    expect(view([], [account("acct-codex", "openai-codex", false)])).toEqual(["exa"]);
    expect(view([], null)).toEqual(["exa"]);
  });
});

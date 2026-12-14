import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import {
  CLAUDE_PROVIDER_ID,
  CODEX_PROVIDER_ID,
  runComingSoonProviders,
  setComingSoonProviders,
} from "@shared/providers";
import { afterEach, beforeEach, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { AccountBackend } from "../accounts/accountBackend";
import { appPathsFor } from "../paths";
import { AccountVault } from "./accountVault";

// An earlier ask, kept for the next provider turned off (these cases turn
// Antigravity off themselves): turn Antigravity off for now. Nothing runs on a saved Antigravity
// sign-in, and the sign-in stays saved for when Antigravity comes back.
beforeEach(() => {
  setComingSoonProviders([ANTIGRAVITY_PROVIDER_ID]);
  runComingSoonProviders(false);
});
afterEach(() => {
  setComingSoonProviders([]);
  runComingSoonProviders(true);
});

const ACCOUNT = "acct_antigravity_personal";

/** The Antigravity backend, recording every call the vault makes of it. */
function recordingBackend() {
  const asked: string[] = [];
  const backend = new Proxy(
    { id: "antigravity" },
    {
      get: (target, name) =>
        name === "id"
          ? target.id
          : (...args: unknown[]) => {
              asked.push(String(name));
              throw new Error(`asked ${String(name)} of ${args.length} arguments`);
            },
    },
  ) as unknown as AccountBackend;
  return { backend, asked };
}

it("keeps a saved Antigravity sign-in on disk, out of every live read, asking its program nothing", async () => {
  const paths = appPathsFor(scratchDir("infinitary-vault-"));
  const token = join(
    paths.accountsDir,
    ANTIGRAVITY_PROVIDER_ID,
    ACCOUNT,
    "home",
    ".gemini",
    "antigravity-cli",
    "antigravity-oauth-token",
  );
  mkdirSync(join(token, ".."), { recursive: true });
  writeFileSync(token, "kept");
  writeFileSync(
    join(paths.accountsDir, "registry.json"),
    JSON.stringify({
      version: 1,
      accounts: [
        {
          id: ACCOUNT,
          providerId: ANTIGRAVITY_PROVIDER_ID,
          kind: "subscription_oauth",
          label: "Personal",
          enabled: true,
          createdAt: Date.parse("2026-12-01T00:00:00Z"),
        },
      ],
      pins: { [ANTIGRAVITY_PROVIDER_ID]: ACCOUNT },
    }),
  );
  const { backend, asked } = recordingBackend();
  const vault = AccountVault.create(paths, { backends: [backend] });
  await vault.warm();

  expect(vault.list()).toEqual([]);
  expect(await vault.views()).toEqual([]);
  expect(vault.availableModels()).toEqual([]);
  expect(await vault.sweepLiveness()).toEqual([]);
  expect(vault.get(ACCOUNT)).toBeUndefined();
  expect(vault.comingSoonHeld()).toEqual([ANTIGRAVITY_PROVIDER_ID]);
  await expect(
    vault.add(ANTIGRAVITY_PROVIDER_ID, "oauth", {
      prompt: async () => "",
      notify: () => {},
      openExternal: async () => {},
    }),
  ).rejects.toThrow(/not available to connect/);
  expect(asked).toEqual([]);

  expect(readFileSync(token, "utf8")).toBe("kept");
  const stored = JSON.parse(readFileSync(join(paths.accountsDir, "registry.json"), "utf8")) as {
    accounts: { id: string }[];
  };
  expect(stored.accounts.map((account) => account.id)).toEqual([ACCOUNT]);
});

/**
 * The sign-ins a computer can have saved: two Antigravity accounts, one of
 * them paused, a paused Codex account and a Claude account.
 */
const SAVED = [
  {
    id: ACCOUNT,
    providerId: ANTIGRAVITY_PROVIDER_ID,
    kind: "subscription_oauth",
    label: "Personal",
    enabled: true,
    createdAt: Date.parse("2026-12-01T00:00:00Z"),
  },
  {
    id: "acct_antigravity_work",
    providerId: ANTIGRAVITY_PROVIDER_ID,
    kind: "subscription_oauth",
    label: "Work",
    enabled: false,
    createdAt: Date.parse("2026-12-03T00:00:00Z"),
  },
  {
    id: "acct_codex_home",
    providerId: CODEX_PROVIDER_ID,
    kind: "subscription_oauth",
    label: "Home",
    enabled: false,
    createdAt: Date.parse("2026-10-14T09:00:00Z"),
  },
  {
    id: "acct_claude_work",
    providerId: CLAUDE_PROVIDER_ID,
    kind: "subscription_oauth",
    label: "Work",
    enabled: true,
    createdAt: Date.parse("2026-11-02T17:00:00Z"),
  },
] as const;

// A bounded check over every mix of the four sign-ins above (16 mixes), each
// with Antigravity pinned to one of its accounts when it has one: no saved
// Antigravity sign-in is listed or found for work, every other one is, and
// every saved row and pin stay as they were.
it("lists no saved Antigravity sign-in and every other one, keeping the registry, in every mix", () => {
  const mixes = Array.from({ length: 2 ** SAVED.length }, (_, mask) =>
    SAVED.filter((_, at) => (mask >> at) & 1),
  );
  expect(mixes).toHaveLength(16);
  for (const mix of mixes) {
    const what = mix.map((account) => account.id).join(", ") || "no sign-in";
    const antigravity = mix.filter((account) => account.providerId === ANTIGRAVITY_PROVIDER_ID);
    const others = mix.filter((account) => account.providerId !== ANTIGRAVITY_PROVIDER_ID);
    const paths = appPathsFor(scratchDir("infinitary-vault-"));
    const registry = join(paths.accountsDir, "registry.json");
    mkdirSync(paths.accountsDir, { recursive: true });
    const pins = antigravity[0] ? { [ANTIGRAVITY_PROVIDER_ID]: antigravity[0].id } : {};
    writeFileSync(registry, JSON.stringify({ version: 1, accounts: mix, pins }));
    const vault = AccountVault.create(paths);

    expect(
      vault.list().map((account) => account.id),
      what,
    ).toEqual(others.map((account) => account.id));
    expect(vault.list(ANTIGRAVITY_PROVIDER_ID), what).toEqual([]);
    for (const account of antigravity) expect(vault.get(account.id), what).toBeUndefined();
    for (const account of others)
      expect(vault.get(account.id)?.providerId, what).toBe(account.providerId);
    expect(vault.comingSoonHeld(), what).toEqual(
      antigravity.length > 0 ? [ANTIGRAVITY_PROVIDER_ID] : [],
    );
    const kept = JSON.parse(readFileSync(registry, "utf8")) as { accounts: unknown; pins: unknown };
    expect(kept.accounts, what).toEqual(mix);
    expect(kept.pins, what).toEqual(pins);
  }
});

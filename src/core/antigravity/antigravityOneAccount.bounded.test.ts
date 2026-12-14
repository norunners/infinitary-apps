import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { type AccountView, asksOwnFolderSignIn } from "@shared/accounts";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { CLAUDE_PROVIDER_ID, runAntigravityMultiAccount } from "@shared/providers";
import type { ComputerSignIns } from "@shared/signIns";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type AccountBackend, statusFromHealth } from "../accounts/accountBackend";
import { AccountVault } from "../pi/accountVault";
import { AntigravityAuthBackend } from "./antigravityAuth";
import {
  agyOwnTokenFile,
  antigravityGeminiDir,
  antigravityTokenFile,
  dropAgyOwnSignInLink,
  linkAgyOwnSignIn,
  writeAntigravityFolder,
} from "./antigravityFolder";
import { oneAntigravityRow, settleAntigravityAccounts } from "./oneAccount";

/**
 * Formal verification (bounded checks), from the captain's words "our
 * antigravity integration should just use whatever sign-in that lives with
 * their agy cli. we should not separately manage sign-ins ... disable the
 * multi-account feature all together", the approved plan's three rules and
 * its answer "Wipe them and remove the extra rows":
 *
 * (a) While Antigravity keeps one account, no agy run carries an account's
 *     own sign-in folder, a link into Infinitary's folders, or the
 *     file-token switch.
 * (b) Each computer lists and runs at most one Antigravity account, and
 *     every other provider's accounts list as before.
 * (c) After the move at start, no account folder holds a token file with
 *     bytes, and every other saved sign-in is unchanged.
 */

const PLATFORMS = ["darwin", "linux", "win32"] as const;
const TOKEN_BYTES = "stand-in token bytes";

beforeEach(() => runAntigravityMultiAccount(false));
afterEach(() => runAntigravityMultiAccount(true));

/** Every value of each field, crossed. */
function crossed<T>(choices: readonly (readonly T[])[]): T[][] {
  return choices.reduce<T[][]>(
    (combos, values) => combos.flatMap((combo) => values.map((value) => [...combo, value])),
    [[]],
  );
}

type Folder = "none" | "token" | "marker-only";
const FOLDERS: readonly Folder[] = ["none", "token", "marker-only"];

function seedFolder(accountDir: string, folder: Folder): void {
  mkdirSync(accountDir, { recursive: true });
  if (folder === "none") return;
  const geminiDir = writeAntigravityFolder(accountDir);
  if (folder === "token") {
    mkdirSync(join(geminiDir, "antigravity-cli"), { recursive: true });
    writeFileSync(antigravityTokenFile(geminiDir), TOKEN_BYTES);
  }
}

describe("rule (a): no agy run carries Infinitary's own sign-in", () => {
  it("binds every saved setup to agy's own sign-in (3 folder states)", () => {
    const backend = new AntigravityAuthBackend({});
    for (const folder of FOLDERS) {
      const dir = scratchDir("infinitary-agy-one-");
      seedFolder(dir, folder);
      expect(
        backend.binding({ providerId: ANTIGRAVITY_PROVIDER_ID, accountId: "a", dir }),
        folder,
      ).toEqual({ via: "antigravity-login" });
    }
  });

  it("points a run's folder only at agy's own token file, for every platform, agy sign-in and leftover (3 x 2 x 5 = 30 cases)", () => {
    const LEFTOVERS = ["empty", "token-file", "token-link", "dir-link", "fresh"] as const;
    let cases = 0;
    for (const [platform, agyFile, leftover] of crossed<string>([
      PLATFORMS,
      ["kept-as-file", "in-keyring"],
      LEFTOVERS,
    ])) {
      cases += 1;
      const label = `${platform}/${agyFile}/${leftover}`;
      const home = scratchDir("infinitary-agy-home-");
      const env = platform === "win32" ? { USERPROFILE: home } : { HOME: home };
      const own = agyOwnTokenFile(env, platform as NodeJS.Platform);
      if (agyFile === "kept-as-file") {
        mkdirSync(join(own, ".."), { recursive: true });
        writeFileSync(own, "agy's own");
      }
      // An account folder from the several-account path, which no run may reach.
      const accountDir = scratchDir("infinitary-agy-account-");
      seedFolder(accountDir, "token");
      const accountToken = antigravityTokenFile(antigravityGeminiDir(accountDir));
      const runDir = join(scratchDir("infinitary-agy-run-"), ".gemini");
      const runCli = join(runDir, "antigravity-cli");
      if (leftover !== "fresh") mkdirSync(runDir, { recursive: true });
      if (leftover === "token-file" || leftover === "token-link" || leftover === "empty")
        mkdirSync(runCli, { recursive: true });
      if (leftover === "token-file") writeFileSync(antigravityTokenFile(runDir), "agy fallback");
      if (leftover === "token-link") symlinkSync(accountToken, antigravityTokenFile(runDir));
      if (leftover === "dir-link") symlinkSync(join(accountToken, ".."), runCli);

      linkAgyOwnSignIn(runDir, env, platform as NodeJS.Platform);

      const token = antigravityTokenFile(runDir);
      if (agyFile === "kept-as-file") {
        expect(realpathOrInode(token), label).toEqual(realpathOrInode(own));
      } else {
        expect(existsSync(token), label).toBe(false);
      }
      expect(existsSync(runCli) && lstatSync(runCli).isSymbolicLink(), label).toBe(false);
      // The account folder's token is never followed, emptied or removed by a run.
      expect(readFileSync(accountToken, "utf8"), label).toBe(TOKEN_BYTES);

      // Once the run ends, the app's folder keeps no name for agy's token,
      // and agy's own file is as it was.
      dropAgyOwnSignInLink(runDir);
      expect(existsSync(token), label).toBe(false);
      if (agyFile === "kept-as-file") expect(readFileSync(own, "utf8"), label).toBe("agy's own");
    }
    expect(cases).toBe(30);
  });
});

/** A file by where it leads: a symlink's target, a hard link's inode. */
function realpathOrInode(path: string): string {
  const real = realpathSync(path);
  const stat = statSync(real);
  return `${stat.dev}:${stat.ino}`;
}

function plainBackend(id: AccountBackend["id"]): AccountBackend {
  return {
    id,
    authTypes: () => ["oauth"],
    login: async () => {},
    logout: async () => ({ login: "kept" }),
    health: async () => ({ state: "healthy", authType: "oauth" }),
    renew: async () => ({ outcome: "unsupported" }),
    status: async () => statusFromHealth({ state: "healthy", authType: "oauth" }),
    binding: () => ({ via: "default-login" }),
  };
}

type Seeded = { id: string; folder: Folder; enabled: boolean; createdAt: number };

/** A data folder with a Claude account and these Antigravity accounts, as a version with several saved them. */
function savedSetup(accounts: readonly Seeded[], pin: string | undefined) {
  const accountsDir = join(scratchDir("infinitary-agy-move-"), "accounts");
  mkdirSync(accountsDir, { recursive: true });
  const claudeFile = join(accountsDir, CLAUDE_PROVIDER_ID, "acct_claude", ".credentials.json");
  mkdirSync(join(claudeFile, ".."), { recursive: true });
  writeFileSync(claudeFile, "claude sign-in");
  for (const account of accounts)
    seedFolder(join(accountsDir, ANTIGRAVITY_PROVIDER_ID, account.id), account.folder);
  writeFileSync(
    join(accountsDir, "registry.json"),
    JSON.stringify({
      version: 1,
      accounts: [
        {
          id: "acct_claude",
          providerId: CLAUDE_PROVIDER_ID,
          kind: "subscription_oauth",
          label: "Claude",
          enabled: true,
          createdAt: 1,
        },
        ...accounts.map((account) => ({
          id: account.id,
          providerId: ANTIGRAVITY_PROVIDER_ID,
          kind: "subscription_oauth",
          label: `Label ${account.id}`,
          enabled: account.enabled,
          createdAt: account.createdAt,
        })),
      ],
      pins: pin ? { [ANTIGRAVITY_PROVIDER_ID]: pin } : {},
    }),
  );
  // Each token's second name, as an agy still running would hold it open.
  const held = accounts.flatMap((account) => {
    if (account.folder !== "token") return [];
    const token = antigravityTokenFile(
      antigravityGeminiDir(join(accountsDir, ANTIGRAVITY_PROVIDER_ID, account.id)),
    );
    const outside = join(accountsDir, "..", `held-${account.id}`);
    linkSync(token, outside);
    return [outside];
  });
  const vault = AccountVault.create(
    { accountsDir },
    { backends: [plainBackend("claude"), new AntigravityAuthBackend({})] },
  );
  return { vault, accountsDir, claudeFile, held };
}

/** Every file under a folder whose name is agy's token file. */
function tokenFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === "antigravity-oauth-token")
    .map((entry) => join(entry.parentPath, entry.name));
}

/**
 * The plan's keeper, worked out from its words alone: the active account,
 * else one already on agy's sign-in, else the oldest enabled, else the
 * oldest; ties to the oldest.
 */
function expectedKeeper(accounts: readonly Seeded[], pin: string | undefined): string | undefined {
  const byAge = [...accounts].sort((a, b) => a.createdAt - b.createdAt);
  return (
    accounts.find((account) => account.id === pin)?.id ??
    byAge.find((account) => account.folder === "none")?.id ??
    byAge.find((account) => account.enabled)?.id ??
    byAge[0]?.id
  );
}

describe("rule (c): the move leaves no token bytes and every other sign-in as it was", () => {
  it("holds for every setup of up to three Antigravity accounts, folder state, pause and active pick (1,092 cases)", async () => {
    const states = crossed<Folder | boolean>([FOLDERS, [true, false]]);
    let cases = 0;
    for (const count of [1, 2, 3]) {
      for (const combo of crossed(Array.from({ length: count }, () => states))) {
        const accounts: Seeded[] = combo.map(([folder, enabled], index) => ({
          id: `acct_agy_${index + 1}`,
          folder: folder as Folder,
          enabled: enabled as boolean,
          // Created in reverse, so age and id order disagree.
          createdAt: 100 - index,
        }));
        for (const pin of [undefined, ...accounts.map((account) => account.id)]) {
          cases += 1;
          const label = JSON.stringify({ accounts, pin });
          const { vault, accountsDir, claudeFile, held } = savedSetup(accounts, pin);
          // The active account as the vault reads it, which may pick one where the saved pin names none.
          const keeper = expectedKeeper(accounts, vault.pinnedAccount(ANTIGRAVITY_PROVIDER_ID));
          const moved = await settleAntigravityAccounts(vault, accountsDir);

          const listed = vault.list(ANTIGRAVITY_PROVIDER_ID);
          expect(
            listed.map((account) => account.id),
            label,
          ).toEqual([keeper]);
          expect(listed[0]?.label, label).toBe(`Label ${keeper}`);
          expect(vault.pinnedAccount(ANTIGRAVITY_PROVIDER_ID), label).toBe(keeper);
          expect(tokenFiles(join(accountsDir, ANTIGRAVITY_PROVIDER_ID)), label).toEqual([]);
          for (const outside of held) expect(statSync(outside).size, label).toBe(0);
          expect(readFileSync(claudeFile, "utf8"), label).toBe("claude sign-in");
          expect(
            vault.list(CLAUDE_PROVIDER_ID).map((account) => account.id),
            label,
          ).toEqual(["acct_claude"]);
          const changed = accounts.length > 1 || accounts.some((a) => a.folder !== "none");
          expect(moved !== undefined, label).toBe(changed);
          // The next start finds nothing to move.
          expect(await settleAntigravityAccounts(vault, accountsDir), label).toBeUndefined();
        }
      }
    }
    expect(cases).toBe(6 * 2 + 36 * 3 + 216 * 4);
  }, 300_000);
});

function row(id: string, providerId: string, extra: Partial<AccountView> = {}): AccountView {
  return {
    id,
    providerId,
    kind: "subscription_oauth",
    label: id,
    enabled: true,
    pinned: false,
    connected: true,
    createdAt: 1,
    ...extra,
  } as AccountView;
}

describe("rule (b): at most one Antigravity account per computer", () => {
  it("refuses a second Antigravity account and no other provider's (5 providers x 0-3 accounts)", () => {
    const vault = AccountVault.create({ accountsDir: scratchDir("infinitary-agy-refuse-") });
    const refuse = (
      vault as unknown as {
        machineLogins: { refuseSecond: (providerId: string, connected: number) => void };
      }
    ).machineLogins;
    for (const providerId of [
      ANTIGRAVITY_PROVIDER_ID,
      CLAUDE_PROVIDER_ID,
      "openai-codex",
      "github-copilot",
      "anthropic",
    ]) {
      for (const connected of [0, 1, 2, 3]) {
        const call = () => refuse.refuseSecond(providerId, connected);
        if (providerId === ANTIGRAVITY_PROVIDER_ID && connected > 0)
          expect(call, `${providerId}/${connected}`).toThrow();
        else expect(call, `${providerId}/${connected}`).not.toThrow();
      }
    }
  });

  it("lists one Antigravity row of an older computer's report and every other row unchanged (every report of 0-3 Antigravity rows, 2 states each, beside two Claude rows: 85 cases)", () => {
    const states = crossed<boolean>([
      [true, false],
      [true, false],
    ]);
    let cases = 0;
    for (const count of [0, 1, 2, 3]) {
      for (const combo of crossed(Array.from({ length: count }, () => states))) {
        cases += 1;
        const agyRows = combo.map(([pinned, ownFolder], index) =>
          row(`acct_agy_${index + 1}`, ANTIGRAVITY_PROVIDER_ID, {
            pinned: pinned as boolean,
            createdAt: 10 + index,
            antigravityLogin: ownFolder ? ("own-folder" as const) : ("terminal" as const),
          }),
        );
        const others = [
          row("acct_claude_1", CLAUDE_PROVIDER_ID),
          row("acct_claude_2", CLAUDE_PROVIDER_ID),
        ];
        const report = {
          providers: [{ id: ANTIGRAVITY_PROVIDER_ID }, { id: CLAUDE_PROVIDER_ID }],
          accounts: [...others, ...agyRows],
          quota: {
            providers: [...others, ...agyRows].map((account) => ({ accountId: account.id })),
          },
          served: [...others, ...agyRows].map((account) => ({ accountId: account.id })),
        } as unknown as ComputerSignIns;
        const read = oneAntigravityRow(report);
        const label = JSON.stringify(combo);
        const listed = read?.accounts.filter((a) => a.providerId === ANTIGRAVITY_PROVIDER_ID) ?? [];
        expect(listed.length, label).toBe(Math.min(1, count));
        expect(
          read?.accounts.filter((a) => a.providerId !== ANTIGRAVITY_PROVIDER_ID),
          label,
        ).toEqual(others);
        const ids = new Set(read?.accounts.map((a) => a.id));
        expect(
          read?.quota?.providers.every((r) => r.accountId === undefined || ids.has(r.accountId)),
          label,
        ).toBe(true);
        expect(
          read?.served?.every((r) => ids.has(r.accountId)),
          label,
        ).toBe(true);
        // A pinned row, when there is one, is the row kept.
        const pinned = agyRows.filter((a) => a.pinned);
        if (pinned.length > 0)
          expect(
            pinned.map((a) => a.id),
            label,
          ).toContain(listed[0]?.id);
        expect(
          read?.providers.find((p) => p.id === ANTIGRAVITY_PROVIDER_ID)?.oneAccount,
          label,
        ).toBe(true);
        // The kept row asks for no sign-in into a folder of its own.
        if (listed[0]) expect(asksOwnFolderSignIn(listed[0]), label).toBe(false);
      }
    }
    expect(cases).toBe(1 + 4 + 16 + 64);
  });
});

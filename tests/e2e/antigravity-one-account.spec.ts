import { existsSync, linkSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { ANTIGRAVITY_PROVIDER_ID, ANTIGRAVITY_SIGN_IN_WORDS } from "../../src/shared/antigravity";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { ANTIGRAVITY_ONE_ACCOUNT, agyHome, standInAgy } from "./agyStandIn";
import { expectClaudeConnected, launchSignedInClaude } from "./claudeAccount";
import { resizeWindow } from "./layout";
import { writeMockClaudeClient } from "./mockClaudeClient";
import { showCard } from "./stack";
import { focusOn, pressKey } from "./windowKeys";

/**
 * Antigravity on agy's own sign-in, one account per computer, as every build
 * ships it (the captain's words: "our antigravity integration should just
 * use whatever sign-in that lives with their agy cli. we should not
 * separately manage sign-ins ... disable the multi-account feature all
 * together"; their answers "Start agy's own sign-in from Infinitary and pass
 * Google's code" and "Wipe them and remove the extra rows"). Connecting runs
 * agy's own `agy acp --login` with no folder of Infinitary's and no
 * file-token switch, the chip then adds no second account, and the row menu
 * offers no other Google account. A saved setup with two folder sign-ins
 * moves once at start onto its active account: the other row goes, both
 * saved sign-ins are emptied and deleted, agy is sent no logout, and one
 * card says so; a second start changes nothing and raises no card.
 *
 * Its data is a fresh profile and HOME with a signed-in Claude account and
 * a stand-in `agy` in that HOME's `~/.local/bin`
 * (`tests/helpers/agyCommandStandIn.ts`); no Google sign-in or network is
 * used, and it needs no Mac. Driven by keys (docs/keyboard.md).
 */

const CLAUDE = "acct_claude_one_account";
const PERSONAL = "acct_agy_personal";
const WORK = "acct_agy_work";
const TIER = "Antigravity Starter Quota";
const SIGN_IN_LINK = "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=agy";
const SIGN_IN_WORDS = `Open this link in a browser to log in with Google:\n\n  ${SIGN_IN_LINK}\n\nThen paste the authorization code, or the full URL of the page you land on, and press Enter:\n`;
const CODE = "4/0Abc-stand-in-code";

type Logged = { args?: string[]; code?: string; method?: string; env?: Record<string, unknown> };

function seed(userDataDir: string, folders: boolean) {
  seedAccountStore(userDataDir, "anthropic-claude", CLAUDE);
  const accounts: Record<string, unknown>[] = [
    {
      id: CLAUDE,
      providerId: "anthropic-claude",
      kind: "subscription_oauth",
      label: "Personal",
      enabled: true,
      createdAt: Date.parse("2026-08-01T00:00:00Z"),
    },
  ];
  const held: string[] = [];
  if (folders) {
    for (const [id, label, at] of [
      [PERSONAL, "Personal", "2026-12-02T00:00:00Z"],
      [WORK, "Work", "2026-12-01T00:00:00Z"],
    ] as const) {
      seedAccountStore(userDataDir, ANTIGRAVITY_PROVIDER_ID, id);
      const dir = join(userDataDir, "accounts", ANTIGRAVITY_PROVIDER_ID, id);
      // e2e-fixture: input -- the folder sign-in an earlier version saved, which the move at start must wipe.
      writeFileSync(join(dir, "antigravity-folder.json"), JSON.stringify({ version: 1 }));
      const cli = join(dir, "home", ".gemini", "antigravity-cli");
      mkdirSync(cli, { recursive: true, mode: 0o700 });
      const token = join(cli, "antigravity-oauth-token");
      // e2e-fixture: input -- that folder sign-in's token, which the move must empty and delete.
      writeFileSync(token, "stand-in token bytes");
      // A second name for the token, as an agy still running would hold it open.
      const outside = join(scratchDir("infinitary-agy-held-"), "token");
      linkSync(token, outside);
      held.push(outside);
      accounts.push({
        id,
        providerId: ANTIGRAVITY_PROVIDER_ID,
        kind: "subscription_oauth",
        label,
        enabled: true,
        createdAt: Date.parse(at),
      });
    }
  }
  // Personal is active, though Work is older.
  seedAccountRegistry(
    userDataDir,
    accounts as never,
    folders ? { [ANTIGRAVITY_PROVIDER_ID]: PERSONAL } : {},
  );
  return held;
}

function launch(userDataDir: string, agy: ReturnType<typeof standInAgy>) {
  return launchSignedInClaude(CLAUDE, {
    userDataDir,
    prepareHome: agyHome(agy),
    env: {
      ...ANTIGRAVITY_ONE_ACCOUNT,
      INFINITARY_CLAUDE_USAGE_URL: "http://127.0.0.1:9/usage",
      INFINITARY_CLAUDE_CLI: writeMockClaudeClient(scratchDir("infinitary-claude-stub-")),
    },
  });
}

const antigravityIds = (page: Awaited<ReturnType<typeof launch>>["page"]) =>
  page.evaluate(
    async (provider) =>
      (await window.infinitary.accounts.list())
        .filter((account) => account.providerId === provider)
        .map((account) => account.id),
    ANTIGRAVITY_PROVIDER_ID,
  );

const movedCards = (page: Awaited<ReturnType<typeof launch>>["page"]) =>
  page.evaluate(
    async (title) =>
      (await window.infinitary.cards.list()).filter((card) => card.title === title).length,
    m.cardAntigravityAgySignInTitle(),
  );

// No card asks to move an Antigravity account into a folder of its own:
// with one account on agy's own sign-in there is none to move into.
const ownFolderCards = (page: Awaited<ReturnType<typeof launch>>["page"]) =>
  page.evaluate(async () =>
    (await window.infinitary.cards.list())
      .filter((card) => card.id.startsWith("card-antigravity-own-folder-"))
      .map((card) => card.title),
  );

test("connecting Antigravity runs agy's own sign-in, and the chip and row offer no second account", async () => {
  test.setTimeout(2 * 60_000);
  const userDataDir = scratchDir("infinitary-e2e-");
  seed(userDataDir, false);
  const agy = standInAgy({
    acp: { auth: "required", turns: [] },
    login: { stdout: SIGN_IN_WORDS, readCode: true, exit: 0 },
  });
  const launched = await launch(userDataDir, agy);
  try {
    const { app, page } = launched;
    await app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { __opened: string[] };
      g.__opened = [];
      shell.openExternal = async (url: string) => {
        g.__opened.push(url);
      };
    });
    await expectClaudeConnected(page, CLAUDE);
    await resizeWindow(app, page, { width: 1280, height: 1000 });
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Intelligence" }).click();
    const list = page.locator("[data-subscriptions-list]");
    const chip = list.locator(`[data-connect-provider="${ANTIGRAVITY_PROVIDER_ID}"]`);
    const warning = list.locator(`[data-sign-in-warning="${ANTIGRAVITY_PROVIDER_ID}"]`);

    await test.step("the terms say Infinitary uses agy's sign-in, and Sign in with Google runs agy's own", async () => {
      await expect(chip).toBeVisible({ timeout: 20_000 });
      await pressKey(chip, "Enter");
      await expect(warning).toContainText(m.accountsAntigravityWarningSignIn());
      const go = warning.getByRole("button", { name: ANTIGRAVITY_SIGN_IN_WORDS.go });
      await focusOn(go);
      await pressKey(go, "Enter");
      await expect
        .poll(() => app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened))
        .toEqual([SIGN_IN_LINK]);
      const code = list.getByPlaceholder("paste the code");
      await expect(code).toBeFocused();
      await code.fill(CODE);
      await pressKey(code, "Enter");
      await expect.poll(() => antigravityIds(page), { timeout: 20_000 }).toHaveLength(1);
      const runs = (agy.log() as Logged[]).filter((entry) => entry.args);
      const login = runs.find((entry) => entry.args?.includes("--login"));
      expect(login?.args).toEqual(["acp", "--login"]);
      expect(runs.every((entry) => entry.env?.AGY_CLI_FORCE_FILE_TOKEN_STORAGE === undefined)).toBe(
        true,
      );
      expect(agy.log()).toContainEqual({ code: CODE });
      const [id] = await antigravityIds(page);
      const dir = join(userDataDir, "accounts", ANTIGRAVITY_PROVIDER_ID, String(id));
      expect(existsSync(join(dir, "antigravity-folder.json"))).toBe(false);
      expect(existsSync(join(dir, "home"))).toBe(false);
    });

    await test.step("no card asks to move the account into a folder of its own", async () => {
      // A new allowance reading runs the home's card rules before it answers.
      await page.evaluate(() => window.infinitary.quota.refresh());
      expect(await ownFolderCards(page)).toEqual([]);
    });

    await test.step("the chip adds no second account, and the row menu offers no other Google account", async () => {
      await expect(chip).toHaveAttribute("aria-disabled", "true");
      await expect(chip).toHaveAttribute(
        "aria-label",
        m.accountsConnectAntigravityAgySignIn({ here: "this computer" }),
      );
      const [id] = await antigravityIds(page);
      const row = list.locator(`[data-account-row="${id}"]`);
      const label = await page.evaluate(
        async (rowId) =>
          (await window.infinitary.accounts.list()).find((account) => account.id === rowId)?.label,
        String(id),
      );
      const kebab = row.getByRole("button", {
        name: m.settingsSubscriptionsRowActions({ account: String(label) }),
      });
      await focusOn(kebab);
      await pressKey(kebab, "Enter");
      const menu = page.getByRole("menu");
      await expect(menu).toBeVisible();
      await expect(menu).not.toContainText(m.settingsSubscriptionsMenuSignInAnother());
      await expect(menu).not.toContainText(m.settingsSubscriptionsMenuMakeActive());
    });
  } finally {
    await launched.close();
  }
});

test("a saved setup with two Antigravity sign-ins moves once onto its active account", async () => {
  test.setTimeout(3 * 60_000);
  const userDataDir = scratchDir("infinitary-e2e-");
  const held = seed(userDataDir, true);
  const agy = standInAgy({ acp: { tier: TIER, turns: [] } });
  const first = await launch(userDataDir, agy);
  try {
    const { page } = first;
    await expectClaudeConnected(page, CLAUDE);
    await expect.poll(() => antigravityIds(page), { timeout: 20_000 }).toEqual([PERSONAL]);
    await expect.poll(() => movedCards(page)).toBe(1);
    await showCard(page, m.cardAntigravityAgySignInTitle());
    for (const id of [PERSONAL, WORK]) {
      const dir = join(userDataDir, "accounts", ANTIGRAVITY_PROVIDER_ID, id);
      expect(existsSync(join(dir, "home")), id).toBe(false);
      expect(existsSync(join(dir, "antigravity-folder.json")), id).toBe(false);
    }
    for (const outside of held) expect(statSync(outside).size).toBe(0);
    expect((agy.log() as Logged[]).some((entry) => entry.method === "logout")).toBe(false);
    expect(await ownFolderCards(page)).toEqual([]);
    expect(
      await page.evaluate(
        async (provider) =>
          (await window.infinitary.accounts.list()).find((a) => a.providerId === provider)?.label,
        ANTIGRAVITY_PROVIDER_ID,
      ),
    ).toBe("Personal");
  } finally {
    await first.close();
  }

  // A second start finds nothing to move: the same one row, and no second card.
  const again = await launch(userDataDir, agy);
  try {
    await expectClaudeConnected(again.page, CLAUDE);
    await expect.poll(() => antigravityIds(again.page)).toEqual([PERSONAL]);
    expect(await movedCards(again.page)).toBeLessThanOrEqual(1);
  } finally {
    await again.close();
  }
});

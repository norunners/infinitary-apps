import { readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { ANTIGRAVITY_PROVIDER_ID, ANTIGRAVITY_SIGN_IN_WORDS } from "../../src/shared/antigravity";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { ANTIGRAVITY_ON, agyHome, standInAgy } from "./agyStandIn";
import { expectClaudeConnected, launchSignedInClaude } from "./claudeAccount";
import { resizeWindow } from "./layout";
import { writeMockClaudeClient } from "./mockClaudeClient";
import { regionShot } from "./pictures";
import { focusOn, pressKey } from "./windowKeys";

/**
 * Connecting a Google AI plan through the installed Antigravity (INF-3776,
 * the captain's approved plan; per-account folders in INF-9071 part 2): the
 * chip in Settings → Intelligence shows what Google's terms and FAQ say before
 * anything starts, "Not now" starts nothing, and "Sign in with Google" runs
 * `agy acp --login` into the account's own folder (`AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`),
 * whose success adds the Antigravity account. Checking models on that folder
 * account opens a session with no Google page and names the plan tier on its
 * row, and its row menu offers "Sign in with another Google account" into that
 * row's own folder. Driven by keys (docs/keyboard.md, "A new feature").
 *
 * Its data is a fresh profile and HOME with a signed-in Claude account, so
 * the first-launch gate is down, and a stand-in `agy` in that HOME's
 * `~/.local/bin`, where the app looks for the program first
 * (`tests/helpers/agyCommandStandIn.ts`); no Google sign-in or network is
 * used. It shares no sign-in, keychain, account or folder with another
 * journey and needs no Mac. Its completion signal is the Antigravity
 * account's row in the tab, with the stand-in's log holding the one sign-in
 * the person started, the code they pasted, the read of what the new
 * sign-in offers and the one allowance read that follows it, whose Gemini weekly limit becomes the account's allowance,
 * and the first mate's model picker, once loaded, never offering the
 * account's model, since Antigravity runs crewmates only (INF-11256's plan).
 */

const CLAUDE_PERSONAL = "acct_claude_antigravity";

/** The link the stand-in's sign-in prints, as the program prints Google's page. */
const SIGN_IN_LINK = "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=agy";

/** The program's own words around the link, read from a real `agy acp --login`. */
const SIGN_IN_WORDS = `Open this link in a browser to log in with Google:\n\n  ${SIGN_IN_LINK}\n\nThen paste the authorization code, or the full URL of the page you land on, and press Enter:\n`;

/** The code Google's page shows once the person signs in. */
const CODE = "4/0Abc-stand-in-code";

const picture = (name: string) => test.info().outputPath(`${name}.png`);

/** What the stand-in was started with, and any code it read, in order. */
const started = (log: { args?: string[]; code?: string }[]) =>
  log.flatMap((entry): (string[] | { code: string })[] =>
    entry.args ? [entry.args.slice(0, 2)] : entry.code ? [{ code: entry.code }] : [],
  );

/** The plan tier the program 1.5.20 named for a signed-in Google AI plan. */
const TIER = "Antigravity Starter Quota";

/** Another Google account's plan tier. */
const OTHER_TIER = "Google AI Pro";

function seedClaude(userDataDir: string) {
  seedAccountStore(userDataDir, "anthropic-claude", CLAUDE_PERSONAL, {
    recursive: true,
    mode: 0o700,
  });
  seedAccountRegistry(
    userDataDir,
    [
      {
        id: CLAUDE_PERSONAL,
        providerId: "anthropic-claude",
        kind: "subscription_oauth",
        label: "Personal",
        enabled: true,
        createdAt: Date.parse("2026-08-01T00:00:00Z"),
      },
    ],
    {},
    { mode: 0o600 },
  );
}

test("an Antigravity chip shows Google's terms first, and Sign in with Google adds the account", async () => {
  test.setTimeout(2 * 60_000);
  const userDataDir = scratchDir("infinitary-e2e-");
  seedClaude(userDataDir);
  const agy = standInAgy({
    // The program answers the sign-in check as a signed-out program does.
    acp: { auth: "required", turns: [] },
    login: { stdout: SIGN_IN_WORDS, readCode: true, exit: 0 },
    // The program's real usage report, its conversation id replaced.
    print: {
      stdout: readFileSync("tests/fixtures/antigravity/usage-report.json", "utf8"),
      exit: 0,
    },
  });
  const launched = await launchSignedInClaude(CLAUDE_PERSONAL, {
    userDataDir,
    prepareHome: agyHome(agy),
    env: {
      ...ANTIGRAVITY_ON,
      // Dummy credentials never reach the provider's allowance endpoint.
      INFINITARY_CLAUDE_USAGE_URL: "http://127.0.0.1:9/usage",
      INFINITARY_CLAUDE_CLI: writeMockClaudeClient(scratchDir("infinitary-claude-stub-")),
    },
  });
  try {
    const { app, page } = launched;
    // The system browser replaced by a recorder: nothing here opens a page.
    await app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { __opened: string[] };
      g.__opened = [];
      shell.openExternal = async (url: string) => {
        g.__opened.push(url);
      };
    });
    const opened = () =>
      app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened);
    await expectClaudeConnected(page, CLAUDE_PERSONAL);
    await resizeWindow(app, page, { width: 1280, height: 1000 });
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Intelligence" }).click();
    const list = page.locator("[data-subscriptions-list]");
    const chip = list.locator(`[data-connect-provider="${ANTIGRAVITY_PROVIDER_ID}"]`);
    const warning = list.locator(`[data-sign-in-warning="${ANTIGRAVITY_PROVIDER_ID}"]`);

    await test.step("the chip shows Google's terms, and Not now starts nothing", async () => {
      await expect(chip).toBeVisible({ timeout: 20_000 });
      await expect(chip).not.toHaveAttribute("aria-disabled", "true");
      await pressKey(chip, "Enter");
      await expect(warning).toBeVisible();
      for (const sentence of ANTIGRAVITY_SIGN_IN_WORDS.sentences) {
        await expect(warning).toContainText(sentence);
      }
      await expect(
        warning.getByRole("link", { name: ANTIGRAVITY_SIGN_IN_WORDS.terms }),
      ).toBeVisible();
      await expect(
        warning.getByRole("link", { name: ANTIGRAVITY_SIGN_IN_WORDS.faq }),
      ).toBeVisible();
      await regionShot(list, picture("antigravity-warning"));
      await pressKey(
        warning.getByRole("button", { name: ANTIGRAVITY_SIGN_IN_WORDS.notNow }),
        "Enter",
      );
      await expect(warning).toHaveCount(0);
      expect(agy.log()).toEqual([]);
    });

    await test.step("Sign in with Google runs the program's own sign-in and adds the one account", async () => {
      await pressKey(chip, "Enter");
      const go = warning.getByRole("button", { name: ANTIGRAVITY_SIGN_IN_WORDS.go });
      await focusOn(go);
      await pressKey(go, "Enter");
      // The program opens no browser: the app opens its link, then asks for
      // the code Google's page shows.
      await expect.poll(opened).toEqual([SIGN_IN_LINK]);
      const code = list.getByPlaceholder("paste the code");
      await expect(code).toBeFocused();
      await code.fill(CODE);
      await pressKey(code, "Enter");
      await expect
        .poll(
          async () =>
            (await page.evaluate(() => window.infinitary.accounts.list())).filter(
              (account) => account.providerId === "google-antigravity",
            ).length,
          { timeout: 20_000 },
        )
        .toBe(1);
      const accounts = await page.evaluate(() => window.infinitary.accounts.list());
      const account = accounts.find((each) => each.providerId === ANTIGRAVITY_PROVIDER_ID);
      const row = list.locator(`[data-account-row="${account?.id}"]`);
      await expect(row).toBeVisible();
      await expect(list.locator('[data-settings-error="sign-in"]')).toHaveCount(0);
      // Each Antigravity account keeps its own folder: Add account offers Antigravity again.
      await expect(chip).not.toHaveAttribute("aria-disabled", "true");
      await expect(chip).toHaveAttribute(
        "aria-label",
        m.accountsConnectAddAnother({ provider: "Antigravity" }),
      );
      // A new folder account starts in an empty private folder, so Sign in with
      // Google asks the program its version, runs `agy acp --login`, reads the
      // pasted code, asks the folder what the new sign-in offers, then reads
      // the account's allowance, its sign-in check first
      // (docs/antigravity-client.md, "Signing in" and "The allowance").
      await expect
        .poll(() => started(agy.log()))
        .toEqual([
          ["acp", "--gemini-dir"],
          ["acp", "--login"],
          { code: CODE },
          ["acp", "--gemini-dir"],
          ["usage", "--json"],
          ["-p", "/usage"],
        ]);
      // The report's Gemini weekly limit, 98% left, is the account's allowance.
      await expect
        .poll(async () => {
          const snapshot = await page.evaluate(() => window.infinitary.quota.snapshot());
          const mine = snapshot?.providers.find((each) => each.accountId === account?.id);
          return mine?.windows.map((window) => [
            window.id,
            Math.round(window.percentRemaining ?? -1),
          ]);
        })
        .toEqual([["seven_day", 98]]);
      await regionShot(list, picture("antigravity-connected"));
    });

    await test.step("the first mate's model picker never offers the account's model", async () => {
      const picker = page.locator('[data-setting="firstmate-model"]').getByRole("combobox");
      const offered = () =>
        picker
          .getByRole("option")
          .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
      const available = () =>
        page.evaluate(async () =>
          (await window.infinitary.models.available()).map(
            (model) => `${model.provider}/${model.id}`,
          ),
        );
      // The picker filters this list, so it must hold the account's models first.
      await expect
        .poll(async () =>
          (await available()).some((key) => key.startsWith(`${ANTIGRAVITY_PROVIDER_ID}/`)),
        )
        .toBe(true);
      // Leaving the tab and coming back mounts the picker again, so it reads
      // the list afresh, after the account's models joined it; it has drawn
      // that read once it offers every other model in it.
      await page.getByRole("tab", { name: "General" }).click();
      await page.getByRole("tab", { name: "Intelligence" }).click();
      const others = (await available()).filter(
        (key) => !key.startsWith(`${ANTIGRAVITY_PROVIDER_ID}/`),
      );
      await expect.poll(offered).toEqual(expect.arrayContaining(others));
      expect(
        (await offered()).filter((value) => value.startsWith(`${ANTIGRAVITY_PROVIDER_ID}/`)),
      ).toEqual([]);
    });
  } finally {
    await launched.close();
  }
});

test("a folder Antigravity account checks offers with no Google page, and its row signs in with another account", async () => {
  test.setTimeout(2 * 60_000);
  const userDataDir = scratchDir("infinitary-e2e-");
  seedClaude(userDataDir);
  const agy = standInAgy({
    acp: { tier: TIER, turns: [] },
    login: { stdout: SIGN_IN_WORDS, readCode: true, exit: 0 },
    print: {
      stdout: readFileSync("tests/fixtures/antigravity/usage-report.json", "utf8"),
      exit: 0,
    },
  });
  const launched = await launchSignedInClaude(CLAUDE_PERSONAL, {
    userDataDir,
    prepareHome: agyHome(agy),
    env: {
      ...ANTIGRAVITY_ON,
      INFINITARY_CLAUDE_USAGE_URL: "http://127.0.0.1:9/usage",
      INFINITARY_CLAUDE_CLI: writeMockClaudeClient(scratchDir("infinitary-claude-stub-")),
    },
  });
  try {
    const { app, page } = launched;
    await app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { __opened: string[] };
      g.__opened = [];
      shell.openExternal = async (url: string) => {
        g.__opened.push(url);
      };
    });
    const opened = () =>
      app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened);
    await expectClaudeConnected(page, CLAUDE_PERSONAL);
    await resizeWindow(app, page, { width: 1280, height: 1000 });
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Intelligence" }).click();
    const list = page.locator("[data-subscriptions-list]");
    const chip = list.locator(`[data-connect-provider="${ANTIGRAVITY_PROVIDER_ID}"]`);
    const warning = list.locator(`[data-sign-in-warning="${ANTIGRAVITY_PROVIDER_ID}"]`);
    let accountId: string | undefined;

    await test.step("Sign in with Google signs into the account's folder and checks offers with no second Google page", async () => {
      await expect(chip).toBeVisible({ timeout: 20_000 });
      await pressKey(chip, "Enter");
      const go = warning.getByRole("button", { name: ANTIGRAVITY_SIGN_IN_WORDS.go });
      await focusOn(go);
      await pressKey(go, "Enter");
      await expect.poll(opened).toEqual([SIGN_IN_LINK]);
      const code = list.getByPlaceholder("paste the code");
      await expect(code).toBeFocused();
      await code.fill(CODE);
      await pressKey(code, "Enter");
      await expect
        .poll(
          async () =>
            (await page.evaluate(() => window.infinitary.accounts.list())).find(
              (account) => account.providerId === ANTIGRAVITY_PROVIDER_ID,
            )?.id,
          { timeout: 20_000 },
        )
        .toBeTruthy();
      const accounts = await page.evaluate(() => window.infinitary.accounts.list());
      accountId = accounts.find((each) => each.providerId === ANTIGRAVITY_PROVIDER_ID)?.id;
      const row = list.locator(`[data-account-row="${accountId}"]`);
      // Save keeps All projects so the account remains unrestricted for the rest of this journey.
      const useOn = list.locator("[data-use-on]");
      await pressKey(
        useOn.getByRole("button", { name: m.projectsPickerSave(), exact: true }),
        "Enter",
      );
      await expect(useOn).toHaveCount(0);
      // The rename field replaces the plan line that the tier check reads.
      const keep = row.getByRole("button", { name: m.settingsSubscriptionsRenameCancel() });
      await focusOn(keep);
      await pressKey(keep, "Enter");
      // Check for new models runs against the folder with no Google page and reads the plan tier.
      const kebab = row.getByRole("button", {
        name: m.settingsSubscriptionsRowActions({ account: "Personal" }),
      });
      await focusOn(kebab);
      await pressKey(kebab, "Enter");
      const checkModels = page.getByRole("menuitem", {
        name: new RegExp(m.settingsSubscriptionsMenuCheckModels()),
      });
      await focusOn(checkModels);
      await pressKey(checkModels, "Enter");
      // The row names the plan tier the program reported, never a Google address.
      await expect(row).toContainText(TIER, { timeout: 20_000 });
      expect(await opened()).toEqual([SIGN_IN_LINK]);
      await expect(list.getByPlaceholder("paste the code")).toHaveCount(0);
      // The sign-in asked the program's version before Google's page and
      // what the new sign-in offers after it; that read and the check each
      // opened a conversation and closed it, and sent no prompt.
      await expect
        .poll(() => agy.log().flatMap((entry) => (entry.method ? [entry.method] : [])))
        .toEqual([
          "initialize",
          "initialize",
          "session/new",
          "session/close",
          "initialize",
          "session/new",
          "session/close",
        ]);
      await regionShot(list, picture("antigravity-connected-signed-in"));
    });

    await test.step("the row menu signs in with another Google account, with no check", async () => {
      const row = list.locator(`[data-account-row="${accountId}"]`);
      const kebab = row.getByRole("button", {
        name: m.settingsSubscriptionsRowActions({ account: "Personal" }),
      });
      await focusOn(kebab);
      await pressKey(kebab, "Enter");
      const another = page.getByRole("menuitem", {
        name: new RegExp(m.settingsSubscriptionsMenuSignInAnother()),
      });
      await expect(another).toBeVisible();
      await expect(another).toContainText(m.settingsSubscriptionsMenuSignInAnotherDetail());
      await regionShot(page.getByRole("menu"), picture("antigravity-row-menu"));
      const beforeAnother = started(agy.log()).length;
      await focusOn(another);
      await pressKey(another, "Enter");
      await expect.poll(opened).toEqual([SIGN_IN_LINK, SIGN_IN_LINK]);
      const code = list.getByPlaceholder("paste the code");
      await expect(code).toBeFocused();
      // The other Google account, signed in on Google's page, has another plan.
      writeFileSync(
        agy.scenarioPath,
        JSON.stringify({
          acp: { tier: OTHER_TIER, turns: [] },
          login: { stdout: SIGN_IN_WORDS, readCode: true, exit: 0 },
        }),
      );
      await code.fill(CODE);
      await pressKey(code, "Enter");
      await expect
        .poll(() => started(agy.log()).slice(beforeAnother))
        .toEqual([
          ["acp", "--gemini-dir"],
          ["acp", "--login"],
          { code: CODE },
          ["acp", "--gemini-dir"],
        ]);
      // The tier the check read named the earlier sign-in; the row names the new one's.
      await expect(row).toContainText(OTHER_TIER, { timeout: 20_000 });
      await expect(row).not.toContainText(TIER);
    });
  } finally {
    await launched.close();
  }
});

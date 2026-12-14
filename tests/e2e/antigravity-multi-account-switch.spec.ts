import { readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { ANTIGRAVITY_MODELS } from "../../src/core/antigravity/antigravityModels";
import { TaskStore } from "../../src/core/storage/taskRecords";
import { ANTIGRAVITY_PROVIDER_ID, ANTIGRAVITY_SIGN_IN_WORDS } from "../../src/shared/antigravity";
import * as m from "../../src/shared/i18n/messages.generated";
import type { AgyCommandScenario } from "../helpers/agyCommandStandIn";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { ANTIGRAVITY_ON, agyHome, standInAgy } from "./agyStandIn";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { MOCK_KEY_PROVIDER_ID, mockProviderOverrideModelsJson } from "./mockModels";
import { SPAWN_PROMPT_MARKER, STEER_PROMPT_MARKER } from "./mockProvider";
import { reportLine, taskKey } from "./rails";
import { readSavedData } from "./savedData";
import { shownCard } from "./stack";
import { focusOn, pressKey } from "./windowKeys";

/**
 * INF-9071 part 3: connecting a second Antigravity account into its own folder
 * and switching active accounts when the active account runs out.
 *
 * Connects two Antigravity accounts ("Personal" active, "Work" inactive) via
 * Settings -> Intelligence with Google's terms warning before each sign-in,
 * verifies each row shows its user-given name and plan tier (never a Google
 * address) and each sign-in uses its own `--gemini-dir` folder, runs a crewmate
 * task on Personal until Personal hits `refusal` (`no_headroom`), observes
 * Work's allowance read once on run-out and the switch card offering Work,
 * clicks "Make Work active", and sees the task move to Work and complete its
 * next turn there.
 *
 * Uses isolated userData/HOME and stand-in `agy` (`tests/helpers/agyCommandStandIn.ts`),
 * with no real Google account or network. Portable across macOS and Linux.
 */

const SIGN_IN_LINK = "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=agy";
const SIGN_IN_WORDS = `Open this link in a browser to log in with Google:\n\n  ${SIGN_IN_LINK}\n\nThen paste the authorization code, or the full URL of the page you land on, and press Enter:\n`;
const CODE_FIRST = "4/0Abc-personal-code";
const CODE_SECOND = "4/0Abc-work-code";
const TIER = "Antigravity Starter Quota";
const TASK_TITLE = "Check Antigravity account switch";
/**
 * The first mate's account: an OpenRouter key the app's models.json points
 * at the stand-in provider, since Antigravity runs crewmates only
 * (INF-11256's plan) and cannot answer the first mate itself.
 */
const FIRSTMATE_ACCOUNT = "acct_openrouter_firstmate";

function seedFirstmateAccount(userDataDir: string) {
  seedAccountStore(userDataDir, MOCK_KEY_PROVIDER_ID, FIRSTMATE_ACCOUNT);
  seedAccountAuth(userDataDir, MOCK_KEY_PROVIDER_ID, FIRSTMATE_ACCOUNT, {
    [MOCK_KEY_PROVIDER_ID]: { type: "api_key", key: "sk-or-mock-key" },
  });
  seedAccountRegistry(userDataDir, [
    {
      id: FIRSTMATE_ACCOUNT,
      providerId: MOCK_KEY_PROVIDER_ID,
      kind: "api_key",
      label: "Keys",
      enabled: true,
      createdAt: Date.parse("2026-08-01T00:00:00Z"),
    },
  ]);
}

test("connects two Antigravity accounts, runs the active one out, clicks the switch card and moves work", async () => {
  test.setTimeout(3 * 60_000);
  const [model] = ANTIGRAVITY_MODELS;
  if (!model) throw new Error("No shipped Antigravity model.");
  const futureResetIso = new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString();
  const usageJson = readFileSync("tests/fixtures/antigravity/usage-report.json", "utf8").replace(
    /2026-11-19T\d{2}:\d{2}:\d{2}Z/g,
    futureResetIso,
  );
  const initialScenario: AgyCommandScenario = {
    acp: {
      tier: TIER,
      models: [{ id: model.id, name: model.name }],
      currentModel: model.id,
      turns: [
        [{ say: "First turn finished on Personal." }],
        [{ stop: "refusal" }],
        [{ say: "Resumed and finished on Work." }],
      ],
    },
    login: { stdout: SIGN_IN_WORDS, readCode: true, exit: 0 },
    print: { stdout: usageJson, exit: 0 },
  };
  const agy = standInAgy(initialScenario);
  const updateScenario = (next: AgyCommandScenario) =>
    writeFileSync(agy.scenarioPath, JSON.stringify(next));

  const userDataDir = scratchDir("infinitary-e2e-");
  seedFirstmateAccount(userDataDir);
  const launched = await launchApp({
    withMockProvider: true,
    modelsJson: mockProviderOverrideModelsJson,
    userDataDir,
    prepareHome: agyHome(agy),
    env: ANTIGRAVITY_ON,
  });
  try {
    const { app, page } = launched;
    await app.evaluate(({ shell }) => {
      shell.openExternal = async () => {};
    });
    const taskRecord = (id: string) =>
      readSavedData(userDataDir, (db) => new TaskStore(db).get(id));
    await resizeWindow(app, page, { width: 1280, height: 1000 });

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Intelligence", exact: true }).click();
    const list = page.locator("[data-subscriptions-list]");
    const chip = list.locator(`[data-connect-provider="${ANTIGRAVITY_PROVIDER_ID}"]`);
    const warning = list.locator(`[data-sign-in-warning="${ANTIGRAVITY_PROVIDER_ID}"]`);

    let personalId = "";
    let workId = "";

    await test.step("connect first Antigravity account (Personal, Active)", async () => {
      await expect(chip).toBeVisible({ timeout: 20_000 });
      await pressKey(chip, "Enter");
      await expect(warning).toBeVisible();
      const go = warning.getByRole("button", { name: ANTIGRAVITY_SIGN_IN_WORDS.go });
      await focusOn(go);
      await pressKey(go, "Enter");
      const code = list.getByPlaceholder("paste the code");
      await expect(code).toBeFocused({ timeout: 15_000 });
      await code.fill(CODE_FIRST);
      await pressKey(code, "Enter");

      await expect
        .poll(
          async () =>
            (await page.evaluate(() => window.infinitary.accounts.list())).filter(
              (a) => a.providerId === ANTIGRAVITY_PROVIDER_ID,
            ).length,
          { timeout: 20_000 },
        )
        .toBe(1);
      const accounts = await page.evaluate(() => window.infinitary.accounts.list());
      const first = accounts.find((a) => a.providerId === ANTIGRAVITY_PROVIDER_ID);
      if (!first) throw new Error("First Antigravity account missing.");
      personalId = first.id;

      // The OpenRouter key is already an account, so a new one asks where it is used first.
      const useOn = list.locator("[data-use-on]");
      const saveUseOn = useOn.getByRole("button", {
        name: m.projectsPickerSave(),
        exact: true,
      });
      await focusOn(saveUseOn);
      await pressKey(saveUseOn, "Enter");
      await expect(useOn).toHaveCount(0);

      const row = list.locator(`[data-account-row="${personalId}"]`);
      const name = row.getByRole("textbox");
      await expect(name).toBeFocused({ timeout: 15_000 });
      await page.keyboard.press("Enter");
      await expect(row).toContainText("Personal");
      // A lone account draws no one-at-a-time group: no stop and no tag (INF-9589's plan).
      await expect(row.locator("[data-one-active-stop]")).toHaveCount(0);
      // Add account offers Antigravity again after the first connects.
      await expect(chip).not.toHaveAttribute("aria-disabled", "true");
    });

    await test.step("adverse sign-in cases: Not now, no token file, and disabled chip while in flight", async () => {
      // 1. "Not now" closes the warning without starting a sign-in.
      const loginsBefore = agy
        .log()
        .filter(
          (e) => Array.isArray(e.args) && e.args[0] === "acp" && e.args.includes("--login"),
        ).length;
      await pressKey(chip, "Enter");
      await expect(warning).toBeVisible();
      const cancel = warning.getByRole("button", { name: ANTIGRAVITY_SIGN_IN_WORDS.notNow });
      await focusOn(cancel);
      await pressKey(cancel, "Enter");
      await expect(warning).toHaveCount(0);
      expect(
        agy
          .log()
          .filter((e) => Array.isArray(e.args) && e.args[0] === "acp" && e.args.includes("--login"))
          .length,
      ).toBe(loginsBefore);

      // 2. A login that exits 0 without writing a token file refuses to add a second account.
      updateScenario({
        ...initialScenario,
        login: { stdout: SIGN_IN_WORDS, readCode: true, writeToken: false, exit: 0 },
      });
      await pressKey(chip, "Enter");
      await expect(warning).toBeVisible();
      const go = warning.getByRole("button", { name: ANTIGRAVITY_SIGN_IN_WORDS.go });
      await focusOn(go);
      await pressKey(go, "Enter");
      const code = list.getByPlaceholder("paste the code");
      await expect(code).toBeFocused({ timeout: 15_000 });
      // While sign-in is in flight, a second Antigravity sign-in cannot start.
      await expect(chip).toBeDisabled();
      await code.fill(CODE_SECOND);
      await pressKey(code, "Enter");
      await expect(chip).toBeEnabled({ timeout: 15_000 });
      const afterMissingToken = (
        await page.evaluate(() => window.infinitary.accounts.list())
      ).filter((a) => a.providerId === ANTIGRAVITY_PROVIDER_ID);
      expect(afterMissingToken).toHaveLength(1);

      // Restore normal token-writing login for connecting Work.
      updateScenario(initialScenario);
    });

    await test.step("connect second Antigravity account (Work, inactive) in its own folder", async () => {
      await pressKey(chip, "Enter");
      await expect(warning).toBeVisible();
      const go = warning.getByRole("button", { name: ANTIGRAVITY_SIGN_IN_WORDS.go });
      await focusOn(go);
      await pressKey(go, "Enter");
      const code = list.getByPlaceholder("paste the code");
      await expect(code).toBeFocused({ timeout: 15_000 });
      await code.fill(CODE_SECOND);
      await pressKey(code, "Enter");

      await expect
        .poll(
          async () =>
            (await page.evaluate(() => window.infinitary.accounts.list())).filter(
              (a) => a.providerId === ANTIGRAVITY_PROVIDER_ID,
            ).length,
          { timeout: 20_000 },
        )
        .toBe(2);
      const accounts = await page.evaluate(() => window.infinitary.accounts.list());
      const second = accounts.find(
        (a) => a.providerId === ANTIGRAVITY_PROVIDER_ID && a.id !== personalId,
      );
      if (!second) throw new Error("Second Antigravity account missing.");
      workId = second.id;

      const useOn = list.locator("[data-use-on]");
      const saveUseOn = useOn.getByRole("button", {
        name: m.projectsPickerSave(),
        exact: true,
      });
      await focusOn(saveUseOn);
      await pressKey(saveUseOn, "Enter");
      await expect(useOn).toHaveCount(0);

      const workRow = list.locator(`[data-account-row="${workId}"]`);
      const name = workRow.getByRole("textbox");
      await expect(name).toBeFocused({ timeout: 15_000 });
      await name.fill("Work");
      await page.keyboard.press("Enter");
      await expect(workRow).toContainText("Work");
      // Two accounts draw one group: Personal's stop lit, Work's hollow and reading not active.
      await expect(
        list.locator(`[data-account-row="${personalId}"] [data-one-active-stop][data-lit]`),
      ).toBeVisible();
      await expect(workRow.locator("[data-one-active-stop]:not([data-lit])")).toBeVisible();
      await expect(workRow).toContainText(m.settingsSubscriptionsNotActive());

      // Both connected logins used separate `--gemini-dir` folders inside the vault.
      const loginDirs = agy
        .log()
        .filter((e) => Array.isArray(e.args) && e.args[0] === "acp" && e.args.includes("--login"))
        .map((e) => {
          const args = e.args as string[];
          return args[args.indexOf("--gemini-dir") + 1];
        });
      const personalLoginDir = loginDirs.find((dir) => dir?.includes(personalId));
      const workLoginDir = loginDirs.find((dir) => dir?.includes(workId));
      expect(personalLoginDir).toBeTruthy();
      expect(workLoginDir).toBeTruthy();
      expect(personalLoginDir).not.toBe(workLoginDir);
    });

    await test.step("run a task on Personal, exhaust Personal, click switch card, and see work move to Work", async () => {
      // Nothing is placed: the first mate takes the Auto pick on the OpenRouter
      // key, which has no starter rows beside Antigravity's, and a pin sends
      // crewmate tasks to Antigravity.
      await page.evaluate(
        ([agyProvider, modelId]) =>
          window.infinitary.settings.setRouting({
            dynamicRouting: true,
            pins: [{ provider: agyProvider, id: modelId }],
          }),
        [ANTIGRAVITY_PROVIDER_ID, model.id] as const,
      );

      // Close Settings back to the main stage.
      await page.getByRole("button", { name: "Back", exact: true }).click();
      const input = page.getByRole("textbox", { name: "Task prompt" });
      await expect(input).toBeEnabled({ timeout: 20_000 });
      await input.click();
      await input.fill(`${SPAWN_PROMPT_MARKER} ${TASK_TITLE}`);
      await input.press("Enter");
      const key = await taskKey(page, TASK_TITLE);

      const taskId = await expect
        .poll(
          async () =>
            (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
              (task) => task.title === TASK_TITLE,
            )?.id,
          { timeout: 30_000 },
        )
        .toBeTruthy()
        .then(async () => {
          const board = await page.evaluate(() => window.infinitary.tasks.board());
          const found = board.tasks.find((task) => task.title === TASK_TITLE);
          if (!found) throw new Error(`Task ${TASK_TITLE} not found on board.`);
          return found.id;
        });

      await expect.poll(() => taskRecord(taskId)?.accountId, { timeout: 30_000 }).toBe(personalId);
      await expect.poll(() => taskRecord(taskId)?.activity, { timeout: 30_000 }).toBe("idle");

      // Record usage reads of Work before Personal runs out.
      const workUsageReads = () =>
        agy
          .log()
          .filter(
            (e) =>
              Array.isArray(e.args) &&
              e.args[0] === "-p" &&
              typeof (e as { env?: { HOME?: string } }).env?.HOME === "string" &&
              ((e as { env?: { HOME?: string } }).env?.HOME ?? "").includes(workId),
          ).length;
      const beforeRunOutWorkReads = workUsageReads();

      // Steer Personal into turn 2 (`stop: "refusal"` -> no_headroom).
      await input.click();
      await input.fill(`${STEER_PROMPT_MARKER}${TASK_TITLE}: Continue on the next step.`);
      await input.press("Enter");

      // Run-out reads Work's allowance once so the switch card can name Work.
      await expect.poll(workUsageReads, { timeout: 30_000 }).toBe(beforeRunOutWorkReads + 1);

      const cardTitle = m.cardAccountSwitchActiveTitle({
        to: "Work",
        provider: "Antigravity",
      });
      const card = shownCard(page, cardTitle);
      await expect(card).toBeVisible({ timeout: 30_000 });
      // Confirm Work's allowance was read only once for this run-out episode.
      expect(workUsageReads()).toBe(beforeRunOutWorkReads + 1);

      await card
        .getByRole("button", { name: m.cardAccountSwitchActiveMake({ to: "Work" }) })
        .click();

      // Work becomes the active account, the task moves to Work, and its next turn finishes there.
      await expect.poll(() => taskRecord(taskId)?.accountId, { timeout: 30_000 }).toBe(workId);
      await expect
        .poll(
          async () => {
            const accounts = await page.evaluate(() => window.infinitary.accounts.list());
            return accounts.find((a) => a.id === workId)?.pinned;
          },
          { timeout: 20_000 },
        )
        .toBe(true);
      await expect(
        reportLine(page, key).filter({ hasText: "Resumed and finished on Work." }),
      ).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => taskRecord(taskId)?.activity, { timeout: 30_000 }).toBe("idle");
    });
  } finally {
    await launched.close();
  }
});

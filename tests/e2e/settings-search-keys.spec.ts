import { expect, type Locator, type Page, test } from "@playwright/test";
import * as m from "@shared/i18n/messages.generated";
import { INBOX_WORDS } from "../../src/shared/integrations";
import { launchApp } from "./launch";
import { settingRow, settingsSection } from "./settings";
import {
  commandSearch,
  focusOn,
  pressWindowKey,
  runFromSearch,
  typeInto,
  untilFocused,
} from "./windowKeys";

/**
 * Outside request #385's approved plan, part 3: a setting is found by its
 * words in command search - from ⌘K, from Find a setting, or from the search
 * field over Settings' section list - and Enter opens Settings at that row,
 * in view, its control focused and the row marked, as a card's Settings
 * button lands; the control itself stays the person's press. The data is
 * the hermetic launcher's own; each step's signal is the search's rows, the
 * landed row's mark and where focus is.
 */

/** Command search on Settings' rows alone, as Find a setting and Settings' field open it. */
function settingSearch(page: Page) {
  const dialog = page.getByRole("dialog", { name: m.shellSettingSearchLabel(), exact: true });
  return {
    dialog,
    field: dialog.getByRole("combobox"),
    rows: dialog.getByRole("option"),
    row: (item: string) => dialog.locator(`[role="option"][data-command-setting="${item}"]`),
  };
}

/** Moves the search's choice down to `row`, as a person does with ↓. */
async function chooseDown(page: Page, rows: Locator, row: Locator): Promise<void> {
  const count = await rows.count();
  for (let i = 0; i < count && (await row.getAttribute("aria-selected")) !== "true"; i++)
    await page.keyboard.press("ArrowDown");
  await expect(row).toHaveAttribute("aria-selected", "true");
}

test("⌘K, Find a setting and Settings' field find a setting by its words and land on it", async () => {
  const { app, page, close } = await launchApp();
  try {
    await test.step("⌘K lists no setting before words are typed, then finds the Infinitary command by inbox", async () => {
      const search = commandSearch(page);
      await pressWindowKey(app, "k", ["meta"]);
      await untilFocused(search.field);
      await expect(search.rows.first()).toBeVisible();
      await expect(search.dialog.locator("[data-command-setting]")).toHaveCount(0);

      await typeInto(search.field, "inbox");
      const inbox = search.dialog.locator('[role="option"][data-command-setting="inbox"]');
      await expect(inbox).toContainText(INBOX_WORDS.title);
      await expect(inbox).toHaveAttribute("data-command-setting-section", "integrations");
      await expect(search.dialog.locator("[data-command-settings]")).toHaveText(
        m.shellSettingSearchGroup(),
      );
      await chooseDown(page, search.rows, inbox);
      await page.keyboard.press("Enter");
      await expect(search.dialog).toHaveCount(0);

      const row = settingsSection(page, "integrations").locator('[data-setting="inbox"]');
      const toggle = row.getByRole("switch", { name: INBOX_WORDS.toggle });
      await expect(toggle).toBeFocused();
      await expect(row).toHaveAttribute("data-setting-landed", "on");
      await expect(toggle).not.toBeChecked();
    });

    await test.step("a word no setting holds lists none", async () => {
      const search = commandSearch(page);
      await pressWindowKey(app, "k", ["meta"]);
      await untilFocused(search.field);
      await typeInto(search.field, "quantum");
      await expect(search.dialog.locator("[data-command-setting]")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(search.dialog).toHaveCount(0);
    });

    await test.step("Find a setting lists only settings, and the arrows and Enter land on Theme", async () => {
      await runFromSearch(app, page, "settings.find");
      const search = settingSearch(page);
      await untilFocused(search.field);
      await expect(search.row("theme")).toBeVisible();
      const all = await search.rows.count();
      await expect(search.dialog.locator("[data-command-setting]")).toHaveCount(all);

      await typeInto(search.field, "theme");
      await expect(search.rows).toHaveCount(1);
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowUp");
      await expect(search.row("theme")).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Enter");
      await expect(search.dialog).toHaveCount(0);
      await expect(settingRow(page, "theme")).toHaveAttribute("data-setting-landed", "on");
      await expect(settingsSection(page, "appearance")).toBeVisible();
    });

    await test.step("every setting Find a setting lists is drawn in its section on this computer", async () => {
      await runFromSearch(app, page, "settings.find");
      const search = settingSearch(page);
      await untilFocused(search.field);
      await expect(search.row("theme")).toBeVisible();
      const listed = await search.dialog.locator("[data-command-setting]").evaluateAll((rows) =>
        rows.map((row) => ({
          section: row.getAttribute("data-command-setting-section") ?? "",
          item: row.getAttribute("data-command-setting") ?? "",
        })),
      );
      await page.keyboard.press("Escape");
      await expect(search.dialog).toHaveCount(0);
      for (const section of new Set(listed.map((row) => row.section))) {
        await page.locator(`[data-settings-tab="${section}"]`).click();
        const drawn = settingsSection(page, section);
        await expect(drawn).toBeVisible();
        for (const { item } of listed.filter((row) => row.section === section))
          await expect(
            drawn.locator(`[data-setting="${item}"]`).first(),
            `${section} › ${item}`,
          ).toBeAttached();
      }
    });

    await test.step("Settings' search field is the Tab stop before the sections, and reaching it opens nothing", async () => {
      const field = page.getByRole("searchbox", { name: m.commandSettingsFind(), exact: true });
      const chosen = page.locator('[data-settings-tabs] [aria-selected="true"]');
      await focusOn(chosen);
      await page.keyboard.press("Shift+Tab");
      await expect(field).toBeFocused();
      await expect(settingSearch(page).dialog).toHaveCount(0);
      await page.keyboard.press("Tab");
      await expect(chosen).toBeFocused();
    });

    await test.step("typing in the field opens the search with those words, and Escape gives focus back to it", async () => {
      const field = page.getByRole("searchbox", { name: m.commandSettingsFind(), exact: true });
      const search = settingSearch(page);
      await focusOn(field);
      await typeInto(field, "volume");
      await expect(search.field).toHaveValue("volume");
      await expect(search.row("ambient-volume")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(search.dialog).toHaveCount(0);
      await expect(field).toBeFocused();
      await expect(field).toHaveValue("");

      await typeInto(field, "notify");
      await expect(search.field).toHaveValue("notify");
      await expect(search.row("notifications")).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Enter");
      await expect(search.dialog).toHaveCount(0);
      await expect(settingRow(page, "notifications")).toHaveAttribute("data-setting-landed", "on");
      await expect(settingsSection(page, "general")).toBeVisible();
    });
  } finally {
    await close();
  }
});

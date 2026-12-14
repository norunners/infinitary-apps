import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { userHookScript, userHooksHome, writeUserHookScript } from "./hooksFixtures";
import { launchApp } from "./launch";
import { settingRow, settingsSection } from "./settings";
import { pressKey, pressWindowKey } from "./windowKeys";

// INF-11292's approved plan, part personal-hooks, from outside request #422:
// Settings, General's Hooks row is off by default; turned on, it lists each
// hook with the exact command and each file it names with a fingerprint and a
// way to read it, says where hooks run, and
// nothing runs until the person presses Turn on. A changed source shows
// Changed beside the approved copy until turned on again. Every feature
// works from the keyboard (AGENTS.md).

function hooksView(page: Page) {
  return page.evaluate(() => window.infinitary.settings.getHooks());
}

async function openGeneral(page: Page, app: Parameters<typeof pressWindowKey>[0]) {
  await pressWindowKey(app, ",", ["meta"]);
  await expect(settingsSection(page, "general")).toBeVisible();
}

test("Hooks lists exactly what would run, runs nothing until Turn on, and shows a changed source", async () => {
  const app = await launchApp({
    withMockProvider: true,
    prepareHome: userHooksHome((guard) => ({
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: `${guard} --strict` }] }],
      Stop: [{ hooks: [{ type: "command", command: "say done" }] }],
    })),
  });
  const home = app.homeDir;
  const script = userHookScript(home);
  try {
    const { page } = app;
    const row = settingRow(page, "hooks");
    const toggle = row.getByRole("switch", { name: m.settingsHooks() });
    const guard = row.locator("[data-hook]").filter({ hasText: `${script} --strict` });

    await test.step("off by default, with no list", async () => {
      await openGeneral(page, app.app);
      await expect(toggle).not.toBeChecked();
      await expect(row.locator("[data-hooks-list]")).toHaveCount(0);
      expect((await hooksView(page)).enabled).toBe(false);
    });

    await test.step("turned on from the keyboard, it lists the command, its file and fingerprint, and runs none", async () => {
      await pressKey(toggle, "Space");
      await expect(toggle).toBeChecked();
      await expect(guard).toHaveAttribute("data-hook-state", "off");
      await expect(guard.locator("[data-hook-command]")).toHaveText(`${script} --strict`);
      const view = await hooksView(page);
      const found = view.rows.find((each) => each.hook.event === "PreToolUse");
      const sha = found?.hook.files[0]?.sha256 ?? "";
      expect(sha).toMatch(/^[0-9a-f]{64}$/);
      const file = guard.locator(`[data-hook-file="${sha}"]`);
      await expect(file).toContainText(sha.slice(0, 16));
      await pressKey(
        file.getByRole("button", { name: m.settingsHooksReadFile(), exact: true }),
        "Enter",
      );
      await expect(file.locator("[data-hook-file-text]")).toHaveText(readFileSync(script, "utf8"));
      await expect(row).toContainText(m.settingsHooksWhere());
      await expect(guard).toContainText(m.settingsHooksTimeLimit({ seconds: "60" }));
      await expect(guard).toContainText(m.settingsHooksSourceUser());
      await expect(
        row.locator('[data-hook-state="not-run"]').filter({ hasText: "say done" }),
      ).toContainText(m.settingsHooksNotRunEvent());
      expect(view.rows.map((each) => each.state)).toEqual(["off", "off"]);
    });

    await test.step("Turn on from the keyboard turns it on", async () => {
      const turnOn = guard.getByRole("button", { name: m.settingsHooksTurnOn(), exact: true });
      await pressKey(turnOn, "Enter");
      await expect(guard).toHaveAttribute("data-hook-state", "on");
      const view = await hooksView(page);
      expect(view.rows.find((each) => each.hook.event === "PreToolUse")?.state).toBe("on");
    });

    await test.step("a changed source shows Changed beside the copy that keeps running", async () => {
      const pre = async () =>
        (await hooksView(page)).rows.find((each) => each.hook.event === "PreToolUse");
      const before = (await pre())?.hook.files[0]?.sha256;
      writeUserHookScript(home, "cat >/dev/null; exit 2");
      await pressKey(
        guard.getByRole("button", { name: m.settingsHooksTurnOff(), exact: true }),
        "Escape",
      );
      await openGeneral(page, app.app);
      await expect(guard).toHaveAttribute("data-hook-state", "changed");
      await expect(
        guard.locator(`[data-hook-approved] [data-hook-file="${before}"]`),
      ).toBeVisible();
      const again = guard.getByRole("button", { name: m.settingsHooksTurnOnAgain(), exact: true });
      await pressKey(again, "Enter");
      await expect(guard).toHaveAttribute("data-hook-state", "on");
      expect((await pre())?.approved).toBeUndefined();
      expect((await pre())?.hook.files[0]?.sha256).not.toBe(before);
    });
  } finally {
    await app.close();
  }
});

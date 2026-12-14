import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { settingRow, settingsSection } from "./settings";
import { pressWindowKey } from "./windowKeys";

// The approved enterprise controls plan's policy reader (docs/managed-policy.md):
// an administrator's policy, read from places only an administrator writes,
// where the strictest value of every source wins, a source that is there but
// unreadable turns both switches on and is named (the captain's answer
// "unreadable"), every change applies at once both ways, and Settings ->
// General shows read-only rows only on a managed computer (the captain's
// answer "person-switch": managed-only).

function writePolicy(folder: string, name: string, value: unknown): void {
  writeFileSync(join(folder, name), typeof value === "string" ? value : JSON.stringify(value));
}

function section(page: Page) {
  return settingsSection(page, "general").locator("[data-policy-section]");
}

test("Administrator policy: read-only rows on a managed computer, the strictest source wins, unreadable turns both off, and changes apply both ways", async () => {
  const policyDir = scratchDir("infinitary-policy-");
  const app = await launchApp({ env: { INFINITARY_MANAGED_POLICY_DIR: policyDir } });
  try {
    const { page } = app;
    await pressWindowKey(app.app, ",", ["meta"]);
    await expect(settingsSection(page, "general")).toBeVisible();

    await test.step("a computer with no source shows no organization section", async () => {
      // The section waits on the read; Sharing below it is drawn by then.
      await expect(settingRow(page, "diagnostics")).toBeVisible();
      await expect(section(page)).toHaveCount(0);
      expect(await page.evaluate(() => window.infinitary.policy.get())).toEqual({
        sources: [],
        effective: { disableBrowser: false, disableRemoteAccess: false },
      });
    });

    const file = join(policyDir, "managed-policy.json");
    await test.step("a policy file turns both off, named as the source, with no switch", async () => {
      writePolicy(policyDir, "managed-policy.json", {
        disableBrowser: true,
        disableRemoteAccess: true,
      });
      await expect(section(page)).toBeVisible();
      await expect(section(page)).toContainText(m.settingsPolicyHeading());
      for (const key of ["disableBrowser", "disableRemoteAccess"]) {
        const row = settingRow(page, `policy-${key}`);
        await expect(row.locator("[data-policy-value]")).toHaveAttribute(
          "data-policy-value",
          "off",
        );
        await expect(row.locator("[data-policy-source]")).toHaveText(
          m.settingsPolicyFrom({ sources: file }),
        );
      }
      await expect(
        section(page).locator('input, button, select, [role="switch"], [tabindex]'),
      ).toHaveCount(0);
      await page.screenshot({ path: test.info().outputPath("managed-rows.png") });
    });

    await test.step("removing a key brings its part back without a restart", async () => {
      writePolicy(policyDir, "managed-policy.json", { disableRemoteAccess: true });
      await expect(settingRow(page, "policy-disableBrowser")).toHaveCount(0);
      await expect(
        settingRow(page, "policy-disableRemoteAccess").locator("[data-policy-value]"),
      ).toHaveAttribute("data-policy-value", "off");
    });

    await test.step("deleting the file leaves the computer unmanaged", async () => {
      rmSync(file);
      await expect(section(page)).toHaveCount(0);
    });

    await test.step("writing it again turns both off again", async () => {
      writePolicy(policyDir, "managed-policy.json", {
        disableBrowser: true,
        disableRemoteAccess: true,
      });
      await expect(settingRow(page, "policy-disableBrowser")).toBeVisible();
      await expect(settingRow(page, "policy-disableRemoteAccess")).toBeVisible();
    });

    await test.step("a drop-in cannot loosen the file, and its unknown key is listed, not applied", async () => {
      writePolicy(policyDir, "managed-policy.json", { disableBrowser: true });
      const dropIn = join(policyDir, "managed-policy.d");
      mkdirSync(dropIn);
      writePolicy(dropIn, "20-team.json", { disableBrowser: false, allowTelemetry: true });
      const unknown = settingRow(page, "policy-unknown");
      await expect(unknown).toContainText(
        m.settingsPolicyUnknownDescription({ keys: "allowTelemetry" }),
      );
      await expect(unknown.locator("[data-policy-source]")).toHaveText(
        join(dropIn, "20-team.json"),
      );
      const browser = settingRow(page, "policy-disableBrowser");
      await expect(browser.locator("[data-policy-value]")).toHaveAttribute(
        "data-policy-value",
        "off",
      );
      // The drop-in names the key too, but only the file turned it off.
      await expect(browser.locator("[data-policy-source]")).toHaveText(
        m.settingsPolicyFrom({ sources: file }),
      );
      await expect(settingRow(page, "policy-disableRemoteAccess")).toHaveCount(0);
      expect((await page.evaluate(() => window.infinitary.policy.get())).effective).toEqual({
        disableBrowser: true,
        disableRemoteAccess: false,
      });
      rmSync(dropIn, { recursive: true });
      await expect(unknown).toHaveCount(0);
    });

    await test.step("a file that is not JSON turns both off and is named", async () => {
      writePolicy(policyDir, "managed-policy.json", "{ disableBrowser: true");
      const unreadable = settingRow(page, "policy-unreadable");
      await expect(unreadable.locator("[data-policy-source]")).toHaveText(file);
      for (const key of ["disableBrowser", "disableRemoteAccess"])
        await expect(
          settingRow(page, `policy-${key}`).locator("[data-policy-value]"),
        ).toHaveAttribute("data-policy-value", "off");
      await page.screenshot({ path: test.info().outputPath("unreadable-json.png") });
    });

    await test.step("a known key that is not a boolean turns both off too", async () => {
      writePolicy(policyDir, "managed-policy.json", { disableBrowser: "yes" });
      await expect
        .poll(async () => (await page.evaluate(() => window.infinitary.policy.get())).sources)
        .toEqual([
          { kind: "file", location: file, state: "unreadable", values: {}, unknownKeys: [] },
        ]);
      await expect(settingRow(page, "policy-unreadable")).toBeVisible();
      for (const key of ["disableBrowser", "disableRemoteAccess"])
        await expect(
          settingRow(page, `policy-${key}`).locator("[data-policy-value]"),
        ).toHaveAttribute("data-policy-value", "off");
    });

    await test.step("fixing the file applies at once", async () => {
      writePolicy(policyDir, "managed-policy.json", { disableBrowser: false });
      await expect(settingRow(page, "policy-unreadable")).toHaveCount(0);
      const browser = settingRow(page, "policy-disableBrowser");
      await expect(browser.locator("[data-policy-value]")).toHaveAttribute(
        "data-policy-value",
        "allowed",
      );
      await expect(settingRow(page, "policy-disableRemoteAccess")).toHaveCount(0);
    });
  } finally {
    await app.close();
  }
});

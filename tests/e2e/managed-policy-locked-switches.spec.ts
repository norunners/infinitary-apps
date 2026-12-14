import { rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { settingRow, settingsSection } from "./settings";
import { usageTab } from "./usage";
import { pressKey, pressWindowKey, runFromSearch } from "./windowKeys";

// The approved policy plan's part policy-locked-switches (docs/managed-policy.md):
// disableDiagnostics turns Diagnostics off and drops its install ID and what
// waits; disableUsageConnection stops the person's own reporting connection,
// which cannot be added or edited but keeps Remove; each locked row shows its
// value and source in place of its control; every writer refuses naming the
// organization; and a source that is there but unreadable locks both.

/** A local endpoint that answers every request; Diagnostics and the connection need somewhere to point. */
async function startEndpoint() {
  const server = createServer((request, response) => {
    request.resume();
    request.on("end", () => response.end("{}"));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, close: () => new Promise<void>((done) => server.close(() => done())) };
}

function sharing(page: Page) {
  return page.evaluate(() => window.infinitary.settings.getSharing());
}

function intelligence(page: Page) {
  return page.locator('[role="tab"][id$="-tab-subscriptions"]');
}

function general(page: Page) {
  return page.locator('[role="tab"][id$="-tab-general"]');
}

test("Administrator policy: Diagnostics and the person's reporting connection, locked in place with their source", async () => {
  const endpoint = await startEndpoint();
  const policyDir = scratchDir("infinitary-policy-switches-");
  const file = join(policyDir, "managed-policy.json");
  const app = await launchApp({
    env: {
      INFINITARY_MANAGED_POLICY_DIR: policyDir,
      INFINITARY_UMAMI_HOST: endpoint.url,
      INFINITARY_UMAMI_WEBSITE_ID: "e2e-site",
    },
  });
  try {
    const { page } = app;
    const diagnostics = settingRow(page, "diagnostics");
    const connection = settingRow(page, "usage-connection");
    let installId = "";

    await test.step("unmanaged, Diagnostics holds an install ID and the launch events wait", async () => {
      await page.evaluate(
        (url) =>
          window.infinitary.settings.saveUsageConnection({
            endpoint: url,
            format: "standard",
            headers: [],
          }),
        endpoint.url,
      );
      const view = await sharing(page);
      expect(view.diagnostics.enabled).toBe(true);
      installId = view.diagnostics.installId as string;
      expect(installId).toBeTruthy();
      await expect
        .poll(async () => (await sharing(page)).diagnostics.pending.length)
        .toBeGreaterThan(0);
    });

    await test.step("the policy turns both off: Diagnostics shows Off with its source and keeps nothing", async () => {
      writeFileSync(
        file,
        JSON.stringify({ disableDiagnostics: true, disableUsageConnection: true }),
      );
      await pressWindowKey(app.app, ",", ["meta"]);
      await expect(settingsSection(page, "general")).toBeVisible();
      await expect(diagnostics.locator("[data-policy-locked-value]")).toHaveText(
        m.settingsPolicyOff(),
      );
      await expect(diagnostics.locator('[data-policy-locked="disableDiagnostics"]')).toHaveText(
        m.settingsPolicyLockedFrom({ sources: file }),
      );
      await expect(diagnostics.locator('[role="switch"]')).toHaveCount(0);
      await expect(diagnostics).toContainText(m.settingsSharingDiagnosticsLocked());
      const view = await sharing(page);
      expect(view.diagnosticsLocked).toBe(true);
      expect(view.diagnostics.installId).toBeNull();
      expect(view.diagnostics.pending).toEqual([]);
      expect(
        (await page.evaluate(() => window.infinitary.settings.sharingPreview())).diagnostics
          .pending,
      ).toEqual([]);
      for (const key of ["disableDiagnostics", "disableUsageConnection"])
        await expect(
          settingRow(page, `policy-${key}`).locator("[data-policy-value]"),
        ).toHaveAttribute("data-policy-value", "off");
    });

    await test.step("turning Diagnostics on is refused, naming the organization", async () => {
      const refused = await page.evaluate(() =>
        window.infinitary.settings.setSharing("diagnostics", true).then(
          () => "",
          (error: Error) => error.message,
        ),
      );
      expect(refused).toContain(
        m.settingsPolicyRefused({ setting: m.settingsPolicyDiagnostics() }),
      );
    });

    await test.step("the saved connection shows stopped, with Remove and no Edit, and a save is refused", async () => {
      await intelligence(page).click();
      await expect(connection).toBeVisible();
      await expect(connection).toContainText(
        m.settingsUsageConnectionLockedSaved({ host: new URL(endpoint.url).host }),
      );
      await expect(connection.locator('[data-policy-locked="disableUsageConnection"]')).toHaveText(
        m.settingsPolicyLockedFrom({ sources: file }),
      );
      await expect(connection.locator("[data-usage-connection-edit]")).toHaveCount(0);
      await expect(connection.locator("[data-usage-connection-add]")).toHaveCount(0);
      await expect(connection.locator("[data-usage-connection-remove]")).toBeVisible();
      const refused = await page.evaluate(
        (url) =>
          window.infinitary.settings
            .saveUsageConnection({ endpoint: url, format: "standard", headers: [] })
            .then(
              () => "",
              (error: Error) => error.message,
            ),
        endpoint.url,
      );
      expect(refused).toContain(
        m.settingsPolicyRefused({ setting: m.settingsPolicyUsageConnection() }),
      );
    });

    await test.step("Settings → Usage names no reporting connection while it is stopped", async () => {
      await runFromSearch(app.app, page, "settings.usage");
      await expect(usageTab(page).section).toBeVisible();
      await expect(usageTab(page).section.locator("[data-usage-reporting-connection]")).toHaveCount(
        0,
      );
    });

    await test.step("Remove, by keys, forgets it, and the row offers no Add", async () => {
      await intelligence(page).click();
      await pressKey(
        connection.getByRole("button", { name: m.settingsUsageConnectionRemove() }),
        "Enter",
      );
      const confirm = connection.getByRole("button", {
        name: m.settingsUsageConnectionRemoveConfirm(),
      });
      await expect(confirm).toBeFocused();
      await pressKey(confirm, "Enter");
      await expect(connection).toContainText(m.settingsUsageConnectionLockedNone());
      await expect(connection.locator("button")).toHaveCount(0);
      expect(await page.evaluate(() => window.infinitary.settings.getUsageConnection())).toBeNull();
    });

    await test.step("a policy file that is not JSON locks both and is named", async () => {
      writeFileSync(file, "{ disableDiagnostics: true");
      await expect(connection).toContainText(m.settingsUsageConnectionLockedNone());
      await general(page).click();
      await expect(
        settingRow(page, "policy-unreadable").locator("[data-policy-source]"),
      ).toHaveText(file);
      await expect(diagnostics.locator("[data-policy-locked-value]")).toHaveText(
        m.settingsPolicyOff(),
      );
    });

    await test.step("an empty policy gives both back: the switch on as left, under a new install ID", async () => {
      writeFileSync(file, "{}");
      await expect(diagnostics.locator('[role="switch"]')).toHaveAttribute("aria-checked", "true");
      const view = await sharing(page);
      expect(view.diagnosticsLocked).toBeUndefined();
      expect(view.diagnostics.installId).toBeTruthy();
      expect(view.diagnostics.installId).not.toBe(installId);
      await intelligence(page).click();
      await expect(connection.locator("[data-usage-connection-add]")).toBeVisible();
      rmSync(file);
    });
  } finally {
    await app.close();
    await endpoint.close();
  }
});

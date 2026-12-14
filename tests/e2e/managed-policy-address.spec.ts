import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { NO_POLICY } from "../../src/shared/managedPolicy";
import { collectorTlsFixture } from "../helpers/collectorTlsFixture";
import {
  namePolicyAddress,
  policyServer,
  type SigningKey,
  signedAnswer,
  signingKey,
} from "../helpers/policyAddressStandIn";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { arrangeMacUpdates } from "./macUpdateFixture";
import { heroShot, regionShot } from "./pictures";
import { settingRow, settingsSection } from "./settings";
import { pressWindowKey } from "./windowKeys";

// The approved policy address plan (docs/managed-policy.md, "A policy
// address"): a policy file on the computer names an HTTPS address and pins
// its signing key; the app reads the signed policy there, applies it as one
// more source, and Settings names the address, the serial and the last
// answer. An answer no pinned key signed makes the address unreadable,
// which turns every switch on and says why in Settings.
//
// The address is a real local HTTPS server on certificates OpenSSL made for
// the run; the app trusts their authority only through NODE_EXTRA_CA_CERTS,
// which the computer's trusted list (`computerRoots`) adds to Node's own.

function serve(
  server: Awaited<ReturnType<typeof policyServer>>,
  key: SigningKey,
  policy: Record<string, unknown>,
) {
  const body = signedAnswer(key, policy);
  server.answer((_, response) => {
    response.setHeader("content-type", "application/json");
    response.end(body);
  });
}

test("Policy address: a signed policy applies as a source Settings names, and a copy no pinned key signed turns every switch off", async () => {
  const tls = collectorTlsFixture(scratchDir("infinitary-policy-address-tls-"));
  const server = await policyServer(tls);
  const key = signingKey();
  serve(server, key, { serial: 3, disableBrowser: true });
  const policyDir = scratchDir("infinitary-policy-");
  namePolicyAddress(policyDir, server.url, [key.publicKey]);
  const app = await launchApp({
    env: { INFINITARY_MANAGED_POLICY_DIR: policyDir, NODE_EXTRA_CA_CERTS: tls.caPath },
  });
  try {
    const { page } = app;
    await resizeWindow(app.app, page, { width: 1280, height: 1000 });
    await pressWindowKey(app.app, ",", ["meta"]);
    await expect(settingsSection(page, "general")).toBeVisible();
    const addressRow = settingRow(page, "policy-address");

    await test.step("the signed policy turns task browsers off, from the address", async () => {
      await expect(addressRow.locator("[data-policy-address-state]")).toHaveAttribute(
        "data-policy-address-state",
        "read",
      );
      await expect(addressRow).toContainText(m.settingsPolicyAddressSerial({ serial: "3" }));
      await expect(addressRow.locator("[data-policy-source]")).toHaveText(server.url);
      const browser = settingRow(page, "policy-disableBrowser");
      await expect(browser.locator("[data-policy-value]")).toHaveAttribute(
        "data-policy-value",
        "off",
      );
      await expect(browser.locator("[data-policy-source]")).toHaveText(
        m.settingsPolicyFrom({ sources: server.url }),
      );
      const effective = (await page.evaluate(() => window.infinitary.policy.get())).effective;
      expect(effective).toEqual({ ...NO_POLICY, disableBrowser: true });
      expect(server.seen[0]?.headers["user-agent"]).toMatch(/^Infinitary\/\S+$/);
      expect(server.seen[0]?.headers.cookie).toBeUndefined();
      const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
      if (evidence) {
        const section = settingsSection(page, "general").locator("[data-policy-section]");
        await regionShot(section, join(evidence, "policy-address-applied.png"));
        await heroShot(app.app, page, { region: section, anchors: [], name: "policy-address" });
      }
    });

    await test.step("an answer no pinned key signed makes the address unreadable and turns every switch on", async () => {
      serve(server, signingKey(), { serial: 4 });
      // A changed refresh names the address anew, so it is read again now.
      namePolicyAddress(policyDir, server.url, [key.publicKey], { policyRefreshMinutes: 30 });
      await expect(addressRow.locator("[data-policy-address-state]")).toHaveAttribute(
        "data-policy-address-state",
        "unreadable",
        { timeout: 45_000 },
      );
      await expect(addressRow).toContainText(m.settingsPolicyAddressSignature());
      await expect(addressRow).toContainText(m.settingsPolicyAddressLocked());
      for (const policyKey of ["disableBrowser", "disableRemoteAccess", "disableDiagnostics"])
        await expect(
          settingRow(page, `policy-${policyKey}`).locator("[data-policy-value]"),
        ).toHaveAttribute("data-policy-value", "off");
      const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
      if (evidence) {
        writeFileSync(
          join(evidence, "policy-address-refused.json"),
          JSON.stringify(await page.evaluate(() => window.infinitary.policy.get()), null, 2),
        );
        // Every switch on adds a row for each policy key, taller than the first picture's window.
        await resizeWindow(app.app, page, { width: 1280, height: 1400 });
        await regionShot(
          settingsSection(page, "general").locator("[data-policy-section]"),
          join(evidence, "policy-address-refused.png"),
        );
      }
    });
  } finally {
    await app.close();
    await server.close();
  }
});

// docs/managed-policy.md, "The update channel" and "The runbooks key": a
// policy address is one more source, so a channel or runbook lock it alone
// sets shows on the same rows as one from a file on the computer, names the
// address as its source, and refuses a change.
test("Policy address: a channel and a runbook it alone locks show the address as their source and refuse a change", async () => {
  const tls = collectorTlsFixture(scratchDir("infinitary-policy-address-tls-"));
  const server = await policyServer(tls);
  const key = signingKey();
  serve(server, key, { serial: 1, updateChannel: "stable", runbooks: { lessons: false } });
  const policyDir = scratchDir("infinitary-policy-");
  namePolicyAddress(policyDir, server.url, [key.publicKey]);
  const app = await launchApp({
    env: { INFINITARY_MANAGED_POLICY_DIR: policyDir, NODE_EXTRA_CA_CERTS: tls.caPath },
  });
  try {
    const { page } = app;
    // A copy with no updater of its own refuses every channel change before
    // reading the policy; a Mac copy's updater reads the lock.
    await arrangeMacUpdates(app, "0.5.1-alpha.9", { stable: "0.5.0" });
    await expect
      .poll(async () => (await page.evaluate(() => window.infinitary.policy.get())).effective)
      .toMatchObject({ updateChannel: "stable", runbooks: { lessons: false } });
    await resizeWindow(app.app, page, { width: 1280, height: 1000 });
    await pressWindowKey(app.app, ",", ["meta"]);
    await expect(settingsSection(page, "general")).toBeVisible();
    const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;

    await test.step("the Update channel row reads Stable from the address, with no choice", async () => {
      const row = settingRow(page, "update-channel");
      await expect(row.locator("[data-policy-locked-value]")).toHaveText("Stable");
      await expect(row.locator('[data-policy-locked="updateChannel"]')).toHaveText(
        m.settingsPolicyLockedFrom({ sources: server.url }),
      );
      await expect(row.getByRole("radio")).toHaveCount(0);
      await expect(
        page.evaluate(() => window.infinitary.update.setChannel("alpha")),
      ).rejects.toThrow(m.settingsPolicyRefused({ setting: m.settingsPolicyUpdateChannel() }));
      if (evidence) await regionShot(row, join(evidence, "policy-address-channel.png"));
    });

    await test.step("the Lessons runbook reads Off from the address, with no switch", async () => {
      await page.getByRole("tab", { name: "Runbooks", exact: true }).click();
      const lessons = settingRow(page, "runbook-lessons");
      await expect(lessons.locator("[data-policy-locked-value]")).toHaveText(m.settingsPolicyOff());
      await expect(lessons.locator('[data-policy-locked="runbooks"]')).toHaveText(
        m.settingsPolicyLockedFrom({ sources: server.url }),
      );
      await expect(lessons.getByRole("switch")).toHaveCount(0);
      await expect(
        page.evaluate(() => window.infinitary.settings.setRunbook("lessons", true)),
      ).rejects.toThrow(
        m.settingsPolicyRefused({ setting: m.settingsPolicyRunbook({ name: "Lessons" }) }),
      );
      if (evidence) await regionShot(lessons, join(evidence, "policy-address-runbook.png"));
    });
  } finally {
    await app.close();
    await server.close();
  }
});

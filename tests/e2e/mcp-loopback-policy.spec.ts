import { writeFileSync } from "node:fs";
import { connect, createServer, type Server } from "node:net";
import { join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { INTEGRATIONS_MCP_WORDS } from "../../src/shared/integrations";
import { serveSignInNotes } from "../helpers/mcpSignInStandIn";
import { serveNotesHttp } from "../helpers/mcpStandIn";
import { scratchDir } from "../helpers/scratchDirs";
import { type LaunchedApp, launchApp } from "./launch";
import { launchSecrets } from "./secretsHarness";
import { settingRow, settingsSection } from "./settings";
import { pressKey, pressWindowKey, runFromSearch, typeInto, untilFocused } from "./windowKeys";

/**
 * The administrator's restrictLoopbackMcp (docs/managed-policy.md, the
 * approved enterprise controls plan's part "mcp-loopback-ports", and the
 * captain's answer "loopback": only computers whose policy sets it): an MCP
 * address on this computer is reached only at localhost or 127.0.0.1 with a
 * port from 1024 to 65535; a saved server that breaks it "stays listed,
 * unstarted, saying why, with Remove"; a computer without the key is as
 * before. The notes stand-in listens on 127.0.0.1, and a forwarder on ::1
 * counts what reaches it there.
 */

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

/** A listener on ::1 that passes each connection to `port` on 127.0.0.1, counting them. */
async function forwardFromIpv6(
  port: number,
): Promise<{ port: number; reached: () => number; close: () => void }> {
  let reached = 0;
  const server: Server = createServer((socket) => {
    reached += 1;
    const out = connect(port, "127.0.0.1");
    socket.pipe(out).pipe(socket);
    out.on("error", () => socket.destroy());
    socket.on("error", () => out.destroy());
  });
  await new Promise<void>((done) => server.listen(0, "::1", done));
  return {
    port: (server.address() as { port: number }).port,
    reached: () => reached,
    close: () => server.close(),
  };
}

/** Add a server from Settings -> Integrations by keys, and answer its form. */
async function addByKeys(tab: Locator, name: string, runs: string): Promise<Locator> {
  await pressKey(tab.locator('[data-integration-add="mcp"] button'), "Enter");
  const form = tab.locator("[data-integration-mcp-form]");
  const nameField = form.getByLabel(INTEGRATIONS_MCP_WORDS.name);
  await untilFocused(nameField);
  await typeInto(nameField, name);
  await pressKey(nameField, "Tab");
  const runsField = form.getByLabel(INTEGRATIONS_MCP_WORDS.runs);
  await untilFocused(runsField);
  await typeInto(runsField, runs, { insert: true });
  await pressKey(runsField, "Enter");
  return form;
}

test("restrictLoopbackMcp holds a saved server on ::1 with its reason, refuses other local forms as they are added, and leaves an unmanaged computer as it was", async () => {
  const policyDir = scratchDir("infinitary-loopback-policy-");
  const notes = await serveNotesHttp("modern");
  const notesPort = Number(new URL(notes.url).port);
  const v6 = await forwardFromIpv6(notesPort);
  try {
    launched = await launchApp({ env: { INFINITARY_MANAGED_POLICY_DIR: policyDir } });
    const { app, page } = launched;
    await runFromSearch(app, page, "settings.integrations");
    const tab = settingsSection(page, "integrations");

    await test.step("without the key, a server on ::1 connects as before", async () => {
      await addByKeys(tab, "Local notes", `http://[::1]:${v6.port}/mcp`);
      const row = tab.locator('[data-integration-row="mcp-local-notes"]');
      await expect(row).toContainText(INTEGRATIONS_MCP_WORDS.connected, { timeout: 30_000 });
      expect(v6.reached()).toBeGreaterThan(0);
    });

    const reachedBefore = v6.reached();
    await test.step("turning the key on holds that server, listed, with the reason and no new request", async () => {
      writeFileSync(
        join(policyDir, "managed-policy.json"),
        JSON.stringify({ restrictLoopbackMcp: true }),
      );
      const row = tab.locator('[data-integration-row="mcp-local-notes"]');
      await expect(row).toContainText(m.integrationsMcpHeld(), { timeout: 30_000 });
      await expect(tab.locator('[data-integration-held="mcp-local-notes"]')).toHaveText(
        m.integrationsMcpHeldDetail(),
      );
      // Check again reaches nothing on ::1.
      const check = await page.evaluate(() =>
        window.infinitary.integrations.check("mcp-local-notes"),
      );
      expect(check.integrations.find((entry) => entry.id === "mcp-local-notes")?.held).toBe(
        "loopback-policy",
      );
      expect(v6.reached()).toBe(reachedBefore);
    });

    await test.step("other forms on this computer are refused in the form with the rule's words", async () => {
      for (const runs of [
        `http://[::1]:${v6.port}/mcp`,
        `http://127.0.0.2:${notesPort}/mcp`,
        "http://localhost/mcp",
        "http://127.0.0.1:80/mcp",
      ]) {
        const form = await addByKeys(tab, "Other notes", runs);
        await expect(form.locator("[data-integration-mcp-problem]"), runs).toHaveText(
          m.integrationsMcpLoopbackRule(),
          { timeout: 30_000 },
        );
        await pressKey(
          form.getByRole("button", { name: INTEGRATIONS_MCP_WORDS.cancel, exact: true }),
          "Enter",
        );
        await expect(form).toHaveCount(0);
      }
      await expect(tab.locator("[data-integration-row]")).toHaveCount(1);
      expect(v6.reached()).toBe(reachedBefore);
    });

    await test.step("localhost and 127.0.0.1 with a written port connect", async () => {
      await addByKeys(tab, "Loopback notes", `http://127.0.0.1:${notesPort}/mcp`);
      await expect(tab.locator('[data-integration-row="mcp-loopback-notes"]')).toContainText(
        INTEGRATIONS_MCP_WORDS.connected,
        { timeout: 30_000 },
      );
      await addByKeys(tab, "Named notes", `http://localhost:${notesPort}/mcp`);
      await expect(tab.locator('[data-integration-row="mcp-named-notes"]')).toContainText(
        INTEGRATIONS_MCP_WORDS.connected,
        { timeout: 30_000 },
      );
    });

    await test.step("the held server is removed from its row's menu", async () => {
      const row = tab.locator('[data-integration-row="mcp-local-notes"]');
      await pressKey(
        row.getByRole("button", {
          name: m.settingsIntegrationsActionsLabel({ name: "Local notes" }),
        }),
        "Enter",
      );
      await pressKey(page.getByRole("menuitem", { name: INTEGRATIONS_MCP_WORDS.remove }), "Enter");
      await expect(row).toHaveCount(0);
      await expect(tab.locator("[data-integration-row]")).toHaveCount(2);
    });

    await test.step("Settings names the key under Set by your organization", async () => {
      await page.keyboard.press("Escape");
      await expect(tab).toHaveCount(0);
      await pressWindowKey(app, ",", ["meta"]);
      await expect(settingsSection(page, "general")).toBeVisible();
      const policyRow = settingRow(page, "policy-restrictLoopbackMcp");
      await expect(policyRow).toContainText(m.settingsPolicyLoopbackMcp());
      await expect(policyRow).toContainText(m.settingsPolicyLoopbackMcpLimited());
      await expect(policyRow.locator("[data-policy-value]")).toHaveAttribute(
        "data-policy-value",
        "limited",
      );
      await expect(settingRow(page, "policy-unknown")).toHaveCount(0);
      expect(
        (await page.evaluate(() => window.infinitary.policy.get())).effective.restrictLoopbackMcp,
      ).toBe(true);
    });
  } finally {
    await notes.close();
    v6.close();
  }
});

test("restrictLoopbackMcp refuses a sign-in on this computer at ::1 before the browser opens", async () => {
  const policyDir = scratchDir("infinitary-loopback-sign-in-");
  writeFileSync(
    join(policyDir, "managed-policy.json"),
    JSON.stringify({ restrictLoopbackMcp: true }),
  );
  const elsewhere = await forwardFromIpv6(1);
  const token = `http://[::1]:${elsewhere.port}/token`;
  const stand = await serveSignInNotes("modern", { endpoints: { token } });
  try {
    launched = await launchSecrets({
      userDataDir: scratchDir("infinitary-loopback-sign-in-home-"),
      env: { INFINITARY_MANAGED_POLICY_DIR: policyDir },
    });
    const { app, page } = launched;
    await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      (globalThis as { __fmOpened?: string[] }).__fmOpened = opened;
      shell.openExternal = async (url: string) => {
        opened.push(url);
      };
    });
    await runFromSearch(app, page, "settings.integrations");
    const tab = settingsSection(page, "integrations");
    const form = await addByKeys(tab, "Notes", stand.url);
    await expect(form.locator("[data-integration-mcp-problem]")).toHaveText(
      m.integrationsMcpLoopbackSignIn({ host: new URL(token).host }),
      { timeout: 30_000 },
    );
    expect(
      await app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened ?? []),
    ).toEqual([]);
    expect(elsewhere.reached()).toBe(0);
    await expect(tab.locator("[data-integration-row]")).toHaveCount(0);
  } finally {
    await stand.close();
    elsewhere.close();
  }
});

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { INTEGRATION_NOTICES, INTEGRATIONS_MCP_WORDS } from "../../src/shared/integrations";
import {
  type GoogleStandIn,
  STAND_IN_ACCOUNT,
  STAND_IN_CLIENT_ID,
  STAND_IN_CLIENT_SECRET,
  startGoogleStandIn,
} from "../helpers/googleStandIn";
import { NOTES_ADD_TOOL, serveNotesHttp } from "../helpers/mcpStandIn";
import { scratchDir } from "../helpers/scratchDirs";
import { type LaunchedApp, launchApp } from "./launch";
import { launchSecrets } from "./secretsHarness";
import { settingRow, settingsSection } from "./settings";
import { pressKey, pressWindowKey, runFromSearch, typeInto, untilFocused } from "./windowKeys";

/**
 * The administrator's allowedMcpServers and deniedMcpTools
 * (docs/managed-policy.md, "MCP servers", the approved enterprise controls
 * plan's part "policy-mcp-allowlist"): a server the allowlist leaves out is
 * refused as it is added; a saved one "keeps its keys and shows Blocked by
 * your organization, with Remove"; a denied tool is marked on its server;
 * and Settings names both keys under Set by your organization.
 */

let launched: LaunchedApp | undefined;
let google: GoogleStandIn | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await google?.close();
  google = undefined;
});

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

test("an MCP allowlist blocks a saved server it leaves out, refuses one as it is added, marks a denied tool, and shows in Settings", async () => {
  const policyDir = scratchDir("infinitary-mcp-server-policy-");
  const policyFile = join(policyDir, "managed-policy.json");
  const notes = await serveNotesHttp("modern");
  const local = `http://127.0.0.1:${new URL(notes.url).port}/*`;
  const elsewhere = "https://mcp.example.com/*";
  try {
    launched = await launchApp({ env: { INFINITARY_MANAGED_POLICY_DIR: policyDir } });
    const { app, page } = launched;
    await runFromSearch(app, page, "settings.integrations");
    const tab = settingsSection(page, "integrations");
    const row = tab.locator('[data-integration-row="mcp-team-notes"]');

    await test.step("without the keys, a server connects as before", async () => {
      await addByKeys(tab, "Team notes", notes.url);
      await expect(row).toContainText(INTEGRATIONS_MCP_WORDS.connected, { timeout: 30_000 });
    });

    await test.step("an allowlist that leaves the server out blocks it, listed, with the reason", async () => {
      writeFileSync(policyFile, JSON.stringify({ allowedMcpServers: [{ serverUrl: elsewhere }] }));
      await expect(row).toContainText(m.integrationsMcpBlocked(), { timeout: 30_000 });
      await expect(tab.locator('[data-integration-held="mcp-team-notes"]')).toHaveText(
        m.integrationsMcpBlockedDetail(),
      );
      const check = await page.evaluate(() =>
        window.infinitary.integrations.check("mcp-team-notes"),
      );
      const view = check.integrations.find((entry) => entry.id === "mcp-team-notes");
      expect(view?.blocked).toBe(true);
      expect(view?.held).toBeUndefined();
    });

    await test.step("a server the allowlist leaves out is refused in the form, naming what it allows", async () => {
      const form = await addByKeys(tab, "Other notes", notes.url);
      await expect(form.locator("[data-integration-mcp-problem]")).toHaveText(
        m.integrationsMcpPolicyOnly({ servers: elsewhere }),
        { timeout: 30_000 },
      );
      await pressKey(
        form.getByRole("button", { name: INTEGRATIONS_MCP_WORDS.cancel, exact: true }),
        "Enter",
      );
      await expect(form).toHaveCount(0);
      await expect(tab.locator("[data-integration-row]")).toHaveCount(1);
    });

    await test.step("allowing the server again runs it, with its denied tool marked", async () => {
      writeFileSync(
        policyFile,
        JSON.stringify({
          allowedMcpServers: [{ serverUrl: elsewhere }, { serverUrl: local }],
          deniedMcpTools: [{ serverUrl: local, tools: [NOTES_ADD_TOOL] }],
        }),
      );
      await expect(row).toContainText(INTEGRATIONS_MCP_WORDS.connected, { timeout: 30_000 });
      const actions = tab.locator('[data-integration-actions="mcp-team-notes"]');
      if ((await actions.count()) === 0)
        await pressKey(tab.locator('[data-integration-toggle="mcp-team-notes"]'), "Enter");
      await expect(
        actions.locator(`[data-integration-action-blocked="${NOTES_ADD_TOOL}"]`),
      ).toHaveText(m.integrationsMcpBlocked(), { timeout: 30_000 });
      await expect(actions.locator("[data-integration-action-blocked]")).toHaveCount(1);
    });

    await test.step("a blocked server is removed from its row's menu", async () => {
      writeFileSync(policyFile, JSON.stringify({ allowedMcpServers: [] }));
      await expect(row).toContainText(m.integrationsMcpBlocked(), { timeout: 30_000 });
      await pressKey(
        row.getByRole("button", {
          name: m.settingsIntegrationsActionsLabel({ name: "Team notes" }),
        }),
        "Enter",
      );
      await pressKey(page.getByRole("menuitem", { name: INTEGRATIONS_MCP_WORDS.remove }), "Enter");
      await expect(row).toHaveCount(0);
    });

    await test.step("Settings names both keys under Set by your organization", async () => {
      writeFileSync(
        policyFile,
        JSON.stringify({
          allowedMcpServers: [{ serverUrl: local }],
          deniedMcpTools: [{ serverUrl: local, tools: [NOTES_ADD_TOOL] }],
        }),
      );
      await page.keyboard.press("Escape");
      await expect(tab).toHaveCount(0);
      await pressWindowKey(app, ",", ["meta"]);
      await expect(settingsSection(page, "general")).toBeVisible();
      const servers = settingRow(page, "policy-allowedMcpServers");
      await expect(servers).toContainText(m.settingsPolicyMcpServers(), { timeout: 30_000 });
      await expect(servers).toContainText(m.settingsPolicyListAllowedOnly({ items: local }));
      const tools = settingRow(page, "policy-deniedMcpTools");
      await expect(tools).toContainText(m.settingsPolicyMcpTools());
      await expect(tools).toContainText(`${local}: ${NOTES_ADD_TOOL}`);
      await expect(settingRow(page, "policy-unknown")).toHaveCount(0);
    });
  } finally {
    await notes.close();
  }
});

/**
 * Google's row under an allowlist (the captain's answer "block" on this
 * change's review, "google-row"): a policy allowing none of Google's
 * services shows the signed-in row Blocked by your organization, its sign-in
 * kept, and one allowing a service brings it back. The stand-in Google
 * (`tests/helpers/googleStandIn.ts`) is reached in Google's place.
 */
test("an MCP allowlist that leaves out every Google service blocks the Google row, keeping its sign-in", async () => {
  const policyDir = scratchDir("infinitary-mcp-google-policy-");
  const policyFile = join(policyDir, "managed-policy.json");
  google = await startGoogleStandIn();
  const stand = google;
  // The sign-in's lasting key is kept in Secrets, here on disposable custody.
  launched = await launchSecrets({
    userDataDir: scratchDir("infinitary-mcp-google-"),
    env: {
      INFINITARY_MANAGED_POLICY_DIR: policyDir,
      INFINITARY_GOOGLE_CLIENT_ID: STAND_IN_CLIENT_ID,
      INFINITARY_GOOGLE_CLIENT_SECRET: STAND_IN_CLIENT_SECRET,
      INFINITARY_GOOGLE_URL: stand.base,
    },
  });
  const { app, page } = launched;
  // The system browser, replaced by a recorder: the test follows the page itself.
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as { __fmOpened?: string[] }).__fmOpened = opened;
    shell.openExternal = async (url: string) => {
      opened.push(url);
    };
  });
  const opened = () =>
    app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened ?? []);
  await runFromSearch(app, page, "settings.integrations");
  const tab = settingsSection(page, "integrations");
  const id = "google";
  const row = tab.locator(`[data-integration-row="${id}"]`);

  await test.step("without the keys, Google signs in as before", async () => {
    await pressKey(tab.locator('[data-integration-add="google"] button'), "Enter");
    const notice = tab.locator('[data-integration-notice="google"]');
    await pressKey(
      notice.getByRole("button", { name: INTEGRATION_NOTICES.google?.accept ?? "", exact: true }),
      "Enter",
    );
    await expect.poll(async () => (await opened()).length).toBe(1);
    const [consent = ""] = await opened();
    // The person's browser: Google's page sends it back to the app on this computer.
    expect(await (await fetch(consent)).text()).toContain("Signed in to Google");
    await expect(row).toContainText(`as ${STAND_IN_ACCOUNT}`, { timeout: 30_000 });
  });

  await test.step("an allowlist naming none of Google's services blocks the row, its sign-in kept", async () => {
    writeFileSync(
      policyFile,
      JSON.stringify({ allowedMcpServers: [{ serverUrl: "https://mcp.example.com/*" }] }),
    );
    await expect(row).toContainText(m.integrationsMcpBlocked(), { timeout: 30_000 });
    await expect(tab.locator(`[data-integration-held="${id}"]`)).toHaveText(
      m.integrationsGoogleBlockedDetail(),
    );
    await expect(row).toContainText(`as ${STAND_IN_ACCOUNT}`);
    const view = await page.evaluate(() => window.infinitary.integrations.list());
    expect(view.integrations.find((entry) => entry.kind === "google")?.blocked).toBe(true);
  });

  await test.step("an allowlist naming Google's services brings the row back", async () => {
    writeFileSync(
      policyFile,
      JSON.stringify({ allowedMcpServers: [{ serverUrl: `${stand.base}/*` }] }),
    );
    await expect(row).not.toContainText(m.integrationsMcpBlocked(), { timeout: 30_000 });
    await expect(tab.locator(`[data-integration-held="${id}"]`)).toHaveCount(0);
  });
});

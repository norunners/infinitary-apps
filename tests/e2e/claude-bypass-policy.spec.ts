import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { launchClaudeSeat, say } from "./claudeSeat";
import type { LaunchedApp } from "./launch";
import { sdkBundledClaudeClient } from "./mockClaudeClient";
import { ANSWER_PROMPT_MARKER, MOCK_ANSWER_TITLE, startMockProvider } from "./mockProvider";
import { settingRow, settingsSection } from "./settings";
import { closeOpenCards } from "./stack";
import { pressWindowKey } from "./windowKeys";

/** INF-7967, started by the captain from INF-7962's answer: under a Claude Code policy that turns
 * permission bypass off, the first mate's own tools still run.
 * INF-10461's approved part claude-policy-unblock: a crewmate then asks for Claude Code's auto
 * mode, so the note goes up only when the policy turns auto mode off too, and Settings > General
 * says when a Claude Code policy sets the Claude crew's mode.
 * Fixture: the SDK's own client boxed as the first mate's seat, handed the policy through its own
 * `--managed-settings` flag, the way an administrator's managed settings reach it, and the app
 * handed the same policy as the organization's server-managed settings
 * (`INFINITARY_CLAUDE_POLICY_FIXTURE`); dummy subscription, isolated HOME/userData and loopback
 * provider.
 * Completion: under both modes off, the first mate's answer card arrives with no note and Settings
 * names ask-first mode for the crew; under bypass off alone, the answer arrives with no note and
 * Settings names auto mode for the crew.
 * Prerequisites: Electron and the SDK's client on macOS/Linux; no shared resources or real sign-in.
 */

const BYPASS_OFF = { permissions: { disableBypassPermissionsMode: "disable" } };
const BYPASS_AND_AUTO_OFF = {
  permissions: { disableBypassPermissionsMode: "disable", disableAutoMode: "disable" },
};

/** The SDK's own client started under `policy`, and the app handed the same policy. */
function underPolicy(policy: object): { client: string; env: Record<string, string> } {
  const dir = scratchDir("infinitary-claude-policy-client-");
  const client = join(dir, "claude");
  writeFileSync(
    client,
    `#!/bin/sh\nexec '${sdkBundledClaudeClient()}' --managed-settings '${JSON.stringify(policy)}' "$@"\n`,
  );
  chmodSync(client, 0o755);
  const fixture = join(dir, "server-managed.json");
  writeFileSync(fixture, JSON.stringify(policy));
  return { client, env: { INFINITARY_CLAUDE_POLICY_FIXTURE: fixture } };
}

function openCount(page: Page, title: string): Promise<number> {
  return page
    .evaluate(() => window.infinitary.cards.list())
    .then((cards) => cards.filter((card) => card.title === title).length);
}

// INF-10461's approved plan, part action-gate: "retire the bypass note (no bypass and no
// auto runs ask)": Claude crewmates work in ask-first mode there, so no note goes up.
test("a Claude first mate under a policy without permission bypass or auto mode answers with no note, and Settings names ask-first mode for the crew", async () => {
  const mockProvider = await startMockProvider();
  let launched: LaunchedApp | undefined;
  try {
    launched = await launchClaudeSeat({ mockProvider, ...underPolicy(BYPASS_AND_AUTO_OFF) });
    const { page } = launched;

    await say(page, `hello ${ANSWER_PROMPT_MARKER}`);
    // The answer card is the first mate's own tool call: it ran without a yes.
    await expect.poll(() => openCount(page, MOCK_ANSWER_TITLE), { timeout: 45_000 }).toBe(1);
    expect(await openCount(page, m.cardClaudeBypassTitle())).toBe(0);

    await closeOpenCards(page);
    await pressWindowKey(launched.app, ",", ["meta"]);
    const crew = settingRow(page, "claude-policy-crew");
    await expect(crew.locator("[data-claude-policy-value]")).toHaveAttribute(
      "data-claude-policy-value",
      "stopped",
    );
    await expect(crew).toContainText(m.settingsClaudePolicyCrewAskFirst());
    await expect(crew).toContainText(m.settingsClaudePolicyAskFirstMode());
  } finally {
    await launched?.close();
    await mockProvider.close();
  }
});

test("a Claude first mate under a policy without permission bypass answers with no note, and Settings names auto mode for the crew", async () => {
  const mockProvider = await startMockProvider();
  let launched: LaunchedApp | undefined;
  try {
    launched = await launchClaudeSeat({ mockProvider, ...underPolicy(BYPASS_OFF) });
    const { page } = launched;

    await say(page, `hello ${ANSWER_PROMPT_MARKER}`);
    await expect.poll(() => openCount(page, MOCK_ANSWER_TITLE), { timeout: 45_000 }).toBe(1);
    // A crewmate would ask for auto mode, which this policy allows: nothing is stopped.
    expect(await openCount(page, m.cardClaudeBypassTitle())).toBe(0);

    await closeOpenCards(page);
    await pressWindowKey(launched.app, ",", ["meta"]);
    const section = settingsSection(page, "general").locator("[data-claude-policy-section]");
    await expect(section).toBeVisible();
    await expect(section).toContainText(m.settingsClaudePolicyHeading());
    const crew = settingRow(page, "claude-policy-crew");
    await expect(crew.locator("[data-claude-policy-value]")).toHaveAttribute(
      "data-claude-policy-value",
      "auto",
    );
    await expect(crew).toContainText(m.settingsClaudePolicyCrewAuto());
    // The first mate keeps working under its allow rule, so it has no row.
    await expect(settingRow(page, "claude-policy-first-mate")).toHaveCount(0);
    await expect(section.locator('input, button, select, [role="switch"], [tabindex]')).toHaveCount(
      0,
    );
  } finally {
    await launched?.close();
    await mockProvider.close();
  }
});

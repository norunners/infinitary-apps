import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import type { GateRecord } from "@shared/actionGate";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { userHooksHome } from "./hooksFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import {
  type OrganizationMark,
  organizationAsk,
  organizationHooks,
  organizationResults,
} from "./scenarios/organizationHooks";
import { settingRow, settingsSection } from "./settings";
import { pressWindowKey } from "./windowKeys";

/**
 * INF-11292's approved plan, part organization-hooks: "an administrator's
 * hooks run before the person's on every model on a managed computer, and
 * allowManagedHooksOnly leaves only those", "whether or not Hooks is on,
 * shown read-only in the Hooks list with their source". The administrator's
 * policy is a stand-in policy folder whose `managed-policy.json` names a
 * guard script at an absolute path; a Pi crewmate on the stand-in model runs
 * one shell command per task under Full access.
 */

const ORG_WORDS = "the fleet's policy keeps the hull sealed";
const PERSON_WORDS = "the person's guard keeps the hull sealed";

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

/** A guard that logs `name` to `order` and refuses a call naming `mark`. */
function guard(name: string, order: string, mark: string, words: string): string {
  return `input=$(cat); echo ${name} >> '${order}'; case "$input" in *${mark}*) echo "${words}" >&2; exit 2;; esac; exit 0`;
}

async function commission(page: Page, mark: OrganizationMark): Promise<string> {
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${organizationAsk(mark)}`);
  await input.press("Enter");
  let id = "";
  await expect
    .poll(
      async () => {
        const board = await page.evaluate(() => window.infinitary.tasks.board());
        id = board.tasks.find((row) => row.title.includes(mark))?.id ?? "";
        return id;
      },
      { timeout: 30_000 },
    )
    .not.toBe("");
  return id;
}

async function verdicts(page: Page, taskId: string): Promise<GateRecord[]> {
  const detail = await page.evaluate((id) => window.infinitary.tasks.detail(id), taskId);
  return (detail?.events ?? []).flatMap((event) =>
    event.data?.actionGate ? [event.data.actionGate as GateRecord] : [],
  );
}

function lines(file: string): string[] {
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
}

test("an organization's hook stops a Pi crewmate with Hooks off and runs before the person's, lists read-only, and allowManagedHooksOnly leaves only it", async () => {
  test.setTimeout(240_000);
  const scratch = scratchDir("infinitary-organization-hooks-");
  const proof = join(scratch, "ran.txt");
  const order = join(scratch, "order.log");
  const installed = join(scratch, "company-guard.sh");
  writeFileSync(installed, `#!/bin/sh\n${guard("organization", order, "ORG-DENY", ORG_WORDS)}\n`);
  chmodSync(installed, 0o755);
  const policyDir = scratchDir("infinitary-organization-hooks-policy-");
  const policyFile = join(policyDir, "managed-policy.json");
  const hooks = {
    PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: installed }] }],
  };
  writeFileSync(policyFile, JSON.stringify({ hooks }));
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [organizationHooks(proof)],
    env: { INFINITARY_MANAGED_POLICY_DIR: policyDir },
    prepareHome: userHooksHome(
      (script) => ({
        PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: script }] }],
      }),
      guard("person", order, "PERSON-DENY", PERSON_WORDS),
    ),
  });
  const { page, app } = launched;
  const row = settingRow(page, "hooks");
  const organizationRow = row.locator("[data-organization-hook]");

  await test.step("with Hooks off, the organization's hook stops the command in its own words", async () => {
    expect((await page.evaluate(() => window.infinitary.settings.getHooks())).enabled).toBe(false);
    const taskId = await commission(page, "ORG-DENY");
    await expect.poll(() => organizationResults.get("ORG-DENY"), { timeout: 60_000 }).toBeTruthy();
    expect(organizationResults.get("ORG-DENY")).toContain(ORG_WORDS);
    expect(lines(proof)).toEqual([]);
    expect(lines(order)).toEqual(["organization"]);
    expect((await verdicts(page, taskId))[0]).toMatchObject({ run: false, step: "hook" });
  });

  await test.step("Settings lists it read-only, with what it runs and the policy file that names it", async () => {
    await pressWindowKey(app, ",", ["meta"]);
    await expect(settingsSection(page, "general")).toBeVisible();
    await expect(organizationRow).toHaveCount(1);
    await expect(organizationRow).toHaveAttribute("data-hook-state", "runs");
    await expect(organizationRow.locator("[data-hook-command]")).toHaveText(installed);
    await expect(organizationRow.locator('[data-policy-locked="hooks"]')).toHaveText(
      m.settingsPolicyLockedFrom({ sources: policyFile }),
    );
    await expect(organizationRow.getByRole("button")).toHaveCount(0);
    await expect(organizationRow.getByRole("switch")).toHaveCount(0);
    await expect(row.getByRole("switch", { name: m.settingsHooks() })).not.toBeChecked();
    await row.screenshot({ path: test.info().outputPath("organization-hooks-row.png") });
  });

  await test.step("the person turns their own hook on", async () => {
    await page.evaluate(async () => {
      const api = window.infinitary.settings;
      const view = await api.changeHooks({ kind: "enabled", enabled: true });
      for (const each of view.rows)
        await api.changeHooks({ kind: "on", id: each.hook.id, fingerprint: each.hook.fingerprint });
    });
    const view = await page.evaluate(() => window.infinitary.settings.getHooks());
    expect(view.rows.map((each) => each.state)).toEqual(["on"]);
  });

  await test.step("with Hooks on, the organization's hook runs before the person's, and its stop leaves the person's unrun", async () => {
    await page.keyboard.press("Escape");
    await expect(settingsSection(page, "general")).toBeHidden();
    let before = lines(order).length;
    await commission(page, "BOTH-ALLOW");
    await expect
      .poll(() => organizationResults.get("BOTH-ALLOW"), { timeout: 60_000 })
      .toBeDefined();
    expect(lines(proof)).toEqual(["BOTH-ALLOW"]);
    expect(lines(order).slice(before)).toEqual(["organization", "person"]);

    before = lines(order).length;
    const taskId = await commission(page, "HOOKS-ON-ORG-DENY");
    await expect
      .poll(() => organizationResults.get("HOOKS-ON-ORG-DENY"), { timeout: 60_000 })
      .toBeTruthy();
    expect(organizationResults.get("HOOKS-ON-ORG-DENY")).toContain(ORG_WORDS);
    expect(lines(proof)).toEqual(["BOTH-ALLOW"]);
    expect(lines(order).slice(before)).toEqual(["organization"]);
    expect((await verdicts(page, taskId))[0]).toMatchObject({ run: false, step: "hook" });
    await pressWindowKey(app, ",", ["meta"]);
    await expect(settingsSection(page, "general")).toBeVisible();
  });

  await test.step("allowManagedHooksOnly locks the person's hooks off, and only the organization's runs", async () => {
    writeFileSync(policyFile, JSON.stringify({ hooks, allowManagedHooksOnly: true }));
    await expect(row.locator('[data-policy-locked="allowManagedHooksOnly"]')).toHaveText(
      m.settingsPolicyLockedFrom({ sources: policyFile }),
    );
    await expect(row.getByRole("switch", { name: m.settingsHooks() })).toHaveCount(0);
    await expect(row.locator("[data-hook]")).toHaveCount(0);
    await expect(organizationRow).toHaveCount(1);
    const refused = await page.evaluate(() =>
      window.infinitary.settings.changeHooks({ kind: "enabled", enabled: false }).then(
        () => "",
        (error: Error) => error.message,
      ),
    );
    expect(refused).toContain(m.settingsPolicyManagedHooksOnly());
    await row.screenshot({ path: test.info().outputPath("organization-hooks-managed-only.png") });

    await page.keyboard.press("Escape");
    await expect(settingsSection(page, "general")).toBeHidden();
    const before = lines(order).length;
    await commission(page, "PERSON-DENY");
    await expect
      .poll(() => organizationResults.get("PERSON-DENY"), { timeout: 60_000 })
      .toBeDefined();
    expect(organizationResults.get("PERSON-DENY")).not.toContain(PERSON_WORDS);
    expect(lines(proof)).toEqual(["BOTH-ALLOW", "PERSON-DENY"]);
    expect(lines(order).slice(before)).toEqual(["organization"]);
  });
});

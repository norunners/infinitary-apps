import { join } from "node:path";
import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { CLAUDE_PROVIDER_ID } from "../../src/shared/providers";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountRegistry, seedAccountRoot, seedAccountStore } from "./accountFixtures";
import { launchApp } from "./launch";
import { claudeOwnFolderLogins, writeMockClaudeClient } from "./mockClaudeClient";
import { focusOn, pressKey } from "./windowKeys";

const logins = [
  { id: "acct_claude_studio", email: "alex@studio.example", plan: "team", accountUuid: "studio" },
  { id: "acct_claude_client", email: "alex@client.example", plan: "team", accountUuid: "client" },
  { id: "acct_claude_home", email: "alex@example.com", plan: "max", accountUuid: "home" },
] as const;

async function launchWithClaude(existing: readonly (typeof logins)[number][] = []) {
  const userDataDir = scratchDir("infinitary-account-project-setup-");
  seedAccountRoot(userDataDir);
  for (const { id } of existing) seedAccountStore(userDataDir, CLAUDE_PROVIDER_ID, id);
  seedAccountRegistry(
    userDataDir,
    existing.map(({ id, email }, index) => ({
      id,
      providerId: CLAUDE_PROVIDER_ID,
      kind: "subscription_oauth",
      label: email,
      enabled: true,
      createdAt: index + 1,
    })),
  );
  return launchApp({
    userDataDir,
    prepareHome: claudeOwnFolderLogins(userDataDir, existing),
    env: { INFINITARY_CLAUDE_CLI: writeMockClaudeClient(join(userDataDir, "bin")) },
  });
}

test("INF-8793: the next account asks once, with All projects selected and a keyboard checklist", async () => {
  const launched = await launchWithClaude();
  try {
    const { page } = launched;
    await page.evaluate(() => window.infinitary.repos.setup({ kind: "init", name: "studio-site" }));
    await pressKey(page.getByRole("button", { name: "Settings", exact: true }), "Enter");
    const intelligence = page.getByRole("tab", { name: "Intelligence", exact: true });
    await pressKey(intelligence, "Enter");
    const list = page.locator("[data-subscriptions-list]");
    const chip = list.locator(`[data-connect-provider="${CLAUDE_PROVIDER_ID}"]`);
    const asked = list.locator("[data-use-on]");
    await pressKey(chip, "Enter");
    await expect(list.locator("[data-account-row]")).toHaveCount(1);
    await expect(asked).toHaveCount(0);

    await pressKey(chip, "Enter");
    await expect(list.locator("[data-account-row]")).toHaveCount(2);
    const added = list.locator("[data-account-row]").nth(1);
    // INF-10309: the question names the new account and sits in its row's
    // block, its legend starting where the row's name does.
    const label = await added
      .locator("[data-account-name]")
      .evaluate((name) => name.lastChild?.textContent ?? "");
    const id = await added.getAttribute("data-account-row");
    const question = list.locator(`[data-account-block="${id}"]`).getByRole("group", {
      name: m.settingsSubscriptionsUseOnLegend({ account: label }),
      exact: true,
    });
    await expect(question).toBeVisible();
    const legendLeft = await question
      .locator("legend")
      .evaluate((node) => node.getBoundingClientRect().left);
    const nameLeft = await added
      .locator("[data-account-name]")
      .evaluate((node) => node.getBoundingClientRect().left);
    expect(Math.abs(legendLeft - nameLeft)).toBeLessThan(1);
    const all = question.getByRole("radio", { name: m.projectsPickerAll() });
    const selected = question.getByRole("radio", { name: m.projectsPickerSelected() });
    await expect(all).toBeChecked();
    await expect(all).toBeFocused();
    const studio = (await page.evaluate(() => window.infinitary.projects.list())).find(
      (each) => each.name === "studio-site",
    );
    if (!studio) throw new Error("The studio-site project is missing.");
    // By its row's id, since the row reads the project's name, then its key.
    const project = list.locator(`[data-projects-picker-project="${studio.id}"] input`);
    await expect(project).toHaveCount(0);
    await page.keyboard.press("ArrowRight");
    await expect(selected).toBeChecked();
    const picker = list.locator("[data-use-on]");
    await page.keyboard.press("Tab");
    await expect(picker.locator("[data-projects-picker-search]")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(picker.locator("[data-projects-picker-select-shown]")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(picker.locator("[data-projects-picker-clear]")).toBeFocused();
    const boxes = picker.locator("[data-projects-picker-list]").getByRole("checkbox");
    const preceding = await boxes.count();
    for (let index = 0; index < preceding; index++) {
      await page.keyboard.press("Tab");
      await expect(boxes.nth(index)).toBeFocused();
      if (await project.evaluate((node) => node === document.activeElement)) break;
    }
    await expect(project).toBeFocused();
    await expect(project).not.toBeChecked();
    await page.keyboard.press("Space");
    await page.keyboard.press("Tab");
    const save = list.locator("[data-use-on]").getByRole("button", {
      name: m.projectsPickerSave(),
      exact: true,
    });
    await expect(save).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(asked).toHaveCount(0);
    const name = added.getByRole("textbox");
    await expect(name).toBeFocused();
    await name.fill("Studio Claude");
    await page.keyboard.press("Enter");
    await expect(added).toContainText("Studio Claude");
    await expect(added.locator("[data-use-on-tag]")).toBeVisible();
    await pressKey(page.getByRole("tab", { name: "Projects", exact: true }), "Enter");
    await pressKey(intelligence, "Enter");
    await expect(list.locator("[data-account-row]")).toHaveCount(2);
    await expect(asked).toHaveCount(0);
  } finally {
    await launched.close();
  }
});

test("INF-8793: Add project asks only about limited accounts, with no permission preselected", async () => {
  const launched = await launchWithClaude(logins);
  try {
    const { page } = launched;
    const previous = await page.evaluate(async () => {
      await window.infinitary.repos.setup({ kind: "init", name: "studio-site" });
      const project = (await window.infinitary.projects.list()).find(
        ({ name }) => name === "studio-site",
      );
      if (!project) throw new Error("Missing studio-site project");
      return project.id;
    });
    await pressKey(page.getByRole("button", { name: "Settings", exact: true }), "Enter");
    await pressKey(page.getByRole("tab", { name: "Projects", exact: true }), "Enter");
    const add = page.locator("[data-add-project]");
    const choices = add.getByRole("group", { name: m.settingsAddProjectLimitedAccounts() });
    await expect(add.getByRole("button", { name: "New project", exact: true })).toBeVisible();
    await expect(choices).toHaveCount(0);
    await page.evaluate(
      async ({ previous, ids }) => {
        for (const id of ids) await window.infinitary.accounts.setUseOn(id, [previous]);
      },
      { previous, ids: logins.slice(0, 2).map(({ id }) => id) },
    );
    const studio = choices.getByRole("checkbox", {
      name: `Claude ${logins[0].email}`,
      exact: true,
    });
    const client = choices.getByRole("checkbox", {
      name: `Claude ${logins[1].email}`,
      exact: true,
    });
    await expect(choices.getByRole("checkbox")).toHaveCount(2);
    await expect(studio).not.toBeChecked();
    await expect(client).not.toBeChecked();
    await pressKey(add.getByRole("button", { name: "New project", exact: true }), "Enter");
    await focusOn(add.getByLabel(m.settingsAddProjectTaskKey(), { exact: true }));
    await page.keyboard.press("Tab");
    await expect(studio).toBeFocused();
    await page.keyboard.press("Space");
    await page.keyboard.press("Tab");
    await expect(client).toBeFocused();
    await page.keyboard.press("Tab");
    const name = add.getByLabel("Name", { exact: true });
    await expect(name).toBeFocused();
    await name.fill("launch-site");
    await page.keyboard.press("Tab");
    const submit = add.getByRole("button", { name: "Start project" });
    await expect(submit).toBeFocused();
    await page.keyboard.press("Enter");
    const allowed = page.locator("[data-project-accounts]");
    await expect(allowed).toContainText(logins[0].email);
    await expect(allowed).toContainText(logins[2].email);
    await expect(allowed).not.toContainText(logins[1].email);
    const saved = await page.evaluate(
      async ({ first, second }) => {
        const accounts = await window.infinitary.accounts.list();
        const project = (await window.infinitary.projects.list()).find(
          ({ name }) => name === "launch-site",
        );
        return {
          project: project?.id,
          first: accounts.find(({ id }) => id === first)?.useOn,
          second: accounts.find(({ id }) => id === second)?.useOn,
        };
      },
      { first: logins[0].id, second: logins[1].id },
    );
    expect(saved.project).toBeTruthy();
    expect(saved.first).toEqual([previous, saved.project]);
    expect(saved.second).toEqual([previous]);
  } finally {
    await launched.close();
  }
});

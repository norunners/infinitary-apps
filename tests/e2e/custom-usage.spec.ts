import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import type { CustomModelCost } from "../../src/shared/customApi";
import * as m from "../../src/shared/i18n/messages.generated";
import type { AccountSpend } from "../../src/shared/quota";
import { waitForFirstmateIdle } from "./crew";
import { customApiForm } from "./customApi";
import { startCustomApiFixture } from "./customApiFixture";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { ANSWER_PROMPT_MARKER, MOCK_ANSWER_TITLE, startMockProvider } from "./mockProvider";
import { heroShot, regionShot } from "./pictures";
import { promptInput } from "./prompt";
import { settingsSection } from "./settings";
import { starterFor } from "./starters";
import { usageSummary, usageTab } from "./usage";
import { pressKey, runFromSearch } from "./windowKeys";

/** Saves a checked no-key connection, makes it the first mate's, and has it answer one prompt. */
async function answerThrough(
  page: Page,
  baseUrl: string,
  label: string,
  id: string,
  cost?: CustomModelCost,
): Promise<void> {
  await page.evaluate(
    async ({ baseUrl, label, id, cost }) => {
      const draft = await window.infinitary.accounts.custom.prepare({
        baseUrl,
        approvedDestination: baseUrl,
        label,
        mode: "local",
        protocol: "openai-completions",
        key: "",
        noKey: true,
        headers: [],
        unencryptedLocalApproved: true,
        allowStorageDefault: false,
        storageApproved: false,
        models: [{ id, context: 200000, output: 4096, ...(cost ? { cost } : {}) }],
      });
      const checked = await window.infinitary.accounts.custom.check(draft.draftId ?? "", id);
      if (!checked.models[0]?.checked) throw new Error("Fixture model check failed");
      const saved = await window.infinitary.accounts.custom.save(draft.draftId ?? "", false);
      const account = (await window.infinitary.accounts.list()).find(
        (entry) => entry.id === saved.accountId,
      );
      if (!account) throw new Error("Fixture account missing");
      await window.infinitary.settings.setFirstmateModel({ provider: account.providerId, id });
      await window.infinitary.settings.setFirstmateAccount(account.id);
    },
    { baseUrl, label, id, cost },
  );
  const cardsBefore = (await page.evaluate(() => window.infinitary.cards.list())).filter(
    (card) => card.title === MOCK_ANSWER_TITLE,
  ).length;
  const input = promptInput(page);
  await expect(input).toBeEnabled();
  await input.fill(`please ${ANSWER_PROMPT_MARKER}: show usage for ${label}`);
  await input.press("Enter");
  await expect
    .poll(
      async () =>
        (await page.evaluate(() => window.infinitary.cards.list())).filter(
          (card) => card.title === MOCK_ANSWER_TITLE,
        ).length,
    )
    .toBeGreaterThan(cardsBefore);
  await waitForFirstmateIdle(page);
}

test("custom turns remain in Usage without counts and exact catalog ids receive estimates", async () => {
  const mock = await startMockProvider();
  const requested = await startCustomApiFixture(mock.port, undefined, undefined, "requested");
  const silent = await startCustomApiFixture(mock.port, undefined, undefined, "silent");
  const launched = await launchApp({ reuseMockProvider: mock });
  const evidence = process.env.FM_USAGE_EVIDENCE;
  try {
    const { page, app } = launched;
    await resizeWindow(app, page, { width: 1200, height: 1000 });
    for (const [baseUrl, label, id] of [
      [requested.baseUrl, "Team gateway", starterFor("openai-codex", "medium")],
      [requested.baseUrl, "Local model", "operator-model"],
      [silent.baseUrl, "Lab server", starterFor("openai-codex", "medium")],
    ] as const)
      await answerThrough(page, baseUrl, label, id);
    const summary = await usageSummary(page, { period: "all", scope: "firstmate" });
    if (evidence) {
      mkdirSync(evidence, { recursive: true });
      writeFileSync(
        join(evidence, "after.json"),
        JSON.stringify({ summary, requests: [...requested.requests, ...silent.requests] }, null, 2),
      );
    }
    {
      const known = summary.models.find((model) => model.providerName === "Team gateway");
      const unknown = summary.models.find((model) => model.providerName === "Local model");
      const noCounts = summary.models.find((model) => model.providerName === "Lab server");
      if (!known || !unknown || !noCounts)
        throw new Error("A custom connection disappeared from Usage");
      expect(known.amount.records).toBeGreaterThan(0);
      expect(known.amount.counted).toBe(known.amount.records);
      expect(known.amount.cost).toBeGreaterThan(0);
      expect(unknown.amount.counted).toBe(unknown.amount.records);
      expect(unknown.amount.cost).toBeNull();
      expect(noCounts.amount.records).toBeGreaterThan(0);
      expect(noCounts.amount.counted).toBe(0);
      expect(noCounts.amount.cost).toBeNull();
    }
    // Leave room for Cost per task and keep the whole Usage overview in both captures.
    await resizeWindow(app, page, { width: 1200, height: 1550 });
    await runFromSearch(app, page, "settings.usage");
    const usage = usageTab(page);
    for (const unit of ["tokens", "usd"] as const) {
      await usage.unit(unit).check();
      await regionShot(usage.section, evidence ? join(evidence, `${unit}-after.png`) : undefined);
    }
    if (evidence) {
      for (const model of summary.models) {
        for (const unit of ["tokens", "usd"] as const) {
          await usage.unit(unit).check();
          await usage.model(model.id).click();
          await expect(usage.detail).toBeVisible();
          await regionShot(
            usage.detail,
            join(evidence, `${model.providerName}-${unit}-detail.png`),
          );
          await page.keyboard.press("Escape");
        }
      }
      await usage.unit("usd").check();
    }
    if (evidence)
      await heroShot(app, page, {
        region: usage.section.locator("[data-usage-models]"),
        name: "custom-usage",
      });
  } finally {
    await launched.close();
    await requested.close();
    await silent.close();
    await mock.close();
  }
});

// INF-6581's plan, piece 1: a stated price prices a model the catalog does not know, and Free prices it at nothing.
test("a custom model's stated prices estimate its turns, and Free counts them at nothing", async () => {
  const mock = await startMockProvider();
  const requested = await startCustomApiFixture(mock.port, undefined, undefined, "requested");
  const launched = await launchApp({ reuseMockProvider: mock });
  try {
    const { page, app } = launched;
    await resizeWindow(app, page, { width: 1200, height: 1000 });
    await answerThrough(page, requested.baseUrl, "Priced model", "operator-model", {
      input: 2,
      output: 8,
    });
    await answerThrough(page, requested.baseUrl, "Free model", "operator-model", {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    });
    const summary = await usageSummary(page, { period: "all", scope: "firstmate" });
    const stated = summary.models.find((model) => model.providerName === "Priced model");
    const free = summary.models.find((model) => model.providerName === "Free model");
    if (!stated || !free) throw new Error("A custom connection disappeared from Usage");
    expect(stated.amount.records).toBeGreaterThan(0);
    expect(stated.amount.cost).toBeGreaterThan(0);
    expect(free.amount.records).toBeGreaterThan(0);
    expect(free.amount.cost).toBe(0);
  } finally {
    await launched.close();
    await requested.close();
    await mock.close();
  }
});

// INF-9941's plan, part 1: a connection with no allowance reader says what it
// spent this month on its block in Intelligence, counts replies with no price
// or no counts, and its Add prices opens Edit at the model's Name and price.
test("a connection's block says its month and Add prices opens the model's Name and price", async () => {
  const mock = await startMockProvider();
  const requested = await startCustomApiFixture(mock.port, undefined, undefined, "requested");
  const silent = await startCustomApiFixture(mock.port, undefined, undefined, "silent");
  const launched = await launchApp({ reuseMockProvider: mock });
  try {
    const { page, app } = launched;
    await resizeWindow(app, page, { width: 1200, height: 1000 });
    await answerThrough(page, requested.baseUrl, "Local model", "operator-model");
    await answerThrough(page, silent.baseUrl, "Lab server", starterFor("openai-codex", "medium"));
    await runFromSearch(app, page, "settings.open");
    await page.getByRole("tab", { name: "Intelligence", exact: true }).click();
    const block = (label: string) =>
      settingsSection(page, "subscriptions")
        .locator("[data-custom-account]")
        .filter({ has: page.getByRole("heading", { name: label, exact: true }) })
        .locator("[data-account-spend]");
    // The mock answers each prompt with more than one reply, so each count is
    // the home's own reading, checked here to be at least one.
    const spend = async (label: string) => {
      const accountId = await block(label).getAttribute("data-account-spend");
      // The month is stamped when the snapshot is, and a reply's usage is
      // booked after its answer shows, so each read refreshes it.
      let row: AccountSpend | undefined;
      await expect
        .poll(async () => {
          row = (await page.evaluate(() => window.infinitary.quota.refresh()))?.spend?.find(
            (entry) => entry.accountId === accountId,
          );
          return row?.records ?? 0;
        })
        .toBeGreaterThan(0);
      if (!row) throw new Error(`${label} has no month in the home's snapshot`);
      return row;
    };
    const local = await spend("Local model");
    expect(local).toMatchObject({ cost: null, uncounted: 0 });
    expect(local.unpriced).toBeGreaterThan(0);
    await expect(block("Local model")).toHaveText(
      [
        m.settingsSpendNoEstimate(),
        m.settingsSpendNoPrice({ count: local.unpriced }),
        m.settingsSpendModelNoPrice({ model: "operator-model" }),
        m.settingsSpendAddPrices(),
      ].join(" · "),
    );
    const lab = await spend("Lab server");
    expect(lab).toMatchObject({ cost: null, unpriced: 0 });
    expect(lab.uncounted).toBeGreaterThan(0);
    await expect(block("Lab server")).toHaveText(
      [m.settingsSpendNoEstimate(), m.settingsSpendNoCounts({ count: lab.uncounted })].join(" · "),
    );
    await pressKey(
      block("Local model").getByRole("button", { name: m.settingsSpendAddPrices() }),
      "Enter",
    );
    const price = customApiForm(page).row("operator-model").locator("[data-custom-price]");
    await expect(price).toHaveAttribute("open", "");
    await expect(price.getByLabel(m.accountsCustomApiPriceInput(), { exact: true })).toBeFocused();
  } finally {
    await launched.close();
    await requested.close();
    await silent.close();
    await mock.close();
  }
});

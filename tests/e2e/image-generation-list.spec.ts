import { expect, type Locator, test } from "@playwright/test";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import {
  seedAccountAuth,
  seedAccountRegistry,
  seedAccountRoot,
  seedAccountStore,
} from "./accountFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { readSavedData } from "./savedData";
import { focusOn, pressKey, pressWindowKey } from "./windowKeys";

/**
 * INF-11689's approved plan, part 1: the Image generation list in Settings >
 * Intelligence (docs/image-generation.md). Its Codex row shows after Web
 * search while a Codex account is connected, starts on (the captain's
 * `image_default` answer, "On, like the Web search rows"), turns off by
 * keyboard and stays off after a restart; with no Codex account the list is
 * not there. INF-12002's approved plan adds a Grok row after Codex while a
 * Grok subscription sign-in is connected, on until switched off; a Grok API
 * key shows no row.
 */

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

/** A Codex plan account, on, with no allowance reading yet. */
function seedCodex(userDataDir: string): void {
  seedAccountRoot(userDataDir);
  seedAccountStore(userDataDir, "openai-codex", "acct-codex");
  seedAccountAuth(userDataDir, "openai-codex", "acct-codex", {
    "openai-codex": {
      type: "oauth",
      access: "a",
      refresh: "r",
      expires: Date.now() + 30 * 24 * 60 * 60 * 1000,
    },
  });
  seedAccountRegistry(userDataDir, [
    {
      id: "acct-codex",
      providerId: "openai-codex",
      kind: "subscription_oauth",
      label: "Personal",
      enabled: true,
      createdAt: Date.parse("2026-08-01T00:00:00Z"),
    },
  ]);
}

/** A Grok sign-in, on, of the kind given: a subscription or an API key. */
function seedGrok(
  userDataDir: string,
  kind: "subscription_oauth" | "api_key",
): {
  id: string;
  providerId: string;
  kind: "subscription_oauth" | "api_key";
  label: string;
  enabled: boolean;
  createdAt: number;
} {
  seedAccountStore(userDataDir, "xai", "acct-grok");
  seedAccountAuth(userDataDir, "xai", "acct-grok", {
    xai:
      kind === "subscription_oauth"
        ? {
            type: "oauth",
            access: "a",
            refresh: "r",
            expires: Date.now() + 30 * 24 * 60 * 60 * 1000,
          }
        : { type: "api_key", key: "xai-invented-key-for-tests" },
  });
  return {
    id: "acct-grok",
    providerId: "xai",
    kind,
    label: "Personal",
    enabled: true,
    createdAt: Date.parse("2026-08-01T00:00:00Z"),
  };
}

async function openIntelligence(app: LaunchedApp): Promise<void> {
  await pressWindowKey(app.app, ",", ["meta"]);
  const tab = app.page.locator('[role="tab"][id$="-tab-subscriptions"]');
  await focusOn(tab);
  await pressKey(tab, "Enter");
  await expect(app.page.locator("[data-intelligence-block='web-search']")).toBeVisible();
}

const imageList = (app: LaunchedApp) =>
  app.page.locator("[data-intelligence-block='image-generation']");

const codexSwitch = (list: Locator) =>
  list.getByRole("switch", { name: m.settingsImageGenerationAllow({ source: "Codex" }) });

const grokSwitch = (list: Locator) =>
  list.getByRole("switch", { name: m.settingsImageGenerationAllow({ source: "Grok" }) });

const savedChoice = (userDataDir: string) =>
  readSavedData(userDataDir, (db) => new SettingsStore(db).getImageGeneration());

test("the Image generation list shows a connected Codex plan after Web search, and its switch turned off by keyboard stays off", async () => {
  const userDataDir = scratchDir("infinitary-image-generation-list-");
  seedCodex(userDataDir);
  launched = await launchApp({ userDataDir, withMockProvider: true });
  const { homeDir } = launched;
  await openIntelligence(launched);
  let list = imageList(launched);
  await expect(list).toBeVisible();
  await expect(
    launched.page.locator(
      "[data-intelligence-block='web-search'] + [data-intelligence-block='image-generation']",
    ),
  ).toHaveCount(1);
  await expect(list).toContainText(m.settingsImageGenerationHeading());
  const rows = list.locator("[data-setting-row]");
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0)).toContainText("Codex");
  await expect(rows.nth(0)).toContainText(m.settingsImageGenerationCodexUses());
  await expect(rows.nth(0)).toContainText(m.settingsImageGenerationCodexWhere());
  const codex = codexSwitch(list);
  await expect(codex).toHaveAttribute("aria-checked", "true");

  await focusOn(codex);
  await pressKey(codex, "Space");
  await expect(codex).toHaveAttribute("aria-checked", "false");
  await expect.poll(() => savedChoice(userDataDir)).toEqual({ codex: false });

  await launched.close();
  launched = await launchApp({ userDataDir, homeDir, withMockProvider: true });
  await openIntelligence(launched);
  list = imageList(launched);
  await expect(codexSwitch(list)).toHaveAttribute("aria-checked", "false");
});

test("with no Codex account the Image generation list is not there", async () => {
  launched = await launchApp({ withMockProvider: true });
  await openIntelligence(launched);
  // The list was read, and drew no row and took no room.
  const list = imageList(launched);
  await expect(list).toBeAttached();
  await expect(list).toBeHidden();
  await expect(list.locator("[data-setting-row]")).toHaveCount(0);
});

test("a connected Grok subscription shows its row after Codex, on, and its switch turned off by keyboard stays off", async () => {
  const userDataDir = scratchDir("infinitary-image-generation-grok-");
  seedCodex(userDataDir);
  const grok = seedGrok(userDataDir, "subscription_oauth");
  seedAccountRegistry(userDataDir, [
    {
      id: "acct-codex",
      providerId: "openai-codex",
      kind: "subscription_oauth",
      label: "Personal",
      enabled: true,
      createdAt: Date.parse("2026-08-01T00:00:00Z"),
    },
    grok,
  ]);
  launched = await launchApp({ userDataDir, withMockProvider: true });
  const { homeDir } = launched;
  await openIntelligence(launched);
  let list = imageList(launched);
  const rows = list.locator("[data-setting-row]");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Codex");
  await expect(rows.nth(1)).toContainText("Grok");
  await expect(rows.nth(1)).toContainText(m.settingsImageGenerationGrokUses());
  await expect(rows.nth(1)).toContainText(m.settingsImageGenerationGrokWhere());
  const grokRow = grokSwitch(list);
  await expect(grokRow).toHaveAttribute("aria-checked", "true");

  await focusOn(grokRow);
  await pressKey(grokRow, "Space");
  await expect(grokRow).toHaveAttribute("aria-checked", "false");
  await expect(codexSwitch(list)).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => savedChoice(userDataDir)).toEqual({ grok: false });

  await launched.close();
  launched = await launchApp({ userDataDir, homeDir, withMockProvider: true });
  await openIntelligence(launched);
  list = imageList(launched);
  await expect(grokSwitch(list)).toHaveAttribute("aria-checked", "false");
});

test("a Grok API key alone shows no Image generation list", async () => {
  const userDataDir = scratchDir("infinitary-image-generation-grok-key-");
  seedAccountRoot(userDataDir);
  seedAccountRegistry(userDataDir, [seedGrok(userDataDir, "api_key")]);
  launched = await launchApp({ userDataDir, withMockProvider: true });
  await openIntelligence(launched);
  const list = imageList(launched);
  await expect(list).toBeAttached();
  await expect(list).toBeHidden();
  await expect(list.locator("[data-setting-row]")).toHaveCount(0);
});

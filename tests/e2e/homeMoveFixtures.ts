import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { abilitySwitch, openDevices, selectDevice } from "./deviceFixtures";
import { builtAppDir } from "./launch";
import { pressKey } from "./windowKeys";

/**
 * The MacBook Pro the first mate moves from. Every computer that joins it
 * stands in for another Mac, so Mac mini reads as a computer of its own, as
 * in the captain's MacBook to Mac mini move, never as another user here.
 */
export const MACBOOK = {
  INFINITARY_DEVICE_NAME: "MacBook Pro",
  INFINITARY_JOINS_FROM_ANOTHER_MAC: "1",
};

/** The built app's own version, which the home and the work mode must share for a move. */
export function appVersion(): string {
  return JSON.parse(readFileSync(join(builtAppDir(), "package.json"), "utf8")).version;
}

/** A project repository with a second branch, as a home adopts one. */
export function projectRepository(): string {
  const path = join(scratchDir("infinitary-home-move-code-"), "website");
  mkdirSync(path, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: path, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  writeFileSync(join(path, "README.md"), "website\n");
  git("add", ".");
  git("commit", "-q", "-m", "first");
  git("branch", "footer");
  return path;
}

export async function moveNow(page: Page, deviceId: string) {
  await openDevices(page);
  await selectDevice(page, deviceId);
  await pressKey(abilitySwitch(page, deviceId, "runs"), "Space");
  const ready = page.locator(`[data-home-move="${deviceId}"]`);
  const now = ready.getByRole("button", { name: m.settingsDevicesMoveNow() });
  await expect(now).toBeEnabled({ timeout: 30_000 });
  await pressKey(now, "Enter");
  // Once the move starts, the Ready list gives way to the move panel (docs/devices.md, "Where a move stands").
  await expect(ready.locator("[data-home-move-panel]")).toBeVisible();
  return ready;
}

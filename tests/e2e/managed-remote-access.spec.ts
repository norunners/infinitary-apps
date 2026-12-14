import { execFile } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import electronPath from "electron";
import { claimLink } from "../../src/core/devices/dial";
import { appPathsFor } from "../../src/core/paths";
import * as m from "../../src/shared/i18n/messages.generated";
import { REMOTE_ACCESS_DISABLED } from "../../src/shared/managedPolicy";
import { answersAt } from "../helpers/answersAt";
import { connectClient } from "../helpers/connectionClient";
import { scratchDir } from "../helpers/scratchDirs";
import { openDevices } from "./deviceFixtures";
import { builtAppDir, hermeticEnv, launchApp } from "./launch";
import { atRest, resizeWindow } from "./layout";
import { windowShot } from "./pictures";

const OFF = '{"disableRemoteAccess":true}';

// The approved enterprise plan lets a managed computer run its own first
// mate, but no other computer may join, control it or run its work.
test("a managed startup keeps the local window and refuses remote commands and transports", async () => {
  const folder = scratchDir("remote-startup-policy-");
  writeFileSync(join(folder, "managed-policy.json"), OFF);
  const app = await launchApp({ env: { INFINITARY_MANAGED_POLICY_DIR: folder } });
  const other = await launchApp({}).catch(async (error: unknown) => {
    await app.close();
    throw error;
  });
  try {
    const { page, userDataDir, homeDir, connectionPort } = app;
    expect(await page.evaluate(() => window.infinitary.app.healthcheck())).toMatchObject({
      ok: true,
    });
    expect(await answersAt(connectionPort)).toBe(false);
    expect(existsSync(appPathsFor(userDataDir).phoneDoorDir)).toBe(false);
    const { link } = await other.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "mac" }),
    );
    for (const request of [
      () => page.evaluate((text) => window.infinitary.devices.join(text), link),
      () => page.evaluate(() => window.infinitary.devices.setLocalTailscale(true)),
      () => page.evaluate(() => window.infinitary.devices.setTailscale(true)),
    ])
      await expect(request()).rejects.toThrow(REMOTE_ACCESS_DISABLED);
    const env = {
      ...hermeticEnv({ userDataDir, homeDir, loopbackPort: String(connectionPort) }),
      INFINITARY_MANAGED_POLICY_DIR: folder,
    };
    for (const args of [["link"], ["work", "join", link], ["work", "run"]]) {
      const result = promisify(execFile)(
        electronPath as unknown as string,
        [builtAppDir(), ...args],
        {
          env,
          timeout: 15_000,
        },
      );
      await expect(result).rejects.toMatchObject({
        code: 1,
        [args[0] === "link" ? "stderr" : "stdout"]: expect.stringContaining(
          m.settingsPolicyRemoteOff(),
        ),
      });
    }
  } finally {
    await Promise.all([other.close(), app.close()]);
  }
});

// The approved enterprise controls plan (docs/devices.md): closing remote
// access while Infinitary runs suspends listed peers, not the local window.
test("the organization suspends a paired computer and its controls until the policy lifts", async () => {
  const folder = scratchDir("remote-access-policy-");
  const file = join(folder, "managed-policy.json");
  const app = await launchApp({ env: { INFINITARY_MANAGED_POLICY_DIR: folder } });
  const peers: Awaited<ReturnType<typeof connectClient>>[] = [];
  try {
    const { page } = app;
    const phoneDoor = appPathsFor(app.userDataDir).phoneDoorDir;
    const { link } = await page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    const device = await claimLink(link, {
      kind: "mac",
      name: "Studio Mac",
      window: true,
      user: { name: userInfo().username, uid: process.getuid?.() ?? userInfo().uid },
    });
    const peer = await connectClient(device);
    peers.push(peer);
    await resizeWindow(app.app, page, { width: 1280, height: 900 });
    await openDevices(page);
    await expect(page.locator('[data-device-add="mac"]')).toBeVisible();
    expect(existsSync(phoneDoor)).toBe(true);
    const studio = page.locator(`[data-device-select="${device.deviceId}"]`);
    await expect(studio).toContainText("Studio Mac");
    await atRest(studio);
    await studio.scrollIntoViewIfNeeded();
    await expect(studio).toBeInViewport({ ratio: 1 });
    await windowShot(page, test.info().outputPath("evidence", "devices-policy-before.png"));

    writeFileSync(file, OFF);
    const notice = page.locator("[data-devices-remote-policy]");
    const suspended = page.locator(`[data-device-row="${device.deviceId}"]`);
    await expect(notice).toContainText(m.settingsPolicyHeading());
    await expect(suspended).toContainText("Studio Mac");
    await expect(page.locator("[data-device-add]")).toHaveCount(0);
    expect(await peer.closed).toBe(1006);
    expect(existsSync(phoneDoor)).toBe(false);
    expect(await page.evaluate(() => window.infinitary.app.healthcheck())).toMatchObject({
      ok: true,
    });
    await expect(
      page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" })),
    ).rejects.toThrow(REMOTE_ACCESS_DISABLED);
    await atRest(notice);
    await notice.scrollIntoViewIfNeeded();
    await expect(notice).toBeInViewport({ ratio: 1 });
    await expect(suspended).toBeInViewport({ ratio: 1 });
    await windowShot(page, test.info().outputPath("evidence", "devices-policy-after.png"));

    rmSync(file);
    await expect(notice).toHaveCount(0);
    await expect(page.locator('[data-device-add="mac"]')).toBeVisible();
    peers.push(await connectClient(device));
  } finally {
    for (const peer of peers) await peer.close();
    await app.close();
  }
});

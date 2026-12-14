import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { claimLink } from "../../src/core/devices/dial";
import { appPathsFor } from "../../src/core/paths";
import * as m from "../../src/shared/i18n/messages.generated";
import { REMOTE_KIND_NOT_ALLOWED } from "../../src/shared/managedPolicy";
import { answersAt } from "../helpers/answersAt";
import { connectClient } from "../helpers/connectionClient";
import { scratchDir } from "../helpers/scratchDirs";
import { openDevices } from "./deviceFixtures";
import { launchApp } from "./launch";
import { atRest, resizeWindow } from "./layout";
import { windowShot } from "./pictures";

// Another user on the computer the test runs on, as a computer that runs work says it.
const ANOTHER_USER = { name: "builder", uid: (process.getuid?.() ?? 0) + 1 };
const allow = (...kinds: string[]) => JSON.stringify({ allowRemoteAccess: kinds });

// The approved remote allow list (docs/managed-policy.md, "Remote access by
// kind"): an organization names the kinds of remote connection it allows, and
// the app keeps every other kind closed, in both directions, and closes an
// open connection the moment its kind leaves the list.
test("the organization's list keeps each kind of remote connection open or closed while the app runs", async () => {
  const folder = scratchDir("remote-allow-list-");
  const file = join(folder, "managed-policy.json");
  const app = await launchApp({
    env: { INFINITARY_MANAGED_POLICY_DIR: folder, INFINITARY_JOINS_FROM_ANOTHER_MAC: "1" },
  });
  const peers: Awaited<ReturnType<typeof connectClient>>[] = [];
  try {
    const { page, connectionPort } = app;
    const phoneDoor = appPathsFor(app.userDataDir).phoneDoorDir;
    const { link } = await page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    const mac = await claimLink(link, { kind: "mac", name: "Studio Mac", user: ANOTHER_USER });
    const forPhone = await page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "mac", phone: true }),
    );
    const phone = await claimLink(forPhone.link, {
      kind: "mac",
      name: "Test iPhone",
      system: "ios",
    });
    const asPhone = { system: { system: "ios", chip: "arm64" } };
    // A connection still open answers what it asks.
    const answers = (client: Awaited<ReturnType<typeof connectClient>>) =>
      client.invoke("inf:cards:list", []);
    const view = await connectClient(mac, { as: "view" });
    const work = await connectClient(mac, { as: "work" });
    const firstPhone = await connectClient(phone, asPhone);
    peers.push(view, work, firstPhone);
    await resizeWindow(app.app, page, { width: 1280, height: 1200 });
    await openDevices(page);
    const notice = page.locator("[data-devices-remote-policy]");
    const add = (kind: string) => page.locator(`[data-device-add="${kind}"]`);
    await expect(add("mac")).toBeVisible();
    await expect(notice).toHaveCount(0);

    // Work on other computers only: the window and the phone close, the
    // work stays, and the window's switch reads fixed by the organization.
    writeFileSync(file, allow("work-computers"));
    await expect(notice).toContainText(
      m.settingsPolicyListAllowedOnly({ items: m.settingsPolicyRemoteKindWork() }),
    );
    expect(await view.closed).toBe(1006);
    expect(await firstPhone.closed).toBe(1006);
    await expect(connectClient(phone, asPhone)).rejects.toThrow("refused: 401");
    // Work asks only work's own channels; its refusal of a window's request is still an answer.
    await expect(answers(work)).rejects.toThrow("inf:cards:list is answered only on");
    await expect(add("mac")).toBeVisible();
    await expect(add("phone")).toHaveCount(0);
    await expect(add("user")).toHaveCount(0);
    // Another first mate would be reached as its window, so this app offers none.
    await expect(page.locator("[data-first-mates-add]")).toHaveCount(0);
    await page.locator(`[data-device-select="${mac.deviceId}"]`).click();
    const control = page.locator(
      `[data-device-abilities="${mac.deviceId}"] [data-ability="control"]`,
    );
    await expect(control).toHaveAttribute("data-fixed", "policy");
    await expect(control).toContainText(m.settingsDevicesAbilityFixedPolicy());
    await atRest(control);
    await windowShot(page, test.info().outputPath("evidence", "devices-allow-work.png"));
    const again = await connectClient(mac, { as: "work" });
    await again.close();

    // Phones only, where a second source also allows work: only the kinds
    // both list stay, so the computer's work closes while the phone stays,
    // the phone door stays, and a link for another user here is refused.
    const dropIns = join(folder, "managed-policy.d");
    mkdirSync(dropIns);
    writeFileSync(join(dropIns, "wider.json"), allow("phones", "work-computers"));
    writeFileSync(file, allow("phones", "work-computers"));
    await expect(async () => {
      await (await connectClient(phone, asPhone)).close();
    }).toPass();
    const phoneBack = await connectClient(phone, asPhone);
    peers.push(phoneBack);
    writeFileSync(file, allow("phones"));
    await expect(notice).toContainText(m.settingsPolicyRemoteKindPhones());
    expect(await work.closed).toBe(1006);
    await answers(phoneBack);
    await expect(add("phone")).toBeVisible();
    await expect(add("mac")).toHaveCount(0);
    expect(existsSync(phoneDoor)).toBe(true);
    await expect(
      page.evaluate(() => window.infinitary.devices.invite({ kind: "work" })),
    ).rejects.toThrow(REMOTE_KIND_NOT_ALLOWED);
    await expect(connectClient(mac, { as: "view" })).rejects.toThrow("refused: 401");
    rmSync(dropIns, { recursive: true });

    // Other users on this computer only: no network kind is left, so the
    // phone closes with its door, and the home still answers on loopback.
    writeFileSync(file, allow("this-computer-users"));
    await expect(notice).toContainText(m.settingsPolicyRemoteKindUsers());
    expect(await phoneBack.closed).toBe(1006);
    await expect(add("user")).toBeVisible();
    await expect(add("phone")).toHaveCount(0);
    await expect.poll(() => existsSync(phoneDoor)).toBe(false);
    expect(await answersAt(connectionPort)).toBe(true);

    // Windows only: the computer's window gets in again, and the phone stays out.
    writeFileSync(file, allow("computer-windows"));
    await expect(notice).toContainText(m.settingsPolicyRemoteKindWindows());
    await expect(page.locator("[data-first-mates-add]")).toBeVisible();
    await expect(async () => {
      const back = await connectClient(mac, { as: "view" });
      await back.close();
    }).toPass();
    await expect(connectClient(phone, asPhone)).rejects.toThrow("refused: 401");

    // A source that cannot be read leaves no kind open.
    writeFileSync(file, "{ not json");
    await expect(notice).toContainText(m.settingsPolicyRemoteOff());
    await expect(add("mac")).toHaveCount(0);

    // Turning remote access off wins over any list.
    writeFileSync(
      file,
      JSON.stringify({ disableRemoteAccess: true, allowRemoteAccess: ["phones"] }),
    );
    await expect(add("phone")).toHaveCount(0);
    await expect(connectClient(mac, { as: "work" })).rejects.toThrow();

    rmSync(file);
    await expect(notice).toHaveCount(0);
    await expect(add("mac")).toBeVisible();
    await expect(add("phone")).toBeVisible();
    peers.push(await connectClient(mac, { as: "work" }));
    await expect(async () => {
      await (await connectClient(phone, asPhone)).close();
    }).toPass();
  } finally {
    for (const peer of peers) await peer.close();
    await app.close();
  }
});

// The same list holds when this app would be a view of another first mate.
test("the list leaves this app no window into another first mate while windows are left out", async () => {
  const folder = scratchDir("remote-allow-list-view-");
  writeFileSync(join(folder, "managed-policy.json"), allow("phones", "work-computers"));
  const app = await launchApp({ env: { INFINITARY_MANAGED_POLICY_DIR: folder } });
  const other = await launchApp({}).catch(async (error: unknown) => {
    await app.close();
    throw error;
  });
  try {
    const { link } = await other.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "mac" }),
    );
    await expect(
      app.page.evaluate((text) => window.infinitary.devices.join(text), link),
    ).rejects.toThrow(REMOTE_KIND_NOT_ALLOWED);
    expect(await app.page.evaluate(() => window.infinitary.app.healthcheck())).toMatchObject({
      ok: true,
    });
  } finally {
    await Promise.all([other.close(), app.close()]);
  }
});

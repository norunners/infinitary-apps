import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { claimLink } from "@core/devices/dial";
import { JoinedHome } from "@core/devices/joinedHome";
import { joinHome } from "@core/helper/join";
import { createClientTailscaleDialer } from "@core/tailscale/clientDialer";
import { expect, test } from "@playwright/test";
import { parsePairingLink } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { connectClient } from "../helpers/connectionClient";
import { writeTailscaleStandIn } from "../helpers/tailscaleStandIn";
import { ask, linkInTab, openDevices, selectDevice } from "./deviceFixtures";
import { type HelperRun, startHelper } from "./helperRun";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { pressKey } from "./windowKeys";

/**
 * Built-in Tailscale in Settings -> Devices (INF-9620 part 1):
 * - Off by default.
 * - Keyboard-accessible switch turns it on, shows Tailscale sign-in, then
 *   account, device name, key expiry, and MagicDNS/HTTPS console warning.
 * - Pairing links carry its Tailscale address while on and drop it when off.
 * - A paired device arriving over the built-in Tailscale channel reads
 *   "reached over Tailscale as <name>".
 * - First mate app_change for device-tailscale raises the consent card.
 */
test("built-in Tailscale switch, sign-in, link address, caller label, and first-mate consent card", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "inf-e2e-ts-"));
  const triggerFile = join(scratch, "signed-in.flag");
  const peerListenFile = join(scratch, "peer-listen.txt");
  const standIn = writeTailscaleStandIn(scratch, {
    initialState: "NeedsLogin",
    signInTriggerFile: triggerFile,
    peerListenFile,
    account: "alex@example.com",
    dnsName: "infinitary-studio.tail1234.ts.net",
    tailscaleIPs: ["100.64.0.42"],
    keyExpiry: "2027-06-15T00:00:00Z",
    magicDnsEnabled: false,
    httpsEnabled: false,
    caller: {
      nodeName: "alex-iphone",
      dnsName: "alex-iphone.tail1234.ts.net",
      loginName: "alex@example.com",
      tailscaleIP: "100.64.0.99",
    },
  });

  const app = await launchApp({
    withMockProvider: true,
    env: { INFINITARY_TAILSCALE_BIN: standIn },
  });
  try {
    const { page } = app;
    await openDevices(page);

    const tsRow = page.locator('[data-device-way="tailscale"]');
    await expect(tsRow).toBeVisible();
    await expect(tsRow).toHaveAttribute("data-on", "no");

    // Toggle on via keyboard (focus + Space on the switch).
    const toggle = tsRow.getByRole("switch", { name: "Built-in Tailscale" });
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await pressKey(toggle, "Space");

    // Needs login -> Sign in button appears.
    await expect(tsRow.locator("[data-tailscale-sign-in]")).toBeVisible();

    // Complete stand-in sign-in -> Running with account, name, expiry, and DNS/HTTPS warning.
    writeFileSync(triggerFile, "ok", "utf8");
    await expect(tsRow).toHaveAttribute("data-on", "yes");
    await expect(tsRow).toContainText("infinitary-studio.tail1234.ts.net");
    await expect(tsRow).toContainText("alex@example.com");
    await expect(tsRow).toContainText("2027");
    await expect(tsRow.locator("[data-tailscale-dns-warning]")).toBeVisible();
    await expect(tsRow.locator("[data-tailscale-console]")).toBeVisible();

    // Pairing link carries the built-in Tailscale address while on.
    await page.locator('[data-device-add="mac"]').click();
    await page
      .getByRole("button", { name: "Paste a link into Infinitary there", exact: true })
      .click();
    const link = (await linkInTab(page).textContent()) ?? "";
    const parsed = parsePairingLink(link);
    const offered = [parsed.at, ...(parsed.also ?? [])];
    expect(offered.some((addr) => addr.startsWith("100.64.0.42:"))).toBe(true);

    // Pair a device and connect through the stand-in Tailscale forwarder -> "reached over Tailscale as alex-iphone".
    const peerAddr = readFileSync(peerListenFile, "utf8").trim();
    const grant = await claimLink(
      link,
      { kind: "mac", name: "Alex iPhone", system: "ios" },
      {
        target: { address: peerAddr },
      },
    );
    const conn = await connectClient({ ...grant, at: peerAddr });
    try {
      const row = await selectDevice(page, grant.deviceId);
      await expect(row).toContainText(m.settingsDevicesReachedTailscaleAs({ name: "alex-iphone" }));
    } finally {
      await conn.close();
    }

    // Toggle off via keyboard -> stops helper and removes Tailscale address from new links.
    await page.locator('[data-device-select="this-mac"]').click();
    await pressKey(toggle, "Space");
    await expect(tsRow).toHaveAttribute("data-on", "no");

    // Verify a new pairing link no longer carries the Tailscale address once off.
    await page.locator('[data-device-add="mac"]').click();
    await page
      .getByRole("button", { name: "Paste a link into Infinitary there", exact: true })
      .click();
    const offLink = (await linkInTab(page).textContent()) ?? "";
    const offParsed = parsePairingLink(offLink);
    const offOffered = [offParsed.at, ...(offParsed.also ?? [])];
    expect(offOffered.some((addr) => addr.startsWith("100.64.0.42:"))).toBe(false);

    // First mate app_change for device-tailscale raises the consent card (never mutates directly),
    // and pressing Turn on Tailscale opens Devices and turns the switch on.
    await page
      .getByRole("button", { name: "Back", exact: true })
      .click()
      .catch(() => {});
    await ask(page, "device-tailscale", { enabled: true });
    const turnOnButton = page.getByRole("button", { name: "Turn on Tailscale", exact: true });
    await expect(turnOnButton).toBeVisible();
    await turnOnButton.click();
    await expect(tsRow).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect(tsRow).toHaveAttribute("data-on", "yes");
  } finally {
    await app.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("controlling computer shows this computer's Tailscale on its own row and signs in separately from the home", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "inf-e2e-ts-view-"));
  const triggerFile = join(scratch, "air-signed-in.flag");
  const airStandIn = writeTailscaleStandIn(scratch, {
    initialState: "NeedsLogin",
    signInTriggerFile: triggerFile,
    account: "alex@example.com",
    dnsName: "infinitary-macbook-air.tail1234.ts.net",
    tailscaleIPs: ["100.64.0.55"],
    keyExpiry: "2027-08-20T00:00:00Z",
    magicDnsEnabled: true,
    httpsEnabled: true,
  });
  const proData = join(scratch, "pro");
  const airData = join(scratch, "air");
  const pro = await launchApp({
    userDataDir: proData,
    env: {
      INFINITARY_DEVICE_NAME: "MacBook Pro",
      INFINITARY_JOINS_FROM_ANOTHER_MAC: "1",
    },
  });
  let air: Awaited<ReturnType<typeof launchApp>> | null = null;
  try {
    const link = (await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" })))
      .link;
    const grant = await claimLink(link, {
      kind: "mac",
      name: "MacBook Air",
      window: true,
      user: { name: userInfo().username, uid: userInfo().uid },
    });
    new JoinedHome(join(airData, "joined")).join(grant, Date.now(), "MacBook Pro");

    air = await launchApp({
      userDataDir: airData,
      env: { INFINITARY_TAILSCALE_BIN: airStandIn },
    });
    const { page } = air;
    await openDevices(page);

    // This computer's Tailscale sits on its own row in Your devices, never under Controlling
    // (the captain's ask: "the tailscale section doesn't feel belong under the 'controlling' one").
    await expect(page.locator("[data-controlling-row]")).toBeVisible();
    const ownRow = await selectDevice(page, grant.deviceId);

    // Distinct row and switch label for this controlling computer vs the home computer.
    const localBox = ownRow.locator("[data-local-tailscale]");
    await expect(localBox).toBeVisible();
    // Read once this computer's status has drawn its box, so a second box anywhere else,
    // such as under Controlling, fails every time rather than by timing.
    await expect(page.locator("[data-local-tailscale]")).toHaveCount(1);
    await expect(localBox).toContainText(m.settingsDevicesTailscaleThisComputerTitle());
    const localToggle = localBox.getByRole("switch", {
      name: m.settingsDevicesTailscaleThisComputerSwitch(),
    });
    await expect(localToggle).toHaveAttribute("aria-checked", "false");

    // Toggle this controlling computer's built-in Tailscale on via keyboard and complete sign-in.
    await pressKey(localToggle, "Space");
    await expect(localBox.locator("[data-tailscale-sign-in]")).toBeVisible();
    writeFileSync(triggerFile, "ok", "utf8");
    await expect(localBox.locator('[data-device-way="tailscale"]')).toHaveAttribute(
      "data-on",
      "yes",
    );
    await expect(localBox).toContainText("infinitary-macbook-air.tail1234.ts.net");
    await expect(localBox).toContainText("alex@example.com");

    // Sign out from this controlling computer's built-in Tailscale device.
    await localBox.getByRole("button", { name: m.settingsDevicesTailscaleSignOut() }).click();
    await expect(localBox.locator('[data-device-way="tailscale"]')).toHaveAttribute(
      "data-on",
      "no",
    );
    await expect(localBox.locator("[data-tailscale-sign-in]")).toBeVisible();
  } finally {
    await air?.close();
    await pro.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("home and controlling apps set built-in Tailscale for every connected desktop computer", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "inf-e2e-ts-remote-"));
  const workTrigger = join(scratch, "work-signed-in.flag");
  const airTrigger = join(scratch, "air-signed-in.flag");
  const workStandInDir = join(scratch, "work-bin");
  const airStandInDir = join(scratch, "air-bin");
  mkdirSync(workStandInDir, { recursive: true });
  mkdirSync(airStandInDir, { recursive: true });
  const workStandIn = writeTailscaleStandIn(workStandInDir, {
    initialState: "NeedsLogin",
    signInTriggerFile: workTrigger,
    account: "alex@example.com",
    dnsName: "infinitary-linux-box.tail1234.ts.net",
    tailscaleIPs: ["100.64.0.61"],
    keyExpiry: "2027-08-20T00:00:00Z",
    magicDnsEnabled: true,
    httpsEnabled: true,
  });
  const airStandIn = writeTailscaleStandIn(airStandInDir, {
    initialState: "NeedsLogin",
    signInTriggerFile: airTrigger,
    account: "alex@example.com",
    dnsName: "infinitary-macbook-air.tail1234.ts.net",
    tailscaleIPs: ["100.64.0.62"],
    keyExpiry: "2027-08-20T00:00:00Z",
    magicDnsEnabled: true,
    httpsEnabled: true,
  });

  const proData = join(scratch, "pro");
  const airData = join(scratch, "air");
  const workUserData = join(scratch, "work-user");
  const workDataDir = join(workUserData, "work");
  mkdirSync(workDataDir, { recursive: true });

  const pro = await launchApp({
    userDataDir: proData,
    env: {
      INFINITARY_DEVICE_NAME: "MacBook Pro",
      INFINITARY_JOINS_FROM_ANOTHER_MAC: "1",
    },
  });
  let air: Awaited<ReturnType<typeof launchApp>> | null = null;
  let workRun: HelperRun | null = null;
  const workTailscale = createClientTailscaleDialer({
    userDataDir: workUserData,
    binaryPath: workStandIn,
    computerName: () => "Linux Box",
    preferExistingProxy: true,
  });

  try {
    // 1. Pair and start headless work computer ("Linux Box").
    const workLink = (
      await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }))
    ).link;
    const workJoined = await joinHome({
      text: workLink,
      dataDir: workDataDir,
      io: { say: () => {}, ask: async () => "yes" },
      device: {
        name: "Linux Box",
        user: { name: userInfo().username, uid: userInfo().uid },
      },
      timeoutMs: 5_000,
    });
    if (!workJoined.ok) throw new Error(workJoined.reason);
    const workId = workJoined.grant.deviceId;
    const startedWork = startHelper({
      dataDir: workDataDir,
      say: () => {},
      retryMs: [50],
      log: () => {},
      tailscale: workTailscale,
    });
    if (!startedWork.ok) throw new Error(startedWork.reason);
    workRun = startedWork.run;

    // 2. Pair and launch controlling computer ("MacBook Air").
    const airLink = (
      await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }))
    ).link;
    const airGrant = await claimLink(airLink, {
      kind: "mac",
      name: "MacBook Air",
      window: true,
      user: { name: userInfo().username, uid: userInfo().uid },
    });
    const airId = airGrant.deviceId;
    new JoinedHome(join(airData, "joined")).join(airGrant, Date.now(), "MacBook Pro");
    air = await launchApp({
      userDataDir: airData,
      env: { INFINITARY_TAILSCALE_BIN: airStandIn },
    });

    // 3. From Home ("MacBook Pro") Settings -> Devices, control Linux Box (work computer).
    await openDevices(pro.page);
    await selectDevice(pro.page, workId);
    const proWorkRow = pro.page.locator(`[data-device-tailscale="${workId}"]`);
    await expect(proWorkRow).toBeVisible();
    const proWorkToggle = proWorkRow.getByRole("switch", {
      name: m.settingsDevicesTailscaleSwitchOnPlace({ place: "Linux Box" }),
    });
    await expect(proWorkToggle).toHaveAttribute("aria-checked", "false");
    await pressKey(proWorkToggle, "Space");
    await expect(proWorkRow.locator("[data-tailscale-sign-in]")).toBeVisible();
    writeFileSync(workTrigger, "ok", "utf8");
    await expect(proWorkRow.locator('[data-device-way="tailscale"]')).toHaveAttribute(
      "data-on",
      "yes",
    );
    await expect(proWorkRow).toContainText("infinitary-linux-box.tail1234.ts.net");
    await proWorkRow.getByRole("button", { name: m.settingsDevicesTailscaleSignOut() }).click();
    await expect(proWorkRow.locator('[data-device-way="tailscale"]')).toHaveAttribute(
      "data-on",
      "no",
    );
    await expect(proWorkRow.locator("[data-tailscale-sign-in]")).toBeVisible();
    await pressKey(proWorkToggle, "Space");
    await expect(proWorkToggle).toHaveAttribute("aria-checked", "false");
    rmSync(workTrigger, { force: true });

    // 4. From Home ("MacBook Pro") Settings -> Devices, control MacBook Air (connected controlling computer).
    await selectDevice(pro.page, airId);
    const proAirRow = pro.page.locator(`[data-device-tailscale="${airId}"]`);
    await expect(proAirRow).toBeVisible();
    const proAirToggle = proAirRow.getByRole("switch", {
      name: m.settingsDevicesTailscaleSwitchOnPlace({ place: "MacBook Air" }),
    });
    await expect(proAirToggle).toHaveAttribute("aria-checked", "false");
    await pressKey(proAirToggle, "Space");
    await expect(proAirRow.locator("[data-tailscale-sign-in]")).toBeVisible();
    writeFileSync(airTrigger, "ok", "utf8");
    await expect(proAirRow.locator('[data-device-way="tailscale"]')).toHaveAttribute(
      "data-on",
      "yes",
    );
    await expect(proAirRow).toContainText("infinitary-macbook-air.tail1234.ts.net");
    await proAirRow.getByRole("button", { name: m.settingsDevicesTailscaleSignOut() }).click();
    await expect(proAirRow.locator('[data-device-way="tailscale"]')).toHaveAttribute(
      "data-on",
      "no",
    );

    // 5. From Controlling app ("MacBook Air") Settings -> Devices:
    //    - Its own row shows this computer's Tailscale from the local channels, not the peer row
    //      the home drives, and reads the sign-out the home just made.
    //    - Linux Box's row turns built-in Tailscale on, signs in, and signs out.
    await openDevices(air.page);
    const airOwnRow = await selectDevice(air.page, airId);
    await expect(air.page.locator(`[data-device-tailscale="${airId}"]`)).toHaveCount(0);
    await expect(
      airOwnRow.locator("[data-local-tailscale] [data-tailscale-sign-in]"),
    ).toBeVisible();

    await selectDevice(air.page, workId);
    const airWorkRow = air.page.locator(`[data-device-tailscale="${workId}"]`);
    await expect(airWorkRow).toBeVisible();
    const airWorkToggle = airWorkRow.getByRole("switch", {
      name: m.settingsDevicesTailscaleSwitchOnPlace({ place: "Linux Box" }),
    });
    await expect(airWorkToggle).toHaveAttribute("aria-checked", "false");
    await pressKey(airWorkToggle, "Space");
    await expect(airWorkRow.locator("[data-tailscale-sign-in]")).toBeVisible();
    writeFileSync(workTrigger, "ok", "utf8");
    await expect(airWorkRow.locator('[data-device-way="tailscale"]')).toHaveAttribute(
      "data-on",
      "yes",
    );
    await expect(airWorkRow).toContainText("infinitary-linux-box.tail1234.ts.net");
    await airWorkRow.getByRole("button", { name: m.settingsDevicesTailscaleSignOut() }).click();
    await expect(airWorkRow.locator('[data-device-way="tailscale"]')).toHaveAttribute(
      "data-on",
      "no",
    );
  } finally {
    await workRun?.stop().catch(() => {});
    await workTailscale.close().catch(() => {});
    await air?.close();
    await pro.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});

/**
 * Your devices marks who is on Tailscale (the approved plan for the Tailscale
 * marks; docs/devices.md, "Who is on Tailscale"): each map line says its
 * contact and turns the warning color with "No Tailscale" when either end is
 * off; the bar counts devices on Tailscale; a row that is off says who cannot
 * reach the first mate's computer; a computer on the Tailscale app counts as
 * on; a phone, which cannot say yet, never warns.
 */
test("Your devices marks which devices are on Tailscale on the map, the bar and each row", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "inf-e2e-ts-marks-"));
  const workTrigger = join(scratch, "box-signed-in.flag");
  const bin = (name: string) => {
    const dir = join(scratch, name);
    mkdirSync(dir, { recursive: true });
    return dir;
  };
  const proStandIn = writeTailscaleStandIn(bin("pro-bin"), {
    initialState: "Running",
    account: "alex@example.com",
    tailnet: "example.com",
    dnsName: "infinitary-macbook-pro.tail1234.ts.net",
    tailscaleIPs: ["100.64.0.70"],
  });
  const workStandIn = writeTailscaleStandIn(bin("work-bin"), {
    initialState: "NeedsLogin",
    signInTriggerFile: workTrigger,
    account: "alex@example.com",
    tailnet: "example.com",
    dnsName: "infinitary-linux-box.tail1234.ts.net",
    tailscaleIPs: ["100.64.0.71"],
  });
  const airStandIn = writeTailscaleStandIn(bin("air-bin"), {
    initialState: "NeedsLogin",
    account: "alex@example.com",
    dnsName: "infinitary-macbook-air.tail1234.ts.net",
    tailscaleIPs: ["100.64.0.72"],
  });
  const proData = join(scratch, "pro");
  const airData = join(scratch, "air");
  const workUserData = join(scratch, "work-user");
  const workDataDir = join(workUserData, "work");
  mkdirSync(workDataDir, { recursive: true });

  const pro = await launchApp({
    userDataDir: proData,
    env: {
      INFINITARY_DEVICE_NAME: "MacBook Pro",
      INFINITARY_JOINS_FROM_ANOTHER_MAC: "1",
      INFINITARY_TAILSCALE_BIN: proStandIn,
    },
  });
  let air: Awaited<ReturnType<typeof launchApp>> | null = null;
  let workRun: HelperRun | null = null;
  let phone: Awaited<ReturnType<typeof connectClient>> | null = null;
  const workTailscale = createClientTailscaleDialer({
    userDataDir: workUserData,
    binaryPath: workStandIn,
    computerName: () => "Linux Box",
    preferExistingProxy: true,
  });
  try {
    const user = { name: userInfo().username, uid: userInfo().uid };
    const invite = async (kind: "mac" | "work") =>
      (await pro.page.evaluate((k) => window.infinitary.devices.invite({ kind: k }), kind)).link;

    // Linux Box: built-in Tailscale off, and no Tailscale app.
    const workJoined = await joinHome({
      text: await invite("work"),
      dataDir: workDataDir,
      io: { say: () => {}, ask: async () => "yes" },
      device: { name: "Linux Box", user },
      timeoutMs: 5_000,
    });
    if (!workJoined.ok) throw new Error(workJoined.reason);
    const boxId = workJoined.grant.deviceId;
    const startedWork = startHelper({
      dataDir: workDataDir,
      say: () => {},
      retryMs: [50],
      log: () => {},
      tailscale: workTailscale,
      privateNetwork: () => false,
    });
    if (!startedWork.ok) throw new Error(startedWork.reason);
    workRun = startedWork.run;

    // MacBook Air: built-in Tailscale off, on Tailscale through the Tailscale app's address.
    const airGrant = await claimLink(await invite("mac"), {
      kind: "mac",
      name: "MacBook Air",
      window: true,
      user,
    });
    const airId = airGrant.deviceId;
    new JoinedHome(join(airData, "joined")).join(airGrant, Date.now(), "MacBook Pro");
    air = await launchApp({
      userDataDir: airData,
      env: { INFINITARY_TAILSCALE_BIN: airStandIn, INFINITARY_STAND_IN_ADDRESSES: "100.101.12.7" },
    });

    // An iPhone, connected, which cannot say where it stands on Tailscale.
    const iphoneGrant = await claimLink(await invite("mac"), {
      kind: "mac",
      name: "iPhone",
      window: true,
      user,
    });
    const iphoneId = iphoneGrant.deviceId;
    phone = await connectClient(iphoneGrant, { system: { system: "ios", chip: "arm64" } });

    await resizeWindow(pro.app, pro.page, { width: 1280, height: 1000 });
    await openDevices(pro.page);
    const map = pro.page.locator("[data-device-topology]");
    const count = map.locator("[data-topology-tailscale]");
    const line = (id: string) => map.locator(`[data-topology-line="${id}"]`);
    const homeTile = map.locator('[data-device-select="this-mac"]');
    await expect(map.locator('[data-layout="map"]')).toBeVisible();

    // 1. This computer is off: every line, the phone's included, cannot use Tailscale.
    await expect(count).toHaveText(m.settingsDevicesMapTailscaleCount({ count: "1", total: "4" }));
    await expect(count).toHaveAttribute("data-tone", "warn");
    await expect(homeTile).toHaveAttribute("data-tailscale-gap", "true");
    await expect(homeTile).toContainText(m.settingsDevicesMapNoTailscale());
    for (const id of [boxId, airId, iphoneId]) {
      await expect(line(id)).toHaveAttribute("data-tone", "warn");
      await expect(line(id)).toContainText(m.settingsDevicesMapNoTailscale());
    }
    const homeWay = pro.page.locator('[data-device-way="tailscale"]').first();
    await expect(homeWay.locator('[data-tailscale-standing="gap"]')).toHaveText(
      m.settingsDevicesTailscaleGapHome({ home: m.placeThisComputer() }),
    );

    // 2. This computer turns built-in Tailscale on from the keyboard: only Linux Box stays a gap.
    await pressKey(homeWay.getByRole("switch", { name: "Built-in Tailscale" }), "Space");
    await expect(homeWay).toHaveAttribute("data-on", "yes");
    await expect(count).toHaveText(m.settingsDevicesMapTailscaleCount({ count: "2", total: "4" }));
    await expect(count).toHaveAttribute("data-tone", "warn");
    await expect(homeTile).not.toHaveAttribute("data-tailscale-gap", "true");
    await expect(line(boxId)).toHaveAttribute("data-tone", "warn");
    await expect(line(boxId)).toHaveText(m.settingsDevicesMapNoTailscale());
    for (const id of [airId, iphoneId]) {
      await expect(line(id)).toHaveAttribute("data-tone", "live");
      await expect(line(id)).toHaveText(m.settingsDevicesMapLive());
    }
    // The line's words are drawn for the eye; its tile carries them for a screen reader.
    await expect(line(boxId)).toHaveAttribute("aria-hidden", "true");
    await expect(map.locator(`[data-device-select="${boxId}"]`)).toContainText(
      m.settingsDevicesMapNoTailscale(),
    );

    await selectDevice(pro.page, boxId);
    const boxWay = pro.page.locator(`[data-device-tailscale="${boxId}"]`);
    await expect(boxWay.locator('[data-tailscale-standing="gap"]')).toHaveText(
      m.settingsDevicesTailscaleGap({ device: "Linux Box", home: m.placeThisComputer() }),
    );
    await selectDevice(pro.page, airId);
    await expect(
      pro.page.locator(`[data-device-tailscale="${airId}"] [data-tailscale-standing="on"]`),
    ).toHaveText(m.settingsDevicesTailscaleApp());

    // 3. Linux Box turns built-in Tailscale on: Signing in, then on, and nothing warns.
    await selectDevice(pro.page, boxId);
    await pressKey(
      boxWay.getByRole("switch", {
        name: m.settingsDevicesTailscaleSwitchOnPlace({ place: "Linux Box" }),
      }),
      "Space",
    );
    await expect(line(boxId)).toHaveText(m.settingsDevicesMapSigningIn());
    await expect(line(boxId)).toHaveAttribute("data-tone", "live");
    await expect(boxWay.locator("[data-tailscale-standing]")).toHaveCount(0);
    writeFileSync(workTrigger, "ok", "utf8");
    await expect(line(boxId)).toHaveText(m.settingsDevicesMapLive());
    await expect(count).toHaveText(m.settingsDevicesMapTailscaleCount({ count: "3", total: "4" }));
    await expect(count).not.toHaveAttribute("data-tone", "warn");

    // 4. List shows the same words on each row: Linux Box signs out and reads No Tailscale there.
    await boxWay.getByRole("button", { name: m.settingsDevicesTailscaleSignOut() }).click();
    await pressKey(
      boxWay.getByRole("switch", {
        name: m.settingsDevicesTailscaleSwitchOnPlace({ place: "Linux Box" }),
      }),
      "Space",
    );
    await expect(line(boxId)).toHaveText(m.settingsDevicesMapNoTailscale());
    await pressKey(
      map.getByRole("button", { name: m.settingsDevicesListMode(), exact: true }),
      "Enter",
    );
    await expect(map.locator('[data-layout="list"]')).toBeVisible();
    await expect(map.locator(`[data-device-select="${boxId}"] [data-contact]`)).toContainText(
      m.settingsDevicesMapNoTailscale(),
    );
    await expect(map.locator(`[data-device-select="${airId}"] [data-contact]`)).not.toContainText(
      m.settingsDevicesMapNoTailscale(),
    );

    // 5. The controlling computer's own row reads it is on through the Tailscale app.
    await openDevices(air.page);
    const airOwnRow = await selectDevice(air.page, airId);
    await expect(
      airOwnRow.locator('[data-local-tailscale] [data-tailscale-standing="on"]'),
    ).toHaveText(m.settingsDevicesTailscaleApp());
  } finally {
    await phone?.close().catch(() => {});
    await workRun?.stop().catch(() => {});
    await workTailscale.close().catch(() => {});
    await air?.close();
    await pro.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});

/**
 * A phone says whether it is on Tailscale (the approved Tailscale marks plan's
 * phone part; docs/devices.md, "Who is on Tailscale"): a phone off reads as a
 * gap on its line, in the count and on its row, which says where on the phone
 * to turn it on and offers no switch; on in its app or through the Tailscale
 * app it reads on; a phone that never says, as one on an older app, never warns.
 */
test("a phone's own Tailscale marks its line, the count and its row", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "inf-e2e-ts-phone-"));
  const proStandIn = writeTailscaleStandIn(join(scratch, "pro-bin"), {
    initialState: "Running",
    account: "alex@example.com",
    tailnet: "example.com",
    dnsName: "infinitary-macbook-pro.tail1234.ts.net",
    tailscaleIPs: ["100.64.0.70"],
  });
  const pro = await launchApp({
    userDataDir: join(scratch, "pro"),
    env: { INFINITARY_DEVICE_NAME: "MacBook Pro", INFINITARY_TAILSCALE_BIN: proStandIn },
  });
  const phones: Awaited<ReturnType<typeof connectClient>>[] = [];
  try {
    const user = { name: userInfo().username, uid: userInfo().uid };
    const join_ = async (name: string) => {
      const link = (
        await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }))
      ).link;
      const grant = await claimLink(link, { kind: "mac", name, window: true, user });
      const client = await connectClient(grant, { system: { system: "ios", chip: "arm64" } });
      phones.push(client);
      return { id: grant.deviceId, client };
    };
    const iphone = await join_("iPhone");
    const ipad = await join_("iPad");

    await resizeWindow(pro.app, pro.page, { width: 1280, height: 1000 });
    await openDevices(pro.page);
    const map = pro.page.locator("[data-device-topology]");
    const count = map.locator("[data-topology-tailscale]");
    const line = (id: string) => map.locator(`[data-topology-line="${id}"]`);
    await expect(map.locator('[data-layout="map"]')).toBeVisible();
    // This computer turns built-in Tailscale on, so a gap on a line is the phone's own.
    const homeWay = pro.page.locator('[data-device-way="tailscale"]').first();
    await pressKey(homeWay.getByRole("switch", { name: "Built-in Tailscale" }), "Space");
    await expect(homeWay).toHaveAttribute("data-on", "yes");
    await expect(line(iphone.id)).toHaveText(m.settingsDevicesMapLive());
    await expect(count).toHaveText(m.settingsDevicesMapTailscaleCount({ count: "1", total: "3" }));

    // 1. The iPhone says it is off: its line, the count and its row read a gap, with no switch.
    expect(
      await iphone.client.invoke("inf:devices:phone-tailscale", [
        { inApp: false, privateNetwork: false },
      ]),
    ).toEqual({ ok: true });
    await expect(line(iphone.id)).toHaveAttribute("data-tone", "warn");
    await expect(line(iphone.id)).toHaveText(m.settingsDevicesMapNoTailscale());
    await expect(count).toHaveText(m.settingsDevicesMapTailscaleCount({ count: "1", total: "3" }));
    await expect(count).toHaveAttribute("data-tone", "warn");
    // The iPad never says, as a phone on an older app: it reads Connected and never warns.
    await expect(line(ipad.id)).toHaveAttribute("data-tone", "live");
    await expect(line(ipad.id)).toHaveText(m.settingsDevicesMapLive());
    const row = await selectDevice(pro.page, iphone.id);
    const way = row.locator("[data-phone-tailscale]");
    await expect(way.locator('[data-tailscale-standing="gap"]')).toHaveText([
      m.settingsDevicesTailscaleGap({ device: "iPhone", home: m.placeThisComputer() }),
      m.settingsDevicesTailscalePhoneTurnOn({ device: "iPhone" }),
    ]);
    await expect(way.getByRole("switch")).toHaveCount(0);
    const ipadRow = await selectDevice(pro.page, ipad.id);
    await expect(ipadRow.locator("[data-phone-tailscale]")).toHaveCount(0);

    // 2. Tailscale in its app turns on: Connected, counted, and its row says so.
    await iphone.client.invoke("inf:devices:phone-tailscale", [
      { inApp: true, privateNetwork: false },
    ]);
    await expect(line(iphone.id)).toHaveAttribute("data-tone", "live");
    await expect(line(iphone.id)).toHaveText(m.settingsDevicesMapLive());
    await expect(count).toHaveText(m.settingsDevicesMapTailscaleCount({ count: "2", total: "3" }));
    await expect(count).not.toHaveAttribute("data-tone", "warn");
    await selectDevice(pro.page, iphone.id);
    await expect(way.locator('[data-tailscale-standing="on"]')).toHaveText(
      m.settingsDevicesTailscalePhoneInApp(),
    );

    // 3. Only the Tailscale app's address: still on.
    await iphone.client.invoke("inf:devices:phone-tailscale", [
      { inApp: false, privateNetwork: true },
    ]);
    await expect(way.locator('[data-tailscale-standing="on"]')).toHaveText(
      m.settingsDevicesTailscaleApp(),
    );
    await expect(line(iphone.id)).toHaveAttribute("data-tone", "live");
  } finally {
    for (const phone of phones) await phone.close().catch(() => {});
    await pro.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});

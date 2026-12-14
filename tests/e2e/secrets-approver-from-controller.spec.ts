import { generateKeyPairSync } from "node:crypto";
import { userInfo } from "node:os";
import { claimLink } from "@core/devices/dial";
import { expect, type Page, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { SECRET_DEVICE_WORDS } from "../../src/shared/secrets";
import { connectClient } from "../helpers/connectionClient";
import { selectDevice } from "./deviceFixtures";
import type { LaunchedApp } from "./launch";
import { feedLine } from "./rails";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { shownCard, shownCardFrame } from "./stack";
import { focusOn, pressKey } from "./windowKeys";

/**
 * Outside request #372: a first mate on a Linux computer with no screen,
 * controlled from a Mac and later a Windows PC, could not set up its first
 * approving device. The approved plan's part B (docs/secrets.md, "Setting up
 * from a computer that controls it"): while the first mate's computer cannot
 * confirm the person, a window on a computer that controls it turns on a
 * phone's Approves secret uses, and the code card's Confirm and allow in that
 * window asks that computer's own confirmation; the first mate's computer asks
 * none, and Activity names the computer that confirmed.
 * Data: the first mate on `launchSecrets`' disposable custody with one
 * invented secret and its confirmation unavailable, a second app joined as a
 * window with its own stand-in confirmation, and a stand-in phone paired over
 * the real link with a real P-256 key.
 * Completion signal: the switch on both windows' phone rows, the card's
 * actions in both windows, both confirmation counts, the home's saved
 * approving device with the computer that confirmed it, the home's feed line,
 * and the card gone from both windows once answered.
 * Prerequisites: Electron and the built renderer; no account, native store or
 * network. Shared resources: none beyond the loopback links.
 */

const AIR = "MacBook Air";
const HOME = "MacBook Pro";
const PHONE = { device: "3D1F9B42-7A6C-4E85-B0D3-5C2E8F1A9B64", label: "Planning iPhone" };

async function toDevices(page: Page) {
  await pressKey(page.getByRole("button", { name: "Settings", exact: true }), "Enter");
  await pressKey(
    page.getByRole("tablist").first().getByRole("tab", { name: "Devices", exact: true }),
    "Enter",
  );
  await expect(page.locator("[data-devices]")).toBeVisible();
}

test("a window on a computer that controls a first mate that cannot confirm sets up a phone with its own confirmation", async () => {
  test.setTimeout(180_000);
  const pro = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: HOME } });
  let air: LaunchedApp | undefined;
  try {
    await pro.app.evaluate(async () => {
      const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
      await fixture.core.services.secrets.put({
        ref: "planning-calendar",
        label: "Planning calendar",
        value: "invented-planning-token",
        expectedVersion: 0,
        expectedRevision: null,
        environment: "",
      });
      fixture.canConfirm = false;
    });
    const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    air = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: AIR } });
    const page = air.page;
    // Joining starts the window over as the other computer's, so the call is not awaited in it.
    await page.evaluate((link) => {
      void window.infinitary.devices.join(link);
    }, invite.link);
    await expect(page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
      { timeout: 30_000 },
    );
    const { link } = await pro.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "mac" }),
    );
    const grant = await claimLink(link, {
      kind: "mac",
      window: true,
      user: { name: userInfo().username, uid: process.getuid?.() ?? userInfo().uid },
      name: PHONE.label,
    });
    const phone = await connectClient(grant, { system: { system: "ios", chip: "arm64" } });
    const confirmations = (app: LaunchedApp) =>
      app.app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations);
    const saved = () =>
      pro.app.evaluate(async () => {
        const owner = await (
          globalThis as SecretsJourneyGlobal
        ).secretsJourney.core.services.secrets.ready();
        return owner?.protected.authority()?.devices ?? [];
      });
    const switchOn = (target: Page) =>
      target.locator(`[data-device-row="${grant.deviceId}"]`).getByRole("switch", {
        name: `${PHONE.label} ${SECRET_DEVICE_WORDS.approves.toLowerCase()}`,
        exact: true,
      });
    try {
      const homeAsked = await confirmations(pro);
      await test.step("the switch is on offer in the window, and off on the first mate's own", async () => {
        await toDevices(pro.page);
        await selectDevice(pro.page, grant.deviceId);
        await expect(switchOn(pro.page)).toHaveAttribute("aria-disabled", "true");
        await toDevices(page);
        await selectDevice(page, grant.deviceId);
        await expect(switchOn(page)).not.toHaveAttribute("aria-disabled", "true");
      });

      await test.step("turning it on asks the phone, whose key raises the code card", async () => {
        await focusOn(switchOn(page));
        await pressKey(switchOn(page), "Space");
        await expect
          .poll(
            async () =>
              (await phone.invoke("inf:secrets:approvals", [{ device: PHONE.device }]))?.asked,
          )
          .toBe(true);
        const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
          .publicKey.export({ format: "der", type: "spki" })
          .toString("base64");
        await phone.invoke("inf:secrets:enroll", [{ ...PHONE, key }]);
        await expect(page.locator(`[data-device-row="${grant.deviceId}"]`)).toContainText(
          SECRET_DEVICE_WORDS.comparing(PHONE.label),
        );
      });

      const title = SECRET_DEVICE_WORDS.enrollTitle(PHONE.label);
      const there = m.secretsEnrollConfirmOn({ home: HOME, computer: AIR });
      await test.step("the first mate's own card offers only Not now and names the window's computer", async () => {
        await pro.page.keyboard.press("Escape");
        const card = shownCard(pro.page, title);
        await expect(shownCardFrame(pro.page).locator("body")).toContainText(there);
        await expect(card.getByRole("button", { name: SECRET_DEVICE_WORDS.notNow })).toBeVisible();
        await expect(
          card.getByRole("button", { name: SECRET_DEVICE_WORDS.confirm, exact: true }),
        ).toHaveCount(0);
      });

      const card = shownCard(page, title);
      const confirm = card.getByRole("button", { name: SECRET_DEVICE_WORDS.confirm, exact: true });
      await test.step("a declined confirmation on the window's computer saves nothing", async () => {
        await page.keyboard.press("Escape");
        await expect(confirm).toBeVisible();
        await air?.app.evaluate(() => {
          (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = false;
        });
        await pressKey(confirm, "Enter");
        await expect.poll(() => confirmations(air as LaunchedApp)).toBe(1);
        await expect(card).toContainText(SECRET_DEVICE_WORDS.unchanged);
        expect(await saved()).toEqual([]);
      });

      await test.step("Confirm and allow asks the window's computer, and the first mate's records it", async () => {
        await air?.app.evaluate(() => {
          (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = true;
        });
        await expect(confirm).toBeVisible();
        await pressKey(confirm, "Enter");
        await expect
          .poll(async () =>
            (await saved()).map(({ label, confirmedOn }) => ({ label, confirmedOn })),
          )
          .toEqual([{ label: PHONE.label, confirmedOn: expect.any(String) }]);
        const air_ = (await pro.page.evaluate(() => window.infinitary.devices.list())).find(
          ({ name }) => name === AIR,
        );
        expect((await saved())[0]?.confirmedOn).toBe(air_?.id);
        expect(await confirmations(air as LaunchedApp)).toBe(2);
        expect(await confirmations(pro)).toBe(homeAsked);
        await expect(
          feedLine(pro.page, m.secretsWindowApprover({ computer: AIR, device: PHONE.label })),
        ).toBeVisible();
        // The answered card comes down in both windows.
        await expect(card).toHaveCount(0);
        await expect(shownCard(pro.page, title)).toHaveCount(0);
      });
    } finally {
      await phone.close();
    }
  } finally {
    await air?.close();
    await pro.close();
  }
});

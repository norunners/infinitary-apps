import { writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { type ElectronApplication, expect, test } from "@playwright/test";
import { changeLists } from "../../src/core/connection/contractChanges";
import { DEVICE_ABILITIES_CHANGE } from "../../src/core/connection/controlOff";
import { claimLink } from "../../src/core/devices/dial";
import type { StoodInNotification } from "../../src/main/host/notificationCenterStandIn";
import { STOOD_IN_NOTIFICATIONS } from "../../src/main/host/notificationCenterStandIn";
import { CONNECTION_CLOSE } from "../../src/shared/connection";
import * as m from "../../src/shared/i18n/messages.generated";
import { PROTOCOL_VERSION } from "../../src/shared/ipc";
import { connectClient } from "../helpers/connectionClient";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { atRest, resizeWindow } from "./layout";
import { heroShot, regionShot, windowShot } from "./pictures";
import { settingRow, settingsSection } from "./settings";
import { focusOn, pressKey, pressWindowKey } from "./windowKeys";

/** What the app posted to its stood-in notifications that ask a question. */
function asked(app: ElectronApplication) {
  return app.evaluate(
    (_electron, key) =>
      (
        ((globalThis as Record<symbol, unknown>)[Symbol.for(key)] as
          | StoodInNotification[]
          | undefined) ?? []
      )
        .filter((each) => each.actions)
        .map(({ title, body, actions, closed }) => ({
          title,
          body,
          actions,
          closed: closed ?? false,
        })),
    STOOD_IN_NOTIFICATIONS.description ?? "",
  );
}

// INF-10846's approved plan: on a computer whose own policy sets
// requireLocalApproval, a window on another computer drives nothing there
// until the person at that computer says yes. The ask shows as a sheet in
// the window, answered from the keyboard, and as a notification with Allow
// and Not now; the yes names the device, lasts 8 hours and is listed in
// Settings, where End every yes cuts that window again.
test("a window from another computer waits for a yes at this one, given from the keyboard and ended in Settings", async () => {
  const folder = scratchDir("local-yes-policy-");
  writeFileSync(join(folder, "managed-policy.json"), '{"requireLocalApproval":true}');
  const app = await launchApp({
    env: { INFINITARY_MANAGED_POLICY_DIR: folder, INFINITARY_NOTIFICATIONS_STAND_IN: "1" },
  });
  const evidence = (name: string) => test.info().outputPath("evidence", name);
  try {
    const { page } = app;
    await resizeWindow(app.app, page, { width: 1280, height: 900 });
    const { link } = await page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    const device = await claimLink(link, {
      kind: "mac",
      name: "Studio Mac",
      window: true,
      user: { name: userInfo().username, uid: process.getuid?.() ?? userInfo().uid },
    });
    const hello = JSON.stringify({
      t: "hello",
      protocolVersion: PROTOCOL_VERSION,
      as: "view",
      changes: [],
      ...changeLists([DEVICE_ABILITIES_CHANGE]),
    });

    await test.step("the other computer's window is refused while it waits, and the person here is asked", async () => {
      const waiting = await connectClient(device, { hello: false });
      waiting.sendRaw(hello);
      expect(await waiting.closed).toBe(CONNECTION_CLOSE.controlOff);

      await expect(page.locator('[data-local-yes-sheet="control"]')).toHaveCount(1);
      // The dialog is portalled to the top of the page, outside the sheet's own element.
      const dialog = page
        .getByRole("dialog")
        .filter({ hasText: m.localYesTitle({ device: "Studio Mac" }) });
      await expect(dialog).toContainText(m.localYesTitle({ device: "Studio Mac" }));
      await expect(dialog).toContainText(m.localYesControl());
      await expect(dialog).toContainText(m.localYesForHours());
      await expect(dialog).toContainText(m.localYesWhy());
      await expect
        .poll(() => asked(app.app))
        .toEqual([
          {
            title: m.localYesTitle({ device: "Studio Mac" }),
            body: m.localYesControl(),
            actions: [m.localYesAllow(), m.localYesNotNow()],
            closed: false,
          },
        ]);
      await atRest(dialog);
      await windowShot(page, evidence("local-yes-sheet.png"));
      await heroShot(app.app, page, {
        region: dialog,
        name: "local-yes",
        dir: test.info().outputPath("hero"),
      });
    });

    await test.step("Allow, reached from the keyboard, lets that computer's window in", async () => {
      const allow = page.getByRole("button", { name: m.localYesAllow(), exact: true });
      await focusOn(allow);
      await pressKey(allow, "Enter");
      await expect(page.locator("[data-local-yes-sheet]")).toHaveCount(0);
      // The notification is taken down once the ask is answered.
      await expect.poll(async () => (await asked(app.app))[0]?.closed).toBe(true);
      const state = await page.evaluate(() => window.infinitary.localYes.get());
      expect(state.asks).toEqual([]);
      expect(state.yeses).toEqual([
        expect.objectContaining({ deviceId: device.deviceId, device: "Studio Mac" }),
      ]);
      const yes = state.yeses[0];
      expect((yes?.until ?? 0) - (yes?.at ?? 0)).toBe(8 * 60 * 60_000);
    });

    const peer = await connectClient(device, {
      as: "view",
      changes: [DEVICE_ABILITIES_CHANGE],
    });

    await test.step("Settings names the rule and the yes, and End every yes cuts the window again", async () => {
      await pressWindowKey(app.app, ",", ["meta"]);
      const general = settingsSection(page, "general");
      await expect(general).toBeVisible();
      const rule = settingRow(page, "policy-requireLocalApproval");
      await expect(rule).toContainText(m.settingsPolicyLocalApproval());
      await expect(rule).toContainText(m.settingsPolicyLocalApprovalOn());
      // Asking first narrows remote access; it does not turn it off.
      await expect(rule.locator("[data-policy-value]")).toHaveText(m.settingsPolicyLimited());
      const yeses = settingRow(page, "policy-local-yes");
      await expect(yeses).toContainText(m.settingsPolicyLocalYeses());
      await expect(yeses).toContainText("Studio Mac");
      const section = general.locator("[data-policy-section]");
      await atRest(section);
      await section.scrollIntoViewIfNeeded();
      await regionShot(section, evidence("local-yes-settings.png"));

      const end = yeses.getByRole("button", { name: m.settingsPolicyLocalYesEnd() });
      await focusOn(end);
      await pressKey(end, "Enter");
      expect(await peer.closed).toBe(CONNECTION_CLOSE.controlOff);
      await expect(yeses).toHaveCount(0);
      expect((await page.evaluate(() => window.infinitary.localYes.get())).yeses).toEqual([]);
    });
  } finally {
    await app.close();
  }
});

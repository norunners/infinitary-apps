import type { ThisMac } from "@shared/devices";
import { DEFAULT_TAILSCALE_STATUS } from "@shared/tailscale";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { afterNextFrame, shown, unansweredOf } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * Settings -> Devices on a computer that controls a first mate on an older
 * Infinitary (docs/view.md, "Settings on a view"). This computer's built-in
 * Tailscale lives on its own row in Your devices, not under Controlling (the
 * ask: Tailscale on this computer "doesn't feel belong under the
 * 'controlling' one"). While the first mate's computer cannot list its
 * devices to a view, the update line stands in Your devices' place, and no
 * Tailscale switch shows anywhere in the tab, though this computer's own
 * helper answers.
 */

const OLDER_HOME: ThisMac = {
  role: "view",
  deviceId: "air",
  name: "MacBook Pro",
  address: "192.168.1.20",
  joinedAt: Date.now() - 3_600_000,
  contact: "in-reach",
  readOnly: null,
  heardAt: Date.now(),
  caughtUp: 0,
  devicesNeedUpdateThere: true,
};

test("while the first mate's computer runs an older Infinitary, its update line replaces this computer's Tailscale", async () => {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:devices:this-mac", OLDER_HOME);
  bridge.answer("inf:devices:local-tailscale:get", DEFAULT_TAILSCALE_STATUS);
  await openSize();
  await openWindow(bridge);
  // Its Devices holds no list to wait on, only Controlling and the update line.
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Devices", exact: true }));
  await shown("[data-controlling-row]");
  await shown("[data-devices-wait]");
  await afterNextFrame();

  expect(document.querySelector("[data-local-tailscale]")).toBeNull();
  expect(document.querySelector('[data-device-way="tailscale"]')).toBeNull();
  expect(unansweredOf(bridge)).toEqual([]);
});

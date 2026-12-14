import type { DeviceView, ThisMac } from "@shared/devices";
import { DEFAULT_TAILSCALE_STATUS } from "@shared/tailscale";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { AIR, gone, refusedAs, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * Settings -> Devices on a computer that controls a first mate that is out of
 * reach (docs/view.md, "Settings on a view"). This computer's built-in
 * Tailscale lives on its own row in Your devices, not under Controlling (the
 * ask: Tailscale on this computer "doesn't feel belong under the
 * 'controlling' one"), and the review's question answered by the captain:
 * "Draw this computer's row alone when the list cannot load". Built-in
 * Tailscale is how this computer reaches its first mate from another network,
 * so its switch shows while that list cannot be read.
 */

const AWAY_HOME: ThisMac = {
  role: "view",
  deviceId: AIR.id,
  name: "MacBook Pro",
  address: "192.168.1.20",
  joinedAt: Date.now() - 3_600_000,
  contact: "lost",
  readOnly: null,
  heardAt: Date.now() - 600_000,
  caughtUp: 0,
};

test("while the first mate's computer cannot list its devices, this computer's row stands alone with its own Tailscale", async () => {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:devices:this-mac", AWAY_HOME);
  // HomeLink refuses every read it sends the first mate's computer while it is out of reach.
  bridge.answer("inf:devices:list", () => {
    throw refusedAs("inf:devices:list", "MacBook Pro is out of reach.");
  });
  bridge.answer("inf:devices:local-tailscale:get", DEFAULT_TAILSCALE_STATUS);
  await openSize();
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Devices", exact: true }));
  await shown("[data-controlling-row]");

  const alone = await shown("[data-this-computer-alone]");
  expect(alone.querySelector(".fm-devices-name")?.textContent).toBe("This computer");
  expect(alone.querySelector(".fm-devices-detail")?.textContent).toBe(
    "Your other devices show once MacBook Pro answers.",
  );
  await expect
    .poll(() => alone.querySelector("[data-local-tailscale]")?.textContent ?? "")
    .toContain("Tailscale on this computer");
  expect(
    alone.querySelector('[data-local-tailscale] [role="switch"]')?.getAttribute("aria-label"),
  ).toBe("Built-in Tailscale on this computer");
  // One box only: none under Controlling, none on another row.
  expect(document.querySelectorAll("[data-local-tailscale]")).toHaveLength(1);

  // Once the first mate's computer answers again, its list carries this computer's own row,
  // and the lone row goes so the switch never shows twice.
  const listed: DeviceView[] = [AIR];
  bridge.answer("inf:devices:list", listed);
  bridge.push("inf:devices", listed);
  await gone("[data-this-computer-alone]");
});

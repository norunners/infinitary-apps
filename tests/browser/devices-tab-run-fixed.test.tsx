import type { DeviceView } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { fakeBridge } from "./bridge";
import { ADDRESSES, AIR, LISTED_AT, openDevices, selectDevice, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * Which of Can run and Runs your first mate are fixed in Settings -> Devices,
 * from the #341 plan: "A switch is fixed only where the part is missing: a
 * phone, ..., a join from before computers did both, and the first mate's
 * computer when no other computer could run the first mate."
 */

/** An iPhone that controls the first mate. */
const PHONE: DeviceView = {
  id: "phone",
  kind: "view",
  system: "ios",
  name: "iPhone",
  pairedAt: LISTED_AT - 3_600_000,
  inReach: true,
  seenAt: LISTED_AT,
  abilities: { control: { on: true }, work: { on: false, fixed: "phone" } },
};

/** A Mac that only controls, as the core lists one joined before computers could do both. */
const VIEWER: DeviceView = {
  ...AIR,
  abilities: { control: { on: true }, work: { on: false, fixed: "joined-before" } },
};

function ability(id: string, role: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `[data-device-abilities="${id}"] [data-ability="${role}"]`,
  );
}

test("a phone or a computer that only controls keeps Can run and Runs fixed with its reason, and the home with nowhere to move keeps its own fixed", async () => {
  const bridge = fakeBridge(freshHome());
  // Neither listed device could run the first mate, so the home has nowhere to move it.
  bridge.answer("inf:devices:list", [VIEWER, PHONE]);
  bridge.answer("inf:devices:addresses", ADDRESSES);
  bridge.answer("inf:devices:sign-ins", []);
  bridge.answer("inf:devices:nearby", { state: "off", user: null, macs: [] });
  bridge.answer("inf:standby:list", { standbys: [] });
  await openSize();
  await openWindow(bridge);
  await openDevices();

  // Section: the home's own Can control, Can run and Runs, with no computer that could run it.
  // Nothing is selected yet, so the home's own row is the one shown.
  await shown('[data-device-abilities="this"]');
  for (const role of ["control", "run", "runs"]) {
    const one = ability("this", role);
    expect(one?.getAttribute("data-fixed")).toBe("no-other-computer");
    expect(one?.textContent).toContain(m.settingsDevicesAbilityFixedNoOtherComputer());
  }

  // Section: a phone and a computer that only controls.
  for (const [id, fixed, line] of [
    ["phone", "phone", m.settingsDevicesAbilityFixedPhone()],
    ["air", "joined-before", m.settingsDevicesAbilityFixedJoinedBefore()],
  ] as const) {
    await selectDevice(id);
    await shown(`[data-device-abilities="${id}"]`);
    for (const role of ["run", "runs"]) {
      const one = ability(id, role);
      expect(one?.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("false");
      expect(one?.getAttribute("data-fixed")).toBe(fixed);
      expect(one?.textContent).toContain(line);
    }
  }
});

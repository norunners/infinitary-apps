import { type DeviceView, deviceLabel } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { ADDRESSES, LISTED_AT, openDevices, selectDevice, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * Can run and Runs your first mate on a computer's row in Settings ->
 * Devices, from the #341 plan: "A listed computer keeps at least one of
 * control, take work or can run. Turning off the last one asks to remove
 * it.", "A List row's summary leads with “Takes work only”, “Controls only”
 * or “Keeps a copy only” when that is the case.", and a computer being
 * removed is never offered (docs/devices.md, "What a computer can do").
 */

/** A computer that runs work only, in reach, whose Can take work the captain turned off. */
const BOX: DeviceView = {
  id: "box",
  kind: "work",
  name: "Build box",
  pairedAt: LISTED_AT - 7_200_000,
  inReach: true,
  seenAt: LISTED_AT,
  connectedAt: LISTED_AT - 600_000,
  tasks: 0,
  runs: [],
  abilities: { control: { on: false, fixed: "joined-before" }, work: { on: false } },
};

/** The same kind of computer, removed once it is back. */
const LEAVING: DeviceView = {
  ...BOX,
  id: "leaving",
  name: "Old box",
  inReach: false,
  removal: "when-back",
  abilities: { control: { on: false, fixed: "joined-before" }, work: { on: true } },
};

function switchOf(id: string, role: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `[data-device-abilities="${id}"] [data-ability="${role}"] [role="switch"]`,
  );
}

async function opened() {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:devices:list", [BOX, LEAVING]);
  bridge.answer("inf:devices:addresses", ADDRESSES);
  bridge.answer("inf:devices:sign-ins", []);
  bridge.answer("inf:devices:nearby", { state: "off", user: null, macs: [] });
  bridge.answer("inf:standby:list", {
    standbys: [
      { deviceId: "box", state: "in-sync", copyAt: LISTED_AT },
      { deviceId: "leaving", state: "away", copyAt: LISTED_AT },
    ],
  });
  await openSize();
  await openWindow(bridge);
  await openDevices();
  return bridge;
}

test("a computer that only keeps a copy says so and asks to be removed, and one being removed offers neither switch", async () => {
  const bridge = await opened();

  // Section: a computer that only keeps a copy leads with it, and turning Can run off asks to remove it.
  await selectDevice("box");
  const row = await shown('[data-device-row="box"]');
  expect(row.querySelector(".fm-devices-summary")?.textContent).toMatch(
    new RegExp(`^${m.settingsDevicesKeepsCopyOnly()}`),
  );

  await userEvent.click(switchOf("box", "run") as HTMLElement);
  const asked = await shown('[data-ability-question="run"]');
  expect(asked.textContent).toContain(
    m.settingsDevicesLastAbilityAsk({ device: deviceLabel(BOX) }),
  );
  expect(bridge.requests("inf:standby:name")).toEqual([]);

  // Section: a computer being removed keeps Can run and Runs off and fixed, and opens no move.
  await userEvent.keyboard("{Escape}");
  await selectDevice("leaving");
  await shown('[data-device-row="leaving"]');
  for (const role of ["run", "runs"]) {
    const one = switchOf("leaving", role);
    expect(one?.getAttribute("aria-checked")).toBe("false");
    expect(one?.closest("[data-ability]")?.getAttribute("data-fixed")).toBe("removing");
  }
  // A fixed switch stays a Tab stop; pressing it does nothing.
  (switchOf("leaving", "runs") as HTMLElement).focus();
  await userEvent.keyboard(" ");
  expect(document.querySelector('[data-home-move="leaving"]')).toBeNull();
  expect(bridge.requests("inf:home-move:ready")).toEqual([]);
});

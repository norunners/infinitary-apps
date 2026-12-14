import { type DeviceView, deviceLabel } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import {
  ADDRESSES,
  AIR,
  button,
  gone,
  LISTED_AT,
  MINI as OLDER_MINI,
  openDevices,
  rowAction,
  rowActs,
  STUDIO,
  selectDevice,
  shown,
} from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * Runs your first mate, a switch on a computer's row in Settings -> Devices
 * (docs/devices.md, "Moving the first mate"; design skill
 * components/devices/DevicesTab, "What a computer can do"): turning it on
 * for another computer opens that computer's Ready list, which keeps Move
 * now off while a gap there blocks the move, and the switch stays off until
 * the first mate runs there.
 */

/** A computer that runs work, in reach on this computer's version. */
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
  abilities: { control: { on: false, fixed: "joined-before" }, work: { on: true } },
};

function runsSwitch(id: string): HTMLButtonElement | null {
  return document.querySelector<HTMLButtonElement>(
    `[data-device-abilities="${id}"] [data-ability="runs"] [role="switch"]`,
  );
}

test("Runs your first mate opens the move's Ready list, and Move now stays off while a gap blocks it", async () => {
  const home = freshHome();
  const bridge = fakeBridge(home);
  // An older computer in reach, one out of reach, and one in reach on this version.
  bridge.answer("inf:devices:list", [AIR, OLDER_MINI, STUDIO, BOX]);
  bridge.answer("inf:devices:addresses", ADDRESSES);
  bridge.answer("inf:devices:sign-ins", []);
  bridge.answer("inf:devices:nearby", { state: "off", user: null, macs: [] });
  const label = deviceLabel(BOX);
  const blocking = `${label} runs a first mate of its own now.`;
  const noting = `You sign in to Claude again on ${label}.`;
  bridge.answer("inf:home-move:ready", {
    deviceId: "box",
    name: label,
    gaps: [
      { id: "first-mate-there", level: "blocks", text: blocking },
      { id: "sign-ins", level: "notes", text: noting },
    ],
  });
  await openSize();
  await openWindow(bridge);
  await openDevices();

  // Section: Runs your first mate stands off on the computer's row, beside Can run your first mate.
  await selectDevice("box");
  await shown('[data-device-row="box"]');
  const runs = runsSwitch("box");
  expect(runs?.getAttribute("aria-checked")).toBe("false");
  expect(runs?.getAttribute("aria-label")).toBe(
    m.settingsDevicesAbilityRunsNamed({ device: label }),
  );
  // Rename leads every row's menu (INF-8443's approved plan, part 2); the switches, not the menu, move and keep a copy.
  await expect.poll(() => rowActs("box")).toEqual(["rename", "remove"]);

  // Section: the Ready list names each gap, and the blocking one keeps Move now off.
  await userEvent.click(runs as HTMLButtonElement);
  const aside = await shown('[data-home-move="box"]');
  const block = await shown('[data-gap="first-mate-there"]');
  expect(block.getAttribute("data-level")).toBe("blocks");
  expect(block.textContent).toBe(blocking);
  expect(aside.querySelector('[data-gap="sign-ins"]')?.textContent).toBe(noting);
  const moveNow = button(aside, m.settingsDevicesMoveNow());
  expect(moveNow.disabled).toBe(true);
  expect(bridge.requests("inf:home-move:start")).toEqual([]);
  expect(runsSwitch("box")?.getAttribute("aria-checked")).toBe("false");

  // Section: Escape in the row's ⋯ menu closes the menu alone; the Ready list stays open.
  await rowAction("box", "rename");
  await userEvent.keyboard("{Escape}");
  await gone('[role="menu"]');
  expect(document.querySelector('[data-home-move="box"]')).toBe(aside);
});

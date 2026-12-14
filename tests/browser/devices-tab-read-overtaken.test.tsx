import type { DeviceView } from "@shared/devices";
import { expect, test } from "vitest";
import { fakeBridge } from "./bridge";
import { ADDRESSES, AIR, afterNextFrame, held, MINI, openDevices, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * A Settings read that a push overtook (docs/connection.md, "Pacing and
 * liveness"): on a slow link the home sends a push ahead of a long answer
 * that has not begun, so the answer a view reads can be older than the push
 * it already showed. Review of #356's fix found the device list applied such an
 * answer over the push.
 */

test("the device list read a push overtook keeps the pushed list", async () => {
  const bridge = fakeBridge(freshHome());
  const reads: ReturnType<typeof held<DeviceView[]>>[] = [];
  bridge.answer("inf:devices:list", () => {
    const read = held<DeviceView[]>();
    reads.push(read);
    return read.promise;
  });
  bridge.answer("inf:devices:addresses", ADDRESSES);
  bridge.answer("inf:devices:sign-ins", []);
  bridge.answer("inf:devices:nearby", { state: "off", user: null, macs: [] });
  await openSize();
  await openWindow(bridge);
  await openDevices();
  await expect.poll(() => reads.length).toBeGreaterThan(0);

  // The Mac mini was added while the list read was out: the push says so first.
  const before = reads.length;
  bridge.push("inf:devices", [AIR, MINI]);
  await shown('[data-device-select="mini"]');
  // Only the reads sent before the push answer older; a read sent after it reads it.
  for (const read of reads.slice(0, before)) read.resolve([AIR]);
  await afterNextFrame();
  expect(document.querySelector('[data-device-select="mini"]')).not.toBeNull();
});

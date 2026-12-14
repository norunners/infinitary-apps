import { describe, expect, it } from "vitest";
import { deviceArrival } from "./deviceArrival";

/** What Settings -> Devices does on arrival from the first mate's add-a-computer card (docs/devices.md, "Asking the first mate"). */
describe("arriving at Devices from a card", () => {
  // INF-9920's spec, part 2: the card for a computer that only takes work opens the form with that switch alone on.
  it("opens + A computer's form with only the switch the card names on", () => {
    expect(deviceArrival({ addFormCan: "work" })).toEqual({
      pendingDeviceArrival: { addressForm: true, can: "work" },
    });
    expect(deviceArrival({ addressForm: true })).toEqual({
      pendingDeviceArrival: { addressForm: true },
    });
  });
});

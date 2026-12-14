import { describe, expect, it } from "vitest";
import { deviceAbilityLines } from "./deviceAbilityActions";
import type { DeviceView } from "./devices";

const offer = deviceAbilityLines["device-ability"].offer;

/** A computer added to run work, whose Can take work the captain turned off. */
const BOX: DeviceView = {
  id: "box-1",
  kind: "work",
  name: "Build box",
  pairedAt: 1,
  abilities: { control: { on: true }, work: { on: false } },
};

// The #341 plan: "A listed computer keeps at least one of control, take work or can run.
// Turning off the last one asks to remove it." The devices list cannot show a kept copy, so
// the offer leaves that question to the row it opens (docs/devices.md, "What a computer can do").
describe("device-ability offer", () => {
  it("offers turning off the last of Can control and Can take work, opening the row's question", () => {
    const card = offer({ deviceId: "box-1", ability: "control", on: false }, [BOX]);
    expect(card.arrival).toEqual({ ability: { deviceId: "box-1", ability: "control", on: false } });
  });
});

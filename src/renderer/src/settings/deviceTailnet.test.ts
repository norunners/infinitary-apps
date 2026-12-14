// Intent: Your devices marks which devices are on Tailscale, reads a device that
// is not as a gap, and never warns about one it cannot read (the approved plan for
// the Tailscale marks; docs/devices.md, "Who is on Tailscale").
import type { DeviceView } from "@shared/devices";
import type { DeviceTailscale, TailscaleStatus } from "@shared/tailscale";
import { describe, expect, it } from "vitest";
import {
  linkWithoutTailscale,
  phoneTailnetWords,
  readTailnets,
  tailnetStanding,
} from "./deviceTailnet";

const RUNNING: TailscaleStatus = {
  enabled: true,
  state: "running",
  available: true,
  tailnet: "example.com",
  dnsName: "studio.tail1234.ts.net",
  ips: ["100.80.1.2"],
};
const OTHER_TAILNET: TailscaleStatus = { ...RUNNING, tailnet: "work.example.org" };
const NEEDS_LOGIN: TailscaleStatus = {
  enabled: true,
  state: "needs-login",
  available: true,
  authUrl: "https://login.tailscale.com/a/abc123",
  ips: [],
};
const OFF: TailscaleStatus = { enabled: false, state: "off", available: true, ips: [] };

function device(id: string, kind: DeviceView["kind"], system?: "ios"): DeviceView {
  return {
    id,
    name: id,
    kind,
    inReach: true,
    pairedAt: 1,
    lastSeenAt: 1,
    ...(system ? { system } : {}),
  } as DeviceView;
}

const STUDIO = device("studio", "mac");
const BOX = device("box", "work");
const AIR = device("air", "view");
const LAPTOP = device("laptop", "mac");
const OLD = device("old", "work");
const IPHONE = device("iphone", "view", "ios");
const UNREPORTED = device("unreported", "work");

const REPORTS: Record<string, DeviceTailscale> = {
  studio: { deviceId: "studio", status: RUNNING },
  box: { deviceId: "box", status: NEEDS_LOGIN },
  air: { deviceId: "air", status: OFF, privateNetwork: true },
  laptop: { deviceId: "laptop", status: OTHER_TAILNET },
  old: { deviceId: "old", status: { ...OFF, available: false }, needsUpdate: true },
};

describe("readTailnets", () => {
  it("classifies each device against the first mate's computer's tailnet", () => {
    const tailnets = readTailnets(RUNNING, false, REPORTS);
    expect(tailnets.home).toEqual({ state: "on" });
    expect(tailnets.of(STUDIO)).toEqual({ state: "on" });
    expect(tailnets.of(BOX)).toEqual({ state: "signing-in" });
    expect(tailnets.of(AIR)).toEqual({ state: "app" });
    expect(tailnets.of(LAPTOP)).toEqual({ state: "other", tailnet: "work.example.org" });
    expect(tailnets.of(OLD)).toEqual({ state: "unknown" });
    expect(tailnets.of(IPHONE)).toEqual({ state: "unknown" });
    expect(tailnets.of(UNREPORTED)).toEqual({ state: "unknown" });
    expect(readTailnets(RUNNING, false, { box: { deviceId: "box", status: OFF } }).of(BOX)).toEqual(
      { state: "off" },
    );
  });

  it("never reads a gap for a device on the first mate's own computer", () => {
    // Another account's work helper there reaches it over loopback.
    const helper = { ...device("helper", "work"), onThisMac: true } as DeviceView;
    const tailnets = readTailnets(RUNNING, false, { helper: { deviceId: "helper", status: OFF } });
    expect(tailnets.of(helper)).toEqual({ state: "unknown" });
    expect(linkWithoutTailscale(tailnets, helper)).toBe(false);
  });

  it("reads the first mate's computer on the Tailscale app as on", () => {
    expect(readTailnets(OFF, true, REPORTS).home).toEqual({ state: "app" });
    expect(readTailnets(OFF, false, REPORTS).home).toEqual({ state: "off" });
    expect(readTailnets(null, false, REPORTS).home).toEqual({ state: "unknown" });
  });
});

describe("linkWithoutTailscale", () => {
  it("turns every line when the first mate's computer is off, and a device's own line for its gap", () => {
    const homeOn = readTailnets(RUNNING, false, REPORTS);
    expect(linkWithoutTailscale(homeOn, STUDIO)).toBe(false);
    expect(linkWithoutTailscale(homeOn, LAPTOP)).toBe(true);
    expect(linkWithoutTailscale(homeOn, BOX)).toBe(false);
    expect(linkWithoutTailscale(homeOn, IPHONE)).toBe(false);
    const homeOff = readTailnets(OFF, false, REPORTS);
    expect(linkWithoutTailscale(homeOff, STUDIO)).toBe(true);
    expect(linkWithoutTailscale(homeOff, IPHONE)).toBe(true);
  });
});

describe("tailnetStanding", () => {
  it("warns of a gap naming who cannot reach the first mate's computer", () => {
    expect(tailnetStanding({ state: "off" }, "this computer", "Box")).toEqual({
      text: "Not on Tailscale. On another network, Box cannot reach this computer.",
      warn: true,
    });
    expect(tailnetStanding({ state: "off" }, "Studio")).toEqual({
      text: "Not on Tailscale. On another network, your other devices cannot reach Studio.",
      warn: true,
    });
    expect(
      tailnetStanding({ state: "other", tailnet: "work.example.org" }, "this computer", "Laptop"),
    ).toEqual({
      text: "On another Tailscale network, work.example.org. On another network, Laptop cannot reach this computer.",
      warn: true,
    });
  });

  it("says a device on the Tailscale app is on, and says nothing where it cannot tell", () => {
    expect(tailnetStanding({ state: "app" }, "this computer", "Air")).toEqual({
      text: "On Tailscale through the Tailscale app. Built-in Tailscale is not needed there.",
      warn: false,
    });
    expect(tailnetStanding({ state: "unknown" }, "this computer", "iPhone")).toBeUndefined();
    expect(tailnetStanding({ state: "on" }, "this computer", "Studio")).toBeUndefined();
  });
});

// Intent: the phone app says whether it is on Tailscale, and its line and row
// show it, with no switch, while a phone on an older app reads unknown (the
// approved plan's phone part; docs/devices.md, "Who is on Tailscale").
describe("a phone that says its own Tailscale", () => {
  const phone = (said: DeviceView["phoneTailscale"]) =>
    ({ ...device("ipad", "view", "ios"), phoneTailscale: said }) as DeviceView;
  const inApp = phone({ inApp: true, privateNetwork: false });
  const throughApp = phone({ inApp: false, privateNetwork: true });
  const off = phone({ inApp: false, privateNetwork: false });

  it("reads on in its app, on through the Tailscale app, or off; and unknown until it says", () => {
    const tailnets = readTailnets(RUNNING, false, REPORTS);
    expect(tailnets.of(inApp)).toEqual({ state: "on" });
    expect(tailnets.of(phone({ inApp: true, privateNetwork: true }))).toEqual({ state: "on" });
    expect(tailnets.of(throughApp)).toEqual({ state: "app" });
    expect(tailnets.of(off)).toEqual({ state: "off" });
    expect(tailnets.of(IPHONE)).toEqual({ state: "unknown" });
    expect(linkWithoutTailscale(tailnets, off)).toBe(true);
    expect(linkWithoutTailscale(tailnets, inApp)).toBe(false);
    expect(linkWithoutTailscale(tailnets, throughApp)).toBe(false);
  });

  it("says a gap and where on the phone to turn it on, and nothing for one that has not said", () => {
    expect(phoneTailnetWords({ state: "off" }, "Studio", "iPad")).toEqual({
      lines: [
        "Not on Tailscale. On another network, iPad cannot reach Studio.",
        "Turn it on in Infinitary on iPad, under Settings, Devices.",
      ],
      warn: true,
    });
    // The Android app keeps its switch in Settings, Your computer, which has no Devices page.
    expect(phoneTailnetWords({ state: "off" }, "Studio", "Pixel 9", "android")?.lines).toEqual([
      "Not on Tailscale. On another network, Pixel 9 cannot reach Studio.",
      "Turn it on in Infinitary on Pixel 9, under Settings, Your computer.",
    ]);
    expect(phoneTailnetWords({ state: "on" }, "Studio", "iPad")).toEqual({
      lines: ["On Tailscale in Infinitary."],
      warn: false,
    });
    expect(phoneTailnetWords({ state: "app" }, "Studio", "iPad")?.warn).toBe(false);
    expect(phoneTailnetWords({ state: "unknown" }, "Studio", "iPad")).toBeUndefined();
  });
});

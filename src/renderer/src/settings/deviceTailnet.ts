import { type DeviceSystem, type DeviceView, isPhone } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import type { DeviceTailscale, PhoneTailscale, TailscaleStatus } from "@shared/tailscale";

/**
 * Where a device stands on Tailscale, for its connection line on the map and
 * its row (docs/devices.md, "Who is on Tailscale"):
 * - `on`: built-in Tailscale runs on the first mate's computer's tailnet, or
 *   on one whose name this computer cannot compare.
 * - `app`: it holds a private-network address of its own, as the Tailscale
 *   app gives it; on, so nobody is told to turn on what they do not need.
 * - `other`: built-in Tailscale runs on another tailnet, named in `tailnet`.
 * - `signing-in`: built-in Tailscale is on and waits for its sign-in.
 * - `off`: none of these.
 * - `unknown`: it cannot say, such as a phone or a computer on an older
 *   Infinitary; never a gap.
 *
 * A phone (`phone-tailscale`) is `on` while Tailscale in its app runs, `app`
 * while it holds a private-network address, and `off` otherwise.
 */
export type Tailnet =
  | { state: "on" | "app" | "signing-in" | "off" | "unknown" }
  | { state: "other"; tailnet: string };

export function tailnetOf(
  status: TailscaleStatus | null | undefined,
  privateNetwork: boolean,
  homeTailnet?: string | undefined,
): Tailnet {
  if (!status) return { state: privateNetwork ? "app" : "unknown" };
  const running = status.enabled && status.state === "running";
  if (running && (!homeTailnet || !status.tailnet || status.tailnet === homeTailnet))
    return { state: "on" };
  if (privateNetwork) return { state: "app" };
  if (running && status.tailnet) return { state: "other", tailnet: status.tailnet };
  if (status.enabled && (status.state === "starting" || status.state === "needs-login"))
    return { state: "signing-in" };
  return { state: "off" };
}

/** On Tailscale, built in or through the Tailscale app. */
export function onTailnet(tailnet: Tailnet): boolean {
  return tailnet.state === "on" || tailnet.state === "app";
}

/** A gap the person can close: the device could use Tailscale and does not. */
export function tailnetGap(tailnet: Tailnet): boolean {
  return tailnet.state === "off" || tailnet.state === "other";
}

export type Tailnets = {
  home: Tailnet;
  of: (device: DeviceView) => Tailnet;
};

/**
 * Every device's place on Tailscale. The first mate's computer reads its own
 * built-in status and its private-network addresses; a computer reads what it
 * reported to the first mate's computer (`DeviceTailscaleHub`), except one on
 * the first mate's computer itself, which reads unknown; a phone reads what
 * it said itself (`phoneTailscale`), and unknown until it says it, as one on
 * an older app never does. A device on its own built-in tailnet
 * counts as on only where that tailnet is the first mate's computer's, when
 * that computer's built-in Tailscale runs.
 */
export function readTailnets(
  home: TailscaleStatus | null | undefined,
  homePrivateNetwork: boolean,
  devices: Readonly<Record<string, DeviceTailscale>> | undefined,
): Tailnets {
  const homeRunning = home?.enabled === true && home.state === "running";
  const homeTailnet = homeRunning ? home?.tailnet : undefined;
  return {
    home: tailnetOf(home, homePrivateNetwork),
    of: (device) => {
      if (isPhone(device)) return phoneTailnet(device.phoneTailscale);
      // A device on the first mate's own computer reaches it over loopback, so no tailnet stands between them.
      if (device.onThisMac) return { state: "unknown" };
      const entry = devices?.[device.id];
      if (!entry || entry.needsUpdate) return { state: "unknown" };
      return tailnetOf(entry.status, entry.privateNetwork === true, homeTailnet);
    },
  };
}

function phoneTailnet(said: PhoneTailscale | undefined): Tailnet {
  if (!said) return { state: "unknown" };
  if (said.inApp) return { state: "on" };
  return { state: said.privateNetwork ? "app" : "off" };
}

/**
 * Whether the link between a device and the first mate's computer cannot use
 * Tailscale: it needs both ends, so the first mate's computer off turns every
 * line, and a device's own gap turns its own.
 */
export function linkWithoutTailscale(tailnets: Tailnets, device: DeviceView): boolean {
  return tailnetGap(tailnets.home) || tailnetGap(tailnets.of(device));
}

/**
 * What a Tailscale row says of where it stands beside its switch: a gap in
 * the warning color, naming who cannot reach the first mate's computer
 * (`home`), or on through the Tailscale app. `device` is the computer the row
 * is for; none for the first mate's computer's own row, which every other
 * device reaches.
 */
export function tailnetStanding(
  tailnet: Tailnet,
  home: string,
  device?: string,
): { text: string; warn: boolean } | undefined {
  if (tailnet.state === "app") return { text: m.settingsDevicesTailscaleApp(), warn: false };
  if (tailnet.state === "other")
    return {
      text: m.settingsDevicesTailscaleOtherTailnet({
        tailnet: tailnet.tailnet,
        device: device ?? home,
        home,
      }),
      warn: true,
    };
  if (tailnet.state !== "off") return undefined;
  return {
    text: device
      ? m.settingsDevicesTailscaleGap({ device, home })
      : m.settingsDevicesTailscaleGapHome({ home }),
    warn: true,
  };
}

/**
 * What a phone's Tailscale row says (`phone-tailscale`): on in its app, on
 * through the Tailscale app, or a gap naming who cannot reach the first mate's
 * computer (`home`) and where on the phone to turn it on, since only the phone
 * turns it on: Settings, Devices on the iPhone and Settings, Your computer on
 * Android. Nothing while the phone has not said, as one on an older app.
 */
export function phoneTailnetWords(
  tailnet: Tailnet,
  home: string,
  phone: string,
  system?: DeviceSystem,
): { lines: string[]; warn: boolean } | undefined {
  if (tailnet.state === "on")
    return { lines: [m.settingsDevicesTailscalePhoneInApp()], warn: false };
  if (tailnet.state === "app") return { lines: [m.settingsDevicesTailscaleApp()], warn: false };
  if (tailnet.state !== "off") return undefined;
  return {
    lines: [
      m.settingsDevicesTailscaleGap({ device: phone, home }),
      system === "android"
        ? m.settingsDevicesTailscalePhoneTurnOnAndroid({ device: phone })
        : m.settingsDevicesTailscalePhoneTurnOn({ device: phone }),
    ],
    warn: true,
  };
}

import { X509Certificate } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { NetworkInterfaceInfo } from "node:os";
import { join } from "node:path";
import type { DeviceUser } from "@shared/connection";
import { parsePairingLink } from "@shared/devices";
import { afterEach } from "vitest";
import { createKeyIdentity, type KeyIdentity } from "../../src/core/devices/identity";
import { DevicePairing, type DevicePairingOptions } from "../../src/core/devices/pairing";
import { scratchDir } from "./scratchDirs";

function manualClock() {
  let now = 5_000_000;
  const timers: { at: number; run: () => void }[] = [];
  return {
    now: () => now,
    schedule: ((ms, run) => {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return () => timers.splice(timers.indexOf(timer), 1);
    }) satisfies DevicePairingOptions["schedule"],
    pending: () => timers.length,
    advance(ms: number) {
      now += ms;
      for (const timer of timers.filter((candidate) => candidate.at <= now)) {
        timers.splice(timers.indexOf(timer), 1);
        timer.run();
      }
    },
  };
}

export function pairingFixture() {
  const made: DevicePairing[] = [];
  afterEach(() => {
    for (const pairing of made.splice(0)) pairing.dispose();
  });

  function pairingAt(
    dir = join(scratchDir("infinitary-pairing-"), "devices"),
    clock = manualClock(),
    options: Partial<DevicePairingOptions> = {},
  ) {
    const problems: string[] = [];
    const pairing = new DevicePairing({
      dir,
      ...clock,
      onProblem: (text) => problems.push(text),
      // No private address unless a test gives one: a link names loopback.
      interfaces: () => ({}),
      ownUid: HOME_UID,
      ...options,
    });
    made.push(pairing);
    return { pairing, dir, clock, problems };
  }
  return pairingAt;
}

export const iface = (address: string, internal = false): NetworkInterfaceInfo =>
  ({
    address,
    netmask: "255.255.255.0",
    family: "IPv4",
    mac: "00:00:00:00:00:00",
    internal,
    cidr: `${address}/24`,
  }) as NetworkInterfaceInfo;

/**
 * A request on a TLS socket where the device showed `device`'s key, or none,
 * dialed from `from` (another Mac's address unless a test says otherwise),
 * to this Mac at `to`, when a test says where.
 */
export const shown = (
  device: KeyIdentity | null,
  from = "192.168.1.30",
  to?: { address: string; port: number },
) =>
  ({
    headers: {},
    socket: {
      remoteAddress: from,
      ...(to ? { localAddress: to.address, localPort: to.port } : {}),
      getPeerX509Certificate: () => (device ? new X509Certificate(device.cert) : undefined),
    },
  }) as unknown as IncomingMessage;

/** The home's own macOS user in these tests, and another user on the same Mac. */
export const HOME_UID = 501;
export const BUILDER = { name: "builder", uid: 502 };

export const claimWith = (
  pairing: DevicePairing,
  link: string,
  kind = "view",
  name = "Studio Mac",
  device: KeyIdentity | null = createKeyIdentity("Firstmate device"),
  // A device that may run work says its user; a view does not. `window`:
  // Firstmate at its first launch rather than its work mode.
  options: { user?: DeviceUser; from?: string; window?: true } = {},
) =>
  pairing.claim(
    {
      code: parsePairingLink(link).code,
      kind,
      name,
      ...(kind === "work" || kind === "mac" ? { user: options.user ?? BUILDER } : {}),
      ...(options.window ? { window: true } : {}),
    },
    shown(device, options.from),
  );

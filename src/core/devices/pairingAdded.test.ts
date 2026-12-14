import { X509Certificate } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import type { NetworkInterfaceInfo } from "node:os";
import { join } from "node:path";
import { CONNECTION_PORT } from "@shared/connection";
import { parsePairingLink } from "@shared/devices";
import { afterEach, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createKeyIdentity } from "./identity";
import { DevicePairing, type DevicePairingOptions } from "./pairing";

/**
 * The addresses windows gave a home (docs/devices.md, "An address a window
 * gave"), through `DevicePairing` on a clock the test moves. The rest of
 * pairing is in ./pairing.test.ts and ./pairingRecords.test.ts.
 */

const made: DevicePairing[] = [];
afterEach(() => {
  for (const pairing of made.splice(0)) pairing.dispose();
});

function manualClock() {
  let now = 5_000_000;
  return {
    now: () => now,
    schedule: (() => () => {}) satisfies DevicePairingOptions["schedule"],
    advance(ms: number) {
      now += ms;
    },
  };
}

function pairingAt(
  dir = join(scratchDir("infinitary-pairing-added-"), "devices"),
  clock = manualClock(),
  options: Partial<DevicePairingOptions> = {},
) {
  const problems: string[] = [];
  const pairing = new DevicePairing({
    dir,
    ...clock,
    onProblem: (text) => problems.push(text),
    interfaces: () => ({}),
    ownUid: 501,
    ...options,
  });
  made.push(pairing);
  return { pairing, dir, clock, problems };
}

const iface = (address: string): NetworkInterfaceInfo =>
  ({
    address,
    netmask: "255.255.255.0",
    family: "IPv4",
    mac: "00:00:00:00:00:00",
    internal: false,
    cidr: `${address}/24`,
  }) as NetworkInterfaceInfo;

/** A window joining with a link, its key shown on the TLS socket. */
const claimWith = (pairing: DevicePairing, link: string, kind = "view", name = "Studio Mac") => {
  const device = createKeyIdentity("Firstmate device");
  return pairing.claim({ code: parsePairingLink(link).code, kind, name }, {
    headers: {},
    socket: {
      remoteAddress: "192.168.1.30",
      getPeerX509Certificate: () => new X509Certificate(device.cert),
    },
  } as unknown as IncomingMessage);
};

// Outside request #386 (INF-10489's approved plan, part reach-another-address):
// a home keeps at most two addresses its windows gave, with who gave each,
// offers them after its own in every link and welcome, never listens on
// them, and lists them with Remove.
it("keeps at most two addresses its windows gave, offers them after its own and never listens on them", () => {
  const { pairing, dir, clock } = pairingAt(undefined, undefined, {
    interfaces: () => ({ en0: [iface("192.168.1.20")] }),
  });
  const own = `192.168.1.20:${CONNECTION_PORT}`;
  const claimed = claimWith(pairing, pairing.invite({ kind: "view" }).link, "view", "MacBook Air");
  if (!claimed.ok) throw new Error(claimed.reason);
  const air = claimed.grant.deviceId;

  // Only a device on the list gives an address, and one this Mac offers already is not kept twice.
  expect(() => pairing.addAddress("10.0.0.5:47623", "no-such-device")).toThrow("list");
  expect(pairing.addAddress(own, air).added).toBeUndefined();

  let heard = 0;
  pairing.subscribe(() => {
    heard += 1;
  });
  pairing.addAddress("10.0.0.5:47623", air);
  clock.advance(1_000);
  pairing.addAddress("203.0.113.9:47623", air);
  clock.advance(1_000);
  const kept = pairing.addAddress("[fd00::5]:47623", air);
  expect(heard).toBe(3);
  // Newest first; the third pushes the oldest out.
  expect(kept.added).toEqual([
    { address: "[fd00::5]:47623", by: air, byName: "MacBook Air", at: 5_002_000 },
    { address: "203.0.113.9:47623", by: air, byName: "MacBook Air", at: 5_001_000 },
  ]);
  expect(pairing.offerTargets()).toEqual([own, "[fd00::5]:47623", "203.0.113.9:47623"]);
  expect(pairing.welcomeTargets().slice(-2)).toEqual(["[fd00::5]:47623", "203.0.113.9:47623"]);
  const link = parsePairingLink(pairing.invite({ kind: "view" }).link);
  expect(link.at).toBe(own);
  expect(link.also).toEqual(["[fd00::5]:47623", "203.0.113.9:47623"]);
  expect(pairing.listenHosts()).not.toContain("fd00::5");
  expect(pairing.listenHosts()).not.toContain("203.0.113.9");

  // Kept across a restart, private to this user.
  const again = pairingAt(dir, clock, { interfaces: () => ({ en0: [iface("192.168.1.20")] }) });
  expect(again.pairing.addresses().added?.map((entry) => entry.address)).toEqual([
    "[fd00::5]:47623",
    "203.0.113.9:47623",
  ]);
  expect(statSync(join(dir, "added-addresses.json")).mode & 0o777).toBe(0o600);

  // Remove takes one off every later link; removing the device takes what it gave.
  expect(again.pairing.removeAddedAddress("[fd00::5]:47623").added).toEqual([
    expect.objectContaining({ address: "203.0.113.9:47623" }),
  ]);
  expect(again.pairing.offerTargets()).toEqual([own, "203.0.113.9:47623"]);
  again.pairing.remove(air);
  expect(again.pairing.addresses().added).toBeUndefined();
  expect(again.pairing.offerTargets()).toEqual([own]);
});

it("offers nothing a window gave when that file cannot be read, and never writes over it", () => {
  const { pairing, dir } = pairingAt();
  const claimed = claimWith(pairing, pairing.invite({ kind: "view" }).link);
  if (!claimed.ok) throw new Error(claimed.reason);
  writeFileSync(join(dir, "added-addresses.json"), "{not json");
  const broken = pairingAt(dir);
  expect(broken.problems).toHaveLength(1);
  expect(broken.pairing.offerTargets()).toEqual([`127.0.0.1:${CONNECTION_PORT}`]);
  expect(() => broken.pairing.addAddress("10.0.0.5:47623", claimed.grant.deviceId)).toThrow(
    "cannot be read",
  );
  expect(readFileSync(join(dir, "added-addresses.json"), "utf8")).toBe("{not json");
});

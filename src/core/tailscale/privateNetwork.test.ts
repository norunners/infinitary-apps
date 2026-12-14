// Intent: Your devices shows a computer on the Tailscale app as on Tailscale, from
// the private-network address it reports to the first mate's computer (docs/devices.md,
// "Who is on Tailscale").
import type { NetworkInterfaceInfo } from "node:os";
import { COMPUTER_PRIVATE_NETWORK_CHANGE, type TailscaleStatus } from "@shared/tailscale";
import { describe, expect, it } from "vitest";
import { readStandIns } from "../standIns";
import { holdsPrivateNetwork, standInPrivateNetwork, tailscaleReport } from "./privateNetwork";

function v4(address: string, internal = false): NetworkInterfaceInfo {
  return {
    address,
    netmask: "255.255.255.0",
    family: "IPv4",
    mac: "00:00:00:00:00:00",
    internal,
    cidr: `${address}/24`,
  };
}

const HOME_WIFI = { lo0: [v4("127.0.0.1", true)], en0: [v4("192.168.1.24")] };
const WITH_TAILSCALE_APP = { ...HOME_WIFI, utun4: [v4("100.101.12.7")] };

const OFF: TailscaleStatus = { enabled: false, state: "off", available: true, ips: [] };

describe("holdsPrivateNetwork", () => {
  it("reads the Tailscale app's shared-range address, and a home network alone as none", () => {
    expect(holdsPrivateNetwork(WITH_TAILSCALE_APP)).toBe(true);
    expect(holdsPrivateNetwork(HOME_WIFI)).toBe(false);
  });
});

describe("tailscaleReport", () => {
  it("adds the private network only for a first mate's computer that lists the change", () => {
    expect(tailscaleReport(OFF, [COMPUTER_PRIVATE_NETWORK_CHANGE], () => true)).toEqual([
      OFF,
      { privateNetwork: true },
    ]);
    expect(tailscaleReport(OFF, [], () => true)).toEqual([OFF]);
    expect(tailscaleReport(OFF, null, () => true)).toEqual([OFF]);
  });
});

describe("standInPrivateNetwork", () => {
  it("reads a test run's stand-in addresses in place of this computer's network", () => {
    const loopback = readStandIns(false, { INFINITARY_CONNECTION_LOOPBACK_PORT: "50123" });
    expect(standInPrivateNetwork(loopback)?.()).toBe(false);
    const onApp = readStandIns(false, {
      INFINITARY_CONNECTION_LOOPBACK_PORT: "50123",
      INFINITARY_STAND_IN_ADDRESSES: "192.168.1.24,100.101.12.7",
    });
    expect(standInPrivateNetwork(onApp)?.()).toBe(true);
    expect(standInPrivateNetwork(readStandIns(false, {}))).toBeUndefined();
    expect(
      standInPrivateNetwork(readStandIns(true, { INFINITARY_CONNECTION_LOOPBACK_PORT: "50123" })),
    ).toBeUndefined();
  });
});

import { networkInterfaces } from "node:os";
import {
  COMPUTER_PRIVATE_NETWORK_CHANGE,
  type ComputerNetwork,
  type TailscaleStatus,
} from "@shared/tailscale";
import { interfacesFromAddresses, offeredAddresses } from "../connection/addresses";
import { contractChange, listsChange } from "../connection/contractChanges";
import { readStandIns, type StandIns } from "../standIns";
import { type ClientTailscaleDialer, createViewTailscaleDialer } from "./clientDialer";

const COMPUTER_PRIVATE_NETWORK = contractChange(COMPUTER_PRIVATE_NETWORK_CHANGE);

/**
 * How often a computer looks again at its own addresses: nothing tells an
 * app when the Tailscale app connects, and a Devices map a quarter minute
 * behind is soon enough.
 */
export const PRIVATE_NETWORK_LOOK_MS = 15_000;

/**
 * Whether this computer holds a private-network address of its own, the
 * shared range the Tailscale app hands out (docs/devices.md, "Built-in
 * Tailscale"). Built-in Tailscale runs in this app's own helper and adds no
 * address here, so this reads the Tailscale app alone.
 */
export function holdsPrivateNetwork(interfaces = networkInterfaces()): boolean {
  return offeredAddresses(interfaces).some((entry) => entry.network === "private");
}

/**
 * A development or end-to-end run reads only its stand-in addresses as its
 * own, as the first mate's computer's Devices does (`homeDevices`), so no
 * test reads the Tailscale app of the computer it runs on. Undefined outside
 * such a run.
 */
export function standInPrivateNetwork(standIns: StandIns): (() => boolean) | undefined {
  if (standIns.loopbackPort === undefined && !standIns.addresses) return undefined;
  const interfaces = interfacesFromAddresses(standIns.addresses ?? []);
  return () => holdsPrivateNetwork(interfaces);
}

/**
 * A controlling window's own Tailscale: its built-in dialer and, in a
 * development or end-to-end run, the stand-in private network it reads in
 * place of this computer's (`standInPrivateNetwork`).
 */
export function viewTailscale(
  userDataDir: string,
  packaged: boolean,
  resourcesDir: string,
  remoteAccessDisabled?: () => boolean,
): { dialTailscale: ClientTailscaleDialer; privateNetwork?: () => boolean } {
  const dialTailscale = createViewTailscaleDialer(
    userDataDir,
    packaged,
    resourcesDir,
    remoteAccessDisabled,
  );
  const privateNetwork = standInPrivateNetwork(readStandIns(packaged, process.env));
  return privateNetwork ? { dialTailscale, privateNetwork } : { dialTailscale };
}

/**
 * The arguments of `inf:work:tailscale` and `inf:view:tailscale`: a home that
 * lists `computer-private-network` hears the private network too, and an
 * older one, which reads the argument list strictly, the status alone.
 */
export function tailscaleReport(
  status: TailscaleStatus,
  homeChanges: readonly string[] | null,
  privateNetwork: () => boolean,
): [TailscaleStatus] | [TailscaleStatus, ComputerNetwork] {
  return listsChange(homeChanges, COMPUTER_PRIVATE_NETWORK)
    ? [status, { privateNetwork: privateNetwork() }]
    : [status];
}

/** Calls `changed` once each time `read` answers differently, looking every `everyMs`. */
export function followPrivateNetwork(
  read: () => boolean,
  changed: () => void,
  everyMs: number = PRIVATE_NETWORK_LOOK_MS,
): () => void {
  let last = read();
  const timer = setInterval(() => {
    const now = read();
    if (now === last) return;
    last = now;
    changed();
  }, everyMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

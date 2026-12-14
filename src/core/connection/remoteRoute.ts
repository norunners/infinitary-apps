import type { NetworkInterfaceInfo } from "node:os";
import type { RemoteRoute } from "@shared/remoteAccess";
import { isTailscaleSocket } from "../tailscale/callerTag";
import { isThisMachine } from "./addresses";

/**
 * How a socket reached this computer, for the organization's policy
 * (`allowListAdmits`, src/shared/remoteAccess.ts): through the built-in
 * Tailscale's forward, which arrives on loopback yet comes from another
 * device, from this computer itself, at its loopback or one of its own
 * addresses, or over the network from another device.
 */
export function socketRoute(
  socket: unknown,
  interfaces?: NodeJS.Dict<NetworkInterfaceInfo[]>,
): RemoteRoute {
  if (isTailscaleSocket(socket)) return "tailscale";
  const at = (socket as { remoteAddress?: unknown } | null)?.remoteAddress;
  return typeof at === "string" && isThisMachine(at, interfaces) ? "here" : "network";
}

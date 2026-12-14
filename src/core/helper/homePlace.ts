import type { NetworkInterfaceInfo } from "node:os";
import {
  type DeviceGrant,
  type HomeVia,
  type PairingLink,
  parsePairingLink,
  splitDialAddress,
} from "@shared/devices";
import type { RemoteKind } from "@shared/remoteAccess";
import { isThisMachine } from "../connection/addresses";
import type { HomePlace } from "./words";

/**
 * Where a home's link or grant sends this Mac, as its person knows it. One
 * that reaches its home through the home's SSH connection names the home's
 * loopback, the far end of that connection, which is never this Mac's own.
 */
export function homePlace(
  reach: { at: string; via?: HomeVia },
  interfaces?: () => NodeJS.Dict<NetworkInterfaceInfo[]>,
): HomePlace {
  const host = splitDialAddress(reach.at)?.host ?? reach.at;
  if (reach.via === "ssh") return { host, thisMac: false, overSsh: true };
  return { host, thisMac: isThisMachine(host, interfaces?.()) };
}

/**
 * Whether the work here runs on the home's own Mac, whose window draws the
 * character: as another user there, joined by the command for one or added
 * at this Mac's own address. That user's run and all it starts then keep
 * low priority - its agent starts it as a daemon, and its crewmates' builds
 * and tests stay below that UI - while a separate Mac's run starts as an app
 * and runs them at its own priority (captain on INF-255: "Keep low priority
 * for another user on your own Mac"; docs/helper.md, "In the background" and
 * "Holding a conversation").
 *
 * The home's own word decides: where its list found the computer joined
 * from, which each welcome says and the grant keeps (`onHomeMac`). A grant
 * that has not heard it yet reads the address it dials, whatever its kind:
 * loopback or this Mac's own is the home's own Mac, and another address a
 * separate Mac, as for a Mac that joined as `work` before a Mac could do
 * both. Through the home's SSH connection the grant names only that
 * connection's far end, so its kind is all it tells: the home's look makes
 * a join from its own Mac `work`.
 */
export function onHomeMac(
  grant: Pick<DeviceGrant, "kind" | "at" | "via" | "onHomeMac">,
  interfaces?: () => NodeJS.Dict<NetworkInterfaceInfo[]>,
): boolean {
  if (grant.onHomeMac !== undefined) return grant.onHomeMac;
  const place = homePlace(grant, interfaces);
  return place.overSsh ? grant.kind === "work" : place.thisMac;
}

/**
 * The kinds of remote access this computer's work for its home is, for the
 * organization's policy (`remoteAllowed`): another account's on the home's own
 * computer, or another computer's; both while it has joined no home.
 */
export function workKindsOf(
  grant: Pick<DeviceGrant, "kind" | "at" | "via" | "onHomeMac"> | null | undefined,
  interfaces?: () => NodeJS.Dict<NetworkInterfaceInfo[]>,
): RemoteKind[] {
  if (!grant) return ["work-computers", "this-computer-users"];
  return [onHomeMac(grant, interfaces) ? "this-computer-users" : "work-computers"];
}

/**
 * The kind a pairing link's work would be, read from the link's own address
 * before any dial: null when the text is no link, which joining reports.
 */
export function linkWorkKinds(
  text: string,
  interfaces?: () => NodeJS.Dict<NetworkInterfaceInfo[]>,
): RemoteKind[] | null {
  let link: PairingLink;
  try {
    link = parsePairingLink(text);
  } catch {
    return null;
  }
  return workKindsOf(link, interfaces);
}

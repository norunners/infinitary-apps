import { X509Certificate } from "node:crypto";
import { join } from "node:path";
import { CONNECTION_PORT } from "@shared/connection";
import { type DeviceGrant, splitDialAddress } from "@shared/devices";
import type { HomeLinkOptions } from "../devices/homeLink";
import { keyPin, ownHomePin } from "../devices/identity";
import { JoinedHome } from "../devices/joinedHome";

/** The map groups the paired worker with Home without changing the pairing or its abilities. */
export function homeWorkId(
  home: string,
  pinOf: (id: string) => string | undefined,
): string | undefined {
  const grant = new JoinedHome(join(home, "work"), () => {}).read()?.grant;
  if (!grant || grant.homeKey !== ownHomePin(home)) return undefined;
  try {
    return keyPin(new X509Certificate(grant.cert).publicKey) === pinOf(grant.deviceId)
      ? grant.deviceId
      : undefined;
  } catch {
    return undefined;
  }
}

export function workHomeMoves(
  joinedHome: JoinedHome,
  localAddresses: (() => string[]) | undefined,
  log: (line: string) => void,
  confirmed: (local: DeviceGrant) => void,
): Pick<
  HomeLinkOptions,
  "homeNumber" | "movedHere" | "onHomeNumber" | "heardTakeOver" | "onTakeOver"
> {
  return {
    // A home a move left behind is never this computer's again (docs/devices.md,
    // "Moving the first mate"); the move's new addresses come as routes.
    homeNumber: joinedHome.homeNumber(),
    movedHere: (moved) => {
      try {
        const port = splitDialAddress(localAddresses?.()[0] ?? "")?.port ?? CONNECTION_PORT;
        const local = joinedHome.moveWorkHere(moved, port);
        if (local) confirmed(local);
        return local;
      } catch (error) {
        // i18n-exempt: diagnostic in the worker log, never shown in Devices.
        log(`could not keep the local route after the move: ${String(error)}`);
        return null;
      }
    },
    onHomeNumber: (homeNumber) => {
      try {
        joinedHome.keepHomeNumber(homeNumber);
      } catch (error) {
        // i18n-exempt: diagnostic in the worker log, never shown in Devices.
        log(`could not keep the home number: ${String(error)}`);
      }
    },
    // A second home with the same number but another takeover is refused
    // (docs/devices.md, "Two homes with one number").
    heardTakeOver: joinedHome.heardTakeOver(),
    onTakeOver: (heard) => {
      try {
        joinedHome.keepHeardTakeOver(heard);
      } catch (error) {
        // i18n-exempt: diagnostic in the worker log, never shown in Devices.
        log(`could not keep the takeover: ${String(error)}`);
      }
    },
  };
}

/**
 * A run whose work went to the first mate arriving on its computer
 * (docs/devices.md, "The work already there") follows no home anywhere: a
 * move or takeover it hears changes nothing it keeps.
 */
export function handedOverMoves(
  moves: ReturnType<typeof workHomeMoves>,
  handedOver: () => boolean,
): ReturnType<typeof workHomeMoves> {
  return {
    ...moves,
    movedHere: (moved) => (handedOver() ? null : (moves.movedHere?.(moved) ?? null)),
    onHomeNumber: (homeNumber) => {
      if (!handedOver()) moves.onHomeNumber?.(homeNumber);
    },
    onTakeOver: (heard) => {
      if (!handedOver()) moves.onTakeOver?.(heard);
    },
  };
}

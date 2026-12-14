import type { DeviceRestartRoute } from "./deviceRestart";
import { type DeviceView, deviceRunsWork } from "./devices";
import { runsForAnotherFirstmate } from "./sshConnection";

/**
 * Which of a computer's own acts Settings → Devices offers for it, read for
 * its row and for the first mate's card that opens it
 * (`src/shared/handoverActions.ts`), so a card never sends the captain to a
 * control the row does not show. `settling` is the row's own: a removal,
 * an update or a move under way there, which the first mate's card reads
 * as the computer's removal alone. A computer that left for another first
 * mate offers only Remove.
 */

/** Change address: a computer added by its address that this computer reaches over SSH. */
export function offersAddressChange(device: DeviceView, settling = false): boolean {
  return (
    Boolean(device.ssh && device.remoteLogin) && !settling && !runsForAnotherFirstmate(device.ssh)
  );
}

/**
 * Whether a card may offer moving the first mate to this computer, which its
 * Runs your first mate switch starts (design skill
 * `components/devices/DevicesTab`, "Moving your first mate"): one that runs
 * work, in reach, on this computer's version, and not settling.
 */
export function offersHomeMove(device: DeviceView, settling = false): boolean {
  return (
    device.inReach === true &&
    !settling &&
    !device.otherVersion &&
    device.removal === undefined &&
    !runsForAnotherFirstmate(device.ssh)
  );
}

/**
 * Whether a card may offer keeping a copy on this computer, which its Can
 * run your first mate switch turns on: one that runs work, keeps no copy yet
 * and is not being removed.
 */
export function offersStandby(device: DeviceView, keepsCopy: boolean): boolean {
  return device.removal === undefined && !keepsCopy && !runsForAnotherFirstmate(device.ssh);
}

/**
 * How Restart reaches a computer that runs work (docs/devices.md,
 * "Restarting"): over this computer's SSH for a Mac or Linux computer added
 * by its address, which works even when its program is stuck, and otherwise
 * by an order over its connection, which works only while it answers. None
 * for a window-only Mac, a phone, or a computer that left for another first
 * mate.
 */
export function restartRoute(device: DeviceView): DeviceRestartRoute | null {
  if (!deviceRunsWork(device.kind) || runsForAnotherFirstmate(device.ssh)) return null;
  if (device.remoteLogin && device.system !== "windows") return "ssh";
  return device.inReach === true || device.otherVersion !== undefined ? "connection" : null;
}

/** Restart Infinitary: a route reaches it, and nothing settles it now. */
export function offersRestart(device: DeviceView, settling = false): boolean {
  return (
    restartRoute(device) !== null &&
    !settling &&
    device.removal === undefined &&
    device.carrying === undefined &&
    device.updating === undefined
  );
}

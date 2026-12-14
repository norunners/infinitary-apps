import type { AbilityAnswer, DeviceAbility } from "@shared/deviceAbilities";
import { leftBehind, type MoveLeave } from "@shared/firstMateRoles";
import { keepCopyOnLeaving } from "../standby/stream";

/**
 * What the computer a move leaves keeps on (docs/devices.md, "Moving the
 * first mate"; `leftBehind`): written at the stop into the record that
 * crosses, on the Mac entry `addMovedHome` made for it. It keeps a copy,
 * so it can run the first mate again, unless the captain turned Can run off
 * to start the move; and it keeps Can control unless that was the switch.
 * A refused switch leaves the move as it is and is logged, since the move
 * has already stopped the first mate there.
 */
export function leaveBehind(
  userData: string,
  devices: { setAbility(deviceId: string, ability: DeviceAbility, on: boolean): AbilityAnswer },
  deviceId: string,
  leave: MoveLeave,
  log: (line: string) => void,
): void {
  const left = leftBehind(leave);
  if (left.run) keepCopyOnLeaving(userData, deviceId);
  if (left.control) return;
  const answer = devices.setAbility(deviceId, "control", false);
  // i18n-exempt: a log line, never shown
  if (!answer.ok) log(`Can control stayed on for the computer the move left: ${answer.refused}`);
}

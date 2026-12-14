import { z } from "zod";
import type { DeviceAbility } from "./deviceAbilities";

/**
 * What Settings -> Devices makes on arrival from a card's button
 * (docs/devices.md, "Asking the first mate"): a link, the command for another
 * Mac, or the command for another user on this Mac.
 */
export const deviceMakeSchema = z.enum(["link", "command", "user-command"]);
export type DeviceMake = z.infer<typeof deviceMakeSchema>;

/**
 * What Settings -> Devices does on arrival from a card's button, carried
 * from the card's open effect: make a link or a command, open the phone
 * panel by + A phone's rule (getting the app first when no phone is
 * listed, so nothing is made yet), remove a device,
 * add the Mac at an address over Remote Login, open + A computer's address
 * form for one the captain will name there, or update Firstmate on a Mac
 * added that way - with `now`, Update now, which waits for no running work -
 * or open a computer's row to turn one of its switches.
 */
export type DeviceArrival =
  | { make: DeviceMake | "phone" }
  | { remove: string }
  | { add: string }
  | { addressForm: true }
  | { update: string; now?: true }
  | { tailscale: boolean }
  | { ability: { deviceId: string; ability: DeviceAbility; on: boolean } };

/** The arrival an open effect on Devices carries, as the store keeps it. */
export function deviceArrival(effect: {
  make?: DeviceMake | undefined;
  phone?: true | undefined;
  remove?: string | undefined;
  add?: string | undefined;
  addressForm?: true | undefined;
  update?: string | undefined;
  updateNow?: string | undefined;
  tailscale?: boolean | undefined;
  ability?: { deviceId: string; ability: DeviceAbility; on: boolean } | undefined;
}): { pendingDeviceArrival: DeviceArrival } | Record<string, never> {
  // A phone's link is its own field, so a view from before opens Devices and makes nothing.
  if (effect.phone) return { pendingDeviceArrival: { make: "phone" } };
  if (effect.make) return { pendingDeviceArrival: { make: effect.make } };
  if (effect.remove) return { pendingDeviceArrival: { remove: effect.remove } };
  if (effect.add) return { pendingDeviceArrival: { add: effect.add } };
  // Its own field too, so a view from before opens Devices and opens nothing.
  if (effect.addressForm) return { pendingDeviceArrival: { addressForm: true } };
  // Update now on a let-go update's card: no wait for the work there (docs/devices.md).
  if (effect.updateNow) return { pendingDeviceArrival: { update: effect.updateNow, now: true } };
  if (effect.update) return { pendingDeviceArrival: { update: effect.update } };
  if (typeof effect.tailscale === "boolean")
    return { pendingDeviceArrival: { tailscale: effect.tailscale } };
  if (effect.ability) return { pendingDeviceArrival: { ability: effect.ability } };
  return {};
}

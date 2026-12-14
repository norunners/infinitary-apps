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
 * form for one the captain will name there, with only one switch on when
 * `can` says, or update Firstmate on a Mac
 * added that way, or open a computer's row to turn one of its switches.
 */
export type DeviceArrival =
  | { make: DeviceMake | "phone" }
  | { remove: string }
  | { add: string }
  | { addressForm: true; can?: DeviceAbility }
  | { update: string }
  | { tailscale: boolean }
  | { ability: { deviceId: string; ability: DeviceAbility; on: boolean } };

/** The arrival an open effect on Devices carries, as the store keeps it. */
export function deviceArrival(effect: {
  make?: DeviceMake | undefined;
  phone?: true | undefined;
  remove?: string | undefined;
  add?: string | undefined;
  addressForm?: true | undefined;
  addFormCan?: DeviceAbility | undefined;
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
  // The form with only one switch on, its own field for the same reason.
  if (effect.addFormCan)
    return { pendingDeviceArrival: { addressForm: true, can: effect.addFormCan } };
  // A card saved while Update now was offered updates as Update does.
  const update = effect.update ?? effect.updateNow;
  if (update) return { pendingDeviceArrival: { update } };
  if (typeof effect.tailscale === "boolean")
    return { pendingDeviceArrival: { tailscale: effect.tailscale } };
  if (effect.ability) return { pendingDeviceArrival: { ability: effect.ability } };
  return {};
}

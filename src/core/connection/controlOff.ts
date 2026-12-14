import { channelIn } from "@shared/codeNames";
import {
  CONNECTION_CLOSE,
  DEVICE_ABILITIES,
  OWN_ABILITIES_LIVE,
  type OwnAbilities,
} from "@shared/connection";
import type { LocalYes } from "../policy/localYes";
import type { Client } from "./connectionState";
import type { PairedDevices } from "./connectionTypes";
import { contractChange, listsChange } from "./contractChanges";

/** Per-computer switches and the window's control-off refusal (`device-abilities.md`). */
export const DEVICE_ABILITIES_CHANGE = contractChange(DEVICE_ABILITIES);

/**
 * Whether a connection is a window of a computer that may not control this
 * first mate now (docs/devices.md, "What a computer can do"): a paired
 * device's view whose Can control your first mate is off. The local door's
 * window is the captain's own and is never refused; a work connection keeps
 * running its tasks.
 */
export function mayNoLongerControl(
  client: Pick<Client, "local" | "role" | "closing" | "device" | "welcomed">,
  devices: Pick<PairedDevices, "controls">,
  yes?: Pick<LocalYes, "holds">,
): boolean {
  return (
    !client.local &&
    !client.closing &&
    client.role === "view" &&
    (!devices.controls(client.device.id) ||
      // The yes is weighed at the hello itself (`waitsForLocalYes`), which
      // says control-off in the words that window reads; after it, a yes that
      // ended cuts the window.
      (client.welcomed && yes !== undefined && !yes.holds(client.device.id)))
  );
}

/**
 * Whether a window or phone connecting now must wait for the yes at this
 * computer (docs/managed-policy.md, "A yes on this computer"): one whose
 * device holds none raises the ask, and is refused as control-off until
 * the person here allows it.
 */
export function waitsForLocalYes(
  client: Pick<Client, "local" | "role" | "device">,
  yes: Pick<LocalYes, "gate"> | undefined,
  name: string,
): boolean {
  if (!yes || client.local || client.role !== "view") return false;
  return !yes.gate({ deviceId: client.device.id, device: name, kind: "control" }).allowed;
}

/**
 * Closes such a window: as `controlOff`, after its `control-off` frame once
 * welcomed, for a window whose hello listed `device-abilities`, which stops
 * dialing as a window; as `protocol` for an older one, which reads the first
 * mate out of reach and dials again. Never `unpaired`, which makes a
 * computer forget its key. `changes` is the hello's list for a window not yet
 * welcomed.
 */
export function refuseControl<C extends Pick<Client, "changes">>(
  client: C,
  cut: (client: C, code: number, reason: string) => void,
  changes: readonly string[] | undefined = client.changes,
): void {
  const code = listsChange(changes, DEVICE_ABILITIES_CHANGE)
    ? CONNECTION_CLOSE.controlOff
    : CONNECTION_CLOSE.protocol;
  cut(client, code, "control-off");
}

/**
 * The frame a welcomed connection hears ahead of its close, or none: a
 * removed device that said it reads `unpaired`, and a window whose control
 * went off.
 */
export function noticeFor(code: number, readsRemoval: boolean): "unpaired" | "control-off" | null {
  if (code === CONNECTION_CLOSE.unpaired) return readsRemoval ? "unpaired" : null;
  return code === CONNECTION_CLOSE.controlOff ? "control-off" : null;
}

/**
 * After the list changed: cuts each connection of a computer no longer on it
 * as `unpaired`, and refuses each window whose Can control your first mate
 * went off. The local door is the captain's own and is never cut.
 */
export function cutWhatTheListRefuses<C extends Client>(
  clients: Iterable<C>,
  devices: Pick<PairedDevices, "holds" | "controls">,
  cut: (client: C, code: number, reason: string) => void,
  yes?: Pick<LocalYes, "holds">,
): void {
  for (const client of clients)
    if (!client.local && !devices.holds(client.device.id))
      cut(client, CONNECTION_CLOSE.unpaired, "unpaired");
    else if (mayNoLongerControl(client, devices, yes)) refuseControl(client, cut);
}

/** A computer's own switches, as its work hears them. */
export function ownAbilities(
  devices: Pick<PairedDevices, "controls" | "takesWork">,
  deviceId: string,
): OwnAbilities {
  return { control: devices.controls(deviceId), work: devices.takesWork(deviceId) };
}

/**
 * Its switches for a paired computer's work welcome, kept as told, or
 * nothing for a window, the local door, or a work whose hello does not list
 * `device-abilities`.
 */
export function welcomeAbilities(
  client: Pick<Client, "toldAbilities" | "device" | "role" | "local">,
  changes: readonly string[] | undefined,
  devices: Pick<PairedDevices, "controls" | "takesWork">,
): { abilities?: OwnAbilities } {
  if (client.role !== "work" || client.local || !listsChange(changes, DEVICE_ABILITIES_CHANGE))
    return {};
  const abilities = ownAbilities(devices, client.device.id);
  client.toldAbilities = JSON.stringify(abilities);
  return { abilities };
}

/**
 * Tells each welcomed work that lists `device-abilities` its switches again
 * when they changed since it was last told, as a live frame its window then
 * reads (`OWN_ABILITIES_LIVE`).
 */
export function tellOwnAbilities(
  clients: Iterable<Client>,
  devices: Pick<PairedDevices, "controls" | "takesWork" | "holds">,
): void {
  for (const client of clients) {
    if (client.local || client.closing || !client.welcomed || client.role !== "work") continue;
    if (client.toldAbilities === undefined || !devices.holds(client.device.id)) continue;
    const abilities = ownAbilities(devices, client.device.id);
    const told = JSON.stringify(abilities);
    if (told === client.toldAbilities) continue;
    client.toldAbilities = told;
    const channel = channelIn(OWN_ABILITIES_LIVE, client.spelling);
    client.out.send(JSON.stringify({ t: "live", channel, payload: abilities }));
  }
}

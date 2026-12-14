import type { DeviceView } from "@shared/devices";
import { askedFromAView, askingView } from "../askedFromAView";
import { askedFromTheCommand } from "../askedFromTheCommand";

/**
 * Whether the window this work began in stands in front of a computer, so
 * what it opens there (an administrator prompt, a terminal) opens where the
 * person is: the home's own window, or a view on the same Mac, for the home
 * (`computerId` null); the paired window of that very device for any other.
 * A command line stands in front of none. `accepts` narrows the windows that
 * count, such as only a Mac's.
 */
export function askedInFrontOf(
  computerId: string | null,
  devices: () => readonly Pick<DeviceView, "id" | "system" | "onThisMac">[],
  accepts: (device: Pick<DeviceView, "system">) => boolean = () => true,
): boolean {
  if (askedFromTheCommand()) return false;
  const view = askingView();
  const device = view ? devices().find((entry) => entry.id === view) : undefined;
  if (computerId === null)
    return (
      !askedFromAView() || (device !== undefined && accepts(device) && device.onThisMac === true)
    );
  return device !== undefined && accepts(device) && view === computerId;
}

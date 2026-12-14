import type { DeviceView, OwnComputerNames } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { useEffect, useMemo, useState } from "react";

/**
 * This computer's own name and the one chosen for it (docs/devices.md, "A
 * name the person chooses"), read again whenever the list changes and after
 * a rename here, which leaves the list as it was when it renames this
 * computer. Null until it answers, and on a home too old to answer, which
 * cannot rename: no row offers Rename then.
 */
export function useOwnComputerNames(
  devices: readonly DeviceView[],
): [OwnComputerNames | null, () => void] {
  const [names, setNames] = useState<OwnComputerNames | null>(null);
  const [asked, setAsked] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new list, or a rename here, is the sign to read again.
  useEffect(() => {
    let live = true;
    window.infinitary.devices.ownName().then(
      (read) => {
        if (live) setNames(read);
      },
      () => {
        if (live) setNames(null);
      },
    );
    return () => {
      live = false;
    };
  }, [devices, asked]);
  return [names, () => setAsked((count) => count + 1)];
}

/**
 * This computer's mono line (design skill `components/devices/DevicesTab`,
 * "Rename"): where the first mate lives and, once renamed, the name other
 * places show and its own name. A computer that controls it already draws the
 * chosen name as the row's name, so there it adds only the own name.
 */
export function thisFacts(fromAView: boolean, names: OwnComputerNames | null): string {
  const lives = fromAView ? m.settingsDevicesLivesThere() : m.settingsDevicesLivesHere();
  if (!names?.chosen) return lives;
  const shownAs = fromAView ? [] : [m.settingsDevicesShownAsPart({ name: names.chosen })];
  return [lives, ...shownAs, m.settingsDevicesOwnNamePart({ name: names.name })].join(" · ");
}

/** The local worker retains its ID for task placement, but Home represents it in Devices. */
export function useOtherDevices(devices: DeviceView[]): DeviceView[] {
  return useMemo(() => devices.filter((device) => !device.homeWork), [devices]);
}

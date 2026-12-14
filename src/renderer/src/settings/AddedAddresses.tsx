import { HERE } from "@shared/deviceNames";
import type { DeviceAddresses } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { useState } from "react";
import { Button } from "../design";
import { useHereAs } from "../devices/useFirstMatePlace";
import { joinedWhen } from "./devicesWords";
import { SettingError } from "./settingRows";

/**
 * The addresses windows gave this home (design skill
 * `components/devices/DevicesTab`, "Addresses your devices gave";
 * docs/devices.md, "An address a window gave"): each with who gave it and
 * when, and Remove, which takes it out of every later link and welcome.
 */
export function AddedAddresses({
  addresses,
  now = Date.now(),
}: {
  addresses: DeviceAddresses | null;
  now?: number;
}) {
  const here = useHereAs();
  const [removing, setRemoving] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const added = addresses?.added ?? [];
  if (added.length === 0) return null;
  return (
    <div className="fm-devices-added" data-added-addresses="">
      <div className="fm-devices-added-label">{m.settingsDevicesAddedLabel()}</div>
      <div className="fm-devices-aside-say">
        {m.settingsDevicesAddedSay({ home: here(HERE.this) })}
      </div>
      {added.map((entry) => (
        <div className="fm-devices-row" data-added-address={entry.address} key={entry.address}>
          <span className="fm-devices-dot" data-tone="ok" />
          <span className="fm-devices-text">
            <span className="fm-devices-name inf-mono">{entry.address}</span>
            <span className="fm-devices-detail">
              {m.settingsDevicesAddedBy({
                device: entry.byName ?? entry.by,
                when: joinedWhen(entry.at, now),
              })}
            </span>
          </span>
          <Button
            variant="secondary"
            size="sm"
            aria-label={m.settingsDevicesAddedRemoveNamed({ address: entry.address })}
            pending={removing === entry.address}
            disabled={removing !== null}
            onClick={() => {
              setRemoving(entry.address);
              setProblem(null);
              void window.infinitary.devices
                .removeAddedAddress(entry.address)
                .catch((error: unknown) =>
                  setProblem(error instanceof Error ? error.message : String(error)),
                )
                .finally(() => setRemoving(null));
            }}
          >
            {m.settingsDevicesRemoveButton()}
          </Button>
        </div>
      ))}
      <SettingError error={problem} />
    </div>
  );
}

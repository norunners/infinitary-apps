import * as m from "@shared/i18n/messages.generated";
import type { TailscaleStatus } from "@shared/tailscale";
import { useEffect, useRef, useState } from "react";
import { TailscaleWayRow } from "./DevicesLinks";

/**
 * This computer's own built-in Tailscale, on its own row in Your devices on a
 * computer that controls another computer's first mate (docs/view.md,
 * "Settings on a view"; design skill `components/devices/DevicesTab`). It
 * reads and sets this computer's helper through the local
 * `inf:devices:local-tailscale:*` channels, never the first mate's computer:
 * one `userData/tailscale` state belongs to each computer, whichever first
 * mate it controls. It stands on this computer's row in the list that
 * computer answers, and on `ThisComputerAlone` while that list cannot be read.
 */
export function LocalTailscaleRow({
  standing,
}: {
  /** Where the first mate's computer reads this computer on Tailscale, when it is a gap or the Tailscale app. */
  standing?: { text: string; warn: boolean } | undefined;
} = {}) {
  const [status, setStatus] = useState<TailscaleStatus | null>(null);
  const [busy, setBusy] = useState(false);
  // Counts pushes, so an ask's answer that arrives after a newer push never covers it.
  const pushes = useRef(0);

  useEffect(() => {
    let active = true;
    const initial = pushes.current;
    void window.infinitary.devices
      .localTailscale()
      .then((read) => {
        if (active && pushes.current === initial) setStatus(read);
      })
      .catch(() => {});
    const off = window.infinitary.devices.onLocalTailscale((read) => {
      pushes.current += 1;
      setStatus(read);
    });
    return () => {
      active = false;
      off();
    };
  }, []);

  const settle = (ask: () => Promise<TailscaleStatus>) => {
    const asked = pushes.current;
    setBusy(true);
    void ask()
      .then((read) => {
        if (pushes.current === asked) setStatus(read);
      })
      .catch(() => {})
      .finally(() => setBusy(false));
  };

  if (!status) return null;
  return (
    <div className="fm-devices-tailscale-peer" data-local-tailscale="">
      <TailscaleWayRow
        tailscale={status}
        busy={busy}
        title={m.settingsDevicesTailscaleThisComputerTitle()}
        switchLabel={m.settingsDevicesTailscaleThisComputerSwitch()}
        onToggle={(enabled) => settle(() => window.infinitary.devices.setLocalTailscale(enabled))}
        onLogout={() => settle(() => window.infinitary.devices.logoutLocalTailscale())}
        onOpenExternal={(url) => void window.infinitary.app.openExternal(url)}
        standing={standing}
      />
    </div>
  );
}

/**
 * This computer's row on its own, drawn while the first mate's computer
 * cannot answer its device list, such as while it is out of reach: built-in
 * Tailscale is how this computer reaches it from another network, so its
 * switch must stay where it lives (design skill `components/devices/DevicesTab`,
 * "Built-in Tailscale on a row").
 */
export function ThisComputerAlone({ home }: { home: string }) {
  return (
    <div className="fm-devices-row fm-devices-entry" data-this-computer-alone="">
      <div className="fm-devices-head">
        <span className="fm-devices-dot" />
        <span className="fm-devices-text">
          <span className="fm-devices-name">{m.settingsDevicesThisComputerAlone()}</span>
          <span className="fm-devices-detail">
            {m.settingsDevicesThisComputerAloneDetail({ name: home })}
          </span>
        </span>
      </div>
      <LocalTailscaleRow />
    </div>
  );
}

import type { DeviceSystem } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { phoneTailnetWords, type Tailnet } from "./deviceTailnet";

/**
 * A phone's own Tailscale on its row in Your devices, as the phone said it
 * (`phone-tailscale`; docs/devices.md, "Who is on Tailscale"). It has no
 * switch: only the phone turns Tailscale in its app on, so a gap says where.
 */
export function PhoneTailscaleRow({
  tailnet,
  home,
  phone,
  system,
}: {
  tailnet: Tailnet;
  home: string;
  phone: string;
  system?: DeviceSystem;
}) {
  const words = phoneTailnetWords(tailnet, home, phone, system);
  if (!words) return null;
  return (
    <div className="fm-devices-tailscale-peer" data-phone-tailscale="">
      <div
        className="fm-devices-row"
        data-device-way="tailscale"
        data-on={words.warn ? "no" : "yes"}
      >
        <span className="fm-devices-dot" data-tone={words.warn ? "warn" : "ok"} />
        <span className="fm-devices-text">
          <span className="fm-devices-name">
            {m.settingsDevicesTailscaleOnPlace({ place: phone })}
          </span>
          {words.lines.map((line) => (
            <span
              key={line}
              className="fm-devices-summary"
              data-tailscale-standing={words.warn ? "gap" : "on"}
              data-tone={words.warn ? "warn" : undefined}
            >
              {line}
            </span>
          ))}
        </span>
      </div>
    </div>
  );
}

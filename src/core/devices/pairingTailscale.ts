import type { PhoneTailscale } from "@shared/tailscale";

/**
 * What the paired list shows of each device's Tailscale, kept in memory and
 * never saved: the caller name built-in Tailscale gave a device it admitted,
 * and what a phone last said of its own Tailscale (`phone-tailscale`).
 * Each write answers whether the device's view changed.
 */
export class PairingTailscale {
  private readonly callers = new Map<string, string>();
  private readonly phones = new Map<string, PhoneTailscale>();

  /** The caller name of the device's newest admission, or none when it came another way. */
  noteCaller(deviceId: string, label: string | undefined): boolean {
    if (!label) return this.callers.delete(deviceId);
    if (this.callers.get(deviceId) === label) return false;
    this.callers.set(deviceId, label);
    return true;
  }

  setPhone(deviceId: string, report: PhoneTailscale): boolean {
    const kept = this.phones.get(deviceId);
    if (kept?.inApp === report.inApp && kept.privateNetwork === report.privateNetwork) return false;
    this.phones.set(deviceId, { inApp: report.inApp, privateNetwork: report.privateNetwork });
    return true;
  }

  forget(deviceId: string): void {
    this.callers.delete(deviceId);
    this.phones.delete(deviceId);
  }

  shown(deviceId: string): { tailscaleCaller?: string; phoneTailscale?: PhoneTailscale } {
    const tailscaleCaller = this.callers.get(deviceId);
    const phoneTailscale = this.phones.get(deviceId);
    return {
      ...(tailscaleCaller ? { tailscaleCaller } : {}),
      ...(phoneTailscale ? { phoneTailscale } : {}),
    };
  }
}

import { claimLink, type DialOptions } from "@core/devices/dial";
import type { Core } from "@core/index";
import type { ClientTailscaleDialer } from "@core/tailscale/clientDialer";
import { DEFAULT_TAILSCALE_STATUS, type TailscaleStatus } from "@shared/tailscale";
import type { ViewBackendOptions } from "./view/viewBackend";

type ShellTailscaleMode = { kind: "home"; core: Core } | { kind: string } | null;
type ShellTailscaleSource = { dialTailscale?: ClientTailscaleDialer };

/**
 * Coordinates the controlling computer's own built-in Tailscale dialer inside
 * `Shell` without spawning a second helper when `home` owns `userData/tailscale`.
 */
export class ShellTailscale {
  private unsub: (() => void) | null = null;

  constructor(
    private readonly getMode: () => ShellTailscaleMode,
    private readonly source: ShellTailscaleSource,
  ) {}

  status(): TailscaleStatus {
    const mode = this.getMode();
    if (mode?.kind === "home" && "core" in mode) return mode.core.services.tailscale.status();
    return this.source.dialTailscale?.status() ?? DEFAULT_TAILSCALE_STATUS;
  }

  async setEnabled(enabled: boolean): Promise<TailscaleStatus> {
    const mode = this.getMode();
    if (mode?.kind === "home" && "core" in mode)
      return mode.core.services.tailscale.setEnabled(enabled);
    const dialer = this.source.dialTailscale;
    return dialer ? dialer.setEnabled(enabled) : DEFAULT_TAILSCALE_STATUS;
  }

  async logout(): Promise<TailscaleStatus> {
    const mode = this.getMode();
    if (mode?.kind === "home" && "core" in mode) return mode.core.services.tailscale.logout();
    const dialer = this.source.dialTailscale;
    return dialer ? dialer.logout() : DEFAULT_TAILSCALE_STATUS;
  }

  claimDialOption(): Pick<DialOptions, "dialTailscale"> {
    const mode = this.getMode();
    const dialTailscale =
      mode?.kind === "home" && "core" in mode
        ? (at: string, timeoutMs?: number, signal?: AbortSignal) =>
            mode.core.services.tailscale.dial(at, timeoutMs, signal)
        : this.source.dialTailscale?.dial;
    return dialTailscale ? { dialTailscale } : {};
  }

  claimLink(
    text: string,
    device: Parameters<typeof claimLink>[1],
    signal?: AbortSignal,
  ): ReturnType<typeof claimLink> {
    return claimLink(text, device, { ...this.claimDialOption(), ...(signal ? { signal } : {}) });
  }

  viewOptions(): Pick<ViewBackendOptions, "dialTailscale" | "localTailscale"> {
    const mode = this.getMode();
    if (mode?.kind === "home" && "core" in mode) {
      const ts = mode.core.services.tailscale;
      return {
        dialTailscale: (at, timeoutMs, signal) => ts.dial(at, timeoutMs, signal),
        localTailscale: ts,
      };
    }
    const dialer = this.source.dialTailscale;
    return dialer ? { dialTailscale: dialer.dial, localTailscale: dialer } : {};
  }

  startView(
    broadcast: (channel: "inf:devices:local-tailscale", payload: TailscaleStatus) => void,
  ): void {
    const dialer = this.source.dialTailscale;
    if (!dialer) return;
    this.unsub?.();
    this.unsub = dialer.subscribe((status) => broadcast("inf:devices:local-tailscale", status));
    void dialer.startIfEnabled().catch(() => {});
  }

  async stopView(immediately = false): Promise<void> {
    this.unsub?.();
    this.unsub = null;
    await this.source.dialTailscale?.close(immediately);
  }
}

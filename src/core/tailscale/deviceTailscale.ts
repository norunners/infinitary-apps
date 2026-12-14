import { type DeviceView, isPhone } from "@shared/devices";
import {
  COMPUTER_TAILNET_CHANGE,
  type ComputerNetwork,
  DEFAULT_TAILSCALE_STATUS,
  type DeviceTailscale,
  type TailscaleStatus,
  tailscaleStatusSchema,
} from "@shared/tailscale";
import { contractChange, listsChange } from "../connection/contractChanges";
import type { CoreEventSink } from "../events";
import type { WorkDevices } from "../placed/workDevices";
import type { ViewWindows } from "../viewWindows";

const COMPUTER_TAILNET = contractChange(COMPUTER_TAILNET_CHANGE);

const UNAVAILABLE_TAILSCALE_STATUS: TailscaleStatus = {
  ...DEFAULT_TAILSCALE_STATUS,
  available: false,
};

export type DeviceTailscaleHubOptions = {
  devices: () => DeviceView[];
  home?: Pick<import("./tailscaleService").TailscaleService, "setEnabled" | "logout">;
  work: Pick<WorkDevices, "ask" | "inReach" | "version" | "viewSupports">;
  hasView: (deviceId: string) => boolean;
  viewWindows: Pick<ViewWindows, "ask">;
  emit: CoreEventSink;
};

/**
 * Coordinates built-in Tailscale controls across every connected desktop
 * computer (`view`, `mac`, `work`) so the home app or any controlling app can
 * turn built-in Tailscale on/off, receive live sign-in links (`authUrl`), and
 * sign out through one consistent flow.
 *
 * Routing order for a connected computer:
 * 1. Connected controlling window that lists `computer-tailnet`, via
 *    `ViewWindows` (`inf:devices:local-tailscale:*`), since an open window owns
 *    `<userData>/tailscale` via `owner.json`.
 * 2. Connected work helper that lists `computer-tailnet`, via `WorkDevices.ask`
 *    (`inf:tailscale:*`), used for headless work computers or Macs whose window
 *    is closed.
 */
export class DeviceTailscaleHub {
  private readonly statuses = new Map<string, TailscaleStatus>();
  // A computer's own private-network address, beside its status (`computer-private-network`).
  private readonly privateNetworks = new Set<string>();
  private readonly viewOwned = new Set<string>();
  private lastEmitted = "[]";

  constructor(private readonly options: DeviceTailscaleHubOptions) {}

  private viewSupports(deviceId: string): boolean {
    return (
      this.options.hasView(deviceId) && this.options.work.viewSupports(deviceId, COMPUTER_TAILNET)
    );
  }

  private workSupports(deviceId: string): boolean {
    if (!this.options.work.inReach(deviceId)) return false;
    const version = this.options.work.version(deviceId);
    return !!version && listsChange(version.changes, COMPUTER_TAILNET);
  }

  list(): DeviceTailscale[] {
    const out: DeviceTailscale[] = [];
    for (const device of this.options.devices()) {
      if (isPhone(device)) continue;
      if (this.viewSupports(device.id) || this.workSupports(device.id)) {
        out.push({
          deviceId: device.id,
          status: this.statuses.get(device.id) ?? DEFAULT_TAILSCALE_STATUS,
          ...(this.privateNetworks.has(device.id) ? { privateNetwork: true as const } : {}),
        });
      } else if (device.inReach || device.controlling) {
        out.push({
          deviceId: device.id,
          status: UNAVAILABLE_TAILSCALE_STATUS,
          needsUpdate: true,
        });
      }
    }
    return out;
  }

  reportedFromView(id: string, status: TailscaleStatus, network?: ComputerNetwork): void {
    const device = this.options.devices().find((d) => d.id === id);
    if (!device || isPhone(device)) return;
    this.viewOwned.add(id);
    this.statuses.set(id, tailscaleStatusSchema.parse(status));
    this.notePrivateNetwork(id, network);
    this.emitIfChanged();
  }

  reportedFromWork(id: string, status: TailscaleStatus, network?: ComputerNetwork): void {
    const device = this.options.devices().find((d) => d.id === id);
    if (!device || isPhone(device)) return;
    // When a controlling window is currently open on the same computer, that
    // window owns userData/tailscale and reports live state directly.
    if (this.options.hasView(id) && this.viewOwned.has(id)) return;
    this.statuses.set(id, tailscaleStatusSchema.parse(status));
    this.notePrivateNetwork(id, network);
    this.emitIfChanged();
  }

  // A report without it comes from a computer too old to say, which holds none as far as is known.
  private notePrivateNetwork(id: string, network: ComputerNetwork | undefined): void {
    if (network?.privateNetwork) this.privateNetworks.add(id);
    else this.privateNetworks.delete(id);
  }

  devicesChanged(): void {
    const valid = new Set(
      this.options
        .devices()
        .filter((d) => !isPhone(d))
        .map((d) => d.id),
    );
    for (const id of [...this.statuses.keys()]) {
      if (!valid.has(id)) {
        this.statuses.delete(id);
        this.viewOwned.delete(id);
        this.privateNetworks.delete(id);
      }
    }
    const refreshWork: string[] = [];
    for (const id of [...this.viewOwned]) {
      if (!valid.has(id)) {
        this.viewOwned.delete(id);
        continue;
      }
      if (!this.options.hasView(id)) {
        this.viewOwned.delete(id);
        this.statuses.delete(id);
        // The address belongs to the computer, not its window, and the work helper's status read does not carry it.
        if (this.workSupports(id)) refreshWork.push(id);
        else this.privateNetworks.delete(id);
      }
    }
    this.emitIfChanged();
    for (const id of refreshWork) {
      void this.refreshWorkStatus(id);
    }
  }

  async setEnabled(target: string | undefined, enabled: boolean): Promise<TailscaleStatus> {
    if (!target) {
      if (!this.options.home) throw new Error("Home Tailscale service is not configured.");
      return this.options.home.setEnabled(enabled);
    }
    return this.runOnDevice(
      target,
      "inf:devices:local-tailscale:set",
      [{ enabled }],
      "inf:tailscale:set",
      [{ enabled }],
    );
  }

  async logout(target?: string): Promise<TailscaleStatus> {
    if (!target) {
      if (!this.options.home) throw new Error("Home Tailscale service is not configured.");
      return this.options.home.logout();
    }
    return this.runOnDevice(
      target,
      "inf:devices:local-tailscale:logout",
      [],
      "inf:tailscale:logout",
      [],
    );
  }

  private async refreshWorkStatus(deviceId: string): Promise<void> {
    try {
      const raw = await this.options.work.ask(deviceId, "inf:tailscale:status", []);
      if (this.options.hasView(deviceId)) return;
      this.record(deviceId, raw);
    } catch {
      // Work helper may have disconnected or not answered; keep state clean.
    }
  }

  private async runOnDevice(
    deviceId: string,
    windowChannel: "inf:devices:local-tailscale:set" | "inf:devices:local-tailscale:logout",
    windowArgs: readonly unknown[],
    workChannel: "inf:tailscale:set" | "inf:tailscale:logout",
    workArgs: readonly unknown[],
  ): Promise<TailscaleStatus> {
    const device = this.options.devices().find((d) => d.id === deviceId);
    if (!device) throw new Error("That computer is no longer paired.");
    if (isPhone(device)) {
      throw new Error("Built-in Tailscale for phones is not available yet.");
    }

    if (this.viewSupports(deviceId)) {
      try {
        const { result } = await this.options.viewWindows.ask(
          { deviceId: device.id, name: device.name },
          windowChannel,
          windowArgs,
        );
        this.viewOwned.add(deviceId);
        return this.record(deviceId, result);
      } catch (err) {
        // Fall through to work only if the window disconnected mid-flight and work supports it.
        if (this.viewSupports(deviceId) || !this.workSupports(deviceId)) {
          throw err;
        }
      }
    }

    if (this.workSupports(deviceId)) {
      const raw = await this.options.work.ask(deviceId, workChannel, workArgs);
      return this.record(deviceId, raw);
    }

    if (this.options.hasView(deviceId) || this.options.work.inReach(deviceId)) {
      throw new Error(
        `${device.name} needs an Infinitary update to manage built-in Tailscale from here.`,
      );
    }

    throw new Error(`${device.name} is not connected right now.`);
  }

  private record(deviceId: string, raw: unknown): TailscaleStatus {
    const parsed = tailscaleStatusSchema.parse(raw);
    this.statuses.set(deviceId, parsed);
    this.emitIfChanged();
    return parsed;
  }

  private emitIfChanged(): void {
    const next = this.list();
    const serialized = JSON.stringify(next);
    if (serialized === this.lastEmitted) return;
    this.lastEmitted = serialized;
    this.options.emit("inf:devices:tailscale:devices", next);
  }
}

import type { NetworkInterfaceInfo } from "node:os";
import { HERE } from "@shared/deviceNames";
import { type DeviceAddresses, type HomeFirewall, PAIRING_LINK_ALSO_MAX } from "@shared/devices";
import { LOOPBACK_ADDRESS, offeredAddresses, privateAddresses } from "../connection/addresses";

/**
 * Where devices find this computer (docs/devices.md, "Where devices find
 * this Mac" and "A home's firewall"): its own private addresses right now,
 * its name on the local network, what a new link and a welcome offer, the
 * look at a Linux or Windows home's firewall, and following this Mac's
 * network. `DevicePairing` builds it and answers for it; it keeps no file.
 */

/** How often pairing looks at this Mac's own addresses while it follows the network. */
const NETWORK_LOOK_MS = 5_000;

/** How long a look at the firewall holds before the next read looks again. */
const FIREWALL_LOOK_MS = 10_000;

/** How long Devices' read of where devices find this computer waits for a look at the firewall. */
const FIREWALL_ANSWER_WAIT_MS = 2_000;

/** What `PairingAddresses` reads of the `DevicePairing` that builds it. */
export interface PairingAddressesHost {
  /** The port a link names, which the connection listens on. */
  readonly port: number;
  readonly addsByAddress: boolean;
  readonly lookAtFirewall: (() => Promise<HomeFirewall | null>) | null;
  interfaces(): NodeJS.Dict<NetworkInterfaceInfo[]>;
  now(): number;
  /** Runs `run` every `ms` until the answer stops it. */
  repeat(ms: number, run: () => void): () => void;
  /** Tells pairing's listeners. */
  changed(): void;
}

export class PairingAddresses {
  private firewallSeen: { firewall: HomeFirewall | null; at: number } | null = null;
  private firewallLooking: Promise<void> | null = null;
  /** This computer's name on the local network, such as `kuns-macbook-pro.local`. */
  private networkName: string | null = null;
  /** Where each computer that keeps a copy would answer should it take over; none until copies are kept. */
  private copyTargets: () => string[][] = () => [];
  /** Where each computer that keeps a copy listens for the other copies; none until copies are kept. */
  copyListens: () => { deviceId: string; listens: string[] }[] = () => [];
  /** Built-in Tailscale `host:port` targets while Tailscale is on and running. */
  private tailscaleTargets: () => string[] = () => [];
  /** Addresses windows gave this home (`PairingAdded`), offered after its own. */
  private addedTargets: () => string[] = () => [];
  /** Stops following this Mac's network, while pairing follows it. */
  private following: (() => void) | null = null;

  constructor(private readonly host: PairingAddressesHost) {}

  /**
   * Where devices find this Mac (docs/devices.md): its own private addresses
   * right now, bridges left out, and its name on the local network when it
   * has one. A saved choice is read no more.
   */
  addresses(): DeviceAddresses {
    const addresses = offeredAddresses(this.host.interfaces());
    const firewall = this.firewallSeen?.firewall;
    const local = addresses.some((entry) => entry.network === "local");
    return {
      addresses,
      // The saved choice is read no more. The field stays so an older client still reads the answer.
      chosen: null,
      current: addresses[0]?.address ?? null,
      ...(local && this.networkName ? { name: this.networkName } : {}),
      ...(firewall
        ? firewall.name === "windows"
          ? { windowsFirewall: firewall }
          : { firewall }
        : {}),
      ...(this.host.addsByAddress ? {} : { addsByAddress: false as const }),
    };
  }

  /**
   * Where devices find this computer, after a fresh look at a Linux home's
   * own firewall: Settings -> Devices reads it so, and the look has at most
   * two seconds before the answer goes without it, which a push then
   * carries. Answering after the look keeps an answer from landing after
   * the push it would undo.
   */
  async addressesAfterLook(): Promise<DeviceAddresses> {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      this.checkFirewall(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, FIREWALL_ANSWER_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    return this.addresses();
  }

  /**
   * Looks at this Linux home's own firewall again (docs/devices.md, "A Linux
   * home's firewall"), at most once every ten seconds, and tells pairing's
   * listeners when what it found changed, so Devices follows. Settings ->
   * Devices asks it each time it reads where devices find this computer, and
   * a new link asks it too. Nothing on a Mac.
   */
  checkFirewall(): Promise<void> {
    const look = this.host.lookAtFirewall;
    if (!look) return Promise.resolve();
    if (this.firewallLooking) return this.firewallLooking;
    if (this.firewallSeen && this.host.now() - this.firewallSeen.at < FIREWALL_LOOK_MS)
      return Promise.resolve();
    this.firewallLooking = look()
      .catch(() => null)
      .then((firewall) => {
        const before = JSON.stringify(this.firewallSeen?.firewall ?? null);
        this.firewallSeen = { firewall, at: this.host.now() };
        if (JSON.stringify(firewall) !== before) this.host.changed();
      })
      .finally(() => {
        this.firewallLooking = null;
      });
    return this.firewallLooking;
  }

  /** The first private address in use, for a reader that still asks for one. */
  address(): string | undefined {
    return offeredAddresses(this.host.interfaces())[0]?.address;
  }

  /** Every address the connection listens on beside loopback. */
  listenHosts(): string[] {
    return offeredAddresses(this.host.interfaces()).map((entry) => entry.address);
  }

  /**
   * The addresses a new link carries, local name first when this computer is
   * on a local network, then each local address, then the private network.
   * A phone asks for private addresses first, retaining the same local fallbacks.
   * Bridges are left out. With none, loopback, which reaches only this computer.
   * The addresses windows gave this home follow its own (docs/devices.md, "An
   * address a window gave"); it never listens on them (`listenHosts`).
   */
  offerTargets(phone = false): string[] {
    return [...new Set([...this.ownTargets(phone), ...this.addedTargets()])];
  }

  /** What `offerTargets` offers of this computer's own, without the addresses windows gave. */
  ownTargets(phone = false): string[] {
    const offered = offeredAddresses(this.host.interfaces());
    const local = offered.filter((entry) => entry.network === "local");
    const priv = offered.filter((entry) => entry.network === "private");
    const tsTargets = this.tailscaleTargets();
    const out: string[] = [];
    if (phone) {
      for (const t of tsTargets) out.push(t);
      for (const entry of priv) out.push(`${entry.address}:${this.host.port}`);
    }
    if (local.length > 0 && this.networkName) out.push(`${this.networkName}:${this.host.port}`);
    for (const entry of local) out.push(`${entry.address}:${this.host.port}`);
    if (!phone) {
      for (const entry of priv) out.push(`${entry.address}:${this.host.port}`);
      for (const t of tsTargets) out.push(t);
    }
    if (out.length === 0) out.push(`${LOOPBACK_ADDRESS}:${this.host.port}`);
    return [...new Set(out)];
  }

  /**
   * Every address a welcome offers: this computer's own, then where each
   * computer that keeps a copy would answer should it take over
   * (docs/devices.md, "Taking over"), so a device dials there when this
   * home is out of reach and finds the home that took over by its key.
   */
  welcomeTargets(phone = false): string[] {
    const own = this.offerTargets(phone);
    const copies = this.copyTargets().filter((each) => each.length > 0);
    // A grant keeps the address that answered and as many more as a link
    // carries (`grantRoutes`), in the welcome's order: each copy's first
    // address goes ahead of the home's later ones, so none falls past it.
    const room = Math.max(1, PAIRING_LINK_ALSO_MAX - copies.length);
    return [
      ...new Set([
        ...own.slice(0, room),
        ...copies.map((each) => each[0] as string),
        ...own.slice(room),
        ...copies.flatMap((each) => each.slice(1)),
      ]),
    ];
  }

  /**
   * Who says where each copy would answer, and where each listens for the
   * other copies; the home's copies set it while they run.
   */
  offerCopies(
    targets: (() => string[][]) | null,
    listens: (() => { deviceId: string; listens: string[] }[]) | null = null,
  ): void {
    this.copyTargets = targets ?? (() => []);
    this.copyListens = listens ?? (() => []);
  }

  /** Who says which addresses windows gave this home; pairing sets it as it starts. */
  offerAdded(targets: () => string[]): void {
    this.addedTargets = targets;
  }

  /** Registers built-in Tailscale targets so links and welcome carry them while on. */
  offerTailscale(targets: (() => string[]) | null): void {
    this.tailscaleTargets = targets ?? (() => []);
    this.host.changed();
  }

  /** Returns the current built-in Tailscale `host:port` targets for this home. */
  tailscaleTargetsList(): string[] {
    return this.tailscaleTargets();
  }

  /** Notifies pairing's listeners when an external address source (such as Tailscale) changed. */
  notifyChanged(): void {
    this.host.changed();
  }

  /** This computer's name on the local network, told when it is read. */
  noteNetworkName(name: string | null): void {
    const next = name && name.length > 0 ? name : null;
    if (next === this.networkName) return;
    this.networkName = next;
    this.host.changed();
  }

  /**
   * The request that used to choose one address. It still answers, and still
   * refuses an address that is not this computer's own, and it changes
   * nothing: a link carries every address, so there is nothing to choose.
   * The saved choice is read no more.
   */
  setAddress(address: string | null): DeviceAddresses {
    if (
      address !== null &&
      !privateAddresses(this.host.interfaces()).some((entry) => entry.address === address)
    )
      throw new Error(`${address} is not one of ${HERE.this}'s own addresses right now.`);
    return this.addresses();
  }

  /**
   * Follows this Mac's network (docs/devices.md, "Where devices find this
   * Mac"). Nothing tells the app when an address comes or goes, so pairing
   * looks at this Mac's own private addresses every few seconds and tells
   * its listeners once a change has held for two looks in a row: the
   * connection then listens where this Mac is now, and Devices says so. A
   * moment off the network while this Mac changes Wi-Fi is no change.
   * Answers its own stop; `dispose` stops it too.
   */
  followNetwork(): () => void {
    this.following?.();
    const read = () => JSON.stringify(offeredAddresses(this.host.interfaces()));
    let told = read();
    let last = told;
    let stopped = false;
    const cancel = this.host.repeat(NETWORK_LOOK_MS, () => {
      const now = read();
      if (now === last && now !== told) {
        told = now;
        this.host.changed();
      }
      last = now;
    });
    const stop = () => {
      if (stopped) return;
      stopped = true;
      cancel();
      if (this.following === stop) this.following = null;
    };
    this.following = stop;
    return stop;
  }

  /** Stops following this Mac's network, when pairing is disposed. */
  dispose(): void {
    this.following?.();
  }
}

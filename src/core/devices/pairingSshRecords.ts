import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { COMPUTER, HERE } from "@shared/deviceNames";
import { type DeviceView, deviceLabel } from "@shared/devices";
import type { z } from "zod";
import type { Link } from "./pairingOptions";
import {
  SSH_FILE,
  type SshCleanup,
  type SshRecord,
  type sshCleanupSchema,
  sshFileSchema,
} from "./pairingRecords";

/**
 * How this Mac reaches each computer it set up over Remote Login, kept in
 * `ssh.json` beside the list (docs/devices.md, "Kept with the device"), with
 * what it has yet to remove on one it took off the list ("Removing it
 * there"). `DevicePairing` builds it and is still the one writer of the
 * devices folder: it hands its own write in, as it does for
 * `PairingHostTrust`.
 */
export class PairingSshRecords {
  private records = new Map<string, SshRecord>();
  private cleanupRecords = new Map<string, z.infer<typeof sshCleanupSchema>>();
  /** Those records cannot be read: they are never written over, so nothing in them is lost. */
  private unreadable = false;

  constructor(
    private readonly dir: string,
    private readonly now: () => number,
    private readonly writeFile: (file: string, value: unknown) => void,
    private readonly onProblem: (text: string) => void,
  ) {}

  load(): void {
    try {
      const path = join(this.dir, SSH_FILE);
      if (existsSync(path)) {
        const read = sshFileSchema.parse(JSON.parse(readFileSync(path, "utf8")));
        this.records = new Map(Object.entries(read.devices));
        this.cleanupRecords = new Map(Object.entries(read.cleanups ?? {}));
      }
    } catch {
      this.unreadable = true;
      this.onProblem(
        `How ${HERE.this} reaches the ${COMPUTER.many} it added by their address cannot be read.`,
      );
    }
  }

  get(deviceId: string): SshRecord | undefined {
    return this.records.get(deviceId);
  }

  has(deviceId: string): boolean {
    return this.records.has(deviceId);
  }

  /**
   * The computers that reach this Mac only through this Mac's own SSH
   * connection, with the address it reaches each at: what keeps that
   * connection open reads them (docs/devices.md, "Through the home's SSH").
   * None when what was kept cannot be read: they are out of reach, never
   * off the list.
   */
  connections(holds: (deviceId: string) => boolean): { deviceId: string; address: string }[] {
    return [...this.records]
      .filter(([deviceId, record]) => record.connection === "ssh" && holds(deviceId))
      .map(([deviceId, record]) => ({ deviceId, address: record.address }));
  }

  /**
   * The computers this Mac removed whose Firstmate it has yet to remove over
   * SSH, bound to the removed computer's id and the address it was reached
   * at (docs/devices.md, "Removing it there"). None when what was kept cannot
   * be read.
   */
  cleanups(): SshCleanup[] {
    return [...this.cleanupRecords].map(([deviceId, cleanup]) => ({ deviceId, ...cleanup }));
  }

  /** What Firstmate set up on a removed computer is gone there, or this Mac stopped trying. */
  cleanedUp(deviceId: string): void {
    if (!this.cleanupRecords.delete(deviceId)) return;
    this.save();
  }

  /**
   * The record part of Change address (`DevicePairing.setSshAddress`): the
   * computer is reached at `address` from now on; true when that moved what
   * is kept.
   */
  setAddress(deviceId: string, address: string): boolean {
    const record = this.records.get(deviceId);
    if (!record) return false;
    if (this.unreadable)
      throw new Error(
        `How ${HERE.this} reaches the ${COMPUTER.many} it added by their address cannot be read.`,
      );
    if (record.address === address) return false;
    this.records.set(deviceId, { ...record, address });
    this.save();
    return true;
  }

  /**
   * A link the home used over Remote Login: the address that reached the
   * device is kept with it, and how it reaches this Mac from now on.
   */
  keep(deviceId: string, link: Link): void {
    if (!link.remoteLogin) return;
    const record: SshRecord = {
      address: link.remoteLogin,
      connection: link.via === "ssh" ? "ssh" : "network",
    };
    const kept = this.records.get(deviceId);
    if (kept?.address === record.address && kept.connection === record.connection) return;
    this.records.set(deviceId, record);
    try {
      this.save();
    } catch (error) {
      this.onProblem(`could not keep where a device was added: ${(error as Error).message}`);
    }
  }

  /**
   * A device taken off the list is reached no more. With `cleanUpThere`, a
   * computer this Mac reaches over its own SSH connection leaves a
   * cleanup-only record (`cleanups`), named as `view` reads.
   */
  forget(deviceId: string, cleanUpThere: boolean | undefined, view: DeviceView): void {
    const ssh = this.records.get(deviceId);
    if (!ssh) return;
    this.records.delete(deviceId);
    if (cleanUpThere && ssh.connection === "ssh")
      this.cleanupRecords.set(deviceId, {
        address: ssh.address,
        name: deviceLabel(view),
        at: this.now(),
      });
    this.save();
  }

  private save(): void {
    if (this.unreadable) {
      this.onProblem(
        `How ${HERE.this} reaches the ${COMPUTER.many} it added by their address is kept as it was.`,
      );
      return;
    }
    this.writeFile(SSH_FILE, {
      version: 1,
      devices: Object.fromEntries(this.records),
      ...(this.cleanupRecords.size > 0
        ? { cleanups: Object.fromEntries(this.cleanupRecords) }
        : {}),
    });
  }
}

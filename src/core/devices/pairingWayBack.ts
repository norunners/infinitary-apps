import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writePrivate } from "./identity";
import type { PairingNames } from "./pairingNames";
import {
  type Entry,
  RETURNING_FILE,
  RETURNING_KEY_FILE,
  type ReturningIdentity,
  readReturningKey,
  returningIdSchema,
  TAKE_OVER_FILE,
  takeOverIdSchema,
} from "./pairingRecords";

/** What `PairingWayBack` reads and changes of the list, which `DevicePairing` alone writes. */
export type WayBackHost = {
  dir: string;
  /** Whether the saved list could be read. */
  readable: () => boolean;
  entries: () => readonly Entry[];
  save: (entries: Entry[]) => void;
  /** A Mac on the list for this home itself, with a key made here. */
  addOwnEntry: (name: string) => ReturningIdentity;
  removeOwnEntry: (deviceId: string) => void;
  names: Pick<PairingNames, "handOver" | "takeBack">;
};

/**
 * The entries a home keeps on its own list for itself (docs/devices.md, "An
 * old home that returns" and "Moving the first mate"): its way back should a
 * computer that keeps a copy take over, kept in `returning.json` with its key
 * in `returning-key.json`, and the window it becomes when the first mate
 * moves away; and the takeover that made it (`take-over.json`, "Taking
 * over"). `DevicePairing` builds it and is still the one writer of the
 * devices folder.
 */
export class PairingWayBack {
  constructor(private readonly host: WayBackHost) {}

  /**
   * The takeover that made this home from a copy, read from its record
   * (`devices/take-over.json`, docs/devices.md "Taking over"), said in every
   * welcome; null for a home a move or a first start made.
   */
  takeOver(): string | null {
    try {
      const read = takeOverIdSchema.safeParse(
        JSON.parse(readFileSync(join(this.host.dir, TAKE_OVER_FILE), "utf8")),
      );
      return read.success ? read.data.id : null;
    } catch {
      return null;
    }
  }

  /**
   * This home's way back should a computer that keeps a copy take over
   * (docs/devices.md, "An old home that returns"), made once while copies
   * are kept: a Mac on the list, named in the record, with a key that stays
   * here. Answers it, or null while the list cannot be read.
   */
  returningIdentity(name: string): ReturningIdentity | null {
    if (!this.host.readable()) return null;
    const kept = this.ownReturning();
    if (kept && this.host.entries().some((entry) => entry.id === kept.deviceId)) return kept;
    const made = this.host.addOwnEntry(name);
    writePrivate(
      join(this.host.dir, RETURNING_KEY_FILE),
      `${JSON.stringify({ version: 1, ...made })}\n`,
    );
    writePrivate(
      join(this.host.dir, RETURNING_FILE),
      `${JSON.stringify({ version: 1, deviceId: made.deviceId })}\n`,
    );
    return made;
  }

  /** The way back this home made, whose key it keeps; null on a home that made none. */
  ownReturning(): ReturningIdentity | null {
    return readReturningKey(this.host.dir);
  }

  /** No copy is kept any more: the way back goes from the list and the record. */
  dropReturning(): void {
    const kept = this.ownReturning();
    if (!kept) return;
    this.host.removeOwnEntry(kept.deviceId);
    rmSync(join(this.host.dir, RETURNING_KEY_FILE), { force: true });
    rmSync(join(this.host.dir, RETURNING_FILE), { force: true });
  }

  /**
   * The window this computer becomes when the first mate moves away from it
   * (docs/devices.md, "Moving the first mate"): a Mac on the list, with a
   * key made here, written before the record crosses so the new home holds
   * it. Answers its id and key; the grant dials the new home.
   */
  addMovedHome(name: string, destinationId: string): ReturningIdentity {
    const made = this.host.addOwnEntry(name);
    this.host.names.handOver(destinationId, made.deviceId);
    return made;
  }

  /** Takes back the window `addMovedHome` added, for a move that did not finish, with this home's own name. */
  removeMovedHome(deviceId: string): void {
    if (!this.host.entries().some((entry) => entry.id === deviceId)) return;
    this.host.names.takeBack(deviceId);
    this.host.removeOwnEntry(deviceId);
  }

  /**
   * A way back that crossed a move (docs/devices.md, "An old home that
   * returns"): the record names it, but its key stayed on the old home, and
   * no takeover made this home, whose record would keep it so the old home
   * can return. The old home joins as a Mac of its own, so it leaves the
   * list and the record.
   */
  dropCarried(): void {
    if (
      existsSync(join(this.host.dir, RETURNING_KEY_FILE)) ||
      existsSync(join(this.host.dir, TAKE_OVER_FILE))
    )
      return;
    let deviceId: string;
    try {
      deviceId = returningIdSchema.parse(
        JSON.parse(readFileSync(join(this.host.dir, RETURNING_FILE), "utf8")),
      ).deviceId;
    } catch {
      return;
    }
    const entries = this.host.entries();
    if (entries.some((entry) => entry.id === deviceId))
      this.host.save(entries.filter((entry) => entry.id !== deviceId));
    rmSync(join(this.host.dir, RETURNING_FILE), { force: true });
  }
}

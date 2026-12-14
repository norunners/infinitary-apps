import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HERE } from "@shared/deviceNames";
import { ADDED_ADDRESSES_MAX, type DeviceAddresses } from "@shared/devices";
import {
  ADDED_ADDRESSES_FILE,
  type AddedAddressesFile,
  addedAddressesFileSchema,
} from "./pairingRecords";

/**
 * Addresses a window gave this home (docs/devices.md, "An address a window
 * gave"), kept in `added-addresses.json` beside the list. `DevicePairing`
 * owns this and is still the one writer of the devices folder: it hands its
 * own write in, as it does for `PairingNames`.
 *
 * A window gives one only once its own connection there was welcomed, which
 * its dial pinned to this home's key first (`ViewBackend`), so every address
 * kept here answered with this home's key. The home offers them after its
 * own and never listens on them: they reach this computer through something
 * in between, such as a forwarded port.
 */

export type AddedEntry = AddedAddressesFile["added"][number];

const EMPTY: AddedAddressesFile = { version: 1, added: [] };

/**
 * The file after a window gave `address`, newest first: one already kept
 * moves to the front under its new giver, and past `ADDED_ADDRESSES_MAX`
 * the oldest goes. One the home offers as its own already (`own`) changes
 * nothing, so an address is never offered twice.
 */
export function withAdded(
  file: AddedAddressesFile,
  address: string,
  by: string,
  at: number,
  own: readonly string[],
): AddedAddressesFile {
  if (own.includes(address)) return file;
  const rest = file.added.filter((entry) => entry.address !== address);
  return { version: 1, added: [{ address, by, at }, ...rest].slice(0, ADDED_ADDRESSES_MAX) };
}

/** The file without each address `drops` names. */
export function withoutAdded(
  file: AddedAddressesFile,
  drops: (entry: AddedEntry) => boolean,
): AddedAddressesFile {
  return { version: 1, added: file.added.filter((entry) => !drops(entry)) };
}

export class PairingAdded {
  private file: AddedAddressesFile = EMPTY;
  /** That could not be read this run: nothing in it is offered, and it is never written over. */
  private unreadable = false;

  constructor(
    private readonly dir: string,
    private readonly write: (file: string, value: unknown) => void,
    private readonly problem: (text: string) => void,
  ) {}

  load(): void {
    const path = join(this.dir, ADDED_ADDRESSES_FILE);
    try {
      if (existsSync(path))
        this.file = addedAddressesFileSchema.parse(JSON.parse(readFileSync(path, "utf8")));
    } catch {
      this.unreadable = true;
      this.problem(
        // i18n-exempt: a line in the app's log, never shown
        `The addresses your devices gave ${HERE.this} cannot be read; links offer only its own.`,
      );
    }
  }

  /** Each address kept, newest first. */
  list(): readonly AddedEntry[] {
    return this.file.added;
  }

  named<T>(
    addresses: DeviceAddresses,
    entryFor: (id: string) => T | undefined,
    nameOf: (entry: T) => string,
  ): DeviceAddresses {
    const added = this.list().map((entry) => {
      const giver = entryFor(entry.by);
      const byName = giver ? nameOf(giver).slice(0, 128) : "";
      return { ...entry, ...(byName ? { byName } : {}) };
    });
    return added.length > 0 ? { ...addresses, added } : addresses;
  }

  /** The addresses links and welcomes offer after this computer's own. */
  targets(): string[] {
    return this.file.added.map((entry) => entry.address);
  }

  /** Keeps `address` as one `by` gave; true when what is kept changed. */
  add(address: string, by: string, at: number, own: readonly string[]): boolean {
    if (this.unreadable)
      throw new Error(`The addresses your devices gave ${HERE.this} cannot be read.`);
    return this.keep(withAdded(this.file, address, by, at, own));
  }

  /** Remove in Settings -> Devices; true when it was kept. */
  remove(address: string): boolean {
    if (this.unreadable) return false;
    return this.keep(withoutAdded(this.file, (entry) => entry.address === address));
  }

  /** A device taken off the list: what it gave goes with it. */
  forget(deviceId: string): boolean {
    if (this.unreadable) return false;
    return this.keep(withoutAdded(this.file, (entry) => entry.by === deviceId));
  }

  private keep(next: AddedAddressesFile): boolean {
    if (JSON.stringify(next) === JSON.stringify(this.file)) return false;
    this.write(ADDED_ADDRESSES_FILE, next);
    this.file = next;
    return true;
  }
}

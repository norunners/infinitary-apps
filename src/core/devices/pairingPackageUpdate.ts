import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PACKAGE_UPDATE_ADDRESSES, packageUpdateAddressesSchema } from "./pairingRecords";

export class PairingPackageUpdate {
  private addresses: Record<string, string> | null = {};

  constructor(
    private readonly dir: string,
    private readonly write: (file: string, value: unknown) => void,
    private readonly problem: (text: string) => void,
  ) {}

  load(): void {
    const path = join(this.dir, PACKAGE_UPDATE_ADDRESSES);
    if (!existsSync(path)) return;
    try {
      this.addresses = packageUpdateAddressesSchema.parse(JSON.parse(readFileSync(path, "utf8")));
    } catch {
      this.addresses = null;
      // i18n-exempt: a diagnostic written only to the pairing log.
      this.problem("The saved Ubuntu update addresses cannot be read.");
    }
  }

  address(deviceId: string): string | undefined {
    return this.addresses?.[deviceId];
  }

  remember(deviceId: string, address: string): boolean {
    if (!this.addresses || this.addresses[deviceId] === address) return false;
    return this.save({ ...this.addresses, [deviceId]: address }, "saved");
  }

  forget(deviceId: string): void {
    if (!this.addresses || !Object.hasOwn(this.addresses, deviceId)) return;
    const { [deviceId]: _removed, ...remaining } = this.addresses;
    this.save(remaining, "removed");
  }

  private save(next: Record<string, string>, action: "saved" | "removed"): boolean {
    try {
      this.write(PACKAGE_UPDATE_ADDRESSES, next);
      this.addresses = next;
      return true;
    } catch {
      // i18n-exempt: a diagnostic written only to the pairing log.
      this.problem(`The Ubuntu update address could not be ${action}.`);
      return false;
    }
  }
}

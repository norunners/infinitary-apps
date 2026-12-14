import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AutomaticStartup,
  type DeviceChip,
  type DeviceSystem,
  isPhone,
} from "@shared/devices";
import {
  ANDROID_FILE,
  androidFileSchema,
  SYSTEMS_FILE,
  type SystemRecord,
  systemsFileSchema,
} from "./pairingRecords";

/** What a device says it is in its hello. */
export type SaidSystem = {
  system?: DeviceSystem;
  chip?: DeviceChip;
  automaticStartup?: AutomaticStartup;
};

/**
 * What each device said it is in its hello, kept in `systems.json` beside
 * the list (docs/devices.md, "The saved list"), and which of its phones are
 * Android phones, in `android.json` (docs/saved-data-compatibility.md).
 * `DevicePairing` builds it and is still the one writer of the devices
 * folder: it hands its own write in, as it does for `PairingHostTrust`.
 */
export class PairingSystems {
  private systems = new Map<string, SystemRecord>();
  /** That could not be read this run: it is never written over, so nothing in it is lost. */
  private unreadable = false;
  /** `android.json` could not be read: it is never written over, and its phones read as iPhones meanwhile. */
  private androidUnreadable = false;

  constructor(
    private readonly dir: string,
    private readonly writeFile: (file: string, value: unknown) => void,
    private readonly onProblem: (text: string) => void,
  ) {}

  load(): void {
    try {
      const path = join(this.dir, SYSTEMS_FILE);
      if (existsSync(path))
        this.systems = new Map(
          Object.entries(systemsFileSchema.parse(JSON.parse(readFileSync(path, "utf8"))).devices),
        );
    } catch {
      this.unreadable = true;
      this.onProblem("What each device is cannot be read; Devices names each one a computer.");
    }
    try {
      const path = join(this.dir, ANDROID_FILE);
      if (!this.unreadable && existsSync(path))
        for (const id of androidFileSchema.parse(JSON.parse(readFileSync(path, "utf8"))).devices) {
          const kept = this.systems.get(id);
          if (kept?.system === "ios") this.systems.set(id, { ...kept, system: "android" });
        }
    } catch {
      this.androidUnreadable = true;
      // i18n-exempt: a log line, never shown
      this.onProblem("Which phones are Android phones cannot be read; each reads as an iPhone.");
    }
  }

  get(deviceId: string): SystemRecord | undefined {
    return this.systems.get(deviceId);
  }

  /**
   * Keeps what a device on the list said it is; true when that changed what
   * is kept. Whether a device is a phone is fixed by the first system it
   * declares (at pairing, or at its first hello for a device paired before
   * systems were kept): a later word that would move it into or out of
   * phone is refused and logged.
   */
  keep(deviceId: string, said: SaidSystem): boolean {
    if (this.unreadable) return false;
    const kept = this.systems.get(deviceId);
    let nextSystem = said.system ?? kept?.system;
    if (
      kept?.system !== undefined &&
      said.system !== undefined &&
      isPhone(kept) !== isPhone({ system: said.system })
    ) {
      // i18n-exempt: a log line, never shown
      this.onProblem(
        `device ${deviceId} said ${said.system} after ${kept.system}; keeping ${kept.system}`,
      );
      nextSystem = kept.system;
    }
    const next: SystemRecord = {
      ...kept,
      ...(said.chip !== undefined ? { chip: said.chip } : {}),
      ...(said.automaticStartup !== undefined ? { automaticStartup: said.automaticStartup } : {}),
      ...(nextSystem !== undefined ? { system: nextSystem } : {}),
    };
    if (
      kept?.system === next.system &&
      kept?.chip === next.chip &&
      kept?.automaticStartup === next.automaticStartup
    )
      return false;
    this.systems.set(deviceId, next);
    try {
      this.save();
    } catch (error) {
      this.onProblem(`could not keep what a device is: ${(error as Error).message}`);
    }
    return true;
  }

  /** A device taken off the list: what it said goes too, unless the file cannot be read. */
  forget(deviceId: string): void {
    if (this.systems.delete(deviceId) && !this.unreadable) this.save();
  }

  /**
   * An Android phone is saved as `ios` in `systems.json`, which an older build reads strictly, and named in
   * `android.json` beside it (`ANDROID_FILE`). Only an id `systems.json` keeps as `ios` is read as `android`, so a
   * stop between the two writes leaves every phone a phone and never makes a computer or an iPhone one.
   */
  private save(): void {
    const android = [...this.systems]
      .filter(([, record]) => record.system === "android")
      .map(([id]) => id);
    if (!this.androidUnreadable && (android.length || existsSync(join(this.dir, ANDROID_FILE))))
      this.writeFile(ANDROID_FILE, { version: 1, devices: android });
    this.writeFile(SYSTEMS_FILE, {
      version: 1,
      devices: Object.fromEntries(
        [...this.systems].map(([id, record]) => [
          id,
          record.system === "android" ? { ...record, system: "ios" } : record,
        ]),
      ),
    });
  }
}

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FAREWELL_FILE, farewellFileSchema } from "./pairingRecords";

const FAREWELL_TELLS = 3;
const FAREWELL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The computers removed while out of reach that have yet to hear it
 * (docs/devices.md, "Remove"), by key pin: when, and how often refused
 * since, kept in `removed.json` beside the list. `DevicePairing` builds it
 * and is still the one writer of the devices folder: it hands its own write
 * in, as it does for `PairingHostTrust`.
 */
export class PairingFarewells {
  private farewells = new Map<string, { at: number; told: number }>();

  constructor(
    private readonly dir: string,
    private readonly now: () => number,
    private readonly writeFile: (file: string, value: unknown) => void,
    private readonly onProblem: (text: string) => void,
  ) {}

  load(): void {
    try {
      const path = join(this.dir, FAREWELL_FILE);
      if (existsSync(path))
        this.farewells = new Map(
          farewellFileSchema
            .parse(JSON.parse(readFileSync(path, "utf8")))
            .removed.map(({ keyPin, at, told }) => [keyPin, { at, told }]),
        );
    } catch {
      this.onProblem("Which removed computers have yet to hear it cannot be read.");
    }
  }

  /** A computer removed out of reach hears it the next time it dials. */
  keep(keyPin: string): void {
    this.farewells.set(keyPin, { at: this.now(), told: 0 });
    this.save();
  }

  /** It heard it was removed in its answer to a link; true when one waited to hear it. */
  heard(keyPin: string): boolean {
    if (!this.farewells.delete(keyPin)) return false;
    this.save();
    return true;
  }

  /** Refused, it hears it was removed; told enough, it is forgotten, and then this is true. */
  refused(keyPin: string): boolean {
    const farewell = this.farewells.get(keyPin);
    if (!farewell) return false;
    farewell.told += 1;
    if (farewell.told >= FAREWELL_TELLS) this.farewells.delete(keyPin);
    this.save();
    return !this.farewells.has(keyPin);
  }

  /** Whether a computer removed while out of reach has yet to hear it, within its time. */
  awaiting(): boolean {
    const now = this.now();
    for (const [pin, farewell] of this.farewells)
      if (farewell.at + FAREWELL_MS <= now) this.farewells.delete(pin);
    return this.farewells.size > 0;
  }

  private save(): void {
    this.writeFile(FAREWELL_FILE, {
      version: 1,
      removed: [...this.farewells].map(([keyPin, farewell]) => ({ keyPin, ...farewell })),
    });
  }
}

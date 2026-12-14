import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AbilityChoice,
  type AbilityRefusal,
  abilitiesOf,
  abilityChange,
  type DeviceAbilities,
  type DeviceAbility,
  GRANT_BOTH,
  joinedChoice,
  kindHasControl,
  kindHasWork,
  kindWithin,
  narrowedKind,
  readChoice,
} from "@shared/deviceAbilities";
import type { DeviceKind } from "@shared/devices";
import type { RemoteKind } from "@shared/remoteAccess";
import { namedToKeepCopy } from "../standby/named";
import { ABILITIES_FILE, type AbilityRecord, abilitiesFileSchema } from "./pairingRecords";

/**
 * What the captain allows each device on the list (docs/devices.md, "What a
 * computer can do"), kept in `abilities.json` beside the list: for each
 * device whose switches were ever changed, its true kind and both switches.
 * `DevicePairing` owns this and stays the one writer of the devices folder:
 * it hands its own write in, as it does for `PairingNames`.
 *
 * The list keeps the narrower kind (`narrowedKind`), so an older app, or this
 * one with the file lost, never admits a controller the switches refuse.
 * Reading back restores the true kind only where the list's kind is within
 * it (`kindWithin`); a list another app wrote over keeps its own kind.
 */
export class PairingAbilities {
  private records = new Map<string, AbilityRecord>();
  /** That could not be read this run: it is never written over, and nothing turns. */
  private unreadableFile = false;
  /** `restore` read a device narrower than the file keeps, which `settle` writes back. */
  private unsettled = false;

  constructor(
    private readonly dir: string,
    private readonly write: (file: string, value: unknown) => void,
    private readonly problem: (text: string) => void,
  ) {}

  /** Reads the file; one that cannot be read leaves every device at its saved, narrower kind. */
  load(): void {
    const path = join(this.dir, ABILITIES_FILE);
    if (!existsSync(path)) return;
    try {
      const read = abilitiesFileSchema.parse(JSON.parse(readFileSync(path, "utf8")));
      this.records = new Map(Object.entries(read.devices));
    } catch {
      this.unreadableFile = true;
      // i18n-exempt: a log line, never shown
      this.problem(
        "What each computer may do cannot be read; each keeps the narrower kind the list holds.",
      );
    }
  }

  unreadable(): boolean {
    return this.unreadableFile;
  }

  /**
   * One device as the list read it, with its true kind and its switches:
   * the record's kind where the list's kind is within it, and never a switch
   * on that the list's kind lacks.
   */
  restore(id: string, saved: DeviceKind): { kind: DeviceKind; choice: AbilityChoice } {
    const record = this.records.get(id);
    if (!record || !kindWithin(saved, record.kind))
      return { kind: saved, choice: readChoice(saved, undefined) };
    const choice = readChoice(record.kind, record);
    // The list keeps a narrower kind than the record's switches allow only
    // when a write was cut short or an older app narrowed it; it wins.
    if (saved === narrowedKind(record.kind, choice)) return { kind: record.kind, choice };
    const narrower = readChoice(saved, choice);
    this.records.set(id, { ...record, ...narrower });
    this.unsettled = true;
    return { kind: record.kind, choice: narrower };
  }

  /** Writes back the switches `restore` read narrower than the file kept, once the list is read. */
  settle(): void {
    if (!this.unsettled || this.unreadableFile) return;
    this.unsettled = false;
    this.save(this.records);
  }

  /** The switches the record keeps for a device: on for every part it has, with no record. */
  choice(id: string, kind: DeviceKind): AbilityChoice {
    return readChoice(kind, this.records.get(id));
  }

  /** The kind the list writes for a device of true kind `kind`. */
  savedKind(id: string, kind: DeviceKind): DeviceKind {
    return narrowedKind(kind, this.choice(id, kind));
  }

  /** The entries as the list writes them: each with its narrower saved kind. */
  narrowed<E extends { id: string; kind: DeviceKind }>(entries: E[]): E[] {
    return entries.map((entry) => {
      const kind = this.savedKind(entry.id, entry.kind);
      return kind === entry.kind ? entry : { ...entry, kind };
    });
  }

  /**
   * The entries the list read, each with its true kind (`restore`), and
   * whether the list kept a kind wider than its switches allow, from a write
   * cut short, so it is written narrower again.
   */
  restoreAll<E extends { id: string; kind: DeviceKind }>(
    entries: E[],
  ): { entries: E[]; wider: boolean } {
    let wider = false;
    const restored = entries.map((entry) => {
      const { kind } = this.restore(entry.id, entry.kind);
      if (this.savedKind(entry.id, kind) !== entry.kind) wider = true;
      return kind === entry.kind ? entry : { ...entry, kind };
    });
    return { entries: restored, wider };
  }

  /** Both switches as a row shows them. */
  shown(
    id: string,
    device: { kind: DeviceKind; phone: boolean; onThisMac?: boolean | undefined },
    allows?: (kind: RemoteKind) => boolean,
  ): DeviceAbilities {
    const record = this.records.get(id);
    return abilitiesOf(
      { ...device, ...(record?.ownFirstMate ? { ownFirstMate: true } : {}) },
      this.choice(id, device.kind),
      allows,
    );
  }

  change(
    id: string,
    kind: DeviceKind,
    ability: DeviceAbility,
    on: boolean,
  ): "changed" | "unchanged" | AbilityRefusal {
    const choice = this.choice(id, kind);
    const refused = abilityChange(kind, choice, ability, on, namedToKeepCopy(this.dir, id));
    if (refused) return refused;
    if (choice[ability] === on) return "unchanged";
    this.keep(id, kind, { ...choice, [ability]: on });
    return "changed";
  }

  /**
   * Keeps a device's switches, or a mark it joined to control only beside a
   * first mate of its own. Throws while the file cannot be read.
   */
  keep(id: string, kind: DeviceKind, choice: AbilityChoice, ownFirstMate = false): void {
    if (this.unreadableFile) throw new Error("What each computer may do cannot be read.");
    const kept = this.records.get(id);
    const next = new Map(this.records);
    next.set(id, {
      kind,
      control: choice.control,
      work: choice.work,
      ...(ownFirstMate || kept?.ownFirstMate ? { ownFirstMate: true } : {}),
    });
    this.save(next);
  }

  /**
   * What a join through a link with the add form's `grant` lists, and the
   * switches to keep before the list; undefined when the form turned off every
   * part of the kind, which is not what the link was made for. A join never
   * grants more than its form allowed: with this file unreadable the narrower
   * kind is listed as the true one, and adding it again widens it.
   */
  joining(
    kind: DeviceKind,
    grant: AbilityChoice | undefined,
  ): { kind: DeviceKind; keep?: AbilityChoice } | undefined {
    const choice = joinedChoice(kind, grant ?? GRANT_BOTH);
    if (!choice) return undefined;
    if (choice.control === kindHasControl(kind) && choice.work === kindHasWork(kind))
      return { kind };
    return this.unreadableFile ? { kind: narrowedKind(kind, choice) } : { kind, keep: choice };
  }

  /** Drops a removed device's record. */
  forget(id: string): void {
    if (this.unreadableFile || !this.records.has(id)) return;
    const next = new Map(this.records);
    next.delete(id);
    this.save(next);
  }

  private save(next: Map<string, AbilityRecord>): void {
    this.write(ABILITIES_FILE, { version: 1, devices: Object.fromEntries(next) });
    this.records = next;
  }
}

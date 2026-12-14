import type {
  CustodyRead,
  CustodyRemove,
  CustodySetup,
  CustodySlot,
  CustodyWrite,
  KeyringPassword,
  KeyringPasswordAnswer,
  SecretCustody,
} from "../../src/core/secrets/custody";

/**
 * A disposable stand-in for platform custody (docs/secrets.md, "Native
 * custody"): slots held in this process's memory, with switches for the
 * states a real Keychain or Secret Service reports. A fixture only - the
 * native adapters' own probes prove the platform stores.
 */
export type DisposableCustody = SecretCustody & {
  state: "open" | "locked" | "unavailable";
  /**
   * What a Linux store lacks, as its silent reading answers it: with no
   * keyring the store reads empty and refuses a first write; with no store
   * it refuses both.
   */
  lacks: CustodySetup | undefined;
  slots: Map<CustodySlot, Buffer>;
  writes: CustodySlot[];
};

export function disposableCustody(): DisposableCustody {
  const custody: DisposableCustody = {
    state: "open",
    lacks: undefined,
    slots: new Map(),
    writes: [],
    async read(slot): Promise<CustodyRead> {
      if (custody.lacks === "no-store") return { kind: "unavailable" };
      if (custody.state !== "open") return { kind: custody.state };
      const bytes = custody.slots.get(slot);
      return bytes ? { kind: "value", bytes: Buffer.from(bytes) } : { kind: "absent" };
    },
    async write(slot, bytes): Promise<CustodyWrite> {
      if (custody.lacks) return "unavailable";
      if (custody.state !== "open") return custody.state;
      custody.slots.set(slot, Buffer.from(bytes));
      custody.writes.push(slot);
      return "stored";
    },
    async setup() {
      return custody.lacks;
    },
    async remove(slot): Promise<CustodyRemove> {
      if (custody.state !== "open") return custody.state;
      return custody.slots.delete(slot) ? "removed" : "absent";
    },
  };
  return custody;
}

/**
 * A stand-in for GNOME Keyring's own password methods over a disposable
 * custody (docs/secrets.md, "From a window on another computer"): the
 * keyring's password opens a locked custody, `create` makes a missing
 * keyring with the password typed, and `gnome` false stands for any other
 * store. `sent` keeps each password buffer it was given, so a test can see
 * the caller zeroed it. The native probe proves the real store.
 */
export type StandInKeyring = KeyringPassword & {
  password: string;
  gnome: boolean;
  sent: Buffer[];
};

export function standInKeyring(custody: DisposableCustody, password: string): StandInKeyring {
  const keyring: StandInKeyring = {
    password,
    gnome: true,
    sent: [],
    async offered() {
      return keyring.gnome && custody.lacks !== "no-store";
    },
    async open(typed, create): Promise<KeyringPasswordAnswer> {
      keyring.sent.push(typed);
      if (!(await keyring.offered())) return "unavailable";
      if (create !== (custody.lacks === "no-keyring")) return "changed";
      if (create) {
        keyring.password = typed.toString("utf8");
        custody.lacks = undefined;
        custody.state = "open";
        return "unlocked";
      }
      if (typed.toString("utf8") === keyring.password) custody.state = "open";
      return custody.state === "open" ? "unlocked" : "still-locked";
    },
  };
  return keyring;
}

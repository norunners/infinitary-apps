import { describe, expect, it } from "vitest";
import type { CustodyRead, CustodySlot, SecretCustody } from "../../core/secrets/custody";
import type { UserDataChoice } from "../userDataDir";
import type { KeychainFile, KeychainLockState } from "./keychainProcess";
import {
  type DarwinSecretsHost,
  darwinUnlock,
  type HostSecrets,
  interactiveUnlock,
  type NativeSecretsPlatforms,
  nativeSecrets,
  SECRETS_CUSTODY_NAMES,
} from "./nativeSecrets";

// Intent: INF-1659, the captain's "Turn it on" - the person's own app builds
// protected Secrets on macOS and Linux with the platform's native custody, and
// INF-4260's "Add Secrets on Windows first" - on Windows too,
// each flavor under its own custody name so a development run never reads the
// release's root, and a run on a throwaway or chosen folder opens no native
// store (docs/secrets.md, "Native custody").

/** Records which platform composed custody for which name; never a native store. */
function platforms() {
  const composed: string[] = [];
  const hosts: DarwinSecretsHost[] = [];
  const compose =
    (platform: string) =>
    (name: string, host?: DarwinSecretsHost): HostSecrets => {
      composed.push(`${platform}:${name}`);
      if (host) hosts.push(host);
      return { custody: { read: async () => ({ kind: "absent" }), write: async () => "stored" } };
    };
  const stand: NativeSecretsPlatforms = {
    darwin: compose("darwin"),
    linux: (name) => compose("linux")(name),
    win32: (name) => compose("win32")(name),
  };
  return { stand, composed, hosts };
}

/** A keychain file no test opens: composing custody must never touch it. */
const noFile: KeychainFile = {
  status: async () => "unknown",
  unlock: async () => ({ kind: "failed", message: "not opened" }),
};

const own = (flavor: "release" | "dev"): UserDataChoice => ({
  kind: "flavor",
  flavor,
  dir: `/data/${flavor}`,
});

describe("nativeSecrets", () => {
  it("composes the platform's custody for the person's own folder, one name per flavor", () => {
    const { stand, composed, hosts } = platforms();
    for (const platform of ["darwin", "linux", "win32"] as const)
      for (const flavor of ["release", "dev"] as const)
        expect(
          nativeSecrets({ platform, choice: own(flavor), keychainFile: noFile }, stand),
        ).toBeDefined();
    expect(composed).toEqual([
      `darwin:${SECRETS_CUSTODY_NAMES.release}`,
      `darwin:${SECRETS_CUSTODY_NAMES.dev}`,
      `linux:${SECRETS_CUSTODY_NAMES.release}`,
      `linux:${SECRETS_CUSTODY_NAMES.dev}`,
      `win32:${SECRETS_CUSTODY_NAMES.release}`,
      `win32:${SECRETS_CUSTODY_NAMES.dev}`,
    ]);
    expect(SECRETS_CUSTODY_NAMES.dev).not.toBe(SECRETS_CUSTODY_NAMES.release);
    // Installed apps keep their root under this name: renaming it would leave
    // every kept secret's sealed file beside no root.
    expect(SECRETS_CUSTODY_NAMES.release).toBe("Infinitary Secrets");
    // The Mac's custody opens the account's own login keychain, not one a caller names.
    expect(hosts).toEqual([{ keychainFile: noFile }, { keychainFile: noFile }]);
  });

  // Intent: INF-10221's review: Linux custody asks the session's screen at each
  // Unlock and ask card, so the reading itself, not one value, reaches it.
  it("hands Linux custody the desktop session's screen reading", () => {
    const { stand } = platforms();
    const seen: (() => Promise<boolean>)[] = [];
    const screen = async () => false;
    nativeSecrets(
      { platform: "linux", choice: own("release"), keychainFile: noFile, screen },
      {
        ...stand,
        linux: (name, host) => {
          seen.push(host.screen);
          return stand.linux(name, host);
        },
      },
    );
    expect(seen).toEqual([screen]);
  });

  it("opens no native store for an isolated or chosen folder, or off macOS, Linux and Windows", () => {
    const { stand, composed } = platforms();
    const elsewhere: UserDataChoice[] = [{ kind: "isolated", dir: "/scratch" }, { kind: "switch" }];
    for (const platform of ["darwin", "linux", "win32"] as const)
      for (const choice of elsewhere)
        expect(nativeSecrets({ platform, choice, keychainFile: noFile }, stand)).toBe(undefined);
    expect(
      nativeSecrets({ platform: "freebsd", choice: own("release"), keychainFile: noFile }, stand),
    ).toBe(undefined);
    expect(composed).toEqual([]);
  });
});

// Intent: INF-7345 - after a release signed by another team, the Keychain's
// default Allow hands an item's value once and keeps no trust, so Save read
// locked again after an Unlock that answered yes. Unlock answers yes only when
// Secrets' own silent reads then work.
describe("interactiveUnlock", () => {
  // The Secrets custody's own two slots; `post-quantum` is the standby lock's.
  type Answers = Record<Exclude<CustodySlot, "post-quantum">, CustodyRead["kind"]>;
  function custody(answers: Answers) {
    const reads: CustodySlot[] = [];
    const handed: Buffer[] = [];
    const store: SecretCustody = {
      read: async (slot) => {
        reads.push(slot);
        const answer = slot === "post-quantum" ? "absent" : answers[slot];
        if (answer !== "value") return { kind: answer } as CustodyRead;
        const bytes = Buffer.from([7, 7, 7]);
        handed.push(bytes);
        return { kind: "value", bytes };
      },
      write: async () => "stored",
    };
    return { store, reads, handed };
  }
  const both = (kind: CustodyRead["kind"]): Answers => ({ root: kind, "authority-head": kind });
  const unlock = (interactive: Answers, silent: Answers) =>
    interactiveUnlock(custody(interactive).store, custody(silent).store)();

  it("asks for both slots, so a rules item still untrusted keeps Secrets locked", async () => {
    const trusted = custody({ root: "value", "authority-head": "locked" });
    const silent = custody(both("value"));
    expect(await interactiveUnlock(trusted.store, silent.store)()).toBe(false);
    expect(trusted.reads).toEqual(["root", "authority-head"]);
    expect(trusted.handed.every((bytes) => bytes.every((byte) => byte === 0))).toBe(true);
  });

  it("is unlocked once every slot answers and then reads silently, present or not", async () => {
    expect(await unlock(both("value"), both("value"))).toBe(true);
    expect(await unlock(both("absent"), both("absent"))).toBe(true);
    expect(await unlock({ root: "unavailable", "authority-head": "absent" }, both("value"))).toBe(
      false,
    );
  });

  it("stays locked when the dialog handed each value once but the silent reads still refuse", async () => {
    const silent = custody(both("locked"));
    expect(await interactiveUnlock(custody(both("value")).store, silent.store)()).toBe(false);
    expect(silent.reads).toEqual(["root", "authority-head"]);
    // Always Allow on one dialog only: the other item still refuses a silent read.
    expect(await unlock(both("value"), { root: "value", "authority-head": "locked" })).toBe(false);
  });
});

// Intent: INF-3869's review of INF-1659, the captain's choice and the review's
// second round - the app's own process touched the store silently first, so
// only a fresh Keychain process may show macOS's unlock dialog
// (docs/architecture.md, "The latch"), and it unlocks the custody's own file
// by its path, never whichever store a search finds; the in-process read after
// it only re-trusts the app with an item.
describe("darwinUnlock", () => {
  const custodyPath = "/Users/someone/Library/Keychains/login.keychain-db";
  /** A keychain file whose lock reads as given, recording each child it would start. */
  function file(state: KeychainLockState, unlock: "unlocked" | "failed" = "unlocked") {
    const order: string[] = [];
    const paths: string[] = [];
    const stand: KeychainFile = {
      status: async (path) => {
        order.push("status");
        paths.push(path);
        return state;
      },
      unlock: async (path) => {
        order.push("unlock");
        paths.push(path);
        return unlock === "unlocked" ? { kind: "unlocked" } : { kind: "failed", message: "no" };
      },
    };
    const reads = (answer: boolean) => async () => {
      order.push("reads");
      return answer;
    };
    return { stand, order, paths, reads };
  }

  it("unlocks the custody's own file in a child first, then lets the in-process reads decide", async () => {
    const locked = file("locked");
    expect(await darwinUnlock(custodyPath, locked.stand, locked.reads(true))()).toBe(true);
    expect(locked.order).toEqual(["status", "unlock", "reads"]);
    expect(locked.paths).toEqual([custodyPath, custodyPath]);
    // A lock the silent child could not read still gets the dialog.
    const unread = file("unknown");
    await darwinUnlock(custodyPath, unread.stand, unread.reads(true))();
    expect(unread.order).toEqual(["status", "unlock", "reads"]);
    // A file that unlocked but an item that still trusts another app stays locked.
    const untrusted = file("locked");
    expect(await darwinUnlock(custodyPath, untrusted.stand, untrusted.reads(false))()).toBe(false);
    // The child's own failure is not the reading: the person may have unlocked it elsewhere.
    const refused = file("locked", "failed");
    expect(await darwinUnlock(custodyPath, refused.stand, refused.reads(true))()).toBe(true);
  });

  it("asks for no unlock dialog when the file is already open or missing", async () => {
    for (const state of ["unlocked", "absent"] as const) {
      const quiet = file(state);
      expect(await darwinUnlock(custodyPath, quiet.stand, quiet.reads(true))()).toBe(true);
      expect(quiet.order).toEqual(["status", "reads"]);
    }
  });
});

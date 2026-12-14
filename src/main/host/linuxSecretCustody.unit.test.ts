import { describe, expect, it, vi } from "vitest";
import type { CustodySlot } from "../../core/secrets/custody";
import {
  createLinuxSecretCustody,
  KEYRING_PROMPT_LIMIT_MS,
  LibsecretFailure,
  type LibsecretService,
  libsecretFromService,
} from "./linuxSecretCustody";

// Intent: INF-1109's explicit instruction: a lookup never unlocks, and only an
// explicit request may unlock. This fake models Secret Service's locked paths,
// separate GetSecret and Unlock calls, and an item locking between those calls.
// It is not native-service or human-confirmation proof.
const STORE = "infinitary-probe";
const COLLECTION = "/org/freedesktop/secrets/collection/login";
const ROOT = Buffer.alloc(32, 5);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

type Item = { store: string; slot: CustodySlot; value: Buffer; locked: boolean };
function fixture() {
  const items = new Map<string, Item>();
  let collectionLocked = false;
  let collectionExists = true;
  let acceptUnlock = true;
  let presence: "running" | "startable" | "absent" = "running";
  // GNOME Keyring's own password for the login keyring, and whether the store answering is GNOME Keyring.
  let keyringPassword = "invented-login-password";
  let gnome = true;
  // The store's new-keyring prompt: answered with a password, dismissed, or
  // never answered, as KWallet leaves a cancelled new-wallet prompt.
  let prompt: "accept" | "dismiss" | "never" = "dismiss";
  const add = (slot: CustodySlot, value = ROOT, store = STORE) => {
    const path = `${COLLECTION}/${items.size + 1}`;
    items.set(path, {
      store,
      slot,
      value: Buffer.from(value.toString("base64")),
      locked: collectionLocked,
    });
    return path;
  };
  const service = {
    search: vi.fn(async (store: string, slot: CustodySlot) => {
      const selected = [...items].filter(([, item]) => item.store === store && item.slot === slot);
      return {
        unlocked: selected.filter(([, item]) => !item.locked).map(([path]) => path),
        locked: selected.filter(([, item]) => item.locked).map(([path]) => path),
      };
    }),
    // Chromium's own key items stand here under the store "safe-storage:<application>".
    searchSafeStorage: vi.fn(async (application: string) => {
      const selected = [...items].filter(
        ([, item]) => item.store === `safe-storage:${application}`,
      );
      return {
        unlocked: selected.filter(([, item]) => !item.locked).map(([path]) => path),
        locked: selected.filter(([, item]) => item.locked).map(([path]) => path),
      };
    }),
    read: vi.fn(async (path: string) => {
      const item = items.get(path);
      if (item?.locked) throw new LibsecretFailure(true);
      return item ? Buffer.from(item.value) : undefined;
    }),
    replace: vi.fn(async (path: string, password: Buffer) => {
      const item = items.get(path);
      if (!item) throw new LibsecretFailure(false);
      if (item.locked) throw new LibsecretFailure(true);
      item.value = Buffer.from(password);
    }),
    collection: vi.fn(async () =>
      collectionExists ? { path: COLLECTION, locked: collectionLocked } : undefined,
    ),
    create: vi.fn(
      async (
        _collection: string,
        store: string,
        slot: CustodySlot,
        _label: string,
        password: Buffer,
      ) => {
        if (collectionLocked) throw new LibsecretFailure(true);
        items.set(`${COLLECTION}/${items.size + 1}`, {
          store,
          slot,
          value: Buffer.from(password),
          locked: false,
        });
        return true;
      },
    ),
    delete: vi.fn(async (path: string) => {
      const item = items.get(path);
      if (item?.locked) throw new LibsecretFailure(true);
      return items.delete(path);
    }),
    presence: vi.fn(async () => presence),
    createDefault: vi.fn(async (abort: AbortSignal) => {
      if (presence === "absent") throw new LibsecretFailure(false);
      // KWallet's cancelled new-wallet prompt never answers: the call
      // settles only when Unlock aborts it.
      if (prompt === "never")
        await new Promise((_, reject) =>
          abort.addEventListener("abort", () => reject(new LibsecretFailure(false))),
        );
      if (prompt === "accept") {
        collectionExists = true;
        collectionLocked = false;
      }
    }),
    gnomeKeyring: vi.fn(async () => gnome && presence !== "absent"),
    unlockWithPassword: vi.fn(async (collection: string, password: Buffer) => {
      if (password.toString() !== keyringPassword) throw new LibsecretFailure(false);
      if (collection !== COLLECTION) return;
      collectionLocked = false;
      for (const item of items.values()) item.locked = false;
    }),
    createWithPassword: vi.fn(async (_label: string, password: Buffer) => {
      keyringPassword = password.toString();
      collectionExists = true;
      collectionLocked = false;
      return COLLECTION;
    }),
    setDefault: vi.fn(async () => {}),
    unlock: vi.fn(async (paths: string[]) => {
      if (!acceptUnlock) return;
      if (paths.includes(COLLECTION)) collectionLocked = false;
      for (const [path, item] of items)
        if (paths.includes(COLLECTION) || paths.includes(path)) item.locked = false;
    }),
  } satisfies LibsecretService;
  const api = libsecretFromService(service);
  const custody = createLinuxSecretCustody(api, { store: STORE });
  return {
    api,
    service,
    custody,
    items,
    add,
    lock() {
      collectionLocked = true;
      for (const item of items.values()) item.locked = true;
    },
    noCollection() {
      collectionExists = false;
    },
    rejectUnlock() {
      acceptUnlock = false;
    },
    noStore() {
      presence = "absent";
      collectionExists = false;
    },
    answerPrompt() {
      prompt = "accept";
    },
    neverAnswerPrompt() {
      prompt = "never";
    },
    notGnomeKeyring() {
      gnome = false;
    },
  };
}

describe("noninteractive Linux custody", () => {
  // Intent: Reset Infinitary clears its Secrets items, or Secrets would open
  // as tampered beside the fresh folder (docs/reset.md, "Outside the folder").
  it("removes only its own store's slot, and leaves a locked item for the person", async () => {
    const f = fixture();
    f.add("root");
    f.add("root", ROOT, "Another store");
    expect(await f.custody.remove?.("root")).toBe("removed");
    expect([...f.items.values()].map((item) => item.store)).toEqual(["Another store"]);
    expect(await f.custody.remove?.("root")).toBe("absent");
    f.add("authority-head");
    f.lock();
    expect(await f.custody.remove?.("authority-head")).toBe("locked");
    expect(f.service.unlock).not.toHaveBeenCalled();
  });

  it("removes only the app's own window key, and leaves a locked one", async () => {
    const f = fixture();
    f.add("root", ROOT, "safe-storage:infinitary");
    f.add("root", ROOT, "safe-storage:another-app");
    expect(await f.api.removeSafeStorage("infinitary")).toBe("removed");
    expect([...f.items.values()].map((item) => item.store)).toEqual(["safe-storage:another-app"]);
    expect(await f.api.removeSafeStorage("infinitary")).toBe("absent");
    f.add("root", ROOT, "safe-storage:infinitary");
    f.lock();
    expect(await f.api.removeSafeStorage("infinitary")).toEqual({ kind: "error", locked: true });
    expect(f.service.unlock).not.toHaveBeenCalled();
  });

  it("reports a locked item without reading its value, unlocking or creating anything", async () => {
    const f = fixture();
    f.add("root");
    f.lock();
    expect(await f.custody.read("root")).toEqual({ kind: "locked" });
    expect(await f.custody.write("root", ROOT)).toBe("locked");
    expect(f.service.read).not.toHaveBeenCalled();
    expect(f.service.replace).not.toHaveBeenCalled();
    expect(f.service.create).not.toHaveBeenCalled();
    expect(f.service.unlock).not.toHaveBeenCalled();
    expect([...f.items.values()][0]?.locked).toBe(true);
  });

  it("opens only after an explicit unlock and then reads the same root", async () => {
    const f = fixture();
    const root = f.add("root");
    const head = f.add("authority-head", Buffer.from('{"revision":1}'));
    f.lock();
    expect(await f.custody.read("root")).toEqual({ kind: "locked" });
    expect(await f.custody.unlock()).toBe(true);
    expect(f.service.unlock).toHaveBeenCalledExactlyOnceWith([root, head]);
    expect(await f.custody.read("root")).toEqual({ kind: "value", bytes: ROOT });
    expect(f.service.create).not.toHaveBeenCalled();
  });

  it("keeps a refused unlock locked and never reports it as success", async () => {
    const f = fixture();
    f.add("root");
    f.lock();
    f.rejectUnlock();
    expect(await f.custody.unlock()).toBe(false);
    expect(await f.custody.read("root")).toEqual({ kind: "locked" });
    expect(f.service.read).not.toHaveBeenCalled();
  });

  it("refuses a first write to a locked collection until explicit unlock", async () => {
    const f = fixture();
    f.lock();
    expect(await f.custody.write("root", ROOT)).toBe("locked");
    expect(f.service.unlock).not.toHaveBeenCalled();
    expect(f.items.size).toBe(0);
    expect(await f.custody.unlock()).toBe(true);
    expect(f.service.unlock).toHaveBeenCalledExactlyOnceWith([COLLECTION]);
    expect(await f.custody.write("root", ROOT)).toBe("stored");
    expect(await f.custody.read("root")).toEqual({ kind: "value", bytes: ROOT });
  });

  it("reports a lock between search and value reading without attempting unlock", async () => {
    const f = fixture();
    f.add("root");
    const read = f.service.read.getMockImplementation();
    f.service.read.mockImplementationOnce(async (path) => {
      f.lock();
      return read?.(path);
    });
    expect(await f.custody.read("root")).toEqual({ kind: "locked" });
    expect(f.service.unlock).not.toHaveBeenCalled();
  });

  it("rechecks a missing GetSecrets result because the service omits newly locked items", async () => {
    const f = fixture();
    f.add("root");
    f.service.read.mockImplementationOnce(async () => {
      f.lock();
      return undefined;
    });
    expect(await f.custody.read("root")).toEqual({ kind: "locked" });
    expect(f.service.unlock).not.toHaveBeenCalled();
  });

  it("does not report an existing but unreadable item as absent", async () => {
    const f = fixture();
    f.add("root");
    f.service.read.mockResolvedValueOnce(undefined);
    expect(await f.custody.read("root")).toEqual({ kind: "unavailable" });
    expect(f.service.unlock).not.toHaveBeenCalled();
  });

  it("rechecks the collection when creation cannot finish without a prompt", async () => {
    const f = fixture();
    f.service.create.mockImplementationOnce(async () => {
      f.lock();
      return false;
    });
    expect(await f.custody.write("root", ROOT)).toBe("locked");
    expect(f.service.unlock).not.toHaveBeenCalled();
    expect(f.items.size).toBe(0);
  });

  it("reports a lock racing replacement without changing the stored value", async () => {
    const f = fixture();
    const path = f.add("root");
    const replace = f.service.replace.getMockImplementation();
    f.service.replace.mockImplementationOnce(async (item, bytes) => {
      f.lock();
      await replace?.(item, bytes);
    });
    expect(await f.custody.write("root", Buffer.alloc(32, 9))).toBe("locked");
    expect(f.items.get(path)?.value).toEqual(Buffer.from(ROOT.toString("base64")));
    expect(f.service.unlock).not.toHaveBeenCalled();
  });

  it("replaces the existing item rather than copying it into another default collection", async () => {
    const f = fixture();
    const path = f.add("root");
    f.service.collection.mockResolvedValue({
      path: "/org/freedesktop/secrets/collection/other",
      locked: true,
    });
    const next = Buffer.alloc(32, 7);
    expect(await f.custody.write("root", next)).toBe("stored");
    expect(await f.custody.read("root")).toEqual({ kind: "value", bytes: next });
    expect([...f.items.keys()]).toEqual([path]);
    expect(f.service.collection).not.toHaveBeenCalled();
    expect(f.service.create).not.toHaveBeenCalled();
    expect(f.service.unlock).not.toHaveBeenCalled();
  });

  it("does not treat another flavor's items as this store or create a missing collection", async () => {
    const f = fixture();
    f.add("root", ROOT, "infinitary-dev-probe");
    f.noCollection();
    expect(await f.custody.read("root")).toEqual({ kind: "absent" });
    expect(await f.custody.write("root", ROOT)).toBe("unavailable");
    expect(await f.custody.unlock()).toBe(false);
    expect(f.service.create).not.toHaveBeenCalled();
    expect(f.service.unlock).not.toHaveBeenCalled();
    expect(f.items.size).toBe(1);
  });

  it("does not choose between conflicting native custody items", async () => {
    const f = fixture();
    f.add("root");
    f.add("root", Buffer.alloc(32, 7));
    expect(await f.custody.read("root")).toEqual({ kind: "unavailable" });
    expect(await f.custody.write("root", ROOT)).toBe("unavailable");
    expect(f.service.read).not.toHaveBeenCalled();
    expect(f.service.replace).not.toHaveBeenCalled();
  });

  // INF-1109 recovery cannot discard staged files on a lost D-Bus write reply.
  it.each(["create", "replace"] as const)(
    "does not turn a lost native write reply during %s into a definite refusal",
    async (operation) => {
      const f = fixture();
      if (operation === "replace") f.add("root");
      f.service[operation].mockRejectedValueOnce(new LibsecretFailure(false));
      await expect(f.custody.write("root", ROOT)).rejects.toThrow("write outcome is unknown");
      expect(f.service[operation]).toHaveBeenCalledTimes(1);
      expect(f.service.unlock).not.toHaveBeenCalled();
    },
  );

  it("refuses a failed lookup before sending any native write", async () => {
    const f = fixture();
    f.service.search.mockRejectedValueOnce(new LibsecretFailure(false));
    expect(await f.custody.write("root", ROOT)).toBe("unavailable");
    expect(f.service.replace).not.toHaveBeenCalled();
    expect(f.service.create).not.toHaveBeenCalled();
  });

  it("retains a pending native write's buffer until it finishes, then clears it", async () => {
    const f = fixture();
    const entered = deferred<Buffer>();
    const finish = deferred<void>();
    const create = f.service.create.getMockImplementation();
    f.service.create.mockImplementationOnce(async (...args) => {
      entered.resolve(args[4]);
      await finish.promise;
      return (await create?.(...args)) ?? false;
    });
    const write = f.custody.write("root", ROOT);
    const password = await entered.promise;
    expect(password.toString()).toBe(ROOT.toString("base64"));
    finish.resolve(undefined);
    expect(await write).toBe("stored");
    expect(password.every((byte) => byte === 0)).toBe(true);
    expect(await f.custody.read("root")).toEqual({ kind: "value", bytes: ROOT });
  });

  it("clears the native read copy without clearing the store's value", async () => {
    const f = fixture();
    const path = f.add("root");
    expect(await f.custody.read("root")).toEqual({ kind: "value", bytes: ROOT });
    const copy = await f.service.read.mock.results[0]?.value;
    expect(copy?.every((byte: number) => byte === 0)).toBe(true);
    expect(f.items.get(path)?.value).toEqual(Buffer.from(ROOT.toString("base64")));
  });
});

// Intent: issue #179, INF-7921's approved plan: on Linux a store with no
// default keyring, or no store at all, is read before anyone types a value,
// with no prompt; only the person's Unlock gesture makes the keyring, through
// the store's own prompt. The fake models the bus facts and the prompt's two
// answers; the lab run proves the real store.
describe("a Linux store that lacks what a first key needs", () => {
  it("reads a store with no default keyring as no-keyring, prompting nothing", async () => {
    const f = fixture();
    f.noCollection();
    expect(await f.custody.setup?.()).toBe("no-keyring");
    expect(f.service.createDefault).not.toHaveBeenCalled();
    expect(f.service.unlock).not.toHaveBeenCalled();
  });

  it("reads a session with no Secret Service as no-store, and Unlock asks for no prompt there", async () => {
    const f = fixture();
    f.noStore();
    expect(await f.custody.setup?.()).toBe("no-store");
    expect(await f.custody.unlock()).toBe(false);
    expect(f.service.createDefault).not.toHaveBeenCalled();
  });

  it("reads an existing keyring as nothing missing, locked or not", async () => {
    const f = fixture();
    expect(await f.custody.setup?.()).toBeUndefined();
    f.lock();
    expect(await f.custody.setup?.()).toBeUndefined();
  });

  it("leaves the keyring missing when the person dismisses the store's prompt", async () => {
    const f = fixture();
    f.noCollection();
    expect(await f.custody.unlock()).toBe(false);
    expect(f.service.createDefault).toHaveBeenCalledTimes(1);
    expect(await f.custody.setup?.()).toBe("no-keyring");
    expect(await f.custody.write("root", ROOT)).toBe("unavailable");
  });

  // Intent: KWallet's cancelled new-wallet prompt never answers, and the
  // captain's choice that it never blocks a new window: Unlock stops waiting
  // at the limit and says the keyring is still missing, holds no read
  // meanwhile, and a press after the limit opens a fresh prompt.
  it("stops waiting on a prompt the store never answers at the limit, and opens a fresh one after", async () => {
    vi.useFakeTimers();
    try {
      const f = fixture();
      f.noCollection();
      f.neverAnswerPrompt();
      let answered: boolean | undefined;
      void f.custody.unlock().then((value) => {
        answered = value;
      });
      await vi.advanceTimersByTimeAsync(0);
      const abort = f.service.createDefault.mock.calls[0]?.[0];
      expect(abort?.aborted).toBe(false);
      expect(await f.custody.setup?.()).toBe("no-keyring");
      expect(await f.custody.read("root")).toEqual({ kind: "absent" });
      await vi.advanceTimersByTimeAsync(KEYRING_PROMPT_LIMIT_MS - 1);
      expect(answered).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(abort?.aborted).toBe(true);
      expect(answered).toBe(false);
      void f.custody.unlock();
      await vi.advanceTimersByTimeAsync(0);
      expect(f.service.createDefault).toHaveBeenCalledTimes(2);
      expect(f.service.createDefault.mock.calls[1]?.[0].aborted).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  // Intent: review of the keyring step: two presses at once (two cards, or a
  // card and Settings) open one prompt, and both read the keyring it made.
  it("shares one prompt between Unlocks pressed while it is open", async () => {
    const f = fixture();
    f.noCollection();
    f.answerPrompt();
    // The person is still typing the new password when the second press comes.
    let typed = () => {};
    const typing = new Promise<void>((resolve) => {
      typed = resolve;
    });
    const answer = f.service.createDefault.getMockImplementation();
    f.service.createDefault.mockImplementationOnce(async (abort) => {
      await typing;
      await answer?.(abort);
    });
    const first = f.custody.unlock();
    await vi.waitFor(() => expect(f.service.createDefault).toHaveBeenCalledTimes(1));
    const second = f.custody.unlock();
    // The second press has read the store, still with no keyring.
    await vi.waitFor(() => expect(f.service.collection).toHaveBeenCalledTimes(2));
    typed();
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(f.service.createDefault).toHaveBeenCalledTimes(1);
  });

  // Intent: review of the keyring step: a store whose root key was kept but
  // whose rules check was not, with its default keyring gone, reads
  // no-keyring, and Set up keyring then runs the prompt.
  it("prompts for a half-written store whose default keyring is gone", async () => {
    const f = fixture();
    f.add("root");
    f.noCollection();
    expect(await f.custody.setup?.()).toBe("no-keyring");
    await f.custody.unlock();
    expect(f.service.createDefault).toHaveBeenCalledTimes(1);
  });

  it("makes the keyring when the person answers the prompt, and then keeps the first key", async () => {
    const f = fixture();
    f.noCollection();
    f.answerPrompt();
    expect(await f.custody.unlock()).toBe(true);
    expect(await f.custody.setup?.()).toBeUndefined();
    expect(await f.custody.write("root", ROOT)).toBe("stored");
    expect(await f.custody.read("root")).toEqual({ kind: "value", bytes: ROOT });
  });
});

// Intent: the approved plan for a first mate's computer with no screen (part
// 4, keyring-from-window): a GNOME Keyring opens, or makes its login keyring,
// with the password typed in a window on another computer, through the
// store's own password methods and never a prompt; the lock state read after
// is the answer, so a wrong password says so; any other store is unchanged.
describe("a GNOME Keyring opened with its password", () => {
  const PASSWORD = "invented-login-password";

  it("unlocks a locked keyring with its password, opening no prompt, and reads the same root", async () => {
    const f = fixture();
    f.add("root");
    f.add("authority-head");
    f.lock();
    expect(await f.custody.keyringPassword.offered()).toBe(true);
    expect(await f.custody.keyringPassword.open(Buffer.from(PASSWORD), false)).toBe("unlocked");
    expect(await f.custody.read("root")).toEqual({ kind: "value", bytes: ROOT });
    expect(f.service.unlockWithPassword).toHaveBeenCalledWith(COLLECTION, Buffer.from(PASSWORD));
    expect(f.service.unlock).not.toHaveBeenCalled();
    expect(f.service.createDefault).not.toHaveBeenCalled();
  });

  it("keeps the keyring locked on a wrong password and answers still-locked", async () => {
    const f = fixture();
    f.add("root");
    f.lock();
    expect(await f.custody.keyringPassword.open(Buffer.from("not-the-password"), false)).toBe(
      "still-locked",
    );
    expect(await f.custody.read("root")).toEqual({ kind: "locked" });
  });

  it("makes the login keyring as the default one where the store has none, and it keeps the first key", async () => {
    const f = fixture();
    f.noCollection();
    expect(await f.custody.keyringPassword.open(Buffer.from("chosen-new-password"), true)).toBe(
      "unlocked",
    );
    expect(f.service.createWithPassword).toHaveBeenCalledWith(
      "login",
      Buffer.from("chosen-new-password"),
    );
    expect(f.service.createDefault).not.toHaveBeenCalled();
    expect(await f.custody.setup?.()).toBeUndefined();
    expect(await f.custody.write("root", ROOT)).toBe("stored");
    f.lock();
    expect(await f.custody.keyringPassword.open(Buffer.from("chosen-new-password"), false)).toBe(
      "unlocked",
    );
    expect(await f.custody.read("root")).toEqual({ kind: "value", bytes: ROOT });
  });

  it("answers changed when the store no longer needs what the password was typed for", async () => {
    const f = fixture();
    expect(await f.custody.keyringPassword.open(Buffer.from(PASSWORD), true)).toBe("changed");
    expect(f.service.createWithPassword).not.toHaveBeenCalled();
    f.noCollection();
    expect(await f.custody.keyringPassword.open(Buffer.from(PASSWORD), false)).toBe("changed");
    expect(f.service.unlockWithPassword).not.toHaveBeenCalled();
  });

  it("offers nothing and opens nothing where the store is not GNOME Keyring or there is none", async () => {
    const other = fixture();
    other.add("root");
    other.lock();
    other.notGnomeKeyring();
    expect(await other.custody.keyringPassword.offered()).toBe(false);
    expect(await other.custody.keyringPassword.open(Buffer.from(PASSWORD), false)).toBe(
      "unavailable",
    );
    expect(other.service.unlockWithPassword).not.toHaveBeenCalled();
    expect(await other.custody.read("root")).toEqual({ kind: "locked" });
    const none = fixture();
    none.noStore();
    expect(await none.custody.keyringPassword.offered()).toBe(false);
    expect(await none.custody.keyringPassword.open(Buffer.from(PASSWORD), true)).toBe(
      "unavailable",
    );
    expect(none.service.createWithPassword).not.toHaveBeenCalled();
  });
});

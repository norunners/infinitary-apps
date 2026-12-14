import koffi from "koffi";
import type {
  CustodyRead,
  CustodyRemove,
  CustodySetup,
  CustodySlot,
  CustodyWrite,
  KeyringPassword,
  KeyringPasswordAnswer,
  SecretCustody,
} from "../../core/secrets/custody";

/**
 * Linux Secret Service custody. The protocol requires no app-specific access
 * control: the GNOME Keyring backend used by our proof lets another same-user
 * program read these items while unlocked and bypass app approval. Other
 * providers may add prompts; this is no portable app-bound guarantee.
 * Ordinary reads/writes never request an unlock or run a returned prompt.
 * Potentially blocking native calls use Koffi's worker pool, not the main thread.
 * Nothing falls back to a file, another backend or another collection.
 */
// i18n-exempt: a C type name koffi reads
const C_STRING = "const char *";
// i18n-exempt: Chromium's own Secret Service schema name for its key
const CHROMIUM_KEY_SCHEMA = "chrome_libsecret_os_crypt_password_v2";
// i18n-exempt: Chromium's own attribute name for its key
const CHROMIUM_KEY_ATTRIBUTE = "application";
// i18n-exempt: the Secret Service's well-known bus name
const SECRET_BUS_NAME = "org.freedesktop.secrets";
// i18n-exempt: GNOME Keyring's own bus name, which its daemon holds beside the Secret Service's
const GNOME_KEYRING_BUS_NAME = "org.gnome.keyring";
// i18n-exempt: the Secret Service's object path and interface, and GNOME Keyring's own password interface on it
const SERVICE_PATH = "/org/freedesktop/secrets";
const SERVICE_INTERFACE = "org.freedesktop.Secret.Service";
const KEYRING_PASSWORD_INTERFACE = "org.gnome.keyring.InternalUnsupportedGuiltRiddenInterface";
// i18n-exempt: the bus's own name, path and interface, which answer who owns or can start a name
const BUS = "org.freedesktop.DBus";
const BUS_PATH = "/org/freedesktop/DBus";
/**
 * The keyring Unlock makes when the store has no default one. GNOME Keyring
 * takes a keyring's id from its label, case kept, and its login module
 * unlocks only the id "login" with the login password, so this one opens at
 * each login when the person chooses that password.
 */
// i18n-exempt: a keyring's name, which GNOME Keyring's login unlock matches
const DEFAULT_KEYRING_LABEL = "login";

export type LibsecretAnswer =
  | { kind: "value"; bytes: Buffer }
  | { kind: "absent" }
  | { kind: "stored" }
  | { kind: "error"; locked: boolean };

export type LibsecretApi = {
  lookup(store: string, slot: CustodySlot): Promise<LibsecretAnswer>;
  store(
    store: string,
    slot: CustodySlot,
    label: string,
    password: Buffer,
  ): Promise<LibsecretAnswer>;
  /**
   * Only the person's explicit Unlock request reaches this method. Where the
   * store has no default keyring it makes one through the store's own prompt.
   */
  unlock(store: string): Promise<boolean>;
  /** What the store lacks to keep a first key, read without a prompt. */
  setup(): Promise<CustodySetup | undefined>;
  /** Whether the store is GNOME Keyring, whose own password methods open a keyring without a prompt. */
  passwordOffered(): Promise<boolean>;
  /** Opens or makes the keyring with a typed password (`KeyringPassword.open`); never a prompt. */
  openWithPassword(
    store: string,
    password: Buffer,
    create: boolean,
  ): Promise<KeyringPasswordAnswer>;
  /** Deletes every item of the slot; only a reset asks it (docs/reset.md). */
  remove(store: string, slot: CustodySlot): Promise<"removed" | "absent" | LibsecretAnswer>;
  /**
   * Deletes the key Chromium keeps for the app's saved window data, found by
   * the app's name; only a reset asks it (docs/reset.md).
   */
  removeSafeStorage(application: string): Promise<"removed" | "absent" | LibsecretAnswer>;
};

/** The low-level service operations: none but unlock may invoke Secret Service Unlock/Prompt. */
export type LibsecretService = {
  search(store: string, slot: CustodySlot): Promise<{ unlocked: string[]; locked: string[] }>;
  /** Chromium's own safe-storage key items for the application name. */
  searchSafeStorage(application: string): Promise<{ unlocked: string[]; locked: string[] }>;
  read(path: string): Promise<Buffer | undefined>;
  replace(path: string, password: Buffer): Promise<void>;
  collection(): Promise<{ path: string; locked: boolean } | undefined>;
  /**
   * Whether the session bus has a Secret Service: running now, startable on
   * demand, or absent (no session bus counts as absent). Bus facts only; it
   * starts nothing.
   */
  presence(): Promise<"running" | "startable" | "absent">;
  /**
   * Makes the default keyring; the store runs its own password prompt. Only
   * unlock asks it. An abort settles it at once and cancels the request,
   * whether or not the store ever answers the cancel.
   */
  createDefault(abort: AbortSignal): Promise<void>;
  create(
    collection: string,
    store: string,
    slot: CustodySlot,
    label: string,
    password: Buffer,
  ): Promise<boolean>;
  unlock(paths: string[]): Promise<void>;
  /**
   * Whether one connection owns both the Secret Service's name and GNOME
   * Keyring's own: the bus's facts, never a reply's words. False where
   * either has no owner.
   */
  gnomeKeyring(): Promise<boolean>;
  /** GNOME Keyring's UnlockWithMasterPassword; rejects when the store refuses the password. */
  unlockWithPassword(collection: string, password: Buffer): Promise<void>;
  /** GNOME Keyring's CreateWithMasterPassword; answers the new keyring's path. */
  createWithPassword(label: string, password: Buffer): Promise<string>;
  /** Names the keyring the store's `default` alias. */
  setDefault(collection: string): Promise<void>;
  /** Deletes the item; false when the provider asked for a prompt, which is never run. */
  delete(path: string): Promise<boolean>;
};

/** Classified native failure, never a library message that might contain private data. */
export class LibsecretFailure extends Error {
  readonly locked: boolean;

  constructor(locked: boolean) {
    super(locked ? "The secret store is locked." : "The secret store is unavailable.");
    this.locked = locked;
  }
}

export type LinuxCustodyOptions = { store: string };
export type LinuxSecretCustody = SecretCustody & {
  unlock(): Promise<boolean>;
  remove(slot: CustodySlot): Promise<CustodyRemove>;
  keyringPassword: KeyringPassword;
};

const LABEL: Record<CustodySlot, string> = {
  root: "Infinitary Secrets root key",
  "authority-head": "Infinitary Secrets rules check",
  "post-quantum": "Infinitary Standby Secrets post-quantum lock",
};
const SLOTS: readonly CustodySlot[] = ["root", "authority-head"];

export function createLinuxSecretCustody(
  api: LibsecretApi | undefined,
  options: LinuxCustodyOptions,
): LinuxSecretCustody {
  return {
    async read(slot): Promise<CustodyRead> {
      if (!api) return { kind: "unavailable" };
      try {
        const answer = await api.lookup(options.store, slot);
        if (answer.kind === "value") {
          try {
            return { kind: "value", bytes: Buffer.from(answer.bytes.toString("ascii"), "base64") };
          } finally {
            answer.bytes.fill(0);
          }
        }
        if (answer.kind === "absent") return { kind: "absent" };
        return { kind: answer.kind === "error" && answer.locked ? "locked" : "unavailable" };
      } catch {
        return { kind: "unavailable" };
      }
    },
    async write(slot, bytes): Promise<CustodyWrite> {
      if (!api) return "unavailable";
      const password = Buffer.from(bytes.toString("base64"), "ascii");
      try {
        const answer = await api.store(options.store, slot, LABEL[slot], password);
        if (answer.kind === "stored") return "stored";
        return answer.kind === "error" && answer.locked ? "locked" : "unavailable";
      } catch {
        throw new Error("The native Secrets write outcome is unknown.");
      } finally {
        password.fill(0);
      }
    },
    async unlock() {
      try {
        return (await api?.unlock(options.store)) ?? false;
      } catch {
        return false;
      }
    },
    async setup() {
      try {
        return await api?.setup();
      } catch {
        return undefined;
      }
    },
    keyringPassword: {
      async offered() {
        try {
          return (await api?.passwordOffered()) ?? false;
        } catch {
          return false;
        }
      },
      async open(password, create) {
        try {
          return (await api?.openWithPassword(options.store, password, create)) ?? "unavailable";
        } catch {
          return "unavailable";
        }
      },
    },
    async remove(slot): Promise<CustodyRemove> {
      if (!api) return "unavailable";
      try {
        const answer = await api.remove(options.store, slot);
        if (answer === "removed" || answer === "absent") return answer;
        return answer.kind === "error" && answer.locked ? "locked" : "unavailable";
      } catch {
        return "unavailable";
      }
    },
  };
}

/** Shared with fake-store tests; task, renderer and saved data never supply this capability. */
export function libsecretFromService(service: LibsecretService): LibsecretApi {
  const failure = (error: unknown): LibsecretAnswer => ({
    kind: "error",
    locked: error instanceof LibsecretFailure && error.locked,
  });
  // Serialize operations over the service session without blocking the event loop.
  let tail: Promise<unknown> = Promise.resolve();
  let prompting: Promise<void> | undefined;
  const run = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = tail.then(operation);
    tail = next.catch(() => {});
    return next;
  };
  const removeFound = async (
    found: Promise<{ unlocked: string[]; locked: string[] }>,
  ): Promise<"removed" | "absent" | LibsecretAnswer> => {
    try {
      const { unlocked, locked } = await found;
      if (locked.length) return { kind: "error", locked: true };
      if (unlocked.length === 0) return "absent";
      for (const path of unlocked)
        if (!(await service.delete(path))) return { kind: "error", locked: false };
      return "removed";
    } catch (error) {
      return failure(error);
    }
  };
  return {
    lookup: (store, slot) =>
      run(async () => {
        try {
          const found = await service.search(store, slot);
          if (found.locked.length) return { kind: "error", locked: true };
          if (found.unlocked.length === 0) return { kind: "absent" };
          // A custody slot is one item; conflicting native records identify no unique root/head.
          if (found.unlocked.length !== 1) return { kind: "error", locked: false };
          const bytes = await service.read(found.unlocked[0] as string);
          if (bytes) return { kind: "value", bytes };
          // GetSecrets omits locked items rather than raising IsLocked. A racing
          // lock must not masquerade as an absent root that may be initialized.
          const current = await service.search(store, slot);
          if (current.locked.length) return { kind: "error", locked: true };
          return current.unlocked.length === 0
            ? { kind: "absent" }
            : { kind: "error", locked: false };
        } catch (error) {
          return failure(error);
        }
      }),
    store: (store, slot, label, password) =>
      run(async () => {
        let attempted = false;
        try {
          const found = await service.search(store, slot);
          if (found.locked.length) return { kind: "error", locked: true };
          if (found.unlocked.length > 1) return { kind: "error", locked: false };
          if (found.unlocked.length === 1) {
            attempted = true;
            await service.replace(found.unlocked[0] as string, password);
            return { kind: "stored" };
          }
          const collection = await service.collection();
          if (!collection) return { kind: "error", locked: false };
          if (collection.locked) return { kind: "error", locked: true };
          attempted = true;
          if (await service.create(collection.path, store, slot, label, password))
            return { kind: "stored" };
          const current = await service.collection();
          return { kind: "error", locked: current?.path === collection.path && current.locked };
        } catch (error) {
          if (attempted && !(error instanceof LibsecretFailure && error.locked))
            throw new Error("The native Secrets write outcome is unknown.");
          return failure(error);
        }
      }),
    remove: (store, slot) => run(() => removeFound(service.search(store, slot))),
    removeSafeStorage: (application) =>
      run(() => removeFound(service.searchSafeStorage(application))),
    setup: () =>
      run(async () => {
        try {
          if ((await service.presence()) === "absent") return "no-store";
          // Reading the alias may start a store the bus can start, which prompts for nothing.
          return (await service.collection()) ? undefined : "no-keyring";
        } catch {
          // A store that could not start or answer: only a bus with none says no store.
          return (await service.presence().catch(() => undefined)) === "absent"
            ? "no-store"
            : undefined;
        }
      }),
    unlock: async (store) => {
      const lacking = await run(async () => {
        try {
          if ((await service.presence()) === "absent") return "no-store";
          // The same rule as the reading after the prompt: a slot with no item
          // needs the default keyring.
          let needsCollection = false;
          for (const slot of SLOTS) {
            const found = await service.search(store, slot);
            if (!found.locked.length && !found.unlocked.length) needsCollection = true;
          }
          if (!needsCollection) return undefined;
          return (await service.collection()) ? undefined : "no-keyring";
        } catch {
          return "no-store";
        }
      });
      if (lacking === "no-store") return false;
      // The person's own gesture: the store's prompt asks them for the new
      // keyring's password, and a dismissed prompt leaves no keyring. It runs
      // outside the queue, so a prompt the store never answers (KWallet's
      // cancelled new-wallet wizard) holds no later read until its limit.
      // Unlocks pressed while it is open share it rather than opening a
      // second prompt; one pressed after the limit opens a fresh one.
      if (lacking === "no-keyring") {
        prompting ??= promptWithin(service).finally(() => {
          prompting = undefined;
        });
        await prompting;
      }
      return run(async () => {
        try {
          const paths = new Set<string>();
          let needsCollection = false;
          for (const slot of SLOTS) {
            const found = await service.search(store, slot);
            for (const path of found.locked) paths.add(path);
            if (!found.locked.length && !found.unlocked.length) needsCollection = true;
          }
          const collection = needsCollection ? await service.collection() : undefined;
          if (needsCollection && !collection) return false;
          if (collection?.locked) paths.add(collection.path);
          if (paths.size) await service.unlock([...paths]);
          for (const slot of SLOTS) {
            if ((await service.search(store, slot)).locked.length) return false;
          }
          if (!needsCollection) return true;
          const current = await service.collection();
          return current !== undefined && !current.locked;
        } catch {
          return false;
        }
      });
    },
    passwordOffered: () =>
      run(async () => {
        try {
          if ((await service.presence()) === "absent") return false;
          // Reading the alias starts a store the bus can start, so its names have an owner.
          await service.collection();
          return await service.gnomeKeyring();
        } catch {
          return false;
        }
      }),
    openWithPassword: (store, password, create) =>
      run(async (): Promise<KeyringPasswordAnswer> => {
        try {
          if ((await service.presence()) === "absent") return "unavailable";
          const collection = await service.collection();
          if (!(await service.gnomeKeyring())) return "unavailable";
          if (create) {
            if (collection) return "changed";
            const made = await service.createWithPassword(DEFAULT_KEYRING_LABEL, password);
            if ((await service.collection())?.path !== made) await service.setDefault(made);
            const current = await service.collection();
            return current?.path === made && !current.locked ? "unlocked" : "unavailable";
          }
          // The keyrings Unlock opens: each one holding a locked custody item,
          // and the default one where a slot has no item yet and needs it.
          const keyrings = new Set<string>();
          let needsCollection = false;
          for (const slot of SLOTS) {
            const found = await service.search(store, slot);
            for (const item of found.locked) keyrings.add(item.slice(0, item.lastIndexOf("/")));
            if (!found.locked.length && !found.unlocked.length) needsCollection = true;
          }
          if (needsCollection && !collection) return "changed";
          if (needsCollection && collection?.locked) keyrings.add(collection.path);
          for (const keyring of keyrings) {
            try {
              await service.unlockWithPassword(keyring, password);
            } catch {
              // A refused password leaves the keyring locked; the reading below says so.
            }
          }
          for (const slot of SLOTS)
            if ((await service.search(store, slot)).locked.length) return "still-locked";
          if (!needsCollection) return "unlocked";
          const current = await service.collection();
          if (!current) return "changed";
          return current.locked ? "still-locked" : "unlocked";
        } catch {
          return "unavailable";
        }
      }),
  };
}

/**
 * How long the store's new-keyring prompt may stay open before Unlock cancels
 * it and reads the store again: a person answers in well under this, and
 * KWallet never answers a cancelled new-wallet prompt.
 */
export const KEYRING_PROMPT_LIMIT_MS = 3 * 60_000;

async function promptWithin(service: LibsecretService): Promise<void> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), KEYRING_PROMPT_LIMIT_MS);
  try {
    await service.createDefault(abort.signal);
  } catch {
    // A dismissed or cancelled prompt leaves no keyring; the reading after says so.
  } finally {
    clearTimeout(timer);
  }
}

/** Koffi dispatches this call on a native worker; no synchronous store call is made here. */
export function secretNativeCall(
  fn: { async: (...args: unknown[]) => unknown },
  ...args: unknown[]
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    try {
      fn.async(...args, (error: unknown, value: unknown) => {
        if (error) reject(new LibsecretFailure(false));
        else resolve(value);
      });
    } catch {
      reject(new LibsecretFailure(false));
    }
  });
}

let bound: LibsecretApi | undefined;

/** No session bus, missing native library or selected file backend means unavailable. */
export function loadLibsecretApi(env: NodeJS.ProcessEnv = process.env): LibsecretApi | undefined {
  if (env.SECRET_BACKEND !== undefined && env.SECRET_BACKEND !== "service") return undefined;
  if (env.SECRET_FILE_TEST_PATH !== undefined || env.SECRET_FILE_TEST_PASSWORD !== undefined)
    return undefined;
  try {
    bound ??= libsecretFromService(bindLibsecret());
    return bound;
  } catch {
    return undefined;
  }
}

const isNull = (pointer: unknown) => pointer == null || pointer === 0n || pointer === 0;

function bindLibsecret(): LibsecretService {
  const secret = koffi.load("libsecret-1.so.0");
  const glib = koffi.load("libglib-2.0.so.0");
  const gio = koffi.load("libgio-2.0.so.0");
  const objects = koffi.load("libgobject-2.0.so.0");
  const GError = koffi.struct("InfinitarySecretsGError", {
    domain: "uint32",
    code: "int",
    message: "void *",
  });
  const outPointer = koffi.out(koffi.pointer("void *"));
  const serviceType = secret.func("uintptr_t secret_service_get_type(void)")();
  const openService = secret.func("secret_service_open_sync", "void *", [
    "uintptr_t",
    "const char *",
    "int",
    "void *",
    outPointer,
  ]);
  const ensureSession = secret.func("secret_service_ensure_session_sync", "int", [
    "void *",
    "void *",
    outPointer,
  ]);
  const search = secret.func("secret_service_search_for_dbus_paths_sync", "int", [
    "void *",
    "void *",
    "void *",
    "void *",
    outPointer,
    outPointer,
    outPointer,
  ]);
  const read = secret.func("secret_service_get_secret_for_dbus_path_sync", "void *", [
    "void *",
    "const char *",
    "void *",
    outPointer,
  ]);
  const alias = secret.func("secret_service_read_alias_dbus_path_sync", "void *", [
    "void *",
    "const char *",
    "void *",
    outPointer,
  ]);
  const unlock = secret.func("secret_service_unlock_dbus_paths_sync", "int", [
    "void *",
    "const char **",
    "void *",
    outPointer,
    outPointer,
  ]);
  const schemaNew = secret.func("secret_schema_new", "void *", ["const char *", "int", "..."]);
  const attributesBuild = secret.func("secret_attributes_build", "void *", ["void *", "..."]);
  const valueNew = secret.func("secret_value_new", "void *", ["void *", "long", "const char *"]);
  const valueGet = secret.func("secret_value_get", "void *", [
    "void *",
    koffi.out(koffi.pointer("size_t")),
  ]);
  const valueUnref = secret.func("secret_value_unref", "void", ["void *"]);
  const encode = secret.func("secret_service_encode_dbus_secret", "void *", ["void *", "void *"]);
  const errorQuark = secret.func("secret_error_get_quark", "uint32", []);
  const remoteError = gio.func("g_dbus_error_get_remote_error", "void *", ["void *"]);
  const errorFree = glib.func("g_error_free", "void", ["void *"]);
  const free = glib.func("g_free", "void", ["void *"]);
  const strvLength = glib.func("g_strv_length", "uint32", ["void *"]);
  const strvFree = glib.func("g_strfreev", "void", ["void *"]);
  const hashUnref = glib.func("g_hash_table_unref", "void", ["void *"]);
  const unref = objects.func("g_object_unref", "void", ["void *"]);
  const cancellableNew = gio.func("g_cancellable_new", "void *", []);
  const cancellableCancel = gio.func("g_cancellable_cancel", "void", ["void *"]);
  const connection = gio.func("g_dbus_proxy_get_connection", "void *", ["void *"]);
  const name = gio.func("g_dbus_proxy_get_name", "const char *", ["void *"]);
  const call = gio.func("g_dbus_connection_call_sync", "void *", [
    "void *",
    "const char *",
    "const char *",
    "const char *",
    "const char *",
    "void *",
    "void *",
    "int",
    "int",
    "void *",
    outPointer,
  ]);
  const typeNew = glib.func("g_variant_type_new", "void *", ["const char *"]);
  const typeFree = glib.func("g_variant_type_free", "void", ["void *"]);
  const variantUnref = glib.func("g_variant_unref", "void", ["void *"]);
  const variantSink = glib.func("g_variant_ref_sink", "void *", ["void *"]);
  const string = glib.func("g_variant_new_string", "void *", ["const char *"]);
  const objectPath = glib.func("g_variant_new_object_path", "void *", [C_STRING]);
  const boolean = glib.func("g_variant_new_boolean", "void *", ["int"]);
  const variant = glib.func("g_variant_new_variant", "void *", ["void *"]);
  const dictEntry = glib.func("g_variant_new_dict_entry", "void *", ["void *", "void *"]);
  const array = glib.func("g_variant_new_array", "void *", ["void *", "void **", "size_t"]);
  const tuple = glib.func("g_variant_new_tuple", "void *", ["void **", "size_t"]);
  const child = glib.func("g_variant_get_child_value", "void *", ["void *", "size_t"]);
  const unbox = glib.func("g_variant_get_variant", "void *", ["void *"]);
  const getBoolean = glib.func("g_variant_get_boolean", "int", ["void *"]);
  const getString = glib.func("g_variant_get_string", "const char *", ["void *", "void *"]);
  const getStrv = glib.func("g_variant_get_strv", "void *", [
    "void *",
    koffi.out(koffi.pointer("size_t")),
  ]);
  const busAddress = gio.func("g_dbus_address_get_for_bus_sync", "void *", [
    "int",
    "void *",
    outPointer,
  ]);
  const busConnect = gio.func("g_dbus_connection_new_for_address_sync", "void *", [
    C_STRING,
    "int",
    "void *",
    "void *",
    outPointer,
  ]);
  const busClose = gio.func("g_dbus_connection_close_sync", "int", ["void *", "void *", "void *"]);
  // The asynchronous create, not the _sync one on a worker thread: KWallet
  // never answers a cancelled new-wallet prompt, and a _sync call blocked on
  // it would hold a libuv worker the process's exit waits on, so Quit would hang.
  // This call runs on the main thread and completes on the default GLib main
  // context, which Electron's main thread runs; nothing waits on it.
  // i18n-exempt: a C function type, GIO's GAsyncReadyCallback
  const asyncReadyType = "void InfinitarySecretsAsyncReady(void *source, void *result, void *data)";
  const asyncReady = koffi.proto(asyncReadyType);
  const createCollection = secret.func("secret_collection_create", "void", [
    "void *",
    C_STRING,
    C_STRING,
    "int",
    "void *",
    koffi.pointer(asyncReady),
    "void *",
  ]);
  const createCollectionFinish = secret.func("secret_collection_create_finish", "void *", [
    "void *",
    outPointer,
  ]);

  const schemaName = "app.infinitary.Secrets";
  const schema = schemaNew(
    schemaName,
    0,
    "const char *",
    "store",
    "int",
    0,
    "const char *",
    "slot",
    "int",
    0,
    "void *",
    null,
  );
  if (isNull(schema)) throw new LibsecretFailure(false);
  // Chromium's own schema for the key that encrypts a window's saved data
  // (its cookies), kept under the app's name. Searching with it matches the
  // schema name too, so another Chromium app's key is never found.
  const safeStorageSchema = schemaNew(
    CHROMIUM_KEY_SCHEMA,
    0,
    C_STRING,
    CHROMIUM_KEY_ATTRIBUTE,
    "int",
    0,
    "void *",
    null,
  );
  if (isNull(safeStorageSchema)) throw new LibsecretFailure(false);

  const checked = (error: unknown) => {
    if (isNull(error)) return;
    const { domain, code } = koffi.decode(error, GError) as { domain: number; code: number };
    const remote = remoteError(error);
    const locked =
      (domain === errorQuark() && code === 2) ||
      (!isNull(remote) &&
        koffi.decode(remote, "char", -1) === "org.freedesktop.Secret.Error.IsLocked");
    if (!isNull(remote)) free(remote);
    errorFree(error);
    throw new LibsecretFailure(locked);
  };
  const strings = (pointer: unknown): string[] => {
    const length = isNull(pointer) ? 0 : Number(strvLength(pointer));
    return length === 0
      ? []
      : (koffi.decode(pointer, koffi.array("const char *", length)) as string[]);
  };
  const withService = async <T>(operation: (service: unknown) => Promise<T>): Promise<T> => {
    const error: [unknown] = [null];
    // The process-wide default proxy caches a daemon's encrypted session.
    // Our worker calls have no lasting GLib event loop to refresh that cache
    // after a keeper restart, so each operation owns and releases its proxy.
    const service = await secretNativeCall(openService, serviceType, null, 0, null, error);
    checked(error[0]);
    if (isNull(service)) throw new LibsecretFailure(false);
    try {
      return await operation(service);
    } finally {
      unref(service);
    }
  };
  const session = async (service: unknown) => {
    const error: [unknown] = [null];
    const ok = await secretNativeCall(ensureSession, service, null, error);
    checked(error[0]);
    if (!ok) throw new LibsecretFailure(false);
  };
  const dictionary = (entries: [string, unknown][], signature: "{ss}" | "{sv}") => {
    const type = typeNew(signature);
    try {
      return array(
        type,
        entries.map(([key, value]) => dictEntry(string(key), value)),
        entries.length,
      );
    } finally {
      typeFree(type);
    }
  };
  const searchWith = async (service: unknown, which: unknown, attributes: unknown) => {
    const unlocked: [unknown] = [null];
    const locked: [unknown] = [null];
    const error: [unknown] = [null];
    try {
      const ok = await secretNativeCall(
        search,
        service,
        which,
        attributes,
        null,
        unlocked,
        locked,
        error,
      );
      checked(error[0]);
      if (!ok) throw new LibsecretFailure(false);
      return { unlocked: strings(unlocked[0]), locked: strings(locked[0]) };
    } finally {
      hashUnref(attributes);
      if (!isNull(unlocked[0])) strvFree(unlocked[0]);
      if (!isNull(locked[0])) strvFree(locked[0]);
    }
  };
  const rpc = async (
    service: unknown,
    path: string,
    iface: string,
    method: string,
    params: unknown,
    result: string,
  ) => {
    const type = typeNew(result);
    if (!isNull(params)) variantSink(params);
    try {
      const error: [unknown] = [null];
      // -1 is GDBus's own default timeout, not an app-created deadline.
      const answer = await secretNativeCall(
        call,
        connection(service),
        name(service),
        path,
        iface,
        method,
        params,
        type,
        0,
        -1,
        null,
        error,
      );
      checked(error[0]);
      if (isNull(answer)) throw new LibsecretFailure(false);
      return answer;
    } finally {
      typeFree(type);
      if (!isNull(params)) variantUnref(params);
    }
  };

  // GBusType's session bus, and a client connection that says hello to the bus.
  const SESSION_BUS = 2;
  const BUS_CLIENT = 1 | 8;
  /** One question to the session bus itself on a private connection, closed after. */
  const askBus = async <T>(
    method: string,
    params: unknown,
    result: string,
    read: (answer: unknown) => T,
  ): Promise<T | undefined> => {
    const error: [unknown] = [null];
    const address = await secretNativeCall(busAddress, SESSION_BUS, null, error);
    if (!isNull(error[0])) {
      errorFree(error[0]);
      return undefined;
    }
    if (isNull(address)) return undefined;
    let bus: unknown;
    try {
      bus = await secretNativeCall(
        busConnect,
        koffi.decode(address, "char", -1),
        BUS_CLIENT,
        null,
        null,
        error,
      );
    } finally {
      free(address);
    }
    if (!isNull(error[0])) {
      errorFree(error[0]);
      return undefined;
    }
    if (isNull(bus)) return undefined;
    const type = typeNew(result);
    if (!isNull(params)) variantSink(params);
    try {
      const answer = await secretNativeCall(
        call,
        bus,
        BUS,
        BUS_PATH,
        BUS,
        method,
        params,
        type,
        0,
        -1,
        null,
        error,
      );
      checked(error[0]);
      if (isNull(answer)) throw new LibsecretFailure(false);
      try {
        return read(answer);
      } finally {
        variantUnref(answer);
      }
    } finally {
      typeFree(type);
      if (!isNull(params)) variantUnref(params);
      await secretNativeCall(busClose, bus, null, null).catch(() => {});
      unref(bus);
    }
  };

  /** The unique name owning a well-known one; rejects where nothing owns it. */
  const ownerOf = (wellKnown: string) =>
    askBus("GetNameOwner", tuple([string(wellKnown)], 1), "(s)", (answer) => {
      const value = child(answer, 0);
      try {
        return getString(value, null) as string;
      } finally {
        variantUnref(value);
      }
    });
  /** The password in the session's own encoding, as SetSecret and CreateItem send a value. */
  const encodedPassword = (service: unknown, password: Buffer) => {
    const value = valueNew(password, password.length, "text/plain");
    if (isNull(value)) throw new LibsecretFailure(false);
    let encoded: unknown;
    try {
      encoded = encode(service, value);
    } finally {
      valueUnref(value);
    }
    if (isNull(encoded)) throw new LibsecretFailure(false);
    return encoded;
  };

  return {
    gnomeKeyring: async () => {
      const service = await ownerOf(SECRET_BUS_NAME);
      const keyring = await ownerOf(GNOME_KEYRING_BUS_NAME);
      return service !== undefined && service === keyring;
    },
    unlockWithPassword: (collection, password) =>
      withService(async (service) => {
        await session(service);
        const params = tuple([objectPath(collection), encodedPassword(service, password)], 2);
        const answer = await rpc(
          service,
          SERVICE_PATH,
          KEYRING_PASSWORD_INTERFACE,
          // i18n-exempt: a D-Bus method name
          "UnlockWithMasterPassword",
          params,
          "()",
        );
        variantUnref(answer);
      }),
    createWithPassword: (label, password) =>
      withService(async (service) => {
        await session(service);
        const properties = dictionary(
          [["org.freedesktop.Secret.Collection.Label", variant(string(label))]],
          "{sv}",
        );
        const params = tuple([properties, encodedPassword(service, password)], 2);
        const answer = await rpc(
          service,
          SERVICE_PATH,
          KEYRING_PASSWORD_INTERFACE,
          // i18n-exempt: a D-Bus method name
          "CreateWithMasterPassword",
          params,
          "(o)",
        );
        const made = child(answer, 0);
        try {
          return getString(made, null) as string;
        } finally {
          variantUnref(made);
          variantUnref(answer);
        }
      }),
    setDefault: (collection) =>
      withService(async (service) => {
        const params = tuple([string("default"), objectPath(collection)], 2);
        // i18n-exempt: a D-Bus method name
        const answer = await rpc(
          service,
          SERVICE_PATH,
          SERVICE_INTERFACE,
          "SetAlias",
          params,
          "()",
        );
        variantUnref(answer);
      }),
    presence: async () => {
      const owned = await askBus(
        "NameHasOwner",
        tuple([string(SECRET_BUS_NAME)], 1),
        "(b)",
        (answer) => {
          const value = child(answer, 0);
          try {
            return getBoolean(value) !== 0;
          } finally {
            variantUnref(value);
          }
        },
      );
      // No session bus at all: nothing can serve a store.
      if (owned === undefined) return "absent";
      if (owned) return "running";
      const startable = await askBus("ListActivatableNames", null, "(as)", (answer) => {
        const value = child(answer, 0);
        const length = [0];
        const names = getStrv(value, length);
        try {
          const count = Number(length[0]);
          return (
            count > 0 &&
            (koffi.decode(names, koffi.array(C_STRING, count)) as string[]).includes(
              SECRET_BUS_NAME,
            )
          );
        } finally {
          free(names);
          variantUnref(value);
        }
      });
      return startable ? "startable" : "absent";
    },
    createDefault: async (abort) => {
      const error: [unknown] = [null];
      const service = await secretNativeCall(openService, serviceType, null, 0, null, error);
      checked(error[0]);
      if (isNull(service)) throw new LibsecretFailure(false);
      const cancellable = cancellableNew();
      return new Promise<void>((resolve, reject) => {
        let settled = false;
        const settle = (failed: boolean) => {
          if (settled) return;
          settled = true;
          abort.removeEventListener("abort", cancelled);
          if (failed) reject(new LibsecretFailure(false));
          else resolve();
        };
        const cancelled = () => {
          cancellableCancel(cancellable);
          settle(true);
        };
        // Owned until the store answers; a store that never does keeps this
        // one slot, the service and the cancellable, and holds no thread.
        const ready = koffi.register((_source: unknown, result: unknown) => {
          const failure: [unknown] = [null];
          const made = createCollectionFinish(result, failure);
          if (!isNull(made)) unref(made);
          if (!isNull(failure[0])) errorFree(failure[0]);
          // koffi frees a callback's slot only outside its own call.
          setImmediate(() => koffi.unregister(ready));
          unref(cancellable);
          unref(service);
          settle(!isNull(failure[0]));
        }, koffi.pointer(asyncReady));
        abort.addEventListener("abort", cancelled, { once: true });
        try {
          createCollection(service, DEFAULT_KEYRING_LABEL, "default", 0, cancellable, ready, null);
        } catch {
          koffi.unregister(ready);
          unref(cancellable);
          unref(service);
          settle(true);
        }
      });
    },
    search: (store, slot) =>
      withService((service) =>
        searchWith(
          service,
          schema,
          attributesBuild(
            schema,
            "const char *",
            "store",
            "const char *",
            store,
            "const char *",
            "slot",
            "const char *",
            slot,
            "void *",
            null,
          ),
        ),
      ),
    searchSafeStorage: (application) =>
      withService((service) =>
        searchWith(
          service,
          safeStorageSchema,
          attributesBuild(
            safeStorageSchema,
            C_STRING,
            CHROMIUM_KEY_ATTRIBUTE,
            C_STRING,
            application,
            "void *",
            null,
          ),
        ),
      ),
    read: (path) =>
      withService(async (service) => {
        await session(service);
        const error: [unknown] = [null];
        const value = await secretNativeCall(read, service, path, null, error);
        checked(error[0]);
        if (isNull(value)) return undefined;
        try {
          const length = [0];
          const bytes = valueGet(value, length);
          const size = Number(length[0]);
          return size === 0
            ? Buffer.alloc(0)
            : Buffer.from(koffi.decode(bytes, koffi.array("uint8", size)) as number[]);
        } finally {
          valueUnref(value);
        }
      }),
    collection: () =>
      withService(async (service) => {
        const error: [unknown] = [null];
        const named = await secretNativeCall(alias, service, "default", null, error);
        checked(error[0]);
        if (isNull(named)) return undefined;
        let path: string;
        try {
          path = koffi.decode(named, "char", -1) as string;
        } finally {
          free(named);
        }
        if (path === "/") return undefined;
        const params = tuple([string("org.freedesktop.Secret.Collection"), string("Locked")], 2);
        const answer = await rpc(
          service,
          path,
          "org.freedesktop.DBus.Properties",
          "Get",
          params,
          "(v)",
        );
        const boxed = child(answer, 0);
        const value = unbox(boxed);
        try {
          return { path, locked: getBoolean(value) !== 0 };
        } finally {
          variantUnref(value);
          variantUnref(boxed);
          variantUnref(answer);
        }
      }),
    replace: (path, password) =>
      withService(async (service) => {
        await session(service);
        const value = valueNew(password, password.length, "text/plain");
        if (isNull(value)) throw new LibsecretFailure(false);
        let encoded: unknown;
        try {
          encoded = encode(service, value);
        } finally {
          valueUnref(value);
        }
        if (isNull(encoded)) throw new LibsecretFailure(false);
        const params = tuple([encoded], 1);
        const answer = await rpc(
          service,
          path,
          "org.freedesktop.Secret.Item",
          "SetSecret",
          params,
          "()",
        );
        variantUnref(answer);
      }),
    create: (collection, store, slot, label, password) =>
      withService(async (service) => {
        await session(service);
        const attributes = dictionary(
          [
            ["xdg:schema", string(schemaName)],
            ["store", string(store)],
            ["slot", string(slot)],
          ],
          "{ss}",
        );
        const properties = dictionary(
          [
            ["org.freedesktop.Secret.Item.Label", variant(string(label))],
            ["org.freedesktop.Secret.Item.Attributes", variant(attributes)],
          ],
          "{sv}",
        );
        const value = valueNew(password, password.length, "text/plain");
        if (isNull(value)) throw new LibsecretFailure(false);
        let encoded: unknown;
        try {
          encoded = encode(service, value);
        } finally {
          valueUnref(value);
        }
        if (isNull(encoded)) throw new LibsecretFailure(false);
        const params = tuple([properties, encoded, boolean(1)], 3);
        const answer = await rpc(
          service,
          collection,
          "org.freedesktop.Secret.Collection",
          "CreateItem",
          params,
          "(oo)",
        );
        const item = child(answer, 0);
        const prompt = child(answer, 1);
        let created: string;
        let needed: string;
        try {
          created = getString(item, null) as string;
          needed = getString(prompt, null) as string;
        } finally {
          variantUnref(item);
          variantUnref(prompt);
          variantUnref(answer);
        }
        if (needed !== "/") {
          // A provider may ask for a prompt, including after a racing lock. Never run it here.
          const dismissed = await rpc(
            service,
            needed,
            "org.freedesktop.Secret.Prompt",
            "Dismiss",
            null,
            "()",
          );
          variantUnref(dismissed);
          return false;
        }
        return created !== "/";
      }),
    delete: (path) =>
      withService(async (service) => {
        const answer = await rpc(
          service,
          path,
          "org.freedesktop.Secret.Item",
          "Delete",
          null,
          "(o)",
        );
        const prompt = child(answer, 0);
        let needed: string;
        try {
          needed = getString(prompt, null) as string;
        } finally {
          variantUnref(prompt);
          variantUnref(answer);
        }
        if (needed === "/") return true;
        // A provider may ask for a prompt; it is never run here, as with CreateItem.
        const dismissed = await rpc(
          service,
          needed,
          "org.freedesktop.Secret.Prompt",
          // i18n-exempt: a D-Bus method name
          "Dismiss",
          null,
          "()",
        );
        variantUnref(dismissed);
        return false;
      }),
    unlock: (paths) =>
      withService(async (service) => {
        const unlocked: [unknown] = [null];
        const error: [unknown] = [null];
        try {
          await secretNativeCall(unlock, service, [...paths, null], null, unlocked, error);
          checked(error[0]);
        } finally {
          if (!isNull(unlocked[0])) strvFree(unlocked[0]);
        }
      }),
  };
}

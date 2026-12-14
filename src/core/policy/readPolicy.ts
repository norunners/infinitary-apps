import { execFile } from "node:child_process";
import { createPublicKey, type KeyObject } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { userInfo } from "node:os";
import { join, posix, win32 } from "node:path";
import {
  POLICY_ADDRESS_KEY,
  POLICY_ADDRESS_LENGTH_MAX,
  POLICY_HOOK_EVENT_MAX,
  POLICY_HOOK_MATCHER_MAX,
  POLICY_HOOKS_MAX,
  POLICY_KEY_LENGTH_MAX,
  POLICY_KEY_RULES,
  POLICY_LIST_ITEM_LENGTH_MAX,
  POLICY_LIST_ITEMS_MAX,
  POLICY_LOCAL_KEYS,
  POLICY_REFRESH_KEY,
  POLICY_REFRESH_MINUTES_DEFAULT,
  POLICY_REFRESH_MINUTES_MAX,
  POLICY_REFRESH_MINUTES_MIN,
  POLICY_SIGNING_KEYS_KEY,
  POLICY_SIGNING_KEYS_MAX,
  POLICY_UNKNOWN_KEYS_MAX,
  POLICY_UNKNOWN_VALUES_MAX,
  type PolicyHook,
  type PolicyHookGroup,
  type PolicyHooks,
  type PolicyLocks,
  type PolicyRules,
  type PolicySourceKind,
  type PolicySourceOf,
  type PolicyUnknownValue,
  policyHookSchema,
} from "@shared/managedPolicy";
import { z } from "zod";
import { hostEnv } from "../hostEnv";
import { hostPlatform } from "../platform";

/**
 * Where an administrator's policy is read from (docs/managed-policy.md,
 * "Sources"). Every place here is one an administrator controls: nothing
 * under the person's home or the app's data is ever a source, and no place
 * is found through the person's own environment alone, which they can set
 * without an administrator. Since the strictest value wins, any source that
 * is added can only tighten the policy; what an administrator must still do
 * is keep the policy folders read-only for standard users, so no one else
 * can delete a source there.
 */

/** The configuration profile's preference domain on a Mac. */
export const POLICY_DOMAIN = "com.getinfinitary.infinitary";
export const POLICY_FILE = "managed-policy.json";
export const POLICY_DROP_IN = "managed-policy.d";
/** A configuration profile's own keys start with this; they are the profile's, not the policy's. */
// i18n-exempt: a key prefix macOS profiles use, never words shown to a person
const PROFILE_OWN_KEYS = "Payload";
/** The Windows policy key, read under both HKLM and HKCU. */
export const POLICY_REGISTRY_KEY = "SOFTWARE\\Policies\\Infinitary";

/** The Windows hives whose policy key is read: the machine's, then this account's. */
export type PolicyHive = "HKLM" | "HKCU";

export type PolicyPlaces = {
  /** The managed preferences folder a Mac's profiles are written to, with this account's beside it when the account is known. */
  profiles?: { folder: string; user?: string };
  /** The folders holding `managed-policy.json` and its drop-in folder, each read. */
  folders?: readonly string[];
  /** The Windows policy key, under `SOFTWARE\Policies`, and the hives it is read in. */
  registry?: { key: string; hives: readonly PolicyHive[] };
};

/** Windows' own shared app data folder, where it is installed in the usual place. */
const WINDOWS_PROGRAM_DATA = "C:\\ProgramData";

/**
 * This account's name, for its own profile folder on a Mac; unknown where
 * the system has no entry for the account, as in some containers, and then
 * only the machine's profile is read.
 */
function accountName(): string | undefined {
  try {
    return userInfo().username || undefined;
  } catch {
    return undefined;
  }
}

/**
 * The places one computer reads, by its system. A stand-in folder (a
 * journey's, never a packaged app's: `standIns.ts`) replaces every place
 * with folders inside it, so a run never reads this computer's own policy.
 * On Windows the fixed shared folder is always read; one the environment
 * names elsewhere is read beside it, so a changed environment only adds.
 */
export function policyPlacesFor(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  standIn?: string,
): PolicyPlaces {
  if (standIn) {
    const user = platform === "darwin" ? accountName() : undefined;
    return {
      // i18n-exempt: a folder name macOS gives, never words shown to a person
      profiles: { folder: join(standIn, "Managed Preferences"), ...(user ? { user } : {}) },
      folders: [standIn],
    };
  }
  if (platform === "darwin") {
    const user = accountName();
    return {
      profiles: { folder: "/Library/Managed Preferences", ...(user ? { user } : {}) },
      folders: ["/Library/Application Support/Infinitary"],
    };
  }
  if (platform === "win32") {
    const fixed = win32.join(WINDOWS_PROGRAM_DATA, "Infinitary");
    const named = env.ProgramData || env.ALLUSERSPROFILE;
    const folders = [fixed];
    if (named) {
      const folder = win32.join(named, "Infinitary");
      if (folder.toLowerCase() !== fixed.toLowerCase()) folders.push(folder);
    }
    return { folders, registry: { key: POLICY_REGISTRY_KEY, hives: ["HKLM", "HKCU"] } };
  }
  return { folders: [posix.join("/etc", "infinitary")] };
}

/** What the reader asks of the system, so a test can stand in for `reg.exe` alone. */
export type PolicyIo = {
  /** A file's text, or null when nothing is there; any other failure throws. */
  readText: (path: string) => Promise<string | null>;
  /** A folder's entries, or null when there is no folder. */
  list: (folder: string) => Promise<string[] | null>;
  /** Runs a system program and answers its exit code and output. */
  run: (file: string, args: readonly string[]) => Promise<{ code: number; stdout: string }>;
  /** The program that reads a property list: `/usr/bin/plutil`. */
  plutil: string;
  /** `reg.exe` in the system folder. */
  reg: string;
  /** Windows PowerShell in the system folder, which reads the registry where `reg.exe` is blocked. */
  powershell: string;
};

function absent(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/**
 * The environment Windows PowerShell reads the registry in: the host's, less
 * what a standard user could set to change its answer without an
 * administrator - the .NET profiler variables, which load a DLL of their
 * choosing into it, and a module path that would choose where its cmdlets
 * load from, pinned to Windows' own modules folder.
 */
export function powershellEnv(env: NodeJS.ProcessEnv, powershell: string): NodeJS.ProcessEnv {
  const kept: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(env)) {
    const upper = name.toUpperCase();
    if (upper.startsWith("COR_") || upper.startsWith("COMPLUS_") || upper === "PSMODULEPATH")
      continue;
    kept[name] = value;
  }
  // i18n-exempt: a folder name Windows gives, never words shown to a person
  kept.PSModulePath = win32.join(win32.dirname(powershell), "Modules");
  return kept;
}

export function systemPolicyIo(): PolicyIo {
  const env = hostEnv();
  const powershell = windowsProgram(env, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const shellEnv = powershellEnv(env, powershell);
  return {
    readText: async (path) => {
      try {
        return await readFile(path, "utf8");
      } catch (error) {
        if (absent(error)) return null;
        throw error;
      }
    },
    list: async (folder) => {
      try {
        return await readdir(folder);
      } catch (error) {
        if (absent(error)) return null;
        throw error;
      }
    },
    run: (file, args) =>
      new Promise((resolve) => {
        execFile(
          file,
          [...args],
          {
            env: file === powershell ? shellEnv : env,
            timeout: 10_000,
            maxBuffer: 1024 * 1024,
            windowsHide: true,
          },
          (error, stdout) => {
            const code = error ? (typeof error.code === "number" ? error.code : -1) : 0;
            resolve({ code, stdout: String(stdout ?? "") });
          },
        );
      }),
    plutil: "/usr/bin/plutil",
    reg: windowsProgram(env, "System32", "reg.exe"),
    powershell,
  };
}

/** Where Windows is installed in the usual place. */
const WINDOWS_FOLDER = "C:\\Windows";

/**
 * One of Windows' own programs: from its usual place whenever it is there,
 * since the environment that names the system folder is the person's to
 * change, and from the environment's only on a PC with Windows installed
 * elsewhere.
 */
function windowsProgram(env: NodeJS.ProcessEnv, ...path: string[]): string {
  const usual = win32.join(WINDOWS_FOLDER, ...path);
  if (hostPlatform() !== "win32" || existsSync(usual)) return usual;
  return win32.join(env.SystemRoot || env.windir || WINDOWS_FOLDER, ...path);
}

/**
 * A policy address a source on the computer names (docs/managed-policy.md,
 * "A policy address"): where the signed policy is served, the keys that may
 * sign it, as given, and how often it is read again.
 */
export type PolicyAddressConfig = {
  address: string;
  keys: readonly KeyObject[];
  refreshMinutes: number;
};

/** The DER prefix that makes a raw 32-byte Ed25519 public key an SPKI one. */
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/**
 * One pinned signing key, written in base64 as either the raw 32-byte
 * Ed25519 public key or its DER SubjectPublicKeyInfo, as `openssl pkey
 * -pubout -outform DER` prints it; null for anything else.
 */
export function signingKeyOf(text: string): KeyObject | null {
  const trimmed = text.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) return null;
  const bytes = Buffer.from(trimmed, "base64");
  const der =
    bytes.length === 32
      ? Buffer.concat([ED25519_SPKI_PREFIX, bytes])
      : bytes.length === ED25519_SPKI_PREFIX.length + 32
        ? bytes
        : null;
  if (!der) return null;
  try {
    const key = createPublicKey({ key: der, format: "der", type: "spki" });
    return key.asymmetricKeyType === "ed25519" ? key : null;
  } catch {
    return null;
  }
}

/**
 * A source's policy address keys, or "unreadable" when any is not of its
 * form: an https address with no user name or password in it, one to four
 * signing keys, and a refresh of whole minutes from 15 to 1440. An address
 * named without keys is unreadable too, since nothing could verify it.
 */
function addressConfigOf(
  values: Partial<Record<string, unknown>>,
): PolicyAddressConfig | null | "unreadable" {
  const address = values[POLICY_ADDRESS_KEY];
  const keys = values[POLICY_SIGNING_KEYS_KEY];
  const refresh = values[POLICY_REFRESH_KEY];
  if (
    refresh !== undefined &&
    !(
      Number.isInteger(refresh) &&
      (refresh as number) >= POLICY_REFRESH_MINUTES_MIN &&
      (refresh as number) <= POLICY_REFRESH_MINUTES_MAX
    )
  )
    return "unreadable";
  let pinned: KeyObject[] | undefined;
  // An empty list pins no key, as a list left out does: the Windows
  // template's Disabled deletes the address and empties the keys' own
  // subkey, which Group Policy leaves in place, and that must read as no
  // address rather than turn the whole key unreadable. An address beside
  // it still has no key to verify it, so it stays unreadable below.
  if (keys !== undefined && !(Array.isArray(keys) && keys.length === 0)) {
    if (
      !Array.isArray(keys) ||
      keys.length > POLICY_SIGNING_KEYS_MAX ||
      !keys.every((key) => typeof key === "string")
    )
      return "unreadable";
    pinned = [];
    for (const key of keys) {
      const read = signingKeyOf(key);
      if (!read) return "unreadable";
      pinned.push(read);
    }
  }
  if (address === undefined) return null;
  if (typeof address !== "string" || address.length > POLICY_ADDRESS_LENGTH_MAX || !pinned)
    return "unreadable";
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return "unreadable";
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return "unreadable";
  url.hash = "";
  return {
    address: url.href,
    keys: pinned,
    refreshMinutes: (refresh as number | undefined) ?? POLICY_REFRESH_MINUTES_DEFAULT,
  };
}

/** The policy address each source read on this computer names, by the source. */
const namedAddresses = new WeakMap<object, PolicyAddressConfig>();

/** The policy address a source read on this computer names, if any. */
export function addressNamedBy(source: object): PolicyAddressConfig | undefined {
  return namedAddresses.get(source);
}

/**
 * One source's keys from a parsed object, each by its kind in the key
 * table: a switch must be a boolean, a list an array of strings within the
 * caps, a choice a string and a map of locks an object of booleans within
 * the same caps, and any other value makes the whole source unreadable
 * rather than guessed at. A list or map item the key does not know is
 * listed and allows, blocks or locks nothing; a choice the key does not know
 * is listed and counts as its strictest; an unknown key is listed and does
 * nothing. A Mac profile's own `Payload…` keys are the profile's, not the
 * policy's. On a source on the computer (`local`), the policy address keys
 * name an address (`addressNamedBy`); in a policy address's own answer they
 * are unknown keys, so an answer can never name another address or its own
 * keys.
 */
export function sourceOf<T extends PolicyRules = typeof POLICY_KEY_RULES>(
  kind: PolicySourceKind,
  location: string,
  parsed: unknown,
  rules: T = POLICY_KEY_RULES as unknown as T,
  local = true,
): PolicySourceOf<T> {
  const unreadable: PolicySourceOf<T> = {
    kind,
    location,
    state: "unreadable",
    values: {},
    unknownKeys: [],
    unknownValues: [],
  };
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return unreadable;
  const values: Record<
    string,
    boolean | string | string[] | Record<string, string[]> | PolicyLocks | PolicyHooks
  > = {};
  const unknownKeys: string[] = [];
  const unknownValues: PolicyUnknownValue[] = [];
  const localValues: Record<string, unknown> = {};
  /** Lists an item, list name or choice this version does not know; it allows and adds nothing. */
  const unknown = (key: string, value: string): false => {
    if (unknownValues.length < POLICY_UNKNOWN_VALUES_MAX)
      unknownValues.push({
        key: key.slice(0, POLICY_KEY_LENGTH_MAX),
        value: value.slice(0, POLICY_KEY_LENGTH_MAX),
      });
    return false;
  };
  for (const [key, value] of Object.entries(parsed)) {
    if (local && POLICY_LOCAL_KEYS.includes(key)) {
      localValues[key] = value;
      continue;
    }
    const rule = Object.hasOwn(rules, key) ? rules[key] : undefined;
    if (!rule) {
      if (!key.startsWith(PROFILE_OWN_KEYS) && unknownKeys.length < POLICY_UNKNOWN_KEYS_MAX)
        unknownKeys.push(key.slice(0, POLICY_KEY_LENGTH_MAX));
      continue;
    }
    if (rule.kind === "switch") {
      if (typeof value !== "boolean") return unreadable;
      values[key] = value;
      continue;
    }
    if (rule.kind === "hooks") {
      // A Windows value holds the same object as JSON text in a string, as
      // Claude Code's own Windows policy holds its settings.
      const hooks = policyHooksOf(
        typeof value === "string" && (kind === "windows-machine" || kind === "windows-user")
          ? jsonText(value)
          : value,
      );
      if (!hooks) return unreadable;
      values[key] = hooks;
      continue;
    }
    if (rule.kind === "lists") {
      // Named lists: an object (a profile's dictionary, a registry subkey of
      // multi-strings) whose every list is read as any list is.
      if (typeof value !== "object" || value === null || Array.isArray(value)) return unreadable;
      const lists: Record<string, string[]> = {};
      for (const [name, list] of Object.entries(value)) {
        const items = listItems(list);
        if (!items) return unreadable;
        if (!rule.lists.includes(name)) {
          unknown(key, name);
          continue;
        }
        lists[name] = items.filter(
          (item) => rule.item.safeParse(item).success || unknown(key, item),
        );
      }
      values[key] = lists;
      continue;
    }
    if (rule.kind === "choice") {
      if (typeof value !== "string" || value.length > POLICY_LIST_ITEM_LENGTH_MAX)
        return unreadable;
      const choice = value.trim();
      if (rule.choices.includes(choice)) values[key] = choice;
      else {
        unknown(key, choice);
        values[key] = rule.choices[0];
      }
      continue;
    }
    if (rule.kind === "locks") {
      const locks = lockEntries(value);
      if (!locks) return unreadable;
      const known: PolicyLocks = {};
      for (const [item, on] of locks)
        if (rule.item.safeParse(item).success) known[item] = on;
        else unknown(key, item);
      values[key] = known;
      continue;
    }
    if (rule.kind === "records") {
      // Each rule as written: an object, or its JSON text; a Windows string
      // holds the whole list as JSON text, as Chrome's own policies hold one.
      const items = listItems(recordTexts(value));
      if (!items?.every((item) => rule.item.safeParse(item).success)) return unreadable;
      values[key] = items.flatMap((item) => {
        const read = rule.unread?.(item) ?? { item, parts: [] };
        for (const part of read.parts) unknown(key, part);
        return read.item === undefined ? [] : [read.item];
      });
      continue;
    }
    // A list of entries reads each object, or its JSON text, as one text first.
    const entry = "entry" in rule ? rule.entry : undefined;
    const items = listItems(
      entry && Array.isArray(value) ? value.map((item) => entry(item) ?? item) : value,
    );
    if (!items) return unreadable;
    values[key] = items.filter((item) => rule.item.safeParse(item).success || unknown(key, item));
  }
  const address = addressConfigOf(localValues);
  if (address === "unreadable") return unreadable;
  const source: PolicySourceOf<T> = {
    kind,
    location,
    state: "read",
    values: values as PolicySourceOf<T>["values"],
    unknownKeys,
    unknownValues,
  };
  if (address) namedAddresses.set(source, address);
  return source;
}

function jsonText(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * An organization's hooks in Claude Code's shape, or null when the value is
 * not that shape within the caps: no hook is cut out, since that would
 * loosen what the source holds, so its source is unreadable. A hook's own
 * keys beyond its type, command, time limit and arguments say nothing
 * about what runs, so they are left out.
 */
export function policyHooksOf(value: unknown): PolicyHooks | null {
  const object = (item: unknown): item is Record<string, unknown> =>
    typeof item === "object" && item !== null && !Array.isArray(item);
  if (!object(value)) return null;
  const hooks: PolicyHooks = {};
  let count = 0;
  if (Object.keys(value).length > POLICY_HOOKS_MAX) return null;
  for (const [event, groups] of Object.entries(value)) {
    if (event.length > POLICY_HOOK_EVENT_MAX || !Array.isArray(groups)) return null;
    if (groups.length > POLICY_HOOKS_MAX) return null;
    const read: PolicyHookGroup[] = [];
    for (const group of groups) {
      if (!object(group) || !Array.isArray(group.hooks)) return null;
      const { matcher } = group;
      if (
        matcher !== undefined &&
        (typeof matcher !== "string" || matcher.length > POLICY_HOOK_MATCHER_MAX)
      )
        return null;
      const entries: PolicyHook[] = [];
      for (const hook of group.hooks) {
        count += 1;
        if (count > POLICY_HOOKS_MAX || !object(hook)) return null;
        const parsed = policyHookSchema.safeParse({
          type: hook.type,
          command: hook.command,
          timeout: hook.timeout,
          args: hook.args,
          if: hook.if,
        });
        if (!parsed.success) return null;
        entries.push(
          Object.fromEntries(
            Object.entries(parsed.data).filter(([, field]) => field !== undefined),
          ) as PolicyHook,
        );
      }
      read.push({ ...(matcher !== undefined ? { matcher } : {}), hooks: entries });
    }
    hooks[event] = read;
  }
  return hooks;
}

/**
 * A list of rules as text, one item each: an object is its JSON with its
 * fields in one order (`headerRuleText`), a text item stays as written, and
 * a text holding a JSON list is that list. Anything else stays as it came,
 * for `listItems` to refuse.
 */
function recordTexts(value: unknown): unknown {
  if (typeof value === "string") {
    try {
      return recordTexts(JSON.parse(value) as unknown);
    } catch {
      return value;
    }
  }
  if (!Array.isArray(value)) return value;
  return value.map((written) => {
    let item: unknown = written;
    if (typeof written === "string") {
      try {
        item = JSON.parse(written);
      } catch {
        return written;
      }
    }
    if (typeof item !== "object" || item === null || Array.isArray(item)) return written;
    const { urls, name, value: text, ...rest } = item as Record<string, unknown>;
    // A field this version does not know is kept, so the rule reads as none.
    return JSON.stringify({ urls, name, value: text, ...rest });
  });
}

/**
 * A list's items once each, or null when it is not an array of strings
 * within the caps: such a list is never cut, since a shorter block list
 * would loosen it, so its source is unreadable.
 */
function listItems(value: unknown): string[] | null {
  if (
    !Array.isArray(value) ||
    value.length > POLICY_LIST_ITEMS_MAX ||
    !value.every(
      (item): item is string =>
        typeof item === "string" && item.length <= POLICY_LIST_ITEM_LENGTH_MAX,
    )
  )
    return null;
  return [...new Set(value)];
}

/**
 * A map of locks' entries, or null when the value is not one within the
 * caps. An empty list is an empty map too, since a Windows subkey with no
 * values reads as one and holds no lock either way.
 */
function lockEntries(value: unknown): [string, boolean][] | null {
  if (Array.isArray(value)) return value.length === 0 ? [] : null;
  if (typeof value !== "object" || value === null) return null;
  const entries = Object.entries(value);
  if (entries.length > POLICY_LIST_ITEMS_MAX) return null;
  for (const [item, on] of entries)
    if (item.length > POLICY_LIST_ITEM_LENGTH_MAX || typeof on !== "boolean") return null;
  return entries as [string, boolean][];
}

/** A JSON file's source, or null when the file is not there. */
async function jsonSource<T extends PolicyRules>(
  io: PolicyIo,
  kind: PolicySourceKind,
  path: string,
  rules: T,
): Promise<PolicySourceOf<T> | null> {
  let text: string | null;
  try {
    text = await io.readText(path);
  } catch {
    return sourceOf(kind, path, undefined, rules);
  }
  if (text === null) return null;
  try {
    return sourceOf(kind, path, JSON.parse(text), rules);
  } catch {
    return sourceOf(kind, path, undefined, rules);
  }
}

/**
 * A configuration profile's preferences, read as a file with `plutil`, never
 * through the person's own defaults domain, which they may write. Null when
 * no profile put the file there.
 */
async function profileSource<T extends PolicyRules>(
  io: PolicyIo,
  kind: PolicySourceKind,
  path: string,
  rules: T,
): Promise<PolicySourceOf<T> | null> {
  try {
    // Present at all? Its bytes are binary or XML, so only plutil reads them.
    if ((await io.readText(path)) === null) return null;
  } catch {
    return sourceOf(kind, path, undefined, rules);
  }
  // A profile's array is a JSON array here, so a list reads as any JSON source's.
  const { code, stdout } = await io.run(io.plutil, ["-convert", "json", "-o", "-", "--", path]);
  if (code !== 0) return sourceOf(kind, path, undefined, rules);
  try {
    return sourceOf(kind, path, JSON.parse(stdout), rules);
  } catch {
    return sourceOf(kind, path, undefined, rules);
  }
}

/** One registry value as either reader gives it. */
type RegistryValue =
  | { type: "dword"; data: string }
  | { type: "string"; data: string }
  | { type: "multi"; data: string[] }
  | { type: "other"; label: string; data: string };

/** The policy key's own values, and its subkeys' values by subkey, as read. */
type RegistryKeyRead = {
  values: Map<string, RegistryValue>;
  subkeys: Map<string, Map<string, RegistryValue>>;
};

/** A subkey value's name in a list: 1, 2, 3, as Chrome's policies number them. */
const LIST_ENTRY = /^[1-9][0-9]*$/;

/**
 * The allow list the Group Policy template writes as a list policy, whose key
 * the editor empties rather than removes (docs-site/public/policy/Infinitary.admx).
 * The template's other list, `policyKeys`, reads its emptied key as no keys
 * where the address is read (`addressConfigOf`).
 */
const TEMPLATE_LIST_KEYS: ReadonlySet<string> = new Set([
  "allowRemoteAccess" satisfies keyof typeof POLICY_KEY_RULES,
]);

/**
 * A registry key's values as the policy reads them: a REG_DWORD of 0 or 1
 * is a switch, a REG_SZ or REG_EXPAND_SZ a choice, a REG_MULTI_SZ a list, a
 * subkey named for a key whose values are all REG_SZ or REG_EXPAND_SZ named
 * 1, 2, 3... is a list in their order, as Chrome's policies write one, a
 * subkey whose values are all REG_MULTI_SZ is named lists (`autoReview`),
 * each value one list by its name, and a subkey whose values are all
 * REG_DWORD of 0 or 1 is a map of locks by value name. A template list's
 * subkey with no value sets nothing, as Chrome's policies read an empty list
 * key. Each item is
 * trimmed, as `reg`
 * prints it, so both readers give the same list; PowerShell reports an
 * expandable string as a string, and Constrained Language Mode cannot tell
 * the two apart, so `reg` reads either as one too. Anything else - another type, a subkey with
 * other values, or a key set both as a value and as a subkey - is a text no
 * known key accepts, so it makes a known key's source unreadable and leaves
 * an unknown key listed.
 */
export function registryPolicyObject(read: RegistryKeyRead): Record<string, unknown> {
  const object: Record<string, unknown> = {};
  for (const [name, value] of read.values) {
    // The policy address keys hold an address and a number of minutes.
    if (POLICY_LOCAL_KEYS.includes(name) && (value.type === "string" || value.type === "dword"))
      object[name] = value.type === "string" ? value.data.trim() : Number(value.data);
    else if (value.type === "dword" && (value.data === "0" || value.data === "1"))
      object[name] = value.data === "1";
    else if (value.type === "string") object[name] = value.data.trim();
    else if (value.type === "multi") object[name] = value.data.map((item) => item.trim());
    else object[name] = `${value.type === "other" ? value.label : value.type} ${value.data}`;
  }
  for (const [name, entries] of read.subkeys) {
    if (Object.hasOwn(object, name)) {
      object[name] = "subkey";
      continue;
    }
    const multi = [...entries].filter(([, value]) => value.type === "multi");
    if (multi.length > 0) {
      object[name] =
        multi.length !== entries.size
          ? "subkey"
          : Object.fromEntries(
              multi.map(([list, value]) => [
                list,
                value.type === "multi" ? value.data.map((item) => item.trim()) : [],
              ]),
            );
      continue;
    }
    // The Local Group Policy Editor's Disabled, and an Enabled list with no
    // line, both save a lone delete-every-value entry, which empties the key
    // a list applied earlier left; that key sets nothing, as no key does.
    if (entries.size === 0 && TEMPLATE_LIST_KEYS.has(name)) continue;
    const items: [number, string][] = [];
    const locks: Record<string, boolean> = {};
    for (const [entry, value] of entries)
      if (LIST_ENTRY.test(entry) && value.type === "string")
        items.push([Number(entry), value.data.trim()]);
      else if (value.type === "dword" && (value.data === "0" || value.data === "1"))
        locks[entry] = value.data === "1";
    if (entries.size > 0 && Object.keys(locks).length === entries.size) object[name] = locks;
    else if (items.length === entries.size)
      object[name] = items.sort(([a], [b]) => a - b).map(([, item]) => item);
    else object[name] = "subkey";
  }
  return object;
}

/** One `reg query` value line's type and data. */
function regValue(type: string, data: string): RegistryValue {
  const text = data.trim();
  if (type === "REG_DWORD" && /^0x[0-9a-f]+$/i.test(text))
    return { type: "dword", data: String(Number.parseInt(text, 16)) };
  if (type === "REG_SZ" || type === "REG_EXPAND_SZ") return { type: "string", data: text };
  // reg prints a multi-string's items joined by the two characters \0.
  if (type === "REG_MULTI_SZ") return { type: "multi", data: text === "" ? [] : text.split("\\0") };
  return { type: "other", label: type, data: text };
}

/**
 * `reg query /s`'s answer for one key: its own values, as `name  REG_TYPE
 * data` lines under the key's line, and each direct subkey's under its own;
 * deeper subkeys are not part of the policy.
 */
export function registryRead(answer: string, key: string): RegistryKeyRead {
  const read: RegistryKeyRead = { values: new Map(), subkeys: new Map() };
  const own = key.toLowerCase();
  let into: Map<string, RegistryValue> | null = null;
  for (const line of answer.split(/\r?\n/)) {
    if (/^HKEY_/i.test(line)) {
      const header = line.trim();
      const lower = header.toLowerCase();
      into = null;
      if (lower === own) into = read.values;
      else if (lower.startsWith(`${own}\\`)) {
        const name = header.slice(key.length + 1);
        if (!name.includes("\\")) {
          into = new Map();
          read.subkeys.set(name, into);
        }
      }
      continue;
    }
    if (!into) continue;
    const match = /^\s+(\S(?:.*?\S)?)\s{2,}(REG_[A-Z_]+)\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, name, type, data] = match as unknown as [string, string, string, string];
    // PowerShell lists no default value, so neither reader reads one.
    if (name.toLowerCase() === "(default)") continue;
    into.set(name, regValue(type, data));
  }
  return read;
}

/** The policy values of `reg query /s`'s answer for one key. */
export function registryObject(answer: string, key: string): Record<string, unknown> {
  return registryPolicyObject(registryRead(answer, key));
}

const hiveName = (hive: PolicyHive) =>
  hive === "HKLM" ? "HKEY_LOCAL_MACHINE" : "HKEY_CURRENT_USER";
const hiveKind = (hive: PolicyHive): PolicySourceKind =>
  hive === "HKLM" ? "windows-machine" : "windows-user";

/**
 * One hive's key as read: its policy values by name (`registryPolicyObject`'s
 * shapes), null when the key is not there, undefined when neither `reg` nor
 * PowerShell could read it.
 */
export type RegistryValues = Record<string, unknown> | null | undefined;

/** What `reg` gave for one hive's key: what it read, none, or that `reg` could not answer. */
type RegAnswer =
  | { hive: PolicyHive; read: Record<string, unknown> | null }
  | { hive: PolicyHive; refused: true };

/**
 * The readers that `reg` refused, so a later read goes straight to
 * PowerShell instead of starting `reg` only to be refused again.
 */
const regRefused = new WeakSet<PolicyIo>();

/** The key every policy lives under, which `reg` can list in each hive whenever it is not blocked. */
const POLICIES_ROOT = "SOFTWARE\\Policies";

/**
 * One Windows policy key read with `reg`. `reg query` answers a missing key
 * and an unreadable one alike, in the system's language, so each key above
 * it is asked first, down from Policies: a readable key lists the next one
 * when it exists, which also costs a PC with no policy one `reg` a hive. A
 * browser's key sits under a vendor key (`Google`, `Microsoft`) that is often
 * missing, so a refusal is Policies itself or a key its parent listed that
 * `reg` will not list, never a vendor key that is not there. "Prevent access
 * to registry editing tools" makes `reg` refuse every query, and a Policies
 * key whose rights refuse the account answers the same; either is left to
 * PowerShell. `/s` brings the key's subkeys, where a list may be numbered
 * values.
 */
async function regSource(io: PolicyIo, hive: PolicyHive, key: string): Promise<RegAnswer> {
  const root = `${hiveName(hive)}\\${POLICIES_ROOT}`;
  const location = `${hiveName(hive)}\\${key}`;
  const underRoot = location.toLowerCase().startsWith(`${root.toLowerCase()}\\`);
  const cut = location.lastIndexOf("\\");
  const below = underRoot ? location.slice(root.length + 1).split("\\") : [location.slice(cut + 1)];
  let parent = underRoot ? root : location.slice(0, cut);
  for (const name of below) {
    const listing = await io.run(io.reg, ["query", parent, "/reg:64"]);
    if (listing.code !== 0) return { hive, refused: true };
    const child = `${parent}\\${name}`;
    const listed = listing.stdout
      .split(/\r?\n/)
      .some((line) => line.trim().toLowerCase() === child.toLowerCase());
    if (!listed) return { hive, read: null };
    parent = child;
  }
  const answer = await io.run(io.reg, ["query", location, "/s", "/reg:64"]);
  if (answer.code !== 0) return { hive, refused: true };
  return { hive, read: registryObject(answer.stdout, location) };
}

/**
 * Every hive's policy key, with `reg` where it answers and with one
 * PowerShell start for all the hives it could not, so a key is unreadable
 * only when neither can read it. Also read for an installed browser's own
 * policy (`src/main/host/chrome/chromePolicy.ts`).
 */
export async function readRegistryKey(
  io: PolicyIo,
  hives: readonly PolicyHive[],
  key: string,
): Promise<Map<PolicyHive, RegistryValues>> {
  const answers: RegAnswer[] = regRefused.has(io)
    ? hives.map((hive) => ({ hive, refused: true }))
    : await Promise.all(hives.map((hive) => regSource(io, hive, key)));
  const refused = answers.filter((answer) => "refused" in answer).map(({ hive }) => hive);
  if (refused.length > 0) regRefused.add(io);
  const powershell =
    refused.length > 0
      ? await powershellReads(io, refused, key)
      : new Map<PolicyHive, RegistryValues>();
  return new Map(
    answers.map((answer) => [
      answer.hive,
      "refused" in answer ? powershell.get(answer.hive) : answer.read,
    ]),
  );
}

/** Every hive's app policy key as a source: none when absent, unreadable when nothing read it. */
async function registrySources<T extends PolicyRules>(
  io: PolicyIo,
  hives: readonly PolicyHive[],
  key: string,
  rules: T,
): Promise<(PolicySourceOf<T> | null)[]> {
  const read = await readRegistryKey(io, hives, key);
  return hives.map((hive) => {
    const values = read.get(hive);
    if (values === null) return null;
    return sourceOf(hiveKind(hive), `${hiveName(hive)}\\${key}`, values, rules);
  });
}

/** One value as `powershellRead` prints it: its kind, and its data or a multi-string's items. */
const powershellValue = z.object({
  kind: z.string(),
  value: z.string().optional(),
  items: z.array(z.string()).optional(),
});
const powershellValues = z.record(z.string(), powershellValue);

/** What `powershellRead` prints for each hive: whether the key is there, and its values by name. */
const powershellHive = z.discriminatedUnion("state", [
  z.object({ state: z.literal("absent") }),
  z.object({ state: z.literal("refused") }),
  z.object({
    state: z.literal("read"),
    values: powershellValues,
    // A key with no subkey prints none.
    lists: z.record(z.string(), powershellValues).optional(),
  }),
]);

function powershellRegistryValue(value: z.infer<typeof powershellValue>): RegistryValue {
  if (value.kind === "MultiString") return { type: "multi", data: value.items ?? [] };
  if (value.kind === "DWord") return { type: "dword", data: value.value ?? "" };
  if (value.kind === "String") return { type: "string", data: value.value ?? "" };
  return { type: "other", label: value.kind, data: value.value ?? "" };
}

/** A PowerShell string literal: single quotes, each one inside doubled. */
const quoted = (text: string) => `'${text.replaceAll("'", "''")}'`;

/**
 * A script that reads the policy key of each hive through PowerShell's
 * registry provider, as one JSON object by hive: absent when there is no
 * Policies key or it does not list the key, refused when either cannot be
 * read, and otherwise each value's kind and data, and each direct subkey's,
 * where a list may be numbered values. It calls only cmdlets, by their
 * module's name, and type checks, since AppLocker or WDAC script rules run
 * PowerShell in Constrained Language Mode, which refuses a method call on a
 * .NET object. Listing Policies by name only opens no other vendor's key.
 */
function powershellRead(hives: readonly PolicyHive[], key: string): string {
  const cut = key.lastIndexOf("\\");
  const name = key.slice(cut + 1);
  // i18n-exempt: a PowerShell script for the computer, never shown to a person
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    // Windows' own modules, by path from the program's own folder, before
    // any cmdlet loads: a module path is the person's to set, and Windows
    // PowerShell can put the account's own modules folder ahead of it.
    "foreach ($module in 'Microsoft.PowerShell.Management', 'Microsoft.PowerShell.Utility') { Microsoft.PowerShell.Core\\Import-Module -Name \"$PSHOME\\Modules\\$module\\$module.psd1\" }",
    // A multi-string is a string[], tested before string; @() keeps a
    // one-item list an array in the JSON.
    "function Read-PolicyValues($path) { $item = Microsoft.PowerShell.Management\\Get-Item -LiteralPath $path; $values = @{}; foreach ($value in @($item.Property)) { if ($value -and $value -ne '(default)') { $data = Microsoft.PowerShell.Management\\Get-ItemPropertyValue -LiteralPath $path -Name $value; if ($data -is [string[]]) { $values[$value] = @{ kind = 'MultiString'; items = @($data) } } else { $kind = if ($data -is [int]) { 'DWord' } elseif ($data -is [long]) { 'QWord' } elseif ($data -is [string]) { 'String' } else { 'Other' }; $values[$value] = @{ kind = $kind; value = [string]$data } } } }; $values }",
    "$answer = @{}",
  ];
  for (const hive of hives) {
    const parent = `Registry::${hiveName(hive)}\\${key.slice(0, cut)}`;
    // i18n-exempt: a PowerShell script for the computer, never shown to a person
    lines.push(
      "try {",
      // A hive with no Policies key holds no policy: only that error, by its
      // id, is absent; any other error, a refusal among them, stays refused.
      "$listed = $true",
      `try { $names = @(Microsoft.PowerShell.Management\\Get-ChildItem -LiteralPath ${quoted(parent)} -Name) } catch { if ($_.FullyQualifiedErrorId -like 'PathNotFound,*') { $listed = $false } else { throw } }`,
      `if (-not $listed -or -not ($names -contains ${quoted(name)})) { $answer[${quoted(hive)}] = @{ state = 'absent' } } else {`,
      `$path = ${quoted(`${parent}\\${name}`)}`,
      "$values = Read-PolicyValues $path",
      "$lists = @{}",
      "foreach ($sub in @(Microsoft.PowerShell.Management\\Get-ChildItem -LiteralPath $path -Name)) { $lists[$sub] = Read-PolicyValues ($path + '\\' + $sub) }",
      `$answer[${quoted(hive)}] = @{ state = 'read'; values = $values; lists = $lists } }`,
      `} catch { $answer[${quoted(hive)}] = @{ state = 'refused' } }`,
    );
  }
  // i18n-exempt: a PowerShell script for the computer, never shown to a person
  lines.push("$answer | Microsoft.PowerShell.Utility\\ConvertTo-Json -Compress -Depth 8");
  return lines.join("\n");
}

/**
 * The policy keys `reg` could not answer, read through PowerShell in one
 * start, into what `registryObject` gives from `reg`: null where the key is
 * absent and undefined where PowerShell could not answer for the hive.
 */
async function powershellReads(
  io: PolicyIo,
  hives: readonly PolicyHive[],
  key: string,
): Promise<Map<PolicyHive, Record<string, unknown> | null | undefined>> {
  const { code, stdout } = await io.run(io.powershell, [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    powershellRead(hives, key),
  ]);
  let parsed: Record<string, unknown> = {};
  try {
    if (code === 0) parsed = z.record(z.string(), z.unknown()).parse(JSON.parse(stdout));
  } catch {
    parsed = {};
  }
  const reads = new Map<PolicyHive, Record<string, unknown> | null | undefined>();
  for (const hive of hives) {
    const answer = powershellHive.safeParse(parsed[hive]);
    if (!answer.success || answer.data.state === "refused") {
      reads.set(hive, undefined);
      continue;
    }
    if (answer.data.state === "absent") {
      reads.set(hive, null);
      continue;
    }
    const valuesOf = (values: z.infer<typeof powershellValues>) =>
      new Map(
        Object.entries(values).map(([name, value]) => [name, powershellRegistryValue(value)]),
      );
    reads.set(
      hive,
      registryPolicyObject({
        values: valuesOf(answer.data.values),
        subkeys: new Map(
          Object.entries(answer.data.lists ?? {}).map(([name, values]) => [name, valuesOf(values)]),
        ),
      }),
    );
  }
  return reads;
}

/** One policy folder's file, then its drop-in folder's `.json` files by name. */
async function folderSources<T extends PolicyRules>(
  io: PolicyIo,
  folder: string,
  rules: T,
): Promise<(PolicySourceOf<T> | null)[]> {
  const dropIn = join(folder, POLICY_DROP_IN);
  const [file, names] = await Promise.all([
    jsonSource(io, "file", join(folder, POLICY_FILE), rules),
    io.list(dropIn).catch(() => undefined),
  ]);
  // A drop-in folder that is there but cannot be listed is itself unreadable.
  if (names === undefined) return [file, sourceOf("drop-in", dropIn, undefined, rules)];
  const dropIns = await Promise.all(
    (names ?? [])
      .filter((entry) => entry.endsWith(".json"))
      .sort()
      .map((name) => jsonSource(io, "drop-in", join(dropIn, name), rules)),
  );
  return [file, ...dropIns];
}

/**
 * Every source present on this computer, read side by side and listed in a
 * fixed order: the profiles, the registry keys, then each policy folder's
 * file and drop-ins. `rules` is the key table they are read against.
 */
export async function readPolicySources<T extends PolicyRules = typeof POLICY_KEY_RULES>(
  places: PolicyPlaces,
  io: PolicyIo,
  rules: T = POLICY_KEY_RULES as unknown as T,
): Promise<PolicySourceOf<T>[]> {
  const reads: Promise<PolicySourceOf<T> | null | (PolicySourceOf<T> | null)[]>[] = [];
  if (places.profiles) {
    const file = `${POLICY_DOMAIN}.plist`;
    reads.push(profileSource(io, "mac-profile", join(places.profiles.folder, file), rules));
    if (places.profiles.user)
      reads.push(
        profileSource(
          io,
          "mac-profile-user",
          join(places.profiles.folder, places.profiles.user, file),
          rules,
        ),
      );
  }
  if (places.registry)
    reads.push(registrySources(io, places.registry.hives, places.registry.key, rules));
  for (const folder of places.folders ?? []) reads.push(folderSources(io, folder, rules));
  return (await Promise.all(reads))
    .flat()
    .filter((source): source is PolicySourceOf<T> => source !== null);
}

/**
 * Every source present on this computer, as `readPolicySources` reads
 * them, and each distinct policy address they name. Sources naming one
 * address agree on it as strictly as they can: only keys every one pins may
 * sign it, and it is read as often as the most frequent asks.
 */
export async function readLocalPolicy<T extends PolicyRules = typeof POLICY_KEY_RULES>(
  places: PolicyPlaces,
  io: PolicyIo,
  rules: T = POLICY_KEY_RULES as unknown as T,
): Promise<{ sources: PolicySourceOf<T>[]; addresses: PolicyAddressConfig[] }> {
  const sources = await readPolicySources(places, io, rules);
  const addresses = new Map<string, PolicyAddressConfig>();
  for (const source of sources) {
    const named = addressNamedBy(source);
    if (!named) continue;
    const held = addresses.get(named.address);
    addresses.set(
      named.address,
      held
        ? {
            address: named.address,
            keys: held.keys.filter((key) => named.keys.some((other) => other.equals(key))),
            refreshMinutes: Math.min(held.refreshMinutes, named.refreshMinutes),
          }
        : named,
    );
  }
  return { sources, addresses: [...addresses.values()] };
}

/** The folders a watch follows: each place's folder, whether or not it is there yet. */
export function watchedFolders(places: PolicyPlaces): string[] {
  const folders: string[] = [];
  if (places.profiles) {
    folders.push(places.profiles.folder);
    if (places.profiles.user) folders.push(join(places.profiles.folder, places.profiles.user));
  }
  for (const folder of places.folders ?? []) folders.push(folder, join(folder, POLICY_DROP_IN));
  return folders;
}

/** Whether a path is a folder now; a watch is set only on one. */
export async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

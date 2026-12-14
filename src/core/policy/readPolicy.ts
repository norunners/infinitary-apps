import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { userInfo } from "node:os";
import { join, posix, win32 } from "node:path";
import {
  isManagedPolicyKey,
  type ManagedPolicyValues,
  POLICY_KEY_LENGTH_MAX,
  POLICY_UNKNOWN_KEYS_MAX,
  type PolicySource,
  type PolicySourceKind,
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
 * One source's keys from a parsed object: a known key must be a boolean,
 * and any other type makes the whole source unreadable rather than guessed
 * at; an unknown key is listed and does nothing. A Mac profile's own
 * `Payload…` keys are the profile's, not the policy's.
 */
export function sourceOf(kind: PolicySourceKind, location: string, parsed: unknown): PolicySource {
  const unreadable: PolicySource = {
    kind,
    location,
    state: "unreadable",
    values: {},
    unknownKeys: [],
  };
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return unreadable;
  const values: ManagedPolicyValues = {};
  const unknownKeys: string[] = [];
  for (const [key, value] of Object.entries(parsed)) {
    if (isManagedPolicyKey(key)) {
      if (typeof value !== "boolean") return unreadable;
      values[key] = value;
    } else if (!key.startsWith(PROFILE_OWN_KEYS) && unknownKeys.length < POLICY_UNKNOWN_KEYS_MAX)
      unknownKeys.push(key.slice(0, POLICY_KEY_LENGTH_MAX));
  }
  return { kind, location, state: "read", values, unknownKeys };
}

/** A JSON file's source, or null when the file is not there. */
async function jsonSource(
  io: PolicyIo,
  kind: PolicySourceKind,
  path: string,
): Promise<PolicySource | null> {
  let text: string | null;
  try {
    text = await io.readText(path);
  } catch {
    return sourceOf(kind, path, undefined);
  }
  if (text === null) return null;
  try {
    return sourceOf(kind, path, JSON.parse(text));
  } catch {
    return sourceOf(kind, path, undefined);
  }
}

/**
 * A configuration profile's preferences, read as a file with `plutil`, never
 * through the person's own defaults domain, which they may write. Null when
 * no profile put the file there.
 */
async function profileSource(
  io: PolicyIo,
  kind: PolicySourceKind,
  path: string,
): Promise<PolicySource | null> {
  try {
    // Present at all? Its bytes are binary or XML, so only plutil reads them.
    if ((await io.readText(path)) === null) return null;
  } catch {
    return sourceOf(kind, path, undefined);
  }
  const { code, stdout } = await io.run(io.plutil, ["-convert", "json", "-o", "-", "--", path]);
  if (code !== 0) return sourceOf(kind, path, undefined);
  try {
    return sourceOf(kind, path, JSON.parse(stdout));
  } catch {
    return sourceOf(kind, path, undefined);
  }
}

/**
 * The values of `reg query`'s answer for one key: its own values only, as
 * `name  REG_TYPE  data` lines, until the first subkey. A known key is a
 * REG_DWORD of 0 or 1; anything else is not a value of this policy.
 */
export function registryObject(answer: string, key: string): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  let inKey = false;
  for (const line of answer.split(/\r?\n/)) {
    if (/^HKEY_/i.test(line)) {
      if (inKey) break;
      inKey = line.trim().toLowerCase() === key.toLowerCase();
      continue;
    }
    if (!inKey) continue;
    const match = /^\s+(\S(?:.*?\S)?)\s{2,}(REG_[A-Z_]+)\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, name, type, data] = match as unknown as [string, string, string, string];
    if (type === "REG_DWORD" && /^0x[01]$/i.test(data.trim()))
      values[name] = data.trim().endsWith("1");
    else values[name] = `${type} ${data.trim()}`;
  }
  return values;
}

const hiveName = (hive: PolicyHive) =>
  hive === "HKLM" ? "HKEY_LOCAL_MACHINE" : "HKEY_CURRENT_USER";
const hiveKind = (hive: PolicyHive): PolicySourceKind =>
  hive === "HKLM" ? "windows-machine" : "windows-user";

/** What `reg` gave for one hive's key: its source, none, or that `reg` could not answer. */
type RegAnswer =
  | { hive: PolicyHive; source: PolicySource | null }
  | { hive: PolicyHive; refused: true };

/**
 * The readers that `reg` refused, so a later read goes straight to
 * PowerShell instead of starting `reg` only to be refused again.
 */
const regRefused = new WeakSet<PolicyIo>();

/**
 * One Windows policy key read with `reg`. `reg query` answers a missing key
 * and an unreadable one alike, in the system's language, so its parent is
 * asked first: a readable Policies lists the key when it exists, which also
 * costs a PC with no policy one `reg` a hive. "Prevent access to registry
 * editing tools" makes `reg` refuse every query, and a Policies key whose
 * rights refuse the account answers the same; either is left to PowerShell.
 */
async function regSource(io: PolicyIo, hive: PolicyHive, key: string): Promise<RegAnswer> {
  const location = `${hiveName(hive)}\\${key}`;
  const parent = location.slice(0, location.lastIndexOf("\\"));
  const listing = await io.run(io.reg, ["query", parent, "/reg:64"]);
  if (listing.code !== 0) return { hive, refused: true };
  const listed = listing.stdout
    .split(/\r?\n/)
    .some((line) => line.trim().toLowerCase() === location.toLowerCase());
  if (!listed) return { hive, source: null };
  const answer = await io.run(io.reg, ["query", location, "/reg:64"]);
  if (answer.code !== 0) return { hive, refused: true };
  return {
    hive,
    source: sourceOf(hiveKind(hive), location, registryObject(answer.stdout, location)),
  };
}

/**
 * Every hive's policy key, with `reg` where it answers and with one
 * PowerShell start for all the hives it could not, so a key is unreadable
 * only when neither can read it.
 */
async function registrySources(
  io: PolicyIo,
  hives: readonly PolicyHive[],
  key: string,
): Promise<(PolicySource | null)[]> {
  const answers: RegAnswer[] = regRefused.has(io)
    ? hives.map((hive) => ({ hive, refused: true }))
    : await Promise.all(hives.map((hive) => regSource(io, hive, key)));
  const refused = answers.filter((answer) => "refused" in answer).map(({ hive }) => hive);
  if (refused.length > 0) regRefused.add(io);
  const read = refused.length > 0 ? await powershellSources(io, refused, key) : new Map();
  return answers.map((answer) =>
    "refused" in answer ? (read.get(answer.hive) ?? null) : answer.source,
  );
}

/** What `powershellRead` prints for each hive: whether the key is there, and its values by name. */
const powershellHive = z.discriminatedUnion("state", [
  z.object({ state: z.literal("absent") }),
  z.object({ state: z.literal("refused") }),
  z.object({
    state: z.literal("read"),
    values: z.record(z.string(), z.object({ kind: z.string(), value: z.string() })),
  }),
]);

/** A PowerShell string literal: single quotes, each one inside doubled. */
const quoted = (text: string) => `'${text.replaceAll("'", "''")}'`;

/**
 * A script that reads the policy key of each hive through PowerShell's
 * registry provider, as one JSON object by hive: absent when there is no
 * Policies key or it does not list the key, refused when either cannot be read, and otherwise each
 * value's kind and data. It calls only cmdlets, by their module's name, and
 * type checks, since AppLocker or WDAC script rules run PowerShell in
 * Constrained Language Mode, which refuses a method call on a .NET object.
 * Listing Policies by name only opens no other vendor's key.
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
      "$item = Microsoft.PowerShell.Management\\Get-Item -LiteralPath $path",
      "$values = @{}",
      "foreach ($value in @($item.Property)) { if ($value -and $value -ne '(default)') {",
      "$data = Microsoft.PowerShell.Management\\Get-ItemPropertyValue -LiteralPath $path -Name $value",
      "$kind = if ($data -is [int]) { 'DWord' } elseif ($data -is [long]) { 'QWord' } elseif ($data -is [string]) { 'String' } else { 'Other' }",
      "$values[$value] = @{ kind = $kind; value = [string]$data } } }",
      `$answer[${quoted(hive)}] = @{ state = 'read'; values = $values } }`,
      `} catch { $answer[${quoted(hive)}] = @{ state = 'refused' } }`,
    );
  }
  // i18n-exempt: a PowerShell script for the computer, never shown to a person
  lines.push("$answer | Microsoft.PowerShell.Utility\\ConvertTo-Json -Compress -Depth 5");
  return lines.join("\n");
}

/**
 * The policy keys `reg` could not answer, read through PowerShell in one
 * start. A known value is a DWord of 0 or 1, as `registryObject` reads it;
 * a hive PowerShell could not answer for is unreadable.
 */
async function powershellSources(
  io: PolicyIo,
  hives: readonly PolicyHive[],
  key: string,
): Promise<Map<PolicyHive, PolicySource | null>> {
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
  const read = new Map<PolicyHive, PolicySource | null>();
  for (const hive of hives) {
    const location = `${hiveName(hive)}\\${key}`;
    const answer = powershellHive.safeParse(parsed[hive]);
    if (!answer.success || answer.data.state === "refused") {
      read.set(hive, sourceOf(hiveKind(hive), location, undefined));
      continue;
    }
    if (answer.data.state === "absent") {
      read.set(hive, null);
      continue;
    }
    const values: Record<string, unknown> = {};
    for (const [name, { kind: type, value }] of Object.entries(answer.data.values))
      values[name] = type === "DWord" && /^[01]$/.test(value) ? value === "1" : `${type} ${value}`;
    read.set(hive, sourceOf(hiveKind(hive), location, values));
  }
  return read;
}

/** One policy folder's file, then its drop-in folder's `.json` files by name. */
async function folderSources(io: PolicyIo, folder: string): Promise<(PolicySource | null)[]> {
  const dropIn = join(folder, POLICY_DROP_IN);
  const [file, names] = await Promise.all([
    jsonSource(io, "file", join(folder, POLICY_FILE)),
    io.list(dropIn).catch(() => undefined),
  ]);
  // A drop-in folder that is there but cannot be listed is itself unreadable.
  if (names === undefined) return [file, sourceOf("drop-in", dropIn, undefined)];
  const dropIns = await Promise.all(
    (names ?? [])
      .filter((entry) => entry.endsWith(".json"))
      .sort()
      .map((name) => jsonSource(io, "drop-in", join(dropIn, name))),
  );
  return [file, ...dropIns];
}

/**
 * Every source present on this computer, read side by side and listed in a
 * fixed order: the profiles, the registry keys, then each policy folder's
 * file and drop-ins.
 */
export async function readPolicySources(
  places: PolicyPlaces,
  io: PolicyIo,
): Promise<PolicySource[]> {
  const reads: Promise<PolicySource | null | (PolicySource | null)[]>[] = [];
  if (places.profiles) {
    const file = `${POLICY_DOMAIN}.plist`;
    reads.push(profileSource(io, "mac-profile", join(places.profiles.folder, file)));
    if (places.profiles.user)
      reads.push(
        profileSource(
          io,
          "mac-profile-user",
          join(places.profiles.folder, places.profiles.user, file),
        ),
      );
  }
  if (places.registry) reads.push(registrySources(io, places.registry.hives, places.registry.key));
  for (const folder of places.folders ?? []) reads.push(folderSources(io, folder));
  return (await Promise.all(reads))
    .flat()
    .filter((source): source is PolicySource => source !== null);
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

import { join, posix } from "node:path";
import type { InstalledBrowser } from "@core/host";
import { type PolicyHive, type PolicyIo, readRegistryKey } from "@core/policy/readPolicy";

/**
 * What an installed browser's own managed policy says that decides whether
 * the crew's browser can open in it under `disableBuiltInBrowserEngine`
 * (docs/task-browser.md, "Installed browser engines"): whether it lets a
 * program drive it over its debugging pipe (RemoteDebuggingAllowed), and the
 * extensions it force-installs (ExtensionInstallForcelist, and
 * ExtensionSettings entries whose installation_mode is force_installed),
 * which the crew's browser waits for before its first page.
 *
 * It is read from the same places the browser reads it, which only an
 * administrator writes. A place that is there but cannot be read adds
 * nothing: the browser still enforces its own policy, so the worst this
 * costs is a slower refusal (its start's timeout) or a page before an
 * extension, never a looser browser.
 */
export type InstalledBrowserPolicy = {
  /** False only where a source sets RemoteDebuggingAllowed to false. */
  debugging: boolean;
  /** Each force-installed extension's id, once, in the order first read. */
  extensions: string[];
};

/** A Chrome or Edge extension's id: 32 letters from a to p. */
const EXTENSION_ID = /^[a-p]{32}$/;

/** Where each browser's policy lives, by system (Chrome's and Edge's own documented places). */
const PLACES = {
  chrome: {
    mac: "com.google.Chrome",
    linux: posix.join("/etc", "opt", "chrome", "policies", "managed"),
    registry: "SOFTWARE\\Policies\\Google\\Chrome",
  },
  edge: {
    mac: "com.microsoft.Edge",
    linux: posix.join("/etc", "opt", "edge", "policies", "managed"),
    registry: "SOFTWARE\\Policies\\Microsoft\\Edge",
  },
} as const;

/** One source's say: each field only where the source sets it. */
type Said = { debugging?: boolean; extensions: string[] };

/** The id an ExtensionInstallForcelist entry names: `id` or `id;update URL`. */
function forcedId(entry: unknown): string | undefined {
  if (typeof entry !== "string") return undefined;
  const id = entry.split(";")[0]?.trim() ?? "";
  return EXTENSION_ID.test(id) ? id : undefined;
}

/** What one parsed source (a JSON file, a profile's preferences) says. */
export function saidBy(parsed: unknown): Said {
  const said: Said = { extensions: [] };
  if (typeof parsed !== "object" || parsed === null) return said;
  const source = parsed as Record<string, unknown>;
  if (source.RemoteDebuggingAllowed === false) said.debugging = false;
  else if (source.RemoteDebuggingAllowed === true) said.debugging = true;
  const list = source.ExtensionInstallForcelist;
  if (Array.isArray(list))
    for (const entry of list) {
      const id = forcedId(entry);
      if (id) said.extensions.push(id);
    }
  const settings = source.ExtensionSettings;
  if (typeof settings === "object" && settings !== null)
    for (const [key, setting] of Object.entries(settings as Record<string, unknown>)) {
      const mode = (setting as { installation_mode?: unknown } | null)?.installation_mode;
      if (mode !== "force_installed") continue;
      // One entry may name several extensions, their ids separated by commas.
      for (const id of key.split(",").map((part) => part.trim()))
        if (EXTENSION_ID.test(id)) said.extensions.push(id);
    }
  return said;
}

/**
 * Every source together: debugging is off once any source turns it off,
 * since the browser itself refuses then; the extensions are every source's.
 */
export function mergeSaid(sources: readonly Said[]): InstalledBrowserPolicy {
  const extensions: string[] = [];
  for (const source of sources)
    for (const id of source.extensions) if (!extensions.includes(id)) extensions.push(id);
  return { debugging: !sources.some((source) => source.debugging === false), extensions };
}

async function jsonSaid(io: PolicyIo, path: string): Promise<Said> {
  try {
    const text = await io.readText(path);
    return text === null ? { extensions: [] } : saidBy(JSON.parse(text));
  } catch {
    return { extensions: [] };
  }
}

/** A Mac configuration profile's preferences for the browser, read with plutil as the app's own policy is. */
async function profileSaid(io: PolicyIo, path: string): Promise<Said> {
  try {
    if ((await io.readText(path)) === null) return { extensions: [] };
    const { code, stdout } = await io.run(io.plutil, ["-convert", "json", "-o", "-", "--", path]);
    return code === 0 ? saidBy(JSON.parse(stdout)) : { extensions: [] };
  } catch {
    return { extensions: [] };
  }
}

/**
 * A registry string value's data, as `registryPolicyObject` gives it from
 * either reader: a REG_SZ or REG_EXPAND_SZ as its trimmed text. Another
 * type comes as its type and data, which is not JSON and reads as none.
 */
function registryString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Every hive's policy key, read as the app's own policy is (`reg`, then
 * PowerShell where `reg` is blocked): RemoteDebuggingAllowed is a DWORD,
 * ExtensionSettings a string holding JSON, and the force list a subkey
 * whose numbered values are its entries, which the reader gives as a list.
 */
async function registrySaid(io: PolicyIo, key: string): Promise<Said[]> {
  const hives: PolicyHive[] = ["HKLM", "HKCU"];
  const read = await readRegistryKey(io, hives, key).catch(() => new Map<PolicyHive, undefined>());
  return hives.map((hive) => {
    const values = (read.get(hive) ?? {}) as Record<string, unknown>;
    let settings: unknown;
    try {
      const text = registryString(values.ExtensionSettings);
      settings = text === undefined ? undefined : JSON.parse(text);
    } catch {
      settings = undefined;
    }
    return saidBy({
      // registryPolicyObject reads a DWORD of 0 or 1 as a boolean.
      ...(typeof values.RemoteDebuggingAllowed === "boolean"
        ? { RemoteDebuggingAllowed: values.RemoteDebuggingAllowed }
        : {}),
      ...(settings !== undefined ? { ExtensionSettings: settings } : {}),
      ...(Array.isArray(values.ExtensionInstallForcelist)
        ? { ExtensionInstallForcelist: values.ExtensionInstallForcelist }
        : {}),
    });
  });
}

/**
 * An installed browser's policy on this computer. `user` is this account's
 * name, for its own Mac profile; `standIn` replaces every place with
 * folders inside it, as the app's own policy reader's stand-in folder does
 * (a journey's or a test's, never a packaged app's).
 */
export async function readInstalledBrowserPolicy(
  browser: InstalledBrowser,
  platform: NodeJS.Platform,
  io: PolicyIo,
  options: { user?: string; standIn?: string } = {},
): Promise<InstalledBrowserPolicy> {
  const places = PLACES[browser];
  const reads: Promise<Said>[] = [];
  if (options.standIn) {
    const folder = join(options.standIn, browser);
    const names = (await io.list(folder).catch(() => null)) ?? [];
    for (const name of names.filter((entry) => entry.endsWith(".json")).sort())
      reads.push(jsonSaid(io, join(folder, name)));
  } else if (platform === "darwin") {
    const file = `${places.mac}.plist`;
    // i18n-exempt: a folder name macOS gives, never words shown to a person
    const folder = "/Library/Managed Preferences";
    reads.push(profileSaid(io, posix.join(folder, file)));
    if (options.user) reads.push(profileSaid(io, posix.join(folder, options.user, file)));
  } else if (platform === "win32") {
    return mergeSaid(await registrySaid(io, places.registry));
  } else {
    const names = (await io.list(places.linux).catch(() => null)) ?? [];
    for (const name of names.filter((entry) => entry.endsWith(".json")).sort())
      reads.push(jsonSaid(io, posix.join(places.linux, name)));
  }
  return mergeSaid(await Promise.all(reads));
}

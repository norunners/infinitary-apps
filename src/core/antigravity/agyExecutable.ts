import { accessSync, constants, readdirSync, statSync } from "node:fs";
import { posix, win32 } from "node:path";
import { hostPlatform } from "../platform";

/**
 * The Antigravity program the person installed (`agy`), found the way the
 * Claude client is found (`claudeCli.ts`): the folders its installers use,
 * then the search path the host's environment carries. The app ships and
 * downloads none, and never runs a path inside its own archive.
 */

export type AgyExecutableOptions = {
  readonly platform?: NodeJS.Platform;
  readonly isExecutable?: (path: string) => boolean;
};

/**
 * The folders an install puts `agy` in, before the search path is read:
 * on Windows, `install.ps1` puts `agy.exe` in `%LOCALAPPDATA%\agy\bin`;
 * on macOS and Linux, `install.sh` puts `agy` in `~/.local/bin`, beside
 * Homebrew and `/usr/local/bin`.
 */
function knownHomes(env: NodeJS.ProcessEnv, isWindows: boolean): string[] {
  if (isWindows) {
    const localAppData = env.LOCALAPPDATA?.trim();
    return localAppData ? [win32.join(localAppData, "agy", "bin")] : [];
  }
  const home = env.HOME;
  return [
    ...(home ? [posix.join(home, ".local", "bin")] : []),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
}

export function resolveAgyExecutable(
  env: NodeJS.ProcessEnv,
  options: AgyExecutableOptions = {},
): string | undefined {
  const isWindows = (options.platform ?? hostPlatform()) === "win32";
  const pathMod = isWindows ? win32 : posix;
  const program = isWindows ? "agy.exe" : "agy";
  const check = options.isExecutable ?? isExecutable;
  for (const dir of knownHomes(env, isWindows)) {
    const candidate = pathMod.join(dir, program);
    if (check(candidate) && !candidate.includes(".asar")) return candidate;
  }
  for (const dir of (env.PATH ?? "").split(pathMod.delimiter)) {
    if (!dir) continue;
    const candidate = pathMod.join(dir, program);
    if (check(candidate) && !candidate.includes(".asar")) return candidate;
  }
  return undefined;
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export type AntigravityAppOptions = {
  readonly platform?: NodeJS.Platform;
  /** The names in a folder; none for a folder that cannot be read. */
  readonly listFolder?: (folder: string) => readonly string[];
};

/**
 * Whether Google's Antigravity desktop app or Antigravity IDE is on this
 * computer, which runs no `agy` by itself: Google's pages list the app, the
 * IDE and the command-line program as separate installs, and only the last
 * is what Infinitary runs. Read on macOS alone, where Google's install page
 * says to drag the app into Applications, and both bundles' names start with
 * Antigravity (`Antigravity.app`, the IDE's disk image `Antigravity IDE.dmg`).
 * Windows and Linux are never read: Google's pages name no install folder
 * there (the Windows installer picks its own, the Linux archive unpacks
 * wherever the person puts it), so a guess there could say the wrong thing.
 */
export function antigravityAppFound(
  env: NodeJS.ProcessEnv,
  options: AntigravityAppOptions = {},
): boolean {
  if ((options.platform ?? hostPlatform()) !== "darwin") return false;
  const list = options.listFolder ?? listFolder;
  // i18n-exempt: folder names on disk, never shown
  const folders = ["/Applications", ...(env.HOME ? [posix.join(env.HOME, "Applications")] : [])];
  // i18n-exempt: bundle names on disk, never shown
  return folders.some((folder) =>
    list(folder).some((name) => name.startsWith("Antigravity") && name.endsWith(".app")),
  );
}

function listFolder(folder: string): readonly string[] {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

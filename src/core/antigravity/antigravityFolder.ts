import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { hostPlatform } from "../platform";

/**
 * Per-account Antigravity folders (INF-9071 part 2; docs/antigravity-client.md):
 * each folder account keeps its agy directory at `<accountDir>/home/.gemini`
 * (mode 0700), and every agy run for it carries `--gemini-dir` (or `HOME` /
 * `USERPROFILE` for the allowance read's sign-in check and report) and `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`,
 * so no run can fall back to or overwrite the person's Terminal Keychain sign-in.
 */

/** Environment variable that keeps agy on the folder's token file rather than Keychain. */
export const ANTIGRAVITY_FILE_TOKEN_ENV = "AGY_CLI_FORCE_FILE_TOKEN_STORAGE";
export const ANTIGRAVITY_FILE_TOKEN_VALUE = "1";

/** Marker written in an account's vault directory once it owns a folder sign-in. */
export const ANTIGRAVITY_FOLDER_FILE = "antigravity-folder.json";

/** Subdirectory under `.gemini` where agy stores its CLI state and OAuth token file. */
export const ANTIGRAVITY_APP_DATA_DIR_NAME = "antigravity-cli";

/** Token file agy writes inside `antigravity-cli` when file storage is forced. */
export const ANTIGRAVITY_TOKEN_FILE_NAME = "antigravity-oauth-token";

/** Every agy launcher kind the app starts for a folder account. */
export const AGY_LAUNCHER_KINDS = [
  "crewmate",
  "seat",
  "login",
  "sign-in-check",
  "offer-check",
  "logout",
  "usage",
] as const;

export type AgyLauncherKind = (typeof AGY_LAUNCHER_KINDS)[number];

/** The account's isolated home directory (`<accountDir>/home`), used as HOME for the allowance read's sign-in check and report. */
export function antigravityAccountHome(accountDir: string): string {
  return join(accountDir, "home");
}

/** The account's isolated `.gemini` directory (`<accountDir>/home/.gemini`). */
export function antigravityGeminiDir(accountDir: string): string {
  return join(antigravityAccountHome(accountDir), ".gemini");
}

/** The account's `antigravity-cli` directory inside its `.gemini` directory. */
export function antigravityAppDataDir(geminiDir: string): string {
  return join(geminiDir, ANTIGRAVITY_APP_DATA_DIR_NAME);
}

/** The token file path inside a `.gemini` directory. Never read; only existence is checked. */
export function antigravityTokenFile(geminiDir: string): string {
  return join(antigravityAppDataDir(geminiDir), ANTIGRAVITY_TOKEN_FILE_NAME);
}

/**
 * Typed existence check for `<geminiDir>/antigravity-cli/antigravity-oauth-token`.
 * Infinitary never reads the file's contents; only whether a regular file exists.
 */
export function hasAntigravityTokenFile(geminiDir: string): boolean {
  try {
    return statSync(antigravityTokenFile(geminiDir)).isFile();
  } catch {
    return false;
  }
}

/**
 * Returns the account's `.gemini` folder when the account owns a folder sign-in,
 * or undefined for a legacy account still on the Terminal's Keychain sign-in.
 */
export function readAntigravityFolder(accountDir: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(join(accountDir, ANTIGRAVITY_FOLDER_FILE), "utf8"),
    );
    if (!parsed || typeof parsed !== "object") return undefined;
    return (parsed as { version?: unknown }).version === 1
      ? antigravityGeminiDir(accountDir)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Creates `<accountDir>/home/.gemini` with 0700 permissions and returns its path. */
export function ensureAntigravityFolder(accountDir: string): string {
  const home = antigravityAccountHome(accountDir);
  const geminiDir = antigravityGeminiDir(accountDir);
  mkdirSync(geminiDir, { recursive: true, mode: 0o700 });
  if (hostPlatform() !== "win32") {
    chmodSync(home, 0o700);
    chmodSync(geminiDir, 0o700);
  }
  return geminiDir;
}

/** Marks the account as owning its folder sign-in after the token file is verified. */
export function writeAntigravityFolder(accountDir: string): string {
  const geminiDir = ensureAntigravityFolder(accountDir);
  writeFileSync(join(accountDir, ANTIGRAVITY_FOLDER_FILE), JSON.stringify({ version: 1 }), {
    mode: 0o600,
  });
  return geminiDir;
}

/**
 * The base environment every agy run shares: automatic updates off (agy 1.5.23
 * to 1.5.25 turn updates off only for "true", never "1") and account info hidden.
 */
export function usageEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, AGY_CLI_DISABLE_AUTO_UPDATE: "true", AGY_CLI_HIDE_ACCOUNT_INFO: "true" };
}

/**
 * The folder inside a Terminal-sign-in account's vault folder that its
 * allowance read takes as its home, so the program finds none of the
 * person's own Antigravity settings or tool servers (`~/.gemini`).
 */
export const ANTIGRAVITY_READ_HOME = "usage-home";

// i18n-exempt: macOS folder names under a home folder
const LIBRARY = "Library";
// i18n-exempt: macOS folder names under a home folder
const KEYCHAINS = "Keychains";

/**
 * Makes a Terminal-sign-in account's read home afresh. That sign-in lives in
 * the person's login keychain, which macOS finds under the home folder's
 * `Library/Keychains`, so on macOS the home links that one folder to the
 * person's own; Windows and Linux keep the sign-in outside the home folder.
 */
export function prepareAntigravityReadHome(
  readHome: string,
  personHome: string,
  platform: NodeJS.Platform = hostPlatform(),
): void {
  removeAntigravityReadHome(readHome);
  mkdirSync(readHome, { recursive: true, mode: 0o700 });
  if (platform === "win32") return;
  chmodSync(readHome, 0o700);
  if (platform !== "darwin") return;
  const library = join(readHome, LIBRARY);
  mkdirSync(library, { mode: 0o700 });
  symlinkSync(join(personHome, LIBRARY, KEYCHAINS), join(library, KEYCHAINS), "dir");
}

/**
 * Removes a read home and whatever the program wrote in it. The keychain
 * link goes first, by itself, so nothing can reach the person's keychains
 * through it.
 */
export function removeAntigravityReadHome(readHome: string): void {
  try {
    const link = join(readHome, LIBRARY, KEYCHAINS);
    if (lstatSync(link).isSymbolicLink()) unlinkSync(link);
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
  rmSync(readHome, { recursive: true, force: true });
}

function isNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
}

/**
 * Links `link.from` (`<hostGeminiDir>/antigravity-cli/antigravity-oauth-token`)
 * to `link.to` (`<accountGeminiDir>/antigravity-cli/antigravity-oauth-token`) so
 * a seat or crewmate keeps its own real `antigravity-cli` folder and conversations
 * while sharing only the account's sign-in file without copying it.
 * Uses a file symlink on POSIX and a hard link on Windows (no admin/Developer Mode).
 */
export function applyAntigravityLink(
  link: { from: string; to: string },
  platform: NodeJS.Platform = hostPlatform(),
): void {
  const fromDir = dirname(link.from);
  try {
    if (lstatSync(fromDir).isSymbolicLink()) unlinkSync(fromDir);
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
  mkdirSync(fromDir, { recursive: true, mode: 0o700 });
  if (platform !== "win32") chmodSync(fromDir, 0o700);

  try {
    const existing = lstatSync(link.from, { bigint: true });
    if (platform !== "win32") {
      if (existing.isSymbolicLink() && readlinkSync(link.from) === link.to) return;
    } else if (existing.isFile()) {
      const target = statSync(link.to, { bigint: true });
      if (existing.dev === target.dev && existing.ino === target.ino) return;
    }
    rmSync(link.from, { recursive: true, force: true });
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }

  if (platform === "win32") {
    linkSync(link.to, link.from);
  } else {
    symlinkSync(link.to, link.from, "file");
  }
}

/**
 * Removes the token-file link inside `<hostGeminiDir>/antigravity-cli` (and any
 * leftover directory symlink) when returning to a legacy terminal login, leaving
 * `<hostGeminiDir>/antigravity-cli` and its conversations untouched.
 */
export function unlinkAntigravityToken(
  hostGeminiDir: string,
  platform: NodeJS.Platform = hostPlatform(),
): void {
  const appDataDir = antigravityAppDataDir(hostGeminiDir);
  try {
    if (lstatSync(appDataDir).isSymbolicLink()) {
      unlinkSync(appDataDir);
      return;
    }
  } catch (error) {
    if (isNotFound(error)) return;
    throw error;
  }
  const tokenPath = antigravityTokenFile(hostGeminiDir);
  try {
    const stat = lstatSync(tokenPath);
    if (stat.isSymbolicLink() || (platform === "win32" && stat.isFile() && stat.nlink > 1)) {
      unlinkSync(tokenPath);
    }
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
}

export type AgyFolderLaunchInput =
  | {
      kind: "crewmate";
      baseArgs: readonly string[];
      geminiDir: string;
      crewHome: string;
      env: NodeJS.ProcessEnv;
      platform?: NodeJS.Platform;
    }
  | {
      kind: "seat";
      baseArgs: readonly string[];
      geminiDir: string;
      seatHome: string;
      seatAgent: string;
      env: NodeJS.ProcessEnv;
      platform?: NodeJS.Platform;
    }
  | {
      kind: "login";
      baseArgs: readonly string[];
      geminiDir: string;
      env: NodeJS.ProcessEnv;
      platform?: NodeJS.Platform;
    }
  | {
      kind: "sign-in-check" | "offer-check" | "logout";
      baseArgs: readonly string[];
      geminiDir: string;
      env: NodeJS.ProcessEnv;
      platform?: NodeJS.Platform;
    }
  | {
      kind: "usage";
      baseArgs: readonly string[];
      geminiDir: string;
      env: NodeJS.ProcessEnv;
      platform?: NodeJS.Platform;
    };

export type AgyFolderLaunch = {
  args: string[];
  env: NodeJS.ProcessEnv;
  /** Present for `seat` and `crewmate`: the token-file link connecting their folder to the account's sign-in. */
  link?: { from: string; to: string };
};

/**
 * The single launch builder for every agy run on a folder account.
 * Guarantees that every launcher kind carries the account's folder (via
 * `--gemini-dir`, an `antigravity-oauth-token` link for seat/crewmate, or
 * `HOME`/`USERPROFILE` for the allowance read, which adds its own arguments), `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`,
 * and `usageEnv`'s auto-update/account-info switches.
 */
export function buildAgyFolderLaunch(input: AgyFolderLaunchInput): AgyFolderLaunch {
  const platform = input.platform ?? hostPlatform();
  const baseEnv: NodeJS.ProcessEnv = {
    ...usageEnv(input.env),
    [ANTIGRAVITY_FILE_TOKEN_ENV]: ANTIGRAVITY_FILE_TOKEN_VALUE,
  };

  switch (input.kind) {
    case "crewmate":
      return {
        args: [...input.baseArgs, "--gemini-dir", input.crewHome],
        env: baseEnv,
        link: {
          from: antigravityTokenFile(input.crewHome),
          to: antigravityTokenFile(input.geminiDir),
        },
      };
    case "seat":
      return {
        args: [...input.baseArgs, "--gemini-dir", input.seatHome, "--agent", input.seatAgent],
        env: baseEnv,
        link: {
          from: antigravityTokenFile(input.seatHome),
          to: antigravityTokenFile(input.geminiDir),
        },
      };
    case "login":
      return {
        args: [...input.baseArgs, "acp", "--login", "--gemini-dir", input.geminiDir],
        env: baseEnv,
      };
    case "sign-in-check":
    case "offer-check":
    case "logout":
      return {
        args: [...input.baseArgs, "acp", "--gemini-dir", input.geminiDir],
        env: baseEnv,
      };
    case "usage": {
      const accountHome = dirname(input.geminiDir);
      const envWithHome: NodeJS.ProcessEnv = {
        ...baseEnv,
        HOME: accountHome,
        // On Windows, agy is a Go binary and reads its home folder from USERPROFILE.
        ...(platform === "win32" ? { USERPROFILE: accountHome } : {}),
      };
      return { args: [...input.baseArgs], env: envWithHome };
    }
  }
}

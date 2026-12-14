import { describe, expect, it } from "vitest";
import { antigravityAppFound, resolveAgyExecutable } from "./agyExecutable";

/**
 * INF-9314 part 1 (windows-find-and-hide-agy): Windows checks
 * `%LOCALAPPDATA%\agy\bin` before the search path and never checks the Mac and
 * Linux folders (`~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`);
 * macOS and Linux check `~/.local/bin`, `/opt/homebrew/bin` and
 * `/usr/local/bin` before the search path.
 */

const WINDOWS_ENV: NodeJS.ProcessEnv = {
  USERPROFILE: "C:\\Users\\Ada Lovelace",
  LOCALAPPDATA: "C:\\Users\\Ada Lovelace\\AppData\\Local",
  PATH: "C:\\Windows\\System32;C:\\Windows;C:\\Users\\Ada Lovelace\\AppData\\Local\\Programs\\Git\\cmd",
};

/** A disk holding these files, compared case-insensitively on Windows. */
function windowsDisk(files: readonly string[]) {
  const held = new Set(files.map((file) => file.toLowerCase()));
  const probed: string[] = [];
  return {
    probed,
    isExecutable: (candidate: string) => {
      probed.push(candidate);
      return held.has(candidate.toLowerCase());
    },
  };
}

describe("resolveAgyExecutable on Windows", () => {
  it("finds agy.exe in %LOCALAPPDATA%\\agy\\bin when PATH lacks that folder", () => {
    const installed = "C:\\Users\\Ada Lovelace\\AppData\\Local\\agy\\bin\\agy.exe";
    const disk = windowsDisk([installed]);
    expect(
      resolveAgyExecutable(WINDOWS_ENV, {
        platform: "win32",
        isExecutable: disk.isExecutable,
      }),
    ).toBe(installed);
  });

  it("checks %LOCALAPPDATA%\\agy\\bin before PATH and never checks Mac or Linux folders", () => {
    const installed = "C:\\Users\\Ada Lovelace\\AppData\\Local\\agy\\bin\\agy.exe";
    const customDir = "D:\\Tools\\agy";
    const disk = windowsDisk([`${customDir}\\agy.exe`]);
    const found = resolveAgyExecutable(
      { ...WINDOWS_ENV, PATH: `${WINDOWS_ENV.PATH};${customDir}` },
      { platform: "win32", isExecutable: disk.isExecutable },
    );
    expect(found).toBe(`${customDir}\\agy.exe`);
    expect(disk.probed[0]).toBe(installed);
    expect(
      disk.probed.some(
        (p) => p.includes(".local") || p.includes("homebrew") || p.includes("\\usr\\local\\bin"),
      ),
    ).toBe(false);
  });

  it("refuses a copy inside app.asar on Windows", () => {
    const asarDir =
      "C:\\Users\\Ada Lovelace\\AppData\\Local\\Programs\\Infinitary\\resources\\app.asar\\bin";
    const disk = windowsDisk([`${asarDir}\\agy.exe`]);
    expect(
      resolveAgyExecutable(
        { ...WINDOWS_ENV, PATH: asarDir },
        { platform: "win32", isExecutable: disk.isExecutable },
      ),
    ).toBe(undefined);
  });
});

describe("resolveAgyExecutable on macOS and Linux", () => {
  it("keeps ~/.local/bin, /opt/homebrew/bin, /usr/local/bin before PATH", () => {
    const env: NodeJS.ProcessEnv = {
      HOME: "/Users/ada",
      PATH: "/custom/bin:/usr/bin",
    };
    const probed: string[] = [];
    const found = resolveAgyExecutable(env, {
      platform: "darwin",
      isExecutable: (candidate) => {
        probed.push(candidate);
        return candidate === "/custom/bin/agy";
      },
    });
    expect(found).toBe("/custom/bin/agy");
    expect(probed).toEqual([
      "/Users/ada/.local/bin/agy",
      "/opt/homebrew/bin/agy",
      "/usr/local/bin/agy",
      "/custom/bin/agy",
    ]);
  });
});

/**
 * Intent: the captain's ask after a person with Google's Antigravity app
 * could not add Antigravity - say so when the app or IDE is there without
 * `agy`. Google's install page puts the app in Applications on macOS
 * (`Antigravity.dmg`, `Antigravity IDE.dmg`) and names no folder on Windows
 * or Linux, so only macOS is read.
 */
describe("antigravityAppFound", () => {
  const MAC_ENV: NodeJS.ProcessEnv = { HOME: "/Users/ada" };
  const folders = (held: Record<string, readonly string[]>) => {
    const read: string[] = [];
    return {
      read,
      listFolder: (folder: string) => {
        read.push(folder);
        return held[folder] ?? [];
      },
    };
  };

  it("finds Google's Antigravity app in /Applications on macOS", () => {
    const disk = folders({ "/Applications": ["Safari.app", "Antigravity.app"] });
    expect(antigravityAppFound(MAC_ENV, { platform: "darwin", ...disk })).toBe(true);
  });

  it("finds Antigravity IDE in the person's own Applications folder on macOS", () => {
    const disk = folders({ "/Users/ada/Applications": ["Antigravity IDE.app"] });
    expect(antigravityAppFound(MAC_ENV, { platform: "darwin", ...disk })).toBe(true);
  });

  it("finds nothing on macOS when neither Applications folder holds it", () => {
    const disk = folders({ "/Applications": ["Visual Studio Code.app", "Antigravity.dmg"] });
    expect(antigravityAppFound(MAC_ENV, { platform: "darwin", ...disk })).toBe(false);
    expect(disk.read).toEqual(["/Applications", "/Users/ada/Applications"]);
  });

  it("reads no folder on Windows or Linux", () => {
    for (const platform of ["win32", "linux"] as const) {
      const disk = folders({ "/Applications": ["Antigravity.app"] });
      expect(antigravityAppFound(MAC_ENV, { platform, ...disk })).toBe(false);
      expect(disk.read).toEqual([]);
    }
  });
});

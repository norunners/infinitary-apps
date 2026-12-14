import { win32 } from "node:path";
import { describe, expect, it } from "vitest";
import { missingWindowsProgram } from "./windowsProgram";

/**
 * docs/hooks.md, "Where it runs": on Windows a hook line's last command's
 * program is looked up as cmd.exe would find it before the line runs, since
 * cmd.exe answers a missing program with exit 1, as a hook's own failure.
 * The files below stand in for a PC's disk.
 */

const FILES = new Set(
  [
    "C:\\Program Files\\Acme\\command-guard.exe",
    "C:\\Windows\\System32\\cmd.exe",
    "C:\\Windows\\System32\\whoami.exe",
    "C:\\tools\\guard.cmd",
    "C:\\Program Files\\nodejs\\node.exe",
    "C:\\work\\local-check.bat",
    "C:\\work\\scripts\\lint.cmd",
    "\\\\fileserver\\share\\guard.exe",
  ].map((path) => path.toLowerCase()),
);

const look = {
  cwd: "C:\\work",
  env: {
    PATH: 'C:\\Windows\\System32;"C:\\Program Files\\nodejs";;C:\\tools',
    PATHEXT: ".COM;.EXE;.BAT;.CMD",
  },
  // Off Windows, Node joins a folder and a name with a forward slash.
  isFile: async (path: string) => FILES.has(win32.normalize(path).toLowerCase()),
};

const missing = (line: string) => missingWindowsProgram(line, look);

describe("a hook line's program on Windows", () => {
  it.each([
    [
      '"C:\\Program Files\\NoSuchVendor\\command-guard.exe"',
      "C:\\Program Files\\NoSuchVendor\\command-guard.exe",
    ],
    [
      '"C:\\Program Files\\Acme\\missing-guard.exe" --check',
      "C:\\Program Files\\Acme\\missing-guard.exe",
    ],
    ["C:\\no-such-folder\\guard.exe", "C:\\no-such-folder\\guard.exe"],
    ["C:/no-such-folder/guard.exe", "C:/no-such-folder/guard.exe"],
    ["C:\\Program Files\\Acme\\command-guard.exe --check", "C:\\Program"],
    ["acme-guard --check", "acme-guard"],
    ['"acme-guard"', "acme-guard"],
    ["scripts\\missing.cmd", "scripts\\missing.cmd"],
    ["\\\\fileserver\\share\\other.exe", "\\\\fileserver\\share\\other.exe"],
  ])("finds no program for %s", async (line, program) => {
    expect(await missing(line)).toBe(program);
  });

  it.each([
    ['"C:\\Program Files\\Acme\\command-guard.exe" --check', "an absolute path"],
    ["C:\\tools\\guard", "an absolute path without its ending, which PATHEXT adds"],
    ["whoami /all", "a name on the search path, with its ending"],
    ['node -e "process.exit(1)"', "a name in a quoted folder of the search path"],
    ["guard.cmd", "a name with its ending, on the search path"],
    ["local-check", "a name in the working folder, before the search path"],
    ["scripts\\lint", "a path relative to the working folder"],
    ["\\\\fileserver\\share\\guard.exe", "a network path"],
  ])("finds %s (%s)", async (line) => {
    expect(await missing(line)).toBeUndefined();
  });

  it.each([
    ["exit 3", "one of cmd.exe's own commands"],
    ["echo.", "cmd.exe's own command before the dot that ends its name"],
    ["cd..", "cmd.exe's own command before the dots that end its name"],
    ["@echo off & exit /b 1", "the last command, one of cmd.exe's own"],
    ["if exist C:\\x\\guard.exe (C:\\x\\guard.exe) else (exit 0)", "a condition, cmd.exe's own"],
    ['"%ProgramFiles%\\Acme\\missing.exe"', "a variable, which expands inside quotes too"],
    ["%GUARD% --check", "a variable"],
    ["acme^-guard", "an escape"],
    ["C:guard.exe", "a path relative to a drive's own folder"],
    [":: a comment", "a comment"],
    ["", "no command at all"],
  ])("leaves %s to cmd.exe (%s)", async (line) => {
    expect(await missing(line)).toBeUndefined();
  });

  it("looks up only the last command, whose exit code is the line's", async () => {
    const guard = '"C:\\Program Files\\NoSuchVendor\\command-guard.exe"';
    expect(await missing(`${guard} & exit 0`)).toBeUndefined();
    expect(await missing(`echo checking & ${guard}`)).toBe(
      "C:\\Program Files\\NoSuchVendor\\command-guard.exe",
    );
    expect(await missing(`echo {} | ${guard} --stdin`)).toBe(
      "C:\\Program Files\\NoSuchVendor\\command-guard.exe",
    );
    expect(await missing(`whoami && ${guard}`)).toBe(
      "C:\\Program Files\\NoSuchVendor\\command-guard.exe",
    );
    expect(await missing(`(echo a & ${guard})`)).toBe(
      "C:\\Program Files\\NoSuchVendor\\command-guard.exe",
    );
  });

  it("leaves a name or relative path after another command to cmd.exe, which an earlier cd or set can move", async () => {
    expect(await missing("cd /d C:\\elsewhere & guard-here")).toBeUndefined();
    expect(await missing("set PATH=C:\\elsewhere;%PATH% & acme-guard")).toBeUndefined();
    expect(await missing("pushd C:\\elsewhere && bin\\guard.exe")).toBeUndefined();
  });

  it("reads only the first line, which is all cmd.exe /c runs", async () => {
    expect(await missing("acme-guard\necho second")).toBe("acme-guard");
    expect(await missing("echo first\r\nacme-guard")).toBeUndefined();
  });

  it("reads a separator inside quotes or after an escape as part of the line", async () => {
    expect(await missing('"C:\\Program Files\\Acme\\command-guard.exe" "a & b"')).toBeUndefined();
    expect(
      await missing('"C:\\Program Files\\Acme\\command-guard.exe" a ^& acme-guard'),
    ).toBeUndefined();
  });

  it("looks only where cmd.exe looks when PATH and PATHEXT are unset", async () => {
    const bare = { cwd: "C:\\work", env: {}, isFile: look.isFile };
    expect(await missingWindowsProgram("local-check", bare)).toBeUndefined();
    expect(await missingWindowsProgram("whoami", bare)).toBe("whoami");
  });
});

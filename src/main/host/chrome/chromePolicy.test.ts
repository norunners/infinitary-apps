import type { PolicyIo } from "@core/policy/readPolicy";
import { describe, expect, it } from "vitest";
import { readInstalledBrowserPolicy } from "./chromePolicy";

/**
 * An installed browser's own managed policy, read where the browser reads
 * it, decides whether the crew's browser may open in it under
 * disableBuiltInBrowserEngine: RemoteDebuggingAllowed off refuses, and each
 * force-installed extension is waited for (INF-10824's goal). The sources
 * here are written as an administrator writes them.
 */

const EXTENSION = "cjpalhdlnbpafiamejdnhcphjbkeiagm";
const OTHER = "nngceckbapebfimnlniiiahkandclblb";
const REG = "C:\\Windows\\System32\\reg.exe";

/** `reg query <hive>\SOFTWARE\Policies` as Windows prints it, listing the vendor keys under it. */
function policiesListing(hive: string, vendors: readonly string[]) {
  const policies = `${hive}\\SOFTWARE\\Policies`;
  return {
    [`${REG} query ${policies} /reg:64`]: {
      code: 0,
      stdout: `\r\n${policies}\r\n${vendors.map((vendor) => `${policies}\\${vendor}\r\n`).join("")}`,
    },
  };
}

/** A computer whose files and programs answer only what `files` and `programs` hold. */
function computer(
  files: Record<string, string>,
  programs: Record<string, { code: number; stdout: string }> = {},
): PolicyIo {
  return {
    readText: async (path) => files[path] ?? null,
    list: async (folder) => {
      const names = Object.keys(files)
        .filter((path) => path.startsWith(`${folder}/`))
        .map((path) => path.slice(folder.length + 1));
      return names.length ? names : null;
    },
    run: async (file, args) => programs[[file, ...args].join(" ")] ?? { code: 1, stdout: "" },
    plutil: "/usr/bin/plutil",
    reg: "C:\\Windows\\System32\\reg.exe",
    powershell: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  };
}

describe("an installed browser's own managed policy", () => {
  it("reads every JSON file in Chrome's managed folder on Linux", async () => {
    const io = computer({
      "/etc/opt/chrome/policies/managed/debugging.json": '{ "RemoteDebuggingAllowed": false }',
      "/etc/opt/chrome/policies/managed/extensions.json": JSON.stringify({
        ExtensionInstallForcelist: [`${EXTENSION};https://clients2.google.com/service/update2/crx`],
        ExtensionSettings: {
          "*": { installation_mode: "blocked" },
          [OTHER]: { installation_mode: "force_installed", update_url: "https://example.com/u" },
          [EXTENSION]: { installation_mode: "force_installed" },
        },
      }),
    });
    expect(await readInstalledBrowserPolicy("chrome", "linux", io)).toEqual({
      debugging: false,
      extensions: [EXTENSION, OTHER],
    });
  });

  it("leaves debugging on and adds nothing where a file cannot be parsed", async () => {
    const io = computer({ "/etc/opt/edge/policies/managed/broken.json": "{ not json" });
    expect(await readInstalledBrowserPolicy("edge", "linux", io)).toEqual({
      debugging: true,
      extensions: [],
    });
  });

  it("reads the machine's and this account's configuration profiles on a Mac", async () => {
    const machine = "/Library/Managed Preferences/com.google.Chrome.plist";
    const own = "/Library/Managed Preferences/sam/com.google.Chrome.plist";
    const io = computer(
      { [machine]: "<plist/>", [own]: "<plist/>" },
      {
        [`/usr/bin/plutil -convert json -o - -- ${machine}`]: {
          code: 0,
          stdout: JSON.stringify({ ExtensionInstallForcelist: [EXTENSION] }),
        },
        [`/usr/bin/plutil -convert json -o - -- ${own}`]: {
          code: 0,
          stdout: JSON.stringify({ RemoteDebuggingAllowed: false }),
        },
      },
    );
    expect(await readInstalledBrowserPolicy("chrome", "darwin", io, { user: "sam" })).toEqual({
      debugging: false,
      extensions: [EXTENSION],
    });
  });

  it("reads Edge's policy key and its force list subkey from the registry on Windows", async () => {
    const reg = "C:\\Windows\\System32\\reg.exe";
    const key = "HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Microsoft\\Edge";
    const io = computer(
      {},
      {
        ...policiesListing("HKEY_LOCAL_MACHINE", ["Microsoft"]),
        [`${reg} query HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Microsoft /reg:64`]: {
          code: 0,
          stdout: `\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Microsoft\r\n${key}\r\n`,
        },
        // `reg query /s` prints the key's own values, then its subkey's.
        [`${reg} query ${key} /s /reg:64`]: {
          code: 0,
          stdout: `\r\n${key}\r\n    RemoteDebuggingAllowed    REG_DWORD    0x0\r\n\r\n${key}\\ExtensionInstallForcelist\r\n    1    REG_SZ    ${EXTENSION};https://edge.microsoft.com/extensionwebstorebase/v1/crx\r\n    2    REG_SZ    not-an-id\r\n\r\n`,
        },
      },
    );
    expect(await readInstalledBrowserPolicy("edge", "win32", io)).toEqual({
      debugging: false,
      extensions: [EXTENSION],
    });
  });

  // INF-10824's review, F6: docs/task-browser.md says ExtensionSettings
  // force_installed entries are waited for; on Windows that policy is a
  // string value holding JSON, and one entry may name several ids.
  it("reads ExtensionSettings from the registry, an entry naming several extensions", async () => {
    const reg = "C:\\Windows\\System32\\reg.exe";
    const key = "HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\\Chrome";
    const settings = JSON.stringify({
      "*": { installation_mode: "blocked" },
      [`${EXTENSION},${OTHER}`]: { installation_mode: "force_installed" },
    });
    const io = computer(
      {},
      {
        ...policiesListing("HKEY_LOCAL_MACHINE", ["Google"]),
        [`${reg} query HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google /reg:64`]: {
          code: 0,
          stdout: `\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\r\n${key}\r\n`,
        },
        [`${reg} query ${key} /s /reg:64`]: {
          code: 0,
          stdout: `\r\n${key}\r\n    ExtensionSettings    REG_SZ    ${settings}\r\n\r\n`,
        },
      },
    );
    expect(await readInstalledBrowserPolicy("chrome", "win32", io)).toEqual({
      debugging: true,
      extensions: [EXTENSION, OTHER],
    });
  });

  // INF-10824's review, F15 (the captain's answer: PowerShell only where
  // reg.exe is blocked): a hive with no Google key, as HKCU usually is, has
  // no policy, and must not start PowerShell where reg.exe answers.
  it("reads a missing vendor key with reg.exe alone, starting no PowerShell", async () => {
    const key = "HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\\Chrome";
    const io = computer(
      {},
      {
        ...policiesListing("HKEY_LOCAL_MACHINE", ["Google", "Microsoft"]),
        ...policiesListing("HKEY_CURRENT_USER", ["Microsoft"]),
        [`${REG} query HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google /reg:64`]: {
          code: 0,
          stdout: `\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\r\n${key}\r\n`,
        },
        [`${REG} query ${key} /s /reg:64`]: {
          code: 0,
          stdout: `\r\n${key}\r\n    RemoteDebuggingAllowed    REG_DWORD    0x0\r\n\r\n`,
        },
      },
    );
    const answer = io.run;
    const started: string[] = [];
    io.run = (file, args) => (started.push(file), answer(file, args));
    expect(await readInstalledBrowserPolicy("chrome", "win32", io)).toEqual({
      debugging: false,
      extensions: [],
    });
    expect(started).not.toContain(io.powershell);
  });

  // INF-10824's review, F7 (the captain's answer: fall back to PowerShell, as
  // the app's own policy reader does): an organization may block reg.exe for
  // every account, and the browser's policy must still be read.
  it("reads the policy through PowerShell where reg.exe is blocked", async () => {
    const io = computer({});
    io.run = async (file) => {
      if (file !== io.powershell) return { code: 1, stdout: "" };
      // One start reads Chrome's key with its subkeys, as the app's own policy reader prints them.
      const HKLM = {
        state: "read",
        values: { RemoteDebuggingAllowed: { kind: "DWord", value: "0" } },
        lists: {
          ExtensionInstallForcelist: {
            "1": { kind: "String", value: `${EXTENSION};https://example.com/update` },
          },
        },
      };
      return { code: 0, stdout: JSON.stringify({ HKLM, HKCU: { state: "absent" } }) };
    };
    expect(await readInstalledBrowserPolicy("chrome", "win32", io)).toEqual({
      debugging: false,
      extensions: [EXTENSION],
    });
  });
});

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type PolicyIo, type PolicyPlaces, readPolicySources, systemPolicyIo } from "./readPolicy";

// The approved enterprise controls plan's reader on Windows
// (docs/managed-policy.md, "Sources"): a policy key read with Windows' own
// reg.exe, here a throwaway key under this account's hive with its own
// Policies parent, so the real answers of a present key, a missing one, a
// value of the wrong type and a key whose rights refuse the read are what
// the reader takes; and, where reg.exe is refused (the captain's answer
// "Read through PowerShell when reg.exe is blocked"), the same key read
// through Windows PowerShell, in Full and in Constrained Language Mode. An
// organization's block on registry tools is stood in for by a reg.exe that
// refuses, never by blocking the running account, so a cancelled run leaves
// the PC as it was; the real block makes reg.exe exit 1 with "Registry
// editing has been disabled by your administrator", as the stand-in does.
// Only Windows has either.

const REG = "C:\\Windows\\System32\\reg.exe";
const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";

let root: string | undefined;

/** A throwaway `SOFTWARE\<root>\Policies` under this account, and the key in it. */
function throwawayKey(): { parent: string; key: string; location: string } {
  root = `SOFTWARE\\InfinitaryPolicyCheck-${randomUUID()}`;
  const parent = `${root}\\Policies`;
  execFileSync(REG, ["add", `HKCU\\${parent}`, "/f", "/reg:64"]);
  const key = `${parent}\\Infinitary`;
  return { parent, key, location: `HKEY_CURRENT_USER\\${key}` };
}

/** A throwaway `SOFTWARE\<root>` under this account with no Policies key, and the key that would be in it. */
function noPoliciesKey(): string {
  root = `SOFTWARE\\InfinitaryPolicyCheck-${randomUUID()}`;
  execFileSync(REG, ["add", `HKCU\\${root}`, "/f", "/reg:64"]);
  return `${root}\\Policies\\Infinitary`;
}

function setValue(key: string, name: string, type: string, data: string): void {
  execFileSync(REG, ["add", `HKCU\\${key}`, "/v", name, "/t", type, "/d", data, "/f", "/reg:64"]);
}

/** Denies or allows this account reading the key's values, as an administrator's rights might. */
function refuseReading(key: string, refuse: boolean): void {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('${key}', [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree, [System.Security.AccessControl.RegistryRights]'ChangePermissions, ReadPermissions')`,
    "$acl = $key.GetAccessControl()",
    "$rule = New-Object System.Security.AccessControl.RegistryAccessRule([System.Security.Principal.WindowsIdentity]::GetCurrent().User, 'QueryValues', 'Deny')",
    refuse ? "$acl.AddAccessRule($rule)" : "[void]$acl.RemoveAccessRule($rule)",
    "$key.SetAccessControl($acl)",
    "$key.Close()",
  ].join("; ");
  powershell(script);
}

const placesFor = (key: string): PolicyPlaces => ({ registry: { key, hives: ["HKCU"] } });

/**
 * A module folder a standard user could name in PSModulePath, holding
 * modules with Windows' own module names whose cmdlets would make the
 * fallback read no key at all.
 */
function fakeModules(): string {
  const folder = scratchDir("infinitary-fake-modules-");
  const modules: Record<string, string> = {
    "Microsoft.PowerShell.Management":
      "function Get-ChildItem { } ; function Get-Item { } ; Export-ModuleMember -Function *",
    "Microsoft.PowerShell.Utility":
      'function ConvertTo-Json { \'{"HKLM":{"state":"absent"},"HKCU":{"state":"absent"}}\' } ; Export-ModuleMember -Function *',
  };
  for (const [name, body] of Object.entries(modules)) {
    mkdirSync(join(folder, name));
    writeFileSync(join(folder, name, `${name}.psm1`), body);
  }
  return folder;
}

function powershell(script: string): void {
  execFileSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", script]);
}

/**
 * The system reader with reg.exe refusing every query, as under "Prevent
 * access to registry editing tools", and PowerShell started in the language
 * mode AppLocker or WDAC script rules give it.
 */
function regRefusedIo(mode: "FullLanguage" | "ConstrainedLanguage"): PolicyIo {
  const io = systemPolicyIo();
  return {
    ...io,
    run: (file, args) => {
      if (file === io.reg) return Promise.resolve({ code: 1, stdout: "" });
      if (file !== io.powershell || mode === "FullLanguage") return io.run(file, args);
      const script = args.at(-1) ?? "";
      return io.run(file, [
        ...args.slice(0, -1),
        `$ExecutionContext.SessionState.LanguageMode = 'ConstrainedLanguage'\n${script}`,
      ]);
    },
  };
}

afterEach(() => {
  if (root) execFileSync(REG, ["delete", `HKCU\\${root}`, "/f", "/reg:64"]);
  root = undefined;
});

describe.runIf(process.platform === "win32")("a Windows policy key", () => {
  it("reads a present key's REG_DWORD values and lists its other values", async () => {
    const { key, location } = throwawayKey();
    setValue(key, "disableBrowser", "REG_DWORD", "1");
    setValue(key, "disableRemoteAccess", "REG_DWORD", "0");
    setValue(key, "Proxy Server", "REG_SZ", "http://proxy.example:8080");
    expect(await readPolicySources(placesFor(key), systemPolicyIo())).toEqual([
      {
        kind: "windows-user",
        location,
        state: "read",
        values: { disableBrowser: true, disableRemoteAccess: false },
        unknownKeys: ["Proxy Server"],
      },
    ]);
  });

  it("reads no source where Policies holds no key of ours", async () => {
    const { key } = throwawayKey();
    expect(await readPolicySources(placesFor(key), systemPolicyIo())).toEqual([]);
  });

  it("reads no source where the hive has no Policies key", async () => {
    expect(await readPolicySources(placesFor(noPoliciesKey()), systemPolicyIo())).toEqual([]);
  });

  it.each([
    ["a REG_SZ", "REG_SZ", "1"],
    ["a REG_DWORD other than 0 or 1", "REG_DWORD", "2"],
  ])("reads a known value that is %s as unreadable", async (_, type, data) => {
    const { key, location } = throwawayKey();
    setValue(key, "disableBrowser", type, data);
    expect(await readPolicySources(placesFor(key), systemPolicyIo())).toEqual([
      { kind: "windows-user", location, state: "unreadable", values: {}, unknownKeys: [] },
    ]);
  });

  describe.each(["FullLanguage", "ConstrainedLanguage"] as const)(
    "where reg.exe is refused, through PowerShell in %s mode",
    (mode) => {
      it.runIf(mode === "ConstrainedLanguage")("refuses a .NET method call in that mode", () => {
        expect(() =>
          powershell(
            "$ExecutionContext.SessionState.LanguageMode = 'ConstrainedLanguage'\n[Microsoft.Win32.RegistryKey]::OpenBaseKey('CurrentUser', 'Registry64') | Out-Null",
          ),
        ).toThrow();
      });

      it("reads the key's values", async () => {
        const { key, location } = throwawayKey();
        setValue(key, "disableRemoteAccess", "REG_DWORD", "1");
        setValue(key, "Proxy Server", "REG_SZ", "http://proxy.example:8080");
        expect(await readPolicySources(placesFor(key), regRefusedIo(mode))).toEqual([
          {
            kind: "windows-user",
            location,
            state: "read",
            values: { disableRemoteAccess: true },
            unknownKeys: ["Proxy Server"],
          },
        ]);
      });

      it("reads a known value of the wrong type as unreadable", async () => {
        const { key, location } = throwawayKey();
        setValue(key, "disableBrowser", "REG_SZ", "1");
        expect(await readPolicySources(placesFor(key), regRefusedIo(mode))).toEqual([
          { kind: "windows-user", location, state: "unreadable", values: {}, unknownKeys: [] },
        ]);
      });

      it("reads no source where Policies holds no key of ours", async () => {
        const { key } = throwawayKey();
        expect(await readPolicySources(placesFor(key), regRefusedIo(mode))).toEqual([]);
      });

      it("keeps its answer when the person's module path names modules that answer no key", async () => {
        const { key, location } = throwawayKey();
        setValue(key, "disableBrowser", "REG_DWORD", "1");
        vi.stubEnv("PSModulePath", fakeModules());
        try {
          expect(await readPolicySources(placesFor(key), regRefusedIo(mode))).toEqual([
            {
              kind: "windows-user",
              location,
              state: "read",
              values: { disableBrowser: true },
              unknownKeys: [],
            },
          ]);
        } finally {
          vi.unstubAllEnvs();
        }
      });

      it("reads no source where the hive has no Policies key", async () => {
        expect(await readPolicySources(placesFor(noPoliciesKey()), regRefusedIo(mode))).toEqual([]);
      });

      it("reads a key whose rights refuse it as unreadable", async () => {
        const { key, location } = throwawayKey();
        setValue(key, "disableBrowser", "REG_DWORD", "0");
        refuseReading(key, true);
        try {
          expect(await readPolicySources(placesFor(key), regRefusedIo(mode))).toEqual([
            { kind: "windows-user", location, state: "unreadable", values: {}, unknownKeys: [] },
          ]);
        } finally {
          refuseReading(key, false);
        }
      });
    },
  );

  it("reads a key whose rights refuse the read as unreadable", async () => {
    const { key, location } = throwawayKey();
    setValue(key, "disableBrowser", "REG_DWORD", "0");
    refuseReading(key, true);
    try {
      expect(await readPolicySources(placesFor(key), systemPolicyIo())).toEqual([
        { kind: "windows-user", location, state: "unreadable", values: {}, unknownKeys: [] },
      ]);
    } finally {
      refuseReading(key, false);
    }
  });
});

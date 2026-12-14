import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  POLICY_REGISTRY_KEY,
  type PolicyIo,
  type PolicyPlaces,
  policyPlacesFor,
  powershellEnv,
  readPolicySources,
  registryObject,
  systemPolicyIo,
} from "./readPolicy";

// The approved enterprise controls plan's reader (docs/managed-policy.md,
// "Sources" and "The strictest value wins"): the policy file and its drop-in
// folder on real files, and the Windows policy keys from `reg query`'s own
// answers, with a source that is there but cannot be read reading unreadable
// (the captain's answer "unreadable") and one that is not there absent.

const MACHINE = "HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Infinitary";
const USER = "HKEY_CURRENT_USER\\SOFTWARE\\Policies\\Infinitary";
const MACHINE_POLICIES = "HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies";
const USER_POLICIES = "HKEY_CURRENT_USER\\SOFTWARE\\Policies";
const REGISTRY: PolicyPlaces = {
  registry: { key: POLICY_REGISTRY_KEY, hives: ["HKLM", "HKCU"] },
};

/**
 * `reg query` as Windows answers it, by the key asked: its output lines and
 * exit code. A key that is missing and one that is refused both exit 1.
 */
type RegAnswers = Record<string, { code: number; stdout: string }>;

const NOT_FOUND = {
  code: 1,
  stdout: "",
};

/** The Policies key's listing, naming the subkeys it holds. */
function policies(hive: "HKEY_LOCAL_MACHINE" | "HKEY_CURRENT_USER", ...subkeys: string[]) {
  return {
    code: 0,
    stdout: ["", ...subkeys.map((name) => `${hive}\\SOFTWARE\\Policies\\${name}`), ""].join("\r\n"),
  };
}

/** Where reg is blocked, what Windows PowerShell prints for the keys by hive, or how it fails. */
type PowerShellAnswer = { code: number; stdout: string };

function registryIo(
  answers: RegAnswers,
  powershell: PowerShellAnswer = { code: 1, stdout: "" },
): PolicyIo & { asked: string[][] } {
  const asked: string[][] = [];
  const io = {
    ...systemPolicyIo(),
    reg: "C:\\Windows\\System32\\reg.exe",
    powershell: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    asked,
    run: async (file: string, args: readonly string[]) => {
      asked.push([file, ...args]);
      if (file === io.powershell) return powershell;
      return answers[args[1] ?? ""] ?? NOT_FOUND;
    },
  };
  return io;
}

/** What reg prints, in the system's language, where an organization blocked it. */
const BLOCKED = { code: 1, stdout: "" };

describe("the policy file and its drop-in folder", () => {
  it("reads nothing where no file is", async () => {
    const folder = scratchDir("policy-none-");
    expect(await readPolicySources({ folders: [folder] }, systemPolicyIo())).toEqual([]);
  });

  it("reads the file, then the drop-in's .json files by name, listing unknown keys", async () => {
    const folder = scratchDir("policy-files-");
    writeFileSync(join(folder, "managed-policy.json"), '{"disableBrowser": true}\n');
    const dropIn = join(folder, "managed-policy.d");
    mkdirSync(dropIn);
    writeFileSync(join(dropIn, "50-remote.json"), '{"disableRemoteAccess": false}');
    writeFileSync(
      join(dropIn, "10-team.json"),
      '{"disableRemoteAccess": true, "allowTelemetry": false, "proxy": "http://example"}',
    );
    writeFileSync(join(dropIn, "README.txt"), "not a source");
    expect(await readPolicySources({ folders: [folder] }, systemPolicyIo())).toEqual([
      {
        kind: "file",
        location: join(folder, "managed-policy.json"),
        state: "read",
        values: { disableBrowser: true },
        unknownKeys: [],
      },
      {
        kind: "drop-in",
        location: join(dropIn, "10-team.json"),
        state: "read",
        values: { disableRemoteAccess: true },
        unknownKeys: ["allowTelemetry", "proxy"],
      },
      {
        kind: "drop-in",
        location: join(dropIn, "50-remote.json"),
        state: "read",
        values: { disableRemoteAccess: false },
        unknownKeys: [],
      },
    ]);
  });

  it.each([
    ["not JSON", "{ disableBrowser: true"],
    ["not an object", "[true]"],
    ["a known key that is a string", '{"disableBrowser": "true"}'],
    ["a known key that is a number", '{"disableRemoteAccess": 1}'],
  ])("reads a file that is %s as unreadable, with nothing taken from it", async (_, text) => {
    const folder = scratchDir("policy-broken-");
    writeFileSync(join(folder, "managed-policy.json"), text);
    expect(await readPolicySources({ folders: [folder] }, systemPolicyIo())).toEqual([
      {
        kind: "file",
        location: join(folder, "managed-policy.json"),
        state: "unreadable",
        values: {},
        unknownKeys: [],
      },
    ]);
  });

  it("reads a policy file it cannot open as unreadable", async () => {
    const folder = scratchDir("policy-folder-");
    // A folder where the file should be: present, and no read gives its text.
    mkdirSync(join(folder, "managed-policy.json"));
    expect(await readPolicySources({ folders: [folder] }, systemPolicyIo())).toEqual([
      {
        kind: "file",
        location: join(folder, "managed-policy.json"),
        state: "unreadable",
        values: {},
        unknownKeys: [],
      },
    ]);
  });
});

describe("the Windows policy keys", () => {
  it("reads both keys' REG_DWORD values in the 64-bit view", async () => {
    const io = registryIo({
      [MACHINE_POLICIES]: policies("HKEY_LOCAL_MACHINE", "Microsoft", "Infinitary"),
      [USER_POLICIES]: policies("HKEY_CURRENT_USER", "Infinitary"),
      [MACHINE]: {
        code: 0,
        stdout: [
          "",
          MACHINE,
          "    disableBrowser    REG_DWORD    0x1",
          "    disableRemoteAccess    REG_DWORD    0x0",
          "    Proxy Server    REG_SZ    http://proxy.example:8080",
          "",
          `${MACHINE}\\Extensions`,
          "",
        ].join("\r\n"),
      },
      [USER]: {
        code: 0,
        stdout: ["", USER, "    disableRemoteAccess    REG_DWORD    0x1", ""].join("\r\n"),
      },
    });
    expect(await readPolicySources(REGISTRY, io)).toEqual([
      {
        kind: "windows-machine",
        location: MACHINE,
        state: "read",
        values: { disableBrowser: true, disableRemoteAccess: false },
        unknownKeys: ["Proxy Server"],
      },
      {
        kind: "windows-user",
        location: USER,
        state: "read",
        values: { disableRemoteAccess: true },
        unknownKeys: [],
      },
    ]);
    expect(io.asked).toEqual(
      expect.arrayContaining([
        ["C:\\Windows\\System32\\reg.exe", "query", MACHINE, "/reg:64"],
        ["C:\\Windows\\System32\\reg.exe", "query", USER, "/reg:64"],
      ]),
    );
  });

  it("asks only Policies of each hive on a PC with no policy key", async () => {
    const io = registryIo({
      "HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies": policies(
        "HKEY_LOCAL_MACHINE",
        "Microsoft",
        "Google",
      ),
      "HKEY_CURRENT_USER\\SOFTWARE\\Policies": policies("HKEY_CURRENT_USER", "Microsoft"),
    });
    expect(await readPolicySources(REGISTRY, io)).toEqual([]);
    expect(io.asked.map((asked) => asked[2])).toEqual([MACHINE_POLICIES, USER_POLICIES]);
  });

  it("reads a hive whose Policies neither reg nor PowerShell can list as unreadable", async () => {
    const io = registryIo({
      [USER_POLICIES]: policies("HKEY_CURRENT_USER"),
    });
    expect(await readPolicySources(REGISTRY, io)).toEqual([
      {
        kind: "windows-machine",
        location: MACHINE,
        state: "unreadable",
        values: {},
        unknownKeys: [],
      },
    ]);
  });

  it("reads a key Policies lists but neither reg nor PowerShell could read as unreadable", async () => {
    const io = registryIo({
      "HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies": policies(
        "HKEY_LOCAL_MACHINE",
        "Microsoft",
        "Infinitary",
      ),
      "HKEY_CURRENT_USER\\SOFTWARE\\Policies": policies("HKEY_CURRENT_USER"),
    });
    expect(await readPolicySources(REGISTRY, io)).toEqual([
      {
        kind: "windows-machine",
        location: MACHINE,
        state: "unreadable",
        values: {},
        unknownKeys: [],
      },
    ]);
  });

  it("reads both keys through one PowerShell start where reg is blocked, and asks reg no more", async () => {
    const io = registryIo(
      { [MACHINE_POLICIES]: BLOCKED, [USER_POLICIES]: BLOCKED },
      {
        code: 0,
        stdout:
          '{"HKLM":{"state":"read","values":{"disableBrowser":{"kind":"DWord","value":"1"},"Proxy Server":{"kind":"String","value":"http://proxy.example:8080"}}},"HKCU":{"state":"absent"}}\r\n',
      },
    );
    const machine = {
      kind: "windows-machine",
      location: MACHINE,
      state: "read",
      values: { disableBrowser: true },
      unknownKeys: ["Proxy Server"],
    };
    expect(await readPolicySources(REGISTRY, io)).toEqual([machine]);
    expect(io.asked.map(([file]) => file)).toEqual([io.reg, io.reg, io.powershell]);
    io.asked.length = 0;
    expect(await readPolicySources(REGISTRY, io)).toEqual([machine]);
    expect(io.asked.map(([file]) => file)).toEqual([io.powershell]);
  });

  it("reads through PowerShell only the hive reg could not answer", async () => {
    const io = registryIo(
      {
        [MACHINE_POLICIES]: policies("HKEY_LOCAL_MACHINE", "Microsoft"),
        [USER_POLICIES]: BLOCKED,
      },
      {
        code: 0,
        stdout:
          '{"HKCU":{"state":"read","values":{"disableRemoteAccess":{"kind":"DWord","value":"1"}}}}',
      },
    );
    expect(await readPolicySources(REGISTRY, io)).toEqual([
      {
        kind: "windows-user",
        location: USER,
        state: "read",
        values: { disableRemoteAccess: true },
        unknownKeys: [],
      },
    ]);
    const script = io.asked.find(([file]) => file === io.powershell)?.at(-1) ?? "";
    expect(script).toContain("Registry::HKEY_CURRENT_USER\\SOFTWARE\\Policies");
    expect(script).not.toContain("HKEY_LOCAL_MACHINE");
  });

  it("reads no source where reg is blocked and PowerShell finds no key", async () => {
    const io = registryIo(
      { [MACHINE_POLICIES]: BLOCKED, [USER_POLICIES]: BLOCKED },
      { code: 0, stdout: '{"HKLM":{"state":"absent"},"HKCU":{"state":"absent"}}\r\n' },
    );
    expect(await readPolicySources(REGISTRY, io)).toEqual([]);
  });

  it.each([
    ["refused", { code: 0, stdout: '{"HKLM":{"state":"refused"},"HKCU":{"state":"refused"}}\r\n' }],
    [
      "a known value of another kind",
      {
        code: 0,
        stdout:
          '{"HKLM":{"state":"read","values":{"disableRemoteAccess":{"kind":"String","value":"1"}}},"HKCU":{"state":"read","values":{"disableRemoteAccess":{"kind":"DWord","value":"2"}}}}',
      },
    ],
    ["nothing for a hive", { code: 0, stdout: '{"HKLM":{"state":"absent"}}' }],
    ["output that is not its answer", { code: 0, stdout: "Access is denied." }],
    [
      "a failed start",
      { code: 1, stdout: '{"HKLM":{"state":"absent"},"HKCU":{"state":"absent"}}' },
    ],
  ])(
    "reads a key as unreadable where reg is blocked and PowerShell answers %s",
    async (what, answer) => {
      const io = registryIo({ [MACHINE_POLICIES]: BLOCKED, [USER_POLICIES]: BLOCKED }, answer);
      const sources = await readPolicySources(REGISTRY, io);
      expect(sources.map(({ location, state }) => [location, state])).toEqual(
        (what === "nothing for a hive" ? [USER] : [MACHINE, USER]).map((location) => [
          location,
          "unreadable",
        ]),
      );
    },
  );

  it("starts PowerShell without the profiler variables and with Windows' own modules", () => {
    const shell = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
    expect(
      powershellEnv(
        {
          Path: "C:\\Windows\\System32",
          COR_ENABLE_PROFILING: "1",
          COR_PROFILER: "{0ABC}",
          Cor_Profiler_Path: "C:\\Users\\pat\\profiler.dll",
          COMPlus_EnableProfiling: "1",
          PSModulePath: "C:\\Users\\pat\\Modules",
        },
        shell,
      ),
    ).toEqual({
      Path: "C:\\Windows\\System32",
      PSModulePath: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules",
    });
  });

  it("reads a value that is not a REG_DWORD of 0 or 1 as unreadable", async () => {
    const io = registryIo({
      [MACHINE_POLICIES]: policies("HKEY_LOCAL_MACHINE", "Infinitary"),
      [USER_POLICIES]: policies("HKEY_CURRENT_USER", "Infinitary"),
      [MACHINE]: {
        code: 0,
        stdout: ["", MACHINE, "    disableBrowser    REG_SZ    1", ""].join("\r\n"),
      },
      [USER]: {
        code: 0,
        stdout: ["", USER, "    disableBrowser    REG_DWORD    0x2", ""].join("\r\n"),
      },
    });
    expect((await readPolicySources(REGISTRY, io)).map((source) => source.state)).toEqual([
      "unreadable",
      "unreadable",
    ]);
  });

  it("takes only the key's own values, never a subkey's", () => {
    const answer = [
      "",
      MACHINE,
      "    disableBrowser    REG_DWORD    0x0",
      "",
      `${MACHINE}\\Later`,
      "    disableBrowser    REG_DWORD    0x1",
      "",
    ].join("\r\n");
    expect(registryObject(answer, MACHINE)).toEqual({ disableBrowser: false });
  });
});

describe("where each system reads", () => {
  it("names only places an administrator controls", () => {
    const mac = policyPlacesFor("darwin", {});
    expect(mac.profiles?.folder).toBe("/Library/Managed Preferences");
    expect(mac.folders).toEqual(["/Library/Application Support/Infinitary"]);
    expect(mac.registry).toBeUndefined();
    expect(policyPlacesFor("win32", {})).toEqual({
      folders: ["C:\\ProgramData\\Infinitary"],
      registry: { key: "SOFTWARE\\Policies\\Infinitary", hives: ["HKLM", "HKCU"] },
    });
    expect(policyPlacesFor("linux", { HOME: "/home/someone" })).toEqual({
      folders: ["/etc/infinitary"],
    });
  });

  it("reads Windows' own shared folder whatever the environment names", () => {
    expect(policyPlacesFor("win32", { ProgramData: "C:\\Users\\someone\\own" }).folders).toEqual([
      "C:\\ProgramData\\Infinitary",
      "C:\\Users\\someone\\own\\Infinitary",
    ]);
    expect(policyPlacesFor("win32", { ProgramData: "c:\\programdata" }).folders).toEqual([
      "C:\\ProgramData\\Infinitary",
    ]);
  });

  it("reads a journey's stand-in folder instead of every system place", () => {
    const places = policyPlacesFor("win32", {}, "/scratch/policy");
    expect(places.folders).toEqual(["/scratch/policy"]);
    expect(places.profiles?.folder).toBe(join("/scratch/policy", "Managed Preferences"));
    expect(places.registry).toBeUndefined();
  });
});

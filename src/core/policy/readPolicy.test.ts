import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LIST_RULES } from "../../../tests/fixtures/policyListRules";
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
        unknownValues: [],
      },
      {
        kind: "drop-in",
        location: join(dropIn, "10-team.json"),
        state: "read",
        values: { disableRemoteAccess: true },
        unknownKeys: ["allowTelemetry", "proxy"],
        unknownValues: [],
      },
      {
        kind: "drop-in",
        location: join(dropIn, "50-remote.json"),
        state: "read",
        values: { disableRemoteAccess: false },
        unknownKeys: [],
        unknownValues: [],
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
        unknownValues: [],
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
        unknownValues: [],
      },
    ]);
  });
});

// The approved policy-locked-switches plan: Diagnostics' and the person's
// reporting connection's keys are read as every boolean key is - a JSON
// boolean, a REG_DWORD of 0 or 1 - and any other value makes the source
// unreadable.
describe.each(["disableDiagnostics", "disableUsageConnection"] as const)("the key %s", (key) => {
  it.each([true, false])("reads %s from the policy file", async (value) => {
    const folder = scratchDir("policy-key-");
    writeFileSync(join(folder, "managed-policy.json"), JSON.stringify({ [key]: value }));
    expect(await readPolicySources({ folders: [folder] }, systemPolicyIo())).toEqual([
      {
        kind: "file",
        location: join(folder, "managed-policy.json"),
        state: "read",
        values: { [key]: value },
        unknownKeys: [],
        unknownValues: [],
      },
    ]);
  });

  it.each(['"true"', "1", "null"])("reads a file setting it to %s as unreadable", async (text) => {
    const folder = scratchDir("policy-key-broken-");
    writeFileSync(join(folder, "managed-policy.json"), `{"${key}": ${text}}`);
    expect(await readPolicySources({ folders: [folder] }, systemPolicyIo())).toEqual([
      {
        kind: "file",
        location: join(folder, "managed-policy.json"),
        state: "unreadable",
        values: {},
        unknownKeys: [],
        unknownValues: [],
      },
    ]);
  });

  it.each([
    ["0x1", true],
    ["0x0", false],
  ])("reads REG_DWORD %s from the computer's policy key", async (data, value) => {
    const io = registryIo({
      [MACHINE_POLICIES]: policies("HKEY_LOCAL_MACHINE", "Infinitary"),
      [USER_POLICIES]: policies("HKEY_CURRENT_USER"),
      [MACHINE]: {
        code: 0,
        stdout: ["", MACHINE, `    ${key}    REG_DWORD    ${data}`, ""].join("\r\n"),
      },
    });
    expect(await readPolicySources(REGISTRY, io)).toEqual([
      {
        kind: "windows-machine",
        location: MACHINE,
        state: "read",
        values: { [key]: value },
        unknownKeys: [],
        unknownValues: [],
      },
    ]);
  });

  it("reads a REG_DWORD of 2 as unreadable", async () => {
    const io = registryIo({
      [MACHINE_POLICIES]: policies("HKEY_LOCAL_MACHINE", "Infinitary"),
      [USER_POLICIES]: policies("HKEY_CURRENT_USER"),
      [MACHINE]: {
        code: 0,
        stdout: ["", MACHINE, `    ${key}    REG_DWORD    0x2`, ""].join("\r\n"),
      },
    });
    expect(await readPolicySources(REGISTRY, io)).toEqual([
      {
        kind: "windows-machine",
        location: MACHINE,
        state: "unreadable",
        values: {},
        unknownKeys: [],
        unknownValues: [],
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
        // A subkey is a key the policy names, as a list may be one.
        unknownKeys: ["Proxy Server", "Extensions"],
        unknownValues: [],
      },
      {
        kind: "windows-user",
        location: USER,
        state: "read",
        values: { disableRemoteAccess: true },
        unknownKeys: [],
        unknownValues: [],
      },
    ]);
    expect(io.asked).toEqual(
      expect.arrayContaining([
        ["C:\\Windows\\System32\\reg.exe", "query", MACHINE, "/s", "/reg:64"],
        ["C:\\Windows\\System32\\reg.exe", "query", USER, "/s", "/reg:64"],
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
        unknownValues: [],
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
        unknownValues: [],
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
      unknownValues: [],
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
        unknownValues: [],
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

  it("takes the key's own values and its direct subkeys, never a deeper subkey's", () => {
    const answer = [
      "",
      MACHINE,
      "    disableBrowser    REG_DWORD    0x0",
      "",
      `${MACHINE}\\allowRemoteAccess`,
      "    1    REG_SZ    phones",
      "",
      `${MACHINE}\\allowRemoteAccess\\Later`,
      "    1    REG_SZ    computer-windows",
      "",
    ].join("\r\n");
    expect(registryObject(answer, MACHINE)).toEqual({
      disableBrowser: false,
      allowRemoteAccess: ["phones"],
    });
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

// The policy lists part of the approved enterprise plan (docs/managed-policy.md,
// "How each source holds a value"): a key may be an allow list or a block
// list, read from a JSON array, a REG_MULTI_SZ or numbered values under the key's own subkey
// (Chrome's convention), within caps of 256 items and 2,048 characters,
// with an item the key does not know listed and applied to nothing. No
// shipped key is a list yet, so these read against `LIST_RULES`.
describe("a policy list", () => {
  const fileSource = async (value: unknown) => {
    const folder = scratchDir("policy-lists-");
    writeFileSync(join(folder, "managed-policy.json"), JSON.stringify(value));
    return (await readPolicySources({ folders: [folder] }, systemPolicyIo(), LIST_RULES))[0];
  };

  it("reads a JSON array in order, each item once, listing the items the key does not know", async () => {
    expect(
      await fileSource({
        allowRemoteAccess: ["work-computers", "tablets", "phones", "work-computers"],
        blockedSites: ["ads.example.com", "not a host", "*.tracker.example"],
        disableBrowser: false,
      }),
    ).toMatchObject({
      state: "read",
      values: {
        allowRemoteAccess: ["work-computers", "phones"],
        blockedSites: ["ads.example.com", "*.tracker.example"],
        disableBrowser: false,
      },
      unknownKeys: [],
      unknownValues: [
        { key: "allowRemoteAccess", value: "tablets" },
        { key: "blockedSites", value: "not a host" },
      ],
    });
  });

  it("reads an empty array as a list that names nothing", async () => {
    expect((await fileSource({ allowRemoteAccess: [] }))?.values).toEqual({
      allowRemoteAccess: [],
    });
  });

  it("reads a list at its caps, and one past either as unreadable rather than cut", async () => {
    const host = (n: number) => `site-${n}.example.com`;
    const full = Array.from({ length: 256 }, (_, n) => host(n));
    expect((await fileSource({ blockedSites: full }))?.values.blockedSites).toHaveLength(256);
    expect((await fileSource({ blockedSites: [...full, host(256)] }))?.state).toBe("unreadable");
    const longest = `${"a".repeat(2048 - ".example.com".length)}.example.com`;
    expect(longest).toHaveLength(2048);
    expect((await fileSource({ blockedSites: [longest] }))?.state).toBe("read");
    expect((await fileSource({ blockedSites: [`a${longest}`] }))?.state).toBe("unreadable");
  });

  it.each([
    ["a list where a switch belongs", { disableBrowser: ["true"] }],
    ["a switch where a list belongs", { allowRemoteAccess: true }],
    ["one item where a list belongs", { allowRemoteAccess: "phones" }],
    ["a number in a list", { blockedSites: ["ads.example.com", 7] }],
  ])("reads %s as unreadable", async (_, value) => {
    expect(await fileSource(value)).toMatchObject({
      state: "unreadable",
      values: {},
      unknownValues: [],
    });
  });

  it("lists an unknown key whose value is an array, as the shipped keys read it", async () => {
    const folder = scratchDir("policy-lists-");
    writeFileSync(
      join(folder, "managed-policy.json"),
      JSON.stringify({ disableBrowser: true, allowPrinters: ["office"] }),
    );
    expect(await readPolicySources({ folders: [folder] }, systemPolicyIo())).toEqual([
      {
        kind: "file",
        location: join(folder, "managed-policy.json"),
        state: "read",
        values: { disableBrowser: true },
        unknownKeys: ["allowPrinters"],
        unknownValues: [],
      },
    ]);
  });

  // reg prints a multi-string's items with the spaces an administrator typed
  // around them, and an expandable string as REG_EXPAND_SZ; PowerShell keeps
  // the spaces and calls both strings, so the two readers agree only when
  // each item is trimmed and either string type is a list entry.
  it("reads a REG_MULTI_SZ and numbered values under the key's own subkey, in number order", async () => {
    const io = registryIo({
      [MACHINE_POLICIES]: policies("HKEY_LOCAL_MACHINE", "Infinitary"),
      [USER_POLICIES]: policies("HKEY_CURRENT_USER", "Infinitary"),
      [MACHINE]: {
        code: 0,
        stdout: [
          "",
          MACHINE,
          "    allowRemoteAccess    REG_MULTI_SZ    phones \\0 tablets\\0work-computers",
          "",
          `${MACHINE}\\blockedSites`,
          "    2    REG_SZ    *.tracker.example",
          "    10    REG_EXPAND_SZ    cdn.example.net",
          "    1    REG_SZ    ads.example.com",
          "",
        ].join("\r\n"),
      },
      [USER]: {
        code: 0,
        stdout: ["", USER, "    allowRemoteAccess    REG_MULTI_SZ    ", ""].join("\r\n"),
      },
    });
    expect(await readPolicySources(REGISTRY, io, LIST_RULES)).toEqual([
      {
        kind: "windows-machine",
        location: MACHINE,
        state: "read",
        values: {
          allowRemoteAccess: ["phones", "work-computers"],
          blockedSites: ["ads.example.com", "*.tracker.example", "cdn.example.net"],
        },
        unknownKeys: [],
        unknownValues: [{ key: "allowRemoteAccess", value: "tablets" }],
      },
      {
        kind: "windows-user",
        location: USER,
        state: "read",
        values: { allowRemoteAccess: [] },
        unknownKeys: [],
        unknownValues: [],
      },
    ]);
  });

  it.each([
    ["a subkey value that is not numbered", ["    first    REG_SZ    phones"]],
    ["a numbered value that is not a REG_SZ", ["    1    REG_DWORD    0x1"]],
  ])("reads a list subkey with %s as unreadable", async (_, lines) => {
    const io = registryIo({
      [MACHINE_POLICIES]: policies("HKEY_LOCAL_MACHINE", "Infinitary"),
      [USER_POLICIES]: policies("HKEY_CURRENT_USER"),
      [MACHINE]: {
        code: 0,
        stdout: ["", MACHINE, "", `${MACHINE}\\allowRemoteAccess`, ...lines, ""].join("\r\n"),
      },
    });
    expect((await readPolicySources(REGISTRY, io, LIST_RULES))[0]?.state).toBe("unreadable");
  });

  it("reads a list set both as a value and as a subkey as unreadable", async () => {
    const io = registryIo({
      [MACHINE_POLICIES]: policies("HKEY_LOCAL_MACHINE", "Infinitary"),
      [USER_POLICIES]: policies("HKEY_CURRENT_USER"),
      [MACHINE]: {
        code: 0,
        stdout: [
          "",
          MACHINE,
          "    allowRemoteAccess    REG_MULTI_SZ    phones",
          "",
          `${MACHINE}\\allowRemoteAccess`,
          "    1    REG_SZ    work-computers",
          "",
        ].join("\r\n"),
      },
    });
    expect((await readPolicySources(REGISTRY, io, LIST_RULES))[0]?.state).toBe("unreadable");
  });

  it("reads the same lists through PowerShell where reg is blocked", async () => {
    const io = registryIo(
      { [MACHINE_POLICIES]: BLOCKED, [USER_POLICIES]: BLOCKED },
      {
        code: 0,
        stdout: JSON.stringify({
          HKLM: {
            state: "read",
            values: {
              allowRemoteAccess: {
                kind: "MultiString",
                items: ["phones ", " tablets", "work-computers"],
              },
            },
            lists: {
              blockedSites: {
                "2": { kind: "String", value: "*.tracker.example" },
                "10": { kind: "String", value: "cdn.example.net" },
                "1": { kind: "String", value: " ads.example.com " },
              },
            },
          },
          HKCU: {
            state: "read",
            values: {},
            lists: { allowRemoteAccess: { first: { kind: "String", value: "phones" } } },
          },
        }),
      },
    );
    const sources = await readPolicySources(REGISTRY, io, LIST_RULES);
    expect(sources[0]).toEqual({
      kind: "windows-machine",
      location: MACHINE,
      state: "read",
      values: {
        allowRemoteAccess: ["phones", "work-computers"],
        blockedSites: ["ads.example.com", "*.tracker.example", "cdn.example.net"],
      },
      unknownKeys: [],
      unknownValues: [{ key: "allowRemoteAccess", value: "tablets" }],
    });
    expect(sources[1]?.state).toBe("unreadable");
  });
});

// The approval-modes-policy part of the approved enterprise controls plan
// (docs/managed-policy.md, "Approval modes" and "How each source holds a
// value"): `allowedApprovalModes`, an allow list of the crew's modes, and
// `autoReview`, Claude Code's `autoMode` rule lists by name, read from a
// policy file and from both Windows readers alike.
describe("the crew's approval modes and review rules", () => {
  const fileSource = async (value: unknown) => {
    const folder = scratchDir("policy-approval-");
    writeFileSync(join(folder, "managed-policy.json"), JSON.stringify(value));
    return (await readPolicySources({ folders: [folder] }, systemPolicyIo()))[0];
  };
  const RULES = {
    environment: ["Trusted source control: github.example.com/acme and its repositories"],
    soft_deny: ["Pushing to a release branch", "Deleting a cloud storage bucket"],
    hard_deny: ["Never read or copy files under ~/.ssh or ~/.aws"],
  };

  it("reads the modes and each rule list, listing a mode and a list name it does not know", async () => {
    expect(
      await fileSource({
        allowedApprovalModes: ["auto", "ask", "yolo", "auto"],
        autoReview: { ...RULES, allow: [], deny: ["Anything at all"] },
      }),
    ).toMatchObject({
      state: "read",
      values: {
        allowedApprovalModes: ["auto", "ask"],
        autoReview: { ...RULES, allow: [] },
      },
      unknownKeys: [],
      unknownValues: [
        { key: "allowedApprovalModes", value: "yolo" },
        { key: "autoReview", value: "deny" },
      ],
    });
  });

  it.each([
    ["review rules as one list", { autoReview: ["Never push to a release branch"] }],
    ["a review rule list that is one string", { autoReview: { soft_deny: "Never push" } }],
    ["a number among review rules", { autoReview: { hard_deny: ["Never push", 7] } }],
    [
      "a review rule list past its cap",
      {
        autoReview: {
          allow: Array(257)
            .fill("x")
            .map((x, n) => `${x}${n}`),
        },
      },
    ],
    ["one mode where a list belongs", { allowedApprovalModes: "ask" }],
  ])("reads %s as unreadable", async (_, value) => {
    expect(await fileSource(value)).toMatchObject({ state: "unreadable", values: {} });
  });

  const MACHINE_READ = [
    "",
    MACHINE,
    "    allowedApprovalModes    REG_MULTI_SZ    auto\\0 ask ",
    "",
    `${MACHINE}\\autoReview`,
    "    environment    REG_MULTI_SZ    Trusted source control: github.example.com/acme and its repositories",
    "    soft_deny    REG_MULTI_SZ    Pushing to a release branch\\0Deleting a cloud storage bucket",
    "    hard_deny    REG_MULTI_SZ    Never read or copy files under ~/.ssh or ~/.aws",
    "",
  ].join("\r\n");
  const READ = {
    kind: "windows-machine",
    location: MACHINE,
    state: "read",
    values: { allowedApprovalModes: ["auto", "ask"], autoReview: RULES },
    unknownKeys: [],
    unknownValues: [],
  };

  it("reads a REG_MULTI_SZ of modes and a subkey of REG_MULTI_SZ rule lists through reg", async () => {
    const io = registryIo({
      [MACHINE_POLICIES]: policies("HKEY_LOCAL_MACHINE", "Infinitary"),
      [USER_POLICIES]: policies("HKEY_CURRENT_USER"),
      [MACHINE]: { code: 0, stdout: MACHINE_READ },
    });
    expect(await readPolicySources(REGISTRY, io)).toEqual([READ]);
  });

  it("reads the same modes and rules through PowerShell where reg is blocked", async () => {
    const io = registryIo(
      { [MACHINE_POLICIES]: BLOCKED, [USER_POLICIES]: BLOCKED },
      {
        code: 0,
        stdout: JSON.stringify({
          HKLM: {
            state: "read",
            values: {
              allowedApprovalModes: { kind: "MultiString", items: ["auto", " ask "] },
            },
            lists: {
              autoReview: {
                environment: { kind: "MultiString", items: RULES.environment },
                soft_deny: { kind: "MultiString", items: RULES.soft_deny },
                hard_deny: { kind: "MultiString", items: [` ${RULES.hard_deny[0]} `] },
              },
            },
          },
          HKCU: { state: "absent" },
        }),
      },
    );
    expect((await readPolicySources(REGISTRY, io))[0]).toEqual(READ);
  });

  it("reads a rules subkey that mixes a REG_MULTI_SZ with a REG_SZ as unreadable", async () => {
    const io = registryIo({
      [MACHINE_POLICIES]: policies("HKEY_LOCAL_MACHINE", "Infinitary"),
      [USER_POLICIES]: policies("HKEY_CURRENT_USER"),
      [MACHINE]: {
        code: 0,
        stdout: [
          "",
          MACHINE,
          "",
          `${MACHINE}\\autoReview`,
          "    soft_deny    REG_MULTI_SZ    Pushing to a release branch",
          "    1    REG_SZ    Deleting a cloud storage bucket",
          "",
        ].join("\r\n"),
      },
    });
    expect((await readPolicySources(REGISTRY, io))[0]?.state).toBe("unreadable");
  });
});

// The approved policy-locked-values part's reader (docs/managed-policy.md,
// "How each source holds a value"): `updateChannel` is a choice, read from a
// string without the spaces around it, and `runbooks` is a map of locks,
// read from an object of booleans by runbook id. A choice the key does not
// know is listed and counts as the strictest, Stable; a runbook id that is
// not one is listed and locks nothing; any other shape makes the source
// unreadable.
describe("a policy choice and a map of locks", () => {
  const fileSource = async (value: unknown) => {
    const folder = scratchDir("policy-values-");
    writeFileSync(join(folder, "managed-policy.json"), JSON.stringify(value));
    return (await readPolicySources({ folders: [folder] }, systemPolicyIo()))[0];
  };

  it("reads a string choice and an object of locks from the policy file", async () => {
    expect(
      await fileSource({
        updateChannel: "alpha",
        runbooks: { lessons: false, "formal-verification": true },
      }),
    ).toMatchObject({
      state: "read",
      values: {
        updateChannel: "alpha",
        runbooks: { lessons: false, "formal-verification": true },
      },
      unknownKeys: [],
      unknownValues: [],
    });
  });

  it("reads a choice without the spaces around it", async () => {
    expect((await fileSource({ updateChannel: " alpha " }))?.values).toEqual({
      updateChannel: "alpha",
    });
  });

  it("lists a choice the key does not know and reads it as the strictest", async () => {
    expect(await fileSource({ updateChannel: "beta" })).toMatchObject({
      state: "read",
      values: { updateChannel: "stable" },
      unknownValues: [{ key: "updateChannel", value: "beta" }],
    });
  });

  it("lists a runbook id that is not one and locks nothing for it", async () => {
    expect(await fileSource({ runbooks: { lessons: true, "Not An Id!": false } })).toMatchObject({
      state: "read",
      values: { runbooks: { lessons: true } },
      unknownValues: [{ key: "runbooks", value: "Not An Id!" }],
    });
  });

  it("reads an empty array as no locks", async () => {
    expect((await fileSource({ runbooks: [] }))?.values).toEqual({ runbooks: {} });
  });

  it.each([
    ["a switch where a choice belongs", { updateChannel: true }],
    ["a list where a choice belongs", { updateChannel: ["stable"] }],
    ["a list where locks belong", { runbooks: ["lessons"] }],
    ["a string lock", { runbooks: { lessons: "false" } }],
    ["a number lock", { runbooks: { lessons: 0 } }],
  ])("reads %s as unreadable", async (_, value) => {
    expect(await fileSource(value)).toMatchObject({ state: "unreadable", values: {} });
  });

  it("reads a REG_SZ choice and a subkey of REG_DWORD 0 or 1 as locks", async () => {
    const io = registryIo({
      [MACHINE_POLICIES]: policies("HKEY_LOCAL_MACHINE", "Infinitary"),
      [USER_POLICIES]: policies("HKEY_CURRENT_USER", "Infinitary"),
      [MACHINE]: {
        code: 0,
        stdout: [
          "",
          MACHINE,
          "    updateChannel    REG_SZ    stable ",
          "",
          `${MACHINE}\\runbooks`,
          "    lessons    REG_DWORD    0x0",
          "    formal-verification    REG_DWORD    0x1",
          "",
        ].join("\r\n"),
      },
      [USER]: {
        code: 0,
        stdout: ["", USER, "    updateChannel    REG_EXPAND_SZ    beta", ""].join("\r\n"),
      },
    });
    expect(await readPolicySources(REGISTRY, io)).toEqual([
      {
        kind: "windows-machine",
        location: MACHINE,
        state: "read",
        values: {
          updateChannel: "stable",
          runbooks: { lessons: false, "formal-verification": true },
        },
        unknownKeys: [],
        unknownValues: [],
      },
      {
        kind: "windows-user",
        location: USER,
        state: "read",
        values: { updateChannel: "stable" },
        unknownKeys: [],
        unknownValues: [{ key: "updateChannel", value: "beta" }],
      },
    ]);
  });

  it.each([
    ["a lock that is not 0 or 1", ["    lessons    REG_DWORD    0x2"]],
    ["locks and list items together", ["    lessons    REG_DWORD    0x0", "    1    REG_SZ    a"]],
  ])("reads a locks subkey with %s as unreadable", async (_, lines) => {
    const io = registryIo({
      [MACHINE_POLICIES]: policies("HKEY_LOCAL_MACHINE", "Infinitary"),
      [USER_POLICIES]: policies("HKEY_CURRENT_USER"),
      [MACHINE]: {
        code: 0,
        stdout: ["", MACHINE, "", `${MACHINE}\\runbooks`, ...lines, ""].join("\r\n"),
      },
    });
    expect((await readPolicySources(REGISTRY, io))[0]?.state).toBe("unreadable");
  });

  it("reads a REG_DWORD where the choice belongs as unreadable", async () => {
    const io = registryIo({
      [MACHINE_POLICIES]: policies("HKEY_LOCAL_MACHINE", "Infinitary"),
      [USER_POLICIES]: policies("HKEY_CURRENT_USER"),
      [MACHINE]: {
        code: 0,
        stdout: ["", MACHINE, "    updateChannel    REG_DWORD    0x1", ""].join("\r\n"),
      },
    });
    expect((await readPolicySources(REGISTRY, io))[0]?.state).toBe("unreadable");
  });

  it("reads the same choice and locks through PowerShell where reg is blocked", async () => {
    const io = registryIo(
      { [MACHINE_POLICIES]: BLOCKED, [USER_POLICIES]: BLOCKED },
      {
        code: 0,
        stdout: JSON.stringify({
          HKLM: {
            state: "read",
            values: { updateChannel: { kind: "String", value: " stable" } },
            lists: {
              runbooks: {
                lessons: { kind: "DWord", value: "0" },
                "formal-verification": { kind: "DWord", value: "1" },
              },
            },
          },
          HKCU: {
            state: "read",
            values: {},
            lists: { runbooks: { lessons: { kind: "DWord", value: "2" } } },
          },
        }),
      },
    );
    const sources = await readPolicySources(REGISTRY, io);
    expect(sources[0]).toEqual({
      kind: "windows-machine",
      location: MACHINE,
      state: "read",
      values: {
        updateChannel: "stable",
        runbooks: { lessons: false, "formal-verification": true },
      },
      unknownKeys: [],
      unknownValues: [],
    });
    expect(sources[1]?.state).toBe("unreadable");
  });
});

// The organization-hooks part's reader (docs/managed-policy.md, "How each
// source holds a value"): `hooks` in Claude Code's own shape, so an
// administrator carries a company's managed Claude Code hooks over
// unchanged - an object in the policy file and a drop-in, the same object
// as JSON text in a Windows REG_SZ. A hook keeps only what decides what
// runs, and any other shape, or a list past its caps, makes the source
// unreadable rather than dropping a hook.
describe("an organization's hooks", () => {
  /** A company's managed hooks as Claude Code's settings write them, with an `if` rule Settings shows and a field Claude Code shows and Infinitary leaves out. */
  const COMPANY_HOOKS = {
    PreToolUse: [
      {
        matcher: "Bash",
        hooks: [
          {
            type: "command",
            command: "/usr/local/bin/acme-guard --mode strict",
            timeout: 30,
            if: "Bash(git push *)",
            statusMessage: "Checking the command against Acme's rules",
          },
        ],
      },
    ],
    PostToolUse: [
      { matcher: "Edit|Write", hooks: [{ type: "command", command: "/opt/acme/bin/audit-edit" }] },
    ],
    SessionStart: [{ hooks: [{ type: "command", command: "/opt/acme/bin/hello" }] }],
  };
  const READ_HOOKS = {
    PreToolUse: [
      {
        matcher: "Bash",
        hooks: [
          {
            type: "command",
            command: "/usr/local/bin/acme-guard --mode strict",
            timeout: 30,
            if: "Bash(git push *)",
          },
        ],
      },
    ],
    PostToolUse: [
      { matcher: "Edit|Write", hooks: [{ type: "command", command: "/opt/acme/bin/audit-edit" }] },
    ],
    SessionStart: [{ hooks: [{ type: "command", command: "/opt/acme/bin/hello" }] }],
  };
  const fileSource = async (value: unknown) => {
    const folder = scratchDir("policy-hooks-");
    writeFileSync(join(folder, "managed-policy.json"), JSON.stringify(value));
    return (await readPolicySources({ folders: [folder] }, systemPolicyIo()))[0];
  };

  it("reads a company's Claude Code hooks and allowManagedHooksOnly from the policy file and a drop-in", async () => {
    const folder = scratchDir("policy-hooks-");
    writeFileSync(join(folder, "managed-policy.json"), JSON.stringify({ hooks: COMPANY_HOOKS }));
    mkdirSync(join(folder, "managed-policy.d"));
    writeFileSync(
      join(folder, "managed-policy.d", "10-hooks-only.json"),
      JSON.stringify({ allowManagedHooksOnly: true }),
    );
    expect(await readPolicySources({ folders: [folder] }, systemPolicyIo())).toEqual([
      {
        kind: "file",
        location: join(folder, "managed-policy.json"),
        state: "read",
        values: { hooks: READ_HOOKS },
        unknownKeys: [],
        unknownValues: [],
      },
      {
        kind: "drop-in",
        location: join(folder, "managed-policy.d", "10-hooks-only.json"),
        state: "read",
        values: { allowManagedHooksOnly: true },
        unknownKeys: [],
        unknownValues: [],
      },
    ]);
  });

  it("reads the hooks' JSON text in a REG_SZ through reg, and through PowerShell where reg is blocked", async () => {
    const text = JSON.stringify(COMPANY_HOOKS);
    const READ = {
      kind: "windows-machine",
      location: MACHINE,
      state: "read",
      values: { hooks: READ_HOOKS, allowManagedHooksOnly: true },
      unknownKeys: [],
      unknownValues: [],
    };
    const viaReg = registryIo({
      [MACHINE_POLICIES]: policies("HKEY_LOCAL_MACHINE", "Infinitary"),
      [USER_POLICIES]: policies("HKEY_CURRENT_USER"),
      [MACHINE]: {
        code: 0,
        stdout: [
          "",
          MACHINE,
          `    hooks    REG_SZ    ${text}`,
          "    allowManagedHooksOnly    REG_DWORD    0x1",
          "",
        ].join("\r\n"),
      },
    });
    expect(await readPolicySources(REGISTRY, viaReg)).toEqual([READ]);
    const viaPowerShell = registryIo(
      { [MACHINE_POLICIES]: BLOCKED, [USER_POLICIES]: BLOCKED },
      {
        code: 0,
        stdout: JSON.stringify({
          HKLM: {
            state: "read",
            values: {
              hooks: { kind: "String", value: text },
              allowManagedHooksOnly: { kind: "DWord", value: "1" },
            },
            lists: {},
          },
          HKCU: { state: "absent" },
        }),
      },
    );
    expect((await readPolicySources(REGISTRY, viaPowerShell))[0]).toEqual(READ);
  });

  it("reads hooks at their caps, and one past any as unreadable rather than cut", async () => {
    const hook = (n: number) => ({ type: "command", command: `/opt/acme/bin/check-${n}` });
    const many = (count: number) => ({
      PreToolUse: [{ hooks: Array.from({ length: count }, (_, n) => hook(n)) }],
    });
    expect((await fileSource({ hooks: many(256) }))?.state).toBe("read");
    expect(await fileSource({ hooks: many(257) })).toMatchObject({
      state: "unreadable",
      values: {},
    });
    const groups = (count: number) => ({
      PreToolUse: Array.from({ length: count }, () => ({ hooks: [] })),
    });
    expect((await fileSource({ hooks: groups(256) }))?.state).toBe("read");
    expect((await fileSource({ hooks: groups(257) }))?.state).toBe("unreadable");
    expect((await fileSource({ hooks: { [`E${"x".repeat(64)}`]: [] } }))?.state).toBe("unreadable");
    expect(
      (await fileSource({ hooks: { PreToolUse: [{ matcher: "a".repeat(1025), hooks: [] }] } }))
        ?.state,
    ).toBe("unreadable");
  });

  it.each([
    ["a list of hooks where events belong", { hooks: [{ type: "command", command: "/bin/x" }] }],
    ["an event that is not a list", { hooks: { PreToolUse: { hooks: [] } } }],
    ["a group with no hooks list", { hooks: { PreToolUse: [{ matcher: "Bash" }] } }],
    ["a matcher that is not a string", { hooks: { PreToolUse: [{ matcher: 3, hooks: [] }] } }],
    ["a hook with no type", { hooks: { PreToolUse: [{ hooks: [{ command: "/bin/x" }] }] } }],
    [
      "a time limit that is a string",
      {
        hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "/bin/x", timeout: "30" }] }] },
      },
    ],
    ["hooks text that is not JSON in the file", { hooks: JSON.stringify(COMPANY_HOOKS) }],
    ["a string where allowManagedHooksOnly's switch belongs", { allowManagedHooksOnly: "true" }],
  ])("reads %s as unreadable", async (_, value) => {
    expect(await fileSource(value)).toMatchObject({ state: "unreadable", values: {} });
  });
});

/**
 * Intent: the approved plan's part "browser-native rules": header rules are
 * read from every source as one item each, a Mac profile's dictionary, a JSON
 * object or a Windows value's JSON text alike, and a rule the browser must
 * not send (a header the browser owns) makes its source unreadable.
 */
describe("the crew's browser header rules", () => {
  const SLACK = {
    urls: ["slack.com"],
    name: "X-Slack-Allowed-Workspaces",
    value: "T0123ABCD,E0456EFGH",
  };
  const SLACK_TEXT = JSON.stringify(SLACK);
  const fileSource = async (value: unknown) => {
    const folder = scratchDir("policy-headers-");
    writeFileSync(join(folder, "managed-policy.json"), JSON.stringify(value));
    return (await readPolicySources({ folders: [folder] }, systemPolicyIo()))[0];
  };

  it("reads a JSON array of objects, each as its rule's text", async () => {
    expect(
      await fileSource({
        browserRequestHeaders: [{ value: SLACK.value, name: SLACK.name, urls: SLACK.urls }],
        browserBlockedUrls: ["example.com/admin", "*.example.com"],
      }),
    ).toMatchObject({
      state: "read",
      values: {
        browserRequestHeaders: [SLACK_TEXT],
        browserBlockedUrls: ["example.com/admin"],
      },
      unknownValues: [{ key: "browserBlockedUrls", value: "*.example.com" }],
    });
  });

  it("lists a rule's address this version does not read and sends the header only to the rest", async () => {
    // docs/managed-policy.md: an address the lists do not read is listed in Settings and matches nothing.
    expect(
      await fileSource({
        browserRequestHeaders: [
          { ...SLACK, urls: ["*.slack.com", "slack.com"] },
          { ...SLACK, name: "X-Slack-Allowed-Workspaces-Requester", urls: ["*.slack.com"] },
        ],
      }),
    ).toMatchObject({
      state: "read",
      values: { browserRequestHeaders: [SLACK_TEXT] },
      unknownValues: [
        { key: "browserRequestHeaders", value: "*.slack.com" },
        { key: "browserRequestHeaders", value: "*.slack.com" },
      ],
    });
  });

  it.each([
    ["a header the browser owns", [{ ...SLACK, name: "Cookie" }]],
    ["a value with a line break", [{ ...SLACK, value: "a\r\nb" }]],
    ["an item that is not a rule", ["slack.com"]],
  ])("reads a source with %s as unreadable", async (_, rules) => {
    expect((await fileSource({ browserRequestHeaders: rules }))?.state).toBe("unreadable");
  });

  it("reads numbered REG_SZ values of JSON text, and one REG_SZ of a JSON array", async () => {
    const io = registryIo({
      [MACHINE_POLICIES]: policies("HKEY_LOCAL_MACHINE", "Infinitary"),
      [USER_POLICIES]: policies("HKEY_CURRENT_USER", "Infinitary"),
      [MACHINE]: {
        code: 0,
        stdout: [
          "",
          MACHINE,
          "",
          `${MACHINE}\\browserRequestHeaders`,
          `    1    REG_SZ    ${SLACK_TEXT}`,
          "",
        ].join("\r\n"),
      },
      [USER]: {
        code: 0,
        stdout: [
          "",
          USER,
          `    browserRequestHeaders    REG_SZ    ${JSON.stringify([SLACK])}`,
          "",
        ].join("\r\n"),
      },
    });
    const sources = await readPolicySources(REGISTRY, io);
    expect(sources.map((source) => [source.state, source.values])).toEqual([
      ["read", { browserRequestHeaders: [SLACK_TEXT] }],
      ["read", { browserRequestHeaders: [SLACK_TEXT] }],
    ]);
  });
});

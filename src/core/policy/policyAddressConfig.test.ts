import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { namePolicyAddress, signingKey } from "../../../tests/helpers/policyAddressStandIn";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  addressNamedBy,
  readLocalPolicy,
  registryObject,
  sourceOf,
  systemPolicyIo,
} from "./readPolicy";

// The approved policy address plan (docs/managed-policy.md, "A policy
// address"): only a source on the computer names an address, as
// policyAddress (https), policyKeys (one to four Ed25519 public keys) and
// policyRefreshMinutes (15 to 1440, 60 when left out); a source naming them
// in any other form is unreadable, as any known key of the wrong kind is.

const ADDRESS = "https://policy.example.test/infinitary.json";

async function readFolder(files: Record<string, unknown>) {
  const folder = scratchDir("infinitary-policy-address-config-");
  for (const [name, value] of Object.entries(files))
    writeFileSync(join(folder, name), JSON.stringify(value));
  return readLocalPolicy({ folders: [folder] }, systemPolicyIo());
}

describe("a policy address named on the computer", () => {
  it("names the address with its keys and the hour's refresh when left out", async () => {
    const key = signingKey();
    const folder = scratchDir("infinitary-policy-address-config-");
    namePolicyAddress(folder, `${ADDRESS}#ignored`, [key.publicKey], { disableBrowser: true });
    const { sources, addresses } = await readLocalPolicy({ folders: [folder] }, systemPolicyIo());
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({
      state: "read",
      values: { disableBrowser: true },
      unknownKeys: [],
    });
    expect(addresses).toHaveLength(1);
    expect(addresses[0]?.address).toBe(ADDRESS);
    expect(addresses[0]?.refreshMinutes).toBe(60);
    expect(addresses[0]?.keys).toHaveLength(1);
  });

  it("takes a key written as its DER public key info, as openssl prints it", async () => {
    const key = signingKey();
    const der = Buffer.concat([
      Buffer.from("302a300506032b6570032100", "hex"),
      Buffer.from(key.publicKey, "base64"),
    ]).toString("base64");
    const { addresses } = await readFolder({
      "managed-policy.json": {
        policyAddress: ADDRESS,
        policyKeys: [der],
        policyRefreshMinutes: 15,
      },
    });
    expect(addresses.map((one) => one.refreshMinutes)).toEqual([15]);
  });

  it.each([
    ["an http address", { policyAddress: "http://policy.example.test/p.json" }],
    [
      "an address with a user name",
      { policyAddress: "https://admin:pw@policy.example.test/p.json" },
    ],
    ["an address that is not one", { policyAddress: "policy.example.test" }],
    ["an address with no keys", { policyKeys: undefined }],
    ["no key at all", { policyKeys: [] }],
    ["five keys", { policyKeys: "five" }],
    ["a key that is not Ed25519", { policyKeys: ["bm90IGEga2V5"] }],
    ["a refresh of 14 minutes", { policyRefreshMinutes: 14 }],
    ["a refresh of 1441 minutes", { policyRefreshMinutes: 1441 }],
    ["a refresh that is not whole", { policyRefreshMinutes: 30.5 }],
  ])("makes the source unreadable for %s", async (_, change) => {
    const key = signingKey().publicKey;
    const policy: Record<string, unknown> = {
      policyAddress: ADDRESS,
      policyKeys: [key],
      disableRemoteAccess: false,
      ...change,
    };
    if (policy.policyKeys === "five") policy.policyKeys = Array(5).fill(key);
    const { sources, addresses } = await readFolder({ "managed-policy.json": policy });
    expect(sources.map((source) => source.state)).toEqual(["unreadable"]);
    expect(addresses).toEqual([]);
  });

  it("reads one address two sources name with only the keys both pin, as often as either asks", async () => {
    const [shared, onlyFile, onlyDropIn] = [signingKey(), signingKey(), signingKey()];
    const folder = scratchDir("infinitary-policy-address-config-");
    namePolicyAddress(folder, ADDRESS, [shared.publicKey, onlyFile.publicKey], {
      policyRefreshMinutes: 120,
    });
    const dropIn = join(folder, "managed-policy.d");
    mkdirSync(dropIn);
    writeFileSync(
      join(dropIn, "10-team.json"),
      JSON.stringify({
        policyAddress: ADDRESS,
        policyKeys: [onlyDropIn.publicKey, shared.publicKey],
        policyRefreshMinutes: 30,
      }),
    );
    const { addresses } = await readLocalPolicy({ folders: [folder] }, systemPolicyIo());
    expect(addresses).toHaveLength(1);
    expect(addresses[0]?.refreshMinutes).toBe(30);
    expect(addresses[0]?.keys).toHaveLength(1);
    expect(
      addresses[0]?.keys[0]
        ?.export({ format: "der", type: "spki" })
        .subarray(-32)
        .toString("base64"),
    ).toBe(shared.publicKey);
  });

  it("reads them from the Windows policy key as a string, a multi-string and a number", () => {
    const key = signingKey().publicKey;
    const location = "HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Infinitary";
    const object = registryObject(
      [
        location,
        `    policyAddress    REG_SZ    ${ADDRESS}`,
        `    policyKeys    REG_MULTI_SZ    ${key}`,
        "    policyRefreshMinutes    REG_DWORD    0x1e",
        "",
      ].join("\r\n"),
      location,
    );
    expect(object).toEqual({ policyAddress: ADDRESS, policyKeys: [key], policyRefreshMinutes: 30 });
  });

  // The Windows template's "Read the policy from an address" set to
  // Disabled reads no address and leaves the other policies applying, as
  // its words in Infinitary.adml say: Group Policy deletes the address and
  // the minutes and empties the keys' list subkey, which it leaves in place.
  it("reads the Windows key the template's Disabled leaves as naming no address", () => {
    const location = "HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Infinitary";
    const answer = [
      "",
      location,
      "    disableBrowser    REG_DWORD    0x1",
      "    disableRemoteAccess    REG_DWORD    0x0",
      "",
      `${location}\\policyKeys`,
      "",
    ].join("\r\n");
    const source = sourceOf("windows-machine", location, registryObject(answer, location));
    expect(source).toEqual({
      kind: "windows-machine",
      location,
      state: "read",
      values: { disableBrowser: true, disableRemoteAccess: false },
      unknownKeys: [],
      unknownValues: [],
    });
    expect(addressNamedBy(source)).toBeUndefined();
  });
});

describe("a policy address's own answer", () => {
  it("lists the address keys as keys this version does not apply, naming no other address", () => {
    const source = sourceOf(
      "file",
      ADDRESS,
      { policyAddress: "https://elsewhere.example.test/", policyKeys: [], disableBrowser: true },
      undefined,
      false,
    );
    expect(source).toMatchObject({
      state: "read",
      values: { disableBrowser: true },
      unknownKeys: ["policyAddress", "policyKeys"],
    });
  });
});

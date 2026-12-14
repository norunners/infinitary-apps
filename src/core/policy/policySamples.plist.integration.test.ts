import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  SAMPLE_ADDRESS,
  SAMPLE_HOOKS,
  SAMPLE_SIGNING_KEY,
  SAMPLE_VALUES,
  SAMPLES,
} from "../../../tests/fixtures/policySamples";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { POLICY_DOMAIN, policyPlacesFor, readLocalPolicy, systemPolicyIo } from "./readPolicy";

// The approved enterprise controls plan's admin guide part: the sample Mac
// configuration profile the docs site serves, read through the policy
// reader as macOS leaves it once installed - its settings payload's keys in
// the domain's managed preferences file - with the Mac's own plutil, as
// shipped and with its policy address note, or its organization hooks note,
// opened as the guide tells an administrator to. Listed in
// scripts/mac-unit-tests.ts: only a Mac has plutil.

const PROFILE = join(SAMPLES, "infinitary.mobileconfig");

/** The profile with one note's opening and closing lines deleted, as the guide says. */
function withNoteOpened(text: string, opening: string, closing: string): string {
  const lines = text.split("\n");
  const kept = lines.filter(
    (line) => !line.trimStart().startsWith(`<!-- ${opening}:`) && line.trim() !== closing,
  );
  expect(lines.length - kept.length).toBe(2);
  return kept.join("\n");
}

/** Writes the profile with one note opened, ready to read as installed. */
function openedProfile(opening: string, closing: string): string {
  const opened = join(scratchDir("policy-sample-opened-"), "infinitary.mobileconfig");
  writeFileSync(opened, withNoteOpened(readFileSync(PROFILE, "utf8"), opening, closing));
  return opened;
}

/** Reads a profile as installed: its first payload's keys in the domain's managed preferences file. */
async function readInstalled(profile: string) {
  const standIn = scratchDir("policy-sample-profile-");
  const preferences = join(standIn, "Managed Preferences");
  mkdirSync(preferences);
  expect(
    execFileSync(
      "/usr/bin/plutil",
      ["-extract", "PayloadContent.0.PayloadType", "raw", "-o", "-", profile],
      {
        encoding: "utf8",
      },
    ).trim(),
  ).toBe(POLICY_DOMAIN);
  const plist = join(preferences, `${POLICY_DOMAIN}.plist`);
  execFileSync("/usr/bin/plutil", ["-extract", "PayloadContent.0", "xml1", "-o", plist, profile]);
  return {
    plist,
    ...(await readLocalPolicy(policyPlacesFor("darwin", process.env, standIn), systemPolicyIo())),
  };
}

describe.runIf(process.platform === "darwin")("the sample Mac configuration profile", () => {
  it("sets the switches and approval keys, each a key this version knows", async () => {
    const { plist, sources, addresses } = await readInstalled(PROFILE);
    expect(sources).toEqual([
      {
        kind: "mac-profile",
        location: plist,
        state: "read",
        values: SAMPLE_VALUES,
        unknownKeys: [],
        unknownValues: [],
      },
    ]);
    expect(addresses).toEqual([]);
  });

  it("names the sample policy address once its note is opened", async () => {
    const { sources, addresses } = await readInstalled(
      openedProfile("Policy address", "End of the policy address note. -->"),
    );
    expect(
      sources.map(({ state, values, unknownKeys }) => ({ state, values, unknownKeys })),
    ).toEqual([{ state: "read", values: SAMPLE_VALUES, unknownKeys: [] }]);
    expect(
      addresses.map(({ address, keys, refreshMinutes }) => ({
        address,
        keys: keys.map((key) => key.export({ format: "der", type: "spki" }).toString("base64")),
        refreshMinutes,
      })),
    ).toEqual([{ ...SAMPLE_ADDRESS, keys: [SAMPLE_SIGNING_KEY] }]);
  });

  it("sets the organization's hooks and keeps only them once its hooks note is opened", async () => {
    const { sources, addresses } = await readInstalled(
      openedProfile("Organization hooks", "End of the organization hooks note. -->"),
    );
    expect(
      sources.map(({ state, values, unknownKeys }) => ({ state, values, unknownKeys })),
    ).toEqual([{ state: "read", values: { ...SAMPLE_VALUES, ...SAMPLE_HOOKS }, unknownKeys: [] }]);
    expect(addresses).toEqual([]);
  });
});

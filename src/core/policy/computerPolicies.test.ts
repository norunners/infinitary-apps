import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type ManagedPolicy,
  type ManagedPolicyValues,
  managedPolicySchema,
  policyOf,
  policySchemasFor,
  UNMANAGED,
} from "@shared/managedPolicy";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { LIST_RULES } from "../../../tests/fixtures/policyListRules";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { LOCAL_MACHINE_ID } from "../session/session";
import { SaidPolicies, taskPolicy } from "./computerPolicies";
import { crewApprovals } from "./crewApprovals";
import { createManagedPolicy } from "./managedPolicy";
import { policyForHome, reportPolicy } from "./reportPolicy";

// The approved enterprise controls plan (docs/managed-policy.md, "On every
// computer"): a computer that runs work says its policy to the home when it
// reaches it and on each change, and a task reads the strictest of its
// home's and its computer's.

function fileSays(values: ManagedPolicyValues): ManagedPolicy {
  return policyOf([
    {
      kind: "file",
      location: "/etc/infinitary/managed-policy.json",
      state: "read",
      values,
      unknownKeys: [],
      unknownValues: [],
    },
  ]);
}

describe("a task's policy", () => {
  const port = (home: ManagedPolicy, said: SaidPolicies) => ({
    at: (deviceId: string | null) => ({
      policy: () => (deviceId === null ? home : said.of(deviceId)),
    }),
  });

  it("takes the home's policy to a computer that said nothing", () => {
    const said = new SaidPolicies();
    expect(taskPolicy(port(fileSays({ disableBrowser: true }), said), "mini")).toEqual({
      ...UNMANAGED.effective,
      disableBrowser: true,
    });
  });

  it("keeps a computer's own policy when the home has none", () => {
    const said = new SaidPolicies();
    said.heard("mini", fileSays({ disableRemoteAccess: true }));
    expect(taskPolicy(port(UNMANAGED, said), "mini")).toEqual({
      ...UNMANAGED.effective,
      disableRemoteAccess: true,
    });
    expect(taskPolicy(port(UNMANAGED, said), null)).toEqual(UNMANAGED.effective);
  });
});

describe("a computer that runs work says its policy", () => {
  it("whole on reaching the home, and at once on each change, only while the home hears it", async () => {
    const folder = scratchDir("policy-report-");
    const owner = await createManagedPolicy({ standIns: { policyDir: folder } });
    const sent: ManagedPolicy[] = [];
    let heard = false;
    const report = reportPolicy(owner, {
      say: async (policy) => sent.push(policy),
      heard: () => heard,
    });
    try {
      report.reached();
      expect(sent).toEqual([]);
      heard = true;
      report.reached();
      expect(sent).toEqual([UNMANAGED]);
      writeFileSync(join(folder, "managed-policy.json"), '{"disableRemoteAccess": true}');
      await owner.refresh();
      expect(sent.at(-1)?.effective).toEqual({
        ...UNMANAGED.effective,
        disableRemoteAccess: true,
      });
      // A read that finds the same policy says nothing more.
      await owner.refresh();
      expect(sent).toHaveLength(2);
    } finally {
      report.stop();
      owner.stop();
    }
  });

  it("tells the home's listeners only of a change", () => {
    const said = new SaidPolicies();
    const told: string[] = [];
    said.subscribe((deviceId) => told.push(deviceId));
    said.heard("mini", UNMANAGED);
    said.heard("mini", UNMANAGED);
    said.heard("mini", fileSays({ disableBrowser: true }));
    expect(told).toEqual(["mini", "mini"]);
  });
});

// The policy lists part of the approved enterprise plan (docs/managed-policy.md,
// "On every computer"): the report gets the contract change
// `managed-policy-lists` by name, so a home without it reads a newer
// computer's report and a newer home reads an older computer's.
describe("a policy report across versions", () => {
  /** `ManagedPolicy` as a home before policy lists parses it, as it was written then. */
  const olderHomeSchema = z.object({
    sources: z
      .array(
        z.object({
          kind: z.enum([
            "mac-profile",
            "mac-profile-user",
            "windows-machine",
            "windows-user",
            "file",
            "drop-in",
          ]),
          location: z.string().min(1).max(4096),
          state: z.enum(["read", "unreadable"]),
          values: z.object({
            disableBrowser: z.boolean().optional(),
            disableRemoteAccess: z.boolean().optional(),
          }),
          unknownKeys: z.array(z.string().max(256)).max(64),
        }),
      )
      .max(128),
    effective: z.object({ disableBrowser: z.boolean(), disableRemoteAccess: z.boolean() }),
  });

  /** A later computer's report: a list key it applies, and an item it does not know. */
  const later = {
    sources: [
      {
        kind: "file",
        location: "/etc/infinitary/managed-policy.json",
        state: "read",
        values: { disableBrowser: true, allowRemoteAccess: ["phones"] },
        unknownKeys: [],
        unknownValues: [{ key: "allowRemoteAccess", value: "tablets" }],
      },
    ],
    effective: { disableBrowser: true, disableRemoteAccess: false, allowRemoteAccess: ["phones"] },
  } as unknown as ManagedPolicy;

  it("says only the switches, in the older shape, to a home without the change", () => {
    const said = policyForHome(["managed-policy"], later);
    expect(said).toEqual({
      sources: [
        {
          kind: "file",
          location: "/etc/infinitary/managed-policy.json",
          state: "read",
          values: { disableBrowser: true },
          unknownKeys: [],
        },
      ],
      effective: { disableBrowser: true, disableRemoteAccess: false },
    });
    expect(olderHomeSchema.parse(said)).toEqual(said);
  });

  it("says it whole to a home that lists the change", () => {
    expect(policyForHome(["managed-policy", "managed-policy-lists"], later)).toBe(later);
  });

  it("reads an older computer's report as no allow limit, nothing blocked and no unknown items", () => {
    const older = {
      sources: [
        {
          kind: "windows-machine",
          location: "HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Infinitary",
          state: "read",
          values: { disableRemoteAccess: true },
          unknownKeys: ["Proxy Server"],
        },
      ],
      effective: { disableBrowser: false, disableRemoteAccess: true },
    };
    expect(managedPolicySchema.parse(older).sources[0]?.unknownValues).toEqual([]);
    expect(policySchemasFor(LIST_RULES).policy.parse(older).effective).toEqual({
      disableBrowser: false,
      allowRemoteAccess: null,
      blockedSites: [],
    });
  });
});

// The approval-modes-policy part of the approved enterprise controls plan
// (docs/managed-policy.md, "Approval modes"): a task's mode is the person's
// pick within the strictest of its home's and its computer's policy.
describe("the crew's approval mode on each computer", () => {
  const RULES = {
    environment: [],
    allow: [],
    soft_deny: ["Pushing to a release branch"],
    hard_deny: [],
  };
  const home = fileSays({ allowedApprovalModes: ["full", "auto"], autoReview: RULES });

  it("keeps the pick at home, and a computer whose policy allows less to its own mode", () => {
    const said = new SaidPolicies();
    said.heard("mini", fileSays({ allowedApprovalModes: ["auto", "ask"] }));
    said.heard("studio", fileSays({ allowedApprovalModes: ["ask"] }));
    const modeOn = crewApprovals({
      homePolicy: () => home,
      saidPolicy: (deviceId) => said.of(deviceId),
      pick: () => "full",
    });
    expect(modeOn(LOCAL_MACHINE_ID)).toEqual({ mode: "full", autoReview: RULES });
    expect(modeOn("mini")).toEqual({ mode: "auto", autoReview: RULES });
    // The two policies share no mode: only Ask first is left.
    expect(modeOn("studio")).toEqual({ mode: "ask", autoReview: RULES });
    // A computer that said nothing runs under the home's policy.
    expect(modeOn("laptop")).toEqual({ mode: "full", autoReview: RULES });
  });
});

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ManagedPolicy, policyOf, UNMANAGED } from "@shared/managedPolicy";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SaidPolicies, taskPolicy } from "./computerPolicies";
import { createManagedPolicy } from "./managedPolicy";
import { reportPolicy } from "./reportPolicy";

// The approved enterprise controls plan (docs/managed-policy.md, "On every
// computer"): a computer that runs work says its policy to the home when it
// reaches it and on each change, and a task reads the strictest of its
// home's and its computer's.

function fileSays(values: Record<string, boolean>): ManagedPolicy {
  return policyOf([
    {
      kind: "file",
      location: "/etc/infinitary/managed-policy.json",
      state: "read",
      values,
      unknownKeys: [],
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
      disableBrowser: true,
      disableRemoteAccess: false,
    });
  });

  it("keeps a computer's own policy when the home has none", () => {
    const said = new SaidPolicies();
    said.heard("mini", fileSays({ disableRemoteAccess: true }));
    expect(taskPolicy(port(UNMANAGED, said), "mini")).toEqual({
      disableBrowser: false,
      disableRemoteAccess: true,
    });
    expect(taskPolicy(port(UNMANAGED, said), null)).toEqual({
      disableBrowser: false,
      disableRemoteAccess: false,
    });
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
      expect(sent.at(-1)?.effective).toEqual({ disableBrowser: false, disableRemoteAccess: true });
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

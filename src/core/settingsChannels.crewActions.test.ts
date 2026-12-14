import type { ApprovalMode } from "@shared/approvalMode";
import { type ManagedPolicyValues, PolicyLocked, policyOf, UNMANAGED } from "@shared/managedPolicy";
import { describe, expect, it } from "vitest";
import type { CoreServices } from "./coreServices";
import { plainSettingsChannels } from "./settingsChannels";
import { openInMemoryDatabase } from "./storage/db";
import { SettingsStore } from "./storage/settingsStore";

/**
 * The approval-modes-policy part of the approved enterprise controls plan
 * (docs/managed-policy.md, "Approval modes"), on the captain's answer
 * "everyone-full": everyone gets a Crew actions setting, Full access by
 * default, and the administrator's `allowedApprovalModes` limits which mode
 * the person may pick.
 */

function channels(values: ManagedPolicyValues | null) {
  const settings = new SettingsStore(openInMemoryDatabase());
  const policy =
    values === null
      ? UNMANAGED
      : policyOf([
          {
            kind: "file",
            location: "/etc/infinitary/managed-policy.json",
            state: "read",
            values,
            unknownKeys: [],
            unknownValues: [],
          },
        ]);
  const services = { settings, policy: { current: () => policy } } as unknown as Parameters<
    typeof plainSettingsChannels
  >[0] &
    Pick<CoreServices, "settings">;
  const all = plainSettingsChannels(services);
  return {
    get: () => all["inf:settings:crew-actions:get"](),
    set: (pick: ApprovalMode) => all["inf:settings:crew-actions:set"](pick),
  };
}

describe("Settings, Crew actions", () => {
  it("starts at Full access with every mode allowed, and keeps a pick", () => {
    const row = channels(null);
    expect(row.get()).toEqual({ pick: "full", allowed: ["full", "auto", "ask"], mode: "full" });
    expect(row.set("ask")).toEqual({ pick: "ask", allowed: ["full", "auto", "ask"], mode: "ask" });
    expect(row.get().pick).toBe("ask");
  });

  it("runs the nearest stricter allowed mode, and refuses a pick the policy forbids", () => {
    const row = channels({ allowedApprovalModes: ["auto", "ask"] });
    expect(row.get()).toEqual({ pick: "full", allowed: ["auto", "ask"], mode: "auto" });
    expect(() => row.set("full")).toThrow(PolicyLocked);
    expect(row.get().pick).toBe("full");
    expect(row.set("ask")).toEqual({ pick: "ask", allowed: ["auto", "ask"], mode: "ask" });
  });
});

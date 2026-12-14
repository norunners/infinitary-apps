import {
  POLICY_KEY_RULES,
  type PolicyAddressSource,
  type PolicySource,
  policyOf,
} from "@shared/managedPolicy";
import { describe, expect, it } from "vitest";
import { policyDigest } from "./orgTelemetry";

/**
 * The heartbeat's policy digest tells a collector computers on the same
 * policy from one that differs (docs/usage-report.md, the heartbeat
 * sentence). A policy address's answeredAt changes with every answer and
 * differs between computers on the same signed copy, so it stays out of the
 * digest, while the copy's serial counts.
 */

const ADDRESS_FILE: PolicySource = {
  kind: "file",
  location: "/Library/Application Support/Infinitary/policy.json",
  state: "read",
  values: {},
  unknownKeys: ["policyAddress", "policyKeys"],
  unknownValues: [],
};

function address(serial: number, answeredAt: string): PolicyAddressSource {
  return {
    kind: "address",
    location: "https://policy.example.test/infinitary.json",
    state: "read",
    values: { disableBrowser: true },
    unknownKeys: [],
    unknownValues: [],
    serial,
    answeredAt,
  };
}

describe("the heartbeat's policy digest with a policy address", () => {
  it("is one digest for the same signed copy whenever it answered", () => {
    const first = policyOf([ADDRESS_FILE], POLICY_KEY_RULES, [
      address(3, "2026-12-09T17:05:00.000Z"),
    ]);
    const later = policyOf([ADDRESS_FILE], POLICY_KEY_RULES, [
      address(3, "2026-12-09T18:05:12.481Z"),
    ]);
    expect(policyDigest(later)).toBe(policyDigest(first));
  });

  it("differs once the address serves a copy with another serial", () => {
    const three = policyOf([ADDRESS_FILE], POLICY_KEY_RULES, [
      address(3, "2026-12-09T17:05:00.000Z"),
    ]);
    const four = policyOf([ADDRESS_FILE], POLICY_KEY_RULES, [
      address(4, "2026-12-09T17:05:00.000Z"),
    ]);
    expect(policyDigest(four)).not.toBe(policyDigest(three));
  });
});

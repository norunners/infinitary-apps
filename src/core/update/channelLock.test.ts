import {
  POLICY_ADDRESSES_MAX,
  POLICY_KEY_RULES,
  POLICY_SOURCES_MAX,
  type PolicyAddressSource,
  type PolicySource,
  policyOf,
} from "@shared/managedPolicy";
import { updateStatusSchema } from "@shared/update";
import { describe, expect, it } from "vitest";
import { lockedChannel } from "./channelLock";

/**
 * docs/managed-policy.md, "The update channel" and "A policy address": the
 * Update channel row names every source that locks the channel, and a policy
 * address counts as one more source, so the update status a window or a
 * view reads carries each of them, the sources on the computer and the
 * addresses alike, up to as many as a report holds.
 */
describe("an update status's channel lock", () => {
  it("names a full folder of sources and every policy address behind a locked Stable", () => {
    const sources: PolicySource[] = Array.from({ length: POLICY_SOURCES_MAX }, (_, at) => ({
      kind: "drop-in",
      location: `/etc/infinitary/managed-policy.d/${String(at).padStart(3, "0")}.json`,
      state: "read",
      values: { updateChannel: "stable" },
      unknownKeys: [],
      unknownValues: [],
    }));
    // An address with no good copy is unreadable, which locks Stable.
    const addresses: PolicyAddressSource[] = Array.from(
      { length: POLICY_ADDRESSES_MAX },
      (_, at) => ({
        kind: "address",
        location: `https://policy.example.com/infinitary-${at}.json`,
        state: "unreadable",
        values: {},
        unknownKeys: [],
        unknownValues: [],
        serial: null,
        answeredAt: null,
        problem: "no-copy",
      }),
    );
    const locked = lockedChannel(policyOf(sources, POLICY_KEY_RULES, addresses));
    expect(locked?.channel).toBe("stable");
    expect(locked?.lock.sources).toHaveLength(POLICY_SOURCES_MAX + POLICY_ADDRESSES_MAX);

    const status = updateStatusSchema.parse({
      currentVersion: "0.8.17",
      channel: locked?.channel,
      latestVersion: null,
      updateAvailable: false,
      releaseUrl: null,
      upgradeCommand: "",
      channelLock: locked?.lock,
    });
    expect(status.channelLock?.sources.at(-1)).toEqual({
      kind: "address",
      location: "https://policy.example.com/infinitary-15.json",
    });
  });
});

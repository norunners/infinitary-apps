import { describe, expect, it } from "vitest";
import {
  type EffectivePolicy,
  MANAGED_POLICY_KEYS,
  type ManagedPolicyValues,
  POLICY_SOURCES_MAX,
  type PolicySource,
  policyOf,
  strictestOf,
  strictestPolicy,
} from "./managedPolicy";

/**
 * The rule (docs/managed-policy.md, "The strictest value wins", from the
 * approved enterprise controls plan and the captain's answer "unreadable"):
 * a key is off once any source turns it off or any source is unreadable,
 * whatever the other sources say and in whatever order they come, and a
 * task reads the strictest of its home's and its computer's policies.
 *
 * A bounded check: every list of up to three sources, each read or
 * unreadable with each key absent, false or true, in every order, run on
 * the real merge. The expected answer is worked out here from the rule's
 * sentence, never from the merge itself.
 */

const VALUES: readonly (boolean | undefined)[] = [undefined, false, true];

function everySource(): PolicySource[] {
  const sources: PolicySource[] = [];
  for (const state of ["read", "unreadable"] as const)
    for (const disableBrowser of VALUES)
      for (const disableRemoteAccess of VALUES) {
        const values: ManagedPolicyValues = {};
        if (disableBrowser !== undefined) values.disableBrowser = disableBrowser;
        if (disableRemoteAccess !== undefined) values.disableRemoteAccess = disableRemoteAccess;
        // An unreadable source carries no values; its state alone counts.
        if (state === "unreadable" && Object.keys(values).length > 0) continue;
        sources.push({ kind: "file", location: "/policy", state, values, unknownKeys: [] });
      }
  return sources;
}

const SOURCES = everySource();

function* listsUpTo(size: number): Generator<PolicySource[]> {
  yield [];
  let lists: PolicySource[][] = [[]];
  for (let length = 1; length <= size; length++) {
    lists = lists.flatMap((list) => SOURCES.map((source) => [...list, source]));
    yield* lists;
  }
}

/** The rule's sentence, one key at a time. */
function expected(sources: readonly PolicySource[]): EffectivePolicy {
  const turnsOff = (key: (typeof MANAGED_POLICY_KEYS)[number]) =>
    sources.some((source) => source.state === "unreadable") ||
    sources.some((source) => source.values[key] === true);
  return {
    disableBrowser: turnsOff("disableBrowser"),
    disableRemoteAccess: turnsOff("disableRemoteAccess"),
  };
}

describe("the strictest value of every source wins", () => {
  it("for every list of up to three sources, in every order", () => {
    let cases = 0;
    for (const list of listsUpTo(3)) {
      expect(strictestOf(list), JSON.stringify(list)).toEqual(expected(list));
      cases++;
    }
    // 10 sources: 1 + 10 + 100 + 1000 lists, every order among them.
    expect(cases).toBe(1111);
  });

  it("adding a source never turns a key back on", () => {
    for (const list of listsUpTo(2))
      for (const added of SOURCES) {
        const before = strictestOf(list);
        const after = strictestOf([...list, added]);
        for (const key of MANAGED_POLICY_KEYS) if (before[key]) expect(after[key]).toBe(true);
      }
  });

  it("counts a source past what a report carries", () => {
    const quiet: PolicySource = {
      kind: "drop-in",
      location: "/policy.d/a.json",
      state: "read",
      values: { disableBrowser: false },
      unknownKeys: [],
    };
    const last: PolicySource = { ...quiet, values: { disableRemoteAccess: true } };
    const policy = policyOf([...Array(POLICY_SOURCES_MAX).fill(quiet), last]);
    expect(policy.sources).toHaveLength(POLICY_SOURCES_MAX);
    expect(policy.effective).toEqual({ disableBrowser: false, disableRemoteAccess: true });
  });
});

describe("a task reads the strictest of its home's and its computer's policy", () => {
  const EFFECTIVE: (EffectivePolicy | null)[] = [null];
  for (const disableBrowser of [false, true])
    for (const disableRemoteAccess of [false, true])
      EFFECTIVE.push({ disableBrowser, disableRemoteAccess });

  it("for every pair, either way round", () => {
    for (const home of EFFECTIVE)
      for (const computer of EFFECTIVE)
        for (const pair of [
          [home, computer],
          [computer, home],
        ])
          expect(strictestPolicy(...pair)).toEqual({
            disableBrowser: Boolean(home?.disableBrowser || computer?.disableBrowser),
            disableRemoteAccess: Boolean(
              home?.disableRemoteAccess || computer?.disableRemoteAccess,
            ),
          });
  });
});

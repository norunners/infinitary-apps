import { describe, expect, it } from "vitest";
import { LIST_RULES } from "../../tests/fixtures/policyListRules";
import {
  APPROVAL_MODES,
  type ApprovalMode,
  allowedApprovalModes,
  crewApprovalMode,
} from "./approvalMode";
import {
  type EffectiveOf,
  type EffectivePolicy,
  joinedHooks,
  lockSetBy,
  type ManagedPolicyKey,
  type ManagedPolicyValues,
  NO_POLICY,
  POLICY_KEY_RULES,
  POLICY_SOURCES_MAX,
  type PolicyHooks,
  type PolicySource,
  type PolicySourceOf,
  type PolicyValuesOf,
  policyOf,
  setBy,
  strictestOf,
  strictestPolicy,
} from "./managedPolicy";

/**
 * The rule (docs/managed-policy.md, "The strictest value wins", from the
 * approved enterprise controls plan, its policy lists part and the
 * captain's answer "unreadable"): each key comes to the strictest value of
 * every source by its kind - a switch is on once any source turns it on, an
 * allow list holds only what every source naming it lists, a block list
 * holds what any source lists - and an unreadable source turns every switch
 * on, empties every allow list and adds nothing to a block list, whatever
 * the other sources say and in whatever order they come. So adding a source
 * never loosens any key, and a task reads the strictest of its home's and
 * its computer's policies by the same rules.
 *
 * A bounded check on the real merge, over a table with one key of each kind
 * (`LIST_RULES`): every list of up to three sources, each read or
 * unreadable, with the switch absent, false or true, and each list absent,
 * empty, one item or two, in every order. The expected answer is worked out
 * here from the rule's sentences, never from the merge itself.
 */

type Rules = typeof LIST_RULES;
type Source = PolicySourceOf<Rules>;
type Effective = EffectiveOf<Rules>;

const SWITCHES: readonly (boolean | undefined)[] = [undefined, false, true];
const ALLOWS: readonly (string[] | undefined)[] = [
  undefined,
  [],
  ["phones"],
  ["phones", "work-computers"],
];
const BLOCKS: readonly (string[] | undefined)[] = [
  undefined,
  [],
  ["ads.example.com"],
  ["ads.example.com", "*.tracker.example"],
];

function everySource(): Source[] {
  const base = {
    kind: "file",
    location: "/policy",
    unknownKeys: [],
    unknownValues: [],
  } satisfies Partial<Source>;
  // An unreadable source carries no values; its state alone counts.
  const sources: Source[] = [{ ...base, state: "unreadable", values: {} }];
  for (const disableBrowser of SWITCHES)
    for (const allowRemoteAccess of ALLOWS)
      for (const blockedSites of BLOCKS) {
        const values: PolicyValuesOf<Rules> = {};
        if (disableBrowser !== undefined) values.disableBrowser = disableBrowser;
        if (allowRemoteAccess !== undefined) values.allowRemoteAccess = allowRemoteAccess;
        if (blockedSites !== undefined) values.blockedSites = blockedSites;
        sources.push({ ...base, state: "read", values });
      }
  return sources;
}

const SOURCES = everySource();

function* listsUpTo(size: number): Generator<Source[]> {
  yield [];
  let lists: Source[][] = [[]];
  for (let length = 1; length <= size; length++) {
    lists = lists.flatMap((list) => SOURCES.map((source) => [...list, source]));
    yield* lists;
  }
}

/** The rule's sentences, one key at a time. */
function expected(sources: readonly Source[]): Effective {
  const unreadable = sources.some((source) => source.state === "unreadable");
  const read = sources.filter((source) => source.state === "read");
  const allowLists = read.flatMap((source) =>
    source.values.allowRemoteAccess ? [source.values.allowRemoteAccess] : [],
  );
  const everyList = [...new Set(allowLists.flat())].filter((item) =>
    allowLists.every((list) => list.includes(item)),
  );
  return {
    disableBrowser: unreadable || read.some((source) => source.values.disableBrowser === true),
    allowRemoteAccess: unreadable ? [] : allowLists.length === 0 ? null : everyList.sort(),
    blockedSites: [...new Set(read.flatMap((source) => source.values.blockedSites ?? []))].sort(),
  };
}

/** Whether `after` allows nothing `before` did not and turns nothing back on. */
function noLooser(before: Effective, after: Effective): boolean {
  if (before.disableBrowser && !after.disableBrowser) return false;
  if (before.allowRemoteAccess !== null) {
    if (after.allowRemoteAccess === null) return false;
    if (after.allowRemoteAccess.some((item) => !before.allowRemoteAccess?.includes(item)))
      return false;
  }
  return before.blockedSites.every((item) => after.blockedSites.includes(item));
}

/** Every list of up to two sources and source added to it where the merge lets the addition loosen a key. */
function loosenings(merge: (sources: readonly Source[]) => Effective): string[] {
  const found: string[] = [];
  for (const list of listsUpTo(2))
    for (const added of SOURCES)
      if (!noLooser(merge(list), merge([...list, added])))
        found.push(JSON.stringify([...list, added].map((source) => source.values)));
  return found;
}

const merge = (sources: readonly Source[]) => strictestOf(sources, LIST_RULES);

describe("the strictest value of every source wins, for every kind of key", () => {
  it("for every list of up to three sources, in every order", () => {
    let cases = 0;
    for (const list of listsUpTo(3)) {
      expect(merge(list), JSON.stringify(list)).toEqual(expected(list));
      cases++;
    }
    // 49 sources: 1 + 49 + 49² + 49³ lists, every order among them.
    expect(cases).toBe(1 + 49 + 49 ** 2 + 49 ** 3);
  });

  it("adding a source never loosens any key", () => {
    expect(loosenings(merge)).toEqual([]);
  });

  it("the check finds a merge where the last source wins", () => {
    // The merge the rule forbids: each key takes the last source that names it.
    const lastWins = (sources: readonly Source[]): Effective => {
      const effective: Effective = {
        disableBrowser: false,
        allowRemoteAccess: null,
        blockedSites: [],
      };
      for (const source of sources) {
        if (source.values.disableBrowser !== undefined)
          effective.disableBrowser = source.values.disableBrowser;
        if (source.values.allowRemoteAccess !== undefined)
          effective.allowRemoteAccess = source.values.allowRemoteAccess;
        if (source.values.blockedSites !== undefined)
          effective.blockedSites = source.values.blockedSites;
      }
      return effective;
    };
    expect(loosenings(lastWins)).not.toEqual([]);
  });

  it("counts a source past what a report carries", () => {
    const quiet: PolicySource = {
      kind: "drop-in",
      location: "/policy.d/a.json",
      state: "read",
      values: { disableBrowser: false },
      unknownKeys: [],
      unknownValues: [],
    };
    const last: PolicySource = {
      ...quiet,
      values: { disableRemoteAccess: true },
    };
    const policy = policyOf([...Array(POLICY_SOURCES_MAX).fill(quiet), last]);
    expect(policy.sources).toHaveLength(POLICY_SOURCES_MAX);
    expect(policy.effective).toEqual({ ...NO_POLICY, disableRemoteAccess: true });
  });
});

describe("a task reads the strictest of its home's and its computer's policy", () => {
  const EFFECTIVE: (Effective | null)[] = [null];
  for (const disableBrowser of [false, true])
    for (const allowRemoteAccess of [null, [], ["phones"], ["phones", "work-computers"]])
      for (const blockedSites of [[], ["ads.example.com"], ["*.tracker.example"]])
        EFFECTIVE.push({ disableBrowser, allowRemoteAccess, blockedSites });

  it("for every pair, either way round, by each key's rule", () => {
    for (const home of EFFECTIVE)
      for (const computer of EFFECTIVE) {
        const lists = [home, computer].flatMap((policy) =>
          policy?.allowRemoteAccess ? [policy.allowRemoteAccess] : [],
        );
        const want: Effective = {
          disableBrowser: Boolean(home?.disableBrowser || computer?.disableBrowser),
          allowRemoteAccess:
            lists.length === 0
              ? null
              : [...new Set(lists.flat())]
                  .filter((item) => lists.every((l) => l.includes(item)))
                  .sort(),
          blockedSites: [
            ...new Set([...(home?.blockedSites ?? []), ...(computer?.blockedSites ?? [])]),
          ].sort(),
        };
        expect(strictestPolicy([home, computer], LIST_RULES)).toEqual(want);
        expect(strictestPolicy([computer, home], LIST_RULES)).toEqual(want);
      }
  });

  it("with the shipped keys, as the task's policy reads them", () => {
    const off: EffectivePolicy = {
      ...NO_POLICY,
      disableBrowser: true,
      disableUsageConnection: true,
      disablePersonalResources: false,
      disableClaudePluginSkills: false,
      disableRepositorySkills: false,
      disableBuiltInBrowserEngine: true,
      updateChannel: "alpha",
      runbooks: { lessons: true, "formal-verification": true },
    };
    const remote: EffectivePolicy = {
      ...NO_POLICY,
      disableRemoteAccess: true,
      restrictLoopbackMcp: true,
      disableDiagnostics: true,
      updateChannel: "stable",
      runbooks: { "formal-verification": false },
    };
    expect(strictestPolicy([off, remote])).toEqual({
      ...NO_POLICY,
      disableBrowser: true,
      disableRemoteAccess: true,
      restrictLoopbackMcp: true,
      disableDiagnostics: true,
      disableUsageConnection: true,
      disablePersonalResources: false,
      disableClaudePluginSkills: false,
      disableRepositorySkills: false,
      disableBuiltInBrowserEngine: true,
      updateChannel: "stable",
      runbooks: { "formal-verification": false, lessons: true },
    });
    expect(strictestPolicy([null, null])).toEqual(NO_POLICY);
  });
});

/** A bounded check of switch keys on the shipped key table: each key absent, false or true, every list of up to three sources in every order. */
function describeShippedSwitches(title: string, KEYS: readonly ManagedPolicyKey[]) {
  describe(title, () => {
    const base = {
      kind: "file",
      location: "/policy",
      unknownKeys: [],
      unknownValues: [],
    } satisfies Partial<PolicySource>;
    let everyValues: ManagedPolicyValues[] = [{}];
    for (const key of KEYS)
      everyValues = everyValues.flatMap((values) =>
        SWITCHES.map((value) => (value === undefined ? values : { ...values, [key]: value })),
      );
    const shipped: PolicySource[] = [
      ...everyValues.map((values) => ({
        ...base,
        state: "read" as const,
        values,
      })),
      // An unreadable source carries no values; its state alone counts.
      { ...base, state: "unreadable", values: {} },
    ];

    it("checks keys the shipped table applies as switches", () => {
      for (const key of KEYS) expect(POLICY_KEY_RULES[key]).toEqual({ kind: "switch" });
    });

    it("for every list of up to three sources, in every order", () => {
      let cases = 0;
      const wrong: string[] = [];
      let lists: PolicySource[][] = [[]];
      const check = (list: PolicySource[]) => {
        const got = strictestOf(list);
        const unreadable = list.some((source) => source.state === "unreadable");
        // Over half a million lists: each is compared by hand and only a wrong
        // answer reaches expect, which would take minutes called on every one.
        for (const key of KEYS) {
          const want = unreadable || list.some((source) => source.values[key] === true);
          if (got[key] !== want && wrong.length < 5) wrong.push(JSON.stringify({ list, key }));
        }
        cases++;
      };
      check([]);
      for (let length = 1; length <= 3; length++) {
        lists = lists.flatMap((list) => shipped.map((source) => [...list, source]));
        for (const list of lists) check(list);
      }
      expect(wrong).toEqual([]);
      // Each key absent, false or true across the read sources, and the unreadable one.
      const sources = 3 ** KEYS.length + 1;
      expect(cases).toBe(1 + sources + sources ** 2 + sources ** 3);
    });

    it("a task's two policies, for every pair either way round", () => {
      const every: (EffectivePolicy | null)[] = [null];
      for (let bits = 0; bits < 2 ** KEYS.length; bits++)
        every.push({
          ...NO_POLICY,
          ...Object.fromEntries(KEYS.map((key, at) => [key, (bits & (1 << at)) !== 0])),
        } as EffectivePolicy);
      for (const home of every)
        for (const computer of every) {
          const want = {
            ...NO_POLICY,
            ...Object.fromEntries(
              KEYS.map((key) => [key, Boolean(home?.[key] || computer?.[key])]),
            ),
          };
          expect(strictestPolicy([home, computer])).toEqual(want);
          expect(strictestPolicy([computer, home])).toEqual(want);
        }
    });
  });
}

/**
 * The approved policy-locked-switches plan holds Diagnostics
 * (`disableDiagnostics`) and the person's reporting connection
 * (`disableUsageConnection`) to the switch rule: true wins, and an
 * unreadable source turns each on. A bounded check on the shipped key table:
 * every list of up to three sources, each read or unreadable with these two
 * and the first two switches each absent, false or true, in every order.
 */
describeShippedSwitches(
  "the shipped switches, Diagnostics and the reporting connection among them",
  ["disableBrowser", "disableRemoteAccess", "disableDiagnostics", "disableUsageConnection"],
);

/**
 * The approved policy-skill-switches part holds personal resources, Claude
 * plugin skills and a project's own skills to the same switch rule: true
 * wins, an unreadable source turns each on, and a task reads the strictest
 * of its home's and its computer's policy.
 */
describeShippedSwitches("the skill switches", [
  "disablePersonalResources",
  "disableClaudePluginSkills",
  "disableRepositorySkills",
]);

/**
 * `disableBuiltInBrowserEngine` holds to the switch rule (docs/managed-policy.md,
 * "Keys"): true from any source wins, and an unreadable source turns it on, so
 * the crew's browser never falls back to the built-in engine once any source
 * asks for installed browsers only. A bounded check on the shipped key table:
 * every list of up to three sources, each read or unreadable with this key and
 * the first two switches each absent, false or true, in every order; and a
 * task's two policies, where a report from a computer built before the key
 * names none of it.
 */
describe("the built-in browser engine switch", () => {
  const KEYS = ["disableBrowser", "disableRemoteAccess", "disableBuiltInBrowserEngine"] as const;
  const base = {
    kind: "file",
    location: "/policy",
    unknownKeys: [],
    unknownValues: [],
  } satisfies Partial<PolicySource>;
  let everyValues: ManagedPolicyValues[] = [{}];
  for (const key of KEYS)
    everyValues = everyValues.flatMap((values) =>
      SWITCHES.map((value) => (value === undefined ? values : { ...values, [key]: value })),
    );
  const sources: PolicySource[] = [
    ...everyValues.map((values) => ({ ...base, state: "read" as const, values })),
    // An unreadable source carries no values; its state alone counts.
    { ...base, state: "unreadable", values: {} },
  ];

  it("is a switch in the shipped table", () => {
    expect(POLICY_KEY_RULES.disableBuiltInBrowserEngine).toEqual({ kind: "switch" });
  });

  it("for every list of up to three sources, in every order", () => {
    let cases = 0;
    const wrong: string[] = [];
    let lists: PolicySource[][] = [[]];
    const check = (list: PolicySource[]) => {
      const got = strictestOf(list);
      const unreadable = list.some((source) => source.state === "unreadable");
      for (const key of KEYS) {
        const want = unreadable || list.some((source) => source.values[key] === true);
        if (got[key] !== want && wrong.length < 5) wrong.push(JSON.stringify({ list, key }));
      }
      cases++;
    };
    check([]);
    for (let length = 1; length <= 3; length++) {
      lists = lists.flatMap((list) => sources.map((source) => [...list, source]));
      for (const list of lists) check(list);
    }
    expect(wrong).toEqual([]);
    // 28 sources: 27 read ones and the unreadable one; 1 + 28 + 28² + 28³ lists.
    expect(cases).toBe(1 + 28 + 28 ** 2 + 28 ** 3);
  });

  it("a task's two policies, for every pair either way round", () => {
    const every: (EffectivePolicy | null)[] = [null];
    for (let bits = 0; bits < 2 ** KEYS.length; bits++)
      every.push({
        ...NO_POLICY,
        ...Object.fromEntries(KEYS.map((key, at) => [key, (bits & (1 << at)) !== 0])),
      } as EffectivePolicy);
    const { disableBuiltInBrowserEngine: _, ...older } = NO_POLICY;
    every.push(older as EffectivePolicy);
    for (const home of every)
      for (const computer of every) {
        const want = {
          ...NO_POLICY,
          ...Object.fromEntries(KEYS.map((key) => [key, Boolean(home?.[key] || computer?.[key])])),
        };
        expect(strictestPolicy([home, computer])).toEqual(want);
        expect(strictestPolicy([computer, home])).toEqual(want);
      }
  });
});

/**
 * The approved approval-modes-policy part of INF-10461's plan: "allowed
 * modes are the intersection of every source; an empty intersection or an
 * unreadable source allows only ask, following the fail-closed answer on
 * INF-10427; review lists are the union of every source", and "the crew's
 * mode is the person's pick within what Infinitary's policy allows". A
 * bounded check on the shipped keys: every list of up to three sources, each
 * unreadable or naming `allowedApprovalModes` as any subset of the three
 * modes or not at all, with or without review rules, in every order, and
 * every pick. The expected answer is worked out from those sentences.
 *
 * It reaches the merge and the pick: whatever the sources and the pick, the
 * mode chosen is one every source allows, or Ask first alone. That the
 * session then asks its client for that mode, and lets go when it changes, is
 * checked in claudeBypassPolicy.integration.test.ts,
 * useOnHold.approval.test.ts and crewSessions.approvalChange.test.ts, not
 * here.
 */
describe("the crew's approval modes and review rules", () => {
  const base = {
    kind: "file",
    location: "/policy",
    unknownKeys: [],
    unknownValues: [],
  } satisfies Partial<PolicySource>;
  const SUBSETS: (ApprovalMode[] | undefined)[] = [undefined];
  for (let bits = 0; bits < 2 ** APPROVAL_MODES.length; bits++)
    SUBSETS.push(APPROVAL_MODES.filter((_, at) => (bits & (1 << at)) !== 0));
  const REVIEWS: ManagedPolicyValues["autoReview"][] = [
    undefined,
    { environment: ["Source control: github.com/example-org and its repositories"] },
    { soft_deny: ["Never push to a repository outside example-org"], hard_deny: [] },
  ];
  const sources: PolicySource[] = [{ ...base, state: "unreadable", values: {} }];
  for (const modes of SUBSETS)
    for (const review of REVIEWS) {
      const values: ManagedPolicyValues = {};
      if (modes) values.allowedApprovalModes = modes;
      if (review) values.autoReview = review;
      sources.push({ ...base, state: "read", values });
    }

  /** The plan's sentences: the intersection of every source, or only ask. */
  function wantModes(list: readonly PolicySource[]): ApprovalMode[] {
    if (list.some((source) => source.state === "unreadable")) return ["ask"];
    const named = list.flatMap((source) =>
      source.values.allowedApprovalModes ? [source.values.allowedApprovalModes] : [],
    );
    const every = APPROVAL_MODES.filter((mode) => named.every((modes) => modes.includes(mode)));
    return every.length > 0 ? every : ["ask"];
  }

  function* every(size: number): Generator<PolicySource[]> {
    yield [];
    let lists: PolicySource[][] = [[]];
    for (let length = 1; length <= size; length++) {
      lists = lists.flatMap((list) => sources.map((source) => [...list, source]));
      yield* lists;
    }
  }

  function wrongAnswers(merge: (list: readonly PolicySource[]) => EffectivePolicy): string[] {
    const wrong: string[] = [];
    for (const list of every(3)) {
      const effective = merge(list);
      const allowed = allowedApprovalModes(effective);
      const read = list.filter((source) => source.state === "read");
      const fault =
        // Within every source that names the modes, and only ask once one is
        // unreadable or they share none: ask is the one mode allowed beyond a
        // source's list, and only alone.
        JSON.stringify(allowed) !== JSON.stringify(wantModes(list)) ||
        read.some((source) =>
          allowed.some(
            (mode) =>
              !(source.values.allowedApprovalModes ?? [mode]).includes(mode) &&
              !(mode === "ask" && allowed.length === 1),
          ),
        ) ||
        // Every source's review rules reach the merge.
        read.some((source) =>
          Object.entries(source.values.autoReview ?? {}).some(([name, rules]) =>
            rules.some(
              (rule) =>
                !effective.autoReview[name as keyof typeof effective.autoReview].includes(rule),
            ),
          ),
        ) ||
        // Whatever the person picks, the crew runs a mode the policy allows.
        APPROVAL_MODES.some((pick) => !allowed.includes(crewApprovalMode(pick, allowed)));
      if (fault && wrong.length < 5) wrong.push(JSON.stringify(list.map((s) => s.values)));
    }
    return wrong;
  }

  it("for every list of up to three sources, in every order, and every pick", () => {
    expect(sources).toHaveLength(28);
    expect(wrongAnswers((list) => strictestOf(list))).toEqual([]);
  });

  it("the check finds a merge where the last source naming the modes wins", () => {
    const lastWins = (list: readonly PolicySource[]): EffectivePolicy => {
      const effective = strictestOf(list);
      const last = list.findLast((source) => source.values.allowedApprovalModes !== undefined);
      return { ...effective, allowedApprovalModes: last?.values.allowedApprovalModes ?? null };
    };
    expect(wrongAnswers(lastWins)).not.toEqual([]);
  });

  it("a task's modes are within both its home's and its computer's", () => {
    const policies: (EffectivePolicy | null)[] = [null];
    for (const modes of SUBSETS)
      policies.push({ ...NO_POLICY, allowedApprovalModes: modes ?? null });
    for (const home of policies)
      for (const computer of policies) {
        const both = APPROVAL_MODES.filter((mode) =>
          [home, computer].every(
            (side) => !side?.allowedApprovalModes || side.allowedApprovalModes.includes(mode),
          ),
        );
        const want = both.length > 0 ? both : ["ask"];
        expect(allowedApprovalModes(strictestPolicy([home, computer]))).toEqual(want);
        expect(allowedApprovalModes(strictestPolicy([computer, home]))).toEqual(want);
      }
  });
});

/**
 * The approved policy-locked-values part's two keys, by the rules
 * docs/managed-policy.md, "The strictest value wins", writes for them:
 *
 * - The update channel comes to Stable whenever any source sets Stable, or a
 *   channel this version does not know, and to Alpha only when every source
 *   that names a channel names Alpha; no source naming one leaves it unset.
 * - A source that cannot be read locks the update channel at Stable.
 * - A runbook is kept off when any source turns it off, and kept on only
 *   when every source that names it turns it on; one no source names is not
 *   locked either way.
 * - A source that cannot be read locks no runbook either way.
 * - The sources named behind the channel are every unreadable one and each
 *   that names the channel it came to; behind a runbook's lock, each that
 *   locks it the way it came to.
 *
 * A bounded check on the real merge and the shipped key table: every list
 * of up to three sources in every order, each unreadable or read with the
 * channel absent, Stable, Alpha or one this version does not know, and
 * runbooks absent or two ids each unnamed, on or off. The expected answer
 * is worked out here from those sentences, never from the merge.
 */
describe("the update channel's choice and the runbooks' locks", () => {
  const IDS = ["lessons", "formal-verification"] as const;
  const CHANNELS: readonly (string | undefined)[] = [undefined, "stable", "alpha", "beta"];
  const LOCKS: (Record<string, boolean> | undefined)[] = [undefined];
  for (const first of [undefined, true, false])
    for (const second of [undefined, true, false])
      LOCKS.push({
        ...(first === undefined ? {} : { [IDS[0]]: first }),
        ...(second === undefined ? {} : { [IDS[1]]: second }),
      });
  const base = {
    kind: "file",
    location: "/policy",
    unknownKeys: [],
    unknownValues: [],
  } satisfies Partial<PolicySource>;
  // Each source's own location, so the sources named behind a value are
  // told apart by place in the list.
  const SOURCES: PolicySource[] = [{ ...base, state: "unreadable", values: {} }];
  for (const updateChannel of CHANNELS)
    for (const runbooks of LOCKS)
      SOURCES.push({
        ...base,
        state: "read",
        values: {
          ...(updateChannel === undefined ? {} : { updateChannel }),
          ...(runbooks === undefined ? {} : { runbooks }),
        } as ManagedPolicyValues,
      });

  type Want = {
    updateChannel: string | null;
    runbooks: Record<string, boolean>;
    channelBy: number[];
    lockBy: Record<string, number[]>;
  };

  /** The rule's sentences, worked out from the list. */
  function want(list: readonly PolicySource[]): Want {
    const unreadable = list.some((source) => source.state === "unreadable");
    const named = list
      .filter((source) => source.state === "read" && source.values.updateChannel !== undefined)
      .map((source) => source.values.updateChannel as string);
    const updateChannel = unreadable
      ? "stable"
      : named.length === 0
        ? null
        : named.every((channel) => channel === "alpha")
          ? "alpha"
          : "stable";
    const runbooks: Record<string, boolean> = {};
    const lockBy: Record<string, number[]> = {};
    for (const id of IDS) {
      const says = list.flatMap((source) =>
        source.state === "read" && source.values.runbooks?.[id] !== undefined
          ? [source.values.runbooks[id] as boolean]
          : [],
      );
      if (says.length === 0) continue;
      runbooks[id] = says.every((on) => on);
      lockBy[id] = list.flatMap((source, at) =>
        source.state === "read" && source.values.runbooks?.[id] === runbooks[id] ? [at] : [],
      );
    }
    const channelBy = list.flatMap((source, at) => {
      if (source.state === "unreadable") return [at];
      const channel = source.values.updateChannel;
      if (channel === undefined) return [];
      return (channel === "alpha" ? "alpha" : "stable") === updateChannel ? [at] : [];
    });
    return { updateChannel, runbooks, channelBy, lockBy };
  }

  function got(list: readonly PolicySource[]): Want {
    // A list's sources are the same objects many times over; their place in
    // the list is what tells them apart.
    const placed = list.map((source, at) => ({ ...source, location: `/policy/${at}` }));
    const policy = policyOf(placed);
    const at = (sources: readonly { location: string }[]) =>
      sources.map((source) => Number(source.location.slice("/policy/".length)));
    const lockBy: Record<string, number[]> = {};
    for (const id of IDS)
      if (Object.hasOwn(policy.effective.runbooks, id))
        lockBy[id] = at(lockSetBy(policy, "runbooks", id));
    return {
      updateChannel: policy.effective.updateChannel,
      runbooks: { ...policy.effective.runbooks },
      channelBy: at(setBy(policy, "updateChannel")),
      lockBy,
    };
  }

  it("checks keys the shipped table applies as a choice and as locks", () => {
    expect(POLICY_KEY_RULES.updateChannel).toEqual({
      kind: "choice",
      choices: ["stable", "alpha"],
    });
    expect(POLICY_KEY_RULES.runbooks.kind).toBe("locks");
  });

  it("for every list of up to three sources, in every order", () => {
    let cases = 0;
    const wrong: string[] = [];
    const check = (list: PolicySource[]) => {
      const expected = want(list);
      const actual = got(list);
      // Over seventy thousand lists: each is compared by hand and only a
      // wrong answer reaches expect, which would take minutes on every one.
      if (JSON.stringify(sorted(actual)) !== JSON.stringify(sorted(expected)) && wrong.length < 5)
        wrong.push(JSON.stringify({ list: list.map((s) => s.values), expected, actual }));
      cases++;
    };
    check([]);
    let lists: PolicySource[][] = [[]];
    for (let length = 1; length <= 3; length++) {
      lists = lists.flatMap((list) => SOURCES.map((source) => [...list, source]));
      for (const list of lists) check(list);
    }
    expect(wrong).toEqual([]);
    // Four channels by ten runbook maps, and the unreadable source.
    const sources = CHANNELS.length * LOCKS.length + 1;
    expect(sources).toBe(41);
    expect(cases).toBe(1 + sources + sources ** 2 + sources ** 3);
  });

  it("a task's two policies, for every pair either way round", () => {
    const every: (EffectivePolicy | null)[] = [null];
    for (const updateChannel of [null, "stable", "alpha", "beta"])
      for (const runbooks of LOCKS)
        every.push({
          ...NO_POLICY,
          updateChannel,
          runbooks: runbooks ?? {},
        } as EffectivePolicy);
    for (const home of every)
      for (const computer of every) {
        const channels = [home, computer].flatMap((policy) =>
          policy?.updateChannel ? [policy.updateChannel] : [],
        );
        const runbooks: Record<string, boolean> = {};
        for (const id of IDS) {
          const says = [home, computer].flatMap((policy) =>
            policy && Object.hasOwn(policy.runbooks, id) ? [policy.runbooks[id] as boolean] : [],
          );
          if (says.length > 0) runbooks[id] = says.every((on) => on);
        }
        const wanted = {
          ...NO_POLICY,
          updateChannel:
            channels.length === 0
              ? null
              : channels.every((channel) => channel === "alpha")
                ? "alpha"
                : "stable",
          runbooks,
        };
        expect(strictestPolicy([home, computer])).toEqual(wanted);
        expect(strictestPolicy([computer, home])).toEqual(wanted);
      }
  });
});

/**
 * The organization-hooks part's merge (docs/managed-policy.md, "The
 * strictest value wins"): every hook any read source names runs, each once,
 * in one order whatever order the sources came in, and an unreadable source
 * adds none; `allowManagedHooksOnly` is a switch, on once any source turns
 * it on or any source is unreadable. A bounded check on the real merge over
 * every list of up to three sources, each read or unreadable, with the
 * switch absent, false or true and the hooks absent, empty, one hook, two,
 * the same two grouped another way, one repeated, or one with another time
 * limit; the expected answer is worked out here as a set of hooks.
 */
describe("an organization's hooks and allowManagedHooksOnly", () => {
  const GUARD = { type: "command", command: "/usr/local/bin/acme-guard", timeout: 30 };
  const AUDIT = { type: "command", command: "/opt/acme/bin/audit-edit" };
  const HOOKS: readonly (PolicyHooks | undefined)[] = [
    undefined,
    {},
    { PreToolUse: [{ matcher: "Bash", hooks: [GUARD] }] },
    {
      PreToolUse: [{ matcher: "Bash", hooks: [GUARD] }],
      PostToolUse: [{ matcher: "Edit|Write", hooks: [AUDIT] }],
    },
    {
      PostToolUse: [{ matcher: "Edit|Write", hooks: [AUDIT, AUDIT] }],
      PreToolUse: [
        { matcher: "Bash", hooks: [] },
        { matcher: "Bash", hooks: [GUARD] },
      ],
    },
    { PreToolUse: [{ matcher: "Bash", hooks: [{ ...GUARD, timeout: 60 }] }] },
  ];
  const base = {
    kind: "file",
    location: "/policy",
    unknownKeys: [],
    unknownValues: [],
  } satisfies Partial<PolicySource>;
  const SOURCES: PolicySource[] = [{ ...base, state: "unreadable", values: {} }];
  for (const allowManagedHooksOnly of SWITCHES)
    for (const hooks of HOOKS)
      SOURCES.push({
        ...base,
        state: "read",
        values: {
          ...(allowManagedHooksOnly === undefined ? {} : { allowManagedHooksOnly }),
          ...(hooks === undefined ? {} : { hooks }),
        } as ManagedPolicyValues,
      });

  /** Each hook as one line: its event, matcher and fields. */
  const lines = (hooks: PolicyHooks | undefined): string[] =>
    Object.entries(hooks ?? {}).flatMap(([event, groups]) =>
      groups.flatMap((group) =>
        group.hooks.map((hook) => JSON.stringify([event, group.matcher ?? "", sorted(hook)])),
      ),
    );

  /** The rule's sentences, worked out from the list. */
  function want(list: readonly PolicySource[]) {
    const read = list.filter((source) => source.state === "read");
    return {
      hooks: [...new Set(read.flatMap((source) => lines(source.values.hooks)))].sort(),
      managedOnly:
        list.some((source) => source.state === "unreadable") ||
        read.some((source) => source.values.allowManagedHooksOnly === true),
    };
  }

  function got(list: readonly PolicySource[]) {
    const effective = policyOf(list).effective;
    return {
      hooks: lines(effective.hooks).sort(),
      managedOnly: effective.allowManagedHooksOnly,
      // Each hook once: a repeat would run the same command twice at one call.
      repeats: lines(effective.hooks).length - new Set(lines(effective.hooks)).size,
      text: JSON.stringify(effective.hooks),
    };
  }

  function wrongIn(merge: (list: readonly PolicySource[]) => ReturnType<typeof got>): {
    cases: number;
    wrong: string[];
  } {
    let cases = 0;
    const wrong: string[] = [];
    const check = (list: PolicySource[]) => {
      const expected = want(list);
      const actual = merge(list);
      const reversed = merge([...list].reverse());
      cases++;
      if (
        wrong.length < 5 &&
        (JSON.stringify(actual.hooks) !== JSON.stringify(expected.hooks) ||
          actual.managedOnly !== expected.managedOnly ||
          actual.repeats !== 0 ||
          actual.text !== reversed.text)
      )
        wrong.push(JSON.stringify({ list: list.map((s) => s.values), expected, actual }));
    };
    check([]);
    let lists: PolicySource[][] = [[]];
    for (let length = 1; length <= 3; length++) {
      lists = lists.flatMap((list) => SOURCES.map((source) => [...list, source]));
      for (const list of lists) check(list);
    }
    return { cases, wrong };
  }

  it("checks keys the shipped table applies as hooks and as a switch", () => {
    expect(POLICY_KEY_RULES.hooks).toEqual({ kind: "hooks" });
    expect(POLICY_KEY_RULES.allowManagedHooksOnly).toEqual({ kind: "switch" });
  });

  it("for every list of up to three sources, in every order", () => {
    const { cases, wrong } = wrongIn(got);
    expect(wrong).toEqual([]);
    // Three switch values by six hook values, and the unreadable source.
    expect(SOURCES.length).toBe(19);
    expect(cases).toBe(1 + 19 + 19 ** 2 + 19 ** 3);
  });

  it("the check finds a merge where the last source naming hooks wins", () => {
    const lastWins = (list: readonly PolicySource[]) => {
      const actual = got(list);
      const named = list.filter((source) => source.state === "read" && source.values.hooks);
      const last = named.at(-1)?.values.hooks;
      return {
        ...actual,
        hooks: lines(last).sort(),
        text: JSON.stringify(joinedHooks(last ? [last] : [])),
      };
    };
    expect(wrongIn(lastWins).wrong).not.toEqual([]);
  });

  it("names every read source that names hooks behind them", () => {
    for (const list of [SOURCES.slice(0, 3), SOURCES.slice(3, 9), [SOURCES[4], SOURCES[2]]]) {
      const placed = (list as PolicySource[]).map((source, at) => ({
        ...source,
        location: `/policy/${at}`,
      }));
      const behind = setBy(policyOf(placed), "hooks").map((source) => source.location);
      expect(behind).toEqual(
        placed.flatMap((source) =>
          source.state === "read" && source.values.hooks !== undefined ? [source.location] : [],
        ),
      );
    }
  });

  it("a task's two policies, for every pair either way round", () => {
    const every: (EffectivePolicy | null)[] = [null];
    for (const allowManagedHooksOnly of [false, true])
      for (const hooks of HOOKS)
        every.push({ ...NO_POLICY, allowManagedHooksOnly, hooks: hooks ?? {} } as EffectivePolicy);
    for (const home of every)
      for (const computer of every) {
        const wanted = {
          hooks: [...new Set([...lines(home?.hooks), ...lines(computer?.hooks)])].sort(),
          managedOnly: Boolean(home?.allowManagedHooksOnly || computer?.allowManagedHooksOnly),
        };
        const one = strictestPolicy([home, computer]);
        const other = strictestPolicy([computer, home]);
        expect({ hooks: lines(one.hooks).sort(), managedOnly: one.allowManagedHooksOnly }).toEqual(
          wanted,
        );
        expect(JSON.stringify(other.hooks)).toBe(JSON.stringify(one.hooks));
        expect(other.allowManagedHooksOnly).toBe(one.allowManagedHooksOnly);
      }
  });
});

/** A value with every object's keys in one order, so two answers compare as text. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => [key, sorted(item)]),
  );
}

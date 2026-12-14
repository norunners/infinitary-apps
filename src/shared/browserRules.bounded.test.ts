import { describe, expect, it } from "vitest";
import {
  type BrowserRules,
  browserRulesOf,
  type HeaderRule,
  headerRuleOf,
  headerRuleText,
  headersFor,
  pageRefusal,
} from "./browserRules";
import {
  browserRuleValues,
  type EffectivePolicy,
  type PolicySource,
  strictestBrowserRules,
  strictestOf,
} from "./managedPolicy";

/**
 * The rule (the approved plan's part "browser-native rules";
 * docs/managed-policy.md, "The crew's browser"): the organization's rules
 * for the crew's browser, merged from every source, are never looser than
 * any one source's alone. For every address, a page any one source refuses
 * - its blocked list names it, or its allowed list does not - the merged
 * rules refuse; a header any one source adds there, the merged rules add
 * with the same value or refuse the site for a clash; and a switch any one
 * source turns on stays on. An unreadable source counts as allowing nothing
 * and turning both switches on.
 *
 * A bounded check on the real merge and matcher: every list of up to two
 * sources, in either order, drawn from an unreadable source and every
 * combination of the values below, and every ordered list of three drawn
 * from every seventh of them, each tried at every address below. Each
 * source's own verdict is worked out here from its values alone, never from
 * the merge.
 */

const RULE_A: HeaderRule = {
  urls: ["google.com"],
  name: "X-GoogApps-Allowed-Domains",
  value: "example.com",
};
// The same header on a site under RULE_A's with another value: a clash there.
const RULE_B: HeaderRule = { ...RULE_A, urls: ["accounts.google.com"], value: "example.org" };

const BLOCKED: readonly (string[] | undefined)[] = [
  undefined,
  [],
  ["example.com/admin"],
  [".example.com", "https://*"],
];
const ALLOWED: readonly (string[] | undefined)[] = [
  undefined,
  [],
  ["example.com"],
  ["docs.example.com", "google.com"],
];
const HEADERS: readonly (HeaderRule[] | undefined)[] = [undefined, [], [RULE_A], [RULE_B]];
const SWITCHES: readonly [boolean | undefined, boolean | undefined][] = [
  [undefined, undefined],
  [true, false],
  [false, true],
];

const ADDRESSES = [
  "https://example.com/",
  "https://example.com/admin/users",
  "http://example.com/admin",
  "https://docs.example.com/guide",
  "http://docs.example.com/",
  "https://accounts.google.com/signin",
  "https://mail.google.com/",
  "https://other.test/",
].map((address) => new URL(address));

function everySource(): PolicySource[] {
  const base = {
    kind: "file",
    location: "/policy",
    unknownKeys: [],
    unknownValues: [],
  } satisfies Partial<PolicySource>;
  const sources: PolicySource[] = [{ ...base, state: "unreadable", values: {} }];
  for (const blocked of BLOCKED)
    for (const allowed of ALLOWED)
      for (const headers of HEADERS)
        for (const [downloads, http] of SWITCHES) {
          const values: PolicySource["values"] = {};
          if (blocked) values.browserBlockedUrls = blocked;
          if (allowed) values.browserAllowedUrls = allowed;
          if (headers) values.browserRequestHeaders = headers.map(headerRuleText);
          if (downloads !== undefined) values.disableBrowserDownloads = downloads;
          if (http !== undefined) values.disableBrowserHttpOverride = http;
          sources.push({ ...base, state: "read", values });
        }
  return sources;
}

const SOURCES = everySource();

/** One source's rules from its own values, as the rule's sentences read them. */
function aloneOf(source: PolicySource): BrowserRules {
  if (source.state === "unreadable")
    return { blocked: [], allowed: [], headers: [], downloadsOff: true, httpLocked: true };
  const values = source.values;
  return {
    blocked: values.browserBlockedUrls ?? [],
    allowed: values.browserAllowedUrls ?? null,
    headers: (values.browserRequestHeaders ?? []).flatMap((text) => headerRuleOf(text) ?? []),
    downloadsOff: values.disableBrowserDownloads === true,
    httpLocked: values.disableBrowserHttpOverride === true,
  };
}

/** Where the merged rules are looser than one source's, in words; empty when they never are. */
function looser(merged: BrowserRules, alone: BrowserRules): string[] {
  const found: string[] = [];
  if (alone.downloadsOff && !merged.downloadsOff) found.push("downloads on");
  if (alone.httpLocked && !merged.httpLocked) found.push("Open over http on");
  for (const url of ADDRESSES) {
    const mergedHeaders = headersFor(merged, url);
    const clash = "clash" in mergedHeaders;
    if (pageRefusal(alone, url) && !pageRefusal(merged, url) && !clash)
      found.push(`${url.href} opens`);
    const own = headersFor(alone, url);
    if ("clash" in own) {
      if (!clash) found.push(`${url.href} opens despite a clash`);
      continue;
    }
    if (clash) continue;
    for (const header of own.headers)
      if (
        !mergedHeaders.headers.some(
          (sent) =>
            sent.name.toLowerCase() === header.name.toLowerCase() && sent.value === header.value,
        )
      )
        found.push(`${url.href} lacks ${header.name}`);
  }
  return found;
}

/** Every ordered list of `length` sources drawn from `from`, repeats included. */
function listsOf(from: readonly PolicySource[], length: number): PolicySource[][] {
  if (length === 0) return [[]];
  return listsOf(from, length - 1).flatMap((list) => from.map((source) => [...list, source]));
}

// Every seventh source, the unreadable one first among them: 28 sources.
// Seven shares no factor with the 3 switch values or the 4 values of each
// other family, so the 27 readable ones hold every value of every family, and
// their 21,952 ordered triples include header clashes and both switches.
const SOME = SOURCES.filter((_, index) => index % 7 === 0);

function loosenings(
  merge: (sources: readonly PolicySource[]) => BrowserRules,
  lists: readonly PolicySource[][] = listsOf(SOURCES, 2),
): string[] {
  const found: string[] = [];
  for (const list of lists) {
    const merged = merge(list);
    for (const source of list)
      for (const problem of looser(merged, aloneOf(source)))
        found.push(`${JSON.stringify(list.map((each) => each.values))}: ${problem}`);
  }
  return found;
}

const realMerge = (sources: readonly PolicySource[]) =>
  browserRulesOf(strictestOf(sources) as EffectivePolicy);

describe("merged browser rules are never looser than any one source", () => {
  it("for every list of up to two sources, in either order, at every address", () => {
    // 1 unreadable source and 4 × 4 × 4 × 3 read ones.
    expect(SOURCES).toHaveLength(1 + 4 * 4 * 4 * 3);
    for (const source of SOURCES) expect(looser(realMerge([source]), aloneOf(source))).toEqual([]);
    expect(loosenings(realMerge)).toEqual([]);
  });

  it("for every list of three sources drawn from every seventh, in every order", () => {
    expect(SOME).toHaveLength(28);
    expect(loosenings(realMerge, listsOf(SOME, 3))).toEqual([]);
  });

  it("the check finds a merge where the last source wins", () => {
    // The merge the rule forbids: each key takes the last source that names it.
    const lastWins = (sources: readonly PolicySource[]): BrowserRules => {
      let rules = aloneOf({ ...sources[0], state: "read", values: {} } as PolicySource);
      for (const source of sources) {
        const own = aloneOf(source);
        const values = source.values;
        rules = {
          blocked: values.browserBlockedUrls ? own.blocked : rules.blocked,
          allowed: values.browserAllowedUrls ? own.allowed : rules.allowed,
          headers: values.browserRequestHeaders ? own.headers : rules.headers,
          downloadsOff:
            values.disableBrowserDownloads !== undefined ? own.downloadsOff : rules.downloadsOff,
          httpLocked:
            values.disableBrowserHttpOverride !== undefined ? own.httpLocked : rules.httpLocked,
        };
      }
      return rules;
    };
    expect(loosenings(lastWins)).not.toEqual([]);
  });
});

/**
 * The rule (the captain's answer to this change's review, "also apply the
 * home's rules on computers that run its work"; docs/managed-policy.md,
 * "The crew's browser"): a task's browser rules on a computer that runs
 * work are never looser than that computer's policy alone or its home's
 * alone. A bounded check on the real join, `strictestBrowserRules`: every
 * pair of computers whose policy is one of the sources above, the
 * unreadable one included, each as its own effective policy, at every
 * address, in either order.
 */
describe("a task's browser rules on a computer that runs work are never looser than its own or its home's", () => {
  const effectiveOf = (source: PolicySource) => strictestOf([source]) as EffectivePolicy;
  const loosenedBy = (join: (own: EffectivePolicy, home: EffectivePolicy) => BrowserRules) => {
    const found: string[] = [];
    for (const own of SOURCES)
      for (const home of SOURCES) {
        const joined = join(effectiveOf(own), effectiveOf(home));
        for (const computer of [own, home])
          for (const problem of looser(joined, aloneOf(computer)))
            found.push(`${JSON.stringify([own.values, home.values])}: ${problem}`);
      }
    return found;
  };

  it("for every pair of computers' policies, at every address", () => {
    expect(
      loosenedBy((own, home) =>
        browserRulesOf(strictestBrowserRules(browserRuleValues(own), browserRuleValues(home))),
      ),
    ).toEqual([]);
  });

  it("the check finds a join where the computer's own policy alone holds", () => {
    expect(loosenedBy((own) => browserRulesOf(own))).not.toEqual([]);
  });
});

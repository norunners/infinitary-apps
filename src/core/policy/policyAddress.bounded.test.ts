import {
  type EffectiveOf,
  type PolicyAddressSourceOf,
  type PolicySourceOf,
  type PolicyValuesOf,
  policyOf,
} from "@shared/managedPolicy";
import { describe, expect, it } from "vitest";
import { LIST_RULES } from "../../../tests/fixtures/policyListRules";
import {
  type SigningKey,
  signedAnswer,
  signingKey,
} from "../../../tests/helpers/policyAddressStandIn";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type AddressAnswer, PolicyAddressReader } from "./policyAddress";
import { signingKeyOf } from "./readPolicy";

/**
 * The rule (docs/managed-policy.md, "A policy address", from the approved
 * policy address plan and the captain's answer "unreadable"): a policy
 * address only adds to the merge. Whatever it answers or fails to answer,
 * what every key comes to with it is never looser than without it; while it
 * holds a good copy it counts as a source setting that copy's keys, and
 * with no good copy, or after an answer it refuses, it is unreadable, which
 * turns every switch on and empties every allow list.
 *
 * A bounded check on the real reader and merge, over a table with one key
 * of each kind (`LIST_RULES`): every list of up to two sources on the
 * computer, beside an address in each of these states - no answer and
 * nothing kept; each of the 48 policy shapes served, or kept from the last
 * start with no answer since; and a kept copy
 * followed by each refused answer (another key's signature, an older
 * serial, an expired copy, a redirect, a body that is not a signed policy,
 * a body past the size cap). Each answer is signed with a real Ed25519 key
 * and read through the reader as the computer reads it, kept copy and all.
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

function everyShape(): PolicyValuesOf<Rules>[] {
  const shapes: PolicyValuesOf<Rules>[] = [];
  for (const disableBrowser of SWITCHES)
    for (const allowRemoteAccess of ALLOWS)
      for (const blockedSites of BLOCKS) {
        const values: PolicyValuesOf<Rules> = {};
        if (disableBrowser !== undefined) values.disableBrowser = disableBrowser;
        if (allowRemoteAccess !== undefined) values.allowRemoteAccess = allowRemoteAccess;
        if (blockedSites !== undefined) values.blockedSites = blockedSites;
        shapes.push(values);
      }
  return shapes;
}

const SHAPES = everyShape();

const LOCAL: Source[] = [
  {
    kind: "file",
    location: "/policy",
    state: "unreadable",
    values: {},
    unknownKeys: [],
    unknownValues: [],
  },
  ...SHAPES.map(
    (values): Source => ({
      kind: "file",
      location: "/policy",
      state: "read",
      values,
      unknownKeys: [],
      unknownValues: [],
    }),
  ),
];

function* localListsUpTo(size: number): Generator<Source[]> {
  yield [];
  let lists: Source[][] = [[]];
  for (let length = 1; length <= size; length++) {
    lists = lists.flatMap((list) => LOCAL.map((source) => [...list, source]));
    yield* lists;
  }
}

const ADDRESS = "https://policy.example.test/infinitary.json";

/** One state of the address: how it got there, and what the rule says it counts as. */
type Outcome = {
  name: string;
  source: PolicyAddressSourceOf<Rules>;
  /** The copy's keys while it holds one, or "unreadable". */
  want: PolicyValuesOf<Rules> | "unreadable";
};

/**
 * Reads the address as a computer does: once at a start that kept `kept`
 * from an earlier start (a copy of serial 5), then the answer `then`.
 */
async function readAddress(
  key: SigningKey,
  kept: PolicyValuesOf<Rules> | null,
  then: AddressAnswer,
): Promise<PolicyAddressSourceOf<Rules>> {
  const folder = scratchDir("policy-address-bounded-");
  const config = {
    address: ADDRESS,
    keys: [signingKeyOf(key.publicKey) as NonNullable<ReturnType<typeof signingKeyOf>>],
    refreshMinutes: 60,
  };
  const reader = (answer: AddressAnswer) =>
    new PolicyAddressReader(
      {
        config,
        folder,
        userAgent: "Infinitary/test",
        fetch: async () => answer,
        changed: () => {},
      },
      LIST_RULES,
    );
  if (kept) {
    const earlier = reader({ kind: "copy", body: signedAnswer(key, { serial: 5, ...kept }) });
    await earlier.read();
    earlier.stop();
  }
  const now = reader(then);
  await now.load();
  await now.read();
  now.stop();
  return now.source();
}

async function everyOutcome(): Promise<Outcome[]> {
  const key = signingKey();
  const outcomes: Outcome[] = [
    {
      name: "no answer, nothing kept",
      source: await readAddress(key, null, { kind: "no-answer" }),
      want: "unreadable",
    },
  ];
  for (const values of SHAPES) {
    outcomes.push(
      {
        name: `served ${JSON.stringify(values)}`,
        source: await readAddress(key, null, {
          kind: "copy",
          body: signedAnswer(key, { serial: 1, ...values }),
        }),
        want: values,
      },
      {
        name: `kept ${JSON.stringify(values)}, no answer`,
        source: await readAddress(key, values, { kind: "no-answer" }),
        want: values,
      },
    );
  }
  const loosest: PolicyValuesOf<Rules> = { disableBrowser: false, allowRemoteAccess: ["phones"] };
  const refused: [string, AddressAnswer][] = [
    ["another key", { kind: "copy", body: signedAnswer(signingKey(), { serial: 6 }) }],
    ["an older serial", { kind: "copy", body: signedAnswer(key, { serial: 4 }) }],
    [
      "an expired copy",
      {
        kind: "copy",
        body: signedAnswer(key, { serial: 6, expires: "2020-01-01T00:00:00Z" }),
      },
    ],
    ["a redirect", { kind: "redirect" }],
    ["not a signed policy", { kind: "copy", body: '{"disableBrowser":false}' }],
    ["past the size cap", { kind: "too-large" }],
  ];
  for (const [name, answer] of refused)
    outcomes.push({
      name: `kept, then ${name}`,
      source: await readAddress(key, loosest, answer),
      want: "unreadable",
    });
  return outcomes;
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

describe("a policy address only adds to the merge", () => {
  it("counts as its copy's keys while it holds one, and as unreadable otherwise", async () => {
    const outcomes = await everyOutcome();
    // 1 + 48 shapes × 2 ways to hold a copy + 6 refusals.
    expect(outcomes).toHaveLength(1 + 48 * 2 + 6);
    for (const { name, source, want } of outcomes) {
      if (want === "unreadable") expect(source.state, name).toBe("unreadable");
      else
        expect({ state: source.state, values: source.values }, name).toEqual({
          state: "read",
          values: want,
        });
    }
  });

  it("never loosens what the sources on the computer come to, and turns every switch on while unreadable", async () => {
    const outcomes = await everyOutcome();
    let cases = 0;
    for (const local of localListsUpTo(2)) {
      const without = policyOf(local, LIST_RULES).effective;
      for (const outcome of outcomes) {
        const withIt = policyOf(local, LIST_RULES, [outcome.source]).effective;
        expect(noLooser(without, withIt), `${outcome.name} beside ${JSON.stringify(local)}`).toBe(
          true,
        );
        if (outcome.want === "unreadable") {
          expect(withIt.disableBrowser, outcome.name).toBe(true);
          expect(withIt.allowRemoteAccess, outcome.name).toEqual([]);
        }
        cases++;
      }
    }
    // 1 + 49 + 49² lists on the computer, beside each of the 103 address states.
    expect(cases).toBe((1 + 49 + 49 ** 2) * 103);
  });
});

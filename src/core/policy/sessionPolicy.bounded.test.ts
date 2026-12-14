import {
  APPROVAL_MODES,
  type ApprovalMode,
  AUTO_REVIEW_RULES_MAX,
  type AutoReviewRules,
  type CrewApproval,
} from "@shared/approvalMode";
import { type EffectivePolicy, NO_POLICY, type PolicyLocks } from "@shared/managedPolicy";
import type { ServedRunbook } from "@shared/runbooks";
import { describe, expect, it } from "vitest";
import { approvalModelRefusal, sessionPolicy } from "./sessionPolicy";

/**
 * The rule (INF-11366's approved plan, part 5, and docs/managed-policy.md,
 * "On every computer"): a crew session's approval mode and runbooks are
 * never looser than what its home sent or than its own computer's policy,
 * the strictest winning. Its mode is the least strict mode at least as
 * strict as the home's that the computer's policy allows, or Ask first when
 * none is; it carries every review rule of both while they fit; it serves
 * only runbooks the home sent, and it is refused while the home sent one
 * the computer's policy keeps off, or named none while that policy locks
 * one off. A crewmate on a model other than Claude's is refused exactly while
 * the computer's own policy keeps Full access out and its home has no action
 * gate to ask, whatever the home sent, since then only Claude's client
 * enforces a stricter mode itself (docs/action-gate.md).
 *
 * A bounded check on the real function: every sent mode with and without
 * review rules, every sent set of three runbooks (one of each source) or
 * none named, against every computer policy with no mode list or any subset
 * of the three modes, no review rules, a few or more than fit, personal
 * runbooks on or off, and each runbook unlocked, locked on or locked off.
 * The expected answer is worked out here from the rule's sentences.
 */

const RANK: Record<ApprovalMode, number> = { full: 0, auto: 1, ask: 2 };

const lists = (rules: Partial<AutoReviewRules>): AutoReviewRules => ({
  ...NO_POLICY.autoReview,
  ...rules,
});
const SENT_RULES = lists({ allow: ["Reading the working copy is fine"] });
const OWN_RULES = lists({ hard_deny: ["Never push to main"] });
const OVER_RULES = lists({
  soft_deny: Array.from({ length: AUTO_REVIEW_RULES_MAX + 1 }, (_, at) => `Rule ${at}`),
});

const RUNBOOKS: ServedRunbook[] = [
  { id: "careful-change", source: "builtin" },
  { id: "team-deploys", source: "installed" },
  { id: "my-notes", source: "personal" },
];

function subsets<T>(items: readonly T[]): T[][] {
  let all: T[][] = [[]];
  for (const item of items) all = all.concat(all.map((set) => [...set, item]));
  return all;
}

function lockSets(): PolicyLocks[] {
  let sets: PolicyLocks[] = [{}];
  for (const { id } of RUNBOOKS)
    sets = sets.flatMap((locks) => [locks, { ...locks, [id]: true }, { ...locks, [id]: false }]);
  return sets;
}

const union = (a: AutoReviewRules, b: AutoReviewRules): AutoReviewRules =>
  Object.fromEntries(
    Object.keys(a).map((name) => [
      name,
      [...new Set([...a[name as keyof AutoReviewRules], ...b[name as keyof AutoReviewRules]])],
    ]),
  ) as AutoReviewRules;

const fits = (rules: AutoReviewRules): boolean =>
  Object.values(rules).every((list) => list.length <= AUTO_REVIEW_RULES_MAX);

describe("a session's approval and runbooks under its computer's own policy", () => {
  it("are never looser than the home's sent values or the computer's policy, over every case in the bound", () => {
    const sentApprovals: (CrewApproval | undefined)[] = [
      undefined,
      ...APPROVAL_MODES.flatMap((mode) => [{ mode }, { mode, autoReview: SENT_RULES }]),
    ];
    const sentRunbooks: (ServedRunbook[] | undefined)[] = [undefined, ...subsets(RUNBOOKS)];
    const modeLists: (ApprovalMode[] | null)[] = [null, ...subsets(APPROVAL_MODES)];
    let cases = 0;
    for (const approval of sentApprovals)
      for (const runbooks of sentRunbooks)
        for (const allowed of modeLists)
          for (const ownRules of [NO_POLICY.autoReview, OWN_RULES, OVER_RULES])
            for (const personalOff of [false, true])
              for (const locks of lockSets()) {
                cases++;
                const own: EffectivePolicy = {
                  ...NO_POLICY,
                  allowedApprovalModes: allowed,
                  autoReview: ownRules,
                  disablePersonalResources: personalOff,
                  runbooks: locks,
                };
                const sent = {
                  ...(approval ? { approval } : {}),
                  ...(runbooks ? { runbooks } : {}),
                };
                const shaped = sessionPolicy(sent, own);
                const where = JSON.stringify({ sent, own });

                const fullKeptOut = allowed !== null && !allowed.includes("full");
                for (const gated of [false, true]) {
                  expect(approvalModelRefusal("claude", own, gated), where).toBeUndefined();
                  expect(approvalModelRefusal("pi", own, gated) !== undefined, where).toBe(
                    fullKeptOut && !gated,
                  );
                }

                const sentMode = approval?.mode ?? "full";
                const rules = union(approval?.autoReview ?? NO_POLICY.autoReview, ownRules);
                const mode =
                  APPROVAL_MODES.find(
                    (candidate) =>
                      RANK[candidate] >= RANK[sentMode] &&
                      (allowed === null || allowed.includes(candidate)) &&
                      (candidate !== "auto" || fits(rules)),
                  ) ?? "ask";
                expect(shaped.approval.mode, where).toBe(mode);
                const anyRule = Object.values(rules).some((list) => list.length > 0);
                if (anyRule && fits(rules))
                  for (const [name, list] of Object.entries(rules))
                    expect(
                      shaped.approval.autoReview?.[name as keyof AutoReviewRules],
                      where,
                    ).toEqual(expect.arrayContaining(list));

                const keptOff = (runbook: ServedRunbook) =>
                  locks[runbook.id] === false || (runbook.source === "personal" && personalOff);
                if (!runbooks) {
                  const locksOff = Object.values(locks).includes(false);
                  expect(shaped.refusal, where).toEqual(locksOff ? { kind: "unnamed" } : undefined);
                  expect(shaped.runbooks, where).toEqual([]);
                  continue;
                }
                const off = runbooks.filter(keptOff);
                expect(shaped.refusal, where).toEqual(
                  off.length > 0 ? { kind: "kept-off", runbooks: off } : undefined,
                );
                expect(shaped.runbooks, where).toEqual(runbooks.filter((r) => !keptOff(r)));
              }
    expect(cases).toBe(7 * 9 * 9 * 3 * 2 * 27);
  });
});

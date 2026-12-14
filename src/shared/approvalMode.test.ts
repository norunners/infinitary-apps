import { describe, expect, it } from "vitest";
import { allowedApprovalModes, crewApproval } from "./approvalMode";
import { type PolicySource, strictestOf } from "./managedPolicy";

/**
 * The approved approval-modes-policy part of INF-10461's plan: "review lists
 * are the union of every source, each list capped". Two sources whose lists
 * are each within the reader's limits reach past the crew's caps together
 * (64 rules in a list, 16,000 characters in all); a merge past either is never
 * cut, since a cut deny rule would loosen the review, so Automatic review is
 * not allowed and no rule is sent.
 */
describe("the crew's review rules past their caps", () => {
  function source(location: string, soft_deny: string[], hard_deny: string[] = []): PolicySource {
    return {
      kind: "file",
      location,
      state: "read",
      values: {
        allowedApprovalModes: ["full", "auto", "ask"],
        autoReview: { soft_deny, hard_deny },
      },
      unknownKeys: [],
      unknownValues: [],
    };
  }
  const repositories = (team: string, count: number) =>
    Array.from(
      { length: count },
      (_, at) => `Never push to github.com/example-org/${team}-service-${at + 1} without a review`,
    );

  it("64 rules in a list keep Automatic review and send every rule", () => {
    const policy = strictestOf([
      source("/policy/managed-policy.json", repositories("payments", 32)),
      source("/policy/managed-policy.d/security.json", repositories("identity", 32)),
    ]);
    expect(allowedApprovalModes(policy)).toEqual(["full", "auto", "ask"]);
    expect(crewApproval(policy, "auto").autoReview?.soft_deny).toHaveLength(64);
  });

  it("65 rules in one list leave Automatic review out and send no rule", () => {
    const policy = strictestOf([
      source("/policy/managed-policy.json", repositories("payments", 32)),
      source("/policy/managed-policy.d/security.json", repositories("identity", 33)),
    ]);
    expect(allowedApprovalModes(policy)).toEqual(["full", "ask"]);
    expect(crewApproval(policy, "auto")).toEqual({ mode: "ask" });
    expect(crewApproval(policy, "full")).toEqual({ mode: "full" });
  });

  it("rules past 16,000 characters in all leave Automatic review out and send no rule", () => {
    // Twenty hard-deny rules of 850 characters, 17,000 in all, each list well within 64.
    const long = (at: number) =>
      `Never read or send customer records from database ${at + 1}. `.padEnd(
        850,
        "Records hold names, addresses and payment details. ",
      );
    const policy = strictestOf([
      source(
        "/policy/managed-policy.json",
        [],
        Array.from({ length: 10 }, (_, at) => long(at)),
      ),
      source(
        "/policy/managed-policy.d/security.json",
        [],
        Array.from({ length: 10 }, (_, at) => long(at + 10)),
      ),
    ]);
    expect(policy.autoReview.hard_deny).toHaveLength(20);
    expect(allowedApprovalModes(policy)).toEqual(["full", "ask"]);
    expect(crewApproval(policy, "auto")).toEqual({ mode: "ask" });
  });
});

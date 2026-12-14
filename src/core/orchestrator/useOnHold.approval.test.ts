import { type CrewApproval, FULL_ACCESS } from "@shared/approvalMode";
import { describe, expect, it } from "vitest";
import type { CrewCore } from "./crewCore";
import { approvalLeftOut } from "./useOnHold";

/**
 * Review INF-11094's R2, under docs/managed-policy.md's "A change is applied
 * at once, whichever way it goes": a conversation the crew's approval no
 * longer fits lets go before its next turn, so its reopen starts under the
 * approval as it is now.
 */
describe("a crewmate's conversation after the crew's approval changes", () => {
  function core(now: () => CrewApproval) {
    return {
      options: { crewApproval: now },
      facts: { machineOf: () => "local" },
    } as unknown as Pick<CrewCore, "options" | "facts">;
  }
  const RULES = { environment: [], allow: [], soft_deny: ["Never push to main"], hard_deny: [] };
  const AUTO: CrewApproval = { mode: "auto", autoReview: RULES };
  const opened = (backend: "claude" | "pi", approval: CrewApproval) => ({
    id: "task-1",
    backend,
    openedApproval: JSON.stringify(approval),
  });

  it("lets a Claude conversation go when its mode or rules changed, either way", () => {
    expect(
      approvalLeftOut(
        core(() => AUTO),
        opened("claude", FULL_ACCESS),
      ),
    ).toBe(true);
    expect(
      approvalLeftOut(
        core(() => FULL_ACCESS),
        opened("claude", { mode: "ask" }),
      ),
    ).toBe(true);
    expect(
      approvalLeftOut(
        core(() => ({
          mode: "auto",
          autoReview: { ...RULES, hard_deny: ["Never delete a branch"] },
        })),
        opened("claude", AUTO),
      ),
    ).toBe(true);
  });

  it("keeps a Claude conversation whose approval is unchanged", () => {
    expect(
      approvalLeftOut(
        core(() => AUTO),
        opened("claude", AUTO),
      ),
    ).toBe(false);
  });

  // INF-10838: every model's crewmate works under every mode, and its
  // instructions name the mode it opened under, so any backend lets go alike.
  it("lets a Pi conversation go when its mode changed, and keeps it when unchanged", () => {
    expect(
      approvalLeftOut(
        core(() => AUTO),
        opened("pi", FULL_ACCESS),
      ),
    ).toBe(true);
    expect(
      approvalLeftOut(
        core(() => AUTO),
        opened("pi", AUTO),
      ),
    ).toBe(false);
  });
});

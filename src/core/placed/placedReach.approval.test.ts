import { type CrewApproval, FULL_ACCESS } from "@shared/approvalMode";
import { expect, it, vi } from "vitest";
import { placedWorldHooks, stops, world } from "../../../tests/helpers/placedWorld";
import {
  scriptedClaudeCleanup,
  scriptedClaudeWorld,
} from "../../../tests/helpers/scriptedClaudeContract";
import { CONTRACT_CHANGES } from "../connection/contractChanges";

/**
 * A computer that runs work, built before `crew-approval.md`, under a crew
 * approval it cannot carry (docs/managed-policy.md, "Approval modes"; review
 * INF-11094's R3 and its older-computer-refused scenario): it would run its
 * crewmate with full access and no review rules, so its conversation opens
 * there with no approval and no message is sent there; the task waits,
 * started, and goes on once the approval returns to Full access or the
 * computer updates.
 */

// Integration budget as placedReach.test.ts: real git on both sides.
vi.setConfig({ testTimeout: 10_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

placedWorldHooks({ now: () => Date.now(), reset: () => {} });

const AUTOMATIC_REVIEW: CrewApproval = {
  mode: "auto",
  autoReview: { environment: [], allow: [], soft_deny: ["Never push to main"], hard_deny: [] },
};
const WITHOUT_APPROVAL = CONTRACT_CHANGES.names.filter((name) => name !== "crew-approval");

async function olderComputerUnderReview(taskId: string) {
  const claude = await scriptedClaudeWorld();
  stops.push(scriptedClaudeCleanup);
  let approval = AUTOMATIC_REVIEW;
  const at = await world(undefined, {
    claude,
    changes: WITHOUT_APPROVAL,
    crewApproval: () => approval,
  });
  const home = at.home();
  claude.answer({ text: "The footer is fixed." });
  await at.start(taskId);
  await expect.poll(() => home.supervisor.facts.laneHold(taskId)).toEqual({ kind: "update" });
  expect(home.tasks.get(taskId)).toMatchObject({ status: "active" });
  expect(claude.served()).toHaveLength(0);
  return {
    at,
    home,
    claude,
    fullAccess: () => {
      approval = FULL_ACCESS;
    },
  };
}

it("holds a task on an older computer under Automatic review, and carries it on once the crew returns to Full access", async () => {
  const taskId = "t-older-approval-full";
  const { home, claude, fullAccess } = await olderComputerUnderReview(taskId);
  fullAccess();
  // The conversation opened under Automatic review is let go at the next
  // sweep and opens again at Full access; the sweep after that sends the brief.
  await expect
    .poll(async () => {
      await home.supervisor.watch.sweepTaskLane(taskId, Date.now() + 60_000);
      return home.tasks.get(taskId)?.outcome;
    })
    .toBe("The footer is fixed.");
  expect(claude.served().at(-1)?.said).toContain("Fix the footer.");
});

it("holds a task on an older computer under Automatic review, and carries it on once that computer updates", async () => {
  const taskId = "t-older-approval-update";
  const { at, home, claude } = await olderComputerUnderReview(taskId);
  await at.restartComputer({ changes: CONTRACT_CHANGES.names });
  await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("The footer is fixed.");
  expect(claude.served().at(-1)?.said).toContain("Fix the footer.");
});

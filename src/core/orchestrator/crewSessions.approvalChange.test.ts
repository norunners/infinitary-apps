/**
 * Review INF-11094's R2 and R11, under docs/managed-policy.md's "A change is
 * applied at once, whichever way it goes": a Crew actions or policy change
 * while a Claude crewmate's conversation is open takes hold at its next turn,
 * which lets the conversation go with its words unspent, and its reopen
 * starts under the approval as it is now. Drives a real CrewSupervisor
 * through the crew harness (tests/helpers/crewHarness.ts).
 */
import { type CrewApproval, FULL_ACCESS } from "@shared/approvalMode";
import { expect, it } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { crewApprovalNote } from "../pi/piResources";

fakeCrewTimersEachTest();

it("lets a Claude conversation go before its next turn once the crew's approval changes, and reopens it under the new one", async () => {
  const CLAUDE_ID = "0f3a2c1e-5b6d-4e7f-8a9b-0c1d2e3f4a5b";
  const crewmate = fakeCrewmate({
    sessionId: CLAUDE_ID,
    resume: { backend: "claude", sessionId: CLAUDE_ID },
  });
  let approval: CrewApproval = FULL_ACCESS;
  const { supervisor, sessionSpecs, inbox } = setup(crewmate, {
    alsoServes: ["claude"],
    bind: async (accountId) => ({ backend: "claude", accountId: accountId ?? "acct" }),
    crewApproval: () => approval,
  });
  const { taskId } = await supervisor.intake.commission({
    title: "Trim the log",
    intent: intentOf("trim it"),
  });
  await tick();
  await endTurn(crewmate, taskId);
  expect(sessionSpecs).toHaveLength(1);
  const note = crewApprovalNote("auto");
  expect(sessionSpecs[0]?.instructions.base).not.toContain(note);
  const prompts = crewmate.promptCalls.length;

  approval = {
    mode: "auto",
    autoReview: { environment: [], allow: [], soft_deny: ["Never push to main"], hard_deny: [] },
  };
  await supervisor.steer.steerCrewmate(taskId, "carry on");
  await tick();
  // No turn reached the conversation opened under Full access; its words wait unspent.
  expect(crewmate.promptCalls.length).toBe(prompts);
  expect(crewmate.dispose).toHaveBeenCalled();
  expect(inbox.allFor(taskId).map((row) => row.text)).toContainEqual(
    expect.stringContaining("carry on"),
  );

  await supervisor.watch.sweepTaskLane(taskId, Date.now());
  await tick();
  await supervisor.watch.sweepTaskLane(taskId, Date.now() + 60_000);
  await tick();
  expect(sessionSpecs).toHaveLength(2);
  expect(sessionSpecs[1]?.instructions.base).toContain(note);
  expect(crewmate.promptCalls.slice(prompts).join("\n")).toContain("carry on");
});

/**
 * A Careful change the captain approved for merge, repaired and declared
 * through check_change conflictRepair in a project whose check files name
 * no-mistakes' record, as this project's own Careful review check does
 * (INF-11451 finding F5): the declaration holds the repair for a
 * current-version attestation only when a check asked the change's story
 * for the record, so the captain's choice that approved repairs skip
 * routine review (INF-10745) holds there.
 * Each case drives a real CrewSupervisor and its CheckChangeTool through
 * the crew harness (tests/helpers/crewHarness.ts); the kept merge fixture
 * (tests/helpers/crewHarnessGit.ts) is a real project folder.
 */

import { describe, expect, it, vi } from "vitest";
import { fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import {
  APPROVED,
  editPolicies,
  kept,
  NEW_BASE,
  REPAIRED,
  repair,
  repairTurn,
} from "../../../tests/helpers/crewHarnessGit";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { ForgeChange } from "../forge";
import {
  currentCarefulApproval,
  recordCarefulApproval,
  routineRepairReviewDeferred,
} from "./carefulRepair";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

/** The refusal line the declaration serves when it holds the repair for attestation. */
const ATTESTATION = "current-version Careful attestation requires review and accepted proof";

/** The captain's kept approval of a reviewed, proven Careful version, then its repair declared. */
async function declared(story: "names the record" | "asked for the record") {
  const h = await kept();
  editPolicies(h, { rigor: "reviewed" });
  seedDelivery(h.tasks, h.taskId, {
    prBase: "main",
    reviewSha: APPROVED,
    reviewVerdict: "pass",
    liveValidation: noSurfaceProof(APPROVED),
    ...(story === "asked for the record"
      ? { presentation: { revisions: [], receipts: [], pipelineRecord: true } }
      : {}),
  });
  const record = h.tasks.get(h.taskId);
  const offer = record?.delivery?.completionOffers?.find((item) => item.cardId === h.card.id);
  if (!record || !offer) throw new Error("the fixture's merge card made an offer");
  recordCarefulApproval(h.tasks, record, offer, Date.now());
  if (!currentCarefulApproval(h.tasks.get(h.taskId)))
    throw new Error("the captain's click on a reviewed, proven version records the decision");
  // Where the project lives: its check files name the record, the pull
  // request carries the repaired head on its base, and the base moved.
  const change = await h.forge.changeFor(record.branch);
  Object.assign(h.forge, {
    checksReadRecord: async () => true,
    changeFor: async () => ({ ...(change as ForgeChange), headSha: REPAIRED, base: "main" }),
    branchHead: async () => NEW_BASE,
  });
  let said: string | undefined;
  let deferred = false;
  await repairTurn(h, async () => {
    h.forge.headSha = REPAIRED;
    said = await h.declare(repair("none"));
    const now = h.tasks.get(h.taskId);
    deferred = Boolean(now && routineRepairReviewDeferred(now, REPAIRED));
  });
  return { said: said ?? "", deferred, approval: currentCarefulApproval(h.tasks.get(h.taskId)) };
}

describe("an approved Careful repair declared where the checks name the record", () => {
  it("needs no attestation and no review when the project's check files only name the record", async () => {
    const d = await declared("names the record");
    expect(d.said).not.toContain(ATTESTATION);
    expect(d.approval?.attestationHead).toBeUndefined();
    expect(d.approval?.repair).toMatchObject({ toHead: REPAIRED, impact: "none" });
    expect(d.deferred).toBe(true);
  });

  it("holds the repair for its own review and proof when a check asked the story for the record", async () => {
    const d = await declared("asked for the record");
    expect(d.said).toContain(ATTESTATION);
    expect(d.approval?.attestationHead).toBe(REPAIRED);
    expect(d.deferred).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { openInMemoryDatabase } from "../storage/db";
import type { MergeAuthorization } from "../storage/taskRecordTypes";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import {
  decideMergeRepair,
  declareMergeGuidance,
  declareMergeRepair,
  mergeHold,
} from "./mergeAuthorization";

/**
 * The rule (INF-9847, the captain's ask that a held batch's fix not wait
 * for their click; docs/delivery-rigor.md, "Ends"): when a kept merge
 * approval ends because a repair changed the approved work - declared by
 * its crewmate, or found, unshown or unfinished by the independent
 * assessment - the end holds the task's merge for the captain exactly when
 * the task does not merge on its own at that moment, whoever approved the
 * earlier version; an end from the captain's own newer guidance holds
 * whatever the task's autonomy.
 *
 * A bounded check: every approver (the captain's click, the app's own
 * approval) by every autonomy (on, off) by every such end runs the host's
 * own end - `declareMergeRepair`, `decideMergeRepair` or
 * `declareMergeGuidance` - over a real task record, and reads the hold the
 * merge gate reads (`mergeHold`). The expected hold is worked out from the
 * case's own inputs, never from the code's reading.
 */

const ISSUERS = ["captain", "autonomy"] as const;
const AUTONOMY = [true, false] as const;
const ENDS = [
  "declared-changed",
  "assessed-changed",
  "assessed-unknown",
  "assessed-unstated",
  "assessed-failed",
  "guidance-changed",
] as const;
type End = (typeof ENDS)[number];

const APPROVED = "approved0001";
const REPAIRED = "repaired0002";

function approvalFor(issuer: MergeAuthorization["issuer"], end: End): MergeAuthorization {
  const undecided = end.startsWith("assessed")
    ? {
        undecided: {
          fromHead: APPROVED,
          toHead: REPAIRED,
          newBase: "mainmoved003",
          impact: "unknown" as const,
          changedPaths: [],
          evidence: "rebuilt on the newer base",
          validation: "the unit tests",
          generation: 1,
          at: 1,
          assessment: { taskId: "assessor", at: 2 },
        },
      }
    : {};
  const guidance =
    end === "guidance-changed" ? { guidance: { latest: 1, declared: 0, at: 2 } } : {};
  return standingApproval({ issuer, approvedHead: APPROVED, ...undecided, ...guidance });
}

function endApproval(tasks: TaskService, taskId: string, end: End): void {
  if (end === "declared-changed") {
    declareMergeRepair(
      tasks,
      taskId,
      {
        fromHead: APPROVED,
        toHead: REPAIRED,
        newBase: "mainmoved003",
        impact: "changed-work",
        changedPaths: ["src/meter.ts"],
        evidence: "the fix rewrote how the meter rounds",
        validation: "the unit tests",
      },
      { known: false, why: "not read" },
      3,
    );
    return;
  }
  if (end === "guidance-changed") {
    declareMergeGuidance(
      tasks,
      taskId,
      { mark: 1, impact: "changed-work", evidence: "They asked for a new name." },
      3,
    );
    return;
  }
  const verdict = end.slice("assessed-".length) as "changed" | "unknown" | "unstated" | "failed";
  decideMergeRepair(tasks, taskId, "assessor", verdict === "changed" ? "changed-work" : verdict, 3);
}

describe("a changed-work end of a kept merge approval", () => {
  it("holds the merge exactly when the task asks before merging or the captain's guidance changed the work, in every bounded case", () => {
    const wrong: string[] = [];
    let cases = 0;
    let unheld = 0;
    for (const issuer of ISSUERS) {
      for (const autonomy of AUTONOMY) {
        for (const end of ENDS) {
          cases++;
          const tasks = new TaskService({ db: openInMemoryDatabase(), now: () => 1_000 });
          const task = seedTask(tasks, {
            id: "meter",
            title: "Ship the meter",
            status: "running",
            shape: { kind: "implement", autonomy_ask: autonomy },
          });
          seedDelivery(tasks, task.id, { mergeAuthorization: approvalFor(issuer, end) });
          endApproval(tasks, task.id, end);
          const delivery = tasks.get(task.id)?.delivery;
          const status = delivery?.mergeAuthorization?.status;
          const held = mergeHold(delivery) !== undefined;
          const expected = end === "guidance-changed" || !autonomy;
          if (!held) unheld++;
          if (status !== "invalidated" || held !== expected) {
            wrong.push(
              `${issuer} approval, autonomy ${autonomy ? "on" : "off"}, ${end}: expected ${expected ? "a hold" : "no hold"} on an ended approval, got ${status} with ${held ? "a hold" : "no hold"}`,
            );
          }
        }
      }
    }
    expect(cases).toBe(ISSUERS.length * AUTONOMY.length * ENDS.length);
    // The good outcome happens: a self-merging task's changed repair leaves no hold.
    expect(unheld).toBe(ISSUERS.length * (ENDS.length - 1));
    expect(wrong).toEqual([]);
  });
});

/**
 * INF-10377: a Careful change whose review passed at the version the captain
 * approved was rebuilt onto its merge batch, where a clash resolution
 * changed its lines, and its builder committed and reported before
 * declaring the repair. The report woke the first mate with "start its
 * review", and a review it did not need started (INF-11395). The captain
 * had chosen that repairs to an approved change skip routine review
 * (INF-10745, "All repairs to the change you approved").
 * Each case drives a real CrewSupervisor through the crew harness: the
 * captain's approval sits on the record as a build before the careful
 * decision kept it, the app's boot pass reads it, and the builder reports
 * the rebuilt version.
 */
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { CompletionOffer, MergeAuthorization } from "../storage/taskRecords";
import { seedProject } from "../workspace/seedProject";
import { carefulUnreviewedText } from "./reportWakes";

fakeCrewTimersEachTest();

const REPORT =
  "Intent: keep the batch's change. What changed: rebuilt onto the batch; the clash in the meter reader kept both sides. Verified: pnpm test. Risk: low. Not done: the repair is not declared yet.";
const APPROVED = "9c2e4b1a7d3f5e6c8b0a1d2e3f4a5b6c7d8e9f01";
const REBUILT = "4f7a1c0e9b8d2a6c5e3f1b0d9a8c7e6f5d4c3b2a";
const MOVED = "7e6d5c4b3a2f1e0d9c8b7a6f5e4d3c2b1a0f9e8d";

describe("a rebuilt Careful change the captain approved", () => {
  async function approved(approval: Partial<MergeAuthorization> = {}, reviewedAt = 5) {
    const crewmate = fakeCrewmate();
    const h = setup(crewmate);
    seedProject(h.db, {
      id: "meterlab",
      name: "Meterlab",
      path: scratchDir("inf-careful-repair-wake-"),
      origin: "https://github.com/octo/meterlab.git",
      delivery: "queue-pr",
    });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Fix the meter reader",
      intent: intentOf("fix the meter reader"),
      repoId: "meterlab",
      shape: { rigor_ask: "reviewed" },
    });
    await tick();
    const branch = h.tasks.get(taskId)?.branch as string;
    const offer: CompletionOffer = {
      cardId: "card-merge-meter",
      offerId: "offer-merge-meter",
      headSha: APPROVED,
      destination: { repoId: "meterlab", branch, origin: "https://github.com/octo/meterlab.git" },
      presentationRevision: 1,
      at: 8,
    };
    const kept: MergeAuthorization = {
      version: 1,
      id: "approval-meter",
      generation: 1,
      issuer: "captain",
      at: 10,
      card: { id: offer.cardId, offerId: offer.offerId, actionId: "merge" },
      target: {
        repoId: "meterlab",
        host: "github.com",
        owner: "octo",
        name: "meterlab",
        branch,
        delivery: "direct-pr",
        method: "squash",
      },
      approvedHead: APPROVED,
      lineage: [],
      proceedWithOpen: false,
      status: "standing",
      ...approval,
    };
    seedDelivery(h.tasks, taskId, {
      reviewVerdict: "pass",
      reviewSha: APPROVED,
      reviewedAt,
      // The batch's clash resolution changed the change's own lines.
      reviewChange: "diff --git a/meter.ts +read the meter once",
      versionReadings: {
        [REBUILT]: "diff --git a/meter.ts +read the meter once +and keep the batch's flush",
      },
      liveValidation: noSurfaceProof(APPROVED),
      completionOffers: [offer],
      mergeAuthorization: kept,
    });
    // The app starts again: its boot pass resumes the kept merge approvals.
    h.supervisor.settling.kept.resumeMergeAuthorizations();
    vi.mocked(h.workspace.taskWorkStatus).mockResolvedValue({ dirty: false, unlandedCommits: 1 });
    vi.mocked(h.workspace.branchHead).mockResolvedValue(REBUILT);
    const onReport = h.specs.at(-1)?.onReport;
    if (!onReport) throw new Error("Missing production report callback");
    await onReport(REPORT, "Rebuilt onto the batch", {});
    await endTurn(crewmate, taskId);
    const wake = h.ops.filter((line) => line.includes(`reported on task ${taskId}`)).at(-1) ?? "";
    const sort = h.sorts.filter((item) => item.taskId === taskId).at(-1);
    return { wake, sort, review: h.supervisor.facts.crewStatus(taskId)[0]?.review };
  }

  it("routes the undeclared rebuild to the builder's repair declaration, not a review", async () => {
    const b = await approved();
    expect(b.wake).not.toContain(carefulUnreviewedText({ head: REBUILT }));
    expect(b.wake).not.toContain("start its review");
    expect(b.wake).toContain(
      `At ${REBUILT.slice(0, 7)} the captain's approval history routes this work through repair, not a routine Careful code or proof read. Tell the builder to check and declare the repair if not yet recorded.`,
    );
    expect(b.sort?.rule).not.toBe("careful-unreviewed");
    expect(b.review ?? "").not.toContain("waiting for its Careful review");
  });

  it.each([
    ["the app approved it on its own", { issuer: "autonomy" as const }, 5],
    ["the approval names another version", { approvedHead: REBUILT }, 5],
    ["the review was read after the approval", {}, 11],
    [
      "an earlier repair moved the approval past the reviewed version",
      {
        lineage: [
          {
            fromHead: APPROVED,
            toHead: MOVED,
            newBase: "0b1c2d3e4f5a69788796a5b4c3d2e1f0a9b8c7d6",
            impact: "none" as const,
            changedPaths: [],
            evidence: "Compared the change before and after the rebase.",
            validation: "Ran the meter tests at the rebased version.",
            generation: 1,
            at: 12,
          },
        ],
      },
      5,
    ],
  ])("keeps the review path when %s", async (_why, approval, reviewedAt) => {
    const b = await approved(approval, reviewedAt);
    expect(b.wake).toContain(carefulUnreviewedText({ head: REBUILT }));
    expect(b.wake).not.toContain("routes this work through repair");
  });
});

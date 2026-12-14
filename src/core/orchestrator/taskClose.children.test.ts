import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  reviewTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

const BUILDER_REPORT =
  "Intent: the meter test passes ten runs in a row. What changed: the test awaits the queue flush. Verified: pnpm test on the final commit; PR is green. Risk: low. Not done: nothing.";
const HEAD = "0123456789abcdef0123456789abcdef01234567";
const RACE = {
  id: "F1",
  severity: "error" as const,
  file: "src/meter.ts",
  line: 12,
  text: "the flush races the read",
  action: "auto-fix" as const,
};

// A review must never outlive its builder (docs/delivery-rigor.md), so its
// close must not wait for the builder's folder cleanup, which can take
// seconds on a busy computer.
describe("a builder's close and its review", () => {
  it("closes the review while the builder's working copy is still being removed", async () => {
    const repo = gitRepo();
    try {
      const builder = fakeCrewmate();
      const reviewer = fakeCrewmate();
      const { supervisor, tasks, repos, workspace, specs } = setup(builder, {
        routedModel: { provider: "openai-codex", id: "gpt-5.5" },
        crewmates: [reviewer],
      });
      const { repo: view } = await repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
      repos.configure(view.id, { delivery: "direct-pr" });
      const { taskId: builderId } = await supervisor.intake.commission({
        title: "Fix the meter test",
        intent: intentOf("fix it"),
        repoId: view.id,
        shape: { rigor_ask: "reviewed" },
      });
      await tick();
      await reportTurn(builder, builderId, BUILDER_REPORT);
      vi.mocked(workspace.branchHead).mockResolvedValue(HEAD);
      const { taskId: reviewId } = await supervisor.intake.commission({
        title: "Review",
        intent: intentOf("fix it"),
        shape: { review_of: builderId },
      });
      await tick();
      await reviewTurn({ tasks, specs }, reviewer, 1, reviewId, "The flush races the read.", {
        code: "findings",
        findings: [RACE],
        risk: { level: "medium", why: "one line moves." },
      });
      expect(tasks.get(reviewId)).toMatchObject({ status: "active", activity: "idle" });

      // The builder's working copy goes only when the test lets it.
      let releaseBuilderCopy = () => {};
      const builderCopyHeld = new Promise<void>((resolve) => {
        releaseBuilderCopy = resolve;
      });
      vi.mocked(workspace.removeTaskWorktree).mockImplementation(async (ws) => {
        if (ws.taskId === builderId) await builderCopyHeld;
      });
      const removedCopies = () =>
        vi.mocked(workspace.removeTaskWorktree).mock.calls.map(([ws]) => ws.taskId);

      const settling = supervisor.settling.settle.settleTask(builderId, "discard", true);
      for (let turn = 0; turn < 5; turn++) await tick();

      expect(removedCopies()).toContain(builderId);
      expect(tasks.get(builderId)).toMatchObject({ status: "dropped", closedReason: "discarded" });
      expect(tasks.get(reviewId)).toMatchObject({ status: "dropped", closedReason: "superseded" });
      expect(removedCopies()).toContain(reviewId);
      expect(supervisor.facts.crewStatus(reviewId)).toEqual([]);

      releaseBuilderCopy();
      expect(await settling).toContain("Discarded");
    } finally {
      repo.dispose();
    }
  });
});

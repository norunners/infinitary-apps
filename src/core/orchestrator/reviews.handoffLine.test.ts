import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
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
import { condenseActivity } from "../tasks/recordActivity";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// Outside request #357: a change went round review and repair again, and its
// author could not see from the record why work went on. Its approved plan
// (part relay-lines) makes each review handoff read on the task's record as
// one plain sentence, such as "Review round 2 at 7551832 found 8 things to
// fix; the app sent them to the crewmate.", with the round counted from the
// verdicts already on the record, while the words served stay in the
// Crewmate tab.
const F1 = {
  id: "F1",
  severity: "error" as const,
  file: "src/meter.test.ts",
  line: 12,
  text: "The test reads the meter before the queue flushes.",
  action: "auto-fix" as const,
};
const F2 = {
  id: "F2",
  severity: "warning" as const,
  file: "src/meter.ts",
  line: 40,
  text: "The meter rounds before it sums.",
  action: "auto-fix" as const,
};

describe("a review handoff on the record (#357, relay-lines)", () => {
  it("reads one sentence per handoff, its round counted from the verdicts on the record", async () => {
    const repo = gitRepo();
    try {
      const builder = fakeCrewmate();
      const reviewer = fakeCrewmate();
      const env = setup(builder, {
        routedModel: { provider: "openai-codex", id: "gpt-5.5" },
        crewmates: [reviewer],
      });
      const { supervisor, tasks, repos, workspace, specs } = env;
      const { repo: view } = await repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
      repos.configure(view.id, { delivery: "direct-pr" });
      const { taskId } = await supervisor.intake.commission({
        title: "Fix the meter test",
        intent: intentOf("fix the meter test"),
        repoId: view.id,
        shape: { rigor_ask: "reviewed" },
      });
      await tick();
      const git = (...args: string[]) =>
        execFileSync("git", ["-C", repo.dir, ...args], { encoding: "utf8" }).trim();
      await reportTurn(builder, taskId, "The meter test is committed.");
      const first = git("rev-parse", "HEAD");
      vi.mocked(workspace.branchHead).mockResolvedValue(first);
      const { taskId: reviewId } = await supervisor.intake.commission({
        title: "Review",
        intent: intentOf("fix the meter test"),
        shape: { review_of: taskId },
      });
      await tick();
      const reviewKey = tasks.get(reviewId)?.key || reviewId;
      const builderKey = tasks.get(taskId)?.key || taskId;
      const handoffRows = (id: string) =>
        condenseActivity(tasks.timeline(id), (model) => model).filter(
          (row) => row.kind === "steered" && row.said?.m !== "recordWaitingDelivery",
        );
      const served = (id: string) =>
        tasks
          .timeline(id)
          .filter((event) => event.kind === "steered" && event.data?.handoff)
          .map((event) => event.text);

      await reviewTurn({ tasks, specs }, reviewer, 1, reviewId, "F1 and F2 need fixes.", {
        code: "findings",
        findings: [F1, F2],
      });
      await tick();
      // The served handoff stays whole on the steer, which the Crewmate tab reads.
      expect(served(taskId)).toEqual([expect.stringContaining(F1.text)]);
      expect(handoffRows(taskId).map((row) => row.text)).toEqual([
        `Review round 1 at ${first.slice(0, 7)} found 2 things to fix; the app sent them to the crewmate.`,
      ]);
      expect(handoffRows(taskId)[0]?.said).toEqual({
        m: "recordHandoffFix",
        a: { round: "1", head: first.slice(0, 7), count: 2 },
      });

      writeFileSync(join(repo.dir, "meter.txt"), "The test awaits the queue flush.\n");
      git("add", "meter.txt");
      git("-c", "user.name=Test", "-c", "user.email=test@localhost", "commit", "-m", "fix");
      const second = git("rev-parse", "HEAD");
      vi.mocked(workspace.branchHead).mockResolvedValue(second);
      await reportTurn(builder, taskId, "Fixed F1 and F2. Committed.");
      await tick();
      // The reviewer's record says which version came back, and for which round.
      expect(handoffRows(reviewId).map((row) => row.text)).toEqual([
        `The app returned version ${second.slice(0, 7)} of ${builderKey} to the reviewer for review round 2.`,
      ]);

      await reviewTurn({ tasks, specs }, reviewer, 1, reviewId, "F1 still stands.", {
        code: "findings",
        findings: [F1],
      });
      await tick();
      expect(handoffRows(taskId).map((row) => row.text)).toEqual([
        `Review round 1 at ${first.slice(0, 7)} found 2 things to fix; the app sent them to the crewmate.`,
        `Review round 2 at ${second.slice(0, 7)} found 1 thing to fix; the app sent it to the crewmate.`,
      ]);
      // The record names the reviewer the handoff came from.
      expect(
        tasks
          .timeline(taskId)
          .filter((event) => event.data?.handoff)
          .map((event) => (event.data?.handoff as { from: string } | undefined)?.from),
      ).toEqual([reviewKey, reviewKey]);
    } finally {
      repo.dispose();
    }
  });
});

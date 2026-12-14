/**
 * #1112: an independent review that passed but stays open, here because its
 * passing report asked the first mate something, is closed or discarded by
 * the first mate; its working copy started on the builder's commit, which is
 * the builder's work. Each case goes through the real CrewSupervisor on real
 * git, with the workspace wired as the app wires it; the rule over every
 * combination of commits and computers is reviewCopy.bounded.test.ts's.
 */

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  setup,
  tick,
  typedReview,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// Integration budget (docs/test-cohorts.md): real git for a builder and its
// review through the crew harness; five times the slower case's fastest of
// three runs on a busy Mac mini, 3.1 s.
vi.setConfig({ testTimeout: 20_000 });

const git = (dir: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
    { encoding: "utf8" },
  ).trim();

function commitFile(dir: string, file: string, text: string, message: string) {
  writeFileSync(join(dir, file), text);
  git(dir, "add", file);
  git(dir, "commit", "-q", "-m", message);
}

/** A builder with one commit and its review, which passed and asked the first mate something. */
async function passedReview(repo: { dir: string; name: string }, ownCommit: boolean) {
  const [builder, reviewer] = [fakeCrewmate(), fakeCrewmate()];
  const h = setup(builder, { realWorkspace: true, crewmates: [reviewer] });
  const { repo: view } = await h.repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
  h.repos.configure(view.id, { delivery: "direct-pr" });
  const { taskId, started } = await h.supervisor.intake.commission({
    title: "Fix the meter",
    intent: intentOf("Fix the meter's unit."),
    repoId: view.id,
  });
  await started;
  await tick();
  const builderCopy = h.tasks.get(taskId)?.worktreeDir;
  if (!builderCopy) throw new Error(`${taskId} has no working copy yet.`);
  commitFile(builderCopy, "meter.ts", 'export const unit = "kWh";\n', "fix: read the unit");
  await reportTurn(builder, taskId, "Intent: fix the unit. What changed: meter.ts. Risk: low.");
  const { taskId: reviewId } = await h.supervisor.intake.commission({
    title: "Review",
    intent: intentOf("Fix the meter's unit."),
    shape: { review_of: taskId },
  });
  await vi.waitFor(() => expect(reviewer.promptCalls).toHaveLength(1));
  const reviewCopy = h.tasks.get(reviewId)?.worktreeDir;
  if (!reviewCopy) throw new Error(`${reviewId} has no working copy yet.`);
  expect(git(reviewCopy, "rev-parse", "HEAD")).toBe(git(builderCopy, "rev-parse", "HEAD"));
  if (ownCommit)
    commitFile(reviewCopy, "meter.check.ts", "// the reviewer's own check\n", "test: the unit");
  await h.specs[1]?.onReport?.("The code is clean.", undefined, {
    validation: typedReview(h.tasks, reviewId, {
      code: "clear",
      risk: { level: "low", why: "one line." },
    }),
    needsFirstmate: "The pass is in; please also look at the header.",
  });
  await endTurn(reviewer, reviewId, "The code is clean.");
  await vi.waitFor(() => expect(h.supervisor.sessions.conversationBusy(reviewId)).toBe(false));
  expect(h.tasks.get(taskId)?.delivery?.reviewVerdict).toBe("pass");
  expect(h.tasks.get(reviewId)?.status).toBe("active");
  return { ...h, taskId, reviewId };
}

describe("the first mate's close and discard of a passed review read only the review's own work", () => {
  it("closes a passed review as done when its copy holds only the builder's commit", async () => {
    const repo = gitRepo();
    try {
      const h = await passedReview(repo, false);
      const closed = await h.supervisor.settling.done.close(h.reviewId, {
        why: "finished",
        evidence: "The review passed at the builder's head.",
      });
      expect(closed.ok, closed.text).toBe(true);
      expect(h.tasks.get(h.reviewId)).toMatchObject({ status: "done", closedReason: "finished" });
      await h.supervisor.disposeAll();
    } finally {
      repo.dispose();
    }
  });

  it("holds the close and the discard on the review's own commit, offering no merge, and lets the builder carry it on", async () => {
    const repo = gitRepo();
    try {
      const h = await passedReview(repo, true);
      const closed = await h.supervisor.settling.done.close(h.reviewId, {
        why: "finished",
        evidence: "The review passed at the builder's head.",
      });
      expect(closed.ok).toBe(false);
      expect(closed.text).toContain("its working copy holds work that is not merged");
      const review = h.tasks.get(h.reviewId);
      expect(await h.supervisor.settling.settle.settleTask(h.reviewId, "discard")).toBe(
        `Cannot discard ${review?.key} "${review?.title}" without confirm: 1 commit that were never merged. Discard with confirm to abandon it.`,
      );
      expect(h.tasks.get(h.reviewId)?.status).toBe("active");
      const carried = await h.supervisor.settling.done.close(h.reviewId, {
        why: "carried_on",
        carriedBy: h.taskId,
      });
      expect(carried.ok, carried.text).toBe(true);
      expect(h.tasks.get(h.reviewId)?.status).toBe("done");
      await h.supervisor.disposeAll();
    } finally {
      repo.dispose();
    }
  });
});

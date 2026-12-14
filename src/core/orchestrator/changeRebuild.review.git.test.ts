import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";

// Intent: INF-11899's approved part I, an app change: after a builder's rebuild moves the
// task's change to a new branch, "the review assignment names the new branch". The review
// goes through the real CrewSupervisor on real git, with the workspace wired as the app
// wires it; changeRebuild.test.ts owns the declaration itself.

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// The case chains a start, real git and a review's start: 2.0 s at its fastest (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 10_000 });

const git = (dir: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
    { encoding: "utf8" },
  ).trim();

const REBUILT = "inf/meter-rebuilt-narrowly";

describe("the review of a task rebuilt on a new branch", () => {
  it("names the new branch and its head, not the old branch", async () => {
    const repo = gitRepo();
    try {
      const [builder, reviewer] = [fakeCrewmate(), fakeCrewmate()];
      const { supervisor, tasks, repos } = setup(builder, {
        realWorkspace: true,
        crewmates: [reviewer],
      });
      const { repo: view } = await repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
      repos.configure(view.id, { delivery: "direct-pr" });
      const { taskId, started } = await supervisor.intake.commission({
        title: "Fix the meter",
        intent: intentOf("fix the meter"),
        repoId: view.id,
        shape: { rigor_ask: "reviewed" },
      });
      await started;
      await tick();
      const task = tasks.get(taskId);
      if (!task?.worktreeDir) throw new Error(`${taskId} has no working copy yet.`);
      const old = task.branch;
      writeFileSync(join(task.worktreeDir, "meter.ts"), "export const read = 1;\n");
      git(task.worktreeDir, "add", "meter.ts");
      git(task.worktreeDir, "commit", "-q", "-m", "fix: read the meter");
      // The rebuild: a new branch from main, with the work made again on it.
      git(task.worktreeDir, "switch", "-q", "-c", REBUILT, "main");
      writeFileSync(join(task.worktreeDir, "meter.ts"), "export const read = 2;\n");
      git(task.worktreeDir, "add", "meter.ts");
      git(task.worktreeDir, "commit", "-q", "-m", "fix: read the meter once");
      const rebuiltHead = git(task.worktreeDir, "rev-parse", "HEAD");
      await reportTurn(builder, taskId, "Rebuilt the fix on a new branch.");
      tasks.delivery.moveOwnBranch(taskId, { to: REBUILT, text: "Rebuilt." });

      const { taskId: reviewId } = await supervisor.intake.commission({
        title: "Review",
        intent: intentOf("fix the meter"),
        shape: { review_of: taskId },
      });
      await vi.waitFor(() => expect(reviewer.promptCalls).toHaveLength(1));
      const prompt = tasks.get(reviewId)?.prompt ?? "";
      expect(prompt).toContain(`Review branch ${REBUILT} at head ${rebuiltHead}`);
      expect(prompt).not.toContain(`Review branch ${old}`);
    } finally {
      repo.dispose();
    }
  });
});

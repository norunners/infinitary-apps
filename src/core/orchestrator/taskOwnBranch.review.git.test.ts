/**
 * A change going into its own branch is reviewed from that branch (docs/forge.md,
 * "A task's own branch"; review INF-10247, F2 and C1): the pre-change effect
 * check and the review's changed files go through the real CrewSupervisor
 * on real git, with the workspace wired as the app wires it.
 */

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

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

const git = (dir: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
    { encoding: "utf8" },
  ).trim();

const PRE_CHANGE_REFUSAL =
  "A changed branch needs code review before a validation effect; it is not a pre-change reproduction.";

describe("the review of work that goes into its own branch, through the supervisor", () => {
  it("reads no change before the task's first commit and only the task's own file after it", async () => {
    const repo = gitRepo();
    try {
      // hotfix holds work of its own that main does not.
      git(repo.dir, "checkout", "-q", "-b", "hotfix");
      writeFileSync(join(repo.dir, "hotfix.txt"), "on hotfix\n");
      git(repo.dir, "add", "hotfix.txt");
      git(repo.dir, "commit", "-q", "-m", "chore: hotfix's own work");
      git(repo.dir, "checkout", "-q", "main");
      const [builder, reviewer] = [fakeCrewmate(), fakeCrewmate()];
      const { supervisor, tasks, repos, specs } = setup(builder, {
        realWorkspace: true,
        crewmates: [reviewer],
      });
      const { repo: view } = await repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
      repos.configure(view.id, { delivery: "direct-pr" });
      const { taskId, started } = await supervisor.intake.commission({
        title: "Fix the meter",
        intent: intentOf("fix the meter on hotfix"),
        repoId: view.id,
        shape: { rigor_ask: "reviewed", into: "hotfix" },
      });
      await started;
      await tick();
      await reportTurn(builder, taskId, "Reproduced the meter's misread before any change.");
      const task = tasks.get(taskId);
      if (!task?.worktreeDir) throw new Error(`${taskId} has no working copy yet.`);
      const start = git(task.worktreeDir, "rev-parse", "HEAD");
      expect(start).toBe(git(repo.dir, "rev-parse", "hotfix"));

      // The pre-change effect check: hotfix's own work is not this task's change.
      const effect = {
        kind: "effect" as const,
        id: "post-count",
        head: start,
        scenario: "count-press",
        action: "Post the meter's count",
        destination: "The staging dashboard",
        audience: "Only the captain",
        visibility: "captain-only" as const,
        persistent: false,
        purpose: "Show the misread before the fix",
        lastingEffects: "None",
        cleanup: "Nothing to clean up",
        access: "A disposable dashboard",
        preChange: true,
        prerequisitePublication: false,
      };
      const onReport = specs[0]?.onReport;
      if (!onReport) throw new Error("The builder has no report hook.");
      const answer = await Promise.resolve(
        onReport("Request the effect.", undefined, {
          validation: { kind: "request", request: effect },
        }),
      ).then(
        (text) => String(text),
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
      expect(answer).not.toBe(PRE_CHANGE_REFUSAL);

      // The review's changed files: the task's own file only.
      writeFileSync(join(task.worktreeDir, "meter.ts"), "export const read = 1;\n");
      git(task.worktreeDir, "add", "meter.ts");
      git(task.worktreeDir, "commit", "-q", "-m", "fix: read the meter");
      const { taskId: reviewId } = await supervisor.intake.commission({
        title: "Review",
        intent: intentOf("fix the meter on hotfix"),
        shape: { review_of: taskId },
      });
      await vi.waitFor(() => expect(reviewer.promptCalls).toHaveLength(1));
      const prompt = tasks.get(reviewId)?.prompt ?? "";
      expect(prompt).toContain('- "meter.ts"');
      expect(prompt).not.toContain("hotfix.txt");
    } finally {
      repo.dispose();
    }
  });
});

// The crew lines name the branch a task goes into (docs/forge.md, "A task's own
// branch"; review INF-10247's proof read of into-start).
describe("the crew prompt of work that goes into its own branch", () => {
  it("names the task's branch, not the project's working branch, to rebase onto and never push to", async () => {
    const repo = gitRepo();
    try {
      for (const branch of ["staging", "hotfix"]) git(repo.dir, "branch", branch);
      const { supervisor, repos, sessionSpecs } = setup(fakeCrewmate(), { realWorkspace: true });
      const { repo: view } = await repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
      repos.configure(view.id, { delivery: "direct-pr", workingBranch: "staging" });
      const { started } = await supervisor.intake.commission({
        title: "Fix the meter",
        intent: intentOf("fix the meter on hotfix"),
        repoId: view.id,
        shape: { into: "hotfix" },
      });
      await started;
      await vi.waitFor(() => expect(sessionSpecs).toHaveLength(1));
      const prompt = sessionSpecs[0]?.instructions.base ?? "";
      expect(prompt).toContain("git rebase onto `hotfix`, the branch this task goes into");
      expect(prompt).toContain(
        "Never merge a pull request or push to `hotfix`, the branch this task goes into, or to a default branch from your shell",
      );
      expect(prompt).not.toContain("`staging`");
    } finally {
      repo.dispose();
    }
  });
});

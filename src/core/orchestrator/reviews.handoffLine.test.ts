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
import { outgrownSteerWords } from "./crewFacts";
import { outgrownFixRule } from "./reportWakes";
import { outgrownPlanRules } from "./reviewBrief";
import { reviewHistory } from "./reviewHistory";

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

  // Outside request #411: a change grew from about 2,900 to 7,100 lines
  // across six review rounds and no one was told. Its approved plan (part
  // size-each-round) has the host read the change's lines at each reviewed
  // version, as the merge card counts them, and name them in that round's
  // handoff, its Activity line and its history entry; the captain's
  // approval note asks that generated files be counted apart from the rest.
  it("names each round's own lines in its handoff, Activity line and history entry, generated files apart", async () => {
    const repo = gitRepo();
    try {
      const builder = fakeCrewmate();
      const reviewer = fakeCrewmate();
      const { supervisor, tasks, repos, specs } = setup(builder, {
        realWorkspace: true,
        crewmates: [reviewer],
      });
      const { repo: view } = await repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
      repos.configure(view.id, { delivery: "direct-pr" });
      const { taskId, started } = await supervisor.intake.commission({
        title: "Fix the meter test",
        intent: intentOf("fix the meter test"),
        repoId: view.id,
        shape: { rigor_ask: "reviewed" },
      });
      await started;
      await tick();
      const worktree = tasks.get(taskId)?.worktreeDir;
      if (!worktree) throw new Error(`${taskId} has no working copy yet.`);
      const run = (...args: string[]) =>
        execFileSync(
          "git",
          ["-C", worktree, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
          { encoding: "utf8" },
        ).trim();
      // Round 1's version: three written lines in the meter, one in
      // .gitattributes, and two in a file it marks generated.
      writeFileSync(join(worktree, ".gitattributes"), "*.generated.json linguist-generated\n");
      writeFileSync(join(worktree, "meter.ts"), "const a = 1;\nconst b = 2;\nconst c = 3;\n");
      writeFileSync(join(worktree, "meter.generated.json"), "{\n}\n");
      run("add", ".");
      run("commit", "-m", "feat: the meter");
      const first = run("rev-parse", "HEAD");
      await reportTurn(builder, taskId, "The meter is committed.");
      const { taskId: reviewId } = await supervisor.intake.commission({
        title: "Review",
        intent: intentOf("fix the meter test"),
        shape: { review_of: taskId },
      });
      await tick();
      const builderKey = tasks.get(taskId)?.key || taskId;
      const reviewKey = tasks.get(reviewId)?.key || reviewId;
      const activity = (id: string) =>
        condenseActivity(tasks.timeline(id), (model) => model)
          .filter((row) => row.kind === "steered" && row.said?.m !== "recordWaitingDelivery")
          .map((row) => row.text);
      const handoffLines = (id: string) =>
        tasks
          .timeline(id)
          .filter((event) => event.kind === "steered" && event.data?.handoff)
          .map((event) => (event.data?.handoff as { lines?: unknown } | undefined)?.lines);
      await vi.waitFor(() => expect(reviewer.promptCalls[0]).toContain(first));
      expect(tasks.get(reviewId)?.prompt).toContain(
        `The host counted the whole change at ${first}: +4 −0 lines, and +2 −0 in generated files.`,
      );

      await reviewTurn({ tasks, specs }, reviewer, 1, reviewId, "F1 needs a fix.", {
        code: "findings",
        findings: [F1],
      });
      await tick();
      expect(handoffLines(taskId)).toEqual([
        { added: 4, deleted: 0, generated: { added: 2, deleted: 0 } },
      ]);
      expect(activity(taskId)).toEqual([
        `Review round 1 at ${first.slice(0, 7)} found 1 thing to fix; the app sent it to the crewmate. The change at ${first.slice(0, 7)} counts +4 −0 lines, and +2 −0 in generated files.`,
      ]);

      // Round 2's version grows the meter by two lines and rewrites one.
      writeFileSync(
        join(worktree, "meter.ts"),
        "const a = 1;\nconst b = 20;\nconst c = 3;\nconst d = 4;\nconst e = 5;\n",
      );
      run("commit", "-am", "fix: the meter's b");
      const second = run("rev-parse", "HEAD");
      await reportTurn(builder, taskId, "Fixed F1. Committed.");
      await vi.waitFor(() => expect(reviewer.promptCalls.at(-1)).toContain(second));
      expect(activity(reviewId)).toEqual([
        `The app returned version ${second.slice(0, 7)} of ${builderKey} to the reviewer for review round 2. The change at ${second.slice(0, 7)} counts +6 −0 lines, and +2 −0 in generated files.`,
      ]);

      await reviewTurn({ tasks, specs }, reviewer, 1, reviewId, "F2 needs a fix.", {
        code: "findings",
        findings: [F2],
      });
      await tick();
      expect(handoffLines(taskId)).toEqual([
        { added: 4, deleted: 0, generated: { added: 2, deleted: 0 } },
        { added: 6, deleted: 0, generated: { added: 2, deleted: 0 } },
      ]);
      expect(activity(taskId).at(-1)).toBe(
        `Review round 2 at ${second.slice(0, 7)} found 1 thing to fix; the app sent it to the crewmate. The change at ${second.slice(0, 7)} counts +6 −0 lines, and +2 −0 in generated files.`,
      );
      // Round 2's handoff carries the history, where round 1 keeps its own lines.
      expect(builder.promptCalls.at(-1)).toContain(
        `- Review ${reviewKey} returned findings at ${first.slice(0, 7)} on a change of +4 −0 lines, and +2 −0 in generated files:`,
      );
      expect(
        reviewHistory(tasks, tasks.get(taskId)!)
          .filter((entry) => entry.kind === "round")
          .map((entry) => [entry.head, entry.lines]),
      ).toEqual([
        [first, { added: 4, deleted: 0, generated: { added: 2, deleted: 0 } }],
        [second, { added: 6, deleted: 0, generated: { added: 2, deleted: 0 } }],
      ]);
    } finally {
      repo.dispose();
    }
  });

  // #411's plan, part outgrow-guidance, with the captain's choice to
  // disclose its words only once a change has grown since its first
  // reviewed round: a change that has not grown is served none of them.
  it("serves the scope words only once the change grew since its first reviewed round", async () => {
    const repo = gitRepo();
    try {
      const builder = fakeCrewmate();
      const reviewer = fakeCrewmate();
      const { supervisor, tasks, repos, specs } = setup(builder, {
        realWorkspace: true,
        crewmates: [reviewer],
      });
      const { repo: view } = await repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
      repos.configure(view.id, { delivery: "direct-pr" });
      const { taskId, started } = await supervisor.intake.commission({
        title: "Fix the meter test",
        intent: intentOf("fix the meter test"),
        repoId: view.id,
        shape: { rigor_ask: "reviewed" },
      });
      await started;
      await tick();
      const worktree = tasks.get(taskId)?.worktreeDir;
      if (!worktree) throw new Error(`${taskId} has no working copy yet.`);
      const run = (...args: string[]) =>
        execFileSync(
          "git",
          ["-C", worktree, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
          { encoding: "utf8" },
        ).trim();
      const commit = (body: string, message: string) => {
        writeFileSync(join(worktree, "meter.ts"), body);
        run("add", ".");
        run("commit", "-m", message);
        return run("rev-parse", "HEAD");
      };
      const crewLine = () => supervisor.facts.crewStatus(taskId)[0]?.review ?? "";
      const roundOne = { added: 2, deleted: 0 };

      const first = commit("const a = 1;\nconst b = 2;\n", "feat: the meter");
      await reportTurn(builder, taskId, "The meter is committed.");
      const { taskId: reviewId } = await supervisor.intake.commission({
        title: "Review",
        intent: intentOf("fix the meter test"),
        shape: { review_of: taskId },
      });
      await tick();
      await vi.waitFor(() => expect(reviewer.promptCalls[0]).toContain(first));
      // Round 1 has no earlier round to have grown from.
      expect(reviewer.promptCalls[0]).not.toContain(outgrownPlanRules());
      await reviewTurn({ tasks, specs }, reviewer, 1, reviewId, "F1 needs a fix.", {
        code: "findings",
        findings: [F1],
      });
      await tick();
      expect(builder.promptCalls.at(-1)).toContain("Auto-fix findings");
      expect(builder.promptCalls.at(-1)).not.toContain(outgrownFixRule(roundOne));
      expect(crewLine()).toContain("a change of +2 −0 lines");
      expect(crewLine()).not.toContain(outgrownSteerWords(roundOne));

      // Round 2's version adds three lines: the change grew since round 1.
      const second = commit(
        "const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\nconst e = 5;\n",
        "fix: the meter's queue",
      );
      await reportTurn(builder, taskId, "Fixed F1. Committed.");
      await vi.waitFor(() => expect(reviewer.promptCalls.at(-1)).toContain(second));
      expect(reviewer.promptCalls.at(-1)).toContain(outgrownPlanRules());
      await reviewTurn({ tasks, specs }, reviewer, 1, reviewId, "F2 needs a fix.", {
        code: "findings",
        findings: [F2],
      });
      await tick();
      expect(builder.promptCalls.at(-1)).toContain(outgrownFixRule(roundOne));
      expect(crewLine()).toContain(outgrownSteerWords(roundOne));
    } finally {
      repo.dispose();
    }
  });
});

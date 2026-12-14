import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { insertTask, setup } from "../../../tests/helpers/prCiHarness";
import { opens, storyFixture } from "../../../tests/helpers/savedStory";
import { stageChangePresentation } from "../pi/changePresentation";

// Integration cohort (docs/test-cohorts.md): real git at the run's own
// priority, the one test 0.95 s at its fastest of five runs on a loaded Mac,
// so five times fits vitest's 5 s default and the file sets no budget.

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// INF-12624: show_merge_card on a task whose story was kept for a local merge
// before its delivery moved to a pull request, through the walk the tool takes.
describe("a story kept for a local merge, after the task's delivery moves to a pull request", () => {
  async function moved() {
    const at = setup();
    const { repo } = await at.repos.setup({ kind: "init", name: "moved-delivery" });
    at.repos.configure(repo.id, { delivery: "direct-pr" });
    insertTask(at.tasks, { repoId: repo.id, repoDir: repo.path, worktreeDir: repo.path });
    at.tasks.updateFields("ab12cd34", { policies: { delivery: "local-only" } }, "firstmate");
    const run = (...args: string[]) =>
      execFileSync("git", ["-C", repo.path, ...args])
        .toString()
        .trim();
    run("config", "user.email", "test@example.com");
    run("config", "user.name", "Test");
    run("checkout", "-b", "fm/task-ab12cd34");
    const base = run("rev-parse", "HEAD");
    writeFileSync(join(repo.path, "meter.txt"), "The meter keeps its reading\n");
    run("add", "meter.txt");
    run("commit", "-m", "fix: keep the meter's reading");
    const head = run("rev-parse", "HEAD");
    at.readHead.mockResolvedValue(head);
    const destination = storyFixture().destination;
    at.forge.change = null;
    Object.assign(at.forge, {
      attachments: {
        destination: async () => destination,
        upload: async () => {
          throw new Error("No upload expected");
        },
      },
      // The branch is pushed at the committed version.
      branchHead: async () => head,
      openChange: async (input: { branch: string; title: string; body: string }) => {
        at.forge.calls.push(`openChange ${input.branch} ${input.title}`);
        at.forge.change = { ...at.forge.opened, ...input, headSha: head };
        return { ...at.forge.change };
      },
    });
    // The saved story's own words, as a crewmate passes them again.
    const story = storyFixture();
    const stage = () =>
      stageChangePresentation(
        {
          title: "fix: keep the meter's reading",
          base,
          head,
          publishable: true,
          why: story.why,
          whatChanged: story.whatChanged,
          before: story.before,
          after: story.after,
          ...(story.noPicture ? { noPicture: story.noPicture } : {}),
          checked: [{ check: "Meter", result: "It keeps its reading after a restart." }],
          verification: story.verification,
          risk: story.risk,
          requiredActions: [],
          unfinished: [],
          views: [],
          projectText: "",
        },
        { taskId: "ab12cd34", worktree: repo.path, dir: at.paths },
      );
    return { at, head, stage };
  }

  it("shows the local merge card first, then the pull request's from the next revision", async () => {
    const { at, head, stage } = await moved();
    const local = await at.service.mergeCard.walk("ab12cd34", await stage());
    expect(local).toMatchObject({ ready: { revision: 1, head } });
    expect(at.forge.calls).toEqual([]);
    at.tasks.updateFields("ab12cd34", { policies: { delivery: "direct-pr" } }, "firstmate");
    const stale = await at.service.mergeCard.walk("ab12cd34");
    expect(stale.stop).toEqual({
      step: "story",
      missing:
        "Story revision 1 was prepared for a local merge, before this task's delivery moved where the project lives. Pass story again at this version, keeping its base and title.",
      by: "crewmate",
    });
    expect(opens(at)).toBe(0);
    const walk = await at.service.mergeCard.walk("ab12cd34", await stage());
    expect(walk.stop).toBeUndefined();
    expect(walk).toMatchObject({ ready: { revision: 2, head } });
    expect(opens(at)).toBe(1);
    expect(at.forge.change?.body).toContain("Keep the approved explanation\\.");
    const card = await at.service.publication.completionPresentation("ab12cd34", 2);
    expect(card).toMatchObject({ title: "fix: keep the meter's reading", revision: 2 });
  });
});

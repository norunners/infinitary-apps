import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  adoptHere,
  api,
  commit,
  feed,
  gitProject,
  model,
  placedWorldHooks,
  said,
  world,
} from "../../../tests/helpers/placedWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { PlacedTasks } from "../helper/placedTasks";
import { git } from "../workspace/git";
import { KEPT_REF_PREFIX, keptRefFor, sourceRefFor } from "../workspace/workspaceService";

/**
 * A task's working copy on a computer that runs work, as the one shape the
 * port reads (docs/helper.md, "Its working copies"): a stronger-model retry
 * gets the work its predecessor left there, a copy kept there is named and
 * can be discarded as one kept here, and a task branch left there with no
 * folder goes by the same rule.
 */

// Integration budget (docs/test-cohorts.md): real git on the computer and
// here, as `placedComputers.test.ts`; each case crosses the connection a
// few times and runs git on both sides, under 3 s when measured.
vi.setConfig({ testTimeout: 15_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

placedWorldHooks({ now: () => Date.now(), reset: () => {} });

/** A task placed there, idle after its first turn, with a commit of its own in its copy. */
async function startedWithCommit(taskId: string) {
  const project = await gitProject();
  const at = await world(() => project.forge(Buffer.alloc(0)));
  const home = at.home();
  const { repo } = await adoptHere(home.repos, project.home);
  model([{ text: "Started on the footer." }]);
  await at.start(taskId, "Make the footer blue.", repo.id);
  await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
  const work = at.folders(taskId).work;
  writeFileSync(join(work, "footer.html"), "<footer>blue</footer>\n");
  const tip = await commit(work, "feat: a blue footer");
  return { project, at, home, repo, work, tip };
}

/** Whether `sha` is on the home's kept ref for the task. */
async function keptHere(repoDir: string, taskId: string, sha: string): Promise<boolean> {
  const kept = await git(repoDir, ["rev-parse", "--verify", "--quiet", keptRefFor(taskId)]).catch(
    () => "",
  );
  if (!kept) return false;
  return git(repoDir, ["merge-base", "--is-ancestor", sha, kept]).then(
    () => true,
    () => false,
  );
}

describe("a stronger-model retry of a task that ran on a computer that runs work", () => {
  // Goal (INF-11366's plan, part copy-shape, gap 18): the retry gets the
  // previous work and waits for its save.
  /** The person asks for a stronger model on the task: the real escalation, through intake. */
  async function retry(home: ReturnType<Awaited<ReturnType<typeof world>>["home"]>, from: string) {
    model([{ text: "Picked up the earlier work." }]);
    return home.supervisor.intake.commission({
      title: "footer, again",
      intent: { goal: "Make the footer blue.", userWords: "try a stronger model" },
      shape: { escalate_from: from },
    });
  }

  it("saves the superseded copy's work onto the home's kept ref before the retry is filed, then the copy there is gone", async () => {
    const { project, at, home, tip } = await startedWithCommit("t-weaker");

    await retry(home, "t-weaker");

    // The commission returns only once the save landed here: the retry reads it next.
    expect(await keptHere(project.home, "t-weaker", tip)).toBe(true);
    expect(home.tasks.get("t-weaker")).toMatchObject({
      status: "dropped",
      workspaceState: "removed",
    });
    await expect.poll(() => at.holds().workingCopies).not.toContain("t-weaker");
  });

  it("saves a superseded copy with nothing unmerged too, so the kept ref the retry's brief names exists", async () => {
    const project = await gitProject();
    const at = await world(() => project.forge(Buffer.alloc(0)));
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    model([{ text: "Read the footer; nothing to change yet." }]);
    await at.start("t-quiet", "Look at the footer.", repo.id);
    await expect.poll(() => home.tasks.get("t-quiet")?.activity).toBe("idle");

    await retry(home, "t-quiet");

    const kept = await git(project.home, ["rev-parse", "--verify", keptRefFor("t-quiet")]);
    expect(kept).toMatch(/^[0-9a-f]{40}$/);
    expect(at.holds().workingCopies).not.toContain("t-quiet");
  });

  // Review INF-11437 finding F4, the captain's choice: carry the saved work
  // to the retry's computer at its start.
  it("carries the saved work into the retry's own copy there, and its brief names it there", async () => {
    const { project, at, home, repo, tip } = await startedWithCommit("t-carry");
    // The project runs its work on that computer, so the retry starts there too.
    home.repos.setRunsOn(repo.id, at.deviceId);
    const opening = api.requests.length;

    const handle = await retry(home, "t-carry");
    await handle.started;

    expect(home.tasks.get(handle.taskId)?.deviceId).toBe(at.deviceId);
    await expect
      .poll(() => home.tasks.get(handle.taskId)?.activity, { timeout: 10_000 })
      .toBe("idle");
    const carried = sourceRefFor(handle.taskId, "t-carry", true);
    expect(await git(at.folders(handle.taskId).work, ["rev-parse", carried])).toBe(
      await git(project.home, ["rev-parse", keptRefFor("t-carry")]),
    );
    expect(await keptHere(project.home, "t-carry", tip)).toBe(true);
    await expect.poll(() => api.requests.length).toBeGreaterThan(opening);
    const brief = said(api.requests[opening]);
    expect(brief).toContain(carried);
    expect(brief).not.toContain(keptRefFor("t-carry"));
  });
});

describe("a working copy kept on a computer that runs work", () => {
  /**
   * The computer's kept ref for the task is a folder git cannot replace, so
   * its save there fails as a broken repository's would.
   */
  async function breakSaveThere(work: string, taskId: string): Promise<void> {
    const common = await git(work, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    const blocked = join(common, KEPT_REF_PREFIX, taskId);
    mkdirSync(blocked, { recursive: true });
    writeFileSync(join(blocked, "in-the-way"), "");
  }

  // Goal (gap 19): a copy kept there after a failed save is named in the
  // feed and listed at start, as the home's is; the person can discard it.
  it("is named in the feed at its close, listed once at the next contact, and discarded on the person's drop", async () => {
    const { at, home, work, tip } = await startedWithCommit("t-kept");
    await breakSaveThere(work, "t-kept");
    const closeLines = () =>
      home.tasks
        .timeline("t-kept")
        .filter((event) => event.feed && event.text.startsWith("working copy kept"))
        .map((event) => event.text);
    const listed = () => feed(home).filter((line) => line.includes("could not be saved"));

    home.tasks.close("t-kept", { status: "dropped", reason: "cancelled", actor: "captain" });

    await expect
      .poll(closeLines)
      .toEqual(["working copy kept - its work could not be saved first; discard to remove it"]);
    expect(home.tasks.get("t-kept")?.workspaceState).toBe("present");
    expect(await git(work, ["rev-parse", "HEAD"])).toBe(tip);

    // The next contact lists it, once; the one after says nothing more.
    await home.drop();
    await expect.poll(() => home.devices.inReach(at.deviceId)).toBe(false);
    await home.listen();
    await expect
      .poll(listed)
      .toEqual([
        'Mac mini: 1 closed task keeps its working copy because its work could not be saved first: "website".',
      ]);
    await home.drop();
    await expect.poll(() => home.devices.inReach(at.deviceId)).toBe(false);
    await home.listen();
    await expect.poll(() => home.devices.inReach(at.deviceId)).toBe(true);
    expect(listed()).toHaveLength(1);
    expect(closeLines()).toHaveLength(1);
    expect(at.holds().workingCopies).toEqual(["t-kept"]);

    // The person's drop of the closed task removes it there, with what it holds.
    const dropped = await home.supervisor.settling.drops.drop("t-kept", {
      actor: "captain",
      reason: "discarded",
    });
    expect(dropped.ok).toBe(true);
    expect(at.holds().workingCopies).toEqual([]);
    expect(home.tasks.get("t-kept")?.workspaceState).toBe("removed");
  });

  it("refuses the discard while that computer is out of reach, and the record keeps naming the copy", async () => {
    const { at, home, work } = await startedWithCommit("t-away");
    await breakSaveThere(work, "t-away");
    home.tasks.close("t-away", { status: "dropped", reason: "cancelled", actor: "captain" });
    await expect
      .poll(() =>
        home.tasks.timeline("t-away").some((event) => event.text.startsWith("working copy kept")),
      )
      .toBe(true);
    await at.stopComputer();
    await expect.poll(() => home.devices.inReach(at.deviceId)).toBe(false);

    const dropped = await home.supervisor.settling.drops.drop("t-away", {
      actor: "captain",
      reason: "discarded",
    });

    expect(dropped).toEqual({
      ok: false,
      text: "Mac mini is out of reach, so its working copy stays until it is back.",
    });
    expect(home.tasks.get("t-away")?.workspaceState).toBe("present");
    expect(at.holds().workingCopies).toEqual(["t-away"]);
  });
});

describe("a task branch left on a computer that runs work with no folder", () => {
  // Goal (unclear difference 2): leftover task branches with no folder are
  // cleared on every computer, their work kept here first.
  it("brings its unmerged commit home onto the kept ref and deletes the branch there", async () => {
    const { project, at, home, work, tip } = await startedWithCommit("t-branch");
    const branch = home.tasks.get("t-branch")?.branch ?? "";
    const common = await git(work, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    // A removal cut short: the folder is gone, the branch stays.
    await at.stopComputer();
    await expect.poll(() => home.devices.inReach(at.deviceId)).toBe(false);
    await git(common, ["worktree", "remove", "--force", work]);
    home.tasks.close("t-branch", { status: "dropped", reason: "cancelled", actor: "captain" });

    await at.restartComputer();

    await expect.poll(() => keptHere(project.home, "t-branch", tip)).toBe(true);
    await expect
      .poll(() =>
        git(common, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).then(
          () => "there",
          () => "gone",
        ),
      )
      .toBe("gone");
    // The record says so once the home heard the removal, after the branch went there.
    await expect.poll(() => home.tasks.get("t-branch")?.workspaceState).toBe("removed");
  });
});

describe("the resource sample's task folders on a computer that runs work", () => {
  // Goal (gap 13, INF-9989): the sample reads each task's real folder.
  it("names a task's working copy under worktrees while it has one, and no work folder without", () => {
    const dataDir = scratchDir("infinitary-sampled-");
    const worktrees = join(dataDir, "worktrees");
    const tasks = new PlacedTasks(dataDir, worktrees);
    mkdirSync(join(worktrees, "t-copy"), { recursive: true });

    expect(tasks.sampledFolders("t-copy").work).toBe(join(worktrees, "t-copy"));
    expect(tasks.sampledFolders("t-none")).not.toHaveProperty("work");
    expect(tasks.sampledFolders("t-none").root).toBe(join(dataDir, "tasks", "t-none"));
  });
});

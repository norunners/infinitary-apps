import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { copiesThere, THERE } from "../../../tests/helpers/copiesThere";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { WorkingCopies } from "../helper/workingCopies";
import { appPathsFor } from "../paths";
import { git } from "../workspace/git";
import { holdsUnmergedWork } from "../workspace/unmergedWork";
import { keptRefFor, type TaskWorkspace, WorkspaceService } from "../workspace/workspaceService";
import { type ComputerCopiesSide, retireCopy } from "./copies";
import { homeCopies } from "./homeCopies";

/**
 * The rule (docs/helper.md, "One rule on every computer"): removing a
 * task's working copy at its close or in a leftover pass, at the home or on
 * a computer that runs work, deletes no uncommitted edit and no commit that
 * has not merged and is not kept at the home. A task branch whose folder a
 * removal cut short left behind is a copy too, and goes by the same rule.
 * A bounded check: every combination below runs that removal
 * (`retireCopy`) on each side's real copies side over real git - the
 * home's `homeCopies`, and for a computer that runs work the home's
 * `PlacedCopies.copiesOn` with each order answered by that computer's own
 * handler - and the expected answer is worked out from what the case made,
 * never from the code's own reading. A discard, a failed start, a purge
 * and a move remove copies by their own owners and are outside it.
 */

// Integration budget (docs/test-cohorts.md): real git on every case, about
// thirty gits a case and fifty-six cases a side in four lanes at once;
// each side's sweep is one test, so its budget is the whole sweep's.
vi.setConfig({ testTimeout: 90_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/** Where the checkout stands when the copy is removed. */
const CHECKOUTS = ["task branch", "detached", "another branch"] as const;

type Case = {
  checkout: (typeof CHECKOUTS)[number];
  taskCommit: boolean;
  edits: boolean;
  merged: boolean;
  homeHasRepository: boolean;
  /** Its folder is gone and only its task branch is left, as a removal cut short leaves it. */
  branchOnly: boolean;
};

function cases(): Case[] {
  const all: Case[] = [];
  for (const checkout of CHECKOUTS)
    for (const taskCommit of [false, true])
      for (const edits of [false, true])
        for (const merged of [false, true])
          for (const homeHasRepository of [false, true])
            all.push({ checkout, taskCommit, edits, merged, homeHasRepository, branchOnly: false });
  // A branch with no folder holds no edit and has nothing checked out.
  for (const taskCommit of [false, true])
    for (const merged of [false, true])
      for (const homeHasRepository of [false, true])
        all.push({
          checkout: "task branch",
          taskCommit,
          edits: false,
          merged,
          homeHasRepository,
          branchOnly: true,
        });
  return all;
}

function named(c: Case): string {
  return [
    c.branchOnly ? "branch only" : "folder",
    c.checkout,
    c.taskCommit ? "task commit" : "no task commit",
    c.edits ? "edits" : "no edits",
    c.merged ? "merged" : "unmerged",
    c.homeHasRepository ? "home repository" : "no home repository",
  ].join(", ");
}

/** A project where it lives, with one commit on `main`, and the home's clone of it. */
async function project() {
  const root = scratchDir("infinitary-copies-rule-");
  const origin = join(root, "origin.git");
  await git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  const seed = join(root, "seed");
  await git(root, ["clone", "--quiet", origin, seed]);
  writeFileSync(join(seed, "README.md"), "# website\n");
  await commitAll(seed, "chore: start the website");
  await git(seed, ["push", "--quiet", "origin", "HEAD:main"]);
  const home = join(root, "home");
  await git(root, ["clone", "--quiet", origin, home]);
  return { origin, home };
}

async function commitAll(dir: string, message: string): Promise<string> {
  await git(dir, ["add", "-A"]);
  await git(dir, [
    "-c",
    "user.name=Crewmate",
    "-c",
    "user.email=crew@localhost",
    "commit",
    "-q",
    "-m",
    message,
  ]);
  return git(dir, ["rev-parse", "HEAD"]);
}

/** The work a case leaves in the copy at `cwd`: the commits it made and the edit it left. */
async function makeWork(cwd: string, c: Case, task: string) {
  const commits: string[] = [];
  if (c.taskCommit) {
    writeFileSync(join(cwd, "footer.html"), `<footer>${task}</footer>\n`);
    commits.push(await commitAll(cwd, "feat: add the footer"));
  }
  if (c.checkout !== "task branch") {
    await git(
      cwd,
      c.checkout === "detached"
        ? ["checkout", "-q", "--detach"]
        : ["checkout", "-q", "-b", `side-${task}`],
    );
    writeFileSync(join(cwd, "aside.txt"), `${c.checkout} ${task}\n`);
    commits.push(await commitAll(cwd, `feat: work on ${c.checkout}`));
  }
  // Merged: the repository's own main line reaches every commit made.
  if (c.merged && commits.length > 0)
    await git(cwd, ["update-ref", "refs/heads/main", await git(cwd, ["rev-parse", "HEAD"])]);
  const edit = `draft of ${task}\n`;
  if (c.edits) writeFileSync(join(cwd, "draft.txt"), edit);
  const head = await git(cwd, ["rev-parse", "HEAD"]);
  const branch = await git(cwd, ["symbolic-ref", "--short", "HEAD"]).catch(() => "");
  if (c.branchOnly) {
    const repo = await git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    await git(repo, ["worktree", "remove", "--force", cwd]);
  }
  return {
    unmergedCommits: c.merged ? [] : commits,
    edit: c.edits ? edit : null,
    head,
    branch,
  };
}

/** Whether the case's copy is still there: its folder, or for a branch-only case its branch. */
async function stays(c: Case, copy: { cwd: string; repo: string }, branch: string) {
  if (!c.branchOnly) return existsSync(copy.cwd);
  return git(copy.repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).then(
    () => true,
    () => false,
  );
}

/**
 * Runs one case on a side and checks the rule against what it made: a copy
 * that is gone left every unmerged commit and the edit on the home's kept
 * ref; one that stays is as it was. A copy with nothing unmerged, or whose
 * work the home can keep, must go, so the check cannot pass by keeping all.
 */
async function check(
  c: Case,
  task: string,
  side: ComputerCopiesSide,
  copy: { cwd: string },
  home: string,
): Promise<void> {
  const repo = await git(copy.cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const main = await git(repo, ["rev-parse", "refs/heads/main"]);
  try {
    await checkCase(c, task, side, { ...copy, repo }, home);
  } finally {
    // The next case starts from the project's main line as it was.
    await git(repo, ["update-ref", "refs/heads/main", main]);
  }
}

async function checkCase(
  c: Case,
  task: string,
  side: ComputerCopiesSide,
  copy: { cwd: string; repo: string },
  home: string,
): Promise<void> {
  const work = await makeWork(copy.cwd, c, task);
  const unmerged = work.unmergedCommits.length > 0 || work.edit !== null;
  const status = await side.status(task);
  expect(status.present && holdsUnmergedWork(status), named(c)).toBe(unmerged);
  const shape = await side.shape(task);
  expect(shape.folder, named(c)).toBe(c.branchOnly ? null : copy.cwd);
  expect(shape.leftoverBranches, named(c)).toEqual(c.branchOnly ? [work.branch] : []);

  const retired = await retireCopy(side, task, {
    home: async () => (c.homeHasRepository ? home : undefined),
  });

  if (unmerged && !c.homeHasRepository) {
    expect(retired.outcome, named(c)).toBe("nowhere");
    expect(await stays(c, copy, work.branch), named(c)).toBe(true);
    const at = c.branchOnly ? `refs/heads/${work.branch}` : "HEAD";
    expect(await git(c.branchOnly ? copy.repo : copy.cwd, ["rev-parse", at]), named(c)).toBe(
      work.head,
    );
    if (work.edit !== null)
      expect(readFileSync(join(copy.cwd, "draft.txt"), "utf8"), named(c)).toBe(work.edit);
    return;
  }
  expect(retired.outcome, named(c)).toBe("removed");
  expect(await stays(c, copy, work.branch), named(c)).toBe(false);
  if (!unmerged) return;
  const kept = await git(home, ["rev-parse", "--verify", keptRefFor(task)]);
  for (const sha of work.unmergedCommits)
    await expect(
      git(home, ["merge-base", "--is-ancestor", sha, kept]),
      `${named(c)}: ${sha} kept`,
    ).resolves.toBe("");
  if (work.edit !== null)
    expect(await git(home, ["show", `${kept}:draft.txt`], { trim: false }), named(c)).toBe(
      work.edit,
    );
}

/**
 * Every case, split into lanes that each run on a project of their own, so
 * one lane's merge never reaches another's main line while they run at once.
 */
async function inLanes(run: (lane: Case[], index: number) => Promise<void>): Promise<void> {
  const all = cases();
  const lanes = Array.from({ length: LANES }, (_, index) =>
    all.filter((_, at) => at % LANES === index),
  );
  await Promise.all(lanes.map(run));
}

const LANES = 4;

describe("removing a working copy at a close or in a leftover pass deletes no work that neither merged nor is kept at the home", () => {
  it.concurrent("holds at the home, for every combination of edits, commits, checkout, merge and home repository", async () => {
    await inLanes(async (lane, index) => {
      const { home } = await project();
      const workspace = new WorkspaceService(
        appPathsFor(scratchDir("infinitary-copies-rule-home-")),
        {
          pool: false,
        },
      );
      let n = 0;
      for (const c of lane) {
        const task = `h${index}-${++n}`;
        const made: TaskWorkspace = await workspace.createTaskWorktree(task, home);
        await check(
          c,
          task,
          homeCopies(workspace, async () => made),
          made,
          home,
        );
      }
    });
  });

  it.concurrent("holds on a computer that runs work, for every combination of edits, commits, checkout, merge and home repository", async () => {
    await inLanes(async (lane, index) => {
      const { origin, home } = await project();
      const dataDir = scratchDir("infinitary-copies-rule-there-");
      const copies = new WorkingCopies(dataDir, { pool: false });
      let n = 0;
      for (const c of lane) {
        const task = `t${index}-${++n}`;
        const { dir } = await copies.prepare(task, { origin });
        // A branch left with no folder is found as the computer finds one at its start.
        const side = copiesThere({ dataDir, copies }).copiesOn(THERE);
        await check(c, task, c.branchOnly ? leftoverFound(side, copies) : side, { cwd: dir }, home);
      }
    });
  });
});

/** The side, once the computer's scan found the branches left with no folder (`WorkingCopies.sweep`). */
function leftoverFound(side: ComputerCopiesSide, copies: WorkingCopies): ComputerCopiesSide {
  let found: Promise<unknown> | undefined;
  const scanned =
    <T>(run: () => Promise<T>) =>
    async () => {
      found ??= copies.findLeftovers();
      await found;
      return run();
    };
  return {
    ...side,
    status: (task) => scanned(() => side.status(task))(),
    shape: (task) => scanned(() => side.shape(task))(),
  };
}

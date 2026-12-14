import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { copiesThere, THERE } from "../../../tests/helpers/copiesThere";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CONTRACT_CHANGES } from "../connection/contractChanges";
import { WorkingCopies } from "../helper/workingCopies";
import { appPathsFor } from "../paths";
import type { TaskRecord } from "../storage/taskRecords";
import { git } from "../workspace/git";
import { holdsUnmergedWork, type UnmergedWork } from "../workspace/unmergedWork";
import { type TaskWorkspace, WorkspaceService } from "../workspace/workspaceService";
import { reviewOwnWork } from "./reviewCopy";

/**
 * The rule (#1112): the hold on closing an independent review as done or
 * discarding it counts as its own unmerged work exactly the edits and the
 * commits made in its copy past the builder's version it was last assigned,
 * never the builder's commits its copy started on; every other task's hold,
 * and a review's on a computer that cannot read past a version, counts every
 * commit not on the main branch, as before.
 * A bounded check: every combination below starts a builder and a second
 * task from it over real git on each side - at the home through
 * `WorkspaceService`, and on a computer that runs work through its own
 * `WorkingCopies` with each order answered by that computer's handler - and
 * reads the second task's copy as the close and the discard read it
 * (`reviewOwnWork` over the ordinary reading). The expected answer is worked
 * out from what the case made, never from the code's own reading.
 */

// Integration budget (docs/test-cohorts.md): real git on every case, about
// forty gits a case, 48 cases at the home and 72 on a computer that runs
// work, in four lanes at once. Each side's sweep is one test, so its budget is
// five times that sweep's fastest of three runs on a busy Mac mini: 22 s at
// the home and 36 s on the computer.
const HOME_BUDGET = 110_000;
const THERE_BUDGET = 185_000;

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

type Case = {
  /** A review reads its builder; a follow-on task starts from the builder too but delivers its own work. */
  kind: "review" | "follow-on";
  /** The builder committed again after the start, and the copy moved forward to it while idle. */
  refreshed: boolean;
  /** Commits the task made in its own copy. */
  ownCommits: 0 | 1 | 2;
  edit: boolean;
  /** The builder's latest version is on the main branch. */
  merged: boolean;
  /** The computer the copy is on reads commits past a version (`working-copy-unpushed`). */
  readsPast: boolean;
};

/** Builder commits the copy starts on, before the one it may move forward to. */
const BUILDER_COMMITS = 2;

function cases(side: "home" | "there"): Case[] {
  const all: Case[] = [];
  // An older computer's contract changes nothing for a task that is not a review.
  const contracts = (kind: Case["kind"]) =>
    side === "there" && kind === "review" ? [true, false] : [true];
  for (const kind of ["review", "follow-on"] as const)
    for (const refreshed of [false, true])
      for (const ownCommits of [0, 1, 2] as const)
        for (const edit of [false, true])
          for (const merged of [false, true])
            for (const readsPast of contracts(kind))
              all.push({ kind, refreshed, ownCommits, edit, merged, readsPast });
  return all;
}

function named(c: Case): string {
  return [
    c.kind,
    c.refreshed ? "moved forward" : "at its start",
    `${c.ownCommits} own commit(s)`,
    c.edit ? "edit" : "no edit",
    c.merged ? "builder merged" : "builder unmerged",
    c.readsPast ? "reads past a version" : "older computer",
  ].join(", ");
}

/** What the hold reads as the case's own unmerged work, worked out from what it made. */
function expected(c: Case): UnmergedWork {
  const builderInCopy = c.merged ? 0 : BUILDER_COMMITS + (c.refreshed ? 1 : 0);
  const ownOnly = c.kind === "review" && c.readsPast;
  return { dirty: c.edit, unlandedCommits: c.ownCommits + (ownOnly ? 0 : builderInCopy) };
}

/** A project where it lives, with one commit on `main`, and the home's clone of it. */
async function project() {
  const root = scratchDir("infinitary-review-copy-rule-");
  const origin = join(root, "origin.git");
  await git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  const seed = join(root, "seed");
  await git(root, ["clone", "--quiet", origin, seed]);
  writeFileSync(join(seed, "README.md"), "# meter\n");
  await commitAll(seed, "chore: start the meter");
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

async function commitFile(dir: string, file: string, text: string): Promise<string> {
  writeFileSync(join(dir, file), text);
  return commitAll(dir, `feat: write ${file}`);
}

/** Where a side makes copies: the builder's own, and a copy started at one of its versions. */
type Side = {
  builder(task: string): Promise<string>;
  startFrom(task: string, builder: string, headSha: string, previousHead?: string): Promise<string>;
  /** The ordinary reading of a task's copy, as the close and the discard take it. */
  read(record: TaskRecord): Promise<UnmergedWork | null>;
  record(
    task: string,
    builder: string,
    kind: Case["kind"],
    headSha: string,
    cwd: string,
  ): TaskRecord;
  own(record: TaskRecord, work: UnmergedWork): Promise<UnmergedWork>;
};

async function checkCase(c: Case, n: string, side: Side): Promise<void> {
  const builder = `b${n}`;
  const task = `r${n}`;
  const builderDir = await side.builder(builder);
  let builderHead = "";
  for (let at = 1; at <= BUILDER_COMMITS; at++)
    builderHead = await commitFile(
      builderDir,
      `meter-${at}.ts`,
      `export const unit${at} = "kWh";\n`,
    );
  let assigned = builderHead;
  const cwd = await side.startFrom(task, builder, assigned);
  const later = await commitFile(builderDir, "meter-later.ts", 'export const later = "kWh";\n');
  if (c.refreshed) {
    await side.startFrom(task, builder, later, assigned);
    assigned = later;
  }
  for (let at = 1; at <= c.ownCommits; at++)
    await commitFile(cwd, `review-${at}.test.ts`, `// the task's own check ${at}\n`);
  if (c.edit) writeFileSync(join(cwd, "draft.txt"), "a note left uncommitted\n");
  const repo = await git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const main = await git(repo, ["rev-parse", "refs/heads/main"]);
  // Merged: the repository's main line reaches the builder's latest version.
  if (c.merged) await git(repo, ["update-ref", "refs/heads/main", later]);
  try {
    const record = side.record(task, builder, c.kind, assigned, cwd);
    const work = await side.read(record);
    if (!work) throw new Error(`${named(c)}: the copy could not be read`);
    const own = await side.own(record, work);
    const want = expected(c);
    expect({ dirty: own.dirty, unlandedCommits: own.unlandedCommits }, named(c)).toEqual(want);
    expect(holdsUnmergedWork(own), named(c)).toBe(want.dirty || want.unlandedCommits > 0);
  } finally {
    // The next case starts from the project's main line as it was.
    await git(repo, ["update-ref", "refs/heads/main", main]);
  }
}

function recordOf(
  task: string,
  builder: string,
  kind: Case["kind"],
  headSha: string,
  where: Partial<TaskRecord>,
): TaskRecord {
  return {
    id: task,
    parentId: builder,
    shape: { kind: kind === "review" ? "review" : "work" },
    delivery: { headSha },
    ...where,
  } as TaskRecord;
}

/** Every case, split into lanes that each run on a project of their own, so one lane's merge never reaches another's main line. */
async function inLanes(
  all: Case[],
  run: (lane: Case[], index: number) => Promise<void>,
): Promise<void> {
  const lanes = Array.from({ length: LANES }, (_, index) =>
    all.filter((_, at) => at % LANES === index),
  );
  await Promise.all(lanes.map(run));
}

const LANES = 4;

describe("a review's close and discard hold only on the work it made past the builder's version it was assigned", () => {
  it.concurrent("holds at the home, for every combination of kind, builder commits, move forward, own commits, edit and merge", {
    timeout: HOME_BUDGET,
  }, async () => {
    await inLanes(cases("home"), async (lane, index) => {
      const { home } = await project();
      const workspace = new WorkspaceService(
        appPathsFor(scratchDir("infinitary-review-copy-rule-home-")),
        { pool: false },
      );
      const made = new Map<string, TaskWorkspace>();
      const side: Side = {
        builder: async (task) => (await workspace.createTaskWorktree(task, home)).cwd,
        startFrom: async (task, _builder, headSha, previousHead) => {
          const copy = await workspace.createTaskWorktree(task, home, { headSha, previousHead });
          made.set(task, copy);
          return copy.cwd;
        },
        read: async (record) => {
          const copy = made.get(record.id);
          return copy ? workspace.taskWorkStatus(copy, { strict: true }) : null;
        },
        record: (task, builder, kind, headSha, cwd) =>
          recordOf(task, builder, kind, headSha, { worktreeDir: cwd }),
        own: (record, work) => reviewOwnWork(record, work, undefined),
      };
      let n = 0;
      for (const c of lane) await checkCase(c, `h${index}-${++n}`, side);
    });
  });

  it.concurrent("holds on a computer that runs work, for every combination of kind, builder commits, move forward, own commits, edit, merge and contract", {
    timeout: THERE_BUDGET,
  }, async () => {
    await inLanes(cases("there"), async (lane, index) => {
      const { origin } = await project();
      const dataDir = scratchDir("infinitary-review-copy-rule-there-");
      const copies = new WorkingCopies(dataDir, { pool: false });
      const older = CONTRACT_CHANGES.names.filter((name) => name !== "working-copy-unpushed");
      const records = new Map<string, TaskRecord>();
      const placed = {
        current: copiesThere({ dataDir, copies, records: (id) => records.get(id) }),
        older: copiesThere({ dataDir, copies, records: (id) => records.get(id), changes: older }),
      };
      let n = 0;
      for (const c of lane) {
        const there = c.readsPast ? placed.current : placed.older;
        const side: Side = {
          builder: async (task) => (await copies.prepare(task, { origin })).dir,
          startFrom: async (task, builder, headSha, previousHead) =>
            (
              await copies.prepare(task, undefined, undefined, {
                task: builder,
                headSha,
                ...(previousHead ? { previousHead } : {}),
              })
            ).dir,
          read: (record) => there.status(record.id),
          record: (task, builder, kind, headSha) => {
            const record = recordOf(task, builder, kind, headSha, { deviceId: THERE });
            records.set(task, record);
            return record;
          },
          own: (record, work) =>
            reviewOwnWork(record, work, {
              unpushed: (taskId, pushed) => there.unpushedThere(taskId, pushed),
            }),
        };
        await checkCase(c, `t${index}-${++n}`, side);
      }
    });
  });
});

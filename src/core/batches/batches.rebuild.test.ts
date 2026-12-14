import { type BatchChange, type BatchRecord, EMPTY_BATCH_RECORD } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { describe, expect, it } from "vitest";
import {
  EVERY_WAY,
  failed,
  passed,
  REPO,
  type StandInPull,
  setup,
} from "../../../tests/helpers/batchesHarness";
import { BATCH_WORDS } from "./batches";
import { type Combined, LEFT_OUT_WORDS } from "./combine";
import { combined, enqueue } from "./line";
import { BatchRebuilds } from "./rebuild";

// Intent: INF-6147's accepted plan, piece 1, from the captain's ask that batches stop paying
// again and again to bring a large change up to date that never gets in: a change that
// clashes with the open batch has its crewmate told at once, with the batch's version, and
// the version rebuilt on it waits right behind that batch and goes first in the next one.
// The project and its host are `batchesHarness.ts`.

const PARSER: BatchChange = {
  taskId: "t-parser",
  branch: "fm/task-parser",
  head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
  title: "fix(parser): read dates with a time zone",
  body: "- Dates with a time zone are read as written.",
  at: 1_000,
};
const EXPORT: BatchChange = {
  taskId: "t-export",
  branch: "fm/task-export",
  head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  title: "feat(export): add a CSV export",
  body: "- A report exports as CSV.",
  at: 2_000,
};
const LEGEND: BatchChange = {
  taskId: "t-legend",
  branch: "fm/task-legend",
  head: "0f9e8d7c6b5a49382716f5e4d3c2b1a009182736",
  title: "fix(chart): keep the legend inside the chart",
  body: "- The legend no longer overlaps the bars.",
  at: 3_000,
};

/** A repair's own change, built on the held batch's version. */
const FIX: BatchChange = {
  taskId: "t-fix",
  branch: "fm/task-fix",
  head: "3c2b1a0918f7e6d5c4b3a2918070f6e5d4c3b2a1",
  title: "fix(export): read dates through the parser's new form",
  body: "- The export reads dates as the parser now writes them.",
  at: 7_000,
};
const AXIS: BatchChange = {
  taskId: "t-axis",
  branch: "fm/task-axis",
  head: "7e6d5c4b3a2918070f6e5d4c3b2a190817263544",
  title: "fix(chart): label the time axis in local time",
  body: "- The time axis reads in the viewer's own time.",
  at: 4_000,
};

describe("a change that clashes with the open batch", () => {
  it("tells a change left out for a clash with the open batch to rebuild on its version once, then carries the rebuilt version first in the next batch", async () => {
    const home = setup(EVERY_WAY, { rebuilding: true });
    home.clashing.set("t-export", "t-parser");
    home.approve(PARSER);
    home.approve(EXPORT);
    await home.pass();
    const reason = LEFT_OUT_WORDS.ahead(PARSER.title);
    const open = home.open();
    expect(home.members()).toEqual(["t-parser"]);
    expect(home.place(EXPORT)).toEqual({
      state: "left-out",
      reason,
      ahead: "t-parser",
      rebuild: { head: open.head, branch: open.branch },
    });
    expect(home.heard.rebuilds).toEqual([
      { taskId: "t-export", head: EXPORT.head, on: open.head, reason },
    ]);
    expect(home.heard.taskNotes).toEqual([
      { taskId: "t-export", text: BATCH_WORDS.rebuild(reason, open.head) },
    ]);
    expect(home.heard.settled).toEqual([["t-export"]]);
    await home.pass();
    expect(home.heard.rebuilds).toHaveLength(1);

    // Approved before the rebuilt version, a later change still goes behind it.
    home.approve(LEGEND);
    home.clashing.delete("t-export");
    const rebuilt = {
      ...EXPORT,
      head: "c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7",
      at: 6_000,
    };
    home.builtOn.set(rebuilt.head, open.head);
    await home.approve(rebuilt);
    await home.pass();
    expect(home.place(rebuilt)).toEqual({ state: "waiting", place: "line" });
    expect(home.record().line.map((entry) => entry.taskId)).toEqual(["t-legend", "t-export"]);

    // The batch merges: the next batch carries the rebuilt version first, and its crewmate
    // hears no clash note on top of what it was told.
    home.host.report([passed("build")]);
    home.host.ready("clean");
    await home.pass();
    expect(home.host.merges.map((merge) => merge.number)).toEqual([31]);
    expect(home.members()).toEqual(["t-export", "t-legend"]);
    expect(home.heard.taskNotes).toHaveLength(1);
    expect(home.heard.rebuilds).toHaveLength(1);
  });

  // INF-7706's approved plan, piece A (INF-6854), replaying INF-7360's 1:25 PM rebuild: a part
  // built on another part's version, left out for a clash and rebuilt on the open batch, which
  // carries that other part, is marked as built on that batch and keeps its place in line.
  it("marks a part built on another part as rebuilt on the open batch that carries that part, and keeps it in line", async () => {
    const home = setup(EVERY_WAY, { rebuilding: true });
    const part = { ...LEGEND, after: PARSER.taskId, base: PARSER.branch };
    home.clashing.set("t-legend", "t-axis");
    home.approve(PARSER);
    home.approve(part);
    home.approve({ ...AXIS, at: 2_500 });
    await home.pass();
    const open = home.open();
    expect(home.members()).toEqual(["t-parser", "t-axis"]);
    expect(home.heard.rebuilds).toEqual([
      {
        taskId: "t-legend",
        head: part.head,
        on: open.head,
        reason: LEFT_OUT_WORDS.ahead(AXIS.title),
      },
    ]);

    const rebuilt = {
      ...part,
      head: "e7f8091a2b3c4d5e6f708192a3b4c5d6e7f80912",
      at: 9_000,
    };
    home.clashing.delete("t-legend");
    home.builtOn.set(rebuilt.head, open.head);
    await home.approve(rebuilt);
    await home.pass();
    expect(home.record().line).toEqual([
      {
        ...rebuilt,
        onBatch: {
          head: open.head,
          members: [
            { taskId: "t-parser", head: PARSER.head },
            { taskId: "t-axis", head: AXIS.head },
          ],
        },
      },
    ]);
    expect(home.place(rebuilt)).toEqual({ state: "waiting", place: "line" });
  });

  it("tries each change waiting in line against the open batch once, and tells only one that no longer combines with it", async () => {
    const home = setup(EVERY_WAY, { rebuilding: true });
    home.approve(PARSER);
    await home.pass();
    const open = home.open();
    home.clashingOpen.add(LEGEND.head);
    home.approve(EXPORT);
    home.approve(LEGEND);
    await home.pass();
    await home.pass();
    expect(home.heard.tried).toEqual([
      { head: EXPORT.head, batch: open.head },
      { head: LEGEND.head, batch: open.head },
    ]);
    expect(home.heard.rebuilds).toEqual([
      {
        taskId: "t-legend",
        head: LEGEND.head,
        on: open.head,
        reason: LEFT_OUT_WORDS.clashesBatch,
      },
    ]);
    expect(home.heard.taskNotes).toEqual([
      {
        taskId: "t-legend",
        text: BATCH_WORDS.rebuild(LEFT_OUT_WORDS.clashesBatch, open.head),
      },
    ]);
    // It keeps its place in line: the next batch's combine judges the version it has then.
    expect(home.place(LEGEND)).toEqual({ state: "waiting", place: "line" });
  });
  // The independent review's findings on this change: a version rebuilt on a batch hears
  // again when a change that batch carried leaves it, and a told change's merge reads its
  // place again whenever that batch ends, merged or not.
  it("tells a rebuilt version once to rebuild again when a change its batch version carried leaves the batch and its own difference clashes", async () => {
    const home = setup(EVERY_WAY, { rebuilding: true });
    home.approve(PARSER);
    home.approve(EXPORT);
    await home.pass();
    const first = home.open();
    // Built on the batch's version, whatever repair was declared: git's history says so.
    home.builtOn.set(LEGEND.head, first.head);
    await home.approve(LEGEND);
    await home.pass();
    expect(home.record().line.map((entry) => entry.onBatch?.head)).toEqual([first.head]);
    expect(home.heard.rebuilds).toEqual([]);

    home.clashingOpen.add(LEGEND.head);
    home.approvals.delete("t-export");
    await home.batches.withdraw(REPO, "t-export");
    await home.pass();
    await home.pass();
    const now = home.open();
    expect(home.members()).toEqual(["t-parser"]);
    const reason = LEFT_OUT_WORDS.batchChanged(first.head);
    expect(home.heard.rebuilds).toEqual([
      { taskId: "t-legend", head: LEGEND.head, on: now.head, reason },
    ]);
    expect(home.heard.taskNotes).toEqual([
      { taskId: "t-legend", text: BATCH_WORDS.rebuild(reason, now.head) },
    ]);
  });

  // Intent: INF-10199's fix 1, which the captain picked: a rebuilt change whose own difference
  // still combines with the open batch after a change it was built on left stays in line, and
  // its crewmate hears nothing.
  it("tells a rebuilt version nothing when a change its batch version carried leaves the batch and its own difference still combines", async () => {
    const home = setup(EVERY_WAY, { rebuilding: true });
    home.approve(PARSER);
    home.approve(EXPORT);
    await home.pass();
    const first = home.open();
    home.builtOn.set(LEGEND.head, first.head);
    await home.approve(LEGEND);
    await home.pass();

    home.approvals.delete("t-export");
    await home.batches.withdraw(REPO, "t-export");
    await home.pass();
    await home.pass();
    const now = home.open();
    expect(home.members()).toEqual(["t-parser"]);
    expect(home.heard.tried).toContainEqual({ head: LEGEND.head, batch: now.head });
    expect(home.heard.rebuilds).toEqual([]);
    expect(home.heard.taskNotes).toEqual([]);
    expect(home.place(LEGEND)).toEqual({ state: "waiting", place: "line" });
  });

  it("reads a told change's place again when its batch is closed unmerged", async () => {
    const home = setup(EVERY_WAY, { rebuilding: true });
    home.clashing.set("t-export", "t-parser");
    home.approve(PARSER);
    home.approve(EXPORT);
    await home.pass();
    expect(home.heard.settled).toEqual([["t-export"]]);
    (home.host.pulls.get(31) as StandInPull).state = "closed";
    await home.pass();
    expect(home.heard.settled[1]).toEqual(["t-export"]);
    expect(home.place(EXPORT)).toMatchObject({ state: "left-out" });
    expect(home.place(EXPORT)).not.toHaveProperty("rebuild");
  });
  // INF-7706's approved plan, piece A (INF-6854), which replaces the captain's earlier answer
  // that a standing rebuild asks for nothing more: once the batch merges while the change still
  // sits at the version it was told to rebuild, its crewmate is told to bring it up to date with
  // the default branch, the ask stops standing so that version goes in line again, and a
  // version rebuilt on the merged batch still goes first in the next batch.
  // Intent: INF-10875's fix B, which the captain started: a rebuild instruction stays in place
  // until the rebuilt version comes back, even once the batch it named merged; only a version no
  // approval covers any more is told to bring it up to date with the default branch.
  it("keeps the instruction of an approved change still at its version when the batch it was told to rebuild on merges, and carries the version rebuilt on that batch first", async () => {
    const home = setup(EVERY_WAY, { rebuilding: true });
    home.approve(PARSER);
    await home.pass();
    const open = home.open();
    home.clashingOpen.add(LEGEND.head);
    home.approve(LEGEND);
    await home.pass();
    const toldOnBatch = {
      taskId: "t-legend",
      head: LEGEND.head,
      on: open.head,
      reason: LEFT_OUT_WORDS.clashesBatch,
    };
    expect(home.heard.rebuilds).toEqual([toldOnBatch]);

    // As git would read it, the clashing version no longer combines with the merged batch.
    home.conflicting.add("t-legend");
    home.host.report([passed("build")]);
    home.host.ready("clean");
    await home.pass();
    expect(home.host.merges.map((merge) => merge.number)).toEqual([31]);
    // The parser's task closes once its work merged; the instruction still names its version.
    home.closedTasks.add("t-parser");
    await home.pass();
    await home.pass();
    expect(home.heard.rebuilds).toEqual([toldOnBatch]);
    expect(home.place(LEGEND)).toMatchObject({
      state: "left-out",
      reason: LEFT_OUT_WORDS.batchMerged(open.head),
      rebuild: { head: open.head },
    });

    // The version rebuilt on the merged batch, as the one instruction said, goes first.
    home.approve(AXIS);
    const rebuilt = {
      ...LEGEND,
      head: "d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708",
      at: 9_000,
    };
    home.conflicting.delete("t-legend");
    home.builtOn.set(rebuilt.head, open.head);
    await home.approve(rebuilt);
    await home.pass();
    expect(home.members()).toEqual(["t-legend", "t-axis"]);
    expect(home.open().members[0]?.onBatch).toEqual({
      head: open.head,
      members: [{ taskId: "t-parser", head: PARSER.head }],
    });
    expect(home.record().line).toEqual([]);
    expect(home.heard.rebuilds).toEqual([toldOnBatch]);
  });

  it("tells a told left-out change to bring it up to date with the default branch once that batch merged and its approval ended, and only once", async () => {
    const home = setup(EVERY_WAY, { rebuilding: true });
    home.clashing.set("t-export", "t-parser");
    home.approve(PARSER);
    home.approve(EXPORT);
    await home.pass();
    const open = home.open();
    home.host.report([passed("build")]);
    home.host.ready("clean");
    await home.pass();
    expect(home.host.merges.map((merge) => merge.number)).toEqual([31]);
    // While the captain's approval covers it, its one instruction stays (INF-10875's fix B).
    expect(home.heard.rebuilds).toHaveLength(1);
    expect(home.place(EXPORT)).toMatchObject({ state: "left-out", rebuild: { head: open.head } });
    home.approvals.delete("t-export");
    await home.pass();
    const main = home.host.branches.get("main") as string;
    expect(home.heard.rebuilds.at(-1)).toEqual({
      taskId: "t-export",
      head: EXPORT.head,
      on: main,
      reason: LEFT_OUT_WORDS.rebuildOverdue(open.head),
    });
    expect(home.heard.settled.slice(0, 2)).toEqual([["t-export"], ["t-parser"]]);
    expect(home.heard.settled.slice(2)).toContainEqual(["t-export"]);
    // Its merge no longer reads it as waiting for a version rebuilt on the merged batch.
    expect(home.place(EXPORT)).toMatchObject({ state: "left-out" });
    expect(home.place(EXPORT)).not.toHaveProperty("rebuild");
    await home.pass();
    expect(home.heard.rebuilds).toHaveLength(2);

    // The review's findings: a later batch its version still clashes with, formed in the same
    // pass, sends no second target beside bringing it up to date with the default branch, and
    // one that merges without it, its version unchanged, is no batch it was told to rebuild on.
    home.conflicting.add("t-export");
    home.clashingOpen.add(EXPORT.head);
    // Its crewmate's wake runs its merge again, which puts the same version back in line.
    home.approve(EXPORT);
    home.approve(LEGEND);
    await home.pass();
    expect(home.members()).toEqual(["t-legend"]);
    await home.pass();
    expect(home.heard.rebuilds).toHaveLength(2);
    expect(home.place(EXPORT)).not.toHaveProperty("rebuild");
    home.host.report([passed("build")]);
    home.host.ready("clean");
    await home.pass();
    expect(home.host.merges.map((merge) => merge.number)).toEqual([31, 32]);
    await home.pass();
    expect(home.heard.rebuilds).toHaveLength(2);
    expect(home.place(EXPORT)).not.toHaveProperty("rebuild");
  });
  it("tells a new version that clashes with the batch formed after that tell to rebuild on it", async () => {
    const home = setup(EVERY_WAY, { rebuilding: true });
    home.clashing.set("t-export", "t-parser");
    home.approve(PARSER);
    home.approve(EXPORT);
    await home.pass();
    home.host.report([passed("build")]);
    home.host.ready("clean");
    await home.pass();
    // Its approval ends, so it is told to bring the version up to date with the default branch.
    home.approvals.delete("t-export");
    await home.pass();
    expect(home.heard.rebuilds).toHaveLength(2);
    home.conflicting.add("t-export");
    home.clashingOpen.add(EXPORT.head);
    home.approve(EXPORT);
    home.approve(LEGEND);
    await home.pass();
    await home.pass();
    expect(home.members()).toEqual(["t-legend"]);
    expect(home.heard.rebuilds).toHaveLength(2);

    const newer = { ...EXPORT, head: "b7c8d9e0f1a2b3c4d5e6f708192a3b4c5d6e7f80", at: 9_000 };
    home.clashingOpen.add(newer.head);
    home.approve(newer);
    await home.pass();
    expect(home.heard.rebuilds.slice(2)).toEqual([
      {
        taskId: "t-export",
        head: newer.head,
        on: home.open().head,
        reason: LEFT_OUT_WORDS.clashesBatch,
      },
    ]);
  });

  // The independent review's finding: a held batch's fix approved before it is declared, built
  // on the held version, is carried as the fix from that version, never as a change rebuilt
  // on the batch, so a change sent back beside it stays out and no rebuild is asked.
  it("carries a fix approved before its declaration from the held version, beside a change sent back", async () => {
    const home = setup(EVERY_WAY, { rebuilding: true });
    home.approve(PARSER);
    home.approve(EXPORT);
    await home.pass();
    home.host.report([passed("build"), failed("unit-tests")]);
    await home.pass();
    const held = home.open();
    expect(held.hold).toBeDefined();
    home.builtOn.set(FIX.head, held.head);
    await home.approve(FIX);
    await home.pass();
    expect(home.record().line.map((entry) => entry.onBatch)).toEqual([undefined]);

    expect(
      await home.batches.answer(
        REPO,
        {
          action: "send-back",
          head: held.head,
          changes: [
            {
              taskId: "t-export",
              reason: "its export test fails on the batch's version",
            },
          ],
        },
        FIX.taskId,
      ),
    ).toBeUndefined();
    await home.pass();
    expect(home.members()).toEqual(["t-parser", "t-fix"]);
    expect(home.open().hold).toBeUndefined();
    expect(home.record().repairSet?.fixes).toEqual([
      expect.objectContaining({ taskId: FIX.taskId, base: held.head }),
    ]);
    expect(home.heard.rebuilds).toEqual([]);
  });
});

describe("a change rebuilt while it waits", () => {
  // Intent: INF-7484's approved plan, from the captain's ask to use the time approved changes
  // wait for a batch to resolve their clashes: a version rebuilt on any version its crewmate
  // was told goes right behind that version's changes, and one rebuilt on a practice version
  // stands while the changes it carries stand in the open batch or still wait ahead in line.
  it("reads a version rebuilt on an earlier version its crewmate was told, after a newer tell, as built on that earlier version", async () => {
    const home = setup(EVERY_WAY, { rebuilding: true });
    home.approve(PARSER);
    home.approve(EXPORT);
    await home.pass();
    const first = home.open();
    home.clashingOpen.add(LEGEND.head);
    home.approve(LEGEND);
    await home.pass();
    home.approvals.delete("t-export");
    await home.batches.withdraw(REPO, "t-export");
    await home.pass();
    await home.pass();
    const now = home.open();
    expect(home.heard.rebuilds.map((told) => told.on)).toEqual([first.head, now.head]);

    // The crewmate rebuilt on the first version before the newer tell reached it.
    const rebuilt = {
      ...LEGEND,
      head: "e6f708192a3b4c5d6e7f8091a2b3c4d5e6f70819",
      at: 8_000,
    };
    home.builtOn.set(rebuilt.head, first.head);
    await home.approve(rebuilt);
    await home.pass();
    expect(home.record().line.find((entry) => entry.taskId === "t-legend")?.onBatch).toEqual({
      head: first.head,
      members: [
        { taskId: PARSER.taskId, head: PARSER.head },
        { taskId: EXPORT.taskId, head: EXPORT.head },
      ],
    });
  });

  /** PARSER open in a batch, with `line` waiting behind it. */
  function rebuildsOver(
    line: BatchChange[],
    clashing: string[] = [],
    /** When the project's batches last took a generated commit. */
    regenerated?: number,
    practice = false,
    /** The record's earlier rebuild instructions. */
    earlier?: BatchRecord["rebuilds"],
  ) {
    const pushed = combined(
      enqueue(EMPTY_BATCH_RECORD, PARSER),
      {
        base: "9d1c7e2a4b6f8091a3c5e7d9f1b3a5c7e9d1f3b5",
        head: "1".repeat(40),
        members: [{ ...PARSER, commit: "1".repeat(40) }],
        leftOut: [],
      } satisfies Combined,
      { branch: "infinitary-batch/31", at: 5_000 },
    );
    let record: BatchRecord = {
      ...line.reduce(enqueue, pushed),
      ...(regenerated !== undefined ? { regenerated } : {}),
      ...(earlier ? { rebuilds: earlier } : {}),
    };
    const told: { taskId: string; reason: string }[] = [];
    const tried: { head: string; batch: string; onBatch?: string }[] = [];
    const regenerates: (boolean | undefined)[] = [];
    const rebuilds = new BatchRebuilds({
      options: {
        now: () => 9_000,
        ...(practice ? { practice } : {}),
        settle: () => {},
        taskNote: () => {},
        rebuild: ({ change, reason }) => told.push({ taskId: change.taskId, reason }),
        clashes: async (input) => {
          tried.push({ head: input.head, batch: input.batch, onBatch: input.onBatch });
          regenerates.push(input.regenerates);
          return clashing.includes(input.head);
        },
      },
      record: () => record,
      save: (_id, next) => {
        record = next;
        return next;
      },
      stillAt: () => true,
    });
    return { told, tried, regenerates, tryLine: () => rebuilds.tryLine({ id: REPO } as RepoView) };
  }
  const PRACTICE = "8".repeat(40);
  const rebuiltOnPractice = {
    ...LEGEND,
    head: "f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a",
    onBatch: {
      head: PRACTICE,
      members: [
        { taskId: PARSER.taskId, head: PARSER.head },
        { taskId: EXPORT.taskId, head: EXPORT.head },
      ],
    },
  };

  it("tells a version rebuilt on a practice version nothing while the change it carries still waits ahead in line, and tells it once that change is gone and its own difference clashes", async () => {
    const waiting = rebuildsOver([EXPORT, rebuiltOnPractice], [rebuiltOnPractice.head]);
    await waiting.tryLine();
    expect(waiting.told).toEqual([]);
    expect(waiting.tried.filter((t) => t.head === rebuiltOnPractice.head)).toEqual([]);

    const gone = rebuildsOver([rebuiltOnPractice], [rebuiltOnPractice.head]);
    await gone.tryLine();
    expect(gone.tried).toEqual([
      { head: rebuiltOnPractice.head, batch: "1".repeat(40), onBatch: PRACTICE },
    ]);
    expect(gone.told).toEqual([
      { taskId: LEGEND.taskId, reason: LEFT_OUT_WORDS.batchChanged(PRACTICE) },
    ]);
  });

  // Intent: INF-10344: while practice runs, a version rebuilt on a practice version that carries a
  // change still waiting in line is practice's to judge behind that change, even once another
  // change it carries left the open batch; the open batch's recheck alone would name a version
  // without the change ahead, which the next practice rejects at once.
  it("leaves a version rebuilt on a practice version to practice while a change it carries still waits in line, and tells it as before without practice or once none waits", async () => {
    const behindAxis = {
      ...rebuiltOnPractice,
      onBatch: {
        head: PRACTICE,
        members: [...rebuiltOnPractice.onBatch.members, { taskId: AXIS.taskId, head: AXIS.head }],
      },
    };
    const reason = LEFT_OUT_WORDS.batchChanged(PRACTICE);

    const practiced = rebuildsOver([AXIS, behindAxis], [behindAxis.head], undefined, true);
    await practiced.tryLine();
    expect(practiced.tried.filter((t) => t.head === behindAxis.head)).toEqual([]);
    expect(practiced.told).toEqual([]);

    const unpracticed = rebuildsOver([AXIS, behindAxis], [behindAxis.head]);
    await unpracticed.tryLine();
    expect(unpracticed.told).toEqual([{ taskId: LEGEND.taskId, reason }]);

    const noneWaits = rebuildsOver([behindAxis], [behindAxis.head], undefined, true);
    await noneWaits.tryLine();
    expect(noneWaits.told).toEqual([{ taskId: LEGEND.taskId, reason }]);
  });

  // Intent: INF-10875's approved fix A: a stacked pull request whose base merged is practiced as
  // an ordinary change, so once told and rebuilt behind a change still waiting in line it is
  // practice's to judge, as INF-10344 leaves an ordinary rebuilt change.
  it("leaves a told stacked change rebuilt on a practice version to practice while a change it carries still waits in line", async () => {
    const stacked = {
      ...rebuiltOnPractice,
      base: "fm/task-base",
      onBatch: {
        head: PRACTICE,
        members: [...rebuiltOnPractice.onBatch.members, { taskId: AXIS.taskId, head: AXIS.head }],
      },
    };
    const told = {
      taskId: LEGEND.taskId,
      head: LEGEND.head,
      on: PRACTICE,
      branch: "refs/infinitary/practice/0a1b2c3d",
      members: stacked.onBatch.members,
      at: 6_000,
      practice: true as const,
    };
    const practiced = rebuildsOver([AXIS, stacked], [stacked.head], undefined, true, [told]);
    await practiced.tryLine();
    expect(practiced.tried.filter((t) => t.head === stacked.head)).toEqual([]);
    expect(practiced.told).toEqual([]);
  });

  // Intent: INF-10199's fix 1, which the captain picked: a rebuilt change is woken to rebuild
  // again only when its own difference clashes with the open batch's new version.
  it("tells a version rebuilt on a practice version nothing once the change it carries is gone while its own difference still combines with the open batch", async () => {
    const gone = rebuildsOver([rebuiltOnPractice]);
    await gone.tryLine();
    await gone.tryLine();
    expect(gone.tried).toEqual([
      { head: rebuiltOnPractice.head, batch: "1".repeat(40), onBatch: PRACTICE },
    ]);
    expect(gone.told).toEqual([]);
  });

  // Intent: INF-10669's approved plan, from the captain's pick "a clash only in files a project
  // marks generated no longer leaves a change out": a version rebuilt on a batch is tried
  // against the open batch as the combine reads it, settling a generated-only clash once the
  // project's batches regenerate (combine.generated.test.ts owns what that settles).
  it.each([
    [9_000, true],
    [undefined, undefined],
  ] as const)(
    "tries a rebuilt version's own difference against the open batch, with the batches last regenerating at %s, settling generated clashes: %s",
    async (regenerated, settles) => {
      const gone = rebuildsOver([rebuiltOnPractice], [], regenerated);
      await gone.tryLine();
      expect(gone.tried).toEqual([
        { head: rebuiltOnPractice.head, batch: "1".repeat(40), onBatch: PRACTICE },
      ]);
      expect(gone.regenerates).toEqual([settles]);
    },
  );
});

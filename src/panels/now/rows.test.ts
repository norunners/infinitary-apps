import type { PanelProject, PanelTaskBoard, PanelTaskRow } from "@infinitary/contracts";
import { describe, expect, it } from "vitest";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { RECORD_NEXT_LABELS } from "../../shared/recordBar";
import { taskMovesOf } from "../../shared/taskMoves";
import {
  earlierRowsOf,
  foldedRowsOf,
  foldRows,
  gatheredGroupBarOf,
  gatheredNavGroupsOf,
  groupingOf,
  hasSingleRegisteredRepoProject,
  isPinned,
  leftOutDone,
  NO_TAG,
  type NowRow,
  newestListedWrite,
  newFilingCount,
  onRail,
  openPriorityGroupsOf,
  openTagGroupsOf,
  type PanelGroup,
  partsBarOf,
  partsCountOf,
  priorityGroupsOf,
  projectChipsOf,
  projectNameOf,
  rowStartOf,
  rowsOf,
  rowTrailing,
  summaryOf,
  tagChipsOf,
  tagGroupsOf,
  wordOf,
} from "./rows";

/**
 * What the Tasks panel lists and how each row reads (./rows.ts), driven
 * through the functions the panel renders from, on the board a panel
 * reads. The panel's DOM - the key before the title, the project name at
 * the right, the open row - is read off the real frame by
 * tests/e2e/now-panel.spec.ts.
 */

function task(overrides: Partial<PanelTaskRow> = {}): PanelTaskRow {
  return {
    id: "t1",
    key: "FI3-12",
    projectId: "proj-r1",
    parentId: null,
    kind: "work",
    title: "Ship the row chrome",
    goal: null,
    priority: 2,
    status: "active",
    activity: "idle",
    closedReason: null,
    startPolicy: "when-ready",
    flags: { blocked: false, held: false, needsYou: false, ready: true },
    blockedBy: [],
    children: { total: 0, closed: 0 },
    assignee: null,
    model: null,
    repo: null,
    outcomeSummary: null,
    waitingCardId: null,
    createdAt: 0,
    updatedAt: 1,
    startedAt: null,
    closedAt: null,
    ...overrides,
  };
}

function project(overrides: Partial<PanelProject> = {}): PanelProject {
  return {
    id: "proj-r1",
    key: "FI3",
    name: "firstmate-3000",
    repo: { name: "firstmate-3000" },
    archived: false,
    counts: { needsYou: 0, waitingOnYou: 0, open: 0, active: 1, doneRecent: 0 },
    ...overrides,
  };
}

function board(overrides: Partial<PanelTaskBoard> = {}): PanelTaskBoard {
  return { seq: 1, at: 1, projects: [project()], tasks: [task()], ...overrides };
}

const scratch = project({
  id: "scratch",
  key: "SCR",
  name: "Scratch",
  repo: null,
  counts: { needsYou: 0, waitingOnYou: 0, open: 0, active: 1, doneRecent: 0 },
});

const noFilter = { query: "", projectId: null };

describe("the Tasks panel's rows", () => {
  it("counts one registered, non-archived repo project from the full board", () => {
    expect(hasSingleRegisteredRepoProject(board())).toBe(true);
    expect(hasSingleRegisteredRepoProject(board({ projects: [project(), scratch] }))).toBe(true);
    expect(
      hasSingleRegisteredRepoProject(
        board({ projects: [project(), project({ id: "proj-r2", archived: true })] }),
      ),
    ).toBe(true);
    expect(
      hasSingleRegisteredRepoProject(board({ projects: [project(), project({ id: "proj-r2" })] })),
    ).toBe(false);
    expect(hasSingleRegisteredRepoProject(board({ projects: [scratch] }))).toBe(false);
  });

  it("keeps a parent tree together under working when any child is working", () => {
    const parent = task({ id: "parent", key: "FI3-20", status: "open", activity: null });
    const child = task({
      id: "child",
      key: "FI3-21",
      parentId: "parent",
      status: "active",
      activity: "running",
    });
    const sibling = task({
      id: "sibling",
      key: "FI3-22",
      parentId: "parent",
      status: "open",
      activity: null,
    });
    const rows = rowsOf(board({ tasks: [parent, child, sibling] }), noFilter);
    expect([...rows.keys()]).toEqual(["working"]);
    expect(rows.get("working")?.map((row) => [row.task.key, row.depth])).toEqual([
      ["FI3-20", 0],
      ["FI3-21", 1],
      ["FI3-22", 1],
    ]);
  });

  it("sorts by priority then age, and lists done work newest first", () => {
    const rows = rowsOf(
      board({
        tasks: [
          task({ id: "a", key: "FI3-1", priority: 2, createdAt: 5 }),
          task({ id: "b", key: "FI3-2", priority: 1, createdAt: 9 }),
          task({ id: "c", key: "FI3-3", priority: 2, createdAt: 1 }),
          task({ id: "d", key: "FI3-4", status: "done", activity: null, closedAt: 10 }),
          task({ id: "e", key: "FI3-5", status: "done", activity: null, closedAt: 20 }),
          // Closed chit-chat never lists.
          task({ id: "f", key: "FI3-6", kind: "question", status: "done", activity: null }),
        ],
      }),
      noFilter,
    );
    expect(rows.get("working")?.map((row) => row.task.key)).toEqual(["FI3-2", "FI3-3", "FI3-1"]);
    expect(rows.get("landed")?.map((row) => row.task.key)).toEqual(["FI3-5", "FI3-4"]);
    expect([...rows.keys()].sort()).toEqual(["landed", "working"]);
  });

  it("splits open work into queued and backlog by its start policy, blocked or held included", () => {
    const open = { status: "open" as const, activity: null };
    const rows = rowsOf(
      board({
        tasks: [
          task({ ...open, id: "q", key: "FI3-30" }),
          task({ ...open, id: "qb", key: "FI3-31", flags: { ...task().flags, blocked: true } }),
          task({ ...open, id: "qh", key: "FI3-32", flags: { ...task().flags, held: true } }),
          task({ ...open, id: "b", key: "FI3-33", startPolicy: "on-request" }),
          task({
            ...open,
            id: "bb",
            key: "FI3-34",
            startPolicy: "on-request",
            flags: { ...task().flags, blocked: true },
          }),
        ],
      }),
      noFilter,
    );
    expect(rows.get("queued")?.map((row) => row.task.key)).toEqual(["FI3-30", "FI3-31", "FI3-32"]);
    expect(rows.get("backlog")?.map((row) => row.task.key)).toEqual(["FI3-33", "FI3-34"]);
  });

  it("filters by key or title and by project, and offers chips only for two projects with rows", () => {
    const current = board({
      projects: [project(), scratch],
      tasks: [task(), task({ id: "t2", key: "SCR-4", projectId: "scratch", title: "A note" })],
    });
    const keys = (filter: { query: string; projectId: string | null }) =>
      [...rowsOf(current, filter).values()].flat().map((row) => row.task.key);
    expect(keys(noFilter)).toEqual(["FI3-12", "SCR-4"]);
    expect(keys({ query: "scr-", projectId: null })).toEqual(["SCR-4"]);
    expect(keys({ query: "row chrome", projectId: null })).toEqual(["FI3-12"]);
    expect(keys({ query: "", projectId: "scratch" })).toEqual(["SCR-4"]);
    expect(projectChipsOf(current)).toEqual([
      { id: null, key: "All projects" },
      { id: "proj-r1", key: "FI3" },
      { id: "scratch", key: "SCR" },
    ]);
    expect(projectChipsOf(board({ projects: [project(), scratch] }))).toEqual([]);
  });

  // Issue #617 (INF-9631): removed/archived projects never get a filter chip,
  // while their closed tasks stay listed under All projects with their keys intact.
  it("skips archived projects in projectChipsOf while keeping their closed tasks under All projects", () => {
    const led = project({ id: "proj-led", key: "LED", name: "ledger-app" });
    const web = project({ id: "proj-web", key: "WEB", name: "website" });
    const leo = project({ id: "proj-leo", key: "LEO", name: "ledger-old", archived: true });
    const ledTask = task({ id: "t-led", key: "LED-1", projectId: led.id });
    const webTask = task({ id: "t-web", key: "WEB-1", projectId: web.id });
    const leoDone = task({
      id: "t-leo",
      key: "LEO-4",
      projectId: leo.id,
      status: "done",
      activity: null,
      closedAt: 10,
    });
    const leoPinned = task({
      id: "t-leo-pin",
      key: "LEO-5",
      projectId: leo.id,
      status: "done",
      activity: null,
      closedAt: 5,
      pinnedAt: 20,
    });

    const singleActive = board({ projects: [led, leo], tasks: [ledTask, leoDone, leoPinned] });
    expect(projectChipsOf(singleActive)).toEqual([]);
    const singleRows = rowsOf(singleActive, noFilter);
    expect(singleRows.get("landed")?.map((row) => row.task.key)).toEqual(["LEO-4"]);
    expect(singleRows.get("pinned")?.map((row) => row.task.key)).toEqual(["LEO-5"]);

    const twoActive = board({ projects: [led, web, leo], tasks: [ledTask, webTask, leoDone] });
    expect(projectChipsOf(twoActive)).toEqual([
      { id: null, key: "All projects" },
      { id: led.id, key: "LED" },
      { id: web.id, key: "WEB" },
    ]);
    expect(
      rowsOf(twoActive, noFilter)
        .get("landed")
        ?.map((row) => row.task.key),
    ).toEqual(["LEO-4"]);
  });

  // Bounded formal check (#617): across all 1,000 boards of 3 projects
  // (active/archived × 5 task states), archived projects never get a chip and
  // their closed/pinned tasks stay listed under All projects with keys intact.
  it("never emits a chip for an archived project across all 3-project board combinations", () => {
    const specs = [
      { id: "p0", key: "ALP", name: "alpha" },
      { id: "p1", key: "BET", name: "beta" },
      { id: "p2", key: "GAM", name: "gamma" },
    ] as const;
    const states = ["none", "working", "done", "dropped", "pinned-done"] as const;
    for (let mask = 0; mask < 8; mask += 1) {
      const projects = specs.map((spec, index) =>
        project({ ...spec, archived: Boolean(mask & (1 << index)) }),
      );
      for (const s0 of states) {
        for (const s1 of states) {
          for (const s2 of states) {
            const chosen = [s0, s1, s2];
            const tasks: PanelTaskRow[] = [];
            const expectedChipIds: string[] = [];
            const expectedDoneKeys: string[] = [];
            const expectedPinnedKeys: string[] = [];
            chosen.forEach((state, index) => {
              const proj = projects[index] as PanelProject;
              if (state === "none") return;
              const key = `${proj.key}-1`;
              if (state === "working") {
                tasks.push(task({ id: `t-${index}`, key, projectId: proj.id }));
                if (!proj.archived) expectedChipIds.push(proj.id);
              } else if (state === "done") {
                tasks.push(
                  task({
                    id: `t-${index}`,
                    key,
                    projectId: proj.id,
                    status: "done",
                    activity: null,
                    closedAt: 100 + index,
                  }),
                );
                expectedDoneKeys.push(key);
                if (!proj.archived) expectedChipIds.push(proj.id);
              } else if (state === "dropped") {
                tasks.push(
                  task({
                    id: `t-${index}`,
                    key,
                    projectId: proj.id,
                    status: "dropped",
                    activity: null,
                    closedAt: 100 + index,
                  }),
                );
              } else {
                tasks.push(
                  task({
                    id: `t-${index}`,
                    key,
                    projectId: proj.id,
                    status: "done",
                    activity: null,
                    closedAt: 1,
                    pinnedAt: 200 + index,
                  }),
                );
                expectedPinnedKeys.push(key);
                if (!proj.archived) expectedChipIds.push(proj.id);
              }
            });
            const current = board({ projects, tasks });
            const chips = projectChipsOf(current);
            const expectedIds = expectedChipIds.length >= 2 ? [null, ...expectedChipIds] : [];
            expect(chips.map((chip) => chip.id)).toEqual(expectedIds);
            const rows = rowsOf(current, noFilter);
            expect((rows.get("landed") ?? []).map((row) => row.task.key).sort()).toEqual(
              expectedDoneKeys.sort(),
            );
            expect((rows.get("pinned") ?? []).map((row) => row.task.key).sort()).toEqual(
              expectedPinnedKeys.sort(),
            );
          }
        }
      }
    }
  });

  it("finds a title with a curly apostrophe or quote from the plain one typed (FI3-930)", () => {
    const current = board({
      projects: [project()],
      tasks: [
        task({ title: "Keep the captain’s “Later” group" }),
        task({ id: "t2", key: "FI3-13", title: "Don't rename it" }),
      ],
    });
    const keys = (query: string) =>
      [...rowsOf(current, { query, projectId: null }).values()].flat().map((row) => row.task.key);
    expect(keys("captain's")).toEqual(["FI3-12"]);
    expect(keys('"later"')).toEqual(["FI3-12"]);
    expect(keys("don’t")).toEqual(["FI3-13"]);
  });

  it("reads the trailing chrome as the project's name, never the task key", () => {
    const current = board({ projects: [project(), scratch] });
    expect(projectNameOf(current, task())).toBe("firstmate-3000");
    expect(projectNameOf(current, task({ projectId: "scratch" }))).toBe("Scratch");
    expect(projectNameOf(current, task({ projectId: "gone" }))).toBe("");
  });

  // INF-8452's review: the captain's answer "Show it under Working, marked
  // first mate, Start off" names the row's mark as well as its group.
  it("marks a task assigned to the first mate, handed or not, with the words first mate", () => {
    const open = { status: "open" as const, activity: null };
    expect(wordOf(task({ ...open, firstmate: "handed" }))).toBe("first mate");
    expect(wordOf(task({ ...open, firstmate: "assigned" }))).toBe("first mate");
    expect(wordOf(task({ ...open }))).toBe("");
    expect(
      wordOf(task({ ...open, firstmate: "assigned", flags: { ...task().flags, blocked: true } })),
    ).toBe("blocked");
  });

  it("carries one dim word for an open row", () => {
    const open = { status: "open" as const, activity: null };
    expect(wordOf(task({ ...open, flags: { ...task().flags, blocked: true } }))).toBe("blocked");
    expect(wordOf(task({ ...open, flags: { ...task().flags, held: true } }))).toBe("held");
    expect(wordOf(task({ flags: { ...task().flags, blocked: true } }))).toBe("");
    // INF-676: the row shows no reason, so the checks watch carries its own word.
    const active = { status: "active" as const, activity: "idle" as const };
    expect(
      wordOf(
        task({
          ...active,
          workPosture: { state: "active", reason: "checks" },
        } as Partial<PanelTaskRow>),
      ),
    ).toBe("checks");
    expect(
      wordOf(
        task({
          ...active,
          workPosture: { state: "active", reason: "turn" },
        } as Partial<PanelTaskRow>),
      ),
    ).toBe("");
    // INF-38: a started crewmate idle on the tasks it waits on says so.
    expect(
      wordOf(
        task({
          ...active,
          blockedBy: ["FI3-12"],
          workPosture: { state: "idle", reason: "dependency" },
        } as Partial<PanelTaskRow>),
      ),
    ).toBe("waiting");
    const filed = task({
      ...open,
      foundOn: "FI3-12",
      filingNew: true,
    });
    expect(wordOf(filed)).toBe("found on FI3-12");
    expect(
      wordOf(task({ ...open, foundOn: "FI3-12", flags: { ...task().flags, blocked: true } })),
    ).toBe("blocked");
    expect(newFilingCount([{ task: filed, group: "backlog", depth: 0 }])).toBe(1);
    expect(
      newFilingCount([
        {
          task: task({ ...open, foundOn: "FI3-12", filingNew: false }),
          group: "backlog",
          depth: 0,
        },
      ]),
    ).toBe(0);
  });

  it("measures the lag from the newest listed write only", () => {
    expect(
      newestListedWrite(
        board({
          tasks: [
            task({ updatedAt: 5 }),
            task({ id: "q", kind: "question", status: "done", activity: null, updatedAt: 99 }),
          ],
        }),
      ),
    ).toBe(5);
  });
});

describe("the earlier group (FI3-579 piece 3)", () => {
  const old = task({
    id: "old",
    key: "FI3-81",
    status: "done",
    closedAt: 5,
    title: "Idle cleanup",
  });
  const dropped = task({
    id: "dropped",
    key: "FI3-80",
    status: "dropped",
    closedAt: 9,
    projectId: "proj-r2",
  });
  const listed = rowsOf(board({ tasks: [task({ id: "live", status: "active" })] }), noFilter);

  it("lists nothing without typed text, whatever the core found", () => {
    expect(earlierRowsOf([old, dropped], listed, noFilter)).toEqual([]);
    expect(earlierRowsOf([old, dropped], listed, { query: "  ", projectId: null })).toEqual([]);
  });

  it("lists what was found, newest closed first, under the earlier group", () => {
    const rows = earlierRowsOf([old, dropped], listed, { query: "fi3", projectId: null });
    expect(rows.map((row) => [row.task.id, row.group, row.depth])).toEqual([
      ["dropped", "earlier", 0],
      ["old", "earlier", 0],
    ]);
  });

  it("skips rows the panel already lists and honours the project chip", () => {
    const withOld = rowsOf(board({ tasks: [{ ...old, closedAt: Date.now() }] }), noFilter);
    expect(withOld.get("landed")?.map((row) => row.task.id)).toEqual(["old"]);
    expect(earlierRowsOf([old, dropped], withOld, { query: "x", projectId: null })).toHaveLength(1);
    expect(
      earlierRowsOf([old, dropped], listed, { query: "x", projectId: "proj-r2" }).map(
        (row) => row.task.id,
      ),
    ).toEqual(["dropped"]);
  });
});

/**
 * The captain's words (INF-3127): "when a task is pinned, it always show in a
 * "pinned" section in the tasks panel at the top, no matter what state it's
 * in"; and on the plan card, listed in Pinned alone. INF-11097's plan, the
 * captain's answer to question 2, ranks it "By priority, then the order you
 * pinned them", newest last.
 */
describe("the Pinned group (INF-3127)", () => {
  const working = task({ id: "w", key: "FI3-30", status: "active", priority: 1, pinnedAt: 30 });
  const backlog = task({
    id: "b",
    key: "FI3-31",
    status: "open",
    activity: null,
    startPolicy: "on-request",
    pinnedAt: 10,
  });
  // Closed long ago: the board lists it for its pin alone.
  const oldDone = task({
    id: "d",
    key: "FI3-32",
    status: "done",
    activity: null,
    closedAt: 1,
    title: "Retire the old page",
    pinnedAt: 20,
  });
  const unpinned = task({ id: "u", key: "FI3-33", status: "active" });

  it("lists every pinned task first and alone, by priority, then in the order it was pinned", () => {
    const rows = rowsOf(board({ tasks: [working, backlog, oldDone, unpinned] }), noFilter);
    expect([...rows.keys()][0]).toBe("pinned");
    // FI3-30 is high, pinned last; the two normal ones follow in the order pinned.
    expect(rows.get("pinned")?.map((row) => [row.task.key, row.group, row.depth])).toEqual([
      ["FI3-30", "pinned", 0],
      ["FI3-31", "pinned", 0],
      ["FI3-32", "pinned", 0],
    ]);
    // Each keeps where it would list unpinned, which its Start and wait line follow.
    expect(rows.get("pinned")?.map((row) => row.home)).toEqual(["working", "backlog", "landed"]);
    expect(rows.get("working")?.map((row) => row.task.key)).toEqual(["FI3-33"]);
    expect(rows.has("backlog")).toBe(false);
    expect(rows.has("landed")).toBe(false);
  });

  it("narrows by a search like any group, and lists none when nothing is pinned", () => {
    const rows = rowsOf(board({ tasks: [working, backlog, oldDone] }), {
      query: "retire",
      projectId: null,
    });
    expect(rows.get("pinned")?.map((row) => row.task.key)).toEqual(["FI3-32"]);
    expect(rowsOf(board({ tasks: [unpinned] }), noFilter).has("pinned")).toBe(false);
  });

  it("docks the panel and offers a project chip for a pinned task alone", () => {
    const elsewhere = { ...oldDone, projectId: "scratch" };
    const pinnedOnly = board({ projects: [project(), scratch], tasks: [unpinned, elsewhere] });
    expect(onRail(board({ tasks: [{ ...oldDone, kind: "operation" }] }))).toBe(true);
    expect(projectChipsOf(pinnedOnly).map((chip) => chip.key)).toContain("SCR");
  });
});

/**
 * The captain's words (INF-3512): "when pinning a parent task, i think all
 * child tasks should move with it into the pinned section (only at
 * presentation layer, child tasks aren't really "pinned" in their data)".
 * The board is the captain's own case: a working parent, pinned, whose
 * parts were listing at the top level of Working beside unrelated work.
 */
describe("a pinned task's parts in Pinned (INF-3512)", () => {
  const parent = task({
    id: "p",
    key: "FI3-1354",
    title: "Every window reaches its frame",
    createdAt: 10,
    pinnedAt: 500,
  });
  const devices = task({
    id: "c1",
    key: "FI3-1357",
    title: "Devices, phones and the home window",
    parentId: "p",
    activity: "running",
    createdAt: 11,
  });
  const home = task({
    id: "c2",
    key: "FI3-1359",
    title: "The home window becomes the frame",
    parentId: "p",
    createdAt: 12,
  });
  const beside = task({
    id: "c3",
    key: "FI3-1360",
    title: "Opening Infinitary beside a window",
    parentId: "p",
    priority: 1,
    createdAt: 13,
  });
  // A part of a part, and parts in other states: one not started, one done this week, one dropped.
  const deep = task({
    id: "g1",
    key: "FI3-1362",
    title: "Measure the frame",
    parentId: "c2",
    activity: "running",
    createdAt: 14,
  });
  const later = task({
    id: "c4",
    key: "FI3-1361",
    title: "The window starts the companion",
    parentId: "p",
    status: "open",
    activity: null,
    startPolicy: "on-request",
    createdAt: 15,
  });
  const done = task({
    id: "c5",
    key: "FI3-1363",
    title: "Name the frame",
    parentId: "p",
    status: "done",
    activity: null,
    closedAt: 400,
    createdAt: 16,
  });
  const dropped = task({
    id: "c6",
    key: "FI3-1364",
    title: "Draw a second frame",
    parentId: "p",
    status: "dropped",
    activity: null,
    closedAt: 450,
    createdAt: 17,
  });
  const other = task({ id: "o", key: "FI3-1400", title: "Survey the reef", createdAt: 20 });
  const tasks = [parent, devices, home, beside, deep, later, done, dropped, other];
  const listed = (rows: Map<string, NowRow[]>, group: string) =>
    rows.get(group as never)?.map((row) => [row.task.key, row.depth]);

  it("lists them under it in Pinned, by priority then age, and in no other group", () => {
    const rows = rowsOf(board({ tasks }), noFilter);
    expect(listed(rows, "pinned")).toEqual([
      ["FI3-1354", 0],
      ["FI3-1360", 1],
      ["FI3-1357", 1],
      ["FI3-1359", 1],
      ["FI3-1362", 2],
      ["FI3-1361", 1],
    ]);
    // Only the unrelated work stays in Working; the dropped part lists nowhere, as it never did.
    expect(listed(rows, "working")).toEqual([["FI3-1400", 0]]);
    expect(rows.has("backlog")).toBe(false);
    const listedKeys = [...rows.values()].flat().map((row) => row.task.key);
    expect(listedKeys).not.toContain("FI3-1364");
    expect(new Set(listedKeys).size).toBe(listedKeys.length);
  });

  it("keeps each part unpinned, reading where it would list otherwise", () => {
    const pinned = rowsOf(board({ tasks }), noFilter).get("pinned") ?? [];
    expect(pinned.filter((row) => isPinned(row.task)).map((row) => row.task.key)).toEqual([
      "FI3-1354",
    ]);
    expect(pinned.map((row) => [row.task.key, row.home])).toEqual([
      ["FI3-1354", "working"],
      ["FI3-1360", "working"],
      ["FI3-1357", "working"],
      ["FI3-1359", "working"],
      ["FI3-1362", "working"],
      ["FI3-1361", "working"],
    ]);
  });

  it("sends them back under their parent in their own groups once it is unpinned", () => {
    const unpinned = tasks.map((row) =>
      row === parent ? { ...parent, pinnedAt: undefined } : row,
    );
    const rows = rowsOf(board({ tasks: unpinned }), noFilter);
    expect(rows.has("pinned")).toBe(false);
    expect(listed(rows, "working")).toEqual([
      ["FI3-1354", 0],
      ["FI3-1360", 1],
      ["FI3-1357", 1],
      ["FI3-1359", 1],
      ["FI3-1362", 2],
      ["FI3-1361", 1],
      ["FI3-1400", 0],
    ]);
    expect(listed(rows, "landed")).toEqual([["FI3-1363", 0]]);
  });

  it("lists a part pinned itself once, under its parent, and at the top alone once its parent is unpinned", () => {
    const pinnedPart = { ...home, pinnedAt: 100 };
    const both = rowsOf(board({ tasks: [parent, pinnedPart, deep, other] }), noFilter);
    expect(listed(both, "pinned")).toEqual([
      ["FI3-1354", 0],
      ["FI3-1359", 1],
      ["FI3-1362", 2],
    ]);
    const partAlone = rowsOf(
      board({ tasks: [{ ...parent, pinnedAt: undefined }, pinnedPart, deep, other] }),
      noFilter,
    );
    expect(listed(partAlone, "pinned")).toEqual([
      ["FI3-1359", 0],
      ["FI3-1362", 1],
    ]);
    expect(listed(partAlone, "working")).toEqual([
      ["FI3-1354", 0],
      ["FI3-1400", 0],
    ]);
  });

  it("narrows by a search like any group, a part moving up where its parent is hidden", () => {
    const rows = rowsOf(board({ tasks }), { query: "frame", projectId: null });
    expect(listed(rows, "pinned")).toEqual([
      ["FI3-1354", 0],
      ["FI3-1359", 1],
      ["FI3-1362", 2],
    ]);
    const parts = rowsOf(board({ tasks }), { query: "measure", projectId: null });
    expect(listed(parts, "pinned")).toEqual([["FI3-1362", 0]]);
    expect(parts.has("working")).toBe(false);
  });

  // The captain's words: "in the pinned section of the tasks panel, we should
  // not show already completed children that aren't pinned themselves".
  it("leaves a finished part in Done unless it is pinned itself, its open parts moving up in its place", () => {
    // A part the finished one kept open when it was settled.
    const keptOpen = task({
      id: "g2",
      key: "FI3-1365",
      title: "Word the frame's name",
      parentId: "c5",
      status: "open",
      activity: null,
      startPolicy: "on-request",
      createdAt: 18,
    });
    const rows = rowsOf(board({ tasks: [...tasks, keptOpen] }), noFilter);
    expect(listed(rows, "pinned")).toEqual([
      ["FI3-1354", 0],
      ["FI3-1360", 1],
      ["FI3-1357", 1],
      ["FI3-1359", 1],
      ["FI3-1362", 2],
      ["FI3-1361", 1],
      ["FI3-1365", 1],
    ]);
    expect(listed(rows, "landed")).toEqual([["FI3-1363", 0]]);
    const pinnedDone = tasks.map((row) => (row === done ? { ...done, pinnedAt: 600 } : row));
    const both = rowsOf(board({ tasks: pinnedDone }), noFilter);
    expect(listed(both, "pinned")?.at(-1)).toEqual(["FI3-1363", 1]);
    expect(both.has("landed")).toBe(false);
  });

  // The Dec 9 product audit's finding 5: a parentless plan files its parts under
  // itself, so pinning the plan, closed as answered, pins the stream.
  it("lists a pinned plan closed as answered at the top of Pinned, its live parts under it", () => {
    const plan = task({
      id: "plan",
      key: "FI3-1370",
      title: "Plan the frame",
      status: "done",
      activity: null,
      closedReason: "answered",
      closedAt: 300,
      createdAt: 30,
      pinnedAt: 700,
    });
    const building = { ...devices, id: "pp1", key: "FI3-1371", parentId: "plan" };
    const queued = { ...later, id: "pp2", key: "FI3-1372", parentId: "plan" };
    const rows = rowsOf(board({ tasks: [plan, building, queued, other] }), noFilter);
    expect(listed(rows, "pinned")).toEqual([
      ["FI3-1370", 0],
      ["FI3-1371", 1],
      ["FI3-1372", 1],
    ]);
    expect(rows.has("landed")).toBe(false);
    expect(listed(rows, "working")).toEqual([["FI3-1400", 0]]);
  });

  // docs/task-record.md, "Minimized cards in Tasks": the board keeps a
  // finished task with a put-aside card however old, under Waiting on you.
  it("lists a task closed before the week under waiting on you while its card is put aside", () => {
    const at = 4 * 7 * 24 * 60 * 60 * 1000;
    const aside = task({
      id: "aside",
      key: "FI3-1390",
      status: "done",
      activity: null,
      closedAt: 1,
      minimizedCardId: "card-9",
    });
    const rows = rowsOf({ ...board({ tasks: [aside, other] }), at }, noFilter);
    expect(listed(rows, "waiting")).toEqual([["FI3-1390", 0]]);
  });

  // The captain's answer on INF-11309's review: "Take closed plans out of Done
  // after seven days unless pinned".
  it("lists an unpinned plan answered before the week in no group, its live parts in their own", () => {
    const week = 7 * 24 * 60 * 60 * 1000;
    const at = 4 * week;
    const plan = task({
      id: "plan",
      key: "FI3-1370",
      title: "Plan the frame",
      status: "done",
      activity: null,
      closedReason: "answered",
      closedAt: at - week - 1,
      createdAt: 30,
    });
    const building = { ...devices, id: "pp1", key: "FI3-1371", parentId: "plan" };
    const rows = rowsOf({ ...board({ tasks: [plan, building, other] }), at }, noFilter);
    expect(rows.has("landed")).toBe(false);
    expect(listed(rows, "working")).toEqual([
      ["FI3-1371", 0],
      ["FI3-1400", 0],
    ]);
    const pinned = rowsOf(
      { ...board({ tasks: [{ ...plan, pinnedAt: at - 1 }, building, other] }), at },
      noFilter,
    );
    expect(listed(pinned, "pinned")).toEqual([
      ["FI3-1370", 0],
      ["FI3-1371", 1],
    ]);
  });
});

// INF-3750's option B, which the captain chose to start: the first board read
// leaves out the week's closed rows, and Done counts them until it reads them.
describe("a board read without its closed rows", () => {
  const lesser = board({
    tasks: [],
    closedLeftOut: { done: { "proj-r1": ["d1", "d2"], scratch: ["d3"] } },
  });

  it("counts the Done rows it left out, in all projects or the one in focus", () => {
    expect(leftOutDone(lesser)).toBe(3);
    expect(leftOutDone(lesser, "scratch")).toBe(1);
    expect(leftOutDone(lesser, "elsewhere")).toBe(0);
    expect(leftOutDone(board())).toBe(0);
  });

  it("keeps the panel on its rail when Done work is all it holds", () => {
    expect(onRail(lesser)).toBe(true);
  });
});

describe("what the collapsed panel says it holds", () => {
  it("is on its rail once the board holds an ask's record or a row it lists", () => {
    expect(onRail(board({ tasks: [] }))).toBe(false);
    // The trail of an app change alone, closed, docks nothing.
    expect(onRail(board({ tasks: [task({ kind: "operation", status: "done" })] }))).toBe(false);
    // An answered ask's record - the welcome's on a new profile - docks it, though no row lists it.
    expect(onRail(board({ tasks: [task({ kind: "question", status: "done" })] }))).toBe(true);
    expect(onRail(board({ tasks: [task({ status: "dropped", activity: null })] }))).toBe(true);
    expect(onRail(board())).toBe(true);
  });

  it("says how many wait and how many work, the waiting part strong while any do", () => {
    expect(summaryOf(board({ tasks: [] }))).toEqual([{ text: "0 waiting" }, { text: "0 working" }]);
    expect(
      summaryOf(
        board({
          tasks: [
            task({ id: "a", waitingCardId: "card-a" }),
            task({ id: "b", status: "open", activity: null, waitingCardId: "card-b" }),
            task({ id: "c", activity: "running" }),
          ],
        }),
      ),
    ).toEqual([{ text: "2 waiting", strong: true }, { text: "1 working" }]);
  });

  // INF-8181's plan: who moves next comes first, and a zero waiting count
  // never pushes a start that failed off the narrowest rail.
  it("says what could not start before what works, a zero waiting count only on rest", () => {
    const failed = (id: string) =>
      ({
        ...task({ id, status: "open", activity: null, startPolicy: "on-request" }),
        startNotice: { reason: "its working copy could not be made" },
      }) as PanelTaskRow;
    const working = task({ id: "w", activity: "running" });
    expect(summaryOf(board({ tasks: [failed("f"), working] }))).toEqual([
      { text: "0 waiting", onRest: true },
      { text: "1 could not start" },
      { text: "1 working" },
    ]);
    expect(
      summaryOf(board({ tasks: [failed("f"), working, task({ id: "a", waitingCardId: "c" })] })),
    ).toEqual([
      { text: "1 waiting", strong: true },
      { text: "1 could not start" },
      { text: "1 working" },
    ]);
    // INF-9261: with idle Working it says all four, the most a rail takes.
    expect(
      summaryOf(board({ tasks: [failed("f"), working, task({ id: "i", activity: "idle" })] })),
    ).toEqual([
      { text: "0 waiting", onRest: true },
      { text: "1 could not start" },
      { text: "1 working" },
      { text: "1 idle" },
    ]);
  });

  it("counts working by each task's own state, not the tree the Working group shows (FI3-1049)", () => {
    const parent = task({ id: "p", key: "FI3-20", status: "open", activity: null });
    const child = task({ id: "c", key: "FI3-21", parentId: "p", activity: "running" });
    const sibling = task({ id: "s", key: "FI3-22", parentId: "p", status: "open", activity: null });
    const done = task({ id: "d", key: "FI3-23", parentId: "p", status: "done", activity: null });
    const current = board({ tasks: [parent, child, sibling, done] });
    // The Working group shows the live tree beside its working child...
    expect(
      rowsOf(current, noFilter)
        .get("working")
        ?.map((row) => row.task.key),
    ).toEqual(["FI3-20", "FI3-21", "FI3-22"]);
    // ...and the summary counts only the one task that is working.
    expect(summaryOf(current)).toEqual([{ text: "0 waiting" }, { text: "1 working" }]);
  });

  it("counts own states across nested trees, waiting relatives and several workers", () => {
    const tasks = [
      task({ id: "root", status: "open", activity: null, startPolicy: "on-request" }),
      task({ id: "middle", parentId: "root", status: "open", activity: null }),
      task({ id: "leaf", parentId: "middle", activity: "running" }),
      task({ id: "done", parentId: "middle", status: "done", activity: null }),
      task({ id: "waits", parentId: "root", waitingCardId: "card-w" }),
      task({ id: "dropped", parentId: "root", status: "dropped", activity: null }),
    ];
    expect(summaryOf(board({ tasks }))).toEqual([
      { text: "1 waiting", strong: true },
      { text: "1 working" },
    ]);
    tasks.push(task({ id: "worker2", parentId: "root", activity: "running" }));
    expect(summaryOf(board({ tasks }))).toEqual([
      { text: "1 waiting", strong: true },
      { text: "2 working" },
    ]);
  });

  it("counts only the focused project's tasks while the window is focused on one (INF-1091)", () => {
    const current = board({
      projects: [project(), scratch],
      tasks: [
        task({ id: "a", waitingCardId: "card-a" }),
        task({ id: "b", activity: "running" }),
        task({ id: "c", projectId: "scratch", waitingCardId: "card-c" }),
        task({ id: "d", projectId: "scratch", activity: "running" }),
        task({ id: "e", projectId: "scratch" }),
      ],
    });
    expect(summaryOf(current, "scratch")).toEqual([
      { text: "1 waiting", strong: true },
      { text: "1 working" },
      { text: "1 idle" },
    ]);
    expect(summaryOf(current, null)).toEqual([
      { text: "2 waiting", strong: true },
      { text: "2 working" },
      { text: "1 idle" },
    ]);
  });

  // INF-9261's plan, the captain's "Split by color: ember counts crew working now, cyan the rest": the rest of Working
  // splits by each row's mark, and the idle part is said only while any task is idle.
  it("says how many work now and how many stand idle, by each row's mark", () => {
    const posture = (id: string, workPosture: object) =>
      task({ id, activity: "idle", ...({ workPosture } as object) });
    const tasks = [
      posture("turn", { state: "active", reason: "turn" }),
      posture("job", { state: "active", reason: "job" }),
      posture("guidance", { state: "active", reason: "guidance" }),
      posture("settlement", { state: "active", reason: "settlement" }),
      posture("checks", { state: "active", reason: "checks" }),
      posture("batch", { state: "active", reason: "checks", batch: "waiting" }),
      posture("dependency", { state: "idle", reason: "dependency" }),
      posture("clock", { state: "idle", reason: "timed-wait" }),
      posture("inactive", { state: "idle", reason: "inactive" }),
      posture("paused", { state: "paused", reason: "access" }),
      posture("unknown", { state: "unknown", reason: "unobserved" }),
    ];
    expect(summaryOf(board({ tasks }))).toEqual([
      { text: "0 waiting" },
      { text: "4 working" },
      { text: "7 idle" },
    ]);
    expect(summaryOf(board({ tasks: tasks.slice(0, 2) }))).toEqual([
      { text: "0 waiting" },
      { text: "2 working" },
    ]);
  });
});

describe("what a row says after its title about its computer", () => {
  it("says connecting while its computer's connection is being made, out of reach otherwise", () => {
    const place = { name: "Mac mini", where: "on Mac mini" };
    const reach = rowTrailing;
    expect(reach(task({ place: { ...place, reach: "out-of-reach" } }))).toMatchObject({
      outOfReach: true,
      connecting: false,
      reach: "out of reach",
    });
    expect(reach(task({ place: { ...place, reach: "connecting" } }))).toMatchObject({
      outOfReach: true,
      connecting: true,
      reach: "connecting",
    });
    expect(reach(task({ place }))).toMatchObject({ outOfReach: false, connecting: false });
  });

  // The captain's ask: an updating work computer reads updating, never the scary out of reach.
  it("says updating, in the quiet color, while its computer is being updated, whatever its reach", () => {
    const place = { name: "Mac mini", where: "on Mac mini" };
    for (const reach of ["out-of-reach", "in-reach", "connecting"] as const)
      expect(rowTrailing(task({ place: { ...place, reach, updating: true } }))).toEqual({
        outOfReach: true,
        connecting: true,
        reach: "updating",
      });
    expect(rowTrailing(task({ place: { ...place, reach: "out-of-reach" } }))).toMatchObject({
      connecting: false,
      reach: "out of reach",
    });
  });

  // INF-1810 finding 7: connected and catching up is not out of reach.
  it("says catching up, in the quiet color, while its connected computer is catching up", () => {
    const place = { name: "Mac mini", where: "on Mac mini", reach: "in-reach" as const };
    const catching = rowTrailing(task({ place: { ...place, catchingUpSince: 1_000 } }));
    // The row names no computer: it says only why its computer cannot take work now.
    expect(catching).toEqual({
      outOfReach: true,
      connecting: false,
      catchingUp: true,
      reach: "catching up",
    });
    // Caught up: the row says nothing about its computer.
    const caught = rowTrailing(task({ place }));
    expect(caught).toMatchObject({ outOfReach: false });
    expect(caught).not.toHaveProperty("catchingUp");
  });
});

describe("where a task that could not start lists (INF-8181)", () => {
  // The captain's answer "First in Backlog: the board's column and list, and
  // the panel's group even while folded".
  const failed = (overrides: Partial<PanelTaskRow>) =>
    ({
      ...task({ status: "open", activity: null, startPolicy: "on-request", ...overrides }),
      startNotice: { reason: "its working copy could not be made" },
    }) as PanelTaskRow;
  const waits = (overrides: Partial<PanelTaskRow>) =>
    task({ status: "open", activity: null, startPolicy: "on-request", ...overrides });
  const current = board({
    tasks: [
      waits({ id: "a", key: "FI3-1", priority: 0, createdAt: 1 }),
      failed({ id: "b", key: "FI3-2", priority: 3, createdAt: 5 }),
      waits({ id: "c", key: "FI3-3", priority: 2, createdAt: 0 }),
      failed({ id: "d", key: "FI3-4", priority: 1, createdAt: 9 }),
    ],
  });

  it("leads Backlog, by priority then oldest among them", () => {
    expect(
      rowsOf(current, noFilter)
        .get("backlog")
        ?.map((row) => row.task.key),
    ).toEqual(["FI3-4", "FI3-2", "FI3-1", "FI3-3"]);
  });

  it("still lists in Backlog while the group is folded, and nothing else does", () => {
    const rows = rowsOf(current, noFilter).get("backlog") ?? [];
    expect(foldedRowsOf("backlog", rows).map((row) => row.task.key)).toEqual(["FI3-4", "FI3-2"]);
    expect(foldedRowsOf("queued", rows)).toEqual([]);
  });
});

describe("a backlog row's Start (INF-1663)", () => {
  // Backlog work as the board lists it, with the moves the host derives from
  // the record's own rule, as `tasks.board` carries them.
  const backlog = (
    overrides: Partial<PanelTaskRow> & { startNotice?: { reason: string } } = {},
  ) => {
    const row = task({ status: "open", activity: null, startPolicy: "on-request", ...overrides });
    return { ...row, moves: taskMovesOf(row) } as PanelTaskRow;
  };

  it("starts what the record's Start would, in the record's words", () => {
    expect(rowStartOf(backlog())).toEqual({ label: RECORD_NEXT_LABELS.start, reason: null });
    // Held work on request still starts from its record.
    expect(
      rowStartOf(backlog({ flags: { blocked: false, held: true, needsYou: false, ready: false } })),
    ).toEqual({ label: RECORD_NEXT_LABELS.start, reason: null });
  });

  it("reads Try again on a row whose start failed", () => {
    expect(rowStartOf(backlog({ startNotice: { reason: "no working copy" } }))).toEqual({
      label: RECORD_NEXT_LABELS["try-again"],
      reason: null,
    });
  });

  it("says why it cannot start: what it waits on, or its parts", () => {
    const blocked = backlog({
      blockedBy: ["FI3-3"],
      flags: { blocked: true, held: false, needsYou: false, ready: false },
    });
    expect(rowStartOf(blocked)).toEqual({
      label: RECORD_NEXT_LABELS.start,
      reason: blocked.moves?.["start-task"].ok === false ? blocked.moves["start-task"].text : "",
    });
    expect(rowStartOf(blocked)?.reason).toContain("FI3-3");
    const parent = backlog({ children: { total: 2, closed: 0 } });
    expect(rowStartOf(parent)?.reason).toBeTruthy();
  });

  it("offers nothing on a row with no moves", () => {
    expect(rowStartOf(task({ kind: "decision", status: "open" }))).toBeNull();
  });
});

// Approved batch gate: the existing Working group keeps the row and the dim word is batch, never Queued.
it("names each pending batch state without moving it to the Queued group", () => {
  for (const batch of ["waiting", "in-batch", "paused"] as const) {
    const member = {
      ...task(),
      workPosture: { state: "active" as const, reason: "checks" as const, batch },
    };
    expect(wordOf(member)).toBe("batch");
    expect(
      rowsOf(board({ tasks: [member] }), { query: "", projectId: null })
        .get("working")
        ?.map((row) => row.task.id),
    ).toEqual([member.id]);
  }
});

/**
 * A parent's progress and its collapse (INF-3823's plan, direction B, with
 * the captain's answers: "None. Everything starts expanded as today, and a
 * task stays collapsed once you collapse it." and "Every task filed under
 * it, reviews and dropped ones included, as the app counts today.").
 */
describe("a task with parts (INF-3823)", () => {
  const parent = task({
    id: "plan",
    key: "FI3-1",
    title: "Translate the app",
    status: "active",
    activity: "idle",
    children: { total: 5, closed: 2 },
  });
  const working = task({
    id: "ship",
    key: "FI3-4",
    parentId: "plan",
    status: "active",
    activity: "running",
    createdAt: 4,
  });
  const decision = task({
    id: "ask",
    key: "FI3-5",
    parentId: "plan",
    status: "active",
    activity: "idle",
    waitingCardId: "card-1",
    createdAt: 5,
  });
  const queued = task({
    id: "iphone",
    key: "FI3-6",
    parentId: "plan",
    status: "open",
    activity: "idle",
    createdAt: 6,
  });
  const review = task({
    id: "review",
    key: "FI3-7",
    parentId: "iphone",
    status: "open",
    activity: "idle",
    createdAt: 7,
  });
  const solo = task({
    id: "solo",
    key: "FI3-9",
    status: "active",
    activity: "running",
    createdAt: 9,
  });
  const tree = board({ tasks: [parent, working, decision, queued, review, solo] });
  const workingFolded = (collapsed: string[] = []) =>
    foldRows(rowsOf(tree, { query: "", projectId: null }).get("working") ?? [], new Set(collapsed));

  it("counts every task filed under it, finished and dropped ones as finished, from the row's own counts", () => {
    expect(partsCountOf(parent)).toEqual({ closed: 2, total: 5 });
    expect(partsCountOf(solo)).toBeNull();
  });

  it("draws one bar segment per part: finished first, then each open part by its state, in order", () => {
    const states = (at: PanelTaskBoard, row: PanelTaskRow) =>
      partsBarOf(at, row).map((segment) => segment.state);
    expect(states(tree, parent)).toEqual(["done", "done", "working", "waiting", "rest"]);
    // A part the board does not list reads not finished, never a made-up state.
    const sparse = board({ tasks: [{ ...parent, children: { total: 4, closed: 1 } }] });
    expect(states(sparse, sparse.tasks[0] as PanelTaskRow)).toEqual([
      "done",
      "rest",
      "rest",
      "rest",
    ]);
  });

  // INF-4147's plan, direction B (the captain's answer "Every segment,
  // finished ones too"): a rest on a segment opens the part it names.
  it("names each segment's part: finished ones in the order they closed, then the open ones", () => {
    const named = { ...parent, children: { total: 5, closed: 2, closedIds: ["first", "second"] } };
    const at = board({ tasks: [named, working, decision, queued, review, solo] });
    expect(partsBarOf(at, named).map((segment) => segment.id)).toEqual([
      "first",
      "second",
      "ship",
      "ask",
      "iphone",
    ]);
    // An older home sends no ids: its finished segments, and padding the
    // board cannot match, name no part, so their rest keeps the parent's.
    const sparse = board({ tasks: [{ ...parent, children: { total: 4, closed: 1 } }] });
    expect(partsBarOf(sparse, sparse.tasks[0] as PanelTaskRow).map((s) => s.id)).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });

  it("lists everything while nothing is collapsed, offering the control on each row with rows under it", () => {
    const folded = workingFolded();
    expect(folded.shown.map((row) => row.task.id)).toEqual([
      "plan",
      "ship",
      "iphone",
      "review",
      "solo",
    ]);
    expect([...folded.parents].sort()).toEqual(["iphone", "plan"]);
    expect(folded.hiddenUnder.size).toBe(0);
    expect(folded.parentRowOf.get("review")).toBe("iphone");
  });

  it("leaves out every row under a collapsed task, at any depth, each under the drawn task", () => {
    const folded = workingFolded(["plan"]);
    expect(folded.shown.map((row) => row.task.id)).toEqual(["plan", "solo"]);
    expect(folded.hiddenUnder.get("ship")).toBe("plan");
    expect(folded.hiddenUnder.get("review")).toBe("plan");
    // It still offers the control, so it can be expanded again.
    expect(folded.parents.has("plan")).toBe(true);
    // A collapse under a collapsed task keeps its own state, and hides only its own rows once expanded.
    expect(workingFolded(["iphone"]).shown.map((row) => row.task.id)).toEqual([
      "plan",
      "ship",
      "iphone",
      "solo",
    ]);
  });

  it("never hides a part that waits on you, as in Pinned where it lists under its parent", () => {
    const pinned = board({
      tasks: [{ ...parent, pinnedAt: 10 }, working, decision, queued, solo],
    });
    const rows = rowsOf(pinned, { query: "", projectId: null }).get("pinned") ?? [];
    const folded = foldRows(rows, new Set(["plan"]));
    expect(folded.shown.map((row) => row.task.id)).toEqual(["plan", "ask"]);
    expect(folded.parentRowOf.get("ask")).toBe("plan");
  });
});

/**
 * Filtering and grouping by tag (the approved plan for tags in Tasks: one
 * project's tags at a time, one tag pressed, groups by tag).
 */
describe("the Tasks panel's tags", () => {
  const tagOf = (id: string, name: string) => ({
    id,
    name,
    description: `Tasks about ${name}.`,
    revision: 1,
    tasks: 0,
  });
  const carried = (...tags: [string, string][]) =>
    tags.map(([id, name]) => ({ id, name, by: "captain" as const }));
  const bug: [string, string] = ["tag-b", "bug"];
  const docs: [string, string] = ["tag-d", "docs"];
  const ios: [string, string] = ["tag-i", "ios"];
  // The board hands a project's tags in alphabetical order (`byTagName`).
  const tagged = project({ tags: [tagOf(...bug), tagOf(...docs), tagOf(...ios)] });
  const open = { status: "open" as const, activity: null };
  const current = board({
    projects: [tagged, scratch],
    tasks: [
      task({ id: "w", key: "FI3-1", title: "Fix the crash", tags: carried(bug, ios) }),
      task({
        ...open,
        id: "q",
        key: "FI3-2",
        title: "Fix the login",
        priority: 0,
        tags: carried(bug),
      }),
      task({
        ...open,
        id: "b",
        key: "FI3-3",
        startPolicy: "on-request",
        priority: 1,
        tags: carried(ios),
      }),
      task({ ...open, id: "n", key: "FI3-4", title: "Tidy the settings" }),
      task({ id: "a", key: "FI3-5", waitingCardId: "card-a", tags: carried(bug) }),
      task({ id: "p", key: "FI3-6", pinnedAt: 10, tags: carried(bug) }),
      task({ id: "s", key: "SCR-1", projectId: "scratch", title: "A note" }),
      task({
        id: "d",
        key: "FI3-7",
        status: "done",
        activity: null,
        closedAt: 5,
        tags: carried(bug),
      }),
    ],
  });
  const chips = (filter: { query: string; projectId: string | null }) =>
    tagChipsOf(current, filter).map((chip) => [chip.name, chip.count]);

  it("lists All tags, each tag alphabetically even at 0, then No tag, counting open tasks a press would list", () => {
    // Open tasks: bug carries w, q, a, p; docs none; ios w, b; none n and,
    // with no project in focus, the other project's SCR-1. Done work never counts.
    expect(chips(noFilter)).toEqual([
      ["All tags", null],
      ["bug", 4],
      ["docs", 0],
      ["ios", 2],
      ["No tag", 2],
    ]);
  });

  it("counts follow the project in focus and the typed words", () => {
    expect(chips({ query: "", projectId: "proj-r1" })).toContainEqual(["No tag", 1]);
    expect(chips({ query: "fix", projectId: null })).toEqual([
      ["All tags", null],
      ["bug", 2],
      ["docs", 0],
      ["ios", 1],
      ["No tag", 0],
    ]);
  });

  it("shows no tag row unless one project's tags apply", () => {
    const second = project({ id: "proj-r2", key: "SEC", tags: [tagOf("tag-x", "idea")] });
    const two = board({ projects: [tagged, second], tasks: current.tasks });
    expect(tagChipsOf(two, noFilter)).toEqual([]);
    expect(tagChipsOf(two, { query: "", projectId: "proj-r2" }).map((chip) => chip.name)).toEqual([
      "All tags",
      "idea",
      "No tag",
    ]);
    expect(tagChipsOf(current, { query: "", projectId: "scratch" })).toEqual([]);
  });

  it("a pressed tag narrows every group, Earlier matches included", () => {
    const keys = (tag: string) =>
      [...rowsOf(current, { ...noFilter, tag }).values()].flat().map((row) => row.task.key);
    expect(new Set(keys("tag-i"))).toEqual(new Set(["FI3-1", "FI3-3"]));
    expect(new Set(keys(NO_TAG))).toEqual(new Set(["FI3-4", "SCR-1"]));
    const older = [
      task({
        id: "o1",
        key: "FI3-90",
        title: "Old fix",
        status: "done",
        activity: null,
        tags: carried(bug),
      }),
      task({ id: "o2", key: "FI3-91", title: "Old fix too", status: "done", activity: null }),
    ];
    const filter = { query: "old fix", projectId: null, tag: "tag-b" };
    expect(
      earlierRowsOf(older, rowsOf(current, filter), filter).map((row) => row.task.key),
    ).toEqual(["FI3-90"]);
  });

  // INF-11097's plan, the captain's words: "even in other grouping, we should
  // use priority to rank within each group".
  it("groups by tag alphabetically then No tag, priority first, then waiting on you before working before queued before backlog, a two-tag task under both", () => {
    const groups = tagGroupsOf(rowsOf(current, noFilter), tagged);
    expect(groups.map((group) => [group.group, group.name])).toEqual([
      ["tag:tag-b", "bug"],
      ["tag:tag-i", "ios"],
      ["tag:none", "No tag"],
    ]);
    // Pinned (FI3-6) and Done (FI3-7) keep their own rows. FI3-2 is urgent
    // and FI3-3 high, so each leads its group above normal work waiting on
    // you or working.
    expect(groups.map((group) => group.rows.map((row) => [row.task.key, row.group]))).toEqual([
      [
        ["FI3-2", "queued"],
        ["FI3-5", "waiting"],
        ["FI3-1", "working"],
      ],
      [
        ["FI3-3", "backlog"],
        ["FI3-1", "working"],
      ],
      [
        ["SCR-1", "working"],
        ["FI3-4", "queued"],
      ],
    ]);
  });

  it("draws a folded tag group's bar with waiting on you in blue, working in ember and the rest as outlines", () => {
    const [bugs] = tagGroupsOf(rowsOf(current, noFilter), tagged);
    expect(bugs && gatheredGroupBarOf(bugs)).toEqual([
      { state: "rest", id: "q" },
      { state: "waiting", id: "a" },
      { state: "working", id: "w" },
    ]);
  });

  // INF-6803's plan: tasks waiting on you list in their tag groups instead,
  // and a folded tag group keeps them listed (the captain's choice 1b).
  it("orders By tag as Pinned, the tag groups, Done, then Earlier matches, with no Waiting on you group", () => {
    const rows = rowsOf(current, noFilter);
    const byStatus = [...rows].map(([group, list]) => ({
      group,
      open: true,
      collapsible: false,
      taskIds: list.map((row) => row.task.id),
    }));
    expect(byStatus.map(({ group }) => group)).toContain("waiting");
    const groups = gatheredNavGroupsOf(byStatus, tagGroupsOf(rows, tagged), () => false);
    expect(groups.map(({ group }) => group)).toEqual([
      "pinned",
      "tag:tag-b",
      "tag:tag-i",
      "tag:none",
      "landed",
    ]);
    expect(groups.map(({ foldedTaskIds }) => foldedTaskIds)).toEqual([
      undefined,
      ["a"],
      [],
      [],
      undefined,
    ]);
  });

  it("reads the kept Group tasks choice and folds, By status when nothing was kept", () => {
    expect(groupingOf(undefined)).toBe("status");
    expect(groupingOf("tag")).toBe("tag");
    expect(groupingOf("priority")).toBe("priority");
    expect(groupingOf("level")).toBe("status");
    expect(openTagGroupsOf(["tag:tag-b", "working", 3])).toEqual(["tag:tag-b"]);
    expect(openTagGroupsOf(null)).toEqual([]);
    // INF-11097's plan, answer B: urgent and high open until the first press.
    expect(openPriorityGroupsOf(undefined)).toEqual(["priority:urgent", "priority:high"]);
    expect(openPriorityGroupsOf([])).toEqual([]);
    expect(openPriorityGroupsOf(["priority:low", "priority:p0", "tag:tag-b"])).toEqual([
      "priority:low",
    ]);
  });
});

/**
 * INF-11097's approved plan, the captain's ask "support grouping by
 * priority" and answer B to question 1: every unfinished task lists once
 * under urgent, high, normal or low, waiting on you first, then working,
 * queued and backlog; a level no task holds has no group.
 */
describe("Tasks by priority (INF-11097)", () => {
  const open = { status: "open" as const, activity: null };
  const levelWords = (level: string) => level;
  const current = board({
    projects: [project(), scratch],
    tasks: [
      task({ id: "u-wait", key: "FI3-1", waitingCardId: "card-1", priority: 0, createdAt: 1 }),
      task({ id: "n-wait", key: "FI3-2", waitingCardId: "card-2", createdAt: 2 }),
      task({ id: "u-work", key: "FI3-3", priority: 0, createdAt: 3 }),
      task({ id: "h-work", key: "FI3-4", priority: 1, createdAt: 4 }),
      task({ id: "n-work", key: "FI3-5", createdAt: 5 }),
      task({ ...open, id: "h-queue", key: "FI3-6", priority: 1, createdAt: 6 }),
      task({ ...open, id: "l-queue", key: "FI3-7", priority: 3, createdAt: 7 }),
      task({ ...open, id: "u-back", key: "FI3-8", startPolicy: "on-request", priority: 0 }),
      task({ ...open, id: "l-back", key: "FI3-9", startPolicy: "on-request", priority: 3 }),
      // A part lists flat in its own level, apart from its parent, reading as
      // Working does, where it lists under its working parent by status.
      task({ ...open, id: "part", key: "FI3-10", parentId: "n-work", priority: 3, createdAt: 10 }),
      task({ id: "pin", key: "FI3-11", priority: 0, pinnedAt: 5 }),
      task({ id: "done", key: "FI3-12", status: "done", activity: null, closedAt: 9 }),
    ],
  });

  it("lists each unfinished task once under its level, waiting on you first, empty levels absent", () => {
    const groups = priorityGroupsOf(rowsOf(current, noFilter), levelWords);
    expect(groups.map((group) => [group.group, group.name])).toEqual([
      ["priority:urgent", "urgent"],
      ["priority:high", "high"],
      ["priority:normal", "normal"],
      ["priority:low", "low"],
    ]);
    expect(groups.map((group) => group.rows.map((row) => [row.task.key, row.group]))).toEqual([
      [
        ["FI3-1", "waiting"],
        ["FI3-3", "working"],
        ["FI3-8", "backlog"],
      ],
      [
        ["FI3-4", "working"],
        ["FI3-6", "queued"],
      ],
      [
        ["FI3-2", "waiting"],
        ["FI3-5", "working"],
      ],
      [
        ["FI3-10", "working"],
        ["FI3-7", "queued"],
        ["FI3-9", "backlog"],
      ],
    ]);
    expect(groups.flatMap((group) => group.rows.map((row) => row.depth))).not.toContain(1);
    const urgentOnly = board({ tasks: [task({ priority: 0 })] });
    expect(priorityGroupsOf(rowsOf(urgentOnly, noFilter), levelWords).map((g) => g.group)).toEqual([
      "priority:urgent",
    ]);
  });

  it("orders By priority as Pinned, the levels, then Done, a folded level still listing its tasks waiting on you", () => {
    const rows = rowsOf(current, noFilter);
    const byStatus = [...rows].map(([group, list]) => ({
      group,
      open: true,
      collapsible: false,
      taskIds: list.map((row) => row.task.id),
    }));
    const groups = gatheredNavGroupsOf(
      byStatus,
      priorityGroupsOf(rows, levelWords),
      (group) => group === "priority:urgent",
    );
    expect(groups.map(({ group, open }) => [group, open])).toEqual([
      ["pinned", true],
      ["priority:urgent", true],
      ["priority:high", false],
      ["priority:normal", false],
      ["priority:low", false],
      ["landed", true],
    ]);
    expect(groups.find(({ group }) => group === "priority:normal")?.foldedTaskIds).toEqual([
      "n-wait",
    ]);
    // Each task lists once, so its row keeps its plain nav key.
    expect(groups.some(({ group, byTag }) => group.startsWith("priority:") && byTag)).toBe(false);
  });

  it("lists a put-away card with no task under normal, as its number reads no level", () => {
    const aside = task({
      id: "minimized:card-9",
      key: "",
      kind: "operation",
      priority: 30,
      minimizedCardId: "card-9",
    });
    const groups = priorityGroupsOf(rowsOf(board({ tasks: [aside] }), noFilter), levelWords);
    expect(groups.map((group) => [group.group, group.rows.map((row) => row.task.id)])).toEqual([
      ["priority:normal", ["minimized:card-9"]],
    ]);
  });

  /**
   * Formal verification, method property: on generated boards, every task
   * the gathered status groups list (waiting on you, working, queued,
   * backlog) appears exactly once across the priority groups, under its own
   * level, and nothing else does; and no tag group lists a task above one
   * of higher priority. Each case varies how many tasks there are, each
   * one's state, priority (the four levels and numbers outside them), pin,
   * parent and tags, and the typed words.
   */
  it("lists every gathered task once under its level, and ranks each tag group by priority, on generated boards", () => {
    const next = seededRandom(11097);
    const levelOf = (priority: number) =>
      priority === 0 ? "urgent" : priority === 1 ? "high" : priority === 3 ? "low" : "normal";
    const tags = [
      { id: "tag-b", name: "bug", description: "Bugs.", revision: 1, tasks: 0 },
      { id: "tag-i", name: "ios", description: "The iPhone.", revision: 1, tasks: 0 },
    ];
    const tagged = project({ tags });
    for (let round = 0; round < 400; round += 1) {
      const count = Math.floor(next() * 14);
      const tasks: PanelTaskRow[] = [];
      for (let index = 0; index < count; index += 1) {
        const state = pickFrom(next, ["waiting", "working", "queued", "backlog", "done", "held"]);
        const carried = tags
          .filter(() => next() < 0.4)
          .map(({ id, name }) => ({
            id,
            name,
            by: "captain" as const,
          }));
        tasks.push(
          task({
            id: `t${index}`,
            key: `FI3-${index}`,
            title: pickFrom(next, ["Fix the crash", "Tidy the settings", "Ship it"]),
            priority: pickFrom(next, [0, 1, 2, 3, 2, 4, -1]),
            createdAt: Math.floor(next() * 50),
            parentId: index > 0 && next() < 0.3 ? `t${Math.floor(next() * index)}` : null,
            ...(next() < 0.15 ? { pinnedAt: Math.floor(next() * 20) } : {}),
            ...(state === "waiting" ? { waitingCardId: `card-${index}` } : {}),
            ...(state === "queued" ? open : {}),
            ...(state === "backlog" ? { ...open, startPolicy: "on-request" as const } : {}),
            ...(state === "held"
              ? { ...open, flags: { blocked: false, held: true, needsYou: false, ready: false } }
              : {}),
            ...(state === "done" ? { status: "done" as const, activity: null, closedAt: 9 } : {}),
            ...(carried.length > 0 ? { tags: carried } : {}),
          }),
        );
      }
      const filter = { query: pickFrom(next, ["", "", "fix"]), projectId: null };
      const rows = rowsOf(board({ projects: [tagged], tasks }), filter);
      const gatheredFrom: PanelGroup[] = ["waiting", "working", "queued", "backlog"];
      const expected = new Map(
        gatheredFrom.flatMap((group) =>
          (rows.get(group) ?? []).map((row) => [row.task.id, levelOf(row.task.priority)] as const),
        ),
      );
      const listed = priorityGroupsOf(rows, levelWords).flatMap((group) =>
        group.rows.map((row) => [row.task.id, group.group.slice("priority:".length)] as const),
      );
      const context = `round ${round}`;
      expect(listed.length, context).toBe(expected.size);
      expect(new Map(listed), context).toEqual(expected);
      for (const group of tagGroupsOf(rows, tagged)) {
        const priorities = group.rows.map((row) => row.task.priority);
        expect(priorities, `${context} ${group.name}`).toEqual(
          [...priorities].sort((a, b) => a - b),
        );
      }
    }
  });
});

// INF-7344's approved plan: a started task only someone outside can move
// lists last in Working under "waiting on others" and leaves its count, and
// the captain's words "waits on a clock should count. my own put off should
// not" put their own put-off under "put off by you" and keep a clock wait.
describe("tasks resting at the end of Working (INF-7344)", () => {
  type Posture = {
    state: "active" | "idle";
    reason: string;
    maintainers?: boolean;
    putOff?: "date" | "event" | "word";
    outside?: string;
  };
  const resting = (
    id: string,
    key: string,
    workPosture: Posture,
    more: Partial<PanelTaskRow> = {},
  ) => task({ id, key, createdAt: Number(key.slice(4)), ...more, ...({ workPosture } as object) });
  const tasks = [
    resting("maint", "FI3-31", { state: "idle", reason: "checks", maintainers: true }),
    resting("word", "FI3-32", { state: "idle", reason: "captain", putOff: "word" }),
    resting("caterer", "FI3-33", { state: "idle", reason: "inactive", outside: "the caterer" }),
    resting("clock", "FI3-34", { state: "idle", reason: "timed-wait", putOff: "date" }),
    resting("moving", "FI3-35", { state: "active", reason: "checks", maintainers: true }),
  ];
  it("lists moving work first, then waiting on others, then put off by you, each with who holds it", () => {
    const rows = rowsOf(board({ tasks }), noFilter).get("working") ?? [];
    expect(rows.map((row) => [row.task.key, row.rest ?? null, wordOf(row.task)])).toEqual([
      ["FI3-34", null, ""],
      ["FI3-35", null, "checks"],
      ["FI3-31", "others", "maintainers"],
      ["FI3-33", "others", "the caterer"],
      ["FI3-32", "you", "put off"],
    ]);
  });
  it("keeps a tree with a moving part among moving work, and a resting tree's parts under its rest", () => {
    const parent = resting("parent", "FI3-40", {
      state: "idle",
      reason: "checks",
      maintainers: true,
    });
    const moving = resting(
      "part",
      "FI3-41",
      { state: "active", reason: "turn" },
      { parentId: "parent" },
    );
    const still = resting(
      "still",
      "FI3-42",
      { state: "idle", reason: "inactive", outside: "the printer" },
      { parentId: "parent" },
    );
    const mixed = rowsOf(board({ tasks: [parent, moving] }), noFilter).get("working") ?? [];
    expect(mixed.map((row) => [row.task.key, row.rest ?? null])).toEqual([
      ["FI3-40", null],
      ["FI3-41", null],
    ]);
    const whole = rowsOf(board({ tasks: [parent, still] }), noFilter).get("working") ?? [];
    expect(whole.map((row) => [row.task.key, row.depth, row.rest ?? null])).toEqual([
      ["FI3-40", 0, "others"],
      ["FI3-42", 1, "others"],
    ]);
  });
  // INF-9261 keeps the clock wait counted, as idle beside a running check (the captain's "cyan the rest").
  it("leaves resting tasks out of the collapsed list's counts, a clock wait counted as idle", () => {
    expect(summaryOf(board({ tasks }))).toEqual([
      { text: "0 waiting" },
      { text: "0 working" },
      { text: "2 idle" },
    ]);
  });
});

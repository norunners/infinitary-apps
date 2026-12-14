import { describe, expect, it } from "vitest";
import {
  heldFocus,
  holdsBack,
  pillShown,
  projectPillsOf,
  projectSummaryOf,
  waitingElsewhere,
} from "./projectFocus";
import type { ProjectView, TaskView } from "./tasks";

/**
 * Which projects get a pill and what each counts (INF-1091: every project
 * set up in Settings in board order, Scratch while it has tasks, a pill's
 * counts the collapsed Tasks panel's; the mono tail "N waiting elsewhere").
 */

const repo = { name: "kunchenguid/infinitary", delivery: "direct-pr", autonomy: false } as const;
const counts = { needsYou: 0, waitingOnYou: 0, open: 0, active: 0, doneRecent: 0 };

function project(id: string, key: string, name: string, more: Partial<ProjectView> = {}) {
  return { id, key, name, repo, archived: false, counts, ...more } as ProjectView;
}

function task(id: string, projectId: string, more: Partial<TaskView> = {}) {
  return {
    id,
    projectId,
    kind: "work",
    status: "active",
    requiredAction: null,
    waitingCardId: null,
    minimizedCardId: null,
    captainWait: null,
    startPolicy: "when-ready",
    startAttempt: null,
    activity: "running",
    ...more,
  } as TaskView;
}

const app = project("p-app", "INF", "infinitary");
const site = project("p-site", "WEB", "website");
const scratch = project("p-scratch", "SCR", "Scratch", { repo: null });
const old = project("p-old", "OLD", "old-site", { archived: true });
/** The app's own workspace as the board shows it (`ensurePersonal`). */
const personal = project("p-personal", "PER", "personal", {
  repo: { name: "personal", delivery: "local-only", autonomy: false, kind: "personal" },
});

describe("projectPillsOf", () => {
  // INF-7344: a task resting on someone outside, or on the captain's own
  // put-off, leaves the pill's counts; a clock wait keeps counting, as idle
  // since INF-9261 split Working by each row's mark.
  it("leaves tasks resting at Working's end out of the counts and counts a clock wait idle", () => {
    const pills = projectPillsOf({
      projects: [app],
      tasks: [
        task("a1", "p-app", {
          workPosture: { state: "idle", reason: "checks", maintainers: true },
        }),
        task("a2", "p-app", { workPosture: { state: "idle", reason: "captain", putOff: "word" } }),
        task("a3", "p-app", {
          workPosture: { state: "idle", reason: "inactive", outside: "the caterer" },
        }),
        task("a4", "p-app", {
          workPosture: { state: "idle", reason: "timed-wait", putOff: "date" },
        }),
      ],
    });
    expect(pills.projects).toEqual([
      { id: "p-app", key: "INF", name: "infinitary", waiting: 0, working: 0, idle: 1 },
    ]);
    expect([pills.working, pills.idle]).toEqual([0, 1]);
  });
  it("counts each project's waiting and working tasks the way the Tasks summary does", () => {
    const pills = projectPillsOf({
      projects: [app, site],
      tasks: [
        task("a1", "p-app"),
        task("a2", "p-app", { waitingCardId: "card-merge" }),
        task("a3", "p-app", { status: "open", startPolicy: "on-request", activity: null }),
        task("s1", "p-site", { status: "done", activity: null }),
      ],
    });
    expect(pills).toEqual({
      projects: [
        { id: "p-app", key: "INF", name: "infinitary", waiting: 1, working: 1, idle: 0 },
        { id: "p-site", key: "WEB", name: "website", waiting: 0, working: 0, idle: 0 },
      ],
      waiting: 1,
      working: 1,
      idle: 0,
    });
  });

  // INF-9261, the captain's "Split by color: ember counts crew working now,
  // cyan the rest": a pill counts crew working now apart from idle Working.
  it("counts each project's crew working now apart from its idle Working tasks", () => {
    const pills = projectPillsOf({
      projects: [app, site],
      tasks: [
        task("a1", "p-app", { workPosture: { state: "active", reason: "turn" } }),
        task("a2", "p-app", { workPosture: { state: "active", reason: "checks" } }),
        task("a3", "p-app", { activity: "idle" }),
        task("s1", "p-site", { workPosture: { state: "active", reason: "job" } }),
        task("s2", "p-site", { workPosture: { state: "idle", reason: "dependency" } }),
      ],
    });
    expect(pills).toEqual({
      projects: [
        { id: "p-app", key: "INF", name: "infinitary", waiting: 0, working: 1, idle: 2 },
        { id: "p-site", key: "WEB", name: "website", waiting: 0, working: 1, idle: 1 },
      ],
      waiting: 0,
      working: 2,
      idle: 3,
    });
  });

  it("keeps Scratch only while it has a task, and never an archived project", () => {
    expect(
      projectPillsOf({ projects: [app, scratch, old], tasks: [] }).projects.map((p) => p.key),
    ).toEqual(["INF"]);
    const withScratch = projectPillsOf({
      projects: [app, scratch, old],
      tasks: [task("x1", "p-scratch"), task("o1", "p-old")],
    });
    expect(withScratch.projects.map((p) => p.key)).toEqual(["INF", "SCR"]);
  });

  // INF-1292: one project of yours plus the idle workspace showed the pill,
  // and the captain chose "while it has a task the Tasks panel lists, as
  // Scratch does".
  it("keeps the app's own workspace only while it has a task, so one project shows no pill", () => {
    const idle = projectPillsOf({ projects: [personal, app, scratch], tasks: [] });
    expect(idle.projects.map((p) => p.key)).toEqual(["INF"]);
    expect(pillShown(idle)).toBe(false);
    const working = projectPillsOf({
      projects: [personal, app, scratch],
      tasks: [task("w1", "p-personal", { status: "open", activity: null })],
    });
    expect(working.projects.map((p) => p.key)).toEqual(["PER", "INF"]);
    expect(pillShown(working)).toBe(true);
  });
});

describe("the focus that holds", () => {
  const two = projectPillsOf({ projects: [app, site], tasks: [] });
  const one = projectPillsOf({ projects: [app], tasks: [] });

  it("shows the pill only with a choice of two projects or more", () => {
    expect(pillShown(two)).toBe(true);
    expect(pillShown(one)).toBe(false);
  });

  it("holds the saved project while it has a pill, and lets go when it is gone or the pill hides", () => {
    expect(heldFocus("p-site", two)).toBe("p-site");
    expect(heldFocus(null, two)).toBeNull();
    expect(heldFocus("p-gone", two)).toBeNull();
    expect(heldFocus("p-app", one)).toBeNull();
  });

  it("counts what waits on the captain in the other projects for the tail", () => {
    const pills = projectPillsOf({
      projects: [app, site],
      tasks: [
        task("a1", "p-app", { waitingCardId: "c1" }),
        task("s1", "p-site", { waitingCardId: "c2" }),
        task("s2", "p-site", { waitingCardId: "c3" }),
      ],
    });
    expect(waitingElsewhere(pills, "p-app")).toBe(2);
    expect(waitingElsewhere(pills, "p-site")).toBe(1);
    expect(waitingElsewhere(pills, null)).toBe(0);
  });
});

describe("the cards the focus holds back", () => {
  // The captain's answer to INF-1091's question 2: "Hold other projects' cards back until focus changes".
  const board = new Map([
    ["a1", "p-app"],
    ["s1", "p-site"],
  ]);

  it("holds back a card about another project's task, and nothing with no focus", () => {
    expect(holdsBack({ taskId: "s1" }, "p-app", board)).toBe(true);
    expect(holdsBack({ taskId: "a1" }, "p-app", board)).toBe(false);
    expect(holdsBack({ taskId: "s1" }, null, board)).toBe(false);
  });

  it("keeps a card about no task, one whose task the board does not list, and every card before the board is read", () => {
    expect(holdsBack({}, "p-app", board)).toBe(false);
    expect(holdsBack({ taskId: "gone" }, "p-app", board)).toBe(false);
    expect(holdsBack({ taskId: "s1" }, "p-app", null)).toBe(false);
  });
});

// The captain's ask for #311's plan: "the project key part hover previews the
// project" - its name and key, its pill's counts and, past one, its repositories.
describe("projectSummaryOf", () => {
  const tasks = [
    task("a1", "p-app", { workPosture: { state: "active", reason: "turn" } }),
    task("a2", "p-app", { waitingCardId: "card-merge" }),
    task("a3", "p-app", { activity: "idle" }),
    task("a4", "p-app", { workPosture: { state: "idle", reason: "captain", putOff: "word" } }),
    task("a5", "p-app", { status: "done", activity: null }),
    task("s1", "p-site", { workPosture: { state: "active", reason: "job" } }),
  ];

  it("counts only its own project's tasks, as its pill does", () => {
    expect(projectSummaryOf({ projects: [app, site], tasks }, "p-app")).toEqual({
      id: "p-app",
      key: "INF",
      name: "infinitary",
      waiting: 1,
      working: 1,
      idle: 1,
      repositories: [],
    });
  });

  it("names its repositories, first first, only when it holds more than one", () => {
    const docs = {
      name: "kunchenguid/infinitary-docs",
      delivery: "direct-pr",
      autonomy: false,
    } as const;
    const two = project("p-app", "INF", "infinitary", { repos: [repo, docs] });
    expect(projectSummaryOf({ projects: [two], tasks: [] }, "p-app")?.repositories).toEqual([
      "kunchenguid/infinitary",
      "kunchenguid/infinitary-docs",
    ]);
    expect(projectSummaryOf({ projects: [scratch], tasks: [] }, "p-scratch")?.repositories).toEqual(
      [],
    );
  });

  it("answers nothing for a project the board does not list", () => {
    expect(projectSummaryOf({ projects: [app], tasks }, "p-gone")).toBeNull();
  });
});

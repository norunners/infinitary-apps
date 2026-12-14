import type { TaskBrowserFact } from "@shared/taskBrowser";
import { describe, expect, it } from "vitest";
import {
  hasCrewmateTab,
  NO_TAB_FACTS,
  shownTabIndex,
  steppedTab,
  type TaskTab,
  type TaskTabsHandle,
  tabKindOf,
  tabTargetOf,
  taskTabFactsOf,
  taskTabsOf,
} from "./taskTabs";

const crewmate = { ...NO_TAB_FACTS, crewmate: true };

const identity = { session: "run-1", generation: 1 };
const open = (
  over: Partial<Extract<TaskBrowserFact, { state: "open" }>> = {},
): TaskBrowserFact => ({
  state: "open",
  site: "localhost:5173",
  url: "http://localhost:5173/settings",
  title: "Settings",
  ...identity,
  ...over,
});
const stopped: TaskBrowserFact = {
  state: "stopped",
  site: "localhost:5173",
  url: "http://localhost:5173/",
  stopped: "captain",
  at: 1,
  ...identity,
};

describe("the task card's tabs", () => {
  it("draws none while the task has no browser", () => {
    expect(taskTabsOf(undefined)).toEqual([]);
  });

  it("reads Info, then Browser and the page's title, never the site", () => {
    expect(taskTabsOf(open()).map((tab) => tab.label)).toEqual(["Info", "Browser · Settings"]);
    expect(taskTabsOf(open({ title: "" })).map((tab) => tab.label)).toEqual(["Info", "Browser"]);
  });

  it("gives each page of a browser that holds two its own Browser tab", () => {
    const fact = open({
      page: 2,
      pages: [
        { site: "localhost:5173", title: "Settings" },
        { site: "localhost:5173", title: "Theme preview" },
      ],
    });
    const tabs = taskTabsOf(fact);
    expect(tabs.map((tab) => tab.label)).toEqual([
      "Info",
      "Browser · Settings",
      "Browser · Theme preview",
    ]);
    expect(shownTabIndex(tabs, "browser", fact)).toBe(2);
    expect(shownTabIndex(tabs, "info", fact)).toBe(0);
  });

  it("adds Crewmate after Info once a crewmate has run the task, with or without a browser", () => {
    expect(taskTabsOf(undefined, crewmate).map((tab) => tab.label)).toEqual(["Info", "Crewmate"]);
    const tabs = taskTabsOf(open(), crewmate);
    expect(tabs.map((tab) => tab.label)).toEqual(["Info", "Crewmate", "Browser · Settings"]);
    expect(shownTabIndex(tabs, "crewmate", open())).toBe(1);
    expect(shownTabIndex(tabs, "browser", open())).toBe(2);
    expect(hasCrewmateTab({ startedAt: null })).toBe(false);
    expect(hasCrewmateTab({ startedAt: 1 })).toBe(true);
  });

  // INF-2261, the captain's picks: "Info, Cards, Activity, Crewmate, then
  // Browser" and "Cards shows how many, Activity none"; INF-9315's plan, the
  // captain's tab_order: "Info, Cards, Files, Activity, Crewmate, Browser",
  // Files with its count once a card carried something.
  it("orders Info, Cards and Files with their counts, Activity, Crewmate, then Browser, each once it has something", () => {
    const all = { crewmate: true, cards: 2, files: 3, activity: true, timeline: false };
    const tabs = taskTabsOf(open(), all);
    expect(tabs.map((tab) => tab.kind)).toEqual([
      "info",
      "cards",
      "files",
      "activity",
      "crewmate",
      "browser",
    ]);
    expect(tabs[1]).toEqual({ kind: "cards", label: "Cards", count: 2 });
    expect(tabs[2]).toEqual({ kind: "files", label: "Files", count: 3 });
    expect(tabs[3]).toEqual({ kind: "activity", label: "Activity" });
    expect(shownTabIndex(tabs, "activity", open())).toBe(3);
    expect(taskTabsOf(open(), { ...all, files: 0 }).map((tab) => tab.kind)).not.toContain("files");
    expect(
      taskTabsOf(undefined, { ...NO_TAB_FACTS, activity: true }).map((tab) => tab.kind),
    ).toEqual(["info", "activity"]);
    expect(
      taskTabFactsOf({ startedAt: null, cards: [], activityLog: [], timeline: undefined }),
    ).toEqual(NO_TAB_FACTS);
  });

  // The plan for outside request #457, the captain's words on approval:
  // "rather than putting it in the info tab, i think we should create a
  // \"timeline\" tab next to info instead".
  it("puts Timeline next to Info once the task's read carries its time beside its Activity", () => {
    const facts = { crewmate: true, cards: 2, files: 1, activity: true, timeline: true };
    expect(taskTabsOf(open(), facts).map((tab) => tab.kind)).toEqual([
      "info",
      "timeline",
      "cards",
      "files",
      "activity",
      "crewmate",
      "browser",
    ]);
    expect(taskTabsOf(undefined, facts)[1]).toEqual({ kind: "timeline", label: "Timeline" });
    const time = { from: 1, to: 2, open: false, lanes: [] };
    const read = { startedAt: 1, cards: [], timeline: undefined, time };
    const line = { id: 1, at: 1, text: "crewmate started", kind: "dispatched" } as const;
    expect(taskTabFactsOf({ ...read, activityLog: [line] }).timeline).toBe(true);
    expect(taskTabFactsOf({ ...read, activityLog: [] }).timeline).toBe(false);
    expect(taskTabFactsOf({ ...read, activityLog: [line], time: undefined }).timeline).toBe(false);
  });

  it("keeps a Browser tab for a stopped browser, which says so as the view does", () => {
    const tabs = taskTabsOf(stopped);
    expect(tabs.map((tab) => tab.label)).toEqual(["Info", "Browser"]);
    expect(shownTabIndex(tabs, "browser", stopped)).toBe(1);
  });

  it("steps to the next enabled tab, wrapping, and skips one that is not the viewer's to pick", () => {
    const tabs: TaskTab[] = [
      { kind: "info", label: "Info" },
      { kind: "browser", label: "Browser · A", page: 1 },
      { kind: "browser", label: "Browser · B", page: 2 },
    ];
    const watching = (tab: TaskTab) => tab.kind !== "browser" || tab.page === 2;
    expect(steppedTab(tabs, 0, 1, watching)).toBe(2);
    expect(steppedTab(tabs, 2, 1, watching)).toBe(0);
    expect(steppedTab(tabs, 0, -1, watching)).toBe(2);
    expect(steppedTab(tabs, 0, 1, (tab) => tab.kind === "info")).toBeNull();
  });
});

describe("the tab commands", () => {
  const tabs = taskTabsOf(open());
  const handle = (selected: number): TaskTabsHandle => ({
    taskId: "t1",
    shown: "info",
    tabs,
    selected,
    enabled: () => true,
    go: () => {},
  });

  it("show a tab only when it is not the one shown", () => {
    expect(tabTargetOf("cards.show-browser", handle(0))).toBe(1);
    expect(tabTargetOf("cards.show-browser", handle(1))).toBeNull();
    expect(tabTargetOf("cards.show-info", handle(1))).toBe(0);
    expect(tabTargetOf("cards.show-info", handle(0))).toBeNull();
  });

  it("show the Crewmate tab, and refuse one the card does not have", () => {
    const three = taskTabsOf(open(), crewmate);
    const on = (selected: number): TaskTabsHandle => ({ ...handle(selected), tabs: three });
    expect(tabTargetOf("cards.show-crewmate", on(0))).toBe(1);
    expect(tabTargetOf("cards.show-crewmate", on(1))).toBeNull();
    expect(tabTargetOf("cards.next-tab", on(1))).toBe(2);
    expect(tabTargetOf("cards.show-crewmate", handle(0))).toBeNull();
    expect(tabKindOf("cards.show-crewmate")).toBe("crewmate");
    expect(tabKindOf("cards.next-tab")).toBeNull();
  });

  it("show the Cards and Activity tabs, and refuse them where the card has none", () => {
    const all = taskTabsOf(open(), {
      crewmate: true,
      cards: 1,
      files: 0,
      activity: true,
      timeline: false,
    });
    const on = (selected: number): TaskTabsHandle => ({ ...handle(selected), tabs: all });
    expect(tabTargetOf("cards.show-cards", on(0))).toBe(1);
    expect(tabTargetOf("cards.show-activity", on(0))).toBe(2);
    expect(tabTargetOf("cards.show-activity", on(2))).toBeNull();
    expect(tabTargetOf("cards.show-cards", handle(0))).toBeNull();
    expect(tabKindOf("cards.show-cards")).toBe("cards");
    expect(tabKindOf("cards.show-activity")).toBe("activity");
  });

  // INF-9315's plan: a Show Files command reaches the Files tab.
  it("show the Files tab, and refuse it where the task's cards carried nothing", () => {
    const filed = taskTabsOf(open(), {
      crewmate: false,
      cards: 2,
      files: 1,
      activity: false,
      timeline: false,
    });
    const on = (selected: number): TaskTabsHandle => ({ ...handle(selected), tabs: filed });
    expect(tabTargetOf("cards.show-files", on(0))).toBe(2);
    expect(tabTargetOf("cards.show-files", on(2))).toBeNull();
    expect(tabTargetOf("cards.show-files", handle(0))).toBeNull();
    expect(tabKindOf("cards.show-files")).toBe("files");
  });

  // The plan for outside request #457: a Show Timeline command reaches the Timeline tab.
  it("show the Timeline tab, and refuse it where the card has none", () => {
    const timed = taskTabsOf(open(), {
      crewmate: false,
      cards: 0,
      files: 0,
      activity: true,
      timeline: true,
    });
    const on = (selected: number): TaskTabsHandle => ({ ...handle(selected), tabs: timed });
    expect(tabTargetOf("cards.show-timeline", on(0))).toBe(1);
    expect(tabTargetOf("cards.show-timeline", on(1))).toBeNull();
    expect(tabTargetOf("cards.show-timeline", handle(0))).toBeNull();
    expect(tabKindOf("cards.show-timeline")).toBe("timeline");
  });

  // Review finding: Show Files from a card opens the Files view of a task
  // whose cards hold nothing; Info then must not read as shown.
  it("reads no tab as shown when the shown view has none, so every tab is a place to go", () => {
    const plain = taskTabsOf(undefined, {
      crewmate: true,
      cards: 1,
      files: 0,
      activity: true,
      timeline: false,
    });
    expect(plain.map((tab) => tab.kind)).toEqual(["info", "cards", "activity", "crewmate"]);
    expect(shownTabIndex(plain, "files", undefined)).toBe(-1);
    const none: TaskTabsHandle = { ...handle(-1), shown: "files", tabs: plain };
    expect(tabTargetOf("cards.show-info", none)).toBe(0);
    expect(tabTargetOf("cards.show-files", none)).toBeNull();
    expect(tabTargetOf("cards.next-tab", none)).toBe(0);
    expect(tabTargetOf("cards.previous-tab", none)).toBe(3);
  });

  it("move to the next and previous tab, wrapping", () => {
    expect(tabTargetOf("cards.next-tab", handle(0))).toBe(1);
    expect(tabTargetOf("cards.next-tab", handle(1))).toBe(0);
    expect(tabTargetOf("cards.previous-tab", handle(0))).toBe(1);
  });
});

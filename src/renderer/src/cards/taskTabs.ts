import * as m from "@shared/i18n/messages.generated";
import {
  ACTIVITY_TAB_LABEL,
  browserTabLabel,
  CARDS_TAB_LABEL,
  type TaskBrowserFact,
} from "@shared/taskBrowser";
import { taskFilesOf } from "@shared/taskFiles";
import type { TaskDetail, TaskView } from "@shared/tasks";
import { type RecordView, taskEntryFrom } from "../app/stack";
import { useShellStore } from "../app/store";

export { ACTIVITY_TAB_LABEL, CARDS_TAB_LABEL };

/**
 * The tabs of a task's card (docs/task-card-tabs.md; INF-2261, the
 * captain's tab order, with Files after Cards on INF-9315 and Timeline next
 * to Info on the plan for outside request #457): Info first, Timeline once
 * the record has a line, then
 * Cards with how many once the task showed one, Files with how many once a
 * card held a file, picture, recording or sound clip, Activity once it has a
 * line, Crewmate once a crewmate has run it, then one Browser tab per page
 * the task's browser holds, each reading Browser and the page's title. A task
 * with nothing but Info has no tabs to switch between.
 */
export type TaskTab =
  | { kind: "info"; label: string }
  | { kind: "timeline"; label: string }
  | { kind: "cards"; label: string; count: number }
  | { kind: "files"; label: string; count: number }
  | { kind: "activity"; label: string }
  | { kind: "crewmate"; label: string }
  | { kind: "browser"; label: string; page: number };

export type ShownTab = TaskTab["kind"];

export type { RecordView };

/** Whether a tab is one of the record's own views, drawn by the record entry. */
export const isRecordView = (kind: ShownTab): kind is RecordView =>
  kind === "info" ||
  kind === "timeline" ||
  kind === "cards" ||
  kind === "files" ||
  kind === "activity";

/** Each tab's label is worded when it is read, so it follows the window's language. */
export const INFO_TAB: TaskTab = {
  kind: "info",
  get label() {
    return m.taskTabInfo();
  },
};
export const TIMELINE_TAB: TaskTab = {
  kind: "timeline",
  get label() {
    return m.taskTabTimeline();
  },
};
export const ACTIVITY_TAB: TaskTab = {
  kind: "activity",
  get label() {
    return m.taskTabActivity();
  },
};
export const CREWMATE_TAB: TaskTab = {
  kind: "crewmate",
  get label() {
    return m.taskTabCrewmate();
  },
};

/** Whether a task has a Crewmate tab: a crewmate has started on it, so it has a session to read. */
export const hasCrewmateTab = (task: Pick<TaskView, "startedAt">): boolean =>
  task.startedAt !== null;

/** What decides a task's tabs besides its browser: each tab appears once it has something to show. */
export type TaskTabFacts = {
  /** A crewmate has run the task (`hasCrewmateTab`). */
  crewmate: boolean;
  /** How many cards the task showed, open and past. */
  cards: number;
  /** How many items the task's Files tab lists (`taskFilesOf`). */
  files: number;
  /** The task's record holds an Activity line. */
  activity: boolean;
  /** The task's read carries where its time went (`TaskDetail.time`). */
  timeline: boolean;
};

export const NO_TAB_FACTS: TaskTabFacts = {
  crewmate: false,
  cards: 0,
  files: 0,
  activity: false,
  timeline: false,
};

export function taskTabFactsOf(
  detail: Pick<TaskDetail, "startedAt" | "cards" | "activityLog" | "timeline" | "time">,
): TaskTabFacts {
  const activity = detail.activityLog.length > 0 || (detail.timeline?.length ?? 0) > 0;
  return {
    crewmate: hasCrewmateTab(detail),
    cards: detail.cards.length,
    files: taskFilesOf(detail.cards).count,
    activity,
    // Its time is read from the same records Activity reads, so it shows beside them.
    timeline: activity && detail.time !== undefined,
  };
}

/** The tabs a task's card draws, or none while it has nothing but Info to show. */
export function taskTabsOf(
  browser: TaskBrowserFact | undefined | null,
  facts: TaskTabFacts = NO_TAB_FACTS,
): TaskTab[] {
  const head: TaskTab[] = [INFO_TAB];
  if (facts.timeline) head.push(TIMELINE_TAB);
  if (facts.cards > 0) head.push({ kind: "cards", label: m.taskTabCards(), count: facts.cards });
  if (facts.files > 0) head.push({ kind: "files", label: m.taskTabFiles(), count: facts.files });
  if (facts.activity) head.push(ACTIVITY_TAB);
  if (facts.crewmate) head.push(CREWMATE_TAB);
  if (!browser) return head.length > 1 ? head : [];
  if (browser.state === "stopped")
    return [...head, { kind: "browser", label: m.cardBrowserWord(), page: 1 }];
  const pages = browser.pages && browser.pages.length > 1 ? browser.pages : null;
  if (!pages) return [...head, { kind: "browser", label: browserTabLabel(browser.title), page: 1 }];
  return [
    ...head,
    ...pages.map(
      (page, index): TaskTab => ({
        kind: "browser",
        label: browserTabLabel(page.title),
        page: index + 1,
      }),
    ),
  ];
}

/**
 * The place of the tab whose view is shown, or -1 when the strip has none:
 * Show Files from a card opens the record's Files view on a task whose cards
 * hold nothing, and no other tab may read as shown then.
 */
export function shownTabIndex(
  tabs: readonly TaskTab[],
  shown: ShownTab,
  browser: TaskBrowserFact | undefined | null,
): number {
  if (shown !== "browser") return tabs.findIndex((tab) => tab.kind === shown);
  const page = browser?.state === "open" ? (browser.page ?? 1) : 1;
  const at = tabs.findIndex((tab) => tab.kind === "browser" && tab.page === page);
  if (at >= 0) return at;
  return Math.max(
    0,
    tabs.findIndex((tab) => tab.kind === "browser"),
  );
}

/**
 * The enabled tab `step` places from `from`, wrapping, or null with nowhere
 * to go. A tab that is not `enabled` is skipped. From -1, no tab shown, every
 * tab is a place to go: the first going forward, the last going back.
 */
export function steppedTab(
  tabs: readonly TaskTab[],
  from: number,
  step: 1 | -1,
  enabled: (tab: TaskTab) => boolean,
): number | null {
  const origin = from >= 0 ? from : step === 1 ? -1 : tabs.length;
  const places = from >= 0 ? tabs.length - 1 : tabs.length;
  for (let n = 1; n <= places; n++) {
    const at = (((origin + step * n) % tabs.length) + tabs.length) % tabs.length;
    const tab = tabs[at];
    if (tab && enabled(tab)) return at;
  }
  return null;
}

/**
 * What the shown task card lends the window's commands while its strip is
 * mounted: the way to a tab, by place.
 */
export type TaskTabsHandle = {
  taskId: string;
  /** The tab whose view draws this strip. */
  shown: ShownTab;
  tabs: readonly TaskTab[];
  selected: number;
  enabled: (tab: TaskTab) => boolean;
  go: (index: number) => void;
};

/** Every strip a task's views have mounted, by the tab whose view draws it: the outgoing view's is still there during a swap. */
const lent = new Map<string, Map<ShownTab, TaskTabsHandle>>();
/** The newest strip a task lent, kept a moment after its view leaves. */
const recent = new Map<string, { handle: TaskTabsHandle; at: number }>();
/** How long a strip that left still tells the task's tabs, while the shown view's own read answers. */
const RECENT_MS = 3000;
/** How long a key's choice of a tab waits for the strip the swap draws to be shown. */
const TAB_FOCUS_MS = 1500;
/** When a key chose the tab, so the strip the swap draws takes focus with its ring; 0 for none. */
let focusTabUntil = 0;

export function lendTaskTabs(handle: TaskTabsHandle): () => void {
  const strips = lent.get(handle.taskId) ?? new Map<ShownTab, TaskTabsHandle>();
  strips.set(handle.shown, handle);
  lent.set(handle.taskId, strips);
  recent.set(handle.taskId, { handle, at: performance.now() });
  return () => {
    if (strips.get(handle.shown) === handle) strips.delete(handle.shown);
    if (strips.size === 0) lent.delete(handle.taskId);
    const last = recent.get(handle.taskId);
    if (last?.handle === handle) last.at = performance.now();
  };
}

export const lentTaskTabs = (taskId: string): TaskTabsHandle | undefined => {
  const strips = lent.get(taskId);
  if (!strips) return undefined;
  const newest = recent.get(taskId)?.handle;
  return newest && strips.get(newest.shown) === newest ? newest : [...strips.values()].pop();
};

/**
 * The tabs a command acts on for the card `shown` of `taskId`: that view's
 * own strip, or, while it has not drawn one yet (its read has not answered),
 * the task's tabs from another view's strip, with the place and the way to a
 * tab worked out from the shown view. A strip of an outgoing view never
 * speaks for the shown one.
 */
export function shownTaskTabs(taskId: string, shown: ShownTab): TaskTabsHandle | undefined {
  const own = lent.get(taskId)?.get(shown);
  if (own) return own;
  const last = recent.get(taskId);
  const other =
    lentTaskTabs(taskId) ??
    (last && performance.now() - last.at < RECENT_MS ? last.handle : undefined);
  if (!other) return undefined;
  const first = other.tabs.findIndex((tab) => tab.kind === shown);
  return {
    ...other,
    shown,
    selected: first,
    go: (index) => {
      const tab = other.tabs[index];
      if (!tab || index === first || !other.enabled(tab)) return;
      goToTab(taskId, tab, shown, true);
    },
  };
}

/**
 * Shows `tab` of a task from the view `shown`; a key's choice has the strip
 * the swap draws take focus. The task's entry keeps the card it was opened
 * from, so Hide on the next tab still returns to that card.
 */
export function goToTab(taskId: string, tab: TaskTab, shown: ShownTab, byKey: boolean): void {
  const shell = useShellStore.getState();
  const from = taskEntryFrom(shell, taskId);
  if (byKey && tab.kind !== shown) askTabFocus();
  if (tab.kind === "browser") {
    if (shown !== "browser") shell.openBrowserView(taskId, from);
    else void window.infinitary.browser.input(taskId, { kind: "page", page: tab.page });
  } else if (tab.kind === "crewmate") shell.openCrewmateView(taskId, from);
  else shell.openRecord(taskId, from, tab.kind);
}

export function askTabFocus(): void {
  focusTabUntil = performance.now() + TAB_FOCUS_MS;
}

export const tabFocusAsked = (): boolean => performance.now() < focusTabUntil;

/** A strip took the focus a key asked for. */
export function tabFocusDone(): void {
  focusTabUntil = 0;
}

/** The tab commands, which act on the shown task card's strip. */
export type TabCommand =
  | "cards.show-info"
  | "cards.show-timeline"
  | "cards.show-cards"
  | "cards.show-files"
  | "cards.show-activity"
  | "cards.show-crewmate"
  | "cards.show-browser"
  | "cards.next-tab"
  | "cards.previous-tab";

export function tabKindOf(command: TabCommand): ShownTab | null {
  if (command === "cards.show-info") return "info";
  if (command === "cards.show-timeline") return "timeline";
  if (command === "cards.show-cards") return "cards";
  if (command === "cards.show-files") return "files";
  if (command === "cards.show-activity") return "activity";
  if (command === "cards.show-crewmate") return "crewmate";
  if (command === "cards.show-browser") return "browser";
  return null;
}

export function tabTargetOf(command: TabCommand, handle: TaskTabsHandle): number | null {
  const { tabs, selected, enabled } = handle;
  if (command === "cards.next-tab") return steppedTab(tabs, selected, 1, enabled);
  if (command === "cards.previous-tab") return steppedTab(tabs, selected, -1, enabled);
  const wanted = tabKindOf(command);
  const shown = tabs[selected];
  if (shown?.kind === wanted) return null;
  const at = tabs.findIndex((tab) => tab.kind === wanted && enabled(tab));
  return at < 0 ? null : at;
}

export const tabTaskOf = (entry: {
  recordTaskId?: string | undefined;
  browserTaskId?: string | undefined;
  crewmateTaskId?: string | undefined;
}): string | undefined => entry.recordTaskId ?? entry.browserTaskId ?? entry.crewmateTaskId;

export const tabShownOf = (entry: {
  recordTaskId?: string | undefined;
  recordView?: RecordView | undefined;
  browserTaskId?: string | undefined;
  crewmateTaskId?: string | undefined;
}): ShownTab | undefined =>
  entry.recordTaskId
    ? (entry.recordView ?? "info")
    : entry.browserTaskId
      ? "browser"
      : entry.crewmateTaskId
        ? "crewmate"
        : undefined;

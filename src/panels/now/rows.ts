import type {
  PanelProject,
  PanelSummaryPart,
  PanelTaskBoard,
  PanelTaskRow,
} from "@infinitary/contracts";
import {
  closedPastWeek,
  foldForSearch,
  NOW_GROUP_TITLES,
  NOW_GROUPS,
  type NowGroup,
  nowGroupOf,
  nowGroupsOf,
  TASK_PRIORITY_GROUPS,
  type TaskPriorityGroup,
  taskPriorityGroupOf,
  taskStatusOf,
  WORKING_RESTS,
  type WorkingRest,
  workingCountsOf,
  workingRestOf,
} from "@infinitary/ui";
import * as m from "./messages.generated";
import type { NavGroup } from "./nav";
import {
  foundOnWords,
  ROW_CATCHING_UP,
  ROW_REACH_WORDS,
  ROW_START_LABEL,
  ROW_TRY_AGAIN_LABEL,
  ROW_WORDS,
} from "./words";

/**
 * What the Tasks panel lists, and how each row reads (task-system design
 * section 10, P4; the design skill's NowPanel). Pure, so the panel
 * (./panel.tsx) renders it and a unit test reads it. Which group a row is
 * in is the app's shared rule, from the panel library (`nowGroupsOf`): the
 * same one the task board names its lanes by.
 */

export { NOW_GROUPS, type NowGroup };

/**
 * `earlier` is the search's own group (FI3-579 piece 3): closed work the
 * board does not list, found only by typed words. `pinned` is the panel's
 * own group at its top (INF-3127): every task the captain pinned, whatever
 * its state, with its parts under it. Neither is a board group, so the
 * shared rule the board and the phone read (`nowGroupOf`) keeps its five.
 */
export type PanelGroup = "pinned" | NowGroup | "earlier";

export const PANEL_GROUPS: readonly PanelGroup[] = ["pinned", ...NOW_GROUPS, "earlier"];

export const PANEL_GROUP_LABELS: Readonly<Record<PanelGroup, string>> = {
  get pinned() {
    return m.nowPanelGroupPinned();
  },
  get waiting() {
    return NOW_GROUP_TITLES.waiting;
  },
  get working() {
    return NOW_GROUP_TITLES.working;
  },
  get queued() {
    return NOW_GROUP_TITLES.queued;
  },
  get backlog() {
    return NOW_GROUP_TITLES.backlog;
  },
  get landed() {
    return NOW_GROUP_TITLES.landed;
  },
  get earlier() {
    return m.nowPanelGroupEarlier();
  },
};

export const OPEN_BY_DEFAULT: ReadonlySet<PanelGroup> = new Set([
  "pinned",
  "waiting",
  "working",
  "queued",
  "earlier",
]);

/** How deep a child row indents at most. */
export const MAX_DEPTH = 3;

export type NowRow = {
  task: PanelTaskRow;
  group: PanelGroup;
  depth: number;
  /** Where a row in Pinned would list otherwise (INF-3127): its Start and wait line follow it. */
  home?: NowGroup | null;
  /** A Working row resting at the group's end (`workingRestOf`), under that rest's sub-line. */
  rest?: WorkingRest;
};

/**
 * The pressed tag (design skill NowPanel, "Tags"): a tag's id, `NO_TAG` for
 * the tasks that carry none, or null for All tags.
 */
export type TagFilter = string | null;

/** The No tag chip's value; a tag's id is never this (`tag-` and a uuid). */
export const NO_TAG = "none";

export type NowFilter = { query: string; projectId: string | null; tag?: TagFilter };

type StartMarks = {
  startAttempt?: { phase: "preparing" | "checking" };
  startNotice?: { reason: string };
};

function startMarks(task: PanelTaskRow): StartMarks {
  return task as PanelTaskRow & StartMarks;
}

/** Whether the task's last start failed (Could not start), so it waits in Backlog for Try again. */
export function startFailed(task: PanelTaskRow): boolean {
  return startMarks(task).startNotice != null;
}

/**
 * Backlog's order (INF-8181's plan, the captain's answer "First in
 * Backlog"): tasks whose start failed first, since someone already pressed
 * Start on them, then by priority, then oldest first.
 */
export function backlogOrder(a: PanelTaskRow, b: PanelTaskRow): number {
  return (
    Number(startFailed(b)) - Number(startFailed(a)) ||
    a.priority - b.priority ||
    a.createdAt - b.createdAt
  );
}

/**
 * The one dim word a row may carry. A crew filing reads "found on X"; work
 * waiting on its checks reads "checks", or "batch" for a pending batch status;
 * work resting on someone outside names who, work the captain put off
 * reads "put off", and a task assigned to the first mate reads "first mate".
 */
export function wordOf(task: PanelTaskRow): string {
  const marks = startMarks(task);
  if (
    marks.startAttempt?.phase === "preparing" ||
    marks.startAttempt?.phase === "checking" ||
    task.activity === "starting"
  ) {
    return ROW_WORDS.starting;
  }
  if (marks.startNotice) return ROW_WORDS.couldNotStart;
  // The row shows no reason, so the checks watch says itself (INF-676), and
  // so does a started crewmate idle on the tasks it waits on (INF-38): the
  // row's margin arrow points at them and its summary names each one.
  const rest = restWordOf(task);
  if (rest) return rest;
  const reading = task.status === "active" ? taskStatusOf(task) : null;
  if (reading?.wait === "batch") return ROW_WORDS.batch;
  if (reading?.wait === "checks") return ROW_WORDS.checks;
  if (reading?.waitsOn) return ROW_WORDS.waiting;
  if (task.status !== "open") return "";
  if (task.flags.blocked) return ROW_WORDS.blocked;
  if (task.flags.held) return ROW_WORDS.held;
  // A task assigned to the first mate, handed or not, says whose it is (the
  // captain's answer on INF-8452's review: "Show it under Working, marked
  // first mate, Start off"); a wait still says itself first.
  if (task.firstmate) return ROW_WORDS.firstmate;
  if (task.foundOn) return foundOnWords(task.foundOn);
  return "";
}

/** What a resting row's posture says of who holds its next move. */
type RestPosture = { workPosture?: { maintainers?: boolean; outside?: string } };

/** A resting row's word: the maintainers, the outside owner's own words, or "put off". */
function restWordOf(task: PanelTaskRow): string {
  const rest = workingRestOf(task);
  if (rest === "you") return ROW_WORDS.putOff;
  if (rest !== "others") return "";
  const posture = (task as PanelTaskRow & RestPosture).workPosture;
  return posture?.maintainers ? ROW_WORDS.maintainers : (posture?.outside ?? "");
}

/** A backlog row's Start: its words, and why it cannot start now, or null when it can. */
export type RowStart = { label: string; reason: string | null };

/**
 * The Start a backlog row offers on rest (INF-1663, the captain's direction
 * A on INF-1662): the record's own Start, read from the move the row already
 * carries (`moves`, the record's rule), so the row starts exactly what the
 * record would, and says the record's reason where it cannot. Null on a row
 * with no moves: a decision, a question, or an older home.
 */
export function rowStartOf(task: PanelTaskRow): RowStart | null {
  const allowance = task.moves?.["start-task"];
  if (!allowance) return null;
  return {
    label: startMarks(task).startNotice ? ROW_TRY_AGAIN_LABEL : ROW_START_LABEL,
    reason: allowance.ok ? null : allowance.text,
  };
}

/** Crew-filed rows in this group the captain has not opened. */
export function newFilingCount(rows: readonly NowRow[]): number {
  return rows.filter((row) => row.task.filingNew).length;
}

/** The project's display name, for a row's label. */
export function projectNameOf(board: Pick<PanelTaskBoard, "projects">, task: PanelTaskRow): string {
  return board.projects.find((project) => project.id === task.projectId)?.name ?? "";
}

/**
 * What a row says after its title about its computer: nothing while it can
 * take work; otherwise why not - updating, out of reach, connecting, taking no new
 * work, or connected and still catching up with the task. The row names
 * neither its project nor its computer: the summary and the record do.
 */
export type RowTrailing = {
  /** The row says its reach word: updating, out of reach, connecting or catching up. */
  outOfReach: boolean;
  connecting: boolean;
  /** Its computer is connected and this Mac is still catching up with the task; absent otherwise. */
  catchingUp?: true;
  reach: string;
};

/** The words a row ends with: what a row's paint reads, so a row paints again only when the task changed. */
export function rowTrailing(task: PanelTaskRow): RowTrailing {
  // Its computer being updated reads updating, muted as connecting is (`computer-updating.md`).
  const updating = task.place?.reach !== undefined && task.place.updating === true;
  const connecting = updating || task.place?.reach === "connecting";
  // Connected and catching up is in reach: the row says catching up, never out of reach.
  const catchingUp =
    !updating && task.place?.reach === "in-reach" && task.place.catchingUpSince !== undefined;
  return {
    outOfReach:
      updating ||
      catchingUp ||
      (task.place?.reach !== undefined && task.place.reach !== "in-reach"),
    connecting,
    ...(catchingUp ? { catchingUp: true as const } : {}),
    reach: updating
      ? task.place?.restarting
        ? ROW_REACH_WORDS.restarting
        : ROW_REACH_WORDS.updating
      : catchingUp
        ? ROW_CATCHING_UP
        : connecting
          ? ROW_REACH_WORDS.connecting
          : task.place?.noNewWork
            ? ROW_REACH_WORDS.noNewWork
            : ROW_REACH_WORDS.away,
  };
}

/**
 * The groups of a board, read once per board: the panel reads them for its
 * rows, its project chips and the newest listed write on every push, and
 * a push's board holds its identity until the next change (INF-2105).
 */
const groupsByBoard = new WeakMap<PanelTaskBoard, ReadonlyMap<string, NowGroup | null>>();

function groupsOf(board: PanelTaskBoard): ReadonlyMap<string, NowGroup | null> {
  let groups = groupsByBoard.get(board);
  if (!groups) {
    // Work closed before the board's week lists in no done · 7d group, such
    // as a plan the board holds as the parent of open parts (`closedPastWeek`).
    const grouped = nowGroupsOf(board);
    for (const task of board.tasks)
      if (grouped.get(task.id) === "landed" && closedPastWeek(task, board.at))
        grouped.set(task.id, null);
    groups = grouped;
    groupsByBoard.set(board, groups);
  }
  return groups;
}

/** Whether a task carries the pressed tag; every task does while none is pressed. */
export function carriesTag(task: PanelTaskRow, tag: TagFilter | undefined): boolean {
  if (tag == null) return true;
  if (tag === NO_TAG) return (task.tags ?? []).length === 0;
  return (task.tags ?? []).some((carried) => carried.id === tag);
}

function matches(task: PanelTaskRow, filter: NowFilter): boolean {
  if (filter.projectId && task.projectId !== filter.projectId) return false;
  if (!carriesTag(task, filter.tag)) return false;
  const q = foldForSearch(filter.query.trim());
  if (!q) return true;
  return foldForSearch(task.title).includes(q) || foldForSearch(task.key).includes(q);
}

export function isPinned(task: PanelTaskRow): boolean {
  return task.pinnedAt !== undefined;
}

/**
 * Whether the row stands for a task at all: a minimized card with no task
 * behind it lists among the tasks, but there is nothing to pin, open or
 * move - only its card to show.
 */
export function isCardOnly(task: PanelTaskRow): boolean {
  return !task.key && Boolean(task.minimizedCardId);
}

/** What a row offers while the pointer or the keyboard rests on it: its Start, and Pin or Unpin. */
export type RowControls = { start: RowStart | null; pin: "pin" | "unpin" | null };

/**
 * The controls a row of a panel that moves tasks shows on rest: a backlog
 * row's Start (INF-1663), a pinned task's too when it would list in the
 * backlog (INF-3127), then the pin on every row with a task behind it,
 * whatever its state: Pin, or Unpin on a pinned task. The phone's long press
 * offers each of them (scripts/generate-phone-scene.ts records them).
 */
export function rowControlsOf(
  task: PanelTaskRow,
  group: PanelGroup,
  home?: NowGroup | null,
): RowControls {
  return {
    start: group === "backlog" || home === "backlog" ? rowStartOf(task) : null,
    pin: isCardOnly(task) ? null : isPinned(task) ? "unpin" : "pin",
  };
}

/**
 * Rows per group: sorted by priority then age (landed newest first, and
 * Backlog's failed starts first, `backlogOrder`), a child placed under its
 * parent when both are in the same group. A pinned
 * task lists in Pinned, whatever its state or age, by priority, then in the
 * order it was pinned, newest last (INF-3127, INF-11097's question 2), and
 * its parts move there with it, under it (INF-3512, `pinnedRowsOf`); each
 * task lists once.
 */
export function rowsOf(board: PanelTaskBoard, filter: NowFilter): Map<PanelGroup, NowRow[]> {
  const taskGroups = groupsOf(board);
  const pinned = pinnedRowsOf(board, taskGroups, filter);
  const byGroup = new Map<NowGroup, PanelTaskRow[]>();
  const groupById = new Map<string, NowGroup>();
  for (const task of board.tasks) {
    if (pinned.held.has(task.id)) continue;
    const group = taskGroups.get(task.id) ?? null;
    if (!group || !matches(task, filter)) continue;
    groupById.set(task.id, group);
    const list = byGroup.get(group) ?? [];
    list.push(task);
    byGroup.set(group, list);
  }
  const rows = new Map<PanelGroup, NowRow[]>();
  if (pinned.rows.length > 0) rows.set("pinned", pinned.rows);
  for (const [group, tasks] of byGroup) {
    tasks.sort((a, b) =>
      group === "landed"
        ? (b.closedAt ?? 0) - (a.closedAt ?? 0)
        : group === "backlog"
          ? backlogOrder(a, b)
          : a.priority - b.priority || a.createdAt - b.createdAt,
    );
    const childrenOf = new Map<string, PanelTaskRow[]>();
    const roots: PanelTaskRow[] = [];
    for (const task of tasks) {
      if (task.parentId !== null && groupById.get(task.parentId) === group) {
        const siblings = childrenOf.get(task.parentId) ?? [];
        siblings.push(task);
        childrenOf.set(task.parentId, siblings);
      } else {
        roots.push(task);
      }
    }
    const ordered: NowRow[] = [];
    const place = (task: PanelTaskRow, depth: number, rest?: WorkingRest) => {
      ordered.push({ task, group, depth: Math.min(depth, MAX_DEPTH), ...(rest ? { rest } : {}) });
      for (const child of childrenOf.get(task.id) ?? []) place(child, depth + 1, rest);
    };
    for (const { root, rest } of restingLast(roots, childrenOf, group === "working"))
      place(root, 0, rest ?? undefined);
    rows.set(group, ordered);
  }
  return rows;
}

/**
 * Roots in their order, the ones that rest moved last when `rests` holds
 * (Working, in the Tasks list and on the board), each rest in WORKING_RESTS
 * order. A part stays under its parent, so a tree rests only when every live
 * row in it rests the same way (INF-7344).
 */
export function restingLast(
  roots: readonly PanelTaskRow[],
  childrenOf: ReadonlyMap<string, readonly PanelTaskRow[]>,
  rests: boolean,
): { root: PanelTaskRow; rest: WorkingRest | null }[] {
  if (!rests) return roots.map((root) => ({ root, rest: null }));
  const restOfTree = (task: PanelTaskRow): WorkingRest | null => {
    const own = workingRestOf(task);
    if (own === null) return null;
    for (const child of childrenOf.get(task.id) ?? []) if (restOfTree(child) !== own) return null;
    return own;
  };
  const marked = roots.map((root) => ({ root, rest: restOfTree(root) }));
  return [
    ...marked.filter((one) => one.rest === null),
    ...WORKING_RESTS.flatMap((rest) => marked.filter((one) => one.rest === rest)),
  ];
}

/**
 * The Pinned rows, and every task they hold, which lists in no other group.
 * The captain's words (INF-3512): "when pinning a parent task, i think all child tasks
 * should move with it into the pinned section (only at presentation layer,
 * child tasks aren't really "pinned" in their data)". So a pinned task's
 * parts, and theirs, list under it here, by priority then age, and leave
 * their own groups, each still reading as unpinned; only parts some group
 * would list come along. A part pinned itself lists once, under its pinned
 * parent. A search narrows Pinned like any group: a part whose parent it
 * hides moves up in its place. A finished part stays in Done (the captain's
 * words: "in the pinned section of the tasks panel, we should not show
 * already completed children that aren't pinned themselves"), as a working
 * tree's finished parts do.
 */
function pinnedRowsOf(
  board: PanelTaskBoard,
  groups: ReadonlyMap<string, NowGroup | null>,
  filter: NowFilter,
): { rows: NowRow[]; held: ReadonlySet<string> } {
  const pins = board.tasks.filter(isPinned);
  if (pins.length === 0) return { rows: [], held: new Set() };
  // INF-11097's plan, the captain's answer to question 2: "By priority, then
  // the order you pinned them"; the phone's PhoneTaskList ranks them alike.
  pins.sort((a, b) => a.priority - b.priority || (a.pinnedAt ?? 0) - (b.pinnedAt ?? 0));
  const byId = new Map(board.tasks.map((task) => [task.id, task]));
  const partsOf = new Map<string, PanelTaskRow[]>();
  for (const task of board.tasks) {
    if (task.parentId === null) continue;
    const parts = partsOf.get(task.parentId) ?? [];
    parts.push(task);
    partsOf.set(task.parentId, parts);
  }
  for (const parts of partsOf.values())
    parts.sort((a, b) => a.priority - b.priority || a.createdAt - b.createdAt);
  // Whether a parent, or one of its own parents, is pinned: then the task lists under it.
  const pinnedAbove = (task: PanelTaskRow) => {
    const seen = new Set([task.id]);
    for (let up = task.parentId; up !== null && !seen.has(up); ) {
      seen.add(up);
      const parent = byId.get(up);
      if (!parent) return false;
      if (isPinned(parent)) return true;
      up = parent.parentId;
    }
    return false;
  };
  const rows: NowRow[] = [];
  const held = new Set<string>();
  const placed = new Set<string>();
  const place = (task: PanelTaskRow, depth: number) => {
    if (placed.has(task.id)) return;
    placed.add(task.id);
    const home = groups.get(task.id) ?? null;
    // A finished part lists in Done; its own parts move up in its place.
    const finished = home === "landed" && !isPinned(task);
    if (!finished) held.add(task.id);
    const shown = !finished && (isPinned(task) || home !== null) && matches(task, filter);
    if (shown) rows.push({ task, group: "pinned", depth: Math.min(depth, MAX_DEPTH), home });
    for (const part of partsOf.get(task.id) ?? []) place(part, shown ? depth + 1 : depth);
  };
  for (const task of pins) if (!pinnedAbove(task)) place(task, 0);
  // Pinned tasks whose parents only name each other have no top; they still list.
  for (const task of pins) place(task, 0);
  return { rows, held };
}

/**
 * The `earlier` rows for typed words: what the app found (closed beyond the
 * board's window, or dropped), minus any row the panel already lists,
 * narrowed by the project chip, newest closed first. Nothing without words.
 */
export function earlierRowsOf(
  found: readonly PanelTaskRow[],
  listed: ReadonlyMap<PanelGroup, NowRow[]>,
  filter: NowFilter,
): NowRow[] {
  if (!filter.query.trim()) return [];
  const shown = new Set([...listed.values()].flatMap((rows) => rows.map((row) => row.task.id)));
  return found
    .filter(
      (task) =>
        !shown.has(task.id) &&
        (!filter.projectId || task.projectId === filter.projectId) &&
        carriesTag(task, filter.tag),
    )
    .sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0))
    .map((task) => ({ task, group: "earlier" as const, depth: 0 }));
}

export function hasSingleRegisteredRepoProject(board: PanelTaskBoard): boolean {
  return (
    board.projects.filter((project) => project.repo !== null && !project.archived).length === 1
  );
}

export type ProjectChip = { id: string | null; key: string };

/**
 * The project chips: the project key as the filter handle, only for
 * non-archived projects with rows, and only when more than one has any.
 */
export function projectChipsOf(board: PanelTaskBoard): ProjectChip[] {
  const groups = groupsOf(board);
  const withRows = new Set(
    board.tasks
      .filter((task) => groups.get(task.id) != null || isPinned(task))
      .map((task) => task.projectId),
  );
  const projects = board.projects.filter(
    (project) => !project.archived && withRows.has(project.id),
  );
  if (projects.length < 2) return [];
  return [
    { id: null, key: m.nowPanelBoardAllProjects() },
    ...projects.map((p) => ({ id: p.id, key: p.key })),
  ];
}

/**
 * The project whose tags apply (design skill NowPanel, "Tags"): the one in
 * focus while it has tags, or with none in focus the only project that has
 * any; otherwise none, and no tag row shows.
 */
export function tagProjectOf(
  board: Pick<PanelTaskBoard, "projects">,
  projectId: string | null,
): PanelProject | null {
  if (projectId !== null) {
    const focused = board.projects.find((project) => project.id === projectId);
    return focused && (focused.tags ?? []).length > 0 ? focused : null;
  }
  const tagged = board.projects.filter(
    (project) => !project.archived && (project.tags ?? []).length > 0,
  );
  return tagged.length === 1 ? (tagged[0] ?? null) : null;
}

/** Why no tags apply now, in the panel's words: what command search and the dim By tag say. */
export function noTagsWhy(
  board: Pick<PanelTaskBoard, "projects">,
  projectId: string | null,
): string {
  const focused =
    projectId === null ? null : board.projects.find((project) => project.id === projectId);
  if (focused) return m.nowPanelTagsNoneYet({ project: focused.key });
  const tagged = board.projects.filter(
    (project) => !project.archived && (project.tags ?? []).length > 0,
  );
  return tagged.length === 0 ? m.nowPanelTagsNoProject() : m.nowPanelTagsChooseProject();
}

/** A chip of the tag row: All tags (`id` null, no count), a tag, or No tag. */
export type TagChip = { id: TagFilter; name: string; count: number | null };

/**
 * The tag row: All tags, every tag of the project alphabetically, even at
 * 0, then No tag. A count is how many open tasks pressing the chip would
 * list, after the project and the typed words; nothing while no tags apply.
 */
export function tagChipsOf(board: PanelTaskBoard, filter: NowFilter): TagChip[] {
  const project = tagProjectOf(board, filter.projectId);
  if (!project) return [];
  const listed = new Map<string, PanelTaskRow>();
  for (const rows of rowsOf(board, { ...filter, tag: null }).values())
    for (const { task } of rows)
      if (task.status === "open" || task.status === "active") listed.set(task.id, task);
  const open = [...listed.values()];
  const count = (tag: string) => open.filter((task) => carriesTag(task, tag)).length;
  return [
    { id: null, name: m.nowPanelAllTags(), count: null },
    ...(project.tags ?? []).map((tag) => ({ id: tag.id, name: tag.name, count: count(tag.id) })),
    { id: NO_TAG, name: m.nowPanelNoTag(), count: count(NO_TAG) },
  ];
}

/** A tag group's key: `tag:` and the tag's id, or `tag:none` for No tag. */
export type TagGroupKey = `tag:${string}`;

/** A priority group's key: `priority:` and its level, urgent, high, normal or low. */
export type PriorityGroupKey = `priority:${TaskPriorityGroup}`;

/**
 * A group gathered from the status groups (`gatheredRowsOf`) while grouping
 * by tag or by priority: it lists its tasks flat, folds on a press of its
 * heading and draws a bar while folded.
 */
export type GatheredGroupKey = TagGroupKey | PriorityGroupKey;

/** A group of the list: one of the panel's own, or a gathered one while grouping by tag or priority. */
export type ListGroup = PanelGroup | GatheredGroupKey;

export const tagGroupKey = (tag: string): TagGroupKey => `tag:${tag}`;

export const priorityGroupKey = (level: TaskPriorityGroup): PriorityGroupKey => `priority:${level}`;

export function isTagGroup(group: ListGroup): group is TagGroupKey {
  return group.startsWith("tag:");
}

export function isPriorityGroup(group: ListGroup): group is PriorityGroupKey {
  return group.startsWith("priority:");
}

export function isGatheredGroup(group: ListGroup): group is GatheredGroupKey {
  return isTagGroup(group) || isPriorityGroup(group);
}

/** A priority group's level: what its key names after `priority:`. */
export function priorityGroupLevel(group: PriorityGroupKey): TaskPriorityGroup {
  return group.slice("priority:".length) as TaskPriorityGroup;
}

/** How Tasks orders its groups: by what happens next, by tag, or by priority (Group tasks). */
export type Grouping = "status" | "tag" | "priority";

/** The panel store's key for the Group tasks choice. */
export const GROUPING_KEY = "grouping";

export function groupingOf(value: unknown): Grouping {
  return value === "tag" || value === "priority" ? value : "status";
}

/** The panel store's key for the tag groups a press opened; every one starts folded. */
export const OPEN_TAG_GROUPS_KEY = "openTagGroups";

export function openTagGroupsOf(value: unknown): TagGroupKey[] {
  return Array.isArray(value)
    ? value.filter((key): key is TagGroupKey => typeof key === "string" && key.startsWith("tag:"))
    : [];
}

/**
 * The panel store's key for the priority groups as last pressed open; until
 * the first press, urgent and high start open and normal and low folded
 * (INF-11097's plan, the captain's answer B to question 1).
 */
export const OPEN_PRIORITY_GROUPS_KEY = "openPriorityGroups";

export const PRIORITY_GROUPS_OPEN_FIRST: readonly PriorityGroupKey[] = [
  "priority:urgent",
  "priority:high",
];

export function openPriorityGroupsOf(value: unknown): PriorityGroupKey[] {
  if (!Array.isArray(value)) return [...PRIORITY_GROUPS_OPEN_FIRST];
  const keys = new Set<string>(TASK_PRIORITY_GROUPS.map(priorityGroupKey));
  return value.filter((key): key is PriorityGroupKey => typeof key === "string" && keys.has(key));
}

/** A gathered group: its key, its heading's words, and its rows in order. */
export type GatheredGroup<Key extends GatheredGroupKey = GatheredGroupKey> = {
  group: Key;
  name: string;
  rows: NowRow[];
};

export type TagGroup = GatheredGroup<TagGroupKey>;

export type PriorityGroup = GatheredGroup<PriorityGroupKey>;

/** The status groups a gathered group takes its rows from, in the order it lists them. */
const GATHERED_SOURCES: readonly NowGroup[] = ["waiting", "working", "queued", "backlog"];

/**
 * Every task waiting on you, working, queued or in the backlog, once, flat,
 * nearest first - waiting on you, working, queued, then backlog, each in its
 * status group's own order - each row keeping the group it would list in by
 * status, so it reads as it does there. Pinned and Done keep their rows, so
 * a pinned task lists there alone.
 */
export function gatheredRowsOf(rows: ReadonlyMap<PanelGroup, NowRow[]>): NowRow[] {
  const seen = new Set<string>();
  const source: NowRow[] = [];
  for (const group of GATHERED_SOURCES) {
    for (const row of rows.get(group) ?? []) {
      if (seen.has(row.task.id)) continue;
      seen.add(row.task.id);
      source.push({ ...row, depth: 0 });
    }
  }
  return source;
}

/**
 * The groups Tasks lists by tag (design skill NowPanel, "By tag"): one per
 * tag of the project that a gathered task carries (`gatheredRowsOf`),
 * alphabetically, then No tag; a task with two tags lists under both. Each
 * group ranks its rows by priority first (INF-11097's plan, the captain's
 * words "even in other grouping, we should use priority to rank within each
 * group"), then in the gathered order: waiting on you, working, queued,
 * backlog, oldest first.
 */
export function tagGroupsOf(
  rows: ReadonlyMap<PanelGroup, NowRow[]>,
  project: Pick<PanelProject, "tags">,
): TagGroup[] {
  // A stable sort, so the gathered order breaks each tie of priority.
  const source = gatheredRowsOf(rows).sort((a, b) => a.task.priority - b.task.priority);
  const groups: TagGroup[] = [];
  for (const tag of project.tags ?? []) {
    const tagged = source.filter((row) => carriesTag(row.task, tag.id));
    if (tagged.length > 0)
      groups.push({ group: tagGroupKey(tag.id), name: tag.name, rows: tagged });
  }
  const untagged = source.filter((row) => carriesTag(row.task, NO_TAG));
  if (untagged.length > 0)
    groups.push({ group: tagGroupKey(NO_TAG), name: m.nowPanelNoTag(), rows: untagged });
  return groups;
}

/**
 * The groups Tasks lists by priority (design skill NowPanel, "By priority"):
 * urgent, high, normal and low, each listing every gathered task of its
 * level (`gatheredRowsOf`) once, in the gathered order; a task whose number
 * reads no level, such as a card put away with no task, lists under normal.
 * A level no task holds has no group.
 */
export function priorityGroupsOf(
  rows: ReadonlyMap<PanelGroup, NowRow[]>,
  words: (level: TaskPriorityGroup) => string,
): PriorityGroup[] {
  const source = gatheredRowsOf(rows);
  return TASK_PRIORITY_GROUPS.flatMap((level) => {
    const listed = source.filter((row) => taskPriorityGroupOf(row.task.priority) === level);
    return listed.length > 0
      ? [{ group: priorityGroupKey(level), name: words(level), rows: listed }]
      : [];
  });
}

/**
 * A folded gathered group's bar: one segment per task in the group's order,
 * waiting on you in blue, working in ember and the rest as outlines, the
 * colors of a collapsed task's parts bar (`partsBarOf`).
 */
export function gatheredGroupBarOf(group: GatheredGroup): PartSegment[] {
  return group.rows.map(({ task, group: home }) => ({
    state: home === "waiting" ? "waiting" : home === "working" ? "working" : "rest",
    id: task.id,
  }));
}

/**
 * The rows a gathered group still lists while folded (the captain's choice
 * 1b on INF-6803's plan, kept for priority groups by INF-11097's): its tasks
 * waiting on you, so no decision hides behind a fold, as a collapsed task
 * never hides a part waiting on you (`foldRows`).
 */
export function foldedGatheredRowsOf(rows: readonly NowRow[]): NowRow[] {
  return rows.filter((row) => row.group === "waiting");
}

/**
 * The rows a folded group still lists: a gathered group's tasks waiting on
 * you (`foldedGatheredRowsOf`), and Backlog's tasks whose start failed
 * (INF-8181's plan, the captain's answer "First in Backlog: the board's
 * column and list, and the panel's group even while folded"), so the count
 * the collapsed header says is a row the panel shows.
 */
export function foldedRowsOf(group: ListGroup, rows: readonly NowRow[]): NowRow[] {
  if (isGatheredGroup(group)) return foldedGatheredRowsOf(rows);
  return group === "backlog" ? rows.filter((row) => startFailed(row.task)) : [];
}

/**
 * Tasks' groups by tag or by priority, from its groups by status: Pinned,
 * the gathered groups, then Done and Earlier matches. Waiting on you,
 * Working, Queued and Backlog have no group of their own; their tasks list
 * in the gathered groups (`tagGroupsOf`, `priorityGroupsOf`). A tag group's
 * rows take nav keys of their group, since a task with two tags lists
 * twice; a priority group's rows keep plain ones, since each lists once.
 */
export function gatheredNavGroupsOf(
  byStatus: readonly NavGroup[],
  gathered: readonly GatheredGroup[],
  isOpen: (group: GatheredGroupKey) => boolean,
): NavGroup[] {
  const kept = (groups: readonly PanelGroup[]) =>
    byStatus.filter(({ group }) => groups.includes(group as PanelGroup));
  const listed = gathered.map(({ group, rows }) => ({
    group,
    open: isOpen(group),
    collapsible: true,
    taskIds: rows.map((row) => row.task.id),
    foldedTaskIds: foldedGatheredRowsOf(rows).map((row) => row.task.id),
    byTag: isTagGroup(group),
  }));
  return [...kept(["pinned"]), ...listed, ...kept(["landed", "earlier"])];
}

/** The newest write among the rows the panel lists, for the lag measure. */
export function newestListedWrite(board: PanelTaskBoard): number {
  const groups = groupsOf(board);
  let newest = 0;
  for (const task of board.tasks) {
    if ((groups.get(task.id) != null || isPinned(task)) && task.updatedAt > newest)
      newest = task.updatedAt;
  }
  return newest;
}

/**
 * Whether the panel is on its rail: while the board has a row it lists, or
 * the record of an ask - the welcome's, on a new profile, so the words "Every
 * ask gets a record here" point at something from the welcome on (FI3-1164).
 * An `operation` row alone, the trail of an app change, docks nothing.
 */
export function onRail(board: PanelTaskBoard): boolean {
  return (
    leftOutDone(board) > 0 ||
    board.tasks.some(
      (task) => nowGroupOf(task) !== null || task.kind !== "operation" || isPinned(task),
    )
  );
}

/**
 * How many Done rows a board read without its closed rows left out
 * (`closedLeftOut`), in one project or in all: the Done group counts them
 * before the panel reads them, and reads them when it opens.
 */
export function leftOutDone(board: PanelTaskBoard, projectId: string | null = null): number {
  const done = board.closedLeftOut?.done;
  if (!done) return 0;
  if (projectId !== null) return done[projectId]?.length ?? 0;
  return Object.values(done).reduce((count, ids) => count + ids.length, 0);
}

/**
 * What the collapsed panel says it holds, in order of who moves next
 * (INF-8181's plan): how many tasks wait on the captain, the part that
 * matters while any do, how many could not start while any could not, and
 * how many are working now and, while any are, how many stand idle. A zero
 * waiting count is said only on rest while any task could not start, so the
 * narrowest rail still draws that news. Each task counts by its own state
 * (`workingCountsOf`): a parent the Working group shows only beside a working
 * child counts as itself (FI3-1049), a task resting at Working's end counts
 * in none, and the rest of Working splits by its row's mark, ember working
 * now and cyan idle (INF-9261).
 * Focused on a project, only its tasks count, as the top bar's pill counts
 * them (src/shared/projectFocus.ts).
 */
export function failedStartCount(tasks: readonly PanelTaskRow[]): number {
  return tasks.filter(startFailed).length;
}

export function summaryOf(
  board: PanelTaskBoard,
  projectId: string | null = null,
): PanelSummaryPart[] {
  const tasks =
    projectId === null ? board.tasks : board.tasks.filter((task) => task.projectId === projectId);
  const { waiting, working, idle } = workingCountsOf(tasks);
  const failed = failedStartCount(tasks);
  return [
    {
      text: m.nowPanelSummaryWaiting({ count: waiting }),
      ...(waiting > 0 ? { strong: true } : failed > 0 ? { onRest: true } : {}),
    },
    ...(failed > 0 ? [{ text: m.nowPanelSummaryFailed({ count: failed }) }] : []),
    { text: m.nowPanelSummaryWorking({ count: working }) },
    ...(idle > 0 ? [{ text: m.nowPanelSummaryIdle({ count: idle }) }] : []),
  ];
}

/**
 * How far a task's parts are along (INF-3823's plan, direction B, the
 * captain's choice "Every task filed under it, reviews and dropped ones
 * included, as the app counts today"): every task filed under it, finished
 * or dropped ones counted as finished, from the row's own counts. Null on a
 * task with no parts.
 */
export function partsCountOf(task: PanelTaskRow): { closed: number; total: number } | null {
  const { closed, total } = task.children;
  return total > 0 ? { closed, total } : null;
}

/** What one part reads as on a collapsed parent's bar: the row marks' own states. */
export type PartState = "done" | "waiting" | "working" | "rest";

/** The open parts of each task the board holds, by priority then age, read once per board. */
const openPartsByBoard = new WeakMap<PanelTaskBoard, ReadonlyMap<string, PanelTaskRow[]>>();

function openPartsOf(board: PanelTaskBoard): ReadonlyMap<string, PanelTaskRow[]> {
  let parts = openPartsByBoard.get(board);
  if (!parts) {
    const next = new Map<string, PanelTaskRow[]>();
    for (const task of board.tasks) {
      if (task.parentId === null || task.status === "done" || task.status === "dropped") continue;
      const list = next.get(task.parentId) ?? [];
      list.push(task);
      next.set(task.parentId, list);
    }
    for (const list of next.values())
      list.sort((a, b) => a.priority - b.priority || a.createdAt - b.createdAt);
    parts = next;
    openPartsByBoard.set(board, parts);
  }
  return parts;
}

export type PartSegment = {
  state: PartState;
  /** The part's task id; null where the row cannot name it, and its rest keeps the parent's. */
  id: string | null;
};

/**
 * A collapsed parent's bar: one segment per part, the finished ones first,
 * in the order they closed, then each open part in its order - waiting on
 * you, working now, or not finished. The board lists every open task, so a
 * part the board does not hold is finished; a count the board cannot match
 * reads not finished. Each segment names its part (INF-4147's plan,
 * direction B), so a rest on it opens that part's summary: a finished part
 * from the row's `closedIds`, an open one from the board; a segment with no
 * name to give (an older home's finished parts, or padding) names none.
 */
export function partsBarOf(board: PanelTaskBoard, task: PanelTaskRow): PartSegment[] {
  const count = partsCountOf(task);
  if (!count) return [];
  const closedIds = task.children.closedIds ?? [];
  const bar: PartSegment[] = Array.from({ length: count.closed }, (_, index) => ({
    state: "done" as const,
    id: closedIds[index] ?? null,
  }));
  for (const part of openPartsOf(board).get(task.id) ?? []) {
    if (bar.length >= count.total) break;
    const group = nowGroupOf(part);
    const state = group === "waiting" ? "waiting" : group === "working" ? "working" : "rest";
    bar.push({ state, id: part.id });
  }
  while (bar.length < count.total) bar.push({ state: "rest", id: null });
  return bar;
}

export type FoldedRows = {
  shown: NowRow[];
  /** Tasks with rows listed under them in this group: each offers the collapse control. */
  parents: ReadonlySet<string>;
  /** A part left out, by the collapsed task it is under: the outermost, which is drawn. */
  hiddenUnder: ReadonlyMap<string, string>;
  /** A row's nearest drawn row above it in its tree: ← from a part goes there. */
  parentRowOf: ReadonlyMap<string, string>;
};

/**
 * Leaves out the parts of collapsed tasks (INF-3823's plan): every row
 * listed under a collapsed task, at any depth, except a part that waits on
 * you, which is never hidden. A row's tree is the list's own indentation,
 * so it agrees with what the group draws.
 */
export function foldRows(rows: readonly NowRow[], collapsed: ReadonlySet<string>): FoldedRows {
  const shown: NowRow[] = [];
  const parents = new Set<string>();
  const hiddenUnder = new Map<string, string>();
  const parentRowOf = new Map<string, string>();
  // The rows above this one in its tree, outermost first.
  const above: NowRow[] = [];
  rows.forEach((row, index) => {
    while (above.length > 0 && (above.at(-1)?.depth ?? 0) >= row.depth) above.pop();
    const next = rows[index + 1];
    if (next && next.depth > row.depth) parents.add(row.task.id);
    const folder = above.find((up) => collapsed.has(up.task.id) && !hiddenUnder.has(up.task.id));
    if (folder && nowGroupOf(row.task) !== "waiting") hiddenUnder.set(row.task.id, folder.task.id);
    else shown.push(row);
    const up = [...above].reverse().find((candidate) => !hiddenUnder.has(candidate.task.id));
    if (up) parentRowOf.set(row.task.id, up.task.id);
    above.push(row);
  });
  return { shown, parents, hiddenUnder, parentRowOf };
}

/** Where the panel keeps the tasks the captain collapsed, in its own store slice. */
export const COLLAPSED_KEY = "collapsed";

export function collapsedIdsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
}

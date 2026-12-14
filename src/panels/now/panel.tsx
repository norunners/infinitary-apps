import type { PanelAskVia, PanelProps, PanelTaskBoard, PanelTaskRow } from "@infinitary/contracts";
import {
  DEPENDENCY_VISUAL,
  focusWithRing,
  IconButton,
  listEdges,
  MenuPanel,
  stepMenuFocus,
  taskPriorityGroupWords,
  usePopoverPresence,
} from "@infinitary/ui";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Group, NONE, type StartPress } from "./group";
import * as m from "./messages.generated";
import { nowNavItems, nowNavMove, rovingKey, rowNavKey } from "./nav";
import styles from "./panel.css";
import { barWords } from "./partsBar";
import { reconcileBoard, reconcileRows } from "./reconcile";
import { painted } from "./row";
import {
  COLLAPSED_KEY,
  collapsedIdsOf,
  earlierRowsOf,
  foldedRowsOf,
  foldRows,
  type GatheredGroupKey,
  GROUPING_KEY,
  type Grouping,
  gatheredGroupBarOf,
  gatheredNavGroupsOf,
  groupingOf,
  hasSingleRegisteredRepoProject,
  isGatheredGroup,
  isPinned,
  isPriorityGroup,
  isTagGroup,
  type ListGroup,
  leftOutDone,
  NO_TAG,
  type NowRow,
  newestListedWrite,
  newFilingCount,
  noTagsWhy,
  OPEN_BY_DEFAULT,
  OPEN_PRIORITY_GROUPS_KEY,
  OPEN_TAG_GROUPS_KEY,
  onRail,
  openPriorityGroupsOf,
  openTagGroupsOf,
  PANEL_GROUPS,
  type PanelGroup,
  PRIORITY_GROUPS_OPEN_FIRST,
  type PriorityGroupKey,
  priorityGroupsOf,
  projectChipsOf,
  rowsOf,
  summaryOf,
  type TagFilter,
  type TagGroupKey,
  tagChipsOf,
  tagGroupKey,
  tagGroupsOf,
  tagProjectOf,
} from "./rows";
import {
  BOARD_TAGS_COMMAND,
  COLLAPSE_ALL_ASK,
  EXPAND_ALL_ASK,
  GROUP_ASK,
  TAG_FILTER_ASK,
} from "./words";

export { Group } from "./group";

/**
 * The Tasks panel (task-system design section 10, P4; the design skill's
 * NowPanel for the look): an ordinary panel folder (docs/ui-plugins.md,
 * "The app's own panels are ordinary folders"), compiled by the panel
 * compiler into the app's pinned library and drawn in its own page like a
 * panel added from elsewhere, on the API every panel gets. It reads the
 * live board (`tasks.board`) and paints rows for "waiting on you" and
 * "working", with the other groups collapsed to a count.
 *
 * Its own code says whether it shows and what it holds (`rail`): it is on
 * its rail once the board holds an ask's record or a row it lists, and
 * collapsed, its header reads how many tasks wait on the captain and how
 * many work.
 *
 * A click is a pointing gesture, never a write: a row opens its task
 * (`point.openTask`: its waiting card forward, or its record at the front
 * of the stack), and a click on a segment of a collapsed row's bar that
 * names a part opens that part, as its own row would (INF-4172); a
 * collapsed group's header expands it. The header's Search
 * tasks button is pressed into the panel as an ask: its click opens or
 * closes the search, its key (Find a task) always opens it with the caret
 * in it. Close search beside the field closes it too, and Esc in the search
 * empties its words, then closes it. Closing lets go of the words, so every
 * task shows again; closed from the keyboard, focus goes to the list. The
 * project chips are the window's project focus (`view.focusedProjectId`,
 * the top bar's pill, docs/project-focus.md): a chip picks it, All clears
 * it, and closing the search keeps it. Typed words also ask the app for closed work the board no
 * longer lists (`tasks.search`) and paint it as an `earlier` group.
 *
 * A backlog row offers its record's Start while the pointer or the keyboard
 * rests on it (INF-1663, the captain's direction A on INF-1662): a button
 * beside the row, over its right end, so the row stays one button that opens
 * the record. One press runs the record's own Start (`tasks.run`), and the
 * row moves to Queued as starting; a row the record could not start offers
 * Try again; one that cannot start shows it dim, with the record's reason on
 * rest. → from the row reaches it, Enter presses it and ← goes back.
 *
 * Every row of a panel that moves tasks offers a pin the same way (INF-3127,
 * the captain's words: "each task row in the tasks panel should have a hover
 * button to pin/unpin, the button should use a pin icon no text"): after a
 * backlog row's Start, a pin that is filled while the task is pinned. One
 * press pins or unpins it (`tasks.pin`), and the row moves at once into
 * Pinned, the panel's own group at its top, or back to its state's group,
 * with focus following it; its parts move with it, under it, and only the
 * task pressed is pinned (INF-3512). → from the row, or from its Start,
 * reaches it.
 *
 * The rows of the tasks whose records are open on the stack are tinted
 * (`view.openTaskIds`), including a record paged away from.
 *
 * Resting is a pointing gesture too (FI3-565 piece 3): the row the pointer
 * or the keyboard rests on goes to the app with its box (`point.peekTask`),
 * and the app opens the crew summary beside the panel, level with it. The
 * panel lets it go when the pointer or the keyboard leaves that row, on a
 * press, on Esc, and when the list moves under the pointer. Leaving another
 * row lets nothing go: focus leaving the row a click opened keeps the
 * summary of the row the pointer rests on, so Esc in the window still
 * closes it alone. The keyboard's rest goes where its row goes (INF-902):
 * a row that moves takes its summary along, and a task that moves to another
 * group keeps focus, the list's Tab stop and an open summary on its row there.
 *
 * The keyboard moves through the list as through a tree of groups
 * (./nav.ts; docs/keyboard.md, "Lists and Settings"): the list is one Tab
 * stop, ↑ ↓ Home End move between the rows and the headers that open and
 * close, → and ← open and close a group, Enter opens a row, and ↓ in the
 * search goes to the first match. F6 brings focus here (`asks.onFocus`),
 * onto the row it last had. A row's stop is its task's, so a task that moves
 * to another group keeps it, and focus resting on a row that leaves the page
 * goes to the list's stop as it then stands: the task's row in its new
 * group, or the header of the closed group it moved into.
 *
 * Two User Timing measures make the paint observable from outside the
 * page: `now:render` (one paint of the groups) and `now:lag` (from the
 * newest row's own write time to its paint, for a write after this page
 * was born). tests/e2e/now-panel.spec.ts reads them.
 */

export default function TasksPanel({ reads, point, view, asks, rail, tasks, store }: PanelProps) {
  const [board, setBoard] = useState<PanelTaskBoard | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<PanelGroup>>(() => new Set());
  const [found, setFound] = useState<{ query: string; tasks: PanelTaskRow[] }>({
    query: "",
    tasks: [],
  });
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  // The tasks the captain collapsed (INF-3823's plan): none at first, and a
  // collapsed task stays collapsed, kept in the panel's own store slice so a
  // restart finds it as it was.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  // The pressed tag (design skill NowPanel, "Tags"): the search's own, as
  // its words are, so closing the search lets go of it.
  const [tag, setTag] = useState<TagFilter>(null);
  // How Tasks groups its tasks (Group tasks), the tag groups a press opened
  // and the priority groups open now, kept in the panel's own store slice;
  // tag groups start folded, and urgent and high start open (`openPriorityGroupsOf`).
  const [grouping, setGrouping] = useState<Grouping>("status");
  const [openTagGroups, setOpenTagGroups] = useState<ReadonlySet<TagGroupKey>>(() => new Set());
  const [openPriorityGroups, setOpenPriorityGroups] = useState<ReadonlySet<PriorityGroupKey>>(
    () => new Set(PRIORITY_GROUPS_OPEN_FIRST),
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const groupsRef = useRef<HTMLDivElement>(null);
  const queryRef = useRef<HTMLInputElement>(null);
  const newestSeen = useRef(0);
  // The stop focus was last on in the list: the list's one Tab stop.
  const [lastStop, setLastStop] = useState<string | null>(null);
  // The row the pointer or the keyboard rests on. Edges light up; the stage does not slow.
  const [restedId, setRestedId] = useState<string | null>(null);
  const [placed, setPlaced] = useState<ReadonlyMap<string, number>>(() => new Map());
  // The row the pointer or the keyboard rests on, where it was when the app
  // was told, and whether the keyboard's focus put it there.
  const peeked = useRef<{
    row: HTMLElement;
    task: PanelTaskRow;
    box: string;
    keyboard: boolean;
  } | null>(null);
  const peek = useCallback(
    (row: HTMLElement | null, task?: PanelTaskRow, keyboard = false, partId?: string) => {
      // A rest on a segment of a collapsed row's bar rests on the part it
      // names (INF-4147): its summary opens level with the row, and the part
      // is lit as any rest is.
      setRestedId(partId ?? task?.id ?? null);
      if (!row || !task) {
        if (!peeked.current) return;
        peeked.current = null;
        point.peekTask(null);
        return;
      }
      const { top, right, bottom, left } = row.getBoundingClientRect();
      peeked.current = { row, task, box: boxKey(row), keyboard };
      point.peekTask({ taskId: partId ?? task.id, box: { top, right, bottom, left } });
    },
    [point],
  );
  const peekPart = useCallback(
    (row: HTMLElement, task: PanelTaskRow, partId: string) => peek(row, task, false, partId),
    [peek],
  );
  const leave = useCallback(
    (row: HTMLElement) => {
      if (peeked.current?.row === row) peek(null);
    },
    [peek],
  );
  // The row focus rests on, and whether it shows the ring. A row React
  // removes while it has focus hears no blur, so this still names it once
  // its task's row is drawn again in another group.
  const focused = useRef<{ row: HTMLElement; task: PanelTaskRow; ring: boolean } | null>(null);
  // Set while focus follows a row that left: its summary was closed, so the
  // row focus lands on keeps it closed.
  const quiet = useRef(false);
  const focusRow = useCallback(
    (row: HTMLElement, task: PanelTaskRow) => {
      const ring = row.matches(":focus-visible");
      focused.current = { row, task, ring };
      // The keyboard rests on a row as the pointer does: its summary opens beside it.
      if (ring && !quiet.current) peek(row, task, true);
    },
    [peek],
  );
  const blurRow = useCallback(
    (row: HTMLElement) => {
      if (focused.current?.row === row) focused.current = null;
      leave(row);
    },
    [leave],
  );
  // Focus on a row's Start stands for its row: a task that starts moves to
  // Queued, and focus follows it to its row there, with no summary.
  const focusStart = useCallback((start: HTMLElement, row: HTMLElement, task: PanelTaskRow) => {
    focused.current = { row, task, ring: start.matches(":focus-visible") };
  }, []);
  // The last press on a row's Start, for the row as it stood then: busy until
  // the app answers, then the app's refusal, if any, until the row changes.
  const [press, setPress] = useState<StartPress | null>(null);
  const startTask = useCallback(
    async (task: PanelTaskRow) => {
      if (!tasks) return;
      const at = { taskId: task.id, updatedAt: task.updatedAt };
      setPress({ ...at, refusal: null });
      const result = await tasks.run(task.id, "start-task").catch((caught: unknown) => ({
        ok: false as const,
        text: caught instanceof Error ? caught.message : String(caught),
      }));
      setPress({ ...at, refusal: result.ok ? null : result.text });
    },
    [tasks],
  );
  const pinTask = useCallback(
    (task: PanelTaskRow) => {
      if (!tasks) return;
      void tasks.pin(task.id, !isPinned(task)).catch(() => {});
    },
    [tasks],
  );
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !peeked.current) return;
      // The summary takes this Escape: nothing else hears it.
      event.preventDefault();
      peek(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [peek]);

  // The board the app pushed, as it lands, reconciled against the one held:
  // a row the change never touched keeps its object, so its memoized paint
  // holds, and a push that moves nothing listed is no new board at all.
  // The board is read without its closed rows until the captain opens Done
  // or types a search, which reads them: a view coming back does not wait
  // for a week of closed work (`boardWithoutClosed`).
  const [wantsClosed, setWantsClosed] = useState(false);
  useEffect(
    () =>
      reads.subscribe("tasks.board", wantsClosed ? {} : { closed: false }, (next) =>
        setBoard((held) => reconcileBoard(held, next)),
      ),
    [reads, wantsClosed],
  );

  useEffect(() => {
    let live = true;
    const readers: Record<string, (value: unknown) => void> = {
      [COLLAPSED_KEY]: (value) => setCollapsed(new Set(collapsedIdsOf(value))),
      [GROUPING_KEY]: (value) => setGrouping(groupingOf(value)),
      [OPEN_TAG_GROUPS_KEY]: (value) => setOpenTagGroups(new Set(openTagGroupsOf(value))),
      [OPEN_PRIORITY_GROUPS_KEY]: (value) =>
        setOpenPriorityGroups(new Set(openPriorityGroupsOf(value))),
    };
    const load = (key: string) =>
      void store
        .get(key)
        .then((value) => {
          if (live) readers[key]?.(value);
        })
        .catch(() => {});
    for (const key of Object.keys(readers)) load(key);
    const stop = store.subscribe((key) => {
      if (key in readers) load(key);
    });
    return () => {
      live = false;
      stop();
    };
  }, [store]);
  const boardNow = useRef(board);
  boardNow.current = board;
  const collapsedNow = useRef(collapsed);
  collapsedNow.current = collapsed;
  // Collapse or expand tasks, and keep the list: only tasks the board still
  // holds are kept, so finished work that left the board leaves the list.
  const setFolded = useCallback(
    (ids: readonly string[] | "all", on: boolean) => {
      const next = new Set(ids === "all" && !on ? [] : collapsedNow.current);
      if (ids !== "all") for (const id of ids) on ? next.add(id) : next.delete(id);
      collapsedNow.current = next;
      setCollapsed(next);
      const held = new Set(boardNow.current?.tasks.map((task) => task.id) ?? []);
      void store
        .set(
          COLLAPSED_KEY,
          [...next].filter((id) => held.has(id)),
        )
        .catch(() => {});
    },
    [store],
  );

  const chooseGrouping = useCallback(
    (next: Grouping) => {
      setGrouping(next);
      void store.set(GROUPING_KEY, next).catch(() => {});
    },
    [store],
  );
  const openTagGroupsNow = useRef(openTagGroups);
  openTagGroupsNow.current = openTagGroups;
  const toggleTagGroup = useCallback(
    (group: TagGroupKey) => {
      const next = new Set(openTagGroupsNow.current);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      openTagGroupsNow.current = next;
      setOpenTagGroups(next);
      void store.set(OPEN_TAG_GROUPS_KEY, [...next]).catch(() => {});
    },
    [store],
  );
  const openPriorityGroupsNow = useRef(openPriorityGroups);
  openPriorityGroupsNow.current = openPriorityGroups;
  const togglePriorityGroup = useCallback(
    (group: PriorityGroupKey) => {
      const next = new Set(openPriorityGroupsNow.current);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      openPriorityGroupsNow.current = next;
      setOpenPriorityGroups(next);
      void store.set(OPEN_PRIORITY_GROUPS_KEY, [...next]).catch(() => {});
    },
    [store],
  );

  // On its rail once the board holds an ask's record or a row it lists,
  // saying why not to a command that would open it; collapsed, it says how
  // many wait and how many work.
  useEffect(() => {
    if (!board || !rail) return;
    if (onRail(board)) rail.show(true);
    else rail.show(false, m.nowPanelNoTasks());
    rail.summarize(summaryOf(board, view.focusedProjectId));
  }, [board, rail, view.focusedProjectId]);

  const chips = useMemo(() => (board ? projectChipsOf(board) : []), [board]);
  const singleProject = useMemo(
    () => (board ? hasSingleRegisteredRepoProject(board) : false),
    [board],
  );
  // The window's project focus is the panel's project filter (the top bar's
  // pill, docs/project-focus.md): a chip here picks it, All clears it.
  const project = view.focusedProjectId;
  const typed = query.trim();
  // The project whose tags apply: the one in focus, or the only one with tags.
  const tagProject = useMemo(() => (board ? tagProjectOf(board, project) : null), [board, project]);
  // Focusing a project that lacks the pressed tag, or has no tags, lets go of it.
  const tagHeld =
    tag === null || tag === NO_TAG || (tagProject?.tags ?? []).some(({ id }) => id === tag);
  const pressedTag: TagFilter = tagProject && tagHeld ? tag : null;
  useEffect(() => {
    if (board && tag !== null && pressedTag === null) setTag(null);
  }, [board, tag, pressedTag]);
  const tagChips = useMemo(
    () => (board ? tagChipsOf(board, { query, projectId: project }) : []),
    [board, query, project],
  );
  // Filter tasks by tag and Show tasks by tag say why they cannot run while no tags apply.
  useEffect(() => {
    if (!board || !rail) return;
    const why = tagProject ? null : noTagsWhy(board, project);
    rail.refuse(TAG_FILTER_ASK, why);
    rail.refuse(BOARD_TAGS_COMMAND, why);
  }, [board, rail, tagProject, project]);
  // Hover is view state, not new task data. Keep grouping, sorting and the
  // row objects stable until the board or the captain's filter changes.
  const heldRows = useRef<ReadonlyMap<PanelGroup, NowRow[]>>(new Map());
  const rows = useMemo(() => {
    const next: Map<PanelGroup, NowRow[]> = board
      ? rowsOf(board, { query, projectId: project, tag: pressedTag })
      : new Map();
    const earlier =
      board && found.query === typed
        ? earlierRowsOf(found.tasks, next, { query, projectId: project, tag: pressedTag })
        : [];
    if (earlier.length > 0) next.set("earlier", earlier);
    heldRows.current = reconcileRows(heldRows.current, next);
    return heldRows.current;
  }, [board, query, project, pressedTag, found, typed]);
  // Grouped by tag while tags apply; the choice stays as picked while they do not.
  const byTag = grouping === "tag" && tagProject !== null;
  const byPriority = grouping === "priority";
  const gathered = useMemo(() => {
    if (byPriority) return priorityGroupsOf(rows, taskPriorityGroupWords);
    if (!byTag || !tagProject) return [];
    const groups = tagGroupsOf(rows, tagProject);
    // A pressed tag shows its own group alone.
    return pressedTag === null
      ? groups
      : groups.filter(({ group }) => group === tagGroupKey(pressedTag));
  }, [byPriority, byTag, tagProject, rows, pressedTag]);
  // Each group's rows with the collapsed tasks' parts left out. Typed words
  // show every match, even a part under a collapsed task, and leave what is
  // collapsed as it was.
  const folded = useMemo(() => {
    const kept = typed ? new Set<string>() : collapsed;
    return new Map([...rows].map(([group, list]) => [group, foldRows(list, kept)] as const));
  }, [rows, collapsed, typed]);
  const fold = useMemo(() => {
    const parents = new Set<string>();
    const hiddenUnder = new Map<string, string>();
    const parentRowOf = new Map<string, string>();
    for (const group of folded.values()) {
      for (const id of group.parents) parents.add(id);
      for (const [id, up] of group.hiddenUnder) hiddenUnder.set(id, up);
      for (const [id, up] of group.parentRowOf) parentRowOf.set(id, up);
    }
    return { parents, hiddenUnder, parentRowOf };
  }, [folded]);
  if (board) {
    performance.mark("now:render:start");
    painted.rows = 0;
  }

  // One paint of the groups, measured when it lands, with the rows it built;
  // the lag from the app's write is measured only for a write after this
  // page was born.
  useLayoutEffect(() => {
    if (!board) return;
    performance.measure("now:render", {
      start: "now:render:start",
      detail: { rows: painted.rows },
    });
  });
  useLayoutEffect(() => {
    if (!board) return;
    const newest = newestListedWrite(board);
    if (newest > newestSeen.current && newestSeen.current > 0 && newest >= performance.timeOrigin) {
      performance.measure("now:lag", {
        start: Math.max(0, newest - performance.timeOrigin),
        end: performance.now(),
      });
    }
    if (newest > newestSeen.current) newestSeen.current = newest;
  }, [board]);

  const listed = useMemo(
    () => [...rows.values()].flatMap((group) => group.map((row) => row.task)),
    [rows],
  );
  // The rows a dependency line needs placed: the two ends of each listed
  // blocked-by pair. Only they are measured, never the list (INF-2105).
  const edgeEnds = useMemo(() => {
    const idByKey = new Map(listed.map((task) => [task.key, task.id]));
    const ends = new Set<string>();
    for (const task of listed) {
      for (const key of task.blockedBy) {
        const blocker = idByKey.get(key);
        if (blocker === undefined) continue;
        ends.add(task.id);
        ends.add(blocker);
      }
    }
    return ends;
  }, [listed]);

  // Position and inspection have different lifetimes. Only a changed list
  // or its layout measures rows; hovering reuses those positions, including
  // when inspection exposes an overflow dependency lane.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the edge ends, the expanded groups and the collapsed tasks describe the DOM whose positions the observer reads
  useLayoutEffect(() => {
    const root = groupsRef.current;
    if (!root) return;
    const measure = () => {
      const next = new Map<string, number>();
      if (edgeEnds.size > 0) {
        const rootBox = root.getBoundingClientRect();
        for (const row of root.querySelectorAll<HTMLElement>("[data-now-row]")) {
          const id = row.dataset.nowRow;
          if (!id || !edgeEnds.has(id)) continue;
          const box = row.getBoundingClientRect();
          // Folded and filtered rows are absent. A row not yet laid out
          // waits for the resize observer, which stays attached across hovers.
          if (box.height < 1) continue;
          next.set(id, Math.round(box.top - rootBox.top + box.height / 2));
        }
      }
      setPlaced((current) =>
        current.size === next.size && [...next].every(([id, y]) => current.get(id) === y)
          ? current
          : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    // A group's reveal translates its rows without resizing the root. Keep
    // the settled positions, not the intermediate boxes read as it opens.
    root.addEventListener("animationend", measure);
    return () => {
      observer.disconnect();
      root.removeEventListener("animationend", measure);
    };
  }, [edgeEnds, expanded, folded]);
  const inspectedId = restedId ?? view.litTaskId;
  const edges = useMemo(
    () =>
      listEdges(listed, placed, inspectedId).flatMap((edge) => {
        const fromY = placed.get(edge.fromId);
        const toY = placed.get(edge.toId);
        return fromY === undefined || toY === undefined ? [] : [{ ...edge, fromY, toY }];
      }),
    [listed, placed, inspectedId],
  );

  // Typed words ask the app for earlier closed work; clearing them lets go.
  useEffect(() => {
    if (!typed) return;
    let live = true;
    const stop = reads.subscribe("tasks.search", { query: typed }, (tasks) => {
      if (live) setFound({ query: typed, tasks });
    });
    return () => {
      live = false;
      stop();
    };
  }, [reads, typed]);

  // Closing the search lets go of its words, so every task of the focused
  // project shows again; the focus itself stays, as the top bar's pill
  // says. Closed from the keyboard, focus goes to the list's stop.
  const [listAsk, setListAsk] = useState(0);
  const closeSearch = useCallback((byKeyboard: boolean) => {
    setSearching(false);
    setQuery("");
    setTag(null);
    if (byKeyboard) setListAsk((n) => n + 1);
  }, []);

  // Search tasks: its click opens or closes the search, and its key (Find
  // a task) opens it, or puts the caret back in it when it is open. The app
  // gave this page focus before the ask, so the caret can go in.
  const searchingNow = useRef(searching);
  searchingNow.current = searching;
  const [caretAsk, setCaretAsk] = useState(0);
  useEffect(
    () =>
      asks.subscribe((button: string, via: PanelAskVia) => {
        if (button !== "search") return;
        if (via === "click" && searchingNow.current) {
          closeSearch(false);
          return;
        }
        setSearching(true);
        setCaretAsk((n) => n + 1);
      }),
    [asks, closeSearch],
  );
  useEffect(() => {
    if (caretAsk > 0) queryRef.current?.focus();
  }, [caretAsk]);
  // Filter tasks by tag, from command search: the search opens with focus on the tag row.
  const tagsRef = useRef<HTMLDivElement>(null);
  const [tagAsk, setTagAsk] = useState(0);
  useEffect(
    () =>
      asks.subscribe((button: string) => {
        if (button !== TAG_FILTER_ASK) return;
        setSearching(true);
        setTagAsk((n) => n + 1);
      }),
    [asks],
  );
  useEffect(() => {
    if (tagAsk === 0) return;
    const at = tagsRef.current?.querySelector<HTMLElement>('[tabindex="0"]');
    if (at) focusWithRing(at);
  }, [tagAsk]);
  // The tag row is one Tab stop (a toolbar): the arrows move along it, Home
  // and End go to its ends, and Enter or Space presses the chip.
  const [tagStop, setTagStop] = useState<TagFilter | undefined>(undefined);
  const tagStopId = tagChips.some((chip) => chip.id === tagStop) ? tagStop : pressedTag;
  const onTagKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const chips = [...(tagsRef.current?.querySelectorAll<HTMLElement>("[data-now-tag]") ?? [])];
    const at = chips.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    const to =
      event.key === "ArrowRight"
        ? Math.min(at + 1, chips.length - 1)
        : event.key === "ArrowLeft"
          ? Math.max(at - 1, 0)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? chips.length - 1
              : null;
    if (to === null) return;
    event.preventDefault();
    const next = chips[to];
    if (next) focusWithRing(next);
  };

  // Group tasks: a click opens or closes its menu, its command opens it.
  // A press outside the panel's page is a blur of the page, so a click on
  // the header button that closed it that way must not open it again.
  const menuRef = useRef<HTMLDivElement>(null);
  const noTrigger = useRef<HTMLElement>(null);
  const menuDrawn = usePopoverPresence(menuOpen, menuRef, noTrigger);
  const menuOpenNow = useRef(menuOpen);
  menuOpenNow.current = menuOpen;
  const closedByBlurAt = useRef(0);
  const [menuAsk, setMenuAsk] = useState(0);
  useEffect(
    () =>
      asks.subscribe((button: string, via: PanelAskVia) => {
        if (button !== GROUP_ASK) return;
        if (via === "click" && (menuOpenNow.current || Date.now() - closedByBlurAt.current < 400)) {
          setMenuOpen(false);
          return;
        }
        setMenuOpen(true);
        setMenuAsk((n) => n + 1);
      }),
    [asks],
  );
  // Collapse all parts and Expand all parts, from command search.
  const parentsNow = useRef(fold.parents);
  parentsNow.current = fold.parents;
  useEffect(
    () =>
      asks.subscribe((button: string) => {
        if (button === COLLAPSE_ALL_ASK) setFolded([...parentsNow.current], true);
        else if (button === EXPAND_ALL_ASK) setFolded("all", false);
      }),
    [asks, setFolded],
  );

  const toggle = (group: ListGroup) => {
    if (isTagGroup(group)) toggleTagGroup(group);
    else if (isPriorityGroup(group)) togglePriorityGroup(group);
    else toggleGroup(group);
  };
  const toggleGroup = (group: PanelGroup) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  const openTask = useCallback((taskId: string) => void point.openTask(taskId), [point]);

  // The groups as painted: typed words show every match, even in a group
  // the captain left collapsed.
  const doneLeftOut = board ? leftOutDone(board, project) : 0;
  // A pressed tag opens the folded groups, as typed words do.
  const narrowed = typed !== "" || pressedTag !== null;
  useEffect(() => {
    if (narrowed || expanded.has("landed")) setWantsClosed(true);
  }, [narrowed, expanded]);
  const shownGroups = useMemo(() => {
    const byStatus = PANEL_GROUPS.filter(
      (group) => (rows.get(group) ?? []).length > 0 || (group === "landed" && doneLeftOut > 0),
    ).map((group) => ({
      group: group as ListGroup,
      open: narrowed || OPEN_BY_DEFAULT.has(group) || expanded.has(group),
      collapsible: !OPEN_BY_DEFAULT.has(group),
      taskIds: (folded.get(group)?.shown ?? []).map((row) => row.task.id),
      foldedTaskIds: foldedRowsOf(group, rows.get(group) ?? []).map((row) => row.task.id),
      byTag: false,
    }));
    if (!byTag && !byPriority) return byStatus;
    const isOpen = (group: GatheredGroupKey) =>
      narrowed || (isTagGroup(group) ? openTagGroups.has(group) : openPriorityGroups.has(group));
    return gatheredNavGroupsOf(byStatus, gathered, isOpen);
  }, [
    rows,
    folded,
    narrowed,
    expanded,
    doneLeftOut,
    byTag,
    byPriority,
    gathered,
    openTagGroups,
    openPriorityGroups,
  ]);
  const navItems = useMemo(() => nowNavItems(shownGroups), [shownGroups]);
  // A row a collapse hid hands its stop to the collapsed task it is under; a
  // row still listed keeps it, as a part does in a gathered group, which
  // lists it flat whatever its parent's fold.
  const hiddenStop =
    lastStop?.startsWith("row:") && !navItems.some((item) => item.key === lastStop)
      ? fold.hiddenUnder.get(lastStop.slice("row:".length))
      : undefined;
  const stop = rovingKey(navItems, hiddenStop ? rowNavKey(hiddenStop) : lastStop);
  const stopNow = useRef(stop);
  stopNow.current = stop;
  // A stop F6 lands on shows the ring: the key was the app's, not this page's.
  // So does the one focus follows to from a row that showed it.
  const focusStop = (
    key: string | null,
    ring = false,
    options: FocusOptions & { focusVisible?: boolean } = {},
  ) => {
    if (key === null) return;
    const stopElement = groupsRef.current?.querySelector<HTMLElement>(
      `[data-now-nav="${CSS.escape(key)}"]`,
    );
    if (stopElement && ring) focusWithRing(stopElement, options);
    else stopElement?.focus(options);
  };

  // The rows as just drawn. A row focus rested on that left the page - its
  // task moved to another group, or off the list - took focus with it:
  // focus goes to the list's stop as it now stands, the task's row where
  // the list draws it now, else the header of the closed group holding it,
  // else the first stop. A summary open on it moves with it; one closed
  // stays closed. Then a row arriving or leaving, or a group opening, moves
  // the list under a still pointer, so the row it rested on lets go; the
  // keyboard's rest goes with its row.
  useLayoutEffect(() => {
    const was = focused.current;
    const active = document.activeElement;
    if (was && !was.row.isConnected && (!active || active === document.body)) {
      focused.current = null;
      if (document.hasFocus()) {
        const at = peeked.current;
        quiet.current = !(at?.keyboard && at.task.id === was.task.id);
        try {
          // Preserve modality through both Starting and Working: default
          // focus can turn pointer focus into keyboard focus on the first
          // handoff, making the second reveal the task and lose the backlog.
          focusStop(stop, was.ring, {
            preventScroll: !was.ring,
            focusVisible: was.ring,
          });
        } finally {
          quiet.current = false;
        }
      }
    }
    const at = peeked.current;
    if (!at || (at.row.isConnected && boxKey(at.row) === at.box)) return;
    if (at.keyboard && at.row.isConnected && at.row === document.activeElement) {
      peek(at.row, at.task, true);
    } else {
      peek(null);
    }
  });
  const onListKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    // On a task with parts listed under it, ← collapses it and → expands it; from a part, ← goes
    // to the row it is listed under. A gathered group's rows (by tag or by priority) are
    // flat: ← goes to its header. Its group says so, not its key: a priority row's key is plain.
    const navItem = navItems.find((item) => item.key === target.dataset.nowNav);
    const flat = navItem !== undefined && isGatheredGroup(navItem.group);
    const rowId = target.matches("[data-now-row]") && !flat ? target.dataset.nowRow : undefined;
    if (rowId && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      const shut = !typed && collapsed.has(rowId);
      if (fold.parents.has(rowId) && shut === (event.key === "ArrowRight")) {
        event.preventDefault();
        setFolded([rowId], !shut);
        return;
      }
      const up = fold.parentRowOf.get(rowId);
      if (event.key === "ArrowLeft" && up) {
        event.preventDefault();
        focusStop(rowNavKey(up));
        return;
      }
    }
    // → from a row reaches its first control (a backlog row's Start, then
    // its pin); → and ← move between them, and ← from the first goes back.
    const item = target.closest<HTMLElement>("[data-now-item]");
    const controls = item ? [...item.querySelectorAll<HTMLElement>("[data-now-control]")] : [];
    if (controls.length > 0 && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
      const at = target.matches("[data-now-row]") ? -1 : controls.indexOf(target);
      const to = at + (event.key === "ArrowRight" ? 1 : -1);
      const next = to < 0 ? item?.querySelector<HTMLElement>("[data-now-row]") : controls[to];
      if (next && (at >= 0 || to >= 0)) {
        event.preventDefault();
        focusWithRing(next);
        return;
      }
      if (at >= 0) {
        event.preventDefault();
        return;
      }
    }
    // From a control, the other keys move as from its row.
    const from = (
      target.closest("[data-now-nav]") ??
      target.closest("[data-now-item]")?.querySelector("[data-now-nav]")
    )?.getAttribute("data-now-nav");
    if (!from) return;
    const move = nowNavMove(navItems, from, event.key);
    if (!move) return;
    event.preventDefault();
    if ("toggle" in move) toggle(move.toggle);
    else focusStop(move.focus);
  };

  // F6 (docs/keyboard.md, "Parts of the window"): the app gave this page
  // focus; the list's stop takes it, or the search while the list is empty.
  const landing = useRef({ stop, searching });
  landing.current = { stop, searching };
  // biome-ignore lint/correctness/useExhaustiveDependencies: focusStop reads the list as it stands then
  useEffect(
    () =>
      asks.onFocus(() => {
        const { stop: at, searching: open } = landing.current;
        if (at !== null) focusStop(at, true);
        else if (open) queryRef.current?.focus();
      }),
    [asks],
  );
  // The search closed from the keyboard: the list as it now stands takes focus.
  // biome-ignore lint/correctness/useExhaustiveDependencies: focusStop reads the list as it stands then
  useEffect(() => {
    if (listAsk > 0) focusStop(landing.current.stop);
  }, [listAsk]);

  // The Group tasks menu: focus on the current choice as it opens; Esc, a
  // pick or a press outside closes it, and from the keyboard focus goes
  // back to the list's stop.
  const pickedByKey = useRef(false);
  const [menuRoom, setMenuRoom] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback((toList: boolean) => {
    setMenuOpen(false);
    if (toList) setListAsk((n) => n + 1);
  }, []);
  useLayoutEffect(() => {
    if (menuAsk === 0) return;
    menuRef.current
      ?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]')
      ?.focus();
  }, [menuAsk]);
  // While it shows, the list keeps room under it, so a short Tasks never cuts it. The
  // room is the menu's whole height, never its box, which a frame shorter than it caps.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const root = rootRef.current?.getBoundingClientRect().top ?? 0;
    const top = menu ? menu.getBoundingClientRect().top - root : 0;
    const room =
      menuDrawn && menu
        ? Math.ceil(top + menu.scrollHeight + menu.offsetHeight - menu.clientHeight) + 8
        : 0;
    setMenuRoom((held) => (held === room ? held : room));
  });
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // The menu owns this Escape: neither the summary nor the search hears it.
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
        return;
      }
      if (event.key === "Enter" || event.key === " ") pickedByKey.current = true;
      stepMenuFocus(menuRef.current, event);
    };
    const onDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onBlur = () => {
      closedByBlurAt.current = Date.now();
      setMenuOpen(false);
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("blur", onBlur);
    };
  }, [menuOpen, closeMenu]);
  const groupingWhy = !tagProject && board ? noTagsWhy(board, project) : undefined;
  const menuItems = [
    {
      id: "status",
      label: m.nowPanelGroupByStatus(),
      chosen: grouping === "status",
      onSelect: () => chooseGrouping("status"),
    },
    {
      id: "tag",
      label: m.nowPanelGroupByTag(),
      chosen: grouping === "tag",
      disabled: groupingWhy !== undefined,
      ...(groupingWhy !== undefined ? { detail: groupingWhy } : {}),
      onSelect: () => chooseGrouping("tag"),
    },
    {
      id: "priority",
      label: m.nowPanelGroupByPriority(),
      chosen: grouping === "priority",
      onSelect: () => chooseGrouping("priority"),
    },
  ];

  // Esc in the search, in its order: the summary lets go first (its own
  // listener), then the words empty, then the search closes.
  const onSearchKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing || peeked.current) return;
    event.preventDefault();
    if (query === "") {
      closeSearch(true);
      return;
    }
    setQuery("");
    queryRef.current?.focus();
  };

  return (
    <>
      <style>{styles}</style>
      <div
        data-now=""
        data-single-project={singleProject ? "true" : "false"}
        data-now-grouping={byTag ? "tag" : byPriority ? "priority" : "status"}
        ref={rootRef}
        style={menuRoom > 0 ? { minHeight: menuRoom } : undefined}
      >
        {menuDrawn && (
          <MenuPanel
            ref={menuRef}
            label={m.nowPanelGroupTasks()}
            items={menuItems}
            style={{ top: 4, right: 10, transformOrigin: "top right" }}
            onPick={(item) => {
              const toList = pickedByKey.current;
              pickedByKey.current = false;
              item.onSelect?.();
              closeMenu(toList);
            }}
          />
        )}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Esc from the field, its close or a chip */}
        <div data-now-filters="" hidden={!searching} onKeyDown={onSearchKey}>
          <div data-now-query-row="">
            <input
              ref={queryRef}
              type="search"
              data-now-query=""
              placeholder={m.nowPanelFilterPlaceholder()}
              aria-label={m.nowPanelFilterLabel()}
              autoComplete="off"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowDown" || event.nativeEvent.isComposing) return;
                const first = navItems[0];
                if (!first) return;
                event.preventDefault();
                focusStop(first.key);
              }}
            />
            <IconButton
              label={m.nowPanelCloseSearch()}
              keys="Esc"
              aria-keyshortcuts="Escape"
              size={24}
              data-now-close=""
              // A press from the keyboard has no pointer, and no click count.
              onClick={(event) => closeSearch(event.detail === 0)}
              style={{ color: "var(--fg-3)" }}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </IconButton>
          </div>
          <div data-now-projects="">
            {chips.map((chip) => (
              <button
                key={chip.id ?? "all"}
                type="button"
                className="chip"
                data-now-project={chip.id ?? "all"}
                aria-pressed={project === chip.id ? "true" : "false"}
                onClick={() => void point.focusProject(chip.id)}
              >
                {chip.key}
              </button>
            ))}
          </div>
          {tagChips.length > 0 && (
            <div
              data-now-tags=""
              role="toolbar"
              aria-label={m.nowPanelTags()}
              ref={tagsRef}
              onKeyDown={onTagKey}
            >
              {tagChips.map((chip) => (
                <button
                  key={chip.id ?? "all"}
                  type="button"
                  className="chip"
                  data-now-tag={chip.id ?? "all"}
                  aria-pressed={pressedTag === chip.id ? "true" : "false"}
                  tabIndex={tagStopId === chip.id ? 0 : -1}
                  onFocus={() => setTagStop(chip.id)}
                  onClick={() => setTag(chip.id)}
                >
                  {chip.name}
                  {chip.count !== null && <span className="chip-n">{` ${chip.count}`}</span>}
                </button>
              ))}
            </div>
          )}
        </div>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrows move between the buttons inside */}
        <div
          data-now-groups=""
          data-now-edges={edges.length > 0 ? "" : undefined}
          ref={groupsRef}
          onKeyDown={onListKey}
          style={edges.length > 0 ? { paddingInlineStart: DEPENDENCY_VISUAL.gutterPx } : undefined}
        >
          {edges.length > 0 && (
            <svg
              data-now-edge-layer=""
              aria-hidden="true"
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                width: DEPENDENCY_VISUAL.gutterPx,
                height: "100%",
                overflow: "visible",
                pointerEvents: "none",
              }}
            >
              {edges.map((edge) => {
                const rested = restedId ?? view.litTaskId;
                const lit = rested === edge.fromId || rested === edge.toId;
                return (
                  <path
                    key={`${edge.fromId}-${edge.toId}`}
                    data-now-edge=""
                    data-now-edge-from={edge.fromId}
                    data-now-edge-to={edge.toId}
                    data-now-edge-lit={lit ? "" : undefined}
                    d={edgePath(edge.fromY, edge.toY, edge.lane)}
                    fill="none"
                    stroke={lit ? "var(--accent)" : "var(--fg-3)"}
                    strokeWidth={lit ? 1.4 : 1}
                    opacity={lit ? 0.9 : 0.4}
                  />
                );
              })}
            </svg>
          )}
          {board &&
            shownGroups.map(({ group, open: isOpen }) => {
              const gatheredGroup = isGatheredGroup(group)
                ? gathered.find((candidate) => candidate.group === group)
                : undefined;
              const statusGroup = isGatheredGroup(group) ? null : group;
              return (
                <Group
                  key={group}
                  group={group}
                  label={gatheredGroup?.name}
                  rows={
                    gatheredGroup ? gatheredGroup.rows : (rows.get(statusGroup as PanelGroup) ?? [])
                  }
                  fold={statusGroup ? folded.get(statusGroup) : undefined}
                  collapsed={typed || gatheredGroup ? NONE : collapsed}
                  onFold={gatheredGroup ? undefined : setFolded}
                  bar={
                    gatheredGroup && !isOpen
                      ? barWords(gatheredGroupBarOf(gatheredGroup))
                      : undefined
                  }
                  board={board}
                  leftOut={group === "landed" ? doneLeftOut : 0}
                  newCount={
                    group === "queued" || group === "backlog"
                      ? newFilingCount(rows.get(group) ?? [])
                      : 0
                  }
                  open={isOpen}
                  selectedTaskIds={view.openTaskIds}
                  litTaskId={view.litTaskId}
                  stop={stop}
                  onStop={setLastStop}
                  onToggle={() => toggle(group)}
                  onOpen={openTask}
                  onPeek={peek}
                  onPeekPart={peekPart}
                  onLeave={leave}
                  onFocusRow={focusRow}
                  onBlurRow={blurRow}
                  press={tasks ? press : undefined}
                  onStart={startTask}
                  onFocusStart={focusStart}
                  onPin={tasks ? pinTask : undefined}
                />
              );
            })}
        </div>
      </div>
    </>
  );
}

function boxKey(row: HTMLElement): string {
  const { top, left, width, height } = row.getBoundingClientRect();
  return [top, left, width, height].map(Math.round).join(",");
}

/** A quiet path in the reserved gutter, arrow at the blocker. */
function edgePath(fromY: number, toY: number, lane: number): string {
  const x = 8 + lane * 10;
  const dir = toY >= fromY ? 1 : -1;
  const turn = 5;
  return [
    `M ${DEPENDENCY_VISUAL.gutterPx} ${fromY}`,
    `H ${x + turn}`,
    `Q ${x} ${fromY} ${x} ${fromY + dir * turn}`,
    `V ${toY - dir * turn}`,
    `Q ${x} ${toY} ${x + turn} ${toY}`,
    `H ${DEPENDENCY_VISUAL.gutterPx - 4}`,
    `M ${DEPENDENCY_VISUAL.gutterPx - 8} ${toY - 3}`,
    `L ${DEPENDENCY_VISUAL.gutterPx - 3} ${toY}`,
    `L ${DEPENDENCY_VISUAL.gutterPx - 8} ${toY + 3}`,
  ].join(" ");
}

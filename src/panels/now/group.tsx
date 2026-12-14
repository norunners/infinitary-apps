import type { PanelTaskBoard, PanelTaskRow } from "@infinitary/contracts";
import { PanelExpandChevron, TaskPriorityGlyph, useInPlaceReveal } from "@infinitary/ui";
import { useMemo } from "react";
import { groupNavKey, rowNavKey } from "./nav";
import { barSegments, barWords, PartsBar, useBarRest } from "./partsBar";
import { RestSubline, restStartsOf } from "./restSubline";
import { Row } from "./row";
import {
  type FoldedRows,
  failedStartCount,
  foldedRowsOf,
  isGatheredGroup,
  isPriorityGroup,
  isTagGroup,
  type ListGroup,
  type NowRow,
  OPEN_BY_DEFAULT,
  PANEL_GROUP_LABELS,
  type PanelGroup,
  partsBarOf,
  partsCountOf,
  priorityGroupLevel,
  projectNameOf,
  rowControlsOf,
} from "./rows";
import { failedCountWords, newCountWords } from "./words";

export const NONE: ReadonlySet<string> = new Set();

/** The last press on a row's Start: the row as it stood, and the app's refusal once it answered. */
export type StartPress = { taskId: string; updatedAt: number; refusal: string | null };

/** One group: its header, and its rows while it is open. Painted by the panel, and by panel.test.tsx. */
export function Group({
  group,
  label,
  bar,
  rows,
  fold,
  collapsed = NONE,
  onFold,
  board,
  leftOut = 0,
  newCount = 0,
  open,
  selectedTaskIds,
  litTaskId,
  stop = null,
  onStop,
  onToggle,
  onOpen,
  onPeek,
  onPeekPart,
  onLeave,
  onFocusRow,
  onBlurRow,
  press,
  onStart,
  onFocusStart,
  onPin,
}: {
  group: ListGroup;
  /** A gathered group's name: its tag's or No tag, or its priority's word. */
  label?: string | undefined;
  /** A folded gathered group's bar: each task's state and id (`barWords`), drawn under its name. */
  bar?: string | undefined;
  rows: NowRow[];
  /** The rows with the collapsed tasks' parts left out; all of them when absent. */
  fold?: FoldedRows | undefined;
  /** The tasks collapsed now: a collapsed row draws its bar. */
  collapsed?: ReadonlySet<string>;
  /** Collapse or expand a task's parts; the control is drawn only where it is set. */
  onFold?: (ids: readonly string[], on: boolean) => void;
  board: PanelTaskBoard;
  /** Rows of this group the board left out until it is read whole (`leftOutDone`), counted with its own. */
  leftOut?: number;
  /** Crew-filed rows in this group the captain has not opened. */
  newCount?: number;
  open: boolean;
  selectedTaskIds: readonly string[];
  /** The task a rest anywhere in the window lights (INF-237): its row takes the rest look. */
  litTaskId: string | null;
  /** The list's one Tab stop (./nav.ts), when it is in this group. */
  stop?: string | null;
  /** Focus reached a stop in this group: it becomes the list's Tab stop. */
  onStop?: (key: string) => void;
  onToggle: () => void;
  /** A row was pressed: it opens its task, or the part a segment of its bar names. */
  onOpen: (taskId: string) => void;
  /** The row the pointer or the keyboard rests on, or null on a press. */
  onPeek?: (row: HTMLElement | null, task?: PanelTaskRow) => void;
  /** The pointer rests on a segment of a collapsed row's bar that names this part. */
  onPeekPart?: (row: HTMLElement, task: PanelTaskRow, partId: string) => void;
  /** The pointer or the keyboard left this row: what rests on it, and only that, goes. */
  onLeave?: (row: HTMLElement) => void;
  /** Focus reached a row: the keyboard rests on it. */
  onFocusRow?: (row: HTMLElement, task: PanelTaskRow) => void;
  /** Focus left a row for somewhere else; a row removed while focused hears none. */
  onBlurRow?: (row: HTMLElement) => void;
  /**
   * Set where the panel moves tasks: backlog rows offer their Start, and
   * this is the last press on one (null before any).
   */
  press?: StartPress | null;
  /** A row's Start was pressed, and it can start. */
  onStart?: (task: PanelTaskRow) => void;
  /** Focus reached a row's Start or its pin. */
  onFocusStart?: (start: HTMLElement, row: HTMLElement, task: PanelTaskRow) => void;
  /** Set where the panel pins tasks: every row offers its pin, and a press pins or unpins it. */
  onPin?: ((task: PanelTaskRow) => void) | undefined;
}) {
  const tagGroup = isTagGroup(group) ? group : undefined;
  const gathered = isGatheredGroup(group);
  const level = isPriorityGroup(group) ? priorityGroupLevel(group) : null;
  const collapsible = gathered || !OPEN_BY_DEFAULT.has(group as PanelGroup);
  const reveal = useInPlaceReveal(open);
  const projects = board.projects;
  // A crew write in another group leaves this group's actual elements
  // untouched, not just the Row components' memoized paints (INF-2221).
  const body = useMemo(() => {
    // A folded group still lists the rows `foldedRowsOf` names, under its bar or head.
    const listed = open ? (fold?.shown ?? rows) : foldedRowsOf(group, rows);
    if (listed.length === 0) return null;
    const names = { projects };
    const starts = gathered ? new Map() : restStartsOf(listed);
    return listed.flatMap(({ task, depth, home, group: rowGroup }) => {
      const rest = starts.get(task.id);
      // A row in a gathered group reads as it does in the group it lists in by status.
      const controls = rowControlsOf(task, rowGroup, home);
      const navKey = rowNavKey(task.id, tagGroup);
      const start = press !== undefined ? controls.start : null;
      const pressed =
        press?.taskId === task.id && press.updatedAt === task.updatedAt ? press : null;
      const count = partsCountOf(task);
      const folds = onFold !== undefined && fold?.parents.has(task.id) === true;
      const shut = folds && collapsed.has(task.id);
      const row = (
        <Row
          key={task.id}
          group={rowGroup}
          home={home ?? null}
          task={task}
          depth={depth}
          projectName={projectNameOf(names, task)}
          selected={selectedTaskIds.includes(task.id)}
          lit={litTaskId === task.id}
          navKey={navKey}
          isStop={stop === navKey}
          onStop={onStop}
          onOpen={onOpen}
          onPeek={onPeek}
          onPeekPart={onPeekPart}
          onLeave={onLeave}
          onFocusRow={onFocusRow}
          onBlurRow={onBlurRow}
          startLabel={start?.label}
          startReason={pressed?.refusal ?? start?.reason ?? null}
          startBusy={pressed !== null && pressed.refusal === null}
          onStart={onStart}
          onFocusStart={onFocusStart}
          onPin={controls.pin ? onPin : undefined}
          parts={count ? `${count.closed}/${count.total}` : undefined}
          folds={folds}
          shut={shut}
          bar={shut ? barWords(partsBarOf(board, task)) : undefined}
          onFold={onFold}
        />
      );
      return rest ? [<RestSubline key={`rest:${rest}`} rest={rest} />, row] : [row];
    });
  }, [
    open,
    rows,
    fold,
    collapsed,
    onFold,
    board,
    projects,
    selectedTaskIds,
    litTaskId,
    stop,
    onStop,
    onOpen,
    onPeek,
    onPeekPart,
    onLeave,
    onFocusRow,
    onBlurRow,
    press,
    onStart,
    onFocusStart,
    onPin,
    tagGroup,
    gathered,
    group,
  ]);
  // A folded gathered group's bar rests and presses as a collapsed task's does.
  const segments = bar ? barSegments(bar) : [];
  const taskOf = (id: string) => rows.find((row) => row.task.id === id)?.task;
  const barRest = useBarRest(segments, {
    onPart: (header, partId) => {
      const task = taskOf(partId);
      if (task) onPeekPart?.(header, task, partId);
    },
    onSelf: (header) => onLeave?.(header),
    onLeave: (header) => onLeave?.(header),
    onPress: () => onPeek?.(null),
  });
  return (
    <div data-now-group={group}>
      <button
        type="button"
        data-now-group-header={group}
        data-now-barred={bar ? "" : undefined}
        // A group that is always open has a label, not a stop.
        data-now-nav={collapsible ? groupNavKey(group) : undefined}
        tabIndex={collapsible && stop === groupNavKey(group) ? 0 : -1}
        aria-expanded={collapsible ? (open ? "true" : "false") : undefined}
        onClick={
          collapsible
            ? (event) => {
                const part = bar ? barRest.partAt(event.target) : null;
                if (part) onOpen(part.id);
                else onToggle();
              }
            : undefined
        }
        onFocus={collapsible ? () => onStop?.(groupNavKey(group)) : undefined}
        {...(bar ? barRest.handlers : {})}
      >
        {/* Normal has no mark, as a normal row has none; the word names each level. */}
        {level !== null && level !== "normal" && <TaskPriorityGlyph level={level} />}
        <span
          className={tagGroup ? "label tag" : "label"}
          data-now-group-label=""
          data-now-tag-group={tagGroup ? "" : undefined}
          data-now-priority-group={level ?? undefined}
        >
          {gathered ? label : PANEL_GROUP_LABELS[group as PanelGroup]}
        </span>
        {collapsible && (
          // A collapsed group is its count; the two open groups show their
          // label without one.
          <>
            <span className="n" data-now-count={group}>
              {rows.length + leftOut}
            </span>
            {group === "backlog" && failedStartCount(rows.map((row) => row.task)) > 0 && (
              <span className="n" data-now-failed={group}>
                {failedCountWords(failedStartCount(rows.map((row) => row.task)))}
              </span>
            )}
            {newCount > 0 && (
              <span className="n" data-now-new={group}>
                {newCountWords(newCount)}
              </span>
            )}
            <span className="caret" data-now-caret="" aria-hidden="true">
              <PanelExpandChevron collapsed={!open} />
            </span>
          </>
        )}
        {bar && <PartsBar segments={segments} restedPart={barRest.restedPart} />}
      </button>
      {body && (
        <div
          data-in-place-reveal={open && reveal ? "drift" : undefined}
          style={{ display: "flex", flexDirection: "column", gap: 2 }}
        >
          {body}
        </div>
      )}
    </div>
  );
}

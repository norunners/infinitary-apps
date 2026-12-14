import type { PanelTaskRow } from "@infinitary/contracts";
import {
  PanelExpandChevron,
  PinGlyph,
  pinActionLabel,
  TaskPriorityMark,
  TaskStatusMark,
  taskPriorityLabelPart,
  taskStatusLabel,
  taskStatusOf,
  useRestLabel,
} from "@infinitary/ui";
import {
  type CSSProperties,
  type FocusEvent,
  memo,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import * as m from "./messages.generated";
import { barSegments, PartsBar, useBarRest } from "./partsBar";
import { isPinned, type NowGroup, type PanelGroup, rowTrailing, wordOf } from "./rows";
import { foldLabel, partsCountWords, ROW_COLLAPSED_WORDS } from "./words";

/**
 * The rows the paint in progress built (INF-2105): reset as the panel
 * renders, counted by each row that renders, and carried on the paint's
 * `now:render` measure as `detail.rows`, so a journey reads the work a
 * change caused rather than its duration alone.
 */
export const painted = { rows: 0 };

/**
 * Only rows whose data, highlight, selection or Tab stop changed paint
 * again: every input is a value or a stable callback, and the task object
 * holds across pushes that never touched it (./reconcile.ts).
 */
export const Row = memo(function Row({
  group,
  home,
  task,
  depth,
  projectName,
  selected,
  lit,
  navKey,
  isStop,
  onStop,
  onOpen,
  onPeek,
  onPeekPart,
  onLeave,
  onFocusRow,
  onBlurRow,
  startLabel,
  startReason = null,
  startBusy = false,
  onStart,
  onFocusStart,
  onPin,
  parts,
  folds = false,
  shut = false,
  bar,
  onFold,
}: {
  /** The actual rendered section, including open rows nested in Working. */
  group: PanelGroup;
  /** Where a pinned row would list unpinned: a pinned queued task keeps its wait line. */
  home: NowGroup | null;
  task: PanelTaskRow;
  depth: number;
  /** The project's display name, for the row's label; the row itself never shows it. */
  projectName: string;
  selected: boolean;
  lit: boolean;
  /** Its stop in the list (`rowNavKey`): its task's, or its task's in a tag group. */
  navKey: string;
  isStop: boolean;
  onStop?: (key: string) => void;
  onOpen: (taskId: string) => void;
  onPeek?: (row: HTMLElement | null, task?: PanelTaskRow) => void;
  onPeekPart?: (row: HTMLElement, task: PanelTaskRow, partId: string) => void;
  onLeave?: (row: HTMLElement) => void;
  onFocusRow?: (row: HTMLElement, task: PanelTaskRow) => void;
  onBlurRow?: (row: HTMLElement) => void;
  /** The row's Start, on a backlog row of a panel that moves tasks. */
  startLabel?: string | undefined;
  /** Why the Start cannot start the task now, in the app's words. */
  startReason?: string | null;
  /** A press on the Start waits for the app's answer. */
  startBusy?: boolean;
  onStart?: (task: PanelTaskRow) => void;
  onFocusStart?: (start: HTMLElement, row: HTMLElement, task: PanelTaskRow) => void;
  /** The row's pin, on a panel that pins tasks and a row with a task behind it (`rowControlsOf`). */
  onPin?: ((task: PanelTaskRow) => void) | undefined;
  /** Its finished parts and all of them, `3/7`, on a task with parts. */
  parts?: string | undefined;
  /** It has rows listed under it: it offers the collapse control. */
  folds?: boolean;
  shut?: boolean;
  /** A collapsed row's bar: each part's state and id, `state:id`, parted by spaces (`barWords`). */
  bar?: string | undefined;
  onFold?: ((ids: readonly string[], on: boolean) => void) | undefined;
}) {
  painted.rows += 1;
  const segments = bar ? barSegments(bar) : [];
  // The rest follows the pointer between the row and its bar's segments: a
  // segment that names a part rests on that part, the rest of the row, and
  // a segment that names none, on the task.
  const barRest = useBarRest(segments, {
    onPart: (row, partId) => onPeekPart?.(row, task, partId),
    onSelf: (row) => onPeek?.(row, task),
    onLeave: (row) => onLeave?.(row),
    onPress: () => onPeek?.(null),
  });
  const word = wordOf(task);
  const trailing = rowTrailing(task);
  const place = task.place ? ` · ${task.place.where}` : "";
  const waiting =
    task.blockedBy.length > 0
      ? ` · ${m.nowPanelRowBlockedBy({ keys: task.blockedBy.join(", ") })}`
      : "";
  const [closedParts = "", allParts = ""] = parts?.split("/") ?? [];
  const partsWords = parts ? ` · ${partsCountWords(Number(closedParts), Number(allParts))}` : "";
  const shutWords = shut ? ` · ${ROW_COLLAPSED_WORDS}` : "";
  const label = `${task.key} · ${task.title} · ${projectName}${place} · ${taskStatusLabel(taskStatusOf(task))}${taskPriorityLabelPart(task)}${waiting}${partsWords}${shutWords}`;
  const row = (
    <button
      type="button"
      data-now-row={task.id}
      data-now-row-group={group}
      data-now-key={task.key}
      data-now-blockers={task.blockedBy.join(" ") || undefined}
      data-now-status={task.status}
      data-now-selected={selected ? "" : undefined}
      data-now-lit={lit ? "" : undefined}
      data-now-trailing={trailing.outOfReach ? "" : undefined}
      data-now-out-of-reach={trailing.outOfReach ? "" : undefined}
      data-now-connecting={trailing.connecting ? "" : undefined}
      data-now-catching-up={trailing.catchingUp ? "" : undefined}
      data-now-collapsed={shut ? "" : undefined}
      data-now-nav={navKey}
      tabIndex={isStop ? 0 : -1}
      style={{ "--depth": String(depth) } as CSSProperties}
      aria-label={label}
      // A press opens what a rest there rests on (INF-4172): a segment that
      // names a part opens that part, as its own row does; the rest of the
      // row, a segment that names none, and Enter open the task.
      onClick={(event) => onOpen(barRest.partAt(event.target)?.id ?? task.id)}
      {...barRest.handlers}
      onFocus={(event: FocusEvent<HTMLButtonElement>) => {
        onStop?.(navKey);
        onFocusRow?.(event.currentTarget, task);
      }}
      onBlur={(event) => onBlurRow?.(event.currentTarget)}
    >
      <span data-now-dot="">
        <TaskStatusMark reading={taskStatusOf(task)} nativeTitle={false} />
      </span>
      <span className="title" data-now-title="">
        <TaskPriorityMark task={task} />
        <span className="title-key" data-now-title-key="">
          {`${task.key} `}
        </span>
        <span data-now-title-text="">{task.title}</span>
        {word && (
          <span className="word" data-now-word={word}>
            {` · ${word}`}
          </span>
        )}
      </span>
      {(group === "queued" || home === "queued") && task.queueWait && task.status === "open" && (
        <span data-now-queue-wait="">{task.queueWait.line}</span>
      )}
      {bar && <PartsBar segments={segments} restedPart={barRest.restedPart} />}
      {trailing.outOfReach && (
        // The row names neither its project nor its computer; it says only
        // why its computer cannot take work now, and a long title never cuts it.
        <span className="key reach" data-now-reach="">
          {trailing.reach}
        </span>
      )}
    </button>
  );
  if (startLabel === undefined && !onPin && parts === undefined && !folds) return row;
  const focusControl = (control: HTMLElement, row: HTMLElement, at: PanelTaskRow) => {
    onStop?.(navKey);
    onFocusStart?.(control, row, at);
  };
  return (
    <div data-now-item="" data-now-folds={folds || parts !== undefined ? "" : undefined}>
      {row}
      {(folds || parts !== undefined) && (
        <RowFold task={task} parts={parts} folds={folds} shut={shut} onFold={onFold} />
      )}
      <RowControls>
        {startLabel !== undefined && (
          <RowStart
            task={task}
            label={startLabel}
            reason={startReason}
            busy={startBusy}
            onStart={onStart}
            onFocusStart={focusControl}
            onBlurRow={onBlurRow}
          />
        )}
        {onPin && (
          <RowPin task={task} onPin={onPin} onFocusPin={focusControl} onBlurRow={onBlurRow} />
        )}
      </RowControls>
    </div>
  );
});

/**
 * A task's parts at its row's end (INF-3823's plan): the finished parts and
 * all of them in mono, `3/7`, and, where rows list under it, the panel's
 * own chevron, as on a folding group's header; a press collapses or expands
 * it. The keyboard collapses and expands from the row (← and →), so it is
 * no stop of its own. Its width is kept on the row's item (`--now-fold-w`)
 * so the title and the row's controls stay clear of it.
 */
function RowFold({
  task,
  parts,
  folds,
  shut,
  onFold,
}: {
  task: PanelTaskRow;
  parts: string | undefined;
  folds: boolean;
  shut: boolean;
  onFold?: ((ids: readonly string[], on: boolean) => void) | undefined;
}) {
  // The control is a span until rows list under the task, then a button: each
  // new element is measured and watched, so the room kept for it follows it,
  // also when it was first drawn while the panel was not shown (0 wide).
  const [box, setBox] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!box) return;
    const set = () => box.parentElement?.style.setProperty("--now-fold-w", `${box.offsetWidth}px`);
    set();
    const observer = new ResizeObserver(set);
    observer.observe(box);
    return () => observer.disconnect();
  }, [box]);
  const label = foldLabel(shut, task.key);
  const rest = useRestLabel(folds ? label : undefined);
  const restRef = rest.ref;
  // One stable ref, so a paint hands it no new element to set.
  const buttonRef = useCallback(
    (element: HTMLElement | null) => {
      setBox(element);
      restRef(element);
    },
    [restRef],
  );
  const count = parts && (
    <span className="n" data-now-parts="">
      {parts}
    </span>
  );
  if (!folds || !onFold) {
    return (
      <span data-now-fold="" aria-hidden="true" ref={setBox}>
        {count}
      </span>
    );
  }
  return (
    <button
      type="button"
      data-now-fold={task.id}
      tabIndex={-1}
      aria-label={label}
      aria-expanded={shut ? "false" : "true"}
      {...rest}
      ref={buttonRef}
      onClick={() => onFold([task.id], !shut)}
    >
      {count}
      <span className="caret" aria-hidden="true">
        <PanelExpandChevron collapsed={shut} />
      </span>
    </button>
  );
}

function rowOfControl(control: HTMLElement): HTMLElement | null {
  return control.closest("[data-now-item]")?.querySelector<HTMLElement>("[data-now-row]") ?? null;
}

/**
 * A row's controls, drawn over its right end while the pointer or the
 * keyboard rests on the row: a backlog row's Start, then the pin. The row's
 * title fades out under them, as wide as they are (`--now-start-w`).
 */
function RowControls({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const set = () => box.parentElement?.style.setProperty("--now-start-w", `${box.offsetWidth}px`);
    set();
    const observer = new ResizeObserver(set);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  return (
    <span data-now-controls="" ref={ref}>
      {children}
    </span>
  );
}

/**
 * A row's pin (INF-3127): a pin icon and no text, filled while the task is
 * pinned, its rest label saying what a press does - Pin INF-402, or Unpin
 * INF-402. It is no stop of its own: → from the row (or its Start) reaches
 * it, Enter or Space presses it, ← goes back.
 */
function RowPin({
  task,
  onPin,
  onFocusPin,
  onBlurRow,
}: {
  task: PanelTaskRow;
  onPin: (task: PanelTaskRow) => void;
  onFocusPin?: (pin: HTMLElement, row: HTMLElement, task: PanelTaskRow) => void;
  onBlurRow?: (row: HTMLElement) => void;
}) {
  const pinned = isPinned(task);
  const label = pinActionLabel(pinned, task.key);
  const rest = useRestLabel(label);
  return (
    <button
      type="button"
      data-now-pin={task.id}
      data-now-control=""
      data-now-pinned={pinned ? "" : undefined}
      tabIndex={-1}
      aria-label={label}
      aria-pressed={pinned ? "true" : "false"}
      {...rest}
      onClick={() => onPin(task)}
      onKeyDown={rest.onKeyDown}
      onFocus={(event) => {
        rest.onFocus(event);
        const row = rowOfControl(event.currentTarget);
        if (row) onFocusPin?.(event.currentTarget, row, task);
      }}
      onBlur={(event) => {
        rest.onBlur(event);
        const row = rowOfControl(event.currentTarget);
        if (row) onBlurRow?.(row);
      }}
    >
      <PinGlyph pinned={pinned} />
    </button>
  );
}

/**
 * A backlog row's Start (INF-1663): beside the row, drawn over its right end
 * while the pointer or the keyboard rests on the row, before its pin. It is
 * no stop of its own: → from the row reaches it, Enter presses it, ← goes back. A Start
 * that cannot start stays reachable, dim, with its reason on rest.
 */
function RowStart({
  task,
  label,
  reason,
  busy,
  onStart,
  onFocusStart,
  onBlurRow,
}: {
  task: PanelTaskRow;
  label: string;
  reason: string | null;
  busy: boolean;
  onStart?: (task: PanelTaskRow) => void;
  onFocusStart?: (start: HTMLElement, row: HTMLElement, task: PanelTaskRow) => void;
  onBlurRow?: (row: HTMLElement) => void;
}) {
  const rest = useRestLabel(reason ?? undefined, { fact: true });
  const off = reason !== null || busy;
  return (
    <button
      type="button"
      data-now-start={task.id}
      data-now-control=""
      tabIndex={-1}
      aria-label={`${label} ${task.key}`}
      aria-disabled={off ? "true" : undefined}
      aria-description={reason ?? undefined}
      {...rest}
      onClick={() => {
        if (!off) onStart?.(task);
      }}
      onKeyDown={rest.onKeyDown}
      onFocus={(event) => {
        rest.onFocus(event);
        const row = rowOfControl(event.currentTarget);
        if (row) onFocusStart?.(event.currentTarget, row, task);
      }}
      onBlur={(event) => {
        rest.onBlur(event);
        const row = rowOfControl(event.currentTarget);
        if (row) onBlurRow?.(row);
      }}
    >
      {label}
    </button>
  );
}

import type { CenterView } from "../stack";

/**
 * Which side-by-side column holds the keyboard, and the column each one was
 * last reached from (docs/keyboard.md, "Side-by-side views"), read from
 * where focus goes, whatever moved it: a key, a press or F6. Esc in a
 * column goes back to the one it was reached from (`columnEscape`).
 * Window memory, kept off the store since nothing draws from the history.
 */

export const COLUMN_ATTRIBUTE = "data-view-column";

const cameFromColumn = new Map<CenterView, CenterView>();
let last: CenterView | null = null;

function columnOf(element: Element | null): CenterView | null {
  const view = element?.closest(`[${COLUMN_ATTRIBUTE}]`)?.getAttribute(COLUMN_ATTRIBUTE);
  return view === "list" || view === "stack" || view === "conversation" ? view : null;
}

/** The column that holds focus now, or null when focus is outside them all. */
export function focusedColumn(): CenterView | null {
  return columnOf(document.activeElement);
}

/** The column `view` was last reached from, or null. */
export function cameFrom(view: CenterView): CenterView | null {
  return cameFromColumn.get(view) ?? null;
}

/**
 * The column the keyboard was last in, kept while focus is outside them
 * all (the message box, a side panel), or null once the columns stood down.
 */
export function lastColumn(): CenterView | null {
  return last;
}

/** Notes where focus went: a column reached from another one remembers it. */
export function noteColumnFocus(target: EventTarget | null): void {
  const view = target instanceof Element ? columnOf(target) : null;
  if (!view) return;
  if (last && last !== view) cameFromColumn.set(view, last);
  last = view;
}

/** The columns stood down: nothing is remembered for the next time they stand. */
export function forgetColumnFocus(): void {
  cameFromColumn.clear();
  last = null;
}

/**
 * Where the keyboard lands in a column: the list's rows, else the
 * conversation's newest card tile, else the column itself.
 */
export function columnStart(root: HTMLElement): HTMLElement {
  const start = root.querySelector<HTMLElement>("[data-column-start]");
  if (start) return start;
  const tiles = root.querySelectorAll<HTMLElement>("[data-conversation-card]");
  return tiles[tiles.length - 1] ?? root;
}

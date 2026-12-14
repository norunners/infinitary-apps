import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { focusWithRing } from "../../design/focus";
import type { CenterView } from "../stack";
import { useShellStore } from "../store";
import {
  columnStart,
  focusedColumn,
  forgetColumnFocus,
  lastColumn,
  noteColumnFocus,
} from "./columnFocus";
import { type ColumnBand, keepsConversation } from "./viewColumns";

/**
 * Writes the band to the stack slice. When fewer columns stand, the column
 * the keyboard was last in decides whether the conversation stays
 * (`keepsConversation`); the message box and the side panels leave that
 * column as it was.
 */
function standColumns(band: ColumnBand): void {
  const was = useShellStore.getState().viewBand;
  if (was === band) return;
  useShellStore.setState({ viewBand: band });
  if (band < was) {
    const keep = keepsConversation(band, lastColumn());
    const { conversation: open, closeConversation } = useShellStore.getState();
    if (!keep) closeConversation();
    // Set directly, not through `openConversation`, whose focus request
    // would take the keyboard: a change of width moves no focus.
    else if (!open) useShellStore.setState({ conversation: {} });
    else if (open.opened !== undefined)
      useShellStore.setState({ conversation: { ...open, opened: undefined } });
  }
  if (band === 1) forgetColumnFocus();
}

/**
 * Writes the stage's band to the stack slice and returns the column that
 * holds the keyboard, whatever moved it there, for the switch's underline;
 * each column remembers the one it was reached from (docs/keyboard.md,
 * "Side-by-side views").
 */
export function useColumnBand(band: ColumnBand): CenterView | null {
  const columns = band > 1;
  const [focusedView, setFocusedView] = useState<CenterView | null>(null);
  useLayoutEffect(() => standColumns(band), [band]);
  // Whenever the layer is down (Settings in front, the stack emptied) the
  // stage stands one view, so the empty stage and what reads the band
  // (the strip, `firstmate.reply`) see no columns.
  useEffect(
    () => () => {
      standColumns(1);
      useShellStore.setState({ cardColumnShift: 0 });
    },
    [],
  );
  useEffect(() => {
    if (!columns) return;
    const read = (event: Event) => {
      noteColumnFocus(event.type === "focusin" ? event.target : document.activeElement);
      setFocusedView(focusedColumn());
    };
    // Focus going into a card's frame moves no focus in this document: the
    // window's blur says it went, and the frame element is then the active one.
    const frame = (event: Event) => window.setTimeout(() => read(event), 0);
    document.addEventListener("focusin", read);
    window.addEventListener("blur", frame);
    setFocusedView(focusedColumn());
    return () => {
      document.removeEventListener("focusin", read);
      window.removeEventListener("blur", frame);
    };
  }, [columns]);
  return focusedView;
}

/**
 * A column asked to take the keyboard (`focusColumn`) restores a maximized
 * card first, as Esc does; then the card's takes the keyboard through the
 * card focus request, the list's and the conversation's here. A card focus
 * request alone never restores a card (`CardLayer`).
 */
export function useColumnFocusRequest(
  maximized: boolean,
  restore: () => void,
  listColumn: RefObject<HTMLDivElement | null>,
  conversationColumn: RefObject<HTMLDivElement | null>,
): void {
  const columnFocus = useShellStore((s) => s.columnFocus);
  // A request already served before this mount (the layer comes back from
  // Settings or with the first card) is never served again.
  const columnFocused = useRef(useShellStore.getState().columnFocus.seq);
  useLayoutEffect(() => {
    if (columnFocus.seq === columnFocused.current) return;
    if (maximized) {
      restore();
      return;
    }
    columnFocused.current = columnFocus.seq;
    if (columnFocus.view === "stack") return;
    const root = columnFocus.view === "list" ? listColumn.current : conversationColumn.current;
    if (!root) return;
    const start = columnStart(root);
    // The column itself takes the keyboard unringed: the switch's underline
    // says where it is, and a ring round the column's box would draw nothing it holds.
    if (start === root) root.focus({ preventScroll: true });
    else focusWithRing(start, { preventScroll: true });
  });
}

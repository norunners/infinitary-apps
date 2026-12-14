import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

/**
 * A long list that draws only the rows near its scroller's visible box
 * (docs/renderer.md, "Long lists"): the rows above and below stand as two
 * spaces of their height, so a list of thousands opens and scrolls as fast
 * as one of a screenful. Each drawn row is measured as it draws; a row not
 * drawn yet counts at an estimate until it is.
 */

/** The rows to draw, `start` up to but not including `end`, and the space above and below them. */
export type RowsInView = { start: number; end: number; before: number; after: number };

/**
 * Which rows touch the box from `top` to `top + height`, widened by
 * `overscan` on each side, in a list whose row `i` is `heights[i]` tall
 * with `gap` between each two rows. `fromEnd` reads the box as the list's
 * end, wherever the scroller stands: the box a list shows when it opens at
 * its newest row, before anything has scrolled it.
 */
export function rowsInView(input: {
  heights: readonly number[];
  gap: number;
  top: number;
  height: number;
  overscan: number;
  fromEnd: boolean;
}): RowsInView {
  const { heights, gap, overscan } = input;
  const count = heights.length;
  if (count === 0) return { start: 0, end: 0, before: 0, after: 0 };
  let total = 0;
  for (const h of heights) total += h;
  total += gap * (count - 1);
  const top = input.fromEnd ? Math.max(0, total - input.height) : Math.max(0, input.top);
  const from = top - overscan;
  const to = top + input.height + overscan;
  let start = count;
  let end = count;
  let before = 0;
  let offset = 0;
  for (let i = 0; i < count; i += 1) {
    const bottom = offset + (heights[i] ?? 0);
    if (start === count && bottom >= from) {
      start = i;
      before = offset;
    }
    if (start !== count && offset > to) {
      end = i;
      break;
    }
    offset = bottom + gap;
  }
  if (start === count) {
    // The box stands past the list's end: keep the last row, so the list is never empty.
    start = count - 1;
    end = count;
    before = total - (heights[count - 1] ?? 0);
  }
  let drawnBottom = before;
  for (let i = start; i < end; i += 1) drawnBottom += (heights[i] ?? 0) + (i > start ? gap : 0);
  return { start, end, before, after: Math.max(0, total - drawnBottom) };
}

/** How far past the visible box rows are drawn, in px, so a scroll shows drawn rows. */
const OVERSCAN_PX = 600;

/**
 * A row's height as laid out, to the fraction of a pixel so thousands of
 * rows add up to the list, and before any transform: the stage scales a
 * card while it comes in, which a bounding box would read as a shorter row.
 */
const heightOf = (entry: ResizeObserverEntry) =>
  entry.borderBoxSize?.[0]?.blockSize ?? (entry.target as HTMLElement).offsetHeight;

/**
 * Windowed rows for the list `list` inside `scroller`, keyed by `keys` in
 * the list's order. `follow` says whether the reader stands at the list's
 * end, where it opens: then the rows drawn are the last ones and the
 * scroller is kept at its end as rows are measured and the list grows. A
 * row keeps its measured height by its key, so a list that grows, or reads
 * older rows in above, keeps what it measured.
 *
 * `all` draws every row while it holds, for a reader that walks the whole
 * list's words, such as Find in this card. `measured` is a caller's own
 * store of the heights read, for a list drawn again where it was left: a
 * place kept in pixels lands on the same row only if the rows above it
 * count at the heights they had.
 *
 * `rowRef(key)` goes on each drawn row's element; `sync()` reads the
 * scroller again after code moved it, so the rows drawn follow before the
 * frame paints; `reveal(key)` scrolls a row not drawn yet into the box.
 */
export function useWindowedRows({
  scroller,
  list,
  keys,
  estimate,
  gap = 0,
  follow,
  all = false,
  measured: kept,
}: {
  scroller: React.RefObject<HTMLElement | null>;
  list: React.RefObject<HTMLElement | null>;
  keys: readonly string[];
  estimate: number;
  gap?: number;
  follow: () => boolean;
  all?: boolean;
  measured?: Map<string, number>;
}) {
  const ownHeights = useRef(new Map<string, number>());
  const measured = useRef(ownHeights.current);
  measured.current = kept ?? ownHeights.current;
  const [, setMeasures] = useState(0);
  const [view, setView] = useState<{ top: number; height: number }>({ top: 0, height: 0 });
  const elements = useRef(new Map<Element, string>());
  const refs = useRef(new Map<string, (element: HTMLElement | null) => void>());
  const followed = useRef(follow);
  followed.current = follow;
  /** Where the scroller stood when last read or moved here. */
  const seenTop = useRef<number | null>(null);

  const observer = useMemo(
    () =>
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver((entries) => {
            let changed = false;
            for (const entry of entries) {
              const key = elements.current.get(entry.target);
              if (key === undefined || !entry.target.isConnected) continue;
              const height = heightOf(entry);
              if (measured.current.get(key) !== height) {
                measured.current.set(key, height);
                changed = true;
              }
            }
            if (changed) setMeasures((n) => n + 1);
          }),
    [],
  );

  /** Reads where the box stands over the list: the scroller's place less where the list begins in it. */
  const sync = useCallback(() => {
    const node = scroller.current;
    if (!node) return;
    const rows = list.current;
    const listTop = rows
      ? rows.getBoundingClientRect().top - node.getBoundingClientRect().top + node.scrollTop
      : 0;
    seenTop.current = node.scrollTop;
    const top = node.scrollTop - listTop;
    const height = node.clientHeight;
    setView((was) => (was.top === top && was.height === height ? was : { top, height }));
  }, [scroller, list]);

  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node) return;
    sync();
    node.addEventListener("scroll", sync, { passive: true });
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
    resized?.observe(node);
    return () => {
      node.removeEventListener("scroll", sync);
      resized?.disconnect();
    };
  }, [scroller, sync]);

  // Leaving `all` reads the scroller before the frame paints: a scroll made
  // while every row drew, such as Find bringing a match into sight, reaches
  // the scroll listener only a frame later.
  useLayoutEffect(() => {
    if (!all) sync();
  }, [all, sync]);

  useLayoutEffect(() => () => observer?.disconnect(), [observer]);

  const heights = keys.map((key) => measured.current.get(key) ?? estimate);
  const boxHeight =
    view.height ||
    scroller.current?.clientHeight ||
    (typeof window === "undefined" ? 0 : window.innerHeight);
  const range = all
    ? { start: 0, end: keys.length, before: 0, after: 0 }
    : rowsInView({
        heights,
        gap,
        top: view.top,
        height: boxHeight,
        overscan: OVERSCAN_PX,
        fromEnd: follow(),
      });

  // A reader at the end stays there as rows are measured and the list grows;
  // a list with no rows, such as one its owner shows another view of, holds no end to follow.
  // A scroller moved up since it was last read, such as by Find bringing a
  // match into sight, has left the end though its scroll event, and so
  // `follow`, comes a frame later: rows measured in between leave it there.
  useLayoutEffect(() => {
    const node = scroller.current;
    if (
      node &&
      keys.length > 0 &&
      followed.current() &&
      !(seenTop.current !== null && node.scrollTop < seenTop.current - 1) &&
      node.scrollTop + node.clientHeight < node.scrollHeight
    ) {
      node.scrollTop = node.scrollHeight;
      seenTop.current = node.scrollTop;
    }
  });

  // Rows no longer drawn are let go, and so are the keys the list no longer holds.
  useLayoutEffect(() => {
    for (const element of [...elements.current.keys()])
      if (!element.isConnected) {
        observer?.unobserve(element);
        elements.current.delete(element);
      }
    if (measured.current.size > keys.length * 2) {
      const held = new Set(keys);
      for (const key of [...measured.current.keys()])
        if (!held.has(key)) measured.current.delete(key);
      for (const key of [...refs.current.keys()]) if (!held.has(key)) refs.current.delete(key);
    }
  });

  // One ref callback per key, kept, so React calls it as the row mounts and not on every draw.
  const rowRef = useCallback(
    (key: string) => {
      let ref = refs.current.get(key);
      if (!ref) {
        ref = (element: HTMLElement | null) => {
          if (!element) return;
          // The observer reads its height once laid out, before the frame paints.
          elements.current.set(element, key);
          observer?.observe(element);
        };
        refs.current.set(key, ref);
      }
      return ref;
    },
    [observer],
  );

  /** Scrolls the row of `key` into the middle of the box, as far as the heights known so far place it. */
  const reveal = useCallback(
    (key: string) => {
      const node = scroller.current;
      const index = keys.indexOf(key);
      if (!node || index < 0) return;
      const rows = list.current;
      let offset = rows
        ? rows.getBoundingClientRect().top - node.getBoundingClientRect().top + node.scrollTop
        : 0;
      for (let i = 0; i < index; i += 1)
        offset += (measured.current.get(keys[i] ?? "") ?? estimate) + gap;
      const own = measured.current.get(key) ?? estimate;
      node.scrollTop = Math.max(0, offset - (node.clientHeight - own) / 2);
      sync();
    },
    [keys, scroller, list, estimate, gap, sync],
  );

  return { ...range, rowRef, sync, reveal };
}

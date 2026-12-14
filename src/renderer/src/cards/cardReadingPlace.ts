import { useCallback } from "react";

/** In-session reading places, like reply drafts; never saved across a restart. */
const places = new Map<string, number>();

/**
 * A remounted card waits for its body to draw before restoring the saved
 * reading place. Only a `shown` copy is where the captain reads: the stage
 * prepares a live card's successor unseen and bare, with less room to
 * scroll, so a prepared or leaving copy saves nothing and its restore stays
 * pending - a restore its final height cuts short is not the captain's place
 * (INF-2043). Showing the copy restores the place again.
 */
export function useCardReadingPlace(id: string, shown = true) {
  return useCallback(
    (body: HTMLDivElement | null) => {
      if (!body) return;
      const top = places.get(id) ?? 0;
      let restored = top === 0;
      // Where the last restore left the body: its end, while the body is too
      // short to hold the place, as when a fold read last visit is closed now.
      let left: number | undefined;
      // A person who scrolls before the saved place is reachable keeps the place they chose.
      const taken = () => {
        restored = true;
      };
      // Their wheel, trackpad and keys over the body's frame reach the frame's
      // own page, never these listeners, so their scroll is read from where it
      // put the body: above where the restore left it, which a body cut short
      // by its own end never is. A scroll to the top drops the edge fade's
      // attribute, and the restore that change runs must not put the body
      // back at its end, or its top can never be read.
      const moved = () =>
        shown &&
        left !== undefined &&
        body.scrollTop < Math.min(left, body.scrollHeight - body.clientHeight) - 1;
      const restore = () => {
        if (restored) return;
        if (moved()) {
          taken();
          return;
        }
        body.scrollTop = top;
        left = body.scrollTop;
        if (shown && left >= top - 1) restored = true;
      };
      const keep = () => {
        if (!restored && moved()) taken();
        if (shown && restored) places.set(id, body.scrollTop);
      };
      const resize = new ResizeObserver(restore);
      resize.observe(body);
      const changes = new MutationObserver(restore);
      changes.observe(body, { childList: true, subtree: true, attributes: true });
      body.addEventListener("scroll", keep, { passive: true });
      body.addEventListener("wheel", taken, { passive: true });
      body.addEventListener("touchmove", taken, { passive: true });
      body.addEventListener("keydown", taken);
      restore();
      return () => {
        keep();
        resize.disconnect();
        changes.disconnect();
        body.removeEventListener("scroll", keep);
        body.removeEventListener("wheel", taken);
        body.removeEventListener("touchmove", taken);
        body.removeEventListener("keydown", taken);
      };
    },
    [id, shown],
  );
}

/** A place saved under a namespace is for an entry that is not a live stack card. */
const OWN_PLACE = /^(record|past|conversation):/;

/** A task record's reading place; the stack never retires it. */
export const recordReadingPlaceId = (taskId: string) => `record:${taskId}`;

/** A past card's reading place; the stack never retires it. */
export const pastReadingPlaceId = (cardId: string) => `past:${cardId}`;

/** The record sections the captain left open, per task, for this session only. */
export const recordOpenSections = new Map<string, string[]>();

/** Closing a record or past card ends its visit: reopening starts at the top and compact. */
export function forgetReadingPlace(id: string): void {
  places.delete(id);
  if (id.startsWith("record:")) recordOpenSections.delete(id.slice("record:".length));
}

/** Retire reading places only when their open cards leave the saved stack. */
export function retainCardReadingPlaces(ids: ReadonlySet<string>): void {
  for (const id of places.keys()) if (!OWN_PLACE.test(id) && !ids.has(id)) places.delete(id);
}

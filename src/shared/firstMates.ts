import { z } from "zod";

/**
 * The first mates a desktop keeps, as its window's switcher and Settings →
 * Devices read them (docs/view.md, "Several first mates").
 */

/** This computer's own first mate, as a row's id and as the shown one. */
export const OWN_FIRST_MATE = "own";

/**
 * Whether a kept first mate answers from here: `shown` for the one the window
 * shows, whose top line says its contact; `answers` or `not-answering` as its
 * link in the background is in reach or not; `checking` while that link dials;
 * `cannot-control` once that first mate refused this computer's window because
 * its Can control your first mate is off (docs/view.md, "A computer that
 * cannot control"), which the window offers no way to switch to.
 */
export const firstMateReachSchema = z.enum([
  "shown",
  "answers",
  "not-answering",
  "checking",
  "cannot-control",
]);
export type FirstMateReach = z.infer<typeof firstMateReachSchema>;

export const firstMateRowSchema = z.strictObject({
  /** `own`, or the kept first mate's id on this computer's list. */
  id: z.string().min(1).max(64),
  /** Its computer's name: this computer's own for its own first mate. */
  name: z.string().min(1).max(128),
  own: z.boolean(),
  reach: firstMateReachSchema,
  /** This computer runs that first mate's work (docs/view.md, "A Mac that runs work"). */
  runsWork: z.boolean(),
  /**
   * A first mate on an older version took this computer as one that runs
   * work, since it could not hear that this computer only controls; none
   * runs here (docs/devices.md, "A computer that only controls").
   */
  listedAsWork: z.boolean(),
});
export type FirstMateRow = z.infer<typeof firstMateRowSchema>;

export const firstMatesViewSchema = z.strictObject({
  /** The row the window shows. */
  shown: z.string().min(1).max(64),
  /** This computer's own first mate first, where it hosts one, then each kept one in the order it was added. */
  rows: z.array(firstMateRowSchema).max(65),
  /** Join by its address works from here (docs/view.md, "Joining by its address"). */
  joinsByAddress: z.boolean(),
  /**
   * A join from here keeps this computer's own first mate and every kept one,
   * and only controls the new one; false where it replaces this computer's
   * own first mate, at a first launch where nothing was done yet or beside a
   * command, as joining always has (docs/view.md, "Several first mates").
   */
  keeps: z.boolean(),
});
export type FirstMatesView = z.infer<typeof firstMatesViewSchema>;

/** The switcher and its key show only while more than one first mate is kept. */
export function switches(view: FirstMatesView | null): boolean {
  return (view?.rows.length ?? 0) > 1;
}

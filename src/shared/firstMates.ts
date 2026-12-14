import { z } from "zod";
import { type TakeOverOffer, takeOverOfferSchema } from "./devices";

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

/**
 * The row and the view are written out as interfaces, so the channel
 * contract's declaration names them instead of spelling them out; spelled
 * out, with the row's Take over, they pushed `invokeContract` past what the
 * compiler will write (TS7056).
 */
export interface FirstMateRow {
  id: string;
  name: string;
  own: boolean;
  reach: FirstMateReach;
  runsWork: boolean;
  listedAsWork: boolean;
  takeOver?: TakeOverOffer | undefined;
}

export interface FirstMatesView {
  shown: string;
  rows: FirstMateRow[];
  joinsByAddress: boolean;
  keeps: boolean;
}

export const firstMateRowSchema: z.ZodType<FirstMateRow> = z.strictObject({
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
  /**
   * Take over, on the row of the first mate this computer runs work for
   * while it reads `cannot-control` and is out of reach: the offer its own
   * cut window would show (`ViewTakeOver.offer`), so the row takes over
   * without switching to it (docs/view.md, "A computer that cannot control").
   */
  takeOver: takeOverOfferSchema.optional(),
});
export const firstMatesViewSchema: z.ZodType<FirstMatesView> = z.strictObject({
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

/** The switcher and its key show only while more than one first mate is kept. */
export function switches(view: FirstMatesView | null): boolean {
  return (view?.rows.length ?? 0) > 1;
}

/**
 * Why the window did not switch to a first mate, which the switcher and
 * Settings → Devices say instead of nothing: `busy` while the app starts or
 * a join or another switch is under way, `not-kept` for one this computer
 * no longer keeps, and `remote-access-disabled` when managed policy forbids
 * the remote view (docs/view.md, "Several first mates").
 */
export const showFirstMateRefusalSchema = z.enum(["busy", "not-kept", "remote-access-disabled"]);
export type ShowFirstMateRefusal = z.infer<typeof showFirstMateRefusalSchema>;

export const showFirstMateAnswerSchema = z.strictObject({
  shown: z.boolean(),
  refused: showFirstMateRefusalSchema.optional(),
});
export type ShowFirstMateAnswer = z.infer<typeof showFirstMateAnswerSchema>;

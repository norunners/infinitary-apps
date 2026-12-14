import { z } from "zod";
import { CONNECTION_MAX_FRAME_BYTES } from "./connection";
import { updateStatusSchema } from "./update";

/**
 * What a first mate a command started asks of this computer's window
 * (docs/run.md, "The window opened beside it"): that first mate keeps the
 * settings, the records and the crew and has no desktop, so what only a
 * program in the person's own session can do - read or change what the
 * system starts at login, show the file picker over a window - it asks of
 * the window opened beside it, which answers from its own program.
 */
export const ownWindowAskSchema = z.discriminatedUnion("kind", [
  /** Reads Start at login, or changes it first when `set` is given. */
  z.strictObject({ kind: z.literal("start-at-login"), set: z.boolean().optional() }),
  /** The file picker, for a page of a task's browser the captain holds. */
  z.strictObject({ kind: z.literal("choose-files"), multiple: z.boolean() }),
  /**
   * This computer's own update, asked from a paired view (`home-update.md`):
   * only a program in the person's session replaces the copy on a Mac, so
   * the window reads it, starts it for `from` (the view's name), or lets it go.
   */
  z.strictObject({
    kind: z.literal("update"),
    step: z.enum(["status", "install", "later"]),
    from: z.string().min(1).max(200).optional(),
    /** Install with Update now, after a save let the update go (`update-save-limit.md`). */
    now: z.literal(true).optional(),
  }),
  /**
   * A picture of one panel as this computer's window draws it, in one token
   * theme (`window-panel-capture.md`): the window is the only program that
   * draws the panels, so a crewmate's `capture_panel` is taken there.
   */
  z.strictObject({
    kind: z.literal("capture-panel"),
    panelId: z.string().min(1).max(200),
    theme: z.enum(["dark", "light"]),
  }),
]);
export type OwnWindowAsk = z.infer<typeof ownWindowAskSchema>;

export const ownWindowAnswerSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("start-at-login"), enabled: z.boolean() }),
  z.strictObject({ kind: z.literal("choose-files"), paths: z.array(z.string().min(1)) }),
  /** The window's own update status, after the step it was asked. */
  z.strictObject({ kind: z.literal("update"), status: updateStatusSchema }),
  /**
   * The window's picture: the PNG as base64, or `no-panel` when it draws no
   * such panel, or `no-window` when this program has no window open to draw it in.
   */
  z.strictObject({
    kind: z.literal("capture-panel"),
    picture: z.union([
      z.strictObject({
        // Sent ahead in a frame of its own, so a frame's length is its most.
        png: z.string().min(1).max(CONNECTION_MAX_FRAME_BYTES),
        width: z.number().int().positive(),
        height: z.number().int().positive(),
      }),
      z.enum(["no-panel", "no-window"]),
    ]),
  }),
  /** The window could not do it; `message` says why in plain words. */
  z.strictObject({ kind: z.literal("failed"), message: z.string().min(1).max(400) }),
]);
export type OwnWindowAnswer = z.infer<typeof ownWindowAnswerSchema>;

/** One ask on its way to the window (`inf:own-window:ask`); the answer names its id. */
export const ownWindowAskedSchema = z.strictObject({
  id: z.string().min(1).max(64),
  ask: ownWindowAskSchema,
});
export type OwnWindowAsked = z.infer<typeof ownWindowAskedSchema>;

/** A paired view started this computer's own update: the window says so and follows it (`inf:update:asked`). */
export const updateAskedSchema = z.strictObject({ from: z.string().min(1).max(200) });
export type UpdateAsked = z.infer<typeof updateAskedSchema>;

/** Show in Dock as the first mate keeps it, for this computer's window to apply (`inf:presence:dock`). */
export const dockPresenceSchema = z.strictObject({ showInDock: z.boolean() });

export const OWN_WINDOW_WORDS = {
  /** Something asked of the window while none is open beside a first mate a command started. */
  noWindow: "Infinitary's window is not open on this computer. Open it, then try again.",
  noWindowForLogin:
    "Start at login is this computer's own setting, and only Infinitary's window can read or change it. Open Infinitary on this computer, then ask again.",
  windowLeft:
    "Infinitary's window on this computer closed before it answered. Open it, then try again.",
} as const;

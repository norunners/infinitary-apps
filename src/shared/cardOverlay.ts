import { z } from "zod";
import { type CommandId, chordAccelerator, type KeyChord } from "./keyboard";

/**
 * The card overlay (docs/card-overlay.md): on a Mac or a Windows PC, one
 * system-wide key shows the card stack in a small panel over whatever is in
 * front, such as a full-screen game, and gives the keys back when it goes. It is this
 * computer's own and off until a person turns it on in Keyboard settings.
 */

/** Control+Shift+O: chosen on INF-7063's plan; ⌘ chords are the front app's own. */
export const CARD_OVERLAY_DEFAULT_KEY: KeyChord = { key: "o", ctrl: true, shift: true };

const overlayChordSchema = z.strictObject({
  key: z.string().min(1).max(32),
  meta: z.boolean().optional(),
  ctrl: z.boolean().optional(),
  alt: z.boolean().optional(),
  shift: z.boolean().optional(),
});

/** What this computer keeps: the switch and the key. */
export const savedCardOverlaySchema = z.object({
  on: z.boolean(),
  key: overlayChordSchema,
});
export type SavedCardOverlay = z.infer<typeof savedCardOverlaySchema>;

/**
 * Why the overlay's key is not working now: the system would not register
 * it (`taken`), this computer has no overlay (`unsupported`, every desktop
 * but a Mac's and a Windows PC's), or it is a Windows PC on Arm (`arm`),
 * which the overlay leaves out, so the row says so and keeps the switch off.
 * A key that works has none.
 */
export const CARD_OVERLAY_PROBLEMS = ["taken", "unsupported", "arm"] as const;
export type CardOverlayProblem = (typeof CARD_OVERLAY_PROBLEMS)[number];
/** Why a desktop has no overlay at all. */
export type CardOverlayAbsence = Exclude<CardOverlayProblem, "taken">;

/** The switch and key as saved, and why the key does not work now, if it does not. */
export const cardOverlaySchema = savedCardOverlaySchema.extend({
  problem: z.enum(CARD_OVERLAY_PROBLEMS).nullable(),
});
export type CardOverlay = z.infer<typeof cardOverlaySchema>;

/**
 * A person's change answered: the switch and key as they are now, and why
 * the change was not made, if it was not - the system would not register
 * the key (`taken`), it is one of the system's own keys (`system`,
 * `isMacOwnKey`, `isWindowsOwnKey`), or it may not summon (`not-allowed`, `overlayKeyAllowed`).
 */
export const cardOverlaySetSchema = z.object({
  overlay: cardOverlaySchema,
  refused: z.enum(["taken", "system", "not-allowed"]).nullable(),
});
export type CardOverlaySet = z.infer<typeof cardOverlaySetSchema>;
export type CardOverlayRefusal = NonNullable<CardOverlaySet["refused"]>;

export const DEFAULT_CARD_OVERLAY: SavedCardOverlay = {
  on: false,
  key: CARD_OVERLAY_DEFAULT_KEY,
};

/** Keys that never summon: a game's own Escape, Tab, Return and Space, held or not. */
const NEVER_SUMMONS = new Set(["Escape", "Tab", "Enter", " ", "Backspace"]);

/**
 * Whether a chord may be the overlay's key: it holds ⌃, ⌥ or ⌘, so plain
 * typing and a game's Shift-modified movement never press it, and it is
 * not one of the keys a game or a field always uses.
 */
export function overlayKeyAllowed(chord: KeyChord): boolean {
  if (!chord.ctrl && !chord.alt && !chord.meta) return false;
  return !NEVER_SUMMONS.has(chord.key);
}

/** The key as the system's shortcut registry names it (Electron's accelerator). */
export function overlayAccelerator(chord: KeyChord): string {
  return chordAccelerator(chord);
}

/** The air between the panel's card and the display's trailing edge, in points. */
export const OVERLAY_EDGE = 24;
/** The stage's air on each side of its card at a 100% Size setting: half of its 32-point margin (`cardWidth`). */
const STAGE_AIR = 16;
/** The panel's least width at a 100% Size setting: a regular card and the stage's own air on both sides of it. */
export const OVERLAY_WIDTH = 560 + 2 * STAGE_AIR;
/** The share of the display's width the panel may take: half, the captain's pick on INF-7215's plan. */
export const OVERLAY_SHARE = 1 / 2;

export type Rect = { x: number; y: number; width: number; height: number };

/** A box the overlay's page draws, in the page's own pixels from its top-left corner. */
export const overlayBoxSchema = z.strictObject({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().nonnegative(),
  height: z.number().finite().nonnegative(),
});
export type OverlayBox = z.infer<typeof overlayBoxSchema>;
/** The air a box gets on every side in the shape, in the page's pixels, so a card's shadow and focus ring are drawn. */
export const OVERLAY_SHAPE_AIR = 12;

/**
 * The panel's window shape on Windows (docs/card-overlay.md, "On Windows"):
 * the page's boxes in the window's points, each with `OVERLAY_SHAPE_AIR`
 * around it, at the page's zoom (`zoom`, the Size setting) and clipped to
 * the panel (`panel`, its size in points). Windows draws and clicks only
 * inside the shape, and an empty list would make the whole panel a
 * rectangle again, so no box at all is one empty box: nothing is drawn and
 * every click reaches the app behind.
 */
export function overlayShape(
  boxes: readonly OverlayBox[],
  zoom: number,
  panel: { width: number; height: number },
): Rect[] {
  const shape: Rect[] = [];
  for (const box of boxes) {
    if (box.width <= 0 || box.height <= 0) continue;
    const left = Math.max(0, Math.floor((box.x - OVERLAY_SHAPE_AIR) * zoom));
    const top = Math.max(0, Math.floor((box.y - OVERLAY_SHAPE_AIR) * zoom));
    const right = Math.min(panel.width, Math.ceil((box.x + box.width + OVERLAY_SHAPE_AIR) * zoom));
    const bottom = Math.min(
      panel.height,
      Math.ceil((box.y + box.height + OVERLAY_SHAPE_AIR) * zoom),
    );
    if (right > left && bottom > top)
      shape.push({ x: left, y: top, width: right - left, height: bottom - top });
  }
  return shape.length > 0 ? shape : [{ x: 0, y: 0, width: 0, height: 0 }];
}

/**
 * Where the panel goes on a display: the full height of its work area, at
 * its trailing edge. It is half the work area's width, never narrower than
 * a regular card and its air at the Size setting (`zoom`, the page's zoom
 * factor), nor wider than the work area, so each card keeps the width it
 * has in the window up to that half. The page puts the card at the
 * panel's trailing side (overlay.css), its own right edge `OVERLAY_EDGE`
 * from the display's while the stage's air allows. A card made large
 * (`wide`) gets the whole work area, the plan's deliberate expansion of
 * wide content.
 */
export function overlayBounds(workArea: Rect, rightToLeft = false, wide = false, zoom = 1): Rect {
  // A card made large takes the whole work area; its clear air still lets clicks through.
  if (wide) return { ...workArea };
  // Electron places a window on whole points.
  const width = Math.round(
    Math.min(workArea.width, Math.max(OVERLAY_WIDTH * zoom, workArea.width * OVERLAY_SHARE)),
  );
  const inset = Math.round(
    Math.max(0, Math.min(OVERLAY_EDGE - STAGE_AIR * zoom, workArea.width - width)),
  );
  const x = rightToLeft ? workArea.x + inset : workArea.x + workArea.width - width - inset;
  return { x, y: workArea.y, width, height: workArea.height };
}

/** The preload's argument that makes a window's page the overlay's. */
const CARD_OVERLAY_ARG = "--inf-card-overlay";
/** The `<html data-card-overlay>` mark the preload sets on the overlay's page before its first paint. */
export const CARD_OVERLAY_ATTRIBUTE = "data-card-overlay";

export function cardOverlayArgument(): string {
  return CARD_OVERLAY_ARG;
}

export function isCardOverlayArgv(argv: readonly string[]): boolean {
  return argv.includes(CARD_OVERLAY_ARG);
}

/**
 * The installed keys the overlay runs: the shown card's own, as in the
 * window (docs/keyboard.md), and Go to the main message, which reaches the
 * overlay's message box; none that reach past them - a side panel, a
 * search, another view. Every other key the window would take does nothing
 * in the overlay.
 */
export function overlayRunsCommand(id: CommandId): boolean {
  if (id === "focus.main-message") return true;
  // The overlay always shows the stack: no key turns it to the list.
  if (id === "cards.view" || id.startsWith("cards.show-")) return false;
  return id.startsWith("cards.") || id.startsWith("focus.card-");
}

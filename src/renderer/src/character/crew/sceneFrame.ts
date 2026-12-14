import { CLUSTER_LAYOUT } from "./computers";
import { DEFAULT_ORBIT, type OrbitFrame } from "./orbit";

/**
 * Framing the crew scene to the room the rails' reservations leave
 * (INF-8767's approved plan). docs/crew-orbits.md, "The room the panels leave", says
 * what each rail reserves. The caller gives the fit to the window's height;
 * the width comes from the room.
 */

/** How far the scene reaches each side of the first mate's center, scene px, clear air included. */
export type SceneReach = { left: number; right: number };

/**
 * Where the first mate goes when the panels are uneven: `slide` moves it
 * the least distance that keeps the scene in the room (the captain's
 * answer); `keep` leaves it at the window's center and shrinks further.
 */
export type FirstMatePlace = "slide" | "keep";

export type SceneFrameInput = {
  /** The window's width, px. */
  width: number;
  /** Px each rail reserves from the window's side. */
  rails: { left: number; right: number };
  reach: SceneReach;
  /** The fit to the window's height, already at or over its floor where it has one. */
  heightFit: number;
  firstMate?: FirstMatePlace;
};

/** The scene's scale, and how far the first mate sits right of the window's center, px. */
export type SceneFrame = { scale: number; offset: number };

/**
 * A crewmate's glyph reaches this far past its orbit: half the largest
 * glyph with its nearest depth cue (orbit.ts sizes it `glyph * (0.84 +
 * 0.32 * depth)`), so a whole glyph is in the reach, not only its center.
 */
const GLYPH_REACH_PX = (DEFAULT_ORBIT.glyph * 1.16) / 2;

/**
 * How far the painted scene reaches left and right of the first mate's
 * center, from its orbits rather than its crew: every crewmate at rest sits
 * on its orbit, an idle one a share further out, so the reach holds still
 * while they circle; it changes as crew go out or come home, and the
 * stylesheet glides it (./scene.css). A fixed star (./fixedStars.ts) holds its own place in
 * the sky and counts where it is. Clear air from the room's edges is added.
 */
export function sceneReach(frame: Pick<OrbitFrame, "orbits" | "crew">): SceneReach {
  let left = 0;
  let right = 0;
  const out = 1 + DEFAULT_ORBIT.idleOffset;
  for (const orbit of frame.orbits) {
    const cos = Math.cos(orbit.angle);
    const sin = Math.sin(orbit.angle);
    const half = Math.sqrt((orbit.major * cos) ** 2 + (orbit.minor * sin) ** 2) * out;
    right = Math.max(right, orbit.x + half);
    left = Math.max(left, half - orbit.x);
  }
  for (const c of frame.crew) {
    if ((c.star ?? 0) <= 0 || c.phase === "leaving") continue;
    right = Math.max(right, c.x);
    left = Math.max(left, -c.x);
  }
  if (left === 0 && right === 0) return { left: 0, right: 0 };
  const pad = GLYPH_REACH_PX + CLUSTER_LAYOUT.sideMarginPx;
  // Whole px, as the stylesheet is given them, so the loop and a still frame agree.
  return { left: Math.ceil(left + pad), right: Math.ceil(right + pad) };
}

/**
 * The scene's scale and the first mate's place in the room. The scale is the
 * smallest of the height fit and the room's width over the scene's,
 * never under the floor from the width; then `slide` moves the first mate
 * from the window's center only as far as keeps the whole scene inside the
 * room, and centers the scene in the room when even the floor cannot fit it.
 */
export function frameScene(input: SceneFrameInput): SceneFrame {
  const { width, rails, reach, heightFit } = input;
  const firstMate = input.firstMate ?? "slide";
  const left = Math.max(0, reach.left);
  const right = Math.max(0, reach.right);
  const mid = width / 2;
  const roomLeft = rails.left;
  const roomRight = width - rails.right;
  const room = Math.max(0, roomRight - roomLeft);
  let widthFit = Number.POSITIVE_INFINITY;
  if (firstMate === "slide") {
    if (left + right > 0) widthFit = room / (left + right);
  } else {
    if (left > 0) widthFit = Math.min(widthFit, Math.max(0, mid - roomLeft) / left);
    if (right > 0) widthFit = Math.min(widthFit, Math.max(0, roomRight - mid) / right);
  }
  const scale = Math.min(heightFit, Math.max(CLUSTER_LAYOUT.minFit, widthFit));
  if (firstMate === "keep") return { scale, offset: 0 };
  const lo = roomLeft + left * scale - mid;
  const hi = roomRight - right * scale - mid;
  const offset = lo <= hi ? Math.min(Math.max(0, lo), hi) : (lo + hi) / 2;
  return { scale, offset };
}

/**
 * The same framing for the stylesheet, under the scene's own custom
 * properties (CrewOrbit.tsx, ./scene.css): `--crew-room-left` and
 * `--crew-room-right`, which glide as a rail opens or folds, and
 * `--crew-reach-left` and `--crew-reach-right`, which the loop writes. A
 * still frame under reduced motion keeps fitting as the window or a panel
 * changes. Only the app's own place for the first mate, slide, has a stylesheet form.
 */
export function frameSceneScaleCss(heightFit: string): string {
  const room = "(100vw - var(--crew-room-left) - var(--crew-room-right))";
  // The added hair keeps an empty scene's division finite.
  const across = "(var(--crew-reach-left) + var(--crew-reach-right) + 0.001px)";
  return `min(${heightFit}, max(${CLUSTER_LAYOUT.minFit}, ${room} / ${across}))`;
}

/** `frameScene`'s slide for the stylesheet, px right of the window's center, from `--crew-rest-scale`. */
export const FRAME_SCENE_OFFSET_CSS = (() => {
  const lo = "(var(--crew-room-left) + var(--crew-reach-left) * var(--crew-rest-scale) - 50vw)";
  const hi = "(50vw - var(--crew-room-right) - var(--crew-reach-right) * var(--crew-rest-scale))";
  const middle = `((${lo} + ${hi}) / 2)`;
  // CSS clamp lets its lower bound win when the bounds cross; widening both
  // to the middle makes the crossed case the room's middle, as frameScene does.
  return `clamp(min(${lo}, ${middle}), 0px, max(${hi}, ${middle}))`;
})();

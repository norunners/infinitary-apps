// The captain's growing ring (INF-1179's accepted orbit_layout). One orbit
// widens a notch with every arrival up to its cap; the 25th crewmate opens a
// second orbit inside it, on another tilt and spinning the other way, which
// grows to its own cap while the first holds at its. No third orbit opens:
// past 48 crew each arrival joins whichever orbit has fewer crew, and both
// pack tighter at their caps. Seats govern placement, never routing.
// Positive travel follows the original ring (decreasing angle on screen).
export const GROWING_RING = {
  /** A lone crewmate's orbit, px. */
  startRadiusPx: 150,
  /** The first orbit's cap, px; each orbit inside caps one step less. */
  capRadiusPx: 256,
  orbitStepPx: 46,
  /** Crew on an orbit before it stops growing and the next one opens. */
  seatsPerOrbit: 24,
  firstTiltDeg: 42,
  tiltStepDeg: 23,
  firstNode: -0.42,
  nodeStepDeg: 46,
  /** The first orbit's travel; each orbit inside spins against the one outside it, faster. */
  speedDegPerSec: 8,
  innerFasterShare: 0.75,
  phaseStep: 0.53,
} as const;

const DEG = Math.PI / 180;

/** Orbit `k` by its place in the stack, the first (outer) one at 0. */
function orbit(k: number) {
  return {
    /** The radius the orbit holds once its seats are full, px. */
    radius: GROWING_RING.capRadiusPx - k * GROWING_RING.orbitStepPx,
    capacity: GROWING_RING.seatsPerOrbit,
    inclination:
      8 + ((((GROWING_RING.firstTiltDeg - 8 + k * GROWING_RING.tiltStepDeg) % 74) + 74) % 74),
    node: GROWING_RING.firstNode + k * GROWING_RING.nodeStepDeg * DEG,
    speedDegPerSec:
      GROWING_RING.speedDegPerSec *
      (k % 2 === 1 ? -1 : 1) *
      (1 + GROWING_RING.innerFasterShare * k),
    phase: k * GROWING_RING.phaseStep,
  };
}

/** Two orbits at most (captain, INF-1179: "let's only allow 2 orbits"). */
export const CROWDED_PLANES = [orbit(0), orbit(1)] as const;

/** A crewmate or program mark and its angular slot on the plane. */
export type OrbitSeat = { key: string; slot: number };

/** `marks` spread evenly through `crew`, in order: the first a half step in. */
export function interleaveSeats<T>(crew: readonly T[], marks: readonly T[]): T[] {
  const total = crew.length + marks.length;
  const out: T[] = [];
  let c = 0;
  let m = 0;
  for (let i = 0; i < total; i++) {
    const due = m < marks.length && i >= Math.floor(((m + 0.5) * total) / marks.length);
    if ((due || c >= crew.length) && m < marks.length) out.push(marks[m++] as T);
    else out.push(crew[c++] as T);
  }
  return out;
}

/**
 * Orbit `plane`'s radius with `counts` crew on each orbit: the innermost
 * open orbit grows a notch with every arrival up to its cap, and every
 * orbit outside it holds at its cap.
 */
export function planeRadius(plane: number, counts: readonly number[]): number {
  const p = CROWDED_PLANES[plane];
  if (!p) throw new Error("Unknown orbital plane");
  let innermost = 0;
  counts.forEach((n, i) => {
    if (n > 0) innermost = i;
  });
  if (plane < innermost) return p.radius;
  const n = counts[plane] ?? 0;
  if (n <= 1) return GROWING_RING.startRadiusPx;
  const grown =
    GROWING_RING.startRadiusPx +
    ((p.radius - GROWING_RING.startRadiusPx) * (n - 1)) / (p.capacity - 1);
  return Math.min(p.radius, grown);
}

/**
 * Model names show while one orbit holds the crew and it has this many or
 * fewer (captain, INF-1179: "Show names only while the single orbit has
 * eight crew or fewer, as today"); one orbit seats up to 24.
 */
export const CREW_NAMES_UP_TO = 8;

/** The first orbit's radius for a roster of `count` crew, px, before the galaxy. */
export function outerPlaneRadius(count: number): number {
  return planeRadius(0, [Math.min(count, CROWDED_PLANES[0]?.capacity ?? 0)]);
}

export function planePhase(plane: number, now: number): number {
  const p = CROWDED_PLANES[plane];
  if (!p) throw new Error("Unknown orbital plane");
  return -(now / 1000) * DEG * p.speedDegPerSec;
}

/**
 * Orthographic projection of a true 3D circle, z positive toward the camera.
 * `flatten` opens the orbit toward face-on (1 is a flat circle), as the
 * tunnel warp does (../warp.ts).
 */
export function projectPlane(plane: number, angle: number, radius?: number, flatten = 0) {
  const p = CROWDED_PLANES[plane];
  if (!p) throw new Error("Unknown orbital plane");
  const r = radius ?? p.radius;
  const inclination = p.inclination * DEG * (1 - flatten);
  const u = r * Math.cos(angle);
  const v = r * Math.sin(angle) * Math.cos(inclination);
  return {
    x: u * Math.cos(p.node) - v * Math.sin(p.node),
    y: u * Math.sin(p.node) + v * Math.cos(p.node),
    z: r * Math.sin(angle) * Math.sin(inclination),
  };
}

/**
 * The large fleet's look, the captain's pick C on INF-10492's plan ("Galaxy:
 * the orbits unwind into two spiral arms") with its staged `large_fleet`
 * settings. Each formation, the home stage and every other computer's
 * cluster alone, takes it while it holds more than `threshold` crew: the two
 * orbits blend into the two arms of one spiral on one gentler tilt, turning
 * together. The moment is a quiet glide that starts once the crewmate over
 * the threshold has landed, every time the fleet grows past it (the
 * captain's answer: "Every time the fleet grows past 48"); back at the
 * threshold or under, the crew glide back with no light.
 */
export const LARGE_FLEET = {
  /** Crew a formation holds before it takes the galaxy: two full orbits. */
  threshold: 48,
  /** Where the arms start and end, scene px. */
  innerRadiusPx: 92,
  outerRadiusPx: 272,
  /** How far round each arm sweeps from its start to its end, turns. */
  sweepTurns: 0.725,
  /** Steps of the table that measures an arm's length. */
  armSteps: 240,
  tiltDeg: 40,
  /** The arms' orientation: the first orbit's. */
  node: GROWING_RING.firstNode,
  /** Where each orbit's arm starts, rad; the second arm is the first turned half round. */
  armStarts: [0.4, 0.4 + Math.PI],
  /** The galaxy turns as one, the first orbit's way. */
  speedDegPerSec: 8,
  /** Crew never shrink below this share of their glyph once the arms are full. */
  minGlyphShare: 0.44,
  /** A crewmate keeps its full glyph while its share of an arm, on screen, is this many glyphs. */
  roomGlyphs: 0.9,
  /** The glide into the galaxy and its soft shimmer, ms... */
  glideInMs: 1500,
  shimmer: 0.25,
  /** ...and back to the orbits, with no light. */
  glideOutMs: 600,
  /** Faint star dust along the arms: motes, their seed and spread. */
  dust: { motes: 520, seed: 7, spreadRad: 0.1, spreadPx: 9, spreadGrowPx: 18, innerCutPx: 70 },
} as const;

/** Whether a formation holding `count` crew (none leaving) takes the galaxy. */
export function largeFleet(count: number): boolean {
  return count > LARGE_FLEET.threshold;
}

/** The rim a formation reserves for wing spacing, scene bounds and cluster labels. */
export function formationRadius(count: number): number {
  return largeFleet(count) ? LARGE_FLEET.outerRadiusPx : outerPlaneRadius(count);
}

/**
 * An arm's length, scene px, and the share of the way round it a point at a
 * share `along` of that length sits at: crew sit evenly along an arm, not
 * evenly round it.
 */
export const GALAXY_ARM = (() => {
  const sweep = LARGE_FLEET.sweepTurns * 2 * Math.PI;
  const dr = LARGE_FLEET.outerRadiusPx - LARGE_FLEET.innerRadiusPx;
  const lengths = [0];
  for (let i = 1; i <= LARGE_FLEET.armSteps; i++) {
    const r = LARGE_FLEET.innerRadiusPx + (dr * (i - 0.5)) / LARGE_FLEET.armSteps;
    lengths.push(
      (lengths[i - 1] ?? 0) +
        Math.hypot(dr / LARGE_FLEET.armSteps, (r * sweep) / LARGE_FLEET.armSteps),
    );
  }
  const length = lengths[LARGE_FLEET.armSteps] ?? 0;
  return {
    length,
    /** The share of the way round the arm, 0 at its start, at the share `along` of its length. */
    turnAt(along: number): number {
      const want = Math.max(0, Math.min(1, along)) * length;
      let lo = 0;
      let hi: number = LARGE_FLEET.armSteps;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if ((lengths[mid] ?? 0) < want) lo = mid;
        else hi = mid;
      }
      const span = (lengths[hi] ?? 0) - (lengths[lo] ?? 0) || 1;
      return (lo + (want - (lengths[lo] ?? 0)) / span) / LARGE_FLEET.armSteps;
    },
  };
})();

/** How far the galaxy has turned at `now` (ms of the orbit's clock), rad. */
export function galaxyPhase(now: number): number {
  return -(now / 1000) * DEG * LARGE_FLEET.speedDegPerSec;
}

/**
 * A point on the galaxy's plane, z positive toward the camera, as
 * `projectPlane` gives one on an orbit: on arm `arm` at the share `along` of
 * its length, turned `turn` rad further, at `scale` times its distance from
 * the center. `flatten` opens the plane toward face-on as the tunnel warp does.
 */
export function projectGalaxy(arm: number, along: number, turn: number, scale = 1, flatten = 0) {
  const u = GALAXY_ARM.turnAt(along);
  const angle =
    (LARGE_FLEET.armStarts[arm % 2] ?? 0) + u * LARGE_FLEET.sweepTurns * 2 * Math.PI + turn;
  const r =
    (LARGE_FLEET.innerRadiusPx + (LARGE_FLEET.outerRadiusPx - LARGE_FLEET.innerRadiusPx) * u) *
    scale;
  return projectOnGalaxy(angle, r, flatten);
}

/** The point at `angle` and radius `r` on the galaxy's plane. */
export function projectOnGalaxy(angle: number, r: number, flatten = 0) {
  const inclination = LARGE_FLEET.tiltDeg * DEG * (1 - flatten);
  const u = r * Math.cos(angle);
  const v = r * Math.sin(angle) * Math.cos(inclination);
  return {
    x: u * Math.cos(LARGE_FLEET.node) - v * Math.sin(LARGE_FLEET.node),
    y: u * Math.sin(LARGE_FLEET.node) + v * Math.cos(LARGE_FLEET.node),
    z: r * Math.sin(angle) * Math.sin(inclination),
  };
}

/**
 * The share of its glyph a crewmate draws at in the galaxy: whole while its
 * stretch of arm, foreshortened by the tilt, holds `roomGlyphs` glyphs, and
 * less as the arms fill, never under `minGlyphShare`. `seats` share the arm,
 * the formation draws at `share` of the scene's size, `glyphPx` is the
 * crewmate's glyph on screen and `blend` how far the galaxy has come.
 */
export function galaxyGlyphShare(
  seats: number,
  share: number,
  glyphPx: number,
  blend: number,
): number {
  if (blend <= 0) return 1;
  const room =
    (GALAXY_ARM.length / Math.max(1, seats)) * share * Math.cos(LARGE_FLEET.tiltDeg * DEG);
  const full = Math.max(
    LARGE_FLEET.minGlyphShare,
    Math.min(1, room / (glyphPx * LARGE_FLEET.roomGlyphs)),
  );
  return 1 + (full - 1) * Math.min(1, blend);
}

/** The galaxy's faint star dust: each mote's arm, place along it and scatter, fixed for every formation. */
export const GALAXY_DUST = (() => {
  let seed: number = LARGE_FLEET.dust.seed;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
  return Array.from({ length: LARGE_FLEET.dust.motes }, (_, i) => {
    const u = rnd() * 1.16 - 0.08;
    return {
      arm: i % 2,
      /** Share of the way round the arm; a little past either end. */
      u,
      turn: gauss() * LARGE_FLEET.dust.spreadRad,
      offsetPx: gauss() * (LARGE_FLEET.dust.spreadPx + LARGE_FLEET.dust.spreadGrowPx * Math.abs(u)),
      sizePx: 0.5 + rnd(),
      alpha: 0.16 + rnd() * 0.4,
      twinkle: rnd() * 2 * Math.PI,
      /** 0 the accent, 1 the quiet foreground. */
      tint: rnd(),
    };
  });
})();

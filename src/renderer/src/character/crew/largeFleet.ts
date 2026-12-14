import { clamp01, easeInOut, Spring, TAU } from "../face";
import {
  CROWDED_PLANES,
  GALAXY_DUST,
  galaxyGlyphShare,
  galaxyPhase,
  LARGE_FLEET,
  largeFleet,
  type OrbitSeat,
  planeRadius,
  projectGalaxy,
  projectOnGalaxy,
} from "./orbitalPlanes";

// The large fleet's galaxy on one formation (./orbitalPlanes.ts, LARGE_FLEET;
// docs/crew-orbits.md, "The large fleet"). The orbit (./orbit.ts) keeps its
// seats, springs and clips as they are; this blends where it draws them
// toward the galaxy's arms, so every clip, circle and part ring rides along.

/** Which seat a scene point is drawn for, and how far the galaxy turns it past that seat, rad. */
export type ArmSeat = { key: string; offset: number };

/**
 * The seat `key` on `plane` drawn `lead` rad ahead of its slot on its orbit
 * (a spark's swirl, a rush streak): the galaxy turns it the same share of
 * its own pace, so a lead on the second orbit, which spins the other way,
 * turns the galaxy back.
 */
export function armOf(key: string, plane: number, lead: number): ArmSeat {
  const pace = CROWDED_PLANES[plane]?.speedDegPerSec ?? LARGE_FLEET.speedDegPerSec;
  return { key, offset: (lead * LARGE_FLEET.speedDegPerSec) / pace };
}

/** The point a scene point blends: its place on screen axes, z toward the camera, and depth. */
type ScenePoint = { x: number; y: number; z: number; depth: number };

/** What one frame of the orbit hands the galaxy. */
type FleetTick = {
  now: number;
  settled: boolean;
  dt: number;
  time: number;
  counts: readonly number[];
  /** How far the orbits themselves have come in. */
  mix: number;
};

/** A mote of the galaxy's star dust on screen, before the stage's center. */
export type DustMote = { x: number; y: number; size: number; alpha: number; tint: number };

const wrap = (a: number) => ((a % TAU) + TAU) % TAU;

export class FleetLook {
  /** How far the formation has come into the galaxy, 0..1, and the glide's shimmer this frame. */
  blend = 0;
  shimmer = 0;
  private large = false;
  private from = 0;
  private at = Number.NEGATIVE_INFINITY;
  /** Each seat's share of the way along its arm, easing to its rank. */
  private along = new Map<string, Spring>();
  /** The occupant each arm starts with, kept there while the orbit re-spaces. */
  private first: Array<string | undefined> = [];
  /** Where each arm's first occupant sat, so the next one in line takes over when it goes. */
  private cuts: number[] = [];
  private seatCounts: number[] = [];
  /** This frame's orbit clock and crew on each orbit. */
  private tick: FleetTick = { now: 0, settled: true, dt: 0, time: 0, counts: [], mix: 1 };

  /**
   * `glyph` is the formation's glyph on screen, px, and `share` its share of
   * the scene's size: what the arms' room is read against (a remote cluster
   * sets its own, ./computers.ts).
   */
  constructor(public glyph: { px: number; share: number }) {}

  /** Arm seats need ranking only while the formation is entering, showing or leaving the galaxy. */
  advance(
    roster: readonly { phase: string }[],
    seats: () => readonly (readonly OrbitSeat[])[],
    tick: FleetTick,
  ): void {
    this.tick = tick;
    const awaitingLanding =
      !this.large &&
      !tick.settled &&
      largeFleet(roster.length) &&
      !largeFleet(roster.reduce((count, c) => count + Number(c.phase !== "spawning"), 0));
    this.step(roster.length, awaitingLanding, tick.now, tick.settled);
    if (this.large || this.blend > 0) this.seat(seats(), tick.dt, tick.settled);
    else if (this.first.length) {
      this.along.clear();
      this.first = [];
      this.cuts = [];
      this.seatCounts = [];
    }
  }

  /**
   * `today`, the orbits' scene point for `arm` at `radius` on `onPlane`,
   * blended toward its place in the galaxy as far as the galaxy has come
   * (`mix` is how far the orbits themselves have).
   */
  blendScene(
    today: ScenePoint,
    onPlane: number,
    radius: number,
    arm: ArmSeat,
    flatten: number,
    mix: number,
  ): ScenePoint {
    const k = this.blend * mix;
    if (k <= 0) return today;
    // Between two orbits the settled radius blends as the arms do in scene(),
    // so a crewmate moving orbit glides instead of jumping at the midpoint.
    const lower = Math.max(0, Math.min(CROWDED_PLANES.length - 1, Math.floor(onPlane)));
    const upper = Math.min(CROWDED_PLANES.length - 1, lower + 1);
    const between = clamp01(onPlane - lower);
    const inner = planeRadius(lower, this.tick.counts);
    const outer = planeRadius(upper, this.tick.counts);
    const settledR = inner + (outer - inner) * between || 1;
    const g = this.scene(
      onPlane,
      this.alongOf(arm.key),
      this.tick.time,
      arm.offset,
      radius / settledR,
      flatten,
    );
    return {
      x: today.x + (g.x - today.x) * k,
      y: today.y + (g.y - today.y) * k,
      z: today.z + (g.z - today.z) * k,
      depth: today.depth + (g.depth - today.depth) * k,
    };
  }

  /**
   * A point of an orbit's path, `today`, blended toward the galaxy's rim at
   * the same angle, as far out past its last arm as the orbit's `radius` is
   * past its settled one: what the scene's reach and the clusters' seats read.
   */
  rimPoint(
    today: ScenePoint,
    angle: number,
    radius: number,
    mix: number,
    flatten: number,
  ): ScenePoint {
    const k = this.blend * mix;
    if (k <= 0) return today;
    const settledR = planeRadius(0, this.tick.counts) || 1;
    const g = projectOnGalaxy(angle, (LARGE_FLEET.outerRadiusPx * radius) / settledR, flatten);
    return {
      x: today.x + (g.x - today.x) * k,
      y: today.y + (g.y - today.y) * k,
      z: today.z + (g.z - today.z) * k,
      depth: today.depth,
    };
  }

  /** The share of its glyph a crewmate on `plane` draws at, at `galaxy`'s blend. */
  glyphShare(plane: number, galaxy: number): number {
    return galaxyGlyphShare(this.seats(plane), this.glyph.share, this.glyph.px, galaxy);
  }

  /**
   * The share of their size a circle round a crewmate on `plane` (a wait's or
   * a review's) and a program's rings on the first arm draw at this frame:
   * the arm's glyph share, so they shrink with the crew they circle (the
   * captain's choice on the galaxy's moon rings and reviewer circles).
   */
  circleShare(plane: number): number {
    return this.glyphShare(plane, this.blend * this.tick.mix);
  }

  /** What a crewmate's frame carries of the galaxy: nothing outside it. */
  crewFrame(plane: number, galaxy: number): { galaxy?: { blend: number; seats: number } } {
    return galaxy > 0 ? { galaxy: { blend: galaxy, seats: this.seats(plane) } } : {};
  }

  /** What the orbit's frame carries of the galaxy: nothing outside it. */
  frame(
    galaxy: number,
    now: number,
    settled: boolean,
    project: (scene: { x: number; y: number; depth: number }) => { x: number; y: number },
  ): { galaxy?: { blend: number; dust: DustMote[] } } {
    if (galaxy <= 0) return {};
    const origin = project({ x: 0, y: 0, depth: 0.5 });
    const unit = project({ x: 1, y: 0, depth: 0.5 });
    const share = Math.hypot(unit.x - origin.x, unit.y - origin.y) || 1;
    return {
      galaxy: {
        blend: galaxy,
        dust: this.dust(galaxy, this.tick.time, now, settled, share, project),
      },
    };
  }

  /**
   * Advance the switch: `count` crew not leaving, `awaitingLanding` until enough have landed
   * for entry, regardless of later sparks. The glide in waits for the spark
   * over the threshold to land; a settled frame shows the look as it will be.
   */
  step(count: number, awaitingLanding: boolean, now: number, settled: boolean): void {
    const want = largeFleet(count);
    if (settled) {
      this.large = want;
      this.from = this.blend = want ? 1 : 0;
      this.at = Number.NEGATIVE_INFINITY;
      this.shimmer = 0;
      return;
    }
    if (want !== this.large && (!want || !awaitingLanding)) {
      this.large = want;
      this.from = this.blend;
      this.at = now;
    }
    if (this.large) {
      const p = clamp01((now - this.at) / LARGE_FLEET.glideInMs);
      this.blend = this.from + (1 - this.from) * easeInOut(p);
      this.shimmer = this.from < 1 ? LARGE_FLEET.shimmer * Math.sin(Math.PI * p) : 0;
    } else {
      this.blend = this.from * (1 - easeInOut(clamp01((now - this.at) / LARGE_FLEET.glideOutMs)));
      this.shimmer = 0;
    }
  }

  /**
   * Rank each orbit's occupants along its arm in their order round the
   * orbit, the arm starting at the same occupant as before so a re-spacing
   * never sends one from an arm's start to its end; each eases to its rank.
   */
  seat(planes: readonly (readonly OrbitSeat[])[], dt: number, settled: boolean): void {
    this.seatCounts = planes.map((seats) => seats.length);
    planes.forEach((seats, plane) => {
      if (seats.length === 0) {
        this.first[plane] = undefined;
        return;
      }
      const anchor = seats.find((s) => s.key === this.first[plane]);
      const cut = anchor?.slot ?? this.cuts[plane] ?? CROWDED_PLANES[plane]?.phase ?? 0;
      const ordered = [...seats].sort((a, b) => wrap(a.slot - cut) - wrap(b.slot - cut));
      this.first[plane] = ordered[0]?.key;
      this.cuts[plane] = ordered[0]?.slot ?? cut;
      ordered.forEach((s, i) => {
        const target = (i + 0.5) / ordered.length;
        const spring = this.along.get(s.key);
        if (!spring) this.along.set(s.key, new Spring(target, 0.8, 1));
        else if (settled) {
          spring.x = target;
          spring.v = 0;
        } else spring.step(target, dt);
      });
    });
  }

  /** Forget a crewmate or mark that has gone. */
  forget(key: string): boolean {
    return this.along.delete(key);
  }

  /** How far along its arm `key` sits, 0 at the arm's start; the middle for one never seated. */
  alongOf(key: string): number {
    return this.along.get(key)?.x ?? 0.5;
  }

  /** Occupants seated on `plane`'s arm. */
  seats(plane: number): number {
    return this.seatCounts[plane] ?? 0;
  }

  /**
   * Where a seat draws in the galaxy, scene px, depth from z as the orbits'
   * is: on the arm of `onPlane` (between two while it moves orbit), turned
   * by the galaxy's phase at `slotTime` and by `offset` rad, at `scale`
   * times its distance out.
   */
  scene(
    onPlane: number,
    along: number,
    slotTime: number,
    offset: number,
    scale: number,
    flatten: number,
  ) {
    const turn = galaxyPhase(slotTime) + offset;
    const lower = Math.max(0, Math.min(CROWDED_PLANES.length - 1, Math.floor(onPlane)));
    const upper = Math.min(CROWDED_PLANES.length - 1, lower + 1);
    const between = clamp01(onPlane - lower);
    const from = projectGalaxy(lower, along, turn, scale, flatten);
    const to = between === 0 ? from : projectGalaxy(upper, along, turn, scale, flatten);
    const z = from.z + (to.z - from.z) * between;
    return {
      x: from.x + (to.x - from.x) * between,
      y: from.y + (to.y - from.y) * between,
      z,
      depth: 0.5 + z / 512,
    };
  }

  /**
   * The star dust along the arms on screen at `blend`, through
   * `project`; `share` is the formation's size on screen. A settled frame
   * holds the twinkle still.
   */
  dust(
    blend: number,
    slotTime: number,
    now: number,
    settled: boolean,
    share: number,
    project: (scene: { x: number; y: number; depth: number }) => { x: number; y: number },
  ): DustMote[] {
    if (blend < 0.01) return [];
    const sweep = LARGE_FLEET.sweepTurns * TAU;
    const span = LARGE_FLEET.outerRadiusPx - LARGE_FLEET.innerRadiusPx;
    const turn = galaxyPhase(slotTime);
    const out: DustMote[] = [];
    for (const mote of GALAXY_DUST) {
      const r = LARGE_FLEET.innerRadiusPx + span * mote.u + mote.offsetPx;
      if (r < LARGE_FLEET.dust.innerCutPx) continue;
      const angle = (LARGE_FLEET.armStarts[mote.arm] ?? 0) + mote.u * sweep + turn + mote.turn;
      const p = projectOnGalaxy(angle, r);
      const at = project({ x: p.x, y: p.y, depth: 0.5 + p.z / 512 });
      const twinkle = settled ? 1 : 0.75 + 0.25 * Math.sin((now / 1000) * 1.3 + mote.twinkle);
      out.push({
        x: at.x,
        y: at.y,
        size: mote.sizePx * Math.max(0.6, share),
        alpha: mote.alpha * blend * twinkle,
        tint: mote.tint,
      });
    }
    return out;
  }
}

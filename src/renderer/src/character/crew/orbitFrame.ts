// The crew orbit's contract with whoever drives and draws it: the states a
// crewmate is commanded into and the plain snapshot the model (./orbit.ts)
// hands the painter (./crewmate.ts) each frame.

import type { Slot } from "@shared/modelSlots";
import type { DustMote } from "./largeFleet";
import type { OrbitPath } from "./orbitPaths";

export type OrbitProjection = (
  point: { x: number; y: number; depth: number },
  radius: number,
) => { x: number; y: number; depth: number };

export type CrewStatus = "working" | "idle";
/**
 * The background wait its working is, when it is one: the host's checks
 * watch, or local work it left running (posture reason `job`). Either rests
 * banked inside the wait ring; only the wires' color tells them apart.
 * A batch replaces the dashes with paired arcs, turning only during a run.
 */
export type CrewWait = "checks" | "job" | "batch" | "batch-running" | null;
export type CrewPhase = "spawning" | "orbiting" | "leaving";
export type LeaveMode = "home" | "away";
export type PacketDirection = "report" | "steer";

export type Cue =
  | { kind: "sendoff"; dx: number; dy: number; strength: number }
  | { kind: "receive" };

export type CrewmateFrame = {
  id: string;
  /** Present for the adaptive formation; stable through arrivals/departures. */
  plane?: number;
  status: CrewStatus;
  phase: CrewPhase;
  leaveMode: LeaveMode | null;
  /** Px from the Firstmate's center, screen axes (y down). */
  x: number;
  y: number;
  /** 0 = far leg (behind the Firstmate), 1 = near leg (in front). */
  depth: number;
  /** Glyph size in px, depth and crowding applied. */
  size: number;
  alpha: number;
  /** 0 = a point, 1 = the whole solid. */
  unfold: number;
  /** 0..1 brightness of the travelling spark while spawning. */
  spark: number;
  /** Ghost positions trailing the spark, nearest first. */
  trail: Array<{ x: number; y: number }>;
  /**
   * The arc it just swept along its own orbit during the black hole's rush
   * (./rush.ts), from the crewmate backwards; absent at its normal pace.
   */
  streak?: Array<{ x: number; y: number }>;
  /** 0..1 eased working blend. */
  work: number;
  /**
   * 0..1 eased blend of a background wait (INF-676, INF-1777): working that
   * rests banked - idle strength and pace - inside the dashed wait ring.
   * Absent when it is not waiting.
   */
  wait?: number;
  /**
   * 0..1 eased share of that wait that is local work (posture `job`): its
   * wires stay ember; a wait on checks turns them ice cyan. Absent at zero.
   */
  job?: number;
  /**
   * Where the wait ring's travelling arc starts, radians; absent on a
   * settled (reduced-motion) frame, which draws the ring whole and still.
   */
  waitArc?: number;
  /** The batch gate replaces the dashed ring; only an active batch turns. */
  batch?: true;
  batchTurn?: number;
  /**
   * 0..1 eased blend of waiting on the captain (INF-1543, the captain's
   * direction A): the Tasks row's Waiting on you ring, round the solid,
   * breathing. Absent when it is not waiting.
   */
  captain?: number;
  /**
   * Where the beacon's breath is, 0 faintest .. 1 brightest; absent on a
   * settled (reduced-motion) frame, which draws the ring whole and still.
   */
  captainBreath?: number;
  /** Own rotation, radians. */
  spin: number;
  /** 0..1 jitter strength of a nudge. */
  nudge: number;
  /** 0..1 brightening after a steer lands. */
  flash: number;
  /** Token-flicker strength (0 = none): a completed request's usage, wavering out (../flicker). */
  flicker: number;
  /** The slot the crewmate is served on, which picks its solid (./crewmate.ts); absent when unknown. */
  tier?: Slot;
  seed: number;
  /**
   * 0..1 eased blend of a fixed star (./fixedStars.ts): its task is listed
   * under Pinned, so it holds a place in the sky and wears the glint.
   * Absent when it is not pinned.
   */
  star?: number;
  /** The glint's twinkle, -0.5..0.5; absent on a settled frame, which holds it steady. */
  twinkle?: number;
  /** How far its formation has come into the large fleet's galaxy, and the seats on its arm; absent outside it. */
  galaxy?: { blend: number; seats: number };
  /** Present only in a multi-computer scene. */
  computerId?: string;
  /** Last-known remote appearance is not evidence of current activity. */
  activityUnknown?: boolean;
};

export type PacketFrame = {
  direction: PacketDirection;
  x: number;
  y: number;
  /** 0..1 progress along the line. */
  t: number;
  alpha: number;
};

/** An arrow from a waiting crewmate or a reviewer to the crewmate it waits on or reviews. */
export type DependencyLink = { fromId: string; toId: string; kind: "wait" | "review" };

/**
 * A task with parts (./constellation.ts): the program's mark on the first
 * orbit, a node for every running part whose crewmate is drawn there as it
 * circles the mark, the faint rings they circle on, and the gem round the
 * mark. A finished or unstarted part draws nothing (INF-1037). Px from the
 * Firstmate's center, like a crewmate.
 */
export type ProgramFrame = {
  id: string;
  x: number;
  y: number;
  depth: number;
  alpha: number;
  /** 0..1: a result has just landed on the mark. */
  lit: number;
  /** 0..1: the share of its parts finished, as the gem's wires; 0 draws the plain ring. */
  gem: number;
  /** The gem's turn, radians. */
  spin: number;
  /** Each running part, where its crewmate is drawn. */
  nodes: Array<{ id: string; x: number; y: number }>;
  /** Each ring the parts circle on, as a closed line; `near` is its half toward the viewer. */
  rings: Array<Array<{ x: number; y: number; near: boolean }>>;
};

export type OrbitFrame = {
  /** Multi-computer fitted scene; absent on the unchanged single-computer path. */
  clustered?: boolean;
  /**
   * How far that scene reaches from the Firstmate's center, px, clear air
   * included; the view fits the scene to the window's height from it, and
   * the width to the room the panels leave (./sceneFrame.ts).
   */
  scene?: { halfWidth: number; halfHeight: number };
  crew: CrewmateFrame[];
  /**
   * The occupied orbits: one for each plane a crewmate that is not leaving
   * travels or is headed for, at the radius it settles at. Empty with nobody out.
   */
  orbits: OrbitPath[];
  packets: PacketFrame[];
  formation: "ring" | "planes";
  planeBlend: number;
  ringRadius: number;
  ringTilt: number;
  /** The crew's travel speed this frame, times normal: above 1 only during the black hole's rush. */
  travel: number;
  /** Crewmates on the ring or on their way to it. */
  count: number;
  working: number;
  idle: number;
  /** An arrow for every wait and review on this orbit, circling or on a slot. Empty when there are none. */
  links: DependencyLink[];
  /** Every task with parts on this orbit, its parts circling its mark. Empty when there are none. */
  programs: ProgramFrame[];
  /** The hairline joining the fixed stars, neighbour to neighbour; absent when there are none. */
  starJoins?: StarJoin[];
  /** The large fleet's galaxy: how far it has come, and its star dust; absent outside it. */
  galaxy?: { blend: number; dust: DustMote[] };
};

/** One stretch of the hairline between two fixed stars (./fixedStars.ts). */
export type StarJoin = { fromId: string; toId: string };

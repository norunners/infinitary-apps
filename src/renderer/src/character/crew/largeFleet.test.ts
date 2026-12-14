import { describe, expect, it } from "vitest";
import staged from "../../../../../tests/fixtures/crew-orbits/large-fleet-settings.json";
import { DEPENDENCY_VISUAL } from "../../../../shared/dependencyVisual";
import { CLUSTER_LAYOUT, ComputerOrbits, HOME_COMPUTER } from "./computers";
import { crewHit, crewHitRadius } from "./hover";
import { FleetLook } from "./largeFleet";
import { type CrewmateFrame, CrewOrbit, DEFAULT_ORBIT, type OrbitFrame } from "./orbit";
import { CROWDED_PLANES, GROWING_RING, LARGE_FLEET, planeRadius } from "./orbitalPlanes";

// The captain's pick on INF-10492's plan: past 48 crew each formation takes
// the galaxy, two spiral arms on one plane, with the staged large_fleet
// settings; the moment is a glide that plays every time the fleet grows past 48.
const fleet = staged.large_fleet;
const galaxy = fleet.galaxy;
const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

const adaptive = () => new CrewOrbit(0, { ...DEFAULT_ORBIT }, () => 0.37, "adaptive");
function seed(m: CrewOrbit, count: number, from = 0) {
  for (let i = from; i < from + count; i++) m.spawn(`c${i}`, "working", 0, true);
  m.settleBootRoster(0);
}
/** Frames every 16 ms from `from` to `until`, each handed to `look`. */
function run(m: CrewOrbit, from: number, until: number, look: (f: OrbitFrame, t: number) => void) {
  for (let t = from; t <= until; t += 16) look(m.update(t), t);
}

/**
 * A crewmate's place on the galaxy's plane, read back off its screen point:
 * its distance out and its angle, undoing the plane's tilt and the first
 * orbit's orientation, which the arms share.
 */
function onGalaxy(c: CrewmateFrame) {
  const node = GROWING_RING.firstNode;
  const u = c.x * Math.cos(node) + c.y * Math.sin(node);
  const v = (-c.x * Math.sin(node) + c.y * Math.cos(node)) / Math.cos(galaxy.tiltDeg * DEG);
  return { r: Math.hypot(u, v), angle: Math.atan2(v, u) };
}
const wrapped = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

describe("the large fleet's galaxy", () => {
  it("keeps today's two orbits at 48 crew and takes the galaxy at 49", () => {
    const at48 = adaptive();
    seed(at48, fleet.threshold);
    const today = at48.update(0, true);
    expect(today.galaxy).toBeUndefined();
    expect(today.crew.every((c) => c.galaxy === undefined)).toBe(true);

    const at49 = adaptive();
    seed(at49, fleet.threshold + 1);
    const frame = at49.update(0, true);
    expect(frame.galaxy?.blend).toBe(1);
    expect(frame.crew.every((c) => c.galaxy?.blend === 1)).toBe(true);
    expect(frame.galaxy?.dust.length).toBeGreaterThan(0);
  });

  it("seats each orbit's crew evenly along its own arm of one spiral", () => {
    const m = adaptive();
    seed(m, 96);
    const frame = m.update(0, true);
    const sweep = galaxy.sweepTurns * TAU;
    const span = galaxy.outerPx - galaxy.innerPx;
    // The settled frame's galaxy has not turned; each arm starts half a turn from the other.
    const starts = CROWDED_PLANES.map((_, plane) => {
      const arm = frame.crew.filter((c) => c.plane === plane).map(onGalaxy);
      for (const p of arm) {
        expect(p.r).toBeGreaterThanOrEqual(galaxy.innerPx);
        expect(p.r).toBeLessThanOrEqual(galaxy.outerPx);
      }
      // Every crewmate on the arm lies on one spiral: its angle grows with its distance out.
      const first = arm[0];
      if (!first) throw new Error(`No crewmate on arm ${plane}`);
      const start = wrapped(first.angle - ((first.r - galaxy.innerPx) / span) * sweep);
      for (const p of arm)
        expect(wrapped(p.angle - ((p.r - galaxy.innerPx) / span) * sweep - start)).toBeCloseTo(
          0,
          6,
        );
      // Evenly along it: equal stretches of the arm between neighbours, half a stretch at each end.
      const length = (r0: number, r1: number) => {
        let sum = 0;
        for (let i = 0; i < 400; i++) {
          const r = r0 + ((r1 - r0) * (i + 0.5)) / 400;
          sum += Math.hypot((r1 - r0) / 400, (r * sweep * (r1 - r0)) / span / 400);
        }
        return sum;
      };
      const radii = arm.map((p) => p.r).sort((a, b) => a - b);
      const whole = length(galaxy.innerPx, galaxy.outerPx);
      const step = whole / radii.length;
      expect(length(galaxy.innerPx, radii[0] ?? 0)).toBeCloseTo(step / 2, 0);
      for (let i = 1; i < radii.length; i++)
        expect(length(radii[i - 1] ?? 0, radii[i] ?? 0)).toBeCloseTo(step, 0);
      return start;
    });
    expect(Math.abs(wrapped((starts[1] ?? 0) - (starts[0] ?? 0) - Math.PI))).toBeCloseTo(0, 6);
  });

  it("turns as one at the staged 8 degrees a second", () => {
    const m = adaptive();
    seed(m, 72);
    m.update(0, true);
    const before = m.update(1000);
    const after = m.update(2000);
    for (const c of before.crew) {
      const later = after.crew.find((n) => n.id === c.id);
      if (!later) throw new Error("A crewmate went missing");
      expect(wrapped(onGalaxy(c).angle - onGalaxy(later).angle)).toBeCloseTo(
        galaxy.degPerS * DEG,
        3,
      );
    }
  });

  it.each(Object.entries(staged.plan.glyphPxAtHome))(
    "draws home crew at the plan's %s-crew glyph, about %d px",
    (crew, px) => {
      const m = adaptive();
      seed(m, Number(crew));
      for (const c of m.update(0, true).crew)
        expect(Math.abs(c.size / (0.84 + 0.32 * c.depth) - px)).toBeLessThan(0.6);
    },
  );

  it.each(Object.entries(staged.plan.glyphPxOnACluster))(
    "draws a cluster of %s crew at about %d px, never under 44% of its glyph",
    (crew, px) => {
      const model = new ComputerOrbits(0, () => 0.37);
      model.configure([{ id: "peer", kind: "work", name: "Peer", pairedAt: 1, inReach: true }]);
      for (let i = 0; i < Number(crew); i++) {
        model.setPlacement(`r${i}`, "peer");
        model.spawn(`r${i}`, "working", 0, true);
      }
      model.settleBootRoster(0);
      const remote = model.update(0, true).crew.filter((c) => c.computerId === "peer");
      expect(remote).toHaveLength(Number(crew));
      for (const c of remote) {
        const drawn = c.size / (0.84 + 0.32 * c.depth);
        // The plan's sizes are for the fuller arm; the other arm, a seat short, draws a little larger.
        expect(Math.abs(drawn - px)).toBeLessThan(0.6);
        expect(drawn).toBeGreaterThanOrEqual(CLUSTER_LAYOUT.crowdedGlyphPx * 0.44 - 1e-9);
      }
    },
  );

  it("keeps every crewmate of a 144-crew galaxy within reach of the pointer, at its drawn size", () => {
    const m = adaptive();
    seed(m, 144);
    const crew = m.update(0, true).crew;
    for (const c of crew) expect(crewHit(crew, c.x, c.y)).toBe(c.id);
    // Its target is its drawn size: the crowded arms draw every crewmate smaller than an orbit's 25 px glyph at
    // its depth, and just past the outermost crewmate's drawn target, out where nobody sits, the pointer finds nobody.
    for (const c of crew) expect(c.size).toBeLessThan(25 * (0.84 + 0.32 * c.depth) * 0.9);
    const out = crew.reduce((far, c) =>
      Math.hypot(c.x, c.y) > Math.hypot(far.x, far.y) ? c : far,
    );
    const reach = crewHitRadius(out.size) + 1;
    const away = Math.hypot(out.x, out.y);
    expect(
      crewHit(crew, out.x + (out.x / away) * reach, out.y + (out.y / away) * reach),
    ).toBeNull();
  });

  it("glides in once the 49th crewmate lands, back with no light at 48, and again every time", () => {
    const m = adaptive();
    seed(m, fleet.threshold);
    m.update(0, true);
    const glideIn = fleet.moment.durationS * 1000;
    const crossUp = (at: number, id: string) => {
      m.spawn(id, "working", at);
      let landed = Number.NaN;
      let mid = null as OrbitFrame | null;
      run(m, at, at + DEFAULT_ORBIT.spawnMs + glideIn + 400, (f, t) => {
        const arrival = f.crew.find((c) => c.id === id);
        if (arrival?.phase === "spawning") expect(f.galaxy).toBeUndefined();
        else if (Number.isNaN(landed)) landed = t;
        if (!Number.isNaN(landed) && !mid && t >= landed + glideIn / 2) mid = f;
      });
      expect(landed).toBeGreaterThanOrEqual(at + DEFAULT_ORBIT.spawnMs - 16);
      expect(mid?.galaxy?.blend).toBeGreaterThan(0.3);
      expect(mid?.galaxy?.blend).toBeLessThan(0.8);
      // A soft shimmer runs through the crew halfway in.
      expect(Math.min(...(mid?.crew.map((c) => c.flash) ?? [0]))).toBeGreaterThan(0.2);
      expect(m.update(landed + glideIn + 16).galaxy?.blend).toBe(1);
      return landed + glideIn + 16;
    };
    let t = crossUp(1000, "c48");
    m.leave("c0", "away", t);
    let midway = 0;
    run(m, t, t + 800, (f, now) => {
      for (const c of f.crew) expect(c.flash).toBe(0);
      if (now - t <= 300) midway = f.galaxy?.blend ?? 0;
      if (now - t >= 616) expect(f.galaxy).toBeUndefined();
    });
    expect(midway).toBeGreaterThan(0);
    expect(midway).toBeLessThan(1);
    t = crossUp(t + 2000, "c49");
    expect(m.update(t + 16).crew.filter((c) => c.phase !== "leaving")).toHaveLength(49);
  });

  // The submitted moment begins at the 49th landing, not the last spark.
  it("starts at 49 landed crew for every mix of three landed and incoming arrivals", () => {
    for (const base of [fleet.threshold - 1, fleet.threshold]) {
      for (let mask = 0; mask < 8; mask++) {
        const m = adaptive();
        seed(m, base);
        m.update(0, true);
        let landed = base;
        for (let i = 0; i < 3; i++) {
          const arrived = (mask & (1 << i)) !== 0;
          m.spawn(`arrival-${i}`, "working", 1000, arrived);
          if (arrived) landed++;
        }
        m.update(1000);
        const frame = m.update(1040);
        expect((frame.galaxy?.blend ?? 0) > 0, `base ${base}, arrival mask ${mask}`).toBe(
          landed > fleet.threshold,
        );
      }
    }
  });

  it("leaves the stage's gap between two galaxies' outer rims", () => {
    const m = new ComputerOrbits(0, () => 0.37);
    m.configure([{ id: "peer", kind: "work", name: "Peer", pairedAt: 1, inReach: true }]);
    for (let i = 0; i <= fleet.threshold; i++) {
      m.setPlacement(`h${i}`, null);
      m.spawn(`h${i}`, "working", 0, true);
      m.setPlacement(`r${i}`, "peer");
      m.spawn(`r${i}`, "working", 0, true);
    }
    m.settleBootRoster(0);
    m.update(0, true);
    const [home, peer] = m.clusters();
    expect(home?.radius).toBe(galaxy.outerPx);
    expect(peer?.radius).toBe(galaxy.outerPx * CLUSTER_LAYOUT.sizeShare);
    expect(peer?.x).toBe(
      galaxy.outerPx * (1 + CLUSTER_LAYOUT.sizeShare) +
        CLUSTER_LAYOUT.glyphPx +
        CLUSTER_LAYOUT.gapPx,
    );
  });

  // A crewmate moving orbit inside the galaxy (a refill once the first orbit drops under 24) glides at an even
  // pace; it never lurches as it passes halfway between the two orbits.
  it("glides a crewmate moving orbit inside the galaxy at an even pace past halfway", () => {
    const look = new FleetLook({ px: 25, share: 1 });
    const counts = [23, 20];
    const roster = Array.from({ length: 60 }, () => ({ phase: "working" }));
    look.advance(roster, () => [[{ key: "m", slot: 0 }], []], {
      now: 0,
      settled: true,
      dt: 0,
      time: 0,
      counts,
      mix: 1,
    });
    expect(planeRadius(0, counts)).not.toBeCloseTo(planeRadius(1, counts), 0);
    const today = { x: 0, y: 0, z: 0, depth: 0.5 };
    const radius = (planeRadius(0, counts) + planeRadius(1, counts)) / 2;
    const at = (onPlane: number) =>
      look.blendScene(today, onPlane, radius, { key: "m", offset: 0 }, 0, 1);
    const step = (from: number, to: number) => {
      const a = at(from);
      const b = at(to);
      return Math.hypot(b.x - a.x, b.y - a.y);
    };
    expect(step(0.5, 0.51) / step(0.49, 0.5)).toBeCloseTo(1, 1);
  });

  it("paints one settled frame under reduced motion, with no glide", () => {
    const m = adaptive();
    seed(m, 96);
    expect(m.update(0, true).galaxy?.blend).toBe(1);
    for (let i = 0; i < 48; i++) m.leave(`c${i}`, "home", 0);
    const back = m.update(0, true);
    expect(back.galaxy).toBeUndefined();
    expect(back.crew.every((c) => c.flash === 0 && c.galaxy === undefined)).toBe(true);
  });

  it("switches each formation on its own count", () => {
    const model = new ComputerOrbits(0, () => 0.37);
    model.configure([{ id: "peer", kind: "work", name: "Peer", pairedAt: 1, inReach: true }]);
    const place = (id: string, computer: string | null) => {
      model.setPlacement(id, computer);
      model.spawn(id, "working", 0, true);
    };
    for (let i = 0; i < 10; i++) place(`h${i}`, null);
    for (let i = 0; i < 96; i++) place(`r${i}`, "peer");
    model.settleBootRoster(0);
    const frame = model.update(0, true);
    expect(frame.crew.filter((c) => c.galaxy).every((c) => c.computerId === "peer")).toBe(true);
    expect(
      frame.crew.filter((c) => c.computerId === "peer").every((c) => c.galaxy?.blend === 1),
    ).toBe(true);
    for (let i = 10; i < 49; i++) place(`h${i}`, null);
    for (let i = 10; i < 96; i++) model.leave(`r${i}`, "home", 0);
    const swapped = model.update(0, true);
    const home = swapped.crew.filter((c) => c.computerId === HOME_COMPUTER);
    expect(home).toHaveLength(49);
    expect(home.every((c) => c.galaxy?.blend === 1)).toBe(true);
    expect(swapped.crew.filter((c) => c.computerId === "peer" && c.galaxy)).toHaveLength(0);
  });

  // The captain asked that the galaxy keep the connection lines, the program's moon rings and the reviewer's circle.
  // The captain's choice on the large fleet: the circles and a program's rings shrink with the arm's glyphs.
  const cueScene = (crew: number, glyphPx?: number) => {
    const m = adaptive();
    if (glyphPx) m.fleet.glyph = { px: glyphPx, share: 1 };
    for (let i = 0; i < crew; i++) m.spawn(`c${i}`, "idle", 0, true);
    for (const id of ["part-a", "part-b"]) m.spawn(id, "working", 0, true);
    m.setPrograms(
      [
        {
          id: "survey",
          state: "live",
          parts: [
            { id: "part-a", state: "live" },
            { id: "part-b", state: "live" },
          ],
        },
      ],
      0,
    );
    m.setReview("c1", "c0");
    m.setDependencies([
      { waiterId: "c3", mode: "satellite", blockerId: "c2", index: 0, count: 1, arrows: ["c2"] },
    ]);
    m.settleBootRoster(0);
    return { m, frame: m.update(0, true) };
  };

  it("forgets arm seats when crew relocate, programs finish or a formation returns to its orbits", () => {
    const { m } = cueScene(70);
    const seated = m.present().find((id) => m.fleet.alongOf(id) !== 0.5);
    if (!seated) throw new Error("the crew has no ranked seat");
    expect(m.fleet.alongOf("mark:survey")).not.toBe(0.5);
    m.discard(seated);
    m.setPrograms([], 0);
    m.update(0, true);
    expect(m.fleet.alongOf(seated)).toBe(0.5);
    expect(m.fleet.alongOf("mark:survey")).toBe(0.5);
    for (const id of m.present().slice(fleet.threshold)) m.discard(id);
    m.update(0, true);
    expect(m.fleet.seats(0)).toBe(0);
    expect(m.fleet.seats(1)).toBe(0);
  });

  it("keeps the arrows, a reviewer's circle and a program's rings round their crew in the galaxy", () => {
    const { m, frame } = cueScene(58);
    expect(frame.galaxy?.blend).toBe(1);
    expect(frame.links).toEqual(
      expect.arrayContaining([
        { fromId: "c1", toId: "c0", kind: "review" },
        { fromId: "c3", toId: "c2", kind: "wait" },
      ]),
    );
    const at = (id: string) => {
      const c = frame.crew.find((mate) => mate.id === id);
      if (!c) throw new Error(`${id} is not on the stage`);
      return c;
    };
    // The builder and the blocker sit on the first arm's spiral, and each circler rides its circle round them.
    const sweep = galaxy.sweepTurns * TAU;
    const span = galaxy.outerPx - galaxy.innerPx;
    const startOf = (p: { r: number; angle: number }) =>
      wrapped(p.angle - ((p.r - galaxy.innerPx) / span) * sweep);
    const seated = frame.crew.find(
      (c) => c.plane === 0 && !["c1", "c3", "part-a", "part-b"].includes(c.id),
    );
    if (!seated) throw new Error("No crewmate sits on the first arm");
    const armStart = startOf(onGalaxy(seated));
    for (const [circler, centre] of [
      ["c1", "c0"],
      ["c3", "c2"],
    ] as const) {
      const centrePlace = onGalaxy(at(centre));
      const plane = at(centre).plane;
      const expectedStart = plane === 0 ? armStart : wrapped(armStart + Math.PI);
      expect(wrapped(startOf(centrePlace) - expectedStart)).toBeCloseTo(0, 6);
      const gap = Math.hypot(at(circler).x - at(centre).x, at(circler).y - at(centre).y);
      const radius = DEPENDENCY_VISUAL.radiusPx * m.fleet.circleShare(plane ?? 0);
      expect(gap).toBeGreaterThan(radius * 0.3);
      expect(gap).toBeLessThanOrEqual(radius + 1e-6);
    }
    // The program's mark takes a seat on the first arm, its parts circling it on their rings.
    const mark = frame.programs.find((p) => p.id === "survey");
    if (!mark) throw new Error("The program's mark is not on the stage");
    expect(wrapped(startOf(onGalaxy(mark as unknown as CrewmateFrame)) - armStart)).toBeCloseTo(
      0,
      6,
    );
    for (const part of ["part-a", "part-b"]) {
      const gap = Math.hypot(at(part).x - mark.x, at(part).y - mark.y);
      expect(gap).toBeGreaterThan(5);
      expect(gap).toBeLessThan(60);
    }
  });

  it("shrinks the circles and a program's rings with the arm's glyphs as the galaxy fills", () => {
    const full = cueScene(120);
    // The same scene with glyphs small enough that the arm never fills: every cue at its whole size.
    const whole = cueScene(120, 1);
    for (const plane of [0, 1]) {
      expect(whole.m.fleet.circleShare(plane)).toBe(1);
      expect(full.m.fleet.circleShare(plane)).toBeLessThan(0.9);
      expect(full.m.fleet.circleShare(plane)).toBeGreaterThanOrEqual(LARGE_FLEET.minGlyphShare);
    }
    const offset = (frame: OrbitFrame, id: string, from: { x: number; y: number }) => {
      const c = frame.crew.find((mate) => mate.id === id);
      if (!c) throw new Error(`${id} is not on the stage`);
      return Math.hypot(c.x - from.x, c.y - from.y);
    };
    const place = (frame: OrbitFrame, id: string) => {
      const c = frame.crew.find((mate) => mate.id === id);
      if (!c) throw new Error(`${id} is not on the stage`);
      return c;
    };
    for (const [circler, centre] of [
      ["c1", "c0"],
      ["c3", "c2"],
    ] as const) {
      const share = full.m.fleet.circleShare(place(full.frame, centre).plane ?? 0);
      expect(offset(full.frame, circler, place(full.frame, centre))).toBeCloseTo(
        offset(whole.frame, circler, place(whole.frame, centre)) * share,
        6,
      );
    }
    const mark = (frame: OrbitFrame) => {
      const found = frame.programs.find((p) => p.id === "survey");
      if (!found) throw new Error("The program's mark is not on the stage");
      return found;
    };
    for (const part of ["part-a", "part-b"]) {
      expect(offset(full.frame, part, mark(full.frame))).toBeCloseTo(
        offset(whole.frame, part, mark(whole.frame)) * full.m.fleet.circleShare(0),
        6,
      );
    }
  });
});

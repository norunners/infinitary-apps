import { expect, it } from "vitest";
import { catchUp } from "./catchUp";
import { CrewOrbit, DEFAULT_ORBIT, type OrbitFrame } from "./orbit";

// The brief for pausing the figures: stop the loops while nobody can see
// them, and "catch the clocks up on the first frame shown so nothing jumps".
// A crew that stood through a long stop, and changed meanwhile, shows on its
// first frame where a crew that never stopped stands.

const seeded = () => {
  let s = 7;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
};

/** Three crewmates out and settled on the ring, one of them idle, after three seconds of frames. */
function crewOut(): CrewOrbit {
  const model = new CrewOrbit(0, { ...DEFAULT_ORBIT }, seeded());
  model.spawn("build", "working", 0);
  model.spawn("review", "working", 0);
  model.spawn("docs", "idle", 0);
  for (let t = 0; t <= 3000; t += 16) model.update(t);
  return model;
}

const positions = (frame: OrbitFrame) =>
  Object.fromEntries(frame.crew.map((c) => [c.id, { x: c.x, y: c.y }]));

/** The farthest any crewmate stands from where it stands in `expected`, in scene pixels. */
function farthest(frame: OrbitFrame, expected: OrbitFrame): number {
  const want = positions(expected);
  return Math.max(
    ...frame.crew.map((c) => {
      const p = want[c.id];
      return p ? Math.hypot(c.x - p.x, c.y - p.y) : Number.POSITIVE_INFINITY;
    }),
  );
}

it("a crew shown after a minute's stop stands on its first frame within a pixel of one that never stopped", () => {
  const ran = crewOut();
  const stood = crewOut();
  const shownAt = 3000 + 60_000;
  // A crewmate goes idle twenty seconds into the stop, on both.
  let expected: OrbitFrame = ran.update(3016);
  for (let t = 3016; t <= shownAt; t += 16) {
    if (t === 23_000) ran.setStatus("review", "idle");
    expected = ran.update(t);
  }
  stood.setStatus("review", "idle");
  expect(catchUp(stood, 3000, shownAt, () => 0)).toBe(true);
  const first = stood.update(shownAt);
  expect(farthest(first, expected)).toBeLessThan(1);
});

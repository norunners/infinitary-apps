// The crew model's catch-up when its loop is shown again after standing
// (../motion.ts): instead of one step across the whole gap, which the
// model's 50 ms step limit would turn into springs chasing their targets
// on screen, it runs the last stretch of the gap in frame-sized steps
// before the first frame is drawn. The springs are critically damped at
// 0.7 Hz and an angle never chases more than half a turn
// (CrewOrbit.slotAngle), so 2.5 s leaves under a thousandth of the gap.

export const CATCH_UP = {
  /** A gap in stage time longer than this was a stop, not a slow frame. */
  afterMs: 100,
  /** The stretch of the gap run again, ending at the frame shown. */
  spanMs: 2500,
  /** One step, the model's own longest. */
  stepMs: 50,
};

type Steps = {
  update(now: number, settled?: boolean, rush?: number): unknown;
  takeCues(): unknown;
};

/**
 * Steps `model` from `stood`, the stage time it last stepped to, up to just
 * before `now` when the gap is a stop; the frame at `now` steps it last. The
 * cues those steps raise are past, so they are let go. Returns whether it
 * caught up.
 */
export function catchUp(
  model: Steps,
  stood: number,
  now: number,
  rush: (t: number) => number,
): boolean {
  if (now - stood <= CATCH_UP.afterMs) return false;
  for (
    let t = Math.max(stood, now - CATCH_UP.spanMs) + CATCH_UP.stepMs;
    t < now;
    t += CATCH_UP.stepMs
  )
    model.update(t, false, rush(t));
  model.takeCues();
  return true;
}

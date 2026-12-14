/**
 * The prompt cache's hour, as both timed looks that keep it read it: the
 * first mate's quiet beat (`heartbeat.ts`) and a waiting Claude crewmate's
 * quiet look (`quietLook.ts`). The Claude seat writes its cache for an hour,
 * and each read starts that hour again from when the reading request began
 * (Anthropic's prompt caching documentation), so a look that reads it inside
 * the hour keeps it for a wake that comes later.
 */

const MINUTE_MS = 60_000;

/**
 * Minutes after the conversation's last request at which a look is due:
 * ten minutes short of the hour leaves room for a timed tick that comes a
 * minute late and for the look's own request to begin.
 */
export const LOOK_FROM_MINUTES = 50;

/**
 * Minutes after the conversation's last request past which no look goes,
 * and before which a timed wait's own wake reads the cache:
 * the cache ends at 60, and a look that began after it would pay a cold
 * read to find nothing. Two minutes short of the hour cover the tick's
 * lateness and the look's way to its model.
 */
export const LOOK_UNTIL_MINUTES = 58;

/** A look that read less than this share of its input from the cache found it cold. */
export const COLD_CACHE_SHARE = 0.5;

/** Whether `elapsedMs` since the conversation's last request lies in the look's window. */
export function inLookWindow(elapsedMs: number): boolean {
  return elapsedMs >= LOOK_FROM_MINUTES * MINUTE_MS && elapsedMs < LOOK_UNTIL_MINUTES * MINUTE_MS;
}

/**
 * The share of a request's input it read from the cache, or undefined when
 * its record names no cache read or no input at all.
 */
export function cacheShare(reading: {
  input: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
}): number | undefined {
  const read = reading.cacheRead;
  if (read === null) return undefined;
  const whole = (reading.input ?? 0) + read + (reading.cacheWrite ?? 0);
  return whole > 0 ? read / whole : undefined;
}

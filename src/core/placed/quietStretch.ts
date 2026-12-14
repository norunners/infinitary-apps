import type { ProcessReading } from "./processResources";

/**
 * The processor use, in processor equivalents, under which a running run counts
 * as quiet: its group's processes together used at most this on average since
 * its quiet stretch began (INF-11418, "a run that uses almost no processor").
 */
export const QUIET_CPU = 0.05;

/**
 * The processor time a group's processes have used in all, at the first table
 * the line reads it in, from which it counts as having worked, as after a
 * restart. A held group whose program is only a placeholder stays far under it:
 * on a Mac mini the wrapper of a hold that waited 45 minutes had used 0.41 s.
 */
export const WORKED_TOTAL_MS = 5_000;

/**
 * A running run's quiet stretch, on the line's monotonic clock: when it began,
 * the reading it was last moved on at, the processor time its group spent since
 * it began, each process's processor time at that reading, by process number
 * and birth, and whether the group has been seen working.
 */
export type QuietStretch = {
  since: number;
  at: number;
  spentMs: number;
  cpu: Map<string, number>;
  worked: boolean;
};

/**
 * Moves a run's quiet stretch on by one process table of its group: the
 * processor time its processes spent since the last table, a process new since
 * then counting all it ever spent. A stretch whose average use goes over
 * `QUIET_CPU` begins again at this reading. A group with no process in the
 * table, or one whose processor time could not be read, has no stretch, since
 * not knowing is not quiet.
 *
 * Nothing counts as quiet until the group has been seen working: at least
 * `WORKED_TOTAL_MS` in all at the first table, or more than `QUIET_CPU`
 * between two tables. A run may hold its place with a placeholder program,
 * such as `cat`, while its work runs in another process group the line does
 * not see, and that placeholder never works.
 */
export function nextQuietStretch(
  last: QuietStretch | undefined,
  rows: readonly ProcessReading[],
  at: number,
): QuietStretch | undefined {
  if (!rows.length || rows.some((row) => row.cpuMs === undefined)) return undefined;
  const cpu = new Map(rows.map((row) => [`${row.pid}:${row.started}`, row.cpuMs ?? 0]));
  if (!last) {
    let total = 0;
    for (const ms of cpu.values()) total += ms;
    return { since: at, at, spentMs: 0, cpu, worked: total >= WORKED_TOTAL_MS };
  }
  let spent = 0;
  for (const [key, ms] of cpu) spent += Math.max(0, ms - (last.cpu.get(key) ?? 0));
  if (!last.worked) {
    return { since: at, at, spentMs: 0, cpu, worked: spent > QUIET_CPU * (at - last.at) };
  }
  const spentMs = last.spentMs + spent;
  return spentMs <= QUIET_CPU * (at - last.since)
    ? { since: last.since, at, spentMs, cpu, worked: true }
    : { since: at, at, spentMs: 0, cpu, worked: true };
}

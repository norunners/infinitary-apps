import type { LoadDemand } from "@shared/load";

/** A waiting run as the line ranks it: its task's priority and holding, and its saved place. */
export type InLine = { priority: number; holding: number; index: number };

/**
 * The order waiting runs may start in: most urgent first, then the run whose
 * task holds the least memory (`taskHoldings`; INF-11418, the captain's "Least-held
 * first"), then their saved order, which is the order they joined.
 */
export function compareInLine(a: InLine, b: InLine): number {
  return a.priority - b.priority || a.holding - b.holding || a.index - b.index;
}

/**
 * The memory each task's running runs hold: for each, the larger of its
 * declaration and the 90th percentile of the resident memory readings taken
 * since it started (INF-11418, the captain's "P90 of all memory usage reads so
 * far"). A reading with no process table adds nothing. Once a run has ten
 * readings no single high reading sets its holding; before its tenth, the
 * nearest rank is its highest reading. A run whose program exited counts
 * nothing, as admission reserves nothing for it.
 */
export function taskHoldings(
  held: readonly { id: string; taskId: string; state: string; demand: LoadDemand }[],
  exited: Pick<ReadonlySet<string>, "has">,
  readings: ReadonlyMap<string, { reads: readonly number[] }>,
): Map<string, number> {
  const holdings = new Map<string, number>();
  for (const run of held) {
    if (run.state !== "running" || exited.has(run.id)) continue;
    const bytes = Math.max(run.demand.memoryBytes, percentile90(readings.get(run.id)?.reads ?? []));
    holdings.set(run.taskId, (holdings.get(run.taskId) ?? 0) + bytes);
  }
  return holdings;
}

/** The nearest-rank 90th percentile of sorted readings: the least at or above nine in ten of them; 0 for none. */
export function percentile90(sorted: readonly number[]): number {
  return sorted[Math.ceil(sorted.length * 0.9) - 1] ?? 0;
}

/** Puts a reading into its place in sorted readings. */
export function addReading(sorted: number[], bytes: number): void {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sorted[middle] ?? 0) <= bytes) low = middle + 1;
    else high = middle;
  }
  sorted.splice(low, 0, bytes);
}

import { describe, expect, it } from "vitest";
import { panelHolder } from "./liveWorkspace";

/**
 * Outside issue #1111: with two panel builds running at once, each task's
 * turn commit took the other task's unfinished files, where the reporter
 * expected "each turn commit to hold only its own task's files". Two rules
 * of who holds a top-level folder of the personal workspace, checked on the
 * real `panelHolder` for every case up to three live tasks and one task no
 * longer live (docs/personal-panels.md, "Build, live"):
 *
 * 1. A folder some live task's own write or edit tool wrote is held by one
 *    of those writers, so a turn commit never takes a folder only other
 *    live tasks wrote, whatever its stamp says or whose turn is underway.
 * 2. The turn that is ending holds every folder its own tools wrote.
 *
 * Each case varies which tasks are live, who wrote the folder and in what
 * order (a task no longer live included), the ending turn, the task the
 * stamp names, and whose turns are underway.
 */

const LIVE = ["a", "b", "c"] as const;
/** A task whose session ended, so its writes no longer count. */
const GONE = "x";
const TASKS = [...LIVE, GONE];

function subsets<T>(items: readonly T[]): T[][] {
  const all: T[][] = [[]];
  for (const item of items) {
    for (const set of all.slice()) all.push([...set, item]);
  }
  return all;
}

/** Every order of every subset: who wrote the folder, oldest write first. */
function orders<T>(items: readonly T[]): T[][] {
  const all: T[][] = [[]];
  const grow = (before: T[]) => {
    for (const item of items) {
      if (before.includes(item)) continue;
      const next = [...before, item];
      all.push(next);
      grow(next);
    }
  };
  grow([]);
  return all;
}

type Case = {
  live: string[];
  wrote: string[];
  ending: string | null;
  stamped: string | null;
  underway: string[];
};

function cases(): Case[] {
  const all: Case[] = [];
  for (const live of subsets(LIVE).filter((set) => set.length > 0))
    for (const wrote of orders(TASKS))
      for (const ending of [null, ...TASKS])
        for (const stamped of [null, ...TASKS])
          for (const underway of subsets(LIVE))
            all.push({ live, wrote, ending, stamped, underway });
  return all;
}

describe("who holds a folder live tasks wrote, every case up to three live tasks", () => {
  const all = cases();
  const held = (c: Case) =>
    panelHolder(c.stamped, c.live, c.ending, (taskId) => c.underway.includes(taskId), c.wrote);

  it("covers every case of the bound", () => {
    // 7 live sets x 65 orders of writers x 5 ending turns x 5 stamps x 8 underway sets.
    expect(all).toHaveLength(7 * 65 * 5 * 5 * 8);
  });

  it("holds a folder live tasks wrote by one of its writers, never by another task", () => {
    const broken = all.filter((c) => {
      const writers = c.wrote.filter((taskId) => c.live.includes(taskId));
      return writers.length > 0 && !writers.includes(held(c) ?? "");
    });
    expect(broken.slice(0, 3)).toEqual([]);
  });

  it("gives the ending turn every folder its own tools wrote", () => {
    const broken = all.filter(
      (c) =>
        c.ending !== null &&
        c.live.includes(c.ending) &&
        c.wrote.includes(c.ending) &&
        held(c) !== c.ending,
    );
    expect(broken.slice(0, 3)).toEqual([]);
  });
});

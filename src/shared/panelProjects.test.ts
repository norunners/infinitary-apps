import { describe, expect, it } from "vitest";
import { offForFocus, panelProjectsOf, panelShowsIn, withPanelProjects } from "./panelProjects";
import { DEFAULT_LAYOUT, type Layout } from "./preferences";

/**
 * The captain's ask (INF-12223): "when i use the project filter control at
 * the top, only related panels would show". The rule, from the approved
 * plan: under a filter on project P, a panel not hidden is on its rail when
 * it is on All projects or its Selected projects include P; with no filter,
 * every panel not hidden shows.
 *
 * A bounded check: every list of three projects and an archived one's id,
 * every focus among them and none, hidden or not, run on the real functions.
 */

const PROJECTS = ["proj-api", "proj-site", "proj-docs"] as const;
/** An archived or removed project's id: still in a saved list, never the held focus. */
const GONE = "proj-old";

/** Every non-empty list of the ids, in each id's order, with and without the gone id. */
function everyList(): string[][] {
  const ids = [...PROJECTS, GONE];
  const lists: string[][] = [];
  for (let mask = 1; mask < 1 << ids.length; mask++)
    lists.push(ids.filter((_, index) => (mask & (1 << index)) !== 0));
  return lists;
}

/**
 * The foci under which the plan's sentence puts a panel on its rail, worked
 * out as a set: none when hidden; every focus on All projects; else no focus
 * and each project the list names.
 */
function fociShown(hidden: boolean, projects: readonly string[] | undefined): Set<string | null> {
  if (hidden) return new Set();
  if (projects === undefined) return new Set([null, ...PROJECTS]);
  return new Set([null, ...projects.filter((id) => id !== GONE)]);
}

const FOCI: (string | null)[] = [null, ...PROJECTS];

function layoutWith(panel: string, projects: string[] | undefined, hidden: boolean): Layout {
  return {
    ...DEFAULT_LAYOUT,
    hiddenPanels: hidden ? { [panel]: true } : {},
    ...(projects ? { panelProjects: { [panel]: projects, other: ["proj-site"] } } : {}),
  };
}

describe("which panels the project filter keeps on the rails", () => {
  const lists: (string[] | undefined)[] = [undefined, ...everyList()];

  it("shows a panel exactly under the foci the rule names, for every list, focus and hide", () => {
    let cases = 0;
    for (const hidden of [false, true])
      for (const projects of lists) {
        const expected = fociShown(hidden, projects);
        for (const focus of FOCI) {
          cases += 1;
          expect(panelShowsIn({ hidden, projects, focus }), `${hidden} ${projects} ${focus}`).toBe(
            expected.has(focus),
          );
        }
      }
    // 2 hides × (All projects + 15 lists) × 4 foci.
    expect(cases).toBe(2 * 16 * 4);
  });

  it("calls a panel off for the filter only when the filter alone keeps it off, read from the saved layout", () => {
    for (const hidden of [false, true])
      for (const projects of lists) {
        const layout = layoutWith("tasks", projects, hidden);
        const shown = fociShown(hidden, projects);
        for (const focus of FOCI)
          expect(offForFocus(layout, "tasks", focus), `${hidden} ${projects} ${focus}`).toBe(
            !hidden && !shown.has(focus),
          );
      }
  });

  it("saves every list as given and every clear as All projects, leaving other panels' lists alone", () => {
    const start = layoutWith("tasks", ["proj-docs"], false);
    for (const projects of everyList()) {
      const saved = withPanelProjects(start, "tasks", projects);
      expect(panelProjectsOf(saved, "tasks")).toEqual(projects);
      expect(panelProjectsOf(saved, "other")).toEqual(["proj-site"]);
      expect(panelProjectsOf(withPanelProjects(saved, "tasks", null), "tasks")).toBeUndefined();
      expect(panelProjectsOf(withPanelProjects(saved, "tasks", []), "tasks")).toBeUndefined();
    }
    expect(
      panelProjectsOf(withPanelProjects(start, "tasks", ["proj-api", "proj-api"]), "tasks"),
    ).toEqual(["proj-api"]);
  });
});

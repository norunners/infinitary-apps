import type { Layout } from "./preferences";

/**
 * The projects each panel shows in (docs/project-focus.md, "Panels and the
 * focus"). A panel's entry in the layout's `panelProjects` lists project
 * ids; no entry is All projects, the default, which covers every project,
 * new ones included.
 *
 * The one rule every reader asks: under a focus on project P, a panel not
 * hidden is on its rail when it is on All projects or its list holds P;
 * with no focus, every panel not hidden is. The focus is the one that holds
 * (`heldFocus`), never an archived or removed project, so an id of such a
 * project in a list matches nothing and is never rewritten.
 */

/** A panel's saved projects, or undefined for All projects. */
export function panelProjectsOf(layout: Layout, panelId: string): readonly string[] | undefined {
  return layout.panelProjects?.[panelId];
}

/** Whether a panel is on its rail: not hidden, and no focus, All projects, or a list holding the focus. */
export function panelShowsIn(facts: {
  hidden: boolean;
  projects: readonly string[] | undefined;
  focus: string | null;
}): boolean {
  if (facts.hidden) return false;
  if (facts.focus === null || facts.projects === undefined) return true;
  return facts.projects.includes(facts.focus);
}

/**
 * Whether the focus alone keeps a panel off its rail: one the captain's
 * Hide already keeps off is hidden, not off for the focus.
 */
export function offForFocus(layout: Layout, panelId: string, focus: string | null): boolean {
  const hidden = layout.hiddenPanels[panelId] === true;
  return !hidden && !panelShowsIn({ hidden, projects: panelProjectsOf(layout, panelId), focus });
}

/**
 * The layout with one panel's projects set: a list of ids, or null for All
 * projects, which drops the panel's entry. An empty list is All projects
 * too, since a panel shown in no project would never show under any focus.
 */
export function withPanelProjects(
  layout: Layout,
  panelId: string,
  projects: readonly string[] | null,
): Layout {
  const next = { ...(layout.panelProjects ?? {}) };
  if (projects === null || projects.length === 0) delete next[panelId];
  else next[panelId] = [...new Set(projects)];
  return { ...layout, panelProjects: next };
}

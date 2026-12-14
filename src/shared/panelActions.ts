import { z } from "zod";
import type { ActionLine } from "./actions";
import {
  type ArrangedPanel,
  arrangePanels,
  movePanel,
  pickToEdge,
  resetLayout,
} from "./panelArrangement";
import { withPanelProjects } from "./panelProjects";
import { type Layout, PANEL_PROJECTS_MAX } from "./preferences";

/**
 * Settings → Panels' move, hide, show, More pick and reset of one panel: one
 * line over the one saved arrangement (primitives/app-actions.md, INF-2344).
 */
export const panelLines = {
  panel: {
    // A reset takes the places saved before the arrangement existed too, as Settings → Panels does.
    fields: [
      "hiddenPanels",
      "arrangement",
      "morePick",
      "placements",
      "panelOrder",
      "panelProjects",
    ],
    sets: (v) =>
      v.reset === true
        ? ["arrangement", "morePick", "placements", "panelOrder"]
        : [
            ...(v.pick === true
              ? ["arrangement", "morePick"]
              : v.rail !== undefined ||
                  v.position !== undefined ||
                  v.above !== undefined ||
                  v.below !== undefined
                ? ["arrangement"]
                : []),
            ...(v.visible === undefined ? [] : ["hiddenPanels"]),
            ...(v.projects === undefined ? [] : ["panelProjects"]),
          ],
    area: "panels",
    tier: "asked",
    change: "inf:settings:layout:set",
    current: "inf:settings:layout:get",
    value: z
      .strictObject({
        surface: z.string().trim().min(1).max(64).optional(),
        rail: z.enum(["left", "right"]).optional(),
        position: z.enum(["top", "bottom"]).optional(),
        above: z.string().trim().min(1).max(64).optional(),
        below: z.string().trim().min(1).max(64).optional(),
        visible: z.boolean().optional(),
        pick: z.literal(true).optional(),
        projects: z
          .union([
            z.literal("all"),
            z.array(z.string().trim().min(1).max(64)).min(1).max(PANEL_PROJECTS_MAX),
          ])
          .optional(),
        reset: z.literal(true).optional(),
      })
      .refine((v) => (v.reset === true) !== (v.surface !== undefined), {
        // i18n-exempt: served to the first mate, a model, never shown
        message: "panel takes a surface, or reset alone",
      })
      .refine(
        (v) =>
          v.reset === true ||
          v.rail !== undefined ||
          v.position !== undefined ||
          v.above !== undefined ||
          v.below !== undefined ||
          v.visible !== undefined ||
          v.pick !== undefined ||
          v.projects !== undefined,
        // i18n-exempt: served to the first mate, a model, never shown
        { message: "panel needs rail, position, above, below, visible, pick or projects" },
      )
      .refine((v) => v.reset === undefined || Object.keys(v).every((key) => key === "reset"), {
        // i18n-exempt: served to the first mate, a model, never shown
        message: "reset takes nothing else",
      })
      .refine(
        (v) =>
          v.pick === undefined ||
          (v.rail === undefined &&
            v.position === undefined &&
            v.above === undefined &&
            v.below === undefined),
        // i18n-exempt: served to the first mate, a model, never shown
        { message: "pick moves the panel itself; leave out rail, position, above and below" },
      )
      .refine((v) => v.above === undefined || v.below === undefined, {
        // i18n-exempt: served to the first mate, a model, never shown
        message: "panel takes above or below, not both",
      })
      .refine(
        (v) =>
          (v.above === undefined && v.below === undefined) ||
          (v.rail === undefined && v.position === undefined),
        // i18n-exempt: served to the first mate, a model, never shown
        { message: "above or below already names the rail and position; leave those out" },
      ),
    // i18n-exempt: served to the first mate, a model, never shown
    line: "Move, hide or show one panel by its surface id when asked. rail and position move it to that slot's middle; above or below put it just above or below another panel; pick is a full rail's More pick, which moves it to its slot's edge and keeps its header on screen. projects is the projects it shows in, each by id, key or name, or \"all\" for every project (the default): while the window is focused on another project it leaves its rail. A new panel's build asks you for the projects the captain's words named once it is placed: set exactly those, never ones read from what the panel shows. reset alone puts every panel back where it asks to be, as Settings → Panels' Reset to defaults; shown, hidden, collapsed and projects stay. Removal stays in personalize.",
    // actionRequest resolves the surface, the panel it goes next to and
    // every surface before adapting (INF-2344: one saved arrangement).
    toRequest: (v, c) => {
      type Surface = {
        id: string;
        placement: { x: "left" | "right"; y: "top" | "bottom" };
        preferred: { x: "left" | "right"; y: "top" | "bottom" };
        declaredOrder: number;
        place?: number;
      };
      const { layout, surface, neighbour, surfaces, known, projects } = c as {
        layout: Layout;
        surface?: Surface;
        neighbour?: Surface;
        surfaces: Surface[];
        known: ArrangedPanel[];
        /** The ids `projects` named, as the request resolved them; null for "all". */
        projects?: string[] | null;
      };
      if (v.reset === true) return [resetLayout(layout, known)];
      if (!surface) throw new Error("Name the panel's surface.");
      const next = { ...layout, hiddenPanels: { ...layout.hiddenPanels } };
      const moves =
        v.rail !== undefined ||
        v.position !== undefined ||
        neighbour !== undefined ||
        v.pick === true;
      // The create-your-own-panel slot is the only surface with no place.
      if ((moves || v.projects !== undefined) && surface.place === undefined)
        throw new Error(
          `${surface.id} always sits at the top of the left rail; it can only be hidden or shown.`,
        );
      if (neighbour && neighbour.place === undefined)
        throw new Error(`${neighbour.id} is not a panel to move next to; name a panel.`);
      const arrangement = arrangePanels(
        layout,
        surfaces
          .filter((each) => each.place !== undefined)
          .map((each) => ({ id: each.id, preferred: each.preferred, order: each.declaredOrder })),
      );
      if (v.pick === true) {
        next.arrangement = pickToEdge(arrangement, surface.id);
        next.morePick = surface.id;
      } else if (moves) {
        const target = neighbour
          ? neighbour.placement
          : { x: v.rail ?? surface.placement.x, y: v.position ?? surface.placement.y };
        const sameSlot =
          target.x === surface.placement.x && target.y === surface.placement.y && !neighbour;
        next.arrangement = sameSlot
          ? arrangement
          : movePanel(arrangement, surface.id, {
              slot: target as { x: "left" | "right"; y: "top" | "bottom" },
              ...(neighbour && v.above !== undefined ? { above: neighbour.id } : {}),
              ...(neighbour && v.below !== undefined ? { below: neighbour.id } : {}),
            });
      }
      if (v.visible === true) delete next.hiddenPanels[surface.id];
      else if (v.visible === false) next.hiddenPanels[surface.id] = true;
      if (projects !== undefined) return [withPanelProjects(next, surface.id, projects)];
      return [next];
    },
    readValue: (c) => ({
      hiddenPanels: (c as Layout).hiddenPanels,
      arrangement: (c as Layout).arrangement ?? null,
      morePick: (c as Layout).morePick ?? null,
      // Places saved before the arrangement existed, which a reset takes too.
      placements: (c as Layout).placements,
      // Each panel's projects by id; a panel with none is on All projects.
      panelProjects: (c as Layout).panelProjects ?? {},
    }),
    done: (v) => `${v.surface} ${v.description}`,
  },
} as const satisfies Record<string, ActionLine>;

/**
 * The words of the panel line's Activity lines a move of several panels or a
 * More pick writes (docs/ui-plugins.md), beside the line they belong to.
 */
export const PANEL_LINE_WORDS = {
  panels: "Panels",
  reset: "put back where each asks to be",
  rearranged: "rearranged",
  morePick: "is the More pick",
  /** A panel set to every project again. */
  // i18n-exempt: a catalog action's Activity line without doneSaid stays English (docs/i18n.md, "Saved facts")
  allProjects: "shown in every project",
  /** A panel set to some projects, before their names. */
  // i18n-exempt: a catalog action's Activity line without doneSaid stays English (docs/i18n.md, "Saved facts")
  someProjects: "shown only in",
} as const;

/**
 * The panel line's words for a panel's projects: every project, or the
 * names of the ones it shows in, in its list's order. An id no project
 * holds any more is left out, as the rails ignore it.
 */
export function panelProjectsWords(
  projects: readonly string[] | null,
  known: readonly { id: string; name: string }[],
): string {
  if (projects === null) return PANEL_LINE_WORDS.allProjects;
  const names = projects.flatMap((id) => {
    const project = known.find((entry) => entry.id === id);
    return project ? [project.name] : [];
  });
  return `${PANEL_LINE_WORDS.someProjects} ${names.join(", ")}`;
}

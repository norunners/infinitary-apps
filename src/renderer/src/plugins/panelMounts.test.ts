import type { PersonalExtensionView, PersonalSnapshot } from "@shared/personal/manifest";
import {
  PANEL_MOUNTS_MAX,
  type PanelMount,
  type PanelMounts,
  panelMountsSchema,
} from "@shared/personal/mounts";
import { DEFAULT_LAYOUT, type Layout } from "@shared/preferences";
import { READ_NAMES } from "@shared/reads";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useShellStore } from "../app/store";
import { panelBodies } from "../personal/panelBodies";
import { PersonalPlugins } from "../personal/personalPlugins";
import { registerBuiltinPlugin } from "./builtin";
import { BUILTIN_PLUGIN_ID } from "./builtin/manifest";
import { PluginHost } from "./host";
import { noteMountSnapshot, readPanelMounts, startPanelMounts } from "./panelMounts";
import { panelRail } from "./panelRail";
import { railFolds } from "./railFolds";
import { railRefusals } from "./railRefusals";
import { type RailRoomPanel, railRoom } from "./railRoom";
import { railStore } from "./railStore";

// The real focus's first subscriber opens the window's task board read,
// which needs the preload's `window.infinitary`; a unit run has no window.
// These tests give the focus to readPanelMounts directly, so its change
// feed stands in as one that never moves.
vi.mock("../app/projectFocus", async (original) => {
  const real = await original<typeof import("../app/projectFocus")>();
  return {
    ...real,
    projectFocus: { ...real.projectFocus, subscribe: () => () => {} },
  };
});

/**
 * The window's answer about its panels (INF-607, docs/personal-panels.md
 * "Placed on the rail"): read from the real host, the real reconciler and
 * the stores the rails draw from, so a panel the window refused is named
 * refused with the refusal's own words, never shown - and never answered
 * for by the app's own panel that holds its id.
 */
function view(overrides: Partial<PersonalExtensionView> & { id: string }): PersonalExtensionView {
  return {
    source: "yours",
    by: null,
    title: overrides.id,
    placement: { x: "left", y: "top" },
    order: 100,
    size: "content",
    present: true,
    ownPresence: false,
    moves: false,
    running: false,
    reads: [],
    sql: [],
    panel: null,
    frame: { version: "0123456789abcdef" },
    server: null,
    cardViews: [],
    cards: {},
    header: [],
    commands: [],
    error: null,
    ...overrides,
  };
}

const VERSION = "0123456789abcdef";

function answer(
  host: PluginHost,
  snapshot: PersonalSnapshot,
  layout: Layout = DEFAULT_LAYOUT,
  focus: { focus: string | null; projectNames: ReadonlyMap<string, string> } = {
    focus: null,
    projectNames: new Map(),
  },
) {
  return readPanelMounts({
    ...focus,
    panels: host.sidePanels.list(),
    layout,
    views: snapshot.extensions,
    runbookRefusals: snapshot.refused,
    refusals: railRefusals.list(),
    bodies: panelBodies.list(),
    said: (id) => panelRail.get(id),
    isCollapsed: (id) => id === "folded",
    room: (side) => railFolds.of(side),
    slot: { shows: false, why: "it shows once their third task has finished" },
  });
}

const of = (mounts: ReturnType<typeof answer>, id: string, kind: PanelMount["kind"] = "personal") =>
  mounts.find((mount) => mount.id === id && mount.kind === kind);

describe("the window's answer about its panels", () => {
  let plugins: PersonalPlugins | null = null;
  let builtin: (() => void) | null = null;
  afterEach(() => {
    plugins?.clear();
    plugins = null;
    builtin?.();
    builtin = null;
    railFolds.clear("left");
    railFolds.clear("right");
    railStore.reset();
  });

  it("names a panel of the captain's refused for an id the app's panel holds, apart from that panel, and draws it under a new id", () => {
    const host = new PluginHost({ reads: new Set(READ_NAMES) });
    builtin = registerBuiltinPlugin(host);
    plugins = new PersonalPlugins(host, () => {});
    // A crewmate names the captain's new panel's folder after the app's
    // Activity panel: every rail takes it (PR #187), but the id is taken.
    const named: PersonalSnapshot = { extensions: [view({ id: "activity" })] };
    plugins.apply(named);
    const mounts = answer(host, named);
    const mine = of(mounts, "activity", "personal");
    expect(mine).toMatchObject({ state: "refused", rail: "left", version: VERSION });
    expect(mine?.why).toBe(
      `side-panel: "activity" from "personal-activity" is already registered by "${BUILTIN_PLUGIN_ID}"`,
    );
    expect(of(mounts, "activity", "app")).toMatchObject({ kind: "app", version: null });
    expect(of(mounts, "activity", "app")?.state).not.toBe("refused");

    const renamed: PersonalSnapshot = { extensions: [view({ id: "my-activity" })] };
    plugins.apply(renamed);
    expect(railRefusals.list().size).toBe(0);
    expect(of(answer(host, renamed), "activity", "personal")).toBeUndefined();
    expect(of(answer(host, renamed), "my-activity", "personal")).toMatchObject({
      state: "loading",
      why: null,
    });
    panelBodies.note("my-activity", { version: VERSION, state: "drawn" });
    expect(of(answer(host, renamed), "my-activity", "personal")).toMatchObject({
      state: "drawn",
      rail: "left",
    });
  });

  // docs/runbooks.md, "Panels": a panel that holds an id a runbook's panel
  // also takes keeps it, and the runbook's is listed refused beside it.
  for (const source of ["yours", "installed"] as const) {
    it(`names a runbook's panel the core refused for a taken id beside the ${source} panel that keeps it`, () => {
      const host = new PluginHost({ reads: new Set(READ_NAMES) });
      plugins = new PersonalPlugins(host, () => {});
      const refusal = {
        id: "desk-reading",
        runbook: "desk",
        by: "Reading desk",
        why: "another panel has that id",
      };
      const snapshot: PersonalSnapshot = {
        extensions: [view({ id: "desk-reading", source })],
        refused: [refusal],
      };
      plugins.apply(snapshot);
      const mounts = answer(host, snapshot);
      const kind = source === "yours" ? "personal" : "installed";
      const kept = mounts.filter(
        (mount) => mount.id === "desk-reading" && mount.kind === kind && !mount.runbook,
      );
      expect(kept).toHaveLength(1);
      expect(kept[0]?.state).not.toBe("refused");
      expect(
        mounts.filter((mount) => mount.id === "desk-reading" && mount.runbook === "desk"),
      ).toEqual([
        {
          id: "desk-reading",
          kind: "installed",
          version: null,
          state: "refused",
          rail: null,
          why: "Reading desk's panel: another panel has that id",
          runbook: "desk",
        },
      ]);
    });
  }

  it("keeps every other panel's row and the slot in a full answer, leaving out the runbook panels past its room", () => {
    const host = new PluginHost({ reads: new Set(READ_NAMES) });
    builtin = registerBuiltinPlugin(host);
    plugins = new PersonalPlugins(host, () => {});
    const snapshot: PersonalSnapshot = {
      extensions: [view({ id: "desk-reading" })],
      refused: Array.from({ length: PANEL_MOUNTS_MAX }, (_, index) => ({
        id: `desk-${index}`,
        runbook: "desk",
        by: "Reading desk",
        why: "another panel has that id",
      })),
    };
    plugins.apply(snapshot);
    const mounts = answer(host, snapshot);
    // The answer still parses, so the window's whole answer is sent.
    expect(panelMountsSchema.safeParse({ panels: mounts }).success).toBe(true);
    expect(mounts).toHaveLength(PANEL_MOUNTS_MAX);
    const others = mounts.filter((mount) => !mount.runbook);
    expect(others.map((mount) => mount.id)).toEqual(
      expect.arrayContaining(["activity", "desk-reading", "create-panel"]),
    );
    expect(mounts.filter((mount) => mount.runbook)).toHaveLength(PANEL_MOUNTS_MAX - others.length);
  });

  it("names a runbook's panel the core would not serve refused, with the core's reason", () => {
    const host = new PluginHost({ reads: new Set(READ_NAMES) });
    plugins = new PersonalPlugins(host, () => {});
    // The reason the core's check gives a runbook panel that ships server code, passed through as it is.
    const why =
      "it ships server code (server.ts), and a panel inside a runbook may not run code of its own in the app.";
    const snapshot: PersonalSnapshot = {
      extensions: [
        view({
          id: "desk-coded",
          source: "installed",
          runbook: "desk",
          by: "Reading desk",
          frame: null,
          error: { stage: "server", message: why },
        }),
      ],
    };
    plugins.apply(snapshot);
    expect(of(answer(host, snapshot), "desk-coded", "installed")).toMatchObject({
      state: "refused",
      why,
    });
  });

  it("names a panel the rail folded or gathered by where it went, even before its frame drew", () => {
    // INF-711 and INF-2205 piece C: a panel's frame out of sight may not draw
    // until it is shown again, so its unseen body never reads as loading
    // (rail-overflow.spec.ts heard "loading" for a folded clock).
    const host = new PluginHost({ reads: new Set(READ_NAMES) });
    plugins = new PersonalPlugins(host, () => {});
    const snapshot: PersonalSnapshot = {
      extensions: [view({ id: "near" }), view({ id: "far" }), view({ id: "shown" })],
    };
    plugins.apply(snapshot);
    railFolds.note("left", { folded: new Set(["near"]), hidden: new Set(["far"]) });
    const mounts = answer(host, snapshot);
    expect(of(mounts, "near")).toMatchObject({ state: "folded", why: null });
    expect(of(mounts, "far")).toMatchObject({ state: "gathered", why: null });
    expect(of(mounts, "shown")).toMatchObject({ state: "loading", why: null });
    // A body that stopped says so wherever it sits.
    panelBodies.note("near", { version: VERSION, state: "stopped", why: "boom" });
    expect(of(answer(host, snapshot), "near")).toMatchObject({ state: "stopped", why: "boom" });
  });

  it("says why a registered panel has nothing on its rail, a body stopped, and the layout's hidden and collapsed", () => {
    const host = new PluginHost();
    plugins = new PersonalPlugins(host, () => {});
    const snapshot: PersonalSnapshot = {
      extensions: [
        view({ id: "empty", present: false, placement: { x: "right", y: "top" } }),
        view({
          id: "broken",
          present: false,
          frame: null,
          error: { stage: "panel", message: "broken/panel.tsx: Unexpected token" },
          placement: { x: "right", y: "top" },
        }),
        view({ id: "decides", ownPresence: true, placement: { x: "right", y: "bottom" } }),
        view({ id: "thrown" }),
        view({ id: "folded" }),
        view({ id: "tucked" }),
      ],
    };
    plugins.apply(snapshot);
    panelBodies.note("thrown", { version: VERSION, state: "stopped", why: "TypeError: x is null" });
    panelBodies.note("folded", { version: VERSION, state: "drawn" });
    const mounts = answer(host, snapshot, {
      ...DEFAULT_LAYOUT,
      hiddenPanels: { tucked: true },
    });
    expect(of(mounts, "empty")).toMatchObject({ state: "off", rail: "right" });
    expect(of(mounts, "empty")?.why).toContain("its presence rule finds nothing to show");
    expect(of(mounts, "broken")).toMatchObject({
      state: "off",
      version: null,
      why: "broken/panel.tsx: Unexpected token",
    });
    expect(of(mounts, "decides")).toMatchObject({
      state: "off",
      why: "its own code has not put it on its rail yet",
    });
    expect(of(mounts, "thrown")).toMatchObject({ state: "stopped", why: "TypeError: x is null" });
    expect(of(mounts, "folded")).toMatchObject({ state: "collapsed", why: null });
    expect(of(mounts, "tucked")).toMatchObject({ state: "hidden", why: null });
    expect(of(mounts, "create-panel", "app")).toMatchObject({
      state: "off",
      rail: "left",
      why: "it shows once their third task has finished",
    });
  });

  // INF-12223: a panel set to other projects is off while the window's
  // project focus is on one it leaves out, and the answer says why.
  it("says a panel set to other projects is off under the project focus, naming the projects", () => {
    const host = new PluginHost();
    plugins = new PersonalPlugins(host, () => {});
    const snapshot: PersonalSnapshot = { extensions: [view({ id: "site-traffic" })] };
    plugins.apply(snapshot);
    const layout = { ...DEFAULT_LAYOUT, panelProjects: { "site-traffic": ["proj-site"] } };
    const projectNames = new Map([
      ["proj-site", "website"],
      ["proj-api", "acme-api"],
    ]);
    const off = of(
      answer(host, snapshot, layout, { focus: "proj-api", projectNames }),
      "site-traffic",
    );
    expect(off?.state).toBe("off");
    expect(off?.why).toContain("focused on acme-api");
    expect(off?.why).toContain("show only in website");
    for (const focus of ["proj-site", null])
      expect(
        of(answer(host, snapshot, layout, { focus, projectNames }), "site-traffic")?.state,
      ).not.toBe("off");
  });

  it("names the panels a short rail folded for room or gathered into More, as the rail measured them, apart from drawn ones", async () => {
    // INF-711: the report reads the rail's own ladder (railFolds, written by
    // Rail.tsx's measure), never a second room calculation. Five clocks on
    // the left rail, as tests/e2e/rail-overflow.spec.ts docks them, the
    // farthest top one collapsed by the captain.
    const host = new PluginHost();
    plugins = new PersonalPlugins(host, () => {});
    const ids = ["clock-0", "clock-1", "clock-2", "clock-3", "clock-4"];
    const collapsed = "clock-3";
    const snapshot: PersonalSnapshot = {
      extensions: ids.map((id, order) =>
        view({ id, order, placement: { x: "left", y: id === "clock-4" ? "bottom" : "top" } }),
      ),
    };
    plugins.apply(snapshot);
    for (const id of ids) panelBodies.note(id, { version: VERSION, state: "drawn" });
    railStore.toggleCollapsed(collapsed);
    // The rail's readings: a 40 px header (INF-609's measure), the design
    // skill's four-row body minimum (tokens/rails.css), a 12 px gap.
    const readings: RailRoomPanel[] = ids.map((id) => ({
      id,
      end: id === "clock-4" ? "bottom" : "top",
      header: 40,
      body: 124,
      collapsed: id === collapsed,
      pinned: false,
    }));
    const sent: PanelMounts[] = [];
    const stop = startPanelMounts(host, {
      reportMounts: async (mounts) => {
        sent.push(mounts);
      },
    });
    const states = () =>
      Object.fromEntries(
        (sent.at(-1)?.panels ?? [])
          .filter((mount) => ids.includes(mount.id))
          .map((mount) => [mount.id, mount.state]),
      );
    try {
      noteMountSnapshot(snapshot);
      await Promise.resolve();
      railFolds.note("left", railRoom(readings, 400, 12, 40));
      await Promise.resolve();
      // Room for headers but not every body: the middle folds, the rest draw.
      expect(states()).toEqual({
        "clock-0": "folded",
        "clock-1": "folded",
        "clock-2": "folded",
        "clock-3": "collapsed",
        "clock-4": "drawn",
      });
      const short = railRoom(readings, 150, 12, 40);
      railFolds.note("left", short);
      await Promise.resolve();
      // Not even every header: the gathered ones are in More, the captain's
      // collapsed one too, and the folded ones keep their headers.
      expect(short.hidden).toContain(collapsed);
      expect(states()).toEqual(
        Object.fromEntries(ids.map((id) => [id, short.hidden.has(id) ? "gathered" : "folded"])),
      );
      expect(Object.values(states())).toContain("folded");
      // Room comes back: every body draws again, and the collapse stays his.
      railFolds.note("left", railRoom(readings, 1000, 12, 40));
      await Promise.resolve();
      expect(states()).toEqual({
        "clock-0": "drawn",
        "clock-1": "drawn",
        "clock-2": "drawn",
        "clock-3": "collapsed",
        "clock-4": "drawn",
      });
      // The other rail's folds are not this rail's.
      railFolds.note("right", { folded: new Set(["clock-0"]), hidden: new Set(["clock-1"]) });
      await Promise.resolve();
      expect(states()["clock-0"]).toBe("drawn");
      expect(states()["clock-1"]).toBe("drawn");
    } finally {
      stop();
      noteMountSnapshot({ extensions: [] });
    }
  });

  it("says while Settings is open that nothing on the rails is on screen, on the rows its rails hold", async () => {
    // INF-6925's finding 2: Settings draws no rails, so a placed panel the
    // window called drawn had no box to photograph, and the answer said
    // nothing of it.
    const host = new PluginHost();
    plugins = new PersonalPlugins(host, () => {});
    const snapshot: PersonalSnapshot = {
      extensions: [view({ id: "desk-clock" }), view({ id: "hidden-one" })],
    };
    plugins.apply(snapshot);
    panelBodies.note("desk-clock", { version: VERSION, state: "drawn" });
    railStore.hide("hidden-one");
    const sent: PanelMounts[] = [];
    const stop = startPanelMounts(host, {
      reportMounts: async (mounts) => {
        sent.push(mounts);
      },
    });
    const row = (id: string) => sent.at(-1)?.panels.find((mount) => mount.id === id);
    try {
      noteMountSnapshot(snapshot);
      await Promise.resolve();
      expect(row("desk-clock")).toMatchObject({ state: "drawn" });
      expect(row("desk-clock")).not.toHaveProperty("away");
      useShellStore.getState().setView("settings");
      await Promise.resolve();
      expect(row("desk-clock")).toMatchObject({ state: "drawn", away: "settings" });
      // A hidden panel is on no rail, so where the rails are says nothing of it.
      expect(row("hidden-one")).toMatchObject({ state: "hidden" });
      expect(row("hidden-one")).not.toHaveProperty("away");
      expect(panelMountsSchema.safeParse(sent.at(-1)).success).toBe(true);
      useShellStore.getState().setView("home");
      await Promise.resolve();
      expect(row("desk-clock")).not.toHaveProperty("away");
    } finally {
      useShellStore.getState().setView("home");
      stop();
      noteMountSnapshot({ extensions: [] });
    }
  });

  it("sends the answer once per change of it, coalesced", async () => {
    const host = new PluginHost();
    plugins = new PersonalPlugins(host, () => {});
    const sent: PanelMounts[] = [];
    const stop = startPanelMounts(host, {
      reportMounts: async (mounts) => {
        sent.push(mounts);
      },
    });
    try {
      await Promise.resolve();
      const before = sent.length;
      const snapshot: PersonalSnapshot = { extensions: [view({ id: "clock" })] };
      plugins.apply(snapshot);
      noteMountSnapshot(snapshot);
      await Promise.resolve();
      expect(sent.length).toBe(before + 1);
      expect(sent.at(-1)?.panels.find((mount) => mount.id === "clock")?.state).toBe("loading");
      noteMountSnapshot(snapshot);
      await Promise.resolve();
      expect(sent.length).toBe(before + 1);
      panelBodies.note("clock", { version: VERSION, state: "drawn" });
      await Promise.resolve();
      expect(sent.at(-1)?.panels.find((mount) => mount.id === "clock")?.state).toBe("drawn");
    } finally {
      stop();
      noteMountSnapshot({ extensions: [] });
    }
  });
});

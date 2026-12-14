import { describe, expect, it } from "vitest";
import {
  appearanceSchema,
  DEFAULT_LAYOUT,
  effectivePlacement,
  isPanelHidden,
  layoutSchema,
  personalPanelsSchema,
  shellPreferencesSchema,
  UI_SIZES,
} from "./preferences";

describe("the layout record", () => {
  it("parses a Step 0 row with the newer records defaulted", () => {
    expect(layoutSchema.parse({ collapsedPanels: { activity: false } })).toEqual({
      collapsedPanels: { activity: false },
      hiddenPanels: {},
      placements: {},
    });
  });

  it("stays strict about unknown keys and malformed placements", () => {
    expect(layoutSchema.safeParse({ collapsedPanels: {}, pinned: {} }).success).toBe(false);
    expect(
      layoutSchema.safeParse({ collapsedPanels: {}, placements: { now: { x: "left" } } }).success,
    ).toBe(false);
    expect(
      layoutSchema.safeParse({ collapsedPanels: {}, placements: { now: { x: "up", y: "top" } } })
        .success,
    ).toBe(false);
  });

  it("reads hidden and placement as deviations from the panel's own defaults", () => {
    const layout = {
      collapsedPanels: {},
      hiddenPanels: { now: true, activity: false },
      placements: { activity: { x: "right" as const, y: "top" as const } },
    };
    expect(isPanelHidden(layout, "now")).toBe(true);
    expect(isPanelHidden(layout, "activity")).toBe(false);
    expect(isPanelHidden(DEFAULT_LAYOUT, "now")).toBe(false);
    const preferred = { x: "left" as const, y: "bottom" as const };
    expect(effectivePlacement(layout, "activity", preferred)).toEqual({ x: "right", y: "top" });
    expect(effectivePlacement(layout, "now", preferred)).toBe(preferred);
  });

  it("wraps every preference as the one shell.preferences value, panels defaulted on", () => {
    // A value written before Step 5 carries no `panels` row; it parses as
    // on, which is what the app did before the switch existed.
    expect(
      shellPreferencesSchema.parse({
        appearance: { theme: "light" },
        layout: { collapsedPanels: {} },
      }),
    ).toEqual({
      appearance: { theme: "light" },
      layout: { collapsedPanels: {}, hiddenPanels: {}, placements: {} },
      panels: { enabled: true, offReason: null },
    });
    expect(
      shellPreferencesSchema.parse({
        appearance: { theme: "dark" },
        layout: { collapsedPanels: {} },
        panels: { enabled: false, offReason: "safe-mode" },
      }).panels,
    ).toEqual({ enabled: false, offReason: "safe-mode" });
    expect(personalPanelsSchema.safeParse({ enabled: false, offReason: "whatever" }).success).toBe(
      false,
    );
  });
});

describe("whole-window sizes", () => {
  // #430 asked for 80% and 90% below 100%; the approved plan picked both.
  it("accepts older records and only the six offered sizes, smallest first", () => {
    expect(UI_SIZES).toEqual([80, 90, 100, 110, 125, 150]);
    expect(appearanceSchema.parse({ theme: "dark" })).toEqual({ theme: "dark" });
    for (const size of UI_SIZES)
      expect(appearanceSchema.parse({ theme: "light", size }).size).toBe(size);
    for (const size of [0, 70, 75, 95, 120, 200, "125"])
      expect(appearanceSchema.safeParse({ theme: "dark", size }).success).toBe(false);
  });
});

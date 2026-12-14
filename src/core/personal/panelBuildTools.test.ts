import { OWN_WINDOW_WORDS } from "@shared/ownWindow";
import type { PersonalSnapshot } from "@shared/personal/manifest";
import type { PanelMount } from "@shared/personal/mounts";
import { describe, expect, it } from "vitest";
import type { HostPanelCapture } from "../host";
import { renderCaptureText } from "../pi/panelTools";
import { PanelBuildTools } from "./panelBuildTools";
import { PanelMountsHolder } from "./panelMounts";

type View = PersonalSnapshot["extensions"][number];

// Outside issue #654: a panel the window said was drawn on its rail came back
// from capture_panel as "not on screen: drawn on the left rail" when the
// capture had found no window at all, as beside a command with its window's
// program out of reach. The crewmate is told what the capture found.
describe("capture_panel's words when the capture finds no picture", () => {
  const view = {
    id: "tokyo-clock",
    source: "personal",
    title: "Tokyo clock",
    present: true,
    error: null,
  } as unknown as View;
  const drawnLeft: PanelMount = {
    id: "tokyo-clock",
    kind: "personal",
    version: "v1",
    state: "drawn",
    rail: "left",
    why: null,
  };

  function tools(capturePanel: HostPanelCapture["capturePanel"], building: "draft" | "docked") {
    const mounts = new PanelMountsHolder();
    mounts.note({ panels: [drawnLeft] });
    return new PanelBuildTools({
      options: { workspaceDir: "/nowhere", capture: { capturePanel }, mounts },
      enabled: () => true,
      refresh: async () => {},
      touched: async () => [],
      snapshot: () =>
        ({
          extensions: building === "docked" ? [view] : [],
          drafts: building === "draft" ? [view] : [],
        }) as unknown as PersonalSnapshot,
      verdictOf: () => undefined,
      isLoaded: () => true,
      railVersionOf: () => "v1",
      titleOf: () => "Tokyo clock",
      placeIndex: () => "",
      hold: () => {},
    });
  }

  const noWindow =
    '"tokyo-clock" could not be photographed: the capture found no Infinitary window open on this computer, and only an open window draws the panels; capture again once the captain\'s window is open';

  it("says no window was found for a docked panel the window said was drawn", async () => {
    const result = await tools(async () => "no-window", "docked").capture("tokyo-clock", "t-1");
    expect(result).toEqual({ ok: false, id: "tokyo-clock", reason: noWindow });
  });

  it("says no window was found for a draft, never that it is not drawn yet", async () => {
    const result = await tools(async () => "no-window", "draft").capture("tokyo-clock", "t-1");
    expect(result).toEqual({ ok: false, id: "tokyo-clock", reason: noWindow });
  });

  it("says a panel the window last called drawn was not found there, never that it is not on screen", async () => {
    const result = await tools(async () => null, "docked").capture("tokyo-clock", "t-1");
    expect(result).toEqual({
      ok: false,
      id: "tokyo-clock",
      reason:
        '"tokyo-clock" was not found in the window, though the window last said it is drawn on the left rail; capture again in a moment',
    });
  });

  it("passes on why the window could not take the picture, its words ended once", async () => {
    // INF-12575 read the crewmate's line end "Open it, then try again.." (outside issue #1111).
    const result = await tools(async () => {
      throw new Error(OWN_WINDOW_WORDS.windowLeft);
    }, "docked").capture("tokyo-clock", "t-1");
    expect(result).toEqual({
      ok: false,
      id: "tokyo-clock",
      reason:
        '"tokyo-clock" could not be photographed: Infinitary\'s window on this computer closed before it answered. Open it, then try again',
    });
    expect(renderCaptureText(result)).toBe(
      'Could not capture "tokyo-clock": "tokyo-clock" could not be photographed: Infinitary\'s window on this computer closed before it answered. Open it, then try again.',
    );
  });
});

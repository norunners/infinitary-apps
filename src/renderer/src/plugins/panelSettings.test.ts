import * as m from "@shared/i18n/messages.generated";
import type { ThisMac } from "@shared/thisMac";
import { describe, expect, it, vi } from "vitest";
import { changesOffWords } from "../devices/viewWords";
import type { SettingChanger } from "./panelSettingChange";
import { changeFrom, panelSettings, viewPanelChanges } from "./panelSettings";

/**
 * Intent: the approved plan's "PanelProps.settings.change gated like task
 * moves", with the captain's later choice to rely on focus as task moves do
 * (docs/ui-plugins.md, "Changing settings"): a change counts only while the
 * captain's own click or key is in the panel's page.
 */

describe("settings.change", () => {
  it("changes a setting only while the captain's click or key is in the panel", async () => {
    const change = vi.fn<SettingChanger>(async () => ({ ok: true }));
    const away = panelSettings({ id: "look-away" }, async () => false, change);
    await expect(away.change("theme", { theme: "light" })).resolves.toEqual({
      ok: false,
      text: m.panelChangeNotAsked(),
    });
    expect(change).not.toHaveBeenCalled();
    const here = panelSettings({ id: "look-here" }, async () => true, change);
    await expect(here.change("theme", { theme: "light" })).resolves.toEqual({ ok: true });
    expect(change).toHaveBeenCalledWith("look-here", "theme", { theme: "light" });
  });

  it("answers the core's refusal in its words, and refuses a name that is not a setting's", async () => {
    const refusal = m.panelChangeNotGranted({ setting: "crew-model-names" });
    const settings = panelSettings(
      { id: "look-refused" },
      async () => true,
      async () => ({
        ok: false,
        text: refusal,
      }),
    );
    await expect(settings.change("theme", { theme: "dark" })).resolves.toEqual({
      ok: false,
      text: refusal,
    });
    await expect(settings.change("Theme!" as never, {})).rejects.toThrow("settings.change: action");
  });
});

// Intent: the captain asked why the Batches panel on another device shows no
// Start or Pause; the approved plan's part 1 gives a window of another
// computer the panel's granted settings once the first mate's computer takes
// the change from a view, and keeps it as today against an older one.
describe("the settings a panel may change in this window", () => {
  const granted = ["project-batch-control", "theme", "start-at-login"];
  const studio = (more: Partial<Extract<ThisMac, { role: "view" }>> = {}): ThisMac => ({
    role: "view",
    name: "MacBook Pro",
    address: "192.168.1.30",
    joinedAt: 0,
    contact: "in-reach",
    readOnly: null,
    heardAt: null,
    caughtUp: 1,
    ...more,
  });

  it("is the whole grant in the first mate's computer's own window", () => {
    expect(viewPanelChanges(null, granted)).toEqual(granted);
  });

  it("is none in another computer's window against an older first mate, or while it may only read", () => {
    expect(viewPanelChanges(studio(), granted)).toEqual([]);
    expect(
      viewPanelChanges(studio({ panelSettings: true, readOnly: "older-there" }), granted),
    ).toEqual([]);
  });

  // The captain's answer to the review's question on a connection drop: keep the
  // buttons through a drop, and a press then says to wait.
  it("stays through a connection drop, and a press meanwhile says to wait and sends nothing", async () => {
    const lost = studio({ panelSettings: true, contact: "lost" });
    expect(viewPanelChanges(lost, granted)).toEqual(["project-batch-control", "theme"]);
    const send = vi.fn<SettingChanger>(async () => ({ ok: true }));
    await expect(
      changeFrom(lost, send, "batches", "project-batch-control", { pause: true }),
    ).resolves.toEqual({
      ok: false,
      text: changesOffWords(lost as Extract<ThisMac, { role: "view" }>),
    });
    expect(send).not.toHaveBeenCalled();
    const back = studio({ panelSettings: true });
    await expect(
      changeFrom(back, send, "batches", "project-batch-control", { pause: true }),
    ).resolves.toEqual({ ok: true });
    expect(send).toHaveBeenCalledWith("batches", "project-batch-control", { pause: true });
  });

  it("leaves out what stays with the first mate's computer once it takes the change", () => {
    expect(viewPanelChanges(studio({ panelSettings: true }), granted)).toEqual([
      "project-batch-control",
      "theme",
    ]);
  });
});

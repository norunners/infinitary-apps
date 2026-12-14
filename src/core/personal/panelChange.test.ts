import type { OwnStyle } from "@shared/ambientOwn";
import { englishOf, said } from "@shared/i18n/said";
import type { OwnList } from "@shared/ownList";
import { describe, expect, it } from "vitest";
import type { CoreDispatch } from "../dispatcher";
import { panelChange } from "./panelChange";

// Intent: docs/ui-plugins.md, "Changing settings": a panel's change never
// deletes anything of the captain's. Your own ambient styles are a line that
// saves and removes, so a panel granted it saves a style and never removes one.

/** "Like Cold sleep, but warmer": the shortest style INF-5541's plan wrote. */
const warm: OwnStyle = {
  name: "Warm sleep",
  words: "Like Cold sleep, but warmer and a little faster, in a major key, with no heartbeat",
  like: "cold-sleep",
  bpm: 60,
  key: "G",
  scale: "lydian",
  mix: { kick: -60 },
};
const saved: OwnList = { styles: [{ ...warm, id: "own-warm-sleep" }], themes: [] };

/** The core's dispatch as a panel's change reaches it: the list read, every write kept. */
function core() {
  const writes: unknown[][] = [];
  const dispatch = (async (channel: string, args: unknown) => {
    if (channel === "inf:settings:own-list:get") return saved;
    if (channel === "inf:integrations:list") return { integrations: [] };
    writes.push([channel, args]);
    return undefined;
  }) as CoreDispatch;
  return { dispatch, writes };
}

describe("a panel's change of your own ambient styles", () => {
  it("saves a style and never removes one", async () => {
    const { dispatch, writes } = core();
    const grant = () => "Look";
    expect(
      await panelChange(dispatch, grant, "look", "ambient-own-style", { remove: "Warm sleep" }),
    ).toEqual({ ok: false, text: englishOf(said("panelChangeNoDelete")) });
    expect(writes).toEqual([]);

    const slower = { ...warm, bpm: 52 };
    expect(
      await panelChange(dispatch, grant, "look", "ambient-own-style", { save: slower }),
    ).toEqual({ ok: true });
    expect(writes).toEqual([
      [
        "inf:settings:own-list:set",
        [{ styles: [{ ...slower, id: "own-warm-sleep" }], themes: [] }],
      ],
    ]);
  });
});

// The accepted edit has two entry points; the panel settings grant does not let it start a program.
it("lets a panel pause a local integration but not replace its command", async () => {
  const { dispatch, writes } = core();
  const grant = () => "Studio notes";
  const id = "studio-notes";
  expect(
    await panelChange(dispatch, grant, "notes", "integration-settings", {
      id,
      changes: { runs: "notes-mcp --book studio" },
    }),
  ).toEqual({
    ok: false,
    text: englishOf(said("panelChangeNotGranted", { setting: "integration-settings" })),
  });
  expect(writes).toEqual([]);
  expect(
    await panelChange(dispatch, grant, "notes", "integration-settings", {
      id,
      changes: { paused: true },
    }),
  ).toEqual({ ok: true });
  expect(writes).toEqual([["inf:integrations:configure", [id, { paused: true }]]]);
});

// Intent: the captain asked why the Batches panel on another device shows no
// Start or Pause, and answered that a window's own setting pressed in another
// computer's window changes that computer's own look (docs/ui-plugins.md,
// "Changing settings").
describe("a panel's change pressed in another computer's window", () => {
  const studio = { view: "studio", viewChanges: ["panel-settings-from-a-view"] };
  const windowOf = async (view: string) =>
    view === "studio" ? { deviceId: "studio", name: "Studio" } : null;
  const asked = () => {
    const calls: [string, unknown, unknown][] = [];
    const dispatch = (async (channel: string, args: unknown, actor: unknown) => {
      calls.push([channel, args, actor]);
      if (channel === "inf:settings:appearance:get") return { theme: "dark" };
      if (channel === "inf:repos:list") return [];
      return undefined;
    }) as CoreDispatch;
    return { dispatch, calls };
  };

  it("pauses the first mate's batches as the captain, naming the computer that asked", async () => {
    const { dispatch, calls } = asked();
    expect(
      await panelChange(
        dispatch,
        () => "Batches",
        "batches-panel",
        "project-batch-control",
        { repoId: "repo-meterlab", control: "pause" },
        studio,
        windowOf,
      ),
    ).toEqual({ ok: true });
    expect(calls.at(-1)).toEqual([
      "inf:repos:batch-control",
      ["repo-meterlab", { control: "pause" }],
      { kind: "captain", panel: "Batches", ...studio },
    ]);
  });

  it("asks that computer's window to change its own theme, read there first", async () => {
    const { dispatch, calls } = asked();
    expect(
      await panelChange(
        dispatch,
        () => "Look",
        "look",
        "theme",
        { theme: "light" },
        studio,
        windowOf,
      ),
    ).toEqual({ ok: true });
    const window = { deviceId: "studio", name: "Studio", action: "theme" };
    expect(calls[0]).toEqual([
      "inf:settings:appearance:get",
      [],
      { kind: "captain", panel: "Look", ...studio, window },
    ]);
    const [channel, , actor] = calls.at(-1) ?? [];
    expect(channel).toBe("inf:settings:appearance:set");
    expect(actor).toMatchObject({ window: { ...window, read: { theme: "dark" } } });
  });

  it("refuses a window's own setting pressed on a phone, and one that stays with the first mate's computer", async () => {
    const { dispatch, calls } = asked();
    expect(
      await panelChange(
        dispatch,
        () => "Look",
        "look",
        "theme",
        { theme: "light" },
        { view: "phone" },
        windowOf,
      ),
    ).toEqual({
      ok: false,
      text: englishOf(
        said("panelChangeOwnWindow", { setting: englishOf(said("panelChangeTheme")) }),
      ),
    });
    expect(
      await panelChange(
        dispatch,
        () => "Look",
        "look",
        "start-at-login",
        { on: true },
        studio,
        windowOf,
      ),
    ).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
  });
});

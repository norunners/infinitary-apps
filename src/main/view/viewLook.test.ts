import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { JoinedHome } from "@core/devices/joinedHome";
import { DEFAULT_AMBIENT_STYLE } from "@shared/ambientStyles";
import { NO_OWN_LIST, type OwnList } from "@shared/ownList";
import { DEFAULT_SHELL_PREFERENCES, type ShellPreferences } from "@shared/preferences";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { answerOwnLook } from "./viewBackend";
import { ViewLook } from "./viewLook";

/** A look kept on this Mac at size 110, whose next write fails: `appearance.json` is a folder now. */
function obstructed(): { look: ViewLook; told: ShellPreferences[] } {
  const dir = scratchDir("view-look-");
  const told: ShellPreferences[] = [];
  const look = new ViewLook(new JoinedHome(dir), (value) => told.push(value));
  const { appearance } = DEFAULT_SHELL_PREFERENCES;
  answerOwnLook(look, "inf:settings:appearance:set", [{ ...appearance, size: 110 }]);
  expect(new ViewLook(new JoinedHome(dir), () => {}).get().appearance.size).toBe(110);
  rmSync(join(dir, "appearance.json"));
  mkdirSync(join(dir, "appearance.json"));
  told.length = 0;
  return { look, told };
}

// INF-8433: the controlling window kept and showed a size its local write never saved, so
// Settings could not show its refusal and the saved look again.
it("refuses the controlling window's appearance save when this Mac cannot write it", () => {
  const { look, told } = obstructed();
  const tried = { ...look.get().appearance, size: 125 as const };
  expect(() => answerOwnLook(look, "inf:settings:appearance:set", [tried])).toThrow();
  expect(look.get().appearance.size).toBe(110);
  expect(told).toEqual([]);
});

it("refuses the controlling window's layout save when this Mac cannot write it", () => {
  const { look, told } = obstructed();
  const was = look.get().layout;
  const tried = { ...was, focusedProjectId: "project-1" };
  expect(() => answerOwnLook(look, "inf:settings:layout:set", [tried])).toThrow();
  expect(look.get().layout).toEqual(was);
  expect(told).toEqual([]);
});

// The beside window's look is kept by the first mate it follows; this Mac's copy only keeps
// drawing with it, so a failed copy stays quiet (docs/run.md, "The window opened beside it").
it("still follows the first mate's kept appearance when this Mac cannot copy it", () => {
  const { look, told } = obstructed();
  const kept = { ...look.get().appearance, size: 125 as const };
  expect(look.followAppearance(kept)).toEqual(kept);
  expect(look.get().appearance.size).toBe(125);
  expect(told.at(-1)?.appearance.size).toBe(125);
});

const HARBOUR = {
  id: "own-harbour",
  name: "Harbour",
  colors: {
    background: "#0b3a44",
    text: "#eef6f7",
    accent: "#3fd0c9",
    hot: "#ffd23d",
    danger: "#ff5a4d",
    captain: "#c79bff",
  },
};
const RAIN = {
  id: "own-rain",
  name: "Rain",
  words: "Lo-fi beats with soft rain",
  like: "deep-drift" as const,
  bpm: 72,
};
const listed = (has: boolean): OwnList =>
  has ? { styles: [RAIN], themes: [HARBOUR] } : NO_OWN_LIST;

type Mate = "studio" | "pro";
type Step = { kind: "show" | "toggle"; mate: Mate } | { kind: "wear" | "base" | "save" };
const STEPS: readonly Step[] = [
  { kind: "show", mate: "studio" },
  { kind: "show", mate: "pro" },
  { kind: "toggle", mate: "studio" },
  { kind: "toggle", mate: "pro" },
  { kind: "wear" },
  { kind: "base" },
  { kind: "save" },
];
const said = (step: Step) => ("mate" in step ? `${step.kind} ${step.mate}` : step.kind);

/**
 * The rule as the person meets it, apart from the code: what they wear
 * changes when they pick, or when a first mate whose list held it, as this
 * computer last heard that list, is heard without it.
 */
type Model = {
  lists: Record<Mate, boolean>;
  heard: Record<Mate, boolean>;
  shown: Mate;
  wearing: boolean;
};
function hearModel(model: Model, mate: Mate): void {
  if (model.wearing && model.heard[mate] && !model.lists[mate]) model.wearing = false;
  model.heard[mate] = model.lists[mate];
}
function stepModel(model: Model, step: Step): void {
  if (step.kind === "show") {
    model.shown = step.mate;
    hearModel(model, step.mate);
  } else if (step.kind === "toggle") {
    model.lists[step.mate] = !model.lists[step.mate];
    if (model.shown === step.mate) hearModel(model, step.mate);
  } else if (step.kind === "wear") {
    if (model.heard[model.shown]) model.wearing = true;
  } else if (step.kind === "base") model.wearing = false;
}

/**
 * One computer with no first mate of its own that keeps two, Studio in the
 * top folder beside the look and MacBook Pro under `kept/`, as `ViewBackend`
 * opens a look for each: Studio joined first with its list, then MacBook Pro,
 * whose join adds what this computer then showed, and the window shows it.
 */
function twoFirstMates(studio: boolean, pro: boolean) {
  const top = scratchDir("view-look-mates-");
  const folders: Record<Mate, JoinedHome> = {
    studio: new JoinedHome(top),
    pro: new JoinedHome(join(top, "kept", "pro")),
  };
  const open = (mate: Mate) =>
    new ViewLook(
      new JoinedHome(top),
      () => {},
      () => true,
      folders[mate],
    );
  const lists = { studio, pro: pro || studio };
  const first = open("studio");
  first.seed({
    appearance: DEFAULT_SHELL_PREFERENCES.appearance,
    layout: DEFAULT_SHELL_PREFERENCES.layout,
  });
  first.joinedList(listed(lists.studio), { styles: {}, themes: {} });
  let shown = open("pro");
  shown.joinedList(listed(lists.pro), { styles: {}, themes: {} });
  const model: Model = { lists: { ...lists }, heard: { ...lists }, shown: "pro", wearing: false };
  const step = (taken: Step) => {
    if (taken.kind === "show") {
      shown = open(taken.mate);
      shown.keepList(listed(lists[taken.mate]));
    } else if (taken.kind === "toggle") {
      lists[taken.mate] = !lists[taken.mate];
      if (model.shown === taken.mate) shown.keepList(listed(lists[taken.mate]));
    } else {
      const now = shown.get().appearance;
      // Settings offers only what the window lists, and saves the whole look it was served.
      if (taken.kind === "wear" && now.ownColorThemes?.some((theme) => theme.id === HARBOUR.id))
        shown.setAppearance({ ...now, colorTheme: HARBOUR.id, ambientStyle: RAIN.id });
      if (taken.kind === "base") {
        const { colorTheme: _worn, ...rest } = now;
        shown.setAppearance({ ...rest, ambientStyle: DEFAULT_AMBIENT_STYLE });
      }
      if (taken.kind === "save")
        shown.setAppearance({ ...now, size: now.size === 110 ? 125 : 110 });
    }
    stepModel(model, taken);
  };
  return { step, model, look: () => shown.get().appearance, again: () => open(model.shown) };
}

const stateOf = (model: Model) =>
  JSON.stringify([model.lists, model.heard, model.shown, model.wearing]);

// INF-9845, from review INF-9815's S3: a switch dropped the worn own theme and played own style.
// Every state the model can reach from each start the two joins can leave, and every step from
// each, run on the real look and its saved files by the shortest steps that reach that state.
it("changes what this computer wears and plays only on the person's pick, or when a first mate whose list held it is heard without it", () => {
  const starts = [
    [false, false],
    [false, true],
    [true, true],
  ] as const;
  const seen = new Set<string>();
  const queue: { start: (typeof starts)[number]; steps: Step[] }[] = [];
  for (const start of starts) {
    const run = twoFirstMates(start[0], start[1]);
    if (!seen.has(stateOf(run.model))) queue.push({ start, steps: [] });
    seen.add(stateOf(run.model));
  }
  let runs = 0;
  for (let next = queue.shift(); next; next = queue.shift()) {
    for (const last of STEPS) {
      const steps = [...next.steps, last];
      const [studio, pro] = next.start;
      const run = twoFirstMates(studio, pro);
      for (const [index, taken] of steps.entries()) {
        run.step(taken);
        const look = run.look();
        const at = `from studio ${studio}, pro ${pro} after ${steps
          .slice(0, index + 1)
          .map(said)
          .join(", ")}`;
        expect(look.colorTheme === HARBOUR.id, `wears, ${at}`).toBe(run.model.wearing);
        expect(look.ambientStyle === RAIN.id, `plays, ${at}`).toBe(run.model.wearing);
        // Settings lists the shown first mate's own list, as last heard.
        expect(look.ownColorThemes?.map((theme) => theme.id) ?? [], `lists, ${at}`).toEqual(
          run.model.heard[run.model.shown] ? [HARBOUR.id] : [],
        );
      }
      // The next start reads the same from what was saved.
      expect(run.again().get().appearance.colorTheme === HARBOUR.id).toBe(run.model.wearing);
      runs += 1;
      if (seen.has(stateOf(run.model))) continue;
      seen.add(stateOf(run.model));
      queue.push({ start: next.start, steps });
    }
  }
  // Shown, each list and the other's copy, and wearing make 32; it never wears what neither
  // copy holds, which takes 4 away.
  expect(seen.size).toBe(28);
  expect(runs).toBe(28 * STEPS.length);
});

import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { CardStack, type CardStageView } from "../../src/renderer/src/design/cards/CardStack";

/**
 * The view switch beside the pager stays quiet (the captain: "it's too
 * prominent and standing out. i want it to be quiet and not trying to catch
 * attention"), and INF-10906's approved answers: the hairline track, and the
 * views you are not on shown only under the pointer or the keyboard, one
 * gray icon at rest. Nothing in it draws in the accent, which the row keeps
 * for a new card.
 *
 * Layer: the stack's pager alone in a page, under tokens with distinct
 * values so each computed color names the token it came from.
 */

const TOKENS = {
  "--fg-1": "rgb(10, 20, 30)",
  "--fg-3": "rgb(120, 130, 140)",
  "--bg-3": "rgb(200, 210, 220)",
  "--line-1": "rgb(60, 70, 80)",
  "--accent": "rgb(0, 200, 255)",
  "--accent-dim": "rgb(0, 100, 128)",
  "--dur-fast": "0s",
};
const TRANSPARENT = "rgba(0, 0, 0, 0)";
const VIEWS: CardStageView[] = ["list", "stack", "conversation"];

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  root?.unmount();
  host?.remove();
});

function mount(current: CardStageView, onScreen?: CardStageView[]) {
  host = document.createElement("div");
  for (const [name, value] of Object.entries(TOKENS)) host.style.setProperty(name, value);
  host.style.padding = "40px 200px";
  document.body.append(host);
  root = createRoot(host);
  const views = VIEWS.map((view) => ({ view, onPress: () => {} }));
  flushSync(() =>
    root?.render(
      <CardStack count={3} index={0} viewSwitch={{ current, views, onScreen }}>
        <div style={{ height: 40 }} />
      </CardStack>,
    ),
  );
}

const group = () => document.querySelector<HTMLElement>('[data-card-view-switch] [role="group"]')!;
const segment = (view: CardStageView) =>
  document.querySelector<HTMLElement>(`[data-card-view="${view}"]`)!;
const button = (view: CardStageView) => segment(view).querySelector("button")!;
/** What a person sees of a segment: whether it shows, its icon's color and its button's ground. */
const look = (view: CardStageView) => ({
  shown: getComputedStyle(segment(view)).opacity === "1",
  color: getComputedStyle(button(view)).color,
  ground: getComputedStyle(button(view)).backgroundColor,
});
const track = () => getComputedStyle(group()).borderTopColor;

/** Every color the switch draws, for the check that none is the accent. */
function colorsDrawn(): string[] {
  return [group(), ...group().querySelectorAll("*")].flatMap((element) => {
    const style = getComputedStyle(element);
    return [style.color, style.backgroundColor, style.borderTopColor, style.boxShadow];
  });
}
const accentFree = () =>
  colorsDrawn().filter((color) =>
    [TOKENS["--accent"], TOKENS["--accent-dim"]].some((accent) => color.includes(accent)),
  );

test("at rest the switch shows only the view on screen, gray, with no track; the others keep their room", () => {
  mount("stack");
  expect(look("stack")).toEqual({ shown: true, color: TOKENS["--fg-3"], ground: TRANSPARENT });
  expect(look("list").shown).toBe(false);
  expect(look("conversation").shown).toBe(false);
  expect(track()).toBe(TRANSPARENT);
  expect(accentFree()).toEqual([]);
  for (const view of VIEWS) {
    expect(button(view).getBoundingClientRect().width, `${view}'s room`).toBe(24);
    expect(button(view).querySelector("svg")!.getBoundingClientRect().width, `${view}'s icon`).toBe(
      16,
    );
  }
});

test("the pointer over the switch brings in every view, the track, and the view on screen bright on a gray circle", async () => {
  mount("stack");
  await userEvent.hover(group());
  expect(look("stack")).toEqual({ shown: true, color: TOKENS["--fg-1"], ground: TOKENS["--bg-3"] });
  expect(look("list")).toMatchObject({ shown: true, color: TOKENS["--fg-3"] });
  expect(look("conversation")).toMatchObject({ shown: true, color: TOKENS["--fg-3"] });
  expect(track()).toBe(TOKENS["--line-1"]);
  expect(accentFree()).toEqual([]);

  await userEvent.unhover(group());
  expect(look("list").shown).toBe(false);
  expect(look("stack")).toEqual({ shown: true, color: TOKENS["--fg-3"], ground: TRANSPARENT });
  expect(track()).toBe(TRANSPARENT);
});

test("the keyboard in the switch brings in every view; a press with the pointer does not keep it open", async () => {
  mount("list");
  await userEvent.tab();
  expect(document.activeElement?.closest("[data-card-view]")?.getAttribute("data-card-view")).toBe(
    "list",
  );
  expect(look("conversation").shown).toBe(true);
  expect(track()).toBe(TOKENS["--line-1"]);
  await userEvent.tab();
  expect(look("conversation").shown).toBe(true);
  await userEvent.tab();
  await userEvent.tab();
  expect(look("conversation").shown).toBe(false);

  await userEvent.click(button("list"));
  await userEvent.unhover(group());
  expect(document.activeElement).toBe(button("list"));
  expect(look("conversation").shown).toBe(false);
  expect(look("list")).toEqual({ shown: true, color: TOKENS["--fg-3"], ground: TRANSPARENT });
});

test("side by side every view on screen shows at rest, and the focused one carries a 12 by 1 px line in its own color", async () => {
  mount("stack", ["list", "stack"]);
  expect(look("list").shown).toBe(true);
  expect(look("stack").shown).toBe(true);
  expect(look("conversation").shown).toBe(false);
  const line = () => segment("stack").querySelector<HTMLElement>("button > span")!;
  const box = line().getBoundingClientRect();
  const foot = button("stack").getBoundingClientRect().bottom;
  expect({ width: box.width, height: box.height, above: foot - box.bottom }).toEqual({
    width: 12,
    height: 1,
    above: 2,
  });
  expect(getComputedStyle(line()).backgroundColor).toBe(TOKENS["--fg-3"]);
  expect(segment("list").querySelector("button > span")).toBeNull();
  expect(accentFree()).toEqual([]);

  await userEvent.hover(group());
  expect(look("list")).toEqual({ shown: true, color: TOKENS["--fg-1"], ground: TOKENS["--bg-3"] });
  expect(getComputedStyle(line()).backgroundColor).toBe(TOKENS["--fg-1"]);
  expect(accentFree()).toEqual([]);
});

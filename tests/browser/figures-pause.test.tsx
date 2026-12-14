import type { Card } from "@shared/cards";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { characters, firstmateIdle, nearCrew } from "./crew";
import { seededHome, subscribed } from "./freshHome";
import { answerStack, shownEntry, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * The first mate and the crew draw 60 frames a second while they can be
 * seen and do no frame work while they cannot (docs/renderer.md, "When the
 * figures can be seen"). The captain: "keep 60fps but when window is not
 * visible then we should pause the work". Chromium marks the page hidden
 * for a minimized, hidden or covered window or one on another Space; the
 * main process reports a locked screen, a sleeping display or a screen
 * saver as nobody present; and the figures stop once they have faded
 * behind the card stack, where their state name still follows the first
 * mate.
 */

const TITLE = "Nightly backup";

/** Every animation frame the page runs, and those in which each figure drew on its canvas. */
const frames = { count: 0, firstmate: 0, crew: 0 };
const drew = new Set<"firstmate" | "crew">();
/** Every drawing each figure starts, inside an animation frame or not. */
const drawings = { firstmate: 0, crew: 0 };
const context = CanvasRenderingContext2D.prototype;
const setTransform = context.setTransform;
// Both figures set their canvas's transform before each frame's drawing.
context.setTransform = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
  const canvas = this.canvas as HTMLCanvasElement;
  if (canvas.hasAttribute("data-crew-layer")) {
    drew.add("crew");
    drawings.crew += 1;
  } else if (canvas.getAttribute("aria-label")?.startsWith("First mate - ")) {
    drew.add("firstmate");
    drawings.firstmate += 1;
  }
  return Reflect.apply(setTransform, this, args);
} as typeof setTransform;
const requestFrame = window.requestAnimationFrame.bind(window);
window.requestAnimationFrame = (callback) =>
  requestFrame((time) => {
    drew.clear();
    frames.count += 1;
    callback(time);
    if (drew.has("firstmate")) frames.firstmate += 1;
    if (drew.has("crew")) frames.crew += 1;
  });

/** Resolves once the page has run `count` more animation frames, counted outside the figures' tally. */
function pageFrames(count: number): Promise<void> {
  return new Promise((resolve) => {
    const next = (left: number) => (left === 0 ? resolve() : requestFrame(() => next(left - 1)));
    next(count);
  });
}

/**
 * Both figures drew on most of the next 30 frames the window runs, half a
 * second at 60 frames a second. The window is counted in frames, not time: a
 * loaded machine runs fewer frames a second, and a figure that can be seen
 * draws on each one it runs.
 */
async function bothDraw(when: string): Promise<void> {
  const from = { ...frames };
  await pageFrames(30);
  expect(frames.firstmate - from.firstmate, `first mate's frames ${when}`).toBeGreaterThan(15);
  expect(frames.crew - from.crew, `crew's frames ${when}`).toBeGreaterThan(15);
}

/** The page ran no animation frames at all over half a second, after a moment for a frame already asked for to run. */
async function noFrames(when: string): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 300));
  const from = frames.count;
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(frames.count - from, `frames ${when}`).toBe(0);
}

/** Chromium's report of a window nobody can see, as a minimized or covered window's page reads it. */
function pageHidden(hidden: boolean): void {
  if (hidden) Object.defineProperty(document, "hidden", { value: true, configurable: true });
  else Reflect.deleteProperty(document, "hidden");
  document.dispatchEvent(new Event("visibilitychange"));
}

const label = () => characters()[0]?.getAttribute("aria-label");

test("the figures draw while they can be seen and run no frames while the page is hidden, nobody is present or a card covers them", async () => {
  const home = await seededHome({ title: TITLE });
  const saved = home["inf:cards:list"] as Card[];
  const bridge = fakeBridge(subscribed({ ...home, "inf:cards:list": [] }));
  answerStack(bridge, { ...home, "inf:cards:list": saved });
  // A computer that tells presence is asked how long nobody has touched it.
  bridge.answer("inf:window:idle", { seconds: 0 });
  await openSize();
  await openWindow(bridge);
  await firstmateIdle();
  nearCrew();

  // Section: shown, both loops draw on the frames the window gives them.
  await bothDraw("while shown");

  // Section: the page hidden, as Chromium reads a minimized, hidden or covered window.
  pageHidden(true);
  await noFrames("while the page is hidden");
  pageHidden(false);
  await bothDraw("once the page shows again");

  // Section: nobody present, as main reports a locked screen or a sleeping display.
  bridge.push("inf:window:presence", { away: true, watched: true });
  await noFrames("while nobody is present");
  bridge.push("inf:window:presence", { away: false, watched: true });
  await bothDraw("once someone is back");

  // Section: a card on the stack; once the figures have faded behind it, no frames.
  bridge.push("inf:cards", saved);
  await expect.poll(() => shownEntry()).not.toBeNull();
  await stageAtRest();
  await noFrames("behind the card stack");

  // Behind the stack the state name still follows the first mate's turn.
  bridge.push("inf:events", [{ type: "firstmate_state", busy: true }]);
  await expect
    .poll(label, { message: "a turn starts behind the stack" })
    .toBe("First mate - working");
  bridge.push("inf:events", [{ type: "firstmate_state", busy: false }]);
  await expect.poll(label, { message: "the turn ends behind the stack" }).toBe("First mate - idle");
  // An emote plays out on its own clock: its name shows, then idle once its time is up.
  bridge.push("inf:events", [{ type: "firstmate_emote", emote: "celebrate" }]);
  await expect
    .poll(label, { message: "an emote starts behind the stack" })
    .toBe("First mate - celebrate");
  await expect
    .poll(label, { message: "the emote ends behind the stack", timeout: 10_000 })
    .toBe("First mate - idle");
  await noFrames("after the turn behind the stack");

  // Section: Settings and back with the card still up. The figures mount
  // again behind the stack, draw once so neither canvas is blank, and run
  // no frames.
  const before = { ...drawings };
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await expect.poll(() => characters().length, { message: "Settings replaces the home" }).toBe(0);
  await userEvent.click(page.getByRole("button", { name: "Back", exact: true }));
  await expect.poll(() => characters().length, { message: "the home is back" }).toBe(1);
  await expect.poll(() => shownEntry()).not.toBeNull();
  await firstmateIdle(5_000);
  await expect
    .poll(() => drawings.crew - before.crew, { message: "the crew drew once behind the stack" })
    .toBeGreaterThan(0);
  await noFrames("behind the stack after coming back from Settings");

  // Section: the card leaves and both figures draw again.
  bridge.push("inf:cards", []);
  await expect.poll(() => shownEntry()).toBeNull();
  await bothDraw("once the card leaves");
  expect([...new Set(bridge.unanswered)]).toEqual([]);
}, 60_000);

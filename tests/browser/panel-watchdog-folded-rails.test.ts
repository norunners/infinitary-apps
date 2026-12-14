import { afterEach, expect, test } from "vitest";
import { foldRails } from "../../src/renderer/src/app/shellLayout";
import { frameWatchPaused } from "../../src/renderer/src/plugins/frames/FrameMount";

/**
 * Outside request #475: a panel docked on a rail stopped with "This panel
 * stopped responding." after the rails stayed folded under a wide card on a
 * busy Windows computer, where the hidden panel's renderer got no time to
 * answer pings. Folded rails hide their panels, so the watchdog pauses for
 * them as it does for a collapsed panel, and counts again from zero once the
 * rails come back. The markup is what Rail.tsx draws: a rail holding a
 * showing, uncollapsed panel whose body is a frame.
 */

let root: HTMLElement | null = null;

afterEach(() => {
  foldRails("card", false);
  root?.remove();
  root = null;
});

function mount(): { docked: HTMLIFrameElement | null; card: HTMLIFrameElement | null } {
  root = document.createElement("div");
  root.innerHTML = `
    <div data-rail="right">
      <section data-side-panel="activity"><iframe title="Activity"></iframe></section>
    </div>
    <article data-stage-entry="shown"><iframe title="Card body"></iframe></article>`;
  document.body.append(root);
  const frame = (title: string) =>
    root?.querySelector<HTMLIFrameElement>(`iframe[title="${title}"]`) ?? null;
  return { docked: frame("Activity"), card: frame("Card body") };
}

test("a docked panel is watched while the rails show", () => {
  const { docked } = mount();
  expect(frameWatchPaused(docked)).toBe(false);
});

test("a docked panel is paused while the rails are folded, and watched again once they return", () => {
  const { docked } = mount();
  foldRails("card", true);
  expect(frameWatchPaused(docked)).toBe(true);
  foldRails("card", false);
  expect(frameWatchPaused(docked)).toBe(false);
});

test("a card's frame stays watched while the rails are folded", () => {
  const { card } = mount();
  foldRails("card", true);
  expect(frameWatchPaused(card)).toBe(false);
});

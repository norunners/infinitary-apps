import type { DeviceView } from "@shared/devices";
import { expect, test } from "vitest";
import { commands, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { crewPlaneCounts, nearCrew } from "./crew";
import { seededHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * The approved large-fleet plan (INF-10492): "Hover targets follow the drawn
 * size." With another computer paired, each crewmate past a cluster's named
 * limit carries a keyboard glyph target of at least 24 px, and the galaxy
 * seats 96 crew closer than that, so a neighbour's target can cover a
 * crewmate's painted centre. Pointing or pressing there reads the crewmate
 * drawn there; the program mark also keeps native focus when directly pressed.
 *
 * Data: 96 idle crew seeded on this computer through the core's own task
 * store, one a program part, beside one paired work computer in reach.
 * Reduced motion holds the painted center still from measurement through press.
 * Completion: the formation's inspection, the focused button and the open record.
 * Platform prerequisites: none.
 * Shared resources: none beyond the page this file draws its one window in.
 */

const CREW = 96;
const PEER: DeviceView = {
  id: "mini",
  kind: "mac",
  name: "Mac mini",
  pairedAt: 1_700_000_000_000,
  onThisMac: false,
  inReach: true,
  seenAt: 1_700_000_100_000,
  tasks: 0,
  runs: [],
};

const nextFrame = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
const inspecting = () =>
  document.querySelector("[data-crew-formation]")?.getAttribute("data-crew-inspecting") ?? null;

const glyphTargets = () =>
  [
    ...document.querySelectorAll<HTMLButtonElement>(
      ".fm-computer-crew-target[data-crew-model-name]",
    ),
  ].filter((button) => !button.hidden);
const programMark = () => document.querySelector<HTMLButtonElement>("button[data-crew-mark]");

async function openGalaxy() {
  await commands.emulateReducedMotion("reduce");
  const bridge = fakeBridge(subscribed(await seededHome({ crew: CREW })));
  bridge.answer("inf:devices:list", () => [PEER]);
  await openSize();
  await openWindow(bridge);
  await expect
    .poll(async () => (await crewPlaneCounts()).reduce((sum, n) => sum + n, 0), {
      timeout: 30_000,
    })
    .toBe(CREW);
  await expect
    .poll(() => nearCrew().getAttribute("data-large-fleet"), {
      message: "The home stage never came all the way into the galaxy",
      timeout: 30_000,
    })
    .toBe("home");
  await expect.poll(() => glyphTargets().length, { timeout: 30_000 }).toBe(CREW);
  // The frame that first makes the crew's names glyph targets writes them in
  // place, but only asks React for the program mark's button, which lands on
  // a later commit. The window ends inside the test's limit, so a mark that
  // never gets its button fails here by name.
  await expect
    .poll(programMark, { message: "the program's painted mark has no button", timeout: 5_000 })
    .not.toBeNull();
}

// The focus brackets surround the painted glyph independently of its offset name button.
async function coveredCrewmate() {
  for (const target of glyphTargets()) {
    const id = target.dataset.crewModelName;
    target.focus({ preventScroll: true });
    const placed = () =>
      document.querySelector<HTMLElement>(`[data-placed] > [data-crew-target="${id}"]`);
    await expect.poll(placed).not.toBeNull();
    const brackets = placed();
    if (!brackets) throw new Error(`lost the painted brackets of ${id}`);
    const box = brackets.getBoundingClientRect();
    const x = box.left + box.width / 2,
      y = box.top + box.height / 2;
    target.blur();
    await nextFrame();
    const owner = document.elementFromPoint(x, y)?.closest<HTMLElement>(".fm-computer-crew-target")
      ?.dataset.crewModelName;
    if (id && owner && owner !== id) return { id, x, y };
  }
  throw new Error("no painted crewmate's centre is under a neighbour's target");
}

test("pressing a program mark or a covered galaxy crewmate focuses and opens the painted task", async () => {
  await openGalaxy();
  const mark = programMark();
  if (!mark) throw new Error("the program's painted mark has no button");
  const markFocus: Element[] = [];
  mark.addEventListener("focus", () => markFocus.push(mark), { once: true });
  await userEvent.click(mark);
  await expect
    .poll(() => document.querySelector("[data-task-record]")?.getAttribute("data-task-record"))
    .toBe(mark.dataset.crewMark);
  expect(markFocus).toEqual([mark]);
  const hide = document.querySelector<HTMLButtonElement>(
    '[data-task-record] [data-key-command="cards.minimize"]',
  );
  if (!hide) throw new Error("the program record has no Hide button");
  await userEvent.click(hide);
  await expect.poll(() => document.querySelector("[data-task-record]")).toBeNull();
  const covered = await coveredCrewmate();
  await userEvent.hover(document.documentElement, {
    position: { x: covered.x, y: covered.y },
    force: true,
  });
  await nextFrame();
  expect(inspecting()).toBe(covered.id);

  // A pressed button takes focus, and the stage shows the focused crewmate
  // before the hovered one, so the press must focus no neighbour's button.
  const pressFocused: string[] = [];
  const onFocus = (event: FocusEvent) => {
    const id = (event.target as Element).getAttribute?.("data-crew-model-name");
    if (id) pressFocused.push(id);
  };
  document.addEventListener("focusin", onFocus);
  await userEvent.click(document.documentElement, {
    position: { x: covered.x, y: covered.y },
    force: true,
  });
  document.removeEventListener("focusin", onFocus);
  await expect
    .poll(() => document.querySelector("[data-task-record]")?.getAttribute("data-task-record"))
    .toBe(covered.id);
  expect(pressFocused).toEqual([covered.id]);
});

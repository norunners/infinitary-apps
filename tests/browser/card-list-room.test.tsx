import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { answerStack } from "./stack";
import { openWindow } from "./window";

/**
 * The Waiting on you list on a laptop's window (the captain's screenshot of
 * "on my new macbook this UI is bugged out"): its surface, the put-aside
 * line included, keeps within the stage's room, so the pager under it is
 * never drawn over the list, folded or open; and a first mate card put
 * aside and folded draws no row, so it widens no key column. Once drawn,
 * its row's projects and First mate stay whole and every row's key and
 * title line up (#311).
 */

const WAITING = [
  "Approve the outline for the setup guide",
  "Which payment methods should the first release take?",
  "Ship the rate limit fix today?",
  "Publish the search speed measurements?",
  "Pick the release window",
  "Compare the two launch plans",
  "Merge the login timeout fix?",
  "Renew the signing certificate this month?",
  "Choose a name for the new panel",
  "Move the nightly backup to 2 AM?",
  "Turn on the weekly report?",
  "Keep the old export format?",
];
const ASIDE = ["Rename the settings rows?", "Drop the beta flag?"];
const FIRSTMATE = "Which project should the font fix land in";

/**
 * A 14-inch laptop's window, short of the 864 px page that keeps the stage's
 * full air: the stage gives a card 520 px, under the list's own 528 px cap.
 */
const LAPTOP = { width: 1200, height: 864 } as const;

const list = () => document.querySelector<HTMLElement>("[data-card-list-resting]");
const pagerLane = () => document.querySelector<HTMLElement>("[data-card-pager-lane]");
const asideLine = () =>
  document.querySelector<HTMLButtonElement>(
    "[data-card-list-resting] [data-card-list-aside] > button",
  );
const keyCells = () => [
  ...document.querySelectorAll<HTMLElement>("[data-card-list-resting] [data-list-row-key]"),
];
const firstmateKey = () =>
  document
    .querySelector('[data-card-list-resting] [data-list-aside-row="room-firstmate"]')
    ?.querySelector<HTMLElement>("[data-list-row-key]");

/** How far the list's surface reaches over the pager's lane under it, in px; 0 when it ends above it. */
function overPager(): number {
  const surface = list()?.getBoundingClientRect();
  const lane = pagerLane()?.getBoundingClientRect();
  if (!surface || !lane) throw new Error("The window drew no resting list or no pager");
  return Math.max(0, surface.bottom - lane.top);
}

/** The key column's width as each drawn row lays it out. */
const keyWidths = () => keyCells().map((cell) => Math.round(cell.getBoundingClientRect().width));

test("the card list keeps within the stage's room and sizes its key column to the rows it draws", async () => {
  const seeded = subscribed(
    await seededHome({ waiting: WAITING, aside: ASIDE, firstmate: FIRSTMATE }),
  );
  const prefs = seeded["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const home = {
    ...seeded,
    "inf:shell:preferences": {
      ...prefs,
      appearance: { ...prefs.appearance, cardView: "list" as const },
    },
  };
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  await page.viewport(LAPTOP.width, LAPTOP.height);
  await openWindow(bridge);
  await expect.poll(() => list()?.querySelectorAll('[role="option"]').length).toBe(WAITING.length);
  await expect.poll(() => asideLine()?.textContent).toBe(`${ASIDE.length + 1} put aside`);

  // Section: folded, the surface ends above the pager, though its rows scroll.
  const rows = list()?.querySelector<HTMLElement>('[role="listbox"]');
  if (!rows) throw new Error("The window drew no listbox");
  expect(rows.scrollHeight, "the list holds more rows than it shows").toBeGreaterThan(
    rows.clientHeight,
  );
  await expect.poll(overPager).toBe(0);

  // Section: the folded first mate card widens nothing: every drawn key cell
  // is as wide as the others, and the column grows only once its row draws.
  const folded = keyWidths();
  expect(new Set(folded).size, "every waiting row's key column is one width").toBe(1);

  // Section: open, the fold still ends above the pager, the first mate row's
  // key is whole, and every row, waiting or put aside, keeps one key column.
  await userEvent.click(asideLine() as HTMLButtonElement);
  await expect.poll(() => firstmateKey()?.textContent).toMatch(/ · First mate$/);
  const key = firstmateKey();
  if (!key) throw new Error("The open fold drew no first mate row");
  expect(key.scrollWidth, "the first mate row's key is drawn whole").toBeLessThanOrEqual(
    key.clientWidth,
  );
  const open = keyWidths();
  expect(new Set(open).size, "every row's key column is one width").toBe(1);
  expect(open[0], "the drawn first mate row widens the column").toBeGreaterThan(folded[0] ?? 0);
  expect(overPager()).toBe(0);

  // Section: folding it again gives the room back.
  await userEvent.click(asideLine() as HTMLButtonElement);
  await expect.poll(firstmateKey).toBeUndefined();
  expect(keyWidths()).toEqual(folded);
});

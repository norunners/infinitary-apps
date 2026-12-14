import { deviceLabel } from "@shared/devices";
import type { HomeMoveStep } from "@shared/homeMove";
import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { fakeBridge } from "./bridge";
import { ADDRESSES, AIR, openDevices, selectDevice, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { copying, MINI, movePush as push, rowOf, STARTED } from "./movePanel";
import { openSize, openWindow } from "./window";

/**
 * The start's row while the first mate starts on the computer it moves to
 * (docs/devices.md, "Where a move stands"; INF-13037's approved plan, part
 * move-start-steps: the start's segment and row count "files checked, the
 * record put in place, project i of n cloned, then the first mate
 * starting", and "a computer that does not answer the order leaves the
 * segment showing time so far"). The counts are the captain's own move:
 * 1,204,311 files and 3 projects.
 */

const FILES = 1_204_311;

test("the start's row says what the computer it moves to does, with its count, and its segment fills by it", async () => {
  const bridge = fakeBridge(freshHome());
  const label = deviceLabel(MINI);
  bridge.answer("inf:devices:list", [AIR, MINI]);
  bridge.answer("inf:devices:addresses", ADDRESSES);
  bridge.answer("inf:devices:sign-ins", []);
  bridge.answer("inf:devices:nearby", { state: "off", user: null, macs: [] });
  bridge.answer("inf:home-move:cancel", { ok: true, text: "" });
  await openSize();
  await openWindow(bridge);
  await openDevices();
  await selectDevice("mini");

  const atStart = (start: Partial<HomeMoveStep>) =>
    push(label, {
      stage: "arriving",
      text: `Starting your first mate on ${label}.`,
      move: {
        startedAt: STARTED,
        pausedAt: STARTED + 40 * 60_000,
        steps: copying().map((step) =>
          step.id === "start"
            ? { ...step, state: "now" as const, startedAt: STARTED + 45 * 60_000, ...start }
            : { ...step, state: "done" as const, fill: 1 },
        ),
      },
    });
  const detail = (panel: Element) =>
    rowOf(panel, "start").querySelector(".fm-move-panel-step-detail")?.textContent;
  const segment = (panel: Element) =>
    panel.querySelector('[role="progressbar"] [data-step="start"]') as HTMLElement;
  /** The segment's fill, in percent of its width, as the page keeps it. */
  const width = (panel: Element) =>
    Number.parseFloat((segment(panel).querySelector("i") as HTMLElement).style.width);

  // Section: before the computer says anything, the start counts nothing:
  // the generic words, a moving stripe across its segment and its time so far.
  bridge.push("inf:home-move:progress", atStart({ fill: 0 }));
  const panel = await shown('[data-home-move="mini"] [data-home-move-panel]');
  await expect.poll(() => detail(panel)).toBe(m.devicesMoveStepStarting());
  expect(segment(panel).hasAttribute("data-busy")).toBe(true);
  expect(width(panel)).toBe(100);
  expect(rowOf(panel, "start").querySelector(".fm-move-panel-step-time")?.textContent).not.toBe("");

  // Section: each of its steps in turn, with the count it said.
  const said: [Partial<HomeMoveStep>, string, string][] = [
    [
      { phase: "check", done: 300_000, total: FILES, fill: 300_000 / FILES / 4 },
      m.devicesMoveStepChecked({ done: "300,000", total: "1,204,311" }),
      "check",
    ],
    [
      { phase: "place", done: 980_442, total: FILES, fill: (1 + 980_442 / FILES) / 4 },
      m.devicesMoveStepPlaced({ done: "980,442", total: "1,204,311" }),
      "place",
    ],
    [
      { phase: "clone", done: 2, total: 3, fill: (2 + 1 / 3) / 4 },
      m.devicesMoveStepCloning({ done: "2", total: "3" }),
      "clone",
    ],
    [{ phase: "starting", fill: 0.75 }, m.devicesMoveStepLaunching(), "starting"],
  ];
  for (const [start, words, phase] of said) {
    bridge.push("inf:home-move:progress", atStart(start));
    await expect.poll(() => detail(panel)).toBe(words);
    expect(rowOf(panel, "start").dataset.phase).toBe(phase);
    // A counted start shows its fill, not the stripe.
    expect(segment(panel).hasAttribute("data-busy")).toBe(false);
    expect(width(panel)).toBeCloseTo((start.fill ?? 0) * 100, 3);
  }

  // Section: out of reach while it starts, the row keeps its count and says it waits.
  bridge.push("inf:home-move:progress", atStart({ ...said[3]?.[0], state: "waiting" }));
  await expect
    .poll(() => detail(panel))
    .toBe(`${m.devicesMoveStepLaunching()} · ${m.devicesMoveStepWaiting()}`);
  expect(segment(panel).getAttribute("data-tone")).toBe("warn");
});

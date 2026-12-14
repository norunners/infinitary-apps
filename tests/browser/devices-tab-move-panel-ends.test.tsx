import { deviceLabel } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { ADDRESSES, AIR, button, gone, openDevices, selectDevice, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { copying, MINI, movePush as push, rowOf, STARTED } from "./movePanel";
import { openSize, openWindow } from "./window";

/**
 * The ends of a move inside its panel (docs/devices.md, "Where a move
 * stands"; INF-13037's approved plan, part move-panel: "failed, cancelled,
 * out of reach, start-here and moved keep today's words and buttons inside
 * the panel").
 */

test("a move that ends keeps its words and buttons inside the panel", async () => {
  const bridge = fakeBridge(freshHome());
  const label = deviceLabel(MINI);
  bridge.answer("inf:devices:list", [AIR, MINI]);
  bridge.answer("inf:devices:addresses", ADDRESSES);
  bridge.answer("inf:devices:sign-ins", []);
  bridge.answer("inf:devices:nearby", { state: "off", user: null, macs: [] });
  bridge.answer("inf:home-move:ready", { deviceId: "mini", name: label, gaps: [] });
  await openSize();
  await openWindow(bridge);
  await openDevices();
  await selectDevice("mini");

  // Section: out of reach after the stop, the start waits and the panel
  // offers Start my first mate here again; from the keyboard it asks first,
  // with Keep waiting focused, so Enter keeps waiting.
  const atStart = copying({ state: "done", fill: 1, bytes: undefined }).map((step) =>
    step.id === "start"
      ? { ...step, state: "waiting" as const, startedAt: STARTED + 45 * 60_000 }
      : { ...step, state: "done" as const, fill: 1 },
  );
  const holding = `Your first mate stopped, and is waiting for ${label} to answer.`;
  bridge.push(
    "inf:home-move:progress",
    push(label, {
      stage: "arriving",
      text: holding,
      startHere: true,
      move: { startedAt: STARTED, pausedAt: STARTED + 40 * 60_000, steps: atStart },
    }),
  );
  const offer = await shown('[data-home-move="mini"] [data-home-move-panel]');
  expect(offer.querySelector('[role="status"]')?.textContent).toBe(holding);
  expect(offer.querySelector(".fm-move-panel-foot p")?.textContent).toBe(
    m.devicesMovePanelFootStopped(),
  );
  button(offer, m.settingsDevicesMoveStartHere()).focus();
  await userEvent.keyboard("{Enter}");
  await shown("[data-home-move-sure]");
  await expect
    .poll(() => (document.activeElement as HTMLElement | null)?.innerText.trim())
    .toBe(m.settingsDevicesMoveKeepWaiting());
  await userEvent.keyboard("{Enter}");
  await gone("[data-home-move-sure]");
  expect(bridge.requests("inf:home-move:start-here")).toHaveLength(0);

  // Section: a move the old home picks up again after it relaunched knows
  // only that it reached the start: every earlier step reads done with no
  // count or time it never saw, and no time left is guessed.
  const resumed = copying().map((step) =>
    step.id === "start"
      ? { id: step.id, state: "now" as const, share: step.share, fill: 0 }
      : { id: step.id, state: "done" as const, share: step.share, fill: 1 },
  );
  const starting = `Starting your first mate on ${label}.`;
  bridge.push(
    "inf:home-move:progress",
    push(label, { stage: "arriving", text: starting, move: { steps: resumed } }),
  );
  await expect.poll(() => rowOf(offer, "start").dataset.state).toBe("now");
  expect(offer.querySelector('[role="status"]')).toBeNull();
  for (const id of ["tasks", "projects", "list", "copy", "last"]) {
    expect(rowOf(offer, id).dataset.state).toBe("done");
    expect(rowOf(offer, id).querySelector(".fm-move-panel-step-time")?.textContent).toBe("");
  }
  expect(rowOf(offer, "list").querySelector(".fm-move-panel-step-detail")?.textContent).toBe("");
  expect(rowOf(offer, "tasks").querySelector(".fm-move-panel-step-detail")?.textContent).toBe("");
  expect(offer.querySelector("[data-move-left]")).toBeNull();
  expect(offer.querySelector(".fm-move-panel-sub")?.textContent).toBe("");

  // Section: a cancel heads the panel as stopped and says the move's own words.
  const cancelled = `The move to ${label} was cancelled. Your first mate stays here.`;
  bridge.push(
    "inf:home-move:progress",
    push(label, {
      stage: "cancelled",
      text: cancelled,
      move: { startedAt: STARTED, steps: copying() },
    }),
  );
  await expect.poll(() => offer.querySelector('[role="status"]')?.textContent).toBe(cancelled);
  expect(offer.querySelector(".fm-move-panel-title")?.textContent).toBe(
    m.devicesMovePanelStopped({ computer: label }),
  );

  // Section: a failure heads the panel as stopped, says why in warn and offers Move now again.
  const why = `Your first mate could not move to ${label}, and stays here. The copy failed.`;
  const failed = copying({ state: "failed" });
  bridge.push(
    "inf:home-move:progress",
    push(label, { stage: "failed", text: why, move: { startedAt: STARTED, steps: failed } }),
  );
  const panel = await shown('[data-home-move="mini"] [data-home-move-panel]');
  await expect.poll(() => panel.querySelector('[role="status"]')?.textContent).toBe(why);
  expect(panel.querySelector(".fm-move-panel-title")?.textContent).toBe(
    m.devicesMovePanelStopped({ computer: label }),
  );
  expect(panel.querySelector(".fm-move-panel-pct")).toBeNull();
  expect(panel.querySelector('[role="status"]')?.textContent).toBe(why);
  expect(panel.querySelector('[role="status"]')?.getAttribute("data-tone")).toBe("warn");
  expect(document.querySelector('[data-home-move="mini"] .fm-devices-question')?.textContent).toBe(
    m.settingsDevicesMoveQuestion({ device: label }),
  );
  expect(button(panel, m.settingsDevicesMoveNow())).toBeTruthy();
  expect(button(panel, m.settingsDevicesMoveNotNow())).toBeTruthy();

  // Section: moved: the move's words head it at 100%, every step done.
  const moved = `Your first mate now runs on ${label}.`;
  bridge.push(
    "inf:home-move:progress",
    push(label, {
      stage: "moved",
      text: moved,
      move: {
        startedAt: STARTED,
        pausedAt: STARTED + 40 * 60_000,
        steps: copying().map((step) => ({
          ...step,
          state: "done",
          fill: 1,
          endedAt: STARTED + 45 * 60_000,
        })),
      },
    }),
  );
  await expect.poll(() => panel.querySelector(".fm-move-panel-title")?.textContent).toBe(moved);
  expect(panel.querySelector(".fm-move-panel-pct")?.textContent).toBe("100%");
  expect(panel.dataset.end).toBe("moved");
  expect(panel.querySelector(".fm-move-panel-sub")?.textContent).toContain(
    m.devicesMovePanelTook({ duration: "45 min" }),
  );
  expect(panel.querySelector("[data-move-left]")?.textContent).toBe(
    m.devicesMovePanelPausedFor({ duration: "5 min" }),
  );
  expect(panel.querySelector(".fm-move-panel-foot p")?.textContent).toBe(
    m.devicesMovePanelFootMoved(),
  );
  expect(button(panel, m.settingsDevicesMoveNotNow())).toBeTruthy();
});

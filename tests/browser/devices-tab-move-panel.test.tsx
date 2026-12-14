import { deviceLabel } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { ADDRESSES, AIR, button, openDevices, selectDevice, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { copying, GB, MINI, movePush as push, rowOf, STARTED } from "./movePanel";
import { openSize, openWindow } from "./window";

/**
 * The move panel under the destination's row in Settings -> Devices
 * (docs/devices.md, "Where a move stands"; design skill
 * components/devices/DevicesTab, "Moving your first mate"). The captain:
 * "after move started, there's just one or two lines of text explaining the
 * progress. let's design a proper UI there. it should not simply blend into
 * the surrounding text. it should have a proper progress bar. it should also
 * fix the problem i reported yesterday where it showed 2/3 "moving first
 * task" for a long time when it was not doing that". The numbers are the
 * captain's own move: 3 started tasks, 2.3 GB of projects and a record of
 * 154.6 GB in 1,204,311 files.
 */

test("a move shows one panel with one bar, a row per step and the time left, read at once by a tab opened mid-move", async () => {
  const bridge = fakeBridge(freshHome());
  const label = deviceLabel(MINI);
  bridge.answer("inf:devices:list", [AIR, MINI]);
  bridge.answer("inf:devices:addresses", ADDRESSES);
  bridge.answer("inf:devices:sign-ins", []);
  bridge.answer("inf:devices:nearby", { state: "off", user: null, macs: [] });
  bridge.answer("inf:home-move:cancel", { ok: true, text: "" });
  // Section: a tab opened mid-move reads where the move stands, with no push.
  bridge.answer(
    "inf:home-move:now",
    push(label, {
      move: { startedAt: STARTED, steps: copying(), rate: Math.round(1.1 * GB), secretsStay: true },
    }),
  );
  await openSize();
  await openWindow(bridge);
  await openDevices();
  await selectDevice("mini");
  const panel = await shown('[data-home-move="mini"] [data-home-move-panel]');

  // Section: the head, the bar and the whole move's share. 5 + 5 + 5 for
  // the steps done, and 75 x 61.2 / 154.6 of the copy: 44.69, shown as 44%.
  expect(panel.querySelector(".fm-move-panel-title")?.textContent).toBe(
    m.devicesMovePanelTitle({ computer: label }),
  );
  expect(panel.querySelector(".fm-move-panel-pct")?.textContent).toBe("44%");
  const bar = panel.querySelector('[role="progressbar"]') as HTMLElement;
  expect(bar.getAttribute("aria-valuenow")).toBe("44");
  expect(bar.getAttribute("aria-valuetext")).toBe(
    m.devicesMovePanelBarTextLeft({
      percent: "44",
      step: m.devicesMoveStepCopy(),
      left: m.devicesMovePanelLeft({ duration: "1 h 25 min" }),
    }),
  );
  expect(
    [...bar.querySelectorAll<HTMLElement>("[data-step]")].map((segment) => [
      segment.dataset.step,
      segment.style.flexGrow,
    ]),
  ).toEqual([
    ["tasks", "5"],
    ["projects", "5"],
    ["list", "5"],
    ["copy", "75"],
    ["last", "5"],
    ["start", "5"],
  ]);

  // Section: one row per step; the tasks, done, never read as the step running now.
  expect(
    [...panel.querySelectorAll<HTMLElement>("li[data-step]")].map((row) => row.dataset.state),
  ).toEqual(["done", "done", "done", "now", "next", "next"]);
  expect(rowOf(panel, "tasks").textContent).toContain("3 of 3 moved");
  expect(rowOf(panel, "projects").textContent).toContain("3 of 3 sent · 2.3 GB");
  expect(rowOf(panel, "list").textContent).toContain("1,204,311 files");
  expect(rowOf(panel, "copy").textContent).toContain("61.2 GB of 154.6 GB · 1.1 GB a minute");
  expect(rowOf(panel, "copy").textContent).toContain("41 min");
  expect(rowOf(panel, "last").textContent).toContain(m.devicesMoveStepLastNext());

  // Section: the time left until the pause. 93.4 GB at 1.1 GB a minute: 85 minutes.
  expect(panel.querySelector("[data-move-left]")?.textContent).toBe(
    m.devicesMovePanelLeft({ duration: "1 h 25 min" }),
  );
  expect(panel.querySelector(".fm-move-panel-foot p")?.textContent).toBe(m.devicesMovePanelFoot());
  // The Secrets that could not be sealed stay here, and the panel says so while the move runs.
  expect(document.querySelector("[data-home-move-secrets]")?.textContent).toBe(
    m.devicesMovePanelSecretsStay({ computer: label }),
  );

  // Section: the destination drops out: the copy row waits, and the move's own words say so.
  const away = `${label} is out of reach, so the copy waits for it. It carries on where it stopped once ${label} is back.`;
  bridge.push(
    "inf:home-move:progress",
    push(label, {
      text: away,
      move: { startedAt: STARTED, steps: copying({ state: "waiting" }) },
    }),
  );
  await expect.poll(() => rowOf(panel, "copy").dataset.state).toBe("waiting");
  expect(rowOf(panel, "copy").dataset.tone).toBe("warn");
  expect(
    panel.querySelector('[data-step="copy"].fm-move-panel-segment')?.getAttribute("data-tone"),
  ).toBe("warn");
  expect(panel.querySelector('[role="status"]')?.textContent).toBe(away);
  expect(panel.querySelector("[data-move-left]")?.textContent).toBe(
    m.devicesMovePanelWaitingFor({ computer: label }),
  );
  expect(panel.querySelector("[data-move-left]")?.getAttribute("data-tone")).toBe("warn");
  expect(panel.querySelector(".fm-move-panel-pct")?.textContent).toBe("44%");

  // Section: Cancel the move from the keyboard.
  button(panel, m.settingsDevicesMoveCancel()).focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => bridge.requests("inf:home-move:cancel")).toHaveLength(1);
});

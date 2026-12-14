import type { FirstMatesView } from "@shared/firstMates";
import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { fakeBridge } from "./bridge";
import { ADDRESSES, openDevices, shown, unansweredOf } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * A kept first mate that turned off this computer's Can control your first
 * mate (docs/view.md, "Whether each answers"). The approved plan for outside
 * request #341: "With several first mates, the list shows 'MacBook Pro ·
 * this computer takes work for it · cannot control it', with no way to
 * switch to it." The switcher and Settings -> Devices say so, and neither
 * offers the switch; its row still offers Leave, as every other computer's
 * does (outside report #886).
 */

const FIRST_MATES: FirstMatesView = {
  shown: "own",
  rows: [
    {
      id: "own",
      name: "Mac mini",
      own: true,
      reach: "shown",
      runsWork: false,
      listedAsWork: false,
    },
    {
      id: "pro",
      name: "MacBook Pro",
      own: false,
      reach: "cannot-control",
      runsWork: true,
      listedAsWork: false,
    },
  ],
  joinsByAddress: true,
  keeps: true,
};

test("a first mate that cut this computer's control reads Cannot control it, with no switch to it", async () => {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:devices:first-mates", FIRST_MATES);
  bridge.answer("inf:devices:show-first-mate", { shown: true });
  bridge.answer("inf:devices:list", []);
  bridge.answer("inf:devices:addresses", ADDRESSES);
  bridge.answer("inf:devices:sign-ins", []);
  bridge.answer("inf:devices:nearby", { state: "off", user: null, macs: [] });
  await openSize();
  await openWindow(bridge);

  // The switcher's menu lists it with its words, and picking it switches nothing.
  (await shown("[data-first-mate-switcher]")).click();
  const item = await shown('[role="menu"] [aria-disabled="true"]');
  expect(item.textContent).toContain("MacBook Pro");
  expect(item.textContent).toContain(m.devicesFirstMatesCannotControl());
  item.click();
  expect(bridge.requests("inf:devices:show-first-mate")).toEqual([]);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

  // Settings -> Devices names it beside the work it runs here, with Leave and no Switch button.
  await openDevices();
  const row = await shown('[data-first-mate-row="pro"]');
  expect(row.querySelector(".fm-devices-detail")?.textContent).toBe(
    `${m.devicesFirstMatesCannotControl()} · ${m.settingsFirstMatesRunsWork()}`,
  );
  expect(
    [...row.querySelectorAll("button")].map((each) => each.getAttribute("aria-label")),
  ).toEqual([m.settingsControllingLeaveNamed({ name: "MacBook Pro" })]);
  expect(unansweredOf(bridge)).toEqual([]);
});

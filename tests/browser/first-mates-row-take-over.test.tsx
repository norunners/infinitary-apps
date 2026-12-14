import type { FirstMatesView } from "@shared/firstMates";
import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { joinedWhen } from "../../src/renderer/src/settings/devicesWords";
import { fakeBridge } from "./bridge";
import { ADDRESSES, shown, unansweredOf } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * A computer with no first mate of its own, whose window shows Mac Studio's
 * while its work runs for MacBook Pro's (the top entry, `home`), which cut
 * its control.
 */
const FIRST_MATES: FirstMatesView = {
  shown: "studio",
  rows: [
    {
      id: "home",
      name: "MacBook Pro",
      own: false,
      reach: "cannot-control",
      runsWork: true,
      listedAsWork: false,
    },
    {
      id: "studio",
      name: "Mac Studio",
      own: false,
      reach: "shown",
      runsWork: false,
      listedAsWork: false,
    },
  ],
  joinsByAddress: true,
  keeps: true,
};

/**
 * The captain's choice on INF-9963's review (F17): "Offer Take over on that
 * row, without switching". Once the computer that runs it is out of reach,
 * the cut first mate this computer runs work for offers Take over on its row
 * in the switcher, reached from the keyboard, and in Settings -> Devices,
 * where it asks in place; the window never switches to it.
 */
test("a first mate that cut this computer's control offers Take over on its row without switching to it", async () => {
  const [pro, studio] = FIRST_MATES.rows;
  if (!pro || !studio) throw new Error("two rows");
  const offer = {
    copyAt: Date.now() - 120_000,
    goodbye: null,
    copies: [],
    ready: true,
    asked: null,
  };
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:devices:first-mates", {
    ...FIRST_MATES,
    rows: [{ ...pro, takeOver: offer }, studio],
  });
  bridge.answer("inf:devices:show-first-mate", { shown: true });
  bridge.answer("inf:devices:take-over", { ok: false, text: "Nothing was taken over." });
  bridge.answer("inf:devices:list", []);
  bridge.answer("inf:devices:addresses", ADDRESSES);
  bridge.answer("inf:devices:sign-ins", []);
  bridge.answer("inf:devices:nearby", { state: "off", user: null, macs: [] });
  await openSize();
  await openWindow(bridge);

  // The switcher lists Take over under it, enabled though its row is not, and the keyboard reaches it.
  (await shown("[data-first-mate-switcher]")).click();
  const takeOver = await shown('[role="menu"] [data-menu-item="first-mate-take-over-home"]');
  expect(takeOver.getAttribute("aria-disabled")).not.toBe("true");
  expect(takeOver.textContent).toContain(
    m.settingsFirstMatesTakeOverNamed({ name: "MacBook Pro" }),
  );
  expect(takeOver.textContent).toContain(m.settingsTakeOverLost({ name: "MacBook Pro" }));
  while (document.activeElement !== takeOver) await userEvent.keyboard("{ArrowDown}");
  await userEvent.keyboard("{Enter}");

  // It opens the row in Settings -> Devices with its question asked, and switches nothing.
  const copyAt = m.settingsTakeOverSay({
    name: "MacBook Pro",
    when: joinedWhen(offer.copyAt, Date.now()),
  });
  const asked = await shown('[data-first-mates] [data-first-mate-row="home"][data-take-over-row]');
  expect(asked.textContent).toContain(m.settingsTakeOverAfter({ name: "MacBook Pro" }));
  expect(asked.querySelector("[data-take-over-copy-at]")?.textContent).toBe(copyAt);
  // Stay has the focus, so Enter alone never takes over: it puts the row back.
  expect(document.activeElement?.textContent).toBe(m.settingsControllingStay());
  await userEvent.keyboard("{Enter}");

  // The row says why and when its copy is from, beside its own Take over, which asks in place.
  const row = await shown(
    '[data-first-mates] [data-first-mate-row="home"]:not([data-take-over-row])',
  );
  expect(row.textContent).toContain(m.settingsTakeOverLost({ name: "MacBook Pro" }));
  expect(row.querySelector("[data-take-over-copy-at]")?.textContent).toBe(copyAt);
  const own = row.querySelector<HTMLButtonElement>(
    `button[aria-label="${m.settingsFirstMatesTakeOverNamed({ name: "MacBook Pro" })}"]`,
  );
  expect(own?.disabled).toBe(false);
  own?.click();
  await shown('[data-first-mates] [data-first-mate-row="home"][data-take-over-row]');
  expect(document.activeElement?.textContent).toBe(m.settingsControllingStay());
  await userEvent.keyboard("{Tab}");
  expect(document.activeElement?.textContent).toContain(m.settingsTakeOverButton());
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => bridge.requests("inf:devices:take-over")).toEqual([["home"]]);
  // The refusal shows on the row, which stays.
  await shown('[data-first-mate-row="home"] [data-take-over-said]');

  // While that computer never said what taking over needs, the row says so and cannot take
  // over, and the switcher's item is listed but cannot be picked, with the same line.
  const notReady = {
    ...FIRST_MATES,
    rows: [{ ...pro, takeOver: { ...offer, ready: false } }, studio],
  };
  // The switcher reads the list again when it opens, so the answer changes with the push.
  bridge.answer("inf:devices:first-mates", notReady);
  bridge.push("inf:devices:first-mates", notReady);
  const neverTold = m.settingsTakeOverNeverTold({ name: "MacBook Pro" });
  await expect
    .poll(() => document.querySelector('[data-first-mate-row="home"]')?.textContent ?? "")
    .toContain(neverTold);
  // Settings shows no top line: Escape leaves it for the window, where the switcher is.
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{Escape}");
  (await shown("[data-first-mate-switcher]")).click();
  const waiting = await shown('[role="menu"] [data-menu-item="first-mate-take-over-home"]');
  expect(waiting.getAttribute("aria-disabled")).toBe("true");
  expect(waiting.textContent).toContain(neverTold);
  waiting.click();
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(bridge.requests("inf:devices:take-over")).toEqual([["home"]]);
  expect(bridge.requests("inf:devices:show-first-mate")).toEqual([]);
  expect(unansweredOf(bridge)).toEqual([]);
});

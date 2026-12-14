import { expect, test } from "vitest";
import { FOLLOW_EVERY_MS } from "../../src/renderer/src/devices/useFollowAdded";
import { fakeBridge } from "./bridge";
import { chooseAtWelcome, shown, unansweredOf } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * INF-9668, the intermittent timeout of tests/e2e/join-by-address.spec.ts's first launch beside
 * the command its window started: the window's first answer from the shell came while that
 * command was still starting, and Paste its link and Join by its address stayed unavailable
 * until the welcome's next five-second ask, past the journey's five-second wait after it picked
 * One already running. While the shell's answer offers no join, the window asks again within a
 * second, so both chips follow the answer once the command has welcomed the window.
 * The answer that stays starting is join-set-up-starting.test.tsx's.
 */

test("once the command the window started welcomes it, both joins are offered before the five-second ask", async () => {
  const home = freshHome();
  const bridge = fakeBridge(home);
  // The page's own time of each ask, and whether the command had welcomed the window by then.
  // Page time, not the test's load clock, which runs slower on a busy computer: a timer never
  // fires early, so an ask the five-second timer makes comes at least that long after the first.
  const asks: { at: number; welcomed: boolean }[] = [];
  let welcomed = false;
  bridge.answer("inf:devices:follow-added", () => {
    asks.push({ at: performance.now(), welcomed });
    return {
      followed: false,
      follows: welcomed,
      joins: welcomed,
      pastes: welcomed,
      outside: false,
    };
  });
  await openSize();
  await openWindow(bridge);
  await expect.poll(() => asks.length).toBeGreaterThan(0);
  // Right after that first answer, the command welcomed the window: the shell's next reading
  // offers both joins.
  welcomed = true;
  await chooseAtWelcome("running");
  const paste = (await shown("[data-join-chip]")) as HTMLButtonElement;
  const byAddress = (await shown("[data-join-address-chip]")) as HTMLButtonElement;
  await expect
    .poll(() => [paste.disabled, byAddress.disabled], { timeout: 2 * FOLLOW_EVERY_MS })
    .toEqual([false, false]);
  const first = asks[0]?.at ?? Number.NaN;
  const offered = asks.find((ask) => ask.welcomed)?.at ?? Number.NaN;
  expect(offered - first).toBeLessThan(FOLLOW_EVERY_MS / 2);
  expect(unansweredOf(bridge)).toEqual([]);
});

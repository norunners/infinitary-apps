import { expect, test } from "vitest";
import { CREW_STATE_WORD } from "../../src/renderer/src/character/crew/stateWords";
import { openCrewWindow, ringSize } from "./crewOrbit";
import { freshHome } from "./freshHome";

/**
 * The crew's state words (docs/first-launch.md, "The crewmate's state
 * words") read the painted frames on a 200 ms clock of their own, which runs
 * only while the crew can be seen, as the figures' loops do (docs/renderer.md,
 * "When the figures can be seen"): a window nobody can see wakes the page for
 * nothing, and a word shown while nobody is at the computer teaches no one.
 */

/** Each run of a 200 ms repeating timer on the page: the state words' clock is the only one. */
let clockReads = 0;
const setRepeating = window.setInterval.bind(window);
window.setInterval = ((handler: TimerHandler, ms?: number, ...rest: unknown[]) => {
  if (ms !== 200 || typeof handler !== "function") return setRepeating(handler, ms, ...rest);
  return setRepeating(
    (...args: unknown[]) => {
      clockReads += 1;
      (handler as (...a: unknown[]) => void)(...args);
    },
    ms,
    ...rest,
  );
}) as typeof window.setInterval;

/** The clock's reads over a second. */
async function readsOverASecond(): Promise<number> {
  const from = clockReads;
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  return clockReads - from;
}

const word = () => document.querySelector<HTMLElement>("[data-crew-state-word]");
const wordOn = () => word()?.dataset.on === "true";

/** Chromium's report of a window nobody can see, as a minimized or covered window's page reads it. */
function pageHidden(hidden: boolean): void {
  if (hidden) Object.defineProperty(document, "hidden", { value: true, configurable: true });
  else Reflect.deleteProperty(document, "hidden");
  document.dispatchEvent(new Event("visibilitychange"));
}

test("the state words' clock stops while the crew cannot be seen, and a word is taught only while someone is present", async () => {
  const crew = await openCrewWindow();
  const { bridge } = crew;
  const firstRun = freshHome()["inf:app:first-run"];
  if (!firstRun || typeof firstRun === "function")
    throw new Error("A fresh home answers its first run");
  expect(firstRun, "a fresh profile has no word taught").toMatchObject({
    workingWordAt: null,
    idleWordAt: null,
  });
  bridge.answer("inf:app:first-run:crew-word", (taught) => ({
    ...firstRun,
    gateOpen: false,
    [taught === "working" ? "workingWordAt" : "idleWordAt"]: Date.now(),
  }));
  await expect.poll(ringSize).toBe(0);
  crew.arrive();
  await expect.poll(ringSize).toBe(1);

  // Section: shown, the clock reads and a word comes up on the crewmate.
  await expect.poll(wordOn, { timeout: 10_000, message: "a word shows" }).toBe(true);
  expect(await readsOverASecond(), "reads while shown").toBeGreaterThan(2);

  // Section: nobody present. The showing is cut, the clock stops, and
  // nothing is taught however long the word would have stood.
  bridge.push("inf:window:presence", { away: true, watched: true });
  await expect.poll(wordOn, { message: "the word fades while nobody is present" }).toBe(false);
  expect(await readsOverASecond(), "reads while nobody is present").toBe(0);
  await new Promise((resolve) => setTimeout(resolve, CREW_STATE_WORD.shownMs));
  expect(bridge.requests("inf:app:first-run:crew-word"), "taught while nobody is present").toEqual(
    [],
  );

  // Section: someone back, then the page hidden: the clock stops again.
  bridge.push("inf:window:presence", { away: false, watched: true });
  await expect.poll(wordOn, { timeout: 10_000, message: "the word shows again" }).toBe(true);
  pageHidden(true);
  await expect.poll(wordOn, { message: "the word fades while the page is hidden" }).toBe(false);
  expect(await readsOverASecond(), "reads while the page is hidden").toBe(0);
  pageHidden(false);

  // Section: shown in full with someone present, the word is taught once.
  await expect
    .poll(() => bridge.requests("inf:app:first-run:crew-word").length, {
      timeout: CREW_STATE_WORD.holdMs + CREW_STATE_WORD.shownMs + 5_000,
      message: "a word shown in full is taught",
    })
    .toBe(1);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
}, 60_000);

import { CREWMATE_WORDS } from "@shared/crewTranscript";
import { expect, test } from "vitest";
import { cdp, page } from "vitest/browser";
import { CREWMATE_FILES_TASK as TASK_ID } from "../fixtures/crewmateTabFiles";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * Typing in a working crewmate's tab stays smooth (the long-lists part of
 * the plan for long tasks: "isolate the Crewmate tab's message box from
 * stream updates, as the main box already is"). Each word the crewmate
 * streams draws the tab again; its message box must not draw with it.
 *
 * This counts, and never times, as the typing-stage test does: the
 * browser's call counters (precise coverage) say how many times each
 * component ran while the words streamed, which a busy machine cannot change.
 */

const PARTS = ["CrewmateView", "Composer"] as const;
type Runs = Record<(typeof PARTS)[number], number>;

type Coverage = {
  result: { functions: { functionName: string; ranges: { count: number }[] }[] }[];
};

/** Two frames, so the render a pushed word started has run. */
function frames(): Promise<void> {
  return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
}

async function runsDuring(act: () => Promise<void>): Promise<Runs> {
  const session = cdp();
  // Taking the counts resets them, so only `act` and the frames after it count.
  await session.send("Profiler.takePreciseCoverage");
  await act();
  await frames();
  const { result } = (await session.send("Profiler.takePreciseCoverage")) as Coverage;
  const runs = Object.fromEntries(PARTS.map((name) => [name, [] as number[]]));
  for (const script of result)
    for (const fn of script.functions) {
      // The bundler numbers a name it had to rename (Composer2).
      const name = fn.functionName.replace(/\$?\d+$/, "");
      runs[name]?.push(fn.ranges[0]?.count ?? 0);
    }
  return Object.fromEntries(
    PARTS.map((name) => {
      const found = runs[name] ?? [];
      expect(found.length, `at most one ${name} component in the window's code`).toBeLessThan(2);
      return [name, found[0] ?? 0];
    }),
  ) as Runs;
}

test("words a crewmate streams draw its tab again but not the tab's message box", async () => {
  const bridge = fakeBridge(subscribed(await seededHome()));
  const since = Date.UTC(2026, 10, 30, 17, 3);
  let text = "";
  // The crewmate's session so far: its brief and one line it said, as the seeded session holds.
  bridge.answer("inf:tasks:crewmate", () => ({
    taskId: TASK_ID,
    earlier: 0,
    revision: "2",
    lines: [
      {
        kind: "brief",
        id: "u0",
        at: since - 120_000,
        text: "Goal: add a Theme toggle to Settings, Appearance.",
      },
      { kind: "said", id: "u1", at: since - 60_000, text: "I will start from the Settings page." },
    ],
  }));
  bridge.answer("inf:tasks:crewmate:live", () => ({
    taskId: TASK_ID,
    text,
    since: text ? since : null,
  }));
  await openSize();
  await openWindow(bridge);
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  useShellStore.getState().openCrewmateView(TASK_ID);
  await expect.element(page.getByRole("textbox", { name: CREWMATE_WORDS.field })).toBeVisible();
  await stageAtRest();
  const session = cdp();
  await session.send("Profiler.enable");
  await session.send("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
  const live = () => document.querySelector("[data-task-crewmate]")?.textContent ?? "";
  const stream = async (word: string) => {
    text = `${text} ${word}`.trim();
    bridge.push("inf:event", { type: "assistant_delta", taskId: TASK_ID, text: word });
    await expect.poll(live).toContain(text);
  };

  // The first word turns the crewmate to working, which the box does answer:
  // that proves the counters find both components by name.
  const first = await runsDuring(() => stream("Reading"));
  expect(first.CrewmateView).toBeGreaterThan(0);
  expect(first.Composer).toBeGreaterThan(0);

  const words =
    "the Settings page to find where Appearance keeps its rows and how a Theme toggle fits under Layout".split(
      " ",
    );
  const streamed = await runsDuring(async () => {
    for (const word of words) await stream(word);
  });
  // Each word drew the tab again; the box drew at most a handful of times for
  // anything else that moved, never once per word.
  expect(streamed.CrewmateView).toBeGreaterThanOrEqual(words.length);
  expect(streamed.Composer, `Composer renders while ${words.length} words stream`).toBeLessThan(
    words.length / 4,
  );

  await session.send("Profiler.stopPreciseCoverage");
  await session.send("Profiler.disable");
});

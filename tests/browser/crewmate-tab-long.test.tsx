import { CREWMATE_WORDS, type CrewLine } from "@shared/crewTranscript";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { CREWMATE_FILES_TASK as TASK_ID } from "../fixtures/crewmateTabFiles";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * A long task's Crewmate tab opens at its newest line without drawing its
 * whole history, and keeps that history (the long-lists part of the plan for
 * long tasks: "make both conversation lists draw only the rows on screen",
 * "open each list at its end without laying out the whole list"): the tab
 * draws a screenful or so of its 2,000 lines, and the brief at the top is
 * still there to scroll back to.
 */

const LINES = 2_000;
const BRIEF = "Goal: keep the sampling job at one reading a minute through the night.";
const NEWEST = `Line ${LINES} of ${LINES}: the sampling holds at one reading a minute.`;

/** A crewmate's long session: its brief, then rounds of words, reads and commands, as a long task's runs. */
function longSession(): CrewLine[] {
  const start = Date.UTC(2026, 10, 30, 8, 0);
  const lines: CrewLine[] = [{ kind: "brief", id: "l1", at: start, text: BRIEF }];
  for (let n = 2; n < LINES; n += 1) {
    const at = start + n * 15_000;
    const id = `l${n}`;
    const result = (preview: string) => ({
      ref: `r${n}`,
      lines: 12,
      preview,
      error: false,
      pictures: [],
    });
    if (n % 3 === 0)
      lines.push({
        kind: "tool",
        id,
        at,
        name: "Read",
        target: `src/sampler/window${n % 40}.ts`,
        reading: "Reading the sampler's window",
        result: result("export function window(minutes: number) {"),
      });
    else if (n % 3 === 1)
      lines.push({
        kind: "tool",
        id,
        at,
        name: "Bash",
        target: "pnpm test sampler",
        reading: "Running the sampler's tests",
        result: result(" Tests  14 passed (14)"),
      });
    else lines.push({ kind: "said", id, at, text: `Line ${n} of ${LINES}: reading ${n} is in.` });
  }
  lines.push({ kind: "said", id: `l${LINES}`, at: start + LINES * 15_000, text: NEWEST });
  return lines;
}

test("a 2,000-line Crewmate tab opens at its newest line, draws a screenful, finds in lines not drawn, and keeps its brief", async () => {
  const bridge = fakeBridge(subscribed(await seededHome()));
  const lines = longSession();
  expect(lines).toHaveLength(LINES);
  bridge.answer("inf:tasks:crewmate", () => ({
    taskId: TASK_ID,
    earlier: 0,
    revision: "1",
    lines,
  }));
  await openSize();
  await openWindow(bridge);
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  useShellStore.getState().openCrewmateView(TASK_ID);
  await expect.element(page.getByRole("textbox", { name: CREWMATE_WORDS.field })).toBeVisible();
  await stageAtRest();
  const log = () => document.querySelector<HTMLElement>("[data-task-crewmate] [data-crew-log]");
  const drawn = () => log()?.querySelectorAll("[data-crew-id]").length ?? 0;
  const lineOf = (id: string) =>
    log()?.querySelector<HTMLElement>(`[data-crew-id="${CSS.escape(id)}"]`) ?? null;
  const inBox = (id: string) => {
    const box = log()?.getBoundingClientRect();
    const rect = lineOf(id)?.getBoundingClientRect();
    return !!box && !!rect && rect.height > 0 && rect.bottom > box.top && rect.top < box.bottom;
  };

  // It opens at the newest line, holding all 2,000 and drawing only those near the box.
  await expect.poll(() => inBox(`l${LINES}`)).toBe(true);
  await expect.element(page.getByText(NEWEST)).toBeVisible();
  expect(log()?.querySelector("[data-crew-rows]")?.getAttribute("data-crew-rows")).toBe(`${LINES}`);
  expect(drawn()).toBeGreaterThan(5);
  expect(drawn(), "lines drawn of 2,000").toBeLessThan(200);
  expect(log()?.querySelector(".fm-crew-earlier")).toBeNull();

  // Find in this card finds words in a line far above the box, as it did when every line drew,
  // and brings that line into sight; closed, the tab draws only the lines near it again.
  const find = await import("../../src/renderer/src/cards/cardFind");
  find.openCardFind(false);
  await new Promise((done) => requestAnimationFrame(() => done(undefined)));
  find.setCardFindWords("reading 500 is in");
  await expect.poll(() => find.useCardFind.getState().total).toBe(1);
  await expect.poll(() => inBox("l500")).toBe(true);
  // The reader closes the field a moment after the match comes into sight, once the lines it drew are measured.
  for (let n = 0; n < 2; n += 1)
    await new Promise((done) => requestAnimationFrame(() => done(undefined)));
  find.closeCardFind();
  await expect.poll(drawn).toBeLessThan(200);
  expect(inBox("l500")).toBe(true);

  // Reopened at the end with the words it kept, Find counts in every line again and brings
  // the list's first match into sight, as it did when every line drew.
  const frame = () => new Promise((done) => requestAnimationFrame(() => done(undefined)));
  find.openCardFind(false);
  await frame();
  find.setCardFindWords("is in.");
  await expect.poll(() => find.useCardFind.getState().total).toBeGreaterThan(600);
  await frame();
  await frame();
  find.closeCardFind();
  await expect.poll(drawn).toBeLessThan(200);
  const box = log();
  if (!box) throw new Error("No transcript box");
  for (let n = 0; n < 40 && !inBox(`l${LINES}`); n += 1) {
    box.scrollTop = box.scrollHeight;
    await frame();
  }
  await expect.poll(() => inBox(`l${LINES}`)).toBe(true);
  find.openCardFind(false);
  await expect.poll(() => inBox("l2"), { message: "reopen: first match in sight" }).toBe(true);
  expect(find.useCardFind.getState().total).toBeGreaterThan(600);
  expect(find.useCardFind.getState().current).toBe(0);
  await frame();
  await frame();
  find.closeCardFind();

  // On a busy computer the frame after opening can come after a read again for a change to
  // what is shown, such as a line arriving; that read still brings the first match into sight.
  await expect.poll(drawn).toBeLessThan(200);
  for (let n = 0; n < 40 && !inBox(`l${LINES}`); n += 1) {
    box.scrollTop = box.scrollHeight;
    await frame();
  }
  await expect.poll(() => inBox(`l${LINES}`)).toBe(true);
  const onTime = window.requestAnimationFrame;
  window.requestAnimationFrame = (callback) =>
    window.setTimeout(() => onTime(callback), 1000) as unknown as number;
  try {
    find.openCardFind(false);
    find.refindCard();
    await expect
      .poll(() => inBox("l2"), { message: "late frame: first match in sight" })
      .toBe(true);
    expect(find.useCardFind.getState().current).toBe(0);
  } finally {
    window.requestAnimationFrame = onTime;
  }
  await frame();
  await frame();
  find.closeCardFind();

  // Scrolled to the top, the brief draws in the box, and the newest line is let go.
  const scroller = log();
  if (!scroller) throw new Error("No transcript box");
  for (let n = 0; n < 40 && !inBox("l1"); n += 1) {
    scroller.scrollTop = 0;
    await new Promise((done) => requestAnimationFrame(() => done(undefined)));
  }
  await expect.poll(() => inBox("l1")).toBe(true);
  expect(lineOf(`l${LINES}`)).toBeNull();
  expect(drawn(), "lines drawn of 2,000 at the top").toBeLessThan(200);
});

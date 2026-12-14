/**
 * The rule: while Pi retries a request and after, only the newest attempt's
 * retry call is open. Each earlier attempt's call is ended, and none stays
 * open once Pi ends the run, however many attempts it made and however the
 * run ended. A crewmate's status lists its open calls, so a call left open
 * named a retry that had ended.
 *
 * Pi's retry events as its agent session sends them: a run numbers its
 * attempts from 1 and starts each with `auto_retry_start`, then ends once with
 * `auto_retry_end` naming its last attempt, on success, on a final failure,
 * or when a cancel stops the backoff. A later run in the same turn numbers
 * from 1 again.
 *
 * A bounded check: every run of 1 to MAX_ATTEMPTS attempts with each ending,
 * and every pair of runs of 1 to PAIRED_ATTEMPTS attempts in one turn, through
 * the real translation, with open calls kept by call id as the crew keeps them.
 */
import { describe, expect, it } from "vitest";
import { fmEventsFromPiEvent } from "./piEvents";

const TASK = "t1";
const MAX_ATTEMPTS = 5;
const PAIRED_ATTEMPTS = 3;
const ENDINGS = [
  { success: true },
  { success: false, finalError: "Overloaded" },
  { success: false, finalError: "Retry cancelled" },
] as const;

type Ending = (typeof ENDINGS)[number];

/** One run's raw events, each with the retry call that should be open after it. */
function retryRun(attempts: number, ending: Ending): { event: unknown; open: string[] }[] {
  const starts = Array.from({ length: attempts }, (_, index) => ({
    event: { type: "auto_retry_start", attempt: index + 1, maxAttempts: attempts, delayMs: 2_000 },
    open: [`${TASK}:retry:${index + 1}`],
  }));
  return [...starts, { event: { type: "auto_retry_end", attempt: attempts, ...ending }, open: [] }];
}

/** Replays raw events and returns the retry calls open after each one. */
function openAfterEach(events: unknown[]): string[][] {
  const open = new Set<string>();
  return events.map((event) => {
    for (const fm of fmEventsFromPiEvent(event, TASK)) {
      if (fm.type === "tool_start") open.add(fm.callId);
      if (fm.type === "tool_end") open.delete(fm.callId);
    }
    return [...open];
  });
}

describe("Pi's retry calls", () => {
  it("leaves only the newest attempt open, and none once a run ends", () => {
    let cases = 0;
    for (let attempts = 1; attempts <= MAX_ATTEMPTS; attempts++) {
      for (const ending of ENDINGS) {
        const run = retryRun(attempts, ending);
        expect(
          openAfterEach(run.map((step) => step.event)),
          `${attempts} attempts, ${JSON.stringify(ending)}`,
        ).toEqual(run.map((step) => step.open));
        cases++;
      }
    }
    for (let first = 1; first <= PAIRED_ATTEMPTS; first++) {
      for (let second = 1; second <= PAIRED_ATTEMPTS; second++) {
        for (const firstEnding of ENDINGS) {
          for (const secondEnding of ENDINGS) {
            const turn = [...retryRun(first, firstEnding), ...retryRun(second, secondEnding)];
            expect(
              openAfterEach(turn.map((step) => step.event)),
              `${first} then ${second} attempts`,
            ).toEqual(turn.map((step) => step.open));
            cases++;
          }
        }
      }
    }
    expect(cases).toBe(MAX_ATTEMPTS * ENDINGS.length + (PAIRED_ATTEMPTS * ENDINGS.length) ** 2);
  });
});

/**
 * The quiet look's due rule (docs/report-sort.md, "The quiet look"), from the
 * approved plan for a waiting Claude crewmate's cache: a look goes while the
 * task waits for a wake the app times - its watched checks or run, or a
 * check-back or hold due at 58 minutes or later, whose wake the gate sweep
 * may bring past the cache's hour - when Claude served the conversation's
 * last request, its newest cache write was the one-hour
 * lifetime, and that request began 50 to under 58 minutes ago. Never while
 * something else moves or holds the task, never after a five-minute write.
 * Looks rest after four in a row, or after one whose first request read
 * under half its input from the cache or wrote five minutes.
 */

import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it } from "vitest";
import type { TaskRecord } from "../storage/taskRecords";
import type { CacheReading } from "../storage/usageStore";
import {
  type QuietLookAnswer,
  type QuietLookFacts,
  type QuietLookWait,
  quietLookDue,
  quietLookWait,
} from "./quietLook";

const MINUTE = 60_000;
/** Dec 9, 2026, 6:00 PM UTC: when the conversation's last request began. */
const START = Date.UTC(2026, 11, 9, 18, 0);

/** A request that read most of its prompt from the cache, as a warm wake does. */
const WARM = { input: 6, cacheRead: 61_240, cacheWrite: 412 };
/** A request that wrote its prompt again: the cache had ended. */
const COLD = { input: 6, cacheRead: 14_902, cacheWrite: 46_750 };

function reading(over: Partial<CacheReading>): CacheReading {
  return {
    provider: CLAUDE_PROVIDER_ID,
    ...WARM,
    cacheLifetime: "1h",
    requestStartedAt: START,
    quietLook: null,
    at: START + 20_000,
    ...over,
  };
}

function facts(
  wait: QuietLookWait | undefined,
  readings: CacheReading[],
  held = false,
): QuietLookFacts {
  return { ...(wait ? { wait } : {}), held, readings: () => readings };
}

const CHECKS: QuietLookWait = { kind: "checks" };

describe("quietLookDue at the window's edges", () => {
  const last = [reading({})];
  it.each([
    [49 * MINUTE + 59_999, "wait"],
    [50 * MINUTE, "look"],
    [57 * MINUTE + 59_999, "look"],
    [58 * MINUTE, "wait"],
  ] as const)("%d ms after the last request began answers %s", (elapsed, answer) => {
    expect(quietLookDue(facts(CHECKS, last), START + elapsed)).toBe(answer);
  });

  it("answers no look after a five-minute write, inside the window", () => {
    expect(
      quietLookDue(facts(CHECKS, [reading({ cacheLifetime: "5m" })]), START + 54 * MINUTE),
    ).toBe("wait");
  });

  it("answers no look when another seat served the last request, which names no cache lifetime", () => {
    expect(
      quietLookDue(
        facts(CHECKS, [reading({ provider: "openai-codex", cacheLifetime: null })]),
        START + 54 * MINUTE,
      ),
    ).toBe("wait");
  });

  // A wake the gate sweep brings up to a minute late still reads the cache when due before 58.
  it.each([
    [57 * MINUTE + 59_999, "wait"],
    [58 * MINUTE, "look"],
    [90 * MINUTE, "look"],
  ] as const)("a check-back due %d ms after the last request began answers %s", (due, answer) => {
    const back: QuietLookWait = { kind: "check-back", waitingFor: "CI", until: START + due };
    expect(quietLookDue(facts(back, last), START + 54 * MINUTE)).toBe(answer);
  });
});

/** The rule's answer, worked out from its sentences one by one, never from `quietLookDue`. */
function expected(c: Case): QuietLookAnswer {
  const elapsed = c.now - START;
  const waitIsTimed = c.wait?.kind === "check-back" || c.wait?.kind === "hold";
  const reasons = [
    c.wait !== undefined,
    !(waitIsTimed && c.untilPastWindow === false),
    !c.held,
    c.provider === CLAUDE_PROVIDER_ID,
    c.lastLifetime === "1h",
    c.started,
    elapsed >= 50 * MINUTE && elapsed < 58 * MINUTE,
  ];
  if (reasons.some((holds) => !holds)) return "wait";
  if (c.looksInRow >= 4) return "rest";
  if (c.looksInRow > 0 && (c.firstLookLifetime === "5m" || c.firstLookCold)) return "rest";
  return "look";
}

type Case = {
  wait: QuietLookWait | undefined;
  untilPastWindow: boolean | undefined;
  held: boolean;
  provider: string | null;
  lastLifetime: "1h" | "5m" | null;
  started: boolean;
  now: number;
  looksInRow: number;
  firstLookLifetime: "1h" | "5m";
  firstLookCold: boolean;
};

/**
 * The ledger for a case, newest first: when looks ran in a row, the newest
 * look took two requests - its last is the conversation's last request, its
 * first carries the look's own cache facts - and each older look one; below
 * them an ordinary turn's row, then an older look the turn ended the run of.
 */
function ledger(c: Case): CacheReading[] {
  const last = {
    provider: c.provider,
    cacheLifetime: c.lastLifetime,
    requestStartedAt: c.started ? START : null,
  };
  const ordinary = reading({ at: START - 3 * 60 * MINUTE });
  const beforeTurn = reading({ quietLook: 1, at: START - 4 * 60 * MINUTE });
  if (c.looksInRow === 0) return [reading(last), ordinary, beforeTurn];
  const rows: CacheReading[] = [
    reading({ ...last, quietLook: 100 + c.looksInRow }),
    reading({
      quietLook: 100 + c.looksInRow,
      cacheLifetime: c.firstLookLifetime,
      ...(c.firstLookCold ? COLD : WARM),
      at: START - 10_000,
    }),
  ];
  for (let look = c.looksInRow - 1; look >= 1; look -= 1)
    rows.push(reading({ quietLook: 100 + look, at: START - (c.looksInRow - look) * 55 * MINUTE }));
  return [...rows, ordinary, beforeTurn];
}

describe("quietLookDue over every combination of its facts", () => {
  it("answers as the rule's sentences do, in every case up to five looks in a row", () => {
    const waits: { wait: QuietLookWait | undefined; untilPastWindow: boolean | undefined }[] = [
      { wait: undefined, untilPastWindow: undefined },
      { wait: CHECKS, untilPastWindow: undefined },
      { wait: { kind: "run", name: "Release", runId: 4211 }, untilPastWindow: undefined },
      ...[false, true].flatMap((past) => [
        {
          wait: {
            kind: "check-back" as const,
            waitingFor: "CI",
            until: START + 58 * MINUTE - (past ? 0 : 1),
          },
          untilPastWindow: past,
        },
        {
          wait: { kind: "hold" as const, until: START + 58 * MINUTE - (past ? 0 : 1) },
          untilPastWindow: past,
        },
      ]),
    ];
    const minutes = [
      0,
      49 * MINUTE + 59_999,
      50 * MINUTE,
      54 * MINUTE,
      57 * MINUTE + 59_999,
      58 * MINUTE,
      61 * MINUTE,
      90 * MINUTE,
    ];
    let cases = 0;
    const wrong: string[] = [];
    for (const { wait, untilPastWindow } of waits)
      for (const held of [false, true])
        for (const provider of [CLAUDE_PROVIDER_ID, "openai-codex", null])
          for (const lastLifetime of ["1h", "5m", null] as const)
            for (const started of [true, false])
              for (const elapsed of minutes)
                for (let looksInRow = 0; looksInRow <= 5; looksInRow += 1)
                  for (const firstLookLifetime of ["1h", "5m"] as const)
                    for (const firstLookCold of [false, true]) {
                      const c: Case = {
                        wait,
                        untilPastWindow,
                        held,
                        provider,
                        lastLifetime,
                        started,
                        now: START + elapsed,
                        looksInRow,
                        firstLookLifetime,
                        firstLookCold,
                      };
                      cases += 1;
                      const got = quietLookDue(facts(wait, ledger(c), held), c.now);
                      const want = expected(c);
                      if (got !== want && wrong.length < 5)
                        wrong.push(`${JSON.stringify(c)}: ${got}, expected ${want}`);
                    }
    expect(wrong).toEqual([]);
    expect(cases).toBe(7 * 2 * 3 * 3 * 2 * 8 * 6 * 2 * 2);
  });
});

describe("quietLookWait", () => {
  const base = { id: "t1", status: "active" } as TaskRecord;

  it("reads the watched checks only at the change's current version", () => {
    const watched = {
      ...base,
      delivery: { headSha: "a1", ciWatch: { head: "a1" } },
    } as unknown as TaskRecord;
    const stale = {
      ...base,
      delivery: { headSha: "b2", ciWatch: { head: "a1" } },
    } as unknown as TaskRecord;
    expect(quietLookWait(watched)).toEqual({ kind: "checks" });
    expect(quietLookWait(stale)).toBeUndefined();
  });

  it("tells a check-back from the first mate's hold by the gate's time", () => {
    const until = START + 90 * MINUTE;
    const back = {
      ...base,
      gate: { kind: "at-time", until },
      delivery: { checkBack: { waitingFor: "the release run", until } },
    } as unknown as TaskRecord;
    const hold = {
      ...base,
      gate: { kind: "at-time", until, reason: "after the batch" },
    } as unknown as TaskRecord;
    expect(quietLookWait(back)).toEqual({
      kind: "check-back",
      waitingFor: "the release run",
      until,
    });
    expect(quietLookWait(hold)).toEqual({ kind: "hold", reason: "after the batch", until });
  });

  it("reads no wait on a task that is not started", () => {
    const open = {
      ...base,
      status: "open",
      gate: { kind: "at-time", until: START },
    } as unknown as TaskRecord;
    expect(quietLookWait(open)).toBeUndefined();
  });
});

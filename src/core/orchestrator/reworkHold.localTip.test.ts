/**
 * The rule a local-only change's reworked merge card keeps (outside issue
 * #483; docs/card-threads.md, "A reworked merge card"): the card stays away
 * while its crewmate's work, or the read after it, is pending; and, inside
 * the bound counted from the captain's reply, while the commit its working
 * copy was read at since the shown version was offered is neither that
 * version nor the card's newest written one. Otherwise it returns.
 *
 * A bounded check: every case of those facts below, run on the real
 * `reworkHold`, with the expected answer worked out from the rule.
 */

import type { Card } from "@shared/cards";
import { describe, expect, it } from "vitest";
import type { TaskRecord } from "../storage/taskRecords";
import type { CompletionOffer, TaskDelivery } from "../storage/taskRecordTypes";
import { JOB_BOUND_MS } from "./idleLadder";
import { type ReworkHoldHost, reworkHold } from "./reworkHold";

const TASK = "8e6a308a";
const CARD = "card-8e6a308a-merge-meter";
const LIFECYCLE = "lifecycle-1";
/** The version the card showed the captain, its revision written while held, and a commit no card offers. */
const SHOWN = "1f0c2a7be4d95c3b8e6f7a0d9c1b2e3f4a5b6c7d";
const WRITTEN = "6a3e9d1c0b7f8e2d4c5a6b7e8f9d0c1b2a3e4f5d";
const OTHER = "b49d2c7e1a0f3b6d8c9e0a1b2c3d4e5f6a7b8c9d";
const SHOWN_AT = 1_796_949_000_000;
const REPLY_AT = SHOWN_AT + 60_000;

type Reading = { head: string; at: number } | undefined;

const readings: { name: string; reading: Reading }[] = [
  { name: "no reading", reading: undefined },
  ...[
    ["the shown version", SHOWN],
    ["the written version", WRITTEN],
    ["another commit", OTHER],
  ].flatMap(([what, head]) =>
    [
      ["before the offer", SHOWN_AT - 1],
      ["at the offer", SHOWN_AT],
      ["after the reply", REPLY_AT + 1],
    ].map(([when, at]) => ({
      name: `${what} read ${when}`,
      reading: { head: head as string, at: at as number },
    })),
  ),
];
/** Time since the captain's reply: inside the bound, its last millisecond, and at it. */
const elapsed = [0, JOB_BOUND_MS - 1, JOB_BOUND_MS];

function offer(offerId: string, headSha: string, at: number): CompletionOffer {
  return { cardId: CARD, offerId, headSha, at };
}

function verdict(facts: {
  job: boolean;
  turn: boolean;
  readOwed: boolean;
  reading: Reading;
  /** A revised card at WRITTEN was written while held, and the stage still shows SHOWN. */
  revised: boolean;
  elapsed: number;
}) {
  const offers = [
    offer("offer-1", SHOWN, SHOWN_AT),
    ...(facts.revised ? [offer("offer-2", WRITTEN, REPLY_AT + 2)] : []),
  ];
  const delivery: TaskDelivery = {
    mode: "local-only",
    completionOffers: offers,
    ...(facts.reading ? { localTip: facts.reading } : {}),
  };
  const record = {
    id: TASK,
    status: "active",
    activity: facts.turn ? "running" : "idle",
    branch: "inf/fix-the-meter",
    delivery,
  } as unknown as TaskRecord;
  const card = {
    id: CARD,
    author: "crewmate",
    taskId: TASK,
    lifecycleId: LIFECYCLE,
    offerId: facts.revised ? "offer-2" : "offer-1",
    sentBackAt: REPLY_AT,
    awaiting: "close-out",
    title: "The meter reads true",
    body: "<p>The meter reads true.</p>",
    actions: [
      { id: "merge", label: "Merge", default: true, effect: { kind: "merge", after: "close" } },
    ],
  } as unknown as Card;
  const host: ReworkHoldHost = {
    now: () => REPLY_AT + facts.elapsed,
    tasks: { get: (id) => (id === TASK ? record : undefined) },
    cardStore: { lastAvailableOffer: () => "offer-1" },
    readOwed: () => facts.readOwed,
    jobRunning: () => facts.job,
    witnesses: () => ({ deliverable: true, accountHeld: false, outOfReach: false }),
    stuck: () => false,
    waitsForUpdate: () => false,
  };
  return reworkHold(card, host);
}

describe("a local-only reworked merge card's hold (#483)", () => {
  it("holds exactly while work, its read, or an unoffered commit read since the offer is pending inside the bound", () => {
    let cases = 0;
    const wrong: string[] = [];
    for (const job of [false, true])
      for (const turn of [false, true])
        for (const readOwed of [false, true])
          for (const revised of [false, true])
            for (const { name, reading } of readings)
              for (const since of elapsed) {
                const offered = revised ? [SHOWN, WRITTEN] : [SHOWN];
                const unoffered =
                  reading !== undefined &&
                  reading.at >= SHOWN_AT &&
                  !offered.includes(reading.head) &&
                  since < JOB_BOUND_MS;
                const expected = job
                  ? "job"
                  : turn
                    ? "turn"
                    : readOwed
                      ? "read"
                      : unoffered
                        ? "tip"
                        : undefined;
                const got = verdict({
                  job,
                  turn,
                  readOwed,
                  reading,
                  revised,
                  elapsed: since,
                })?.hold;
                if (got !== expected)
                  wrong.push(
                    `job ${job}, turn ${turn}, read owed ${readOwed}, revised ${revised}, ${name}, ${since} ms after the reply: held for ${got}, expected ${expected}`,
                  );
                cases += 1;
              }
    expect(wrong).toEqual([]);
    expect(cases).toBe(2 * 2 * 2 * 2 * readings.length * elapsed.length);
  });
});

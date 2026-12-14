import { describe, expect, it } from "vitest";
import {
  RECORD_LANE,
  TASK_TIME_LANES,
  TASK_TIME_RECORDS,
  type TaskTime,
  type TaskTimeRecord,
  type TimeRecordSpan,
  taskTimeOf,
} from "./taskTime";

/**
 * The rule from the plan for outside request #457, part time-on-record:
 * every moment from created to closed is in a lane or in Nothing recorded,
 * and Nothing recorded overlaps no other lane. A bounded check: every
 * record set below the bound, on the real `taskTimeOf`.
 *
 * Every endpoint sits on the whole numbers 0 to 4, so the unit cells
 * [k, k + 1) are the moments that can differ: a cell is covered by a record
 * or it is not, and each lane's total is its covered cells, worked out here
 * from the records alone.
 */

const GRID = [0, 1, 2, 3, 4] as const;

/** Every span a record can take on the grid, one still running (to null) included. */
const SPANS: { from: number; to: number | null }[] = [];
for (const from of GRID) {
  SPANS.push({ from, to: null });
  for (const to of GRID) if (to >= from) SPANS.push({ from, to });
}

const lanesAt = (records: readonly TimeRecordSpan[], cell: number, end: number) =>
  new Set(
    records
      .filter((record) => record.from <= cell && cell + 1 <= (record.to ?? end))
      .map((record) => RECORD_LANE[record.record]),
  );

const inSpans = (time: TaskTime, lane: string, cell: number) =>
  (time.lanes.find((each) => each.lane === lane)?.spans ?? []).some(
    (span) => span.from <= cell && cell + 1 <= span.to,
  );

/** Checks one case; returns the first broken fact, or null. */
function broken(from: number, to: number, records: readonly TimeRecordSpan[]): string | null {
  const time = taskTimeOf({ from, to, open: false, records });
  if (time.lanes.map((lane) => lane.lane).join() !== TASK_TIME_LANES.join()) return "lane order";
  const totals = new Map<string, number>();
  for (let cell = from; cell < to; cell++) {
    const recorded = lanesAt(records, cell, to);
    const nothing = inSpans(time, "nothing-recorded", cell);
    const inAny = TASK_TIME_LANES.some((lane) => inSpans(time, lane, cell));
    if (!inAny) return `moment ${cell} is in no lane`;
    for (const lane of TASK_TIME_LANES) {
      if (lane === "nothing-recorded") continue;
      const drawn = inSpans(time, lane, cell);
      if (drawn !== recorded.has(lane))
        return `moment ${cell} ${drawn ? "wrongly" : "not"} in ${lane}`;
      if (drawn && nothing) return `moment ${cell} in both nothing-recorded and ${lane}`;
      if (drawn) totals.set(lane, (totals.get(lane) ?? 0) + 1);
    }
    if (nothing !== (recorded.size === 0)) return `moment ${cell} nothing-recorded is ${nothing}`;
    if (nothing) totals.set("nothing-recorded", (totals.get("nothing-recorded") ?? 0) + 1);
  }
  for (const lane of time.lanes) {
    if (lane.totalMs !== (totals.get(lane.lane) ?? 0)) return `${lane.lane} total ${lane.totalMs}`;
    for (const span of lane.spans)
      if (span.from < from || span.to > to) return `${lane.lane} outside`;
  }
  return null;
}

describe("a task's time: every moment is in a lane or Nothing recorded, never both", () => {
  it("holds for every set of up to two records of any kind, on wholes from 0 or 1 to 3 or 4", () => {
    const single = TASK_TIME_RECORDS.flatMap((record) =>
      SPANS.map((span): TimeRecordSpan => ({ record, ...span })),
    );
    let cases = 0;
    for (const [from, to] of [
      [0, 3],
      [0, 4],
      [1, 3],
      [1, 4],
    ] as const) {
      const fail = broken(from, to, []);
      expect(fail, `[${from}, ${to}) with no record`).toBeNull();
      cases++;
      for (const first of single) {
        for (const second of [null, ...single]) {
          const records = second ? [first, second] : [first];
          const fault = broken(from, to, records);
          if (fault) expect.fail(`${fault} for [${from}, ${to}) ${JSON.stringify(records)}`);
          cases++;
        }
      }
    }
    expect(cases).toBe(4 * (1 + single.length * (single.length + 1)));
  });

  it("holds for every set of three records over three lanes, on the whole [1, 4)", () => {
    const kinds: TaskTimeRecord[] = ["crew-turn", "card-choice", "heavy-run-wait"];
    expect(new Set(kinds.map((kind) => RECORD_LANE[kind])).size).toBe(3);
    const pool = kinds.flatMap((record) =>
      SPANS.map((span): TimeRecordSpan => ({ record, ...span })),
    );
    for (const a of pool)
      for (const b of pool)
        for (const c of pool) {
          const fault = broken(1, 4, [a, b, c]);
          if (fault) expect.fail(`${fault} for ${JSON.stringify([a, b, c])}`);
        }
  });
});

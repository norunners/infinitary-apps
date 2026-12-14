import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ManagedSpool, SPOOL_MAX_AGE_MS, type SpoolAnswer } from "./managedSpool";
import type { OtlpSignal } from "./usageReportFormats";

/**
 * The plan's part (3): the managed destination's batches are kept on disk
 * until the collector accepts them, for at most 7 days or 100 MB, the oldest
 * dropped first, with the dropped count kept for the next send that gets
 * through.
 */

const DAY = 24 * 60 * 60 * 1000;

/** A usage batch as the report keeps one: a logs body with a row's attributes. */
function usageLogs(row: number): unknown {
  return {
    resourceLogs: [
      {
        resource: { attributes: [{ key: "service.name", value: { stringValue: "infinitary" } }] },
        scopeLogs: [
          {
            scope: { name: "infinitary.usage-report", version: "1" },
            logRecords: [
              {
                timeUnixNano: `${1_796_770_000_000 + row}000000`,
                body: { stringValue: "claude_code.api_request" },
                attributes: [
                  { key: "model", value: { stringValue: "gpt-5.5" } },
                  { key: "input_tokens", value: { intValue: String(1200 + row) } },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

/** A collector answering each batch by `answer`, keeping what it took. */
function collector(answer: (body: string, index: number) => SpoolAnswer) {
  const took: { signal: OtlpSignal; body: string }[] = [];
  let index = 0;
  return {
    took,
    asked: () => index,
    send: async (signal: OtlpSignal, body: string): Promise<SpoolAnswer> => {
      const said = answer(body, index++);
      if (said === "accepted") took.push({ signal, body });
      return said;
    },
  };
}

function batches(dir: string): string[] {
  return readdirSync(dir).filter((name) => name !== "dropped.json");
}

describe("the managed destination's kept batches", () => {
  it("sends what waits oldest first and removes only what the collector accepted", async () => {
    const dir = scratchDir("spool-");
    let clock = 1_796_770_000_000;
    const spool = new ManagedSpool(dir, { now: () => clock++ });
    spool.put("logs", usageLogs(1));
    spool.put("metrics", usageLogs(2));
    spool.put("logs", usageLogs(3));
    // The collector takes the first and refuses the second: the second stays, the third goes.
    const first = collector((_, index) => (index === 1 ? "refused" : "accepted"));
    expect(await spool.drain(first.send)).toBe("accepted");
    expect(first.took.map((t) => JSON.parse(t.body))).toEqual([usageLogs(1), usageLogs(3)]);
    expect(first.took.map((t) => t.signal)).toEqual(["logs", "logs"]);
    expect(spool.waiting()).toBe(1);
    expect(batches(dir)).toHaveLength(1);
    const second = collector(() => "accepted");
    await spool.drain(second.send);
    expect(second.took).toEqual([{ signal: "metrics", body: JSON.stringify(usageLogs(2)) }]);
    expect(batches(dir)).toEqual([]);
  });

  it("stops a pass at a collector out of reach and keeps every batch", async () => {
    const dir = scratchDir("spool-");
    const spool = new ManagedSpool(dir);
    for (const row of [1, 2, 3]) spool.put("logs", usageLogs(row));
    const away = collector(() => "unreachable");
    expect(await spool.drain(away.send)).toBe("unreachable");
    expect(away.asked()).toBe(1);
    expect(spool.waiting()).toBe(3);
  });

  it("asks a collector refusing every batch no more than three times a pass", async () => {
    const spool = new ManagedSpool(scratchDir("spool-"));
    for (const row of [1, 2, 3, 4, 5]) spool.put("logs", usageLogs(row));
    const refusing = collector(() => "refused");
    expect(await spool.drain(refusing.send)).toBe("refused");
    expect(refusing.asked()).toBe(3);
    expect(spool.waiting()).toBe(5);
  });

  it("sends newer batches before three the collector keeps refusing", async () => {
    const spool = new ManagedSpool(scratchDir("spool-"));
    for (const row of [1, 2, 3, 4, 5]) spool.put("logs", usageLogs(row));
    // A collector that will never take the three oldest, such as for a body it answers 400 to.
    const never = new Set([1, 2, 3].map((row) => JSON.stringify(usageLogs(row))));
    const picky = collector((body) => (never.has(body) ? "refused" : "accepted"));
    expect(await spool.drain(picky.send)).toBe("refused");
    expect(picky.took).toEqual([]);
    // The collector took the newer two, so the pass got through.
    expect(await spool.drain(picky.send)).toBe("accepted");
    expect(picky.took.map((t) => JSON.parse(t.body))).toEqual([usageLogs(4), usageLogs(5)]);
    expect(spool.waiting()).toBe(3);
  });

  it("runs one pass at a time, so a batch is never sent twice by two passes", async () => {
    const spool = new ManagedSpool(scratchDir("spool-"));
    for (const row of [1, 2, 3]) spool.put("logs", usageLogs(row));
    const slow = collector(() => "accepted");
    const send = async (signal: OtlpSignal, body: string) => {
      await new Promise((resolve) => setImmediate(resolve));
      return slow.send(signal, body);
    };
    await Promise.all([spool.drain(send), spool.drain(send), spool.drain(send)]);
    expect(slow.took.map((t) => JSON.parse(t.body))).toEqual([1, 2, 3].map(usageLogs));
  });

  it("keeps what waits across a restart and sends each batch once", async () => {
    const dir = scratchDir("spool-");
    const before = new ManagedSpool(dir);
    for (const row of [1, 2, 3]) before.put("logs", usageLogs(row));
    // A run stopped mid-write leaves its temporary file, never a half batch.
    writeFileSync(join(dir, ".000000000000001-000000004-logs.json.tmp"), '{"resourceLo');
    const after = new ManagedSpool(dir);
    expect(after.waiting()).toBe(3);
    const up = collector(() => "accepted");
    await after.drain(up.send);
    await after.drain(up.send);
    expect(up.took.map((t) => JSON.parse(t.body))).toEqual([1, 2, 3].map(usageLogs));
    expect(readdirSync(dir)).toEqual([]);
  });

  it("never writes a batch kept after a restart over one still waiting, at the same clock", async () => {
    const dir = scratchDir("spool-");
    const clock = () => 1_796_770_000_000;
    new ManagedSpool(dir, { now: clock }).put("logs", usageLogs(1));
    const restarted = new ManagedSpool(dir, { now: clock });
    restarted.put("logs", usageLogs(2));
    const up = collector(() => "accepted");
    await restarted.drain(up.send);
    expect(up.took.map((t) => JSON.parse(t.body))).toEqual([usageLogs(1), usageLogs(2)]);
  });

  it("drops batches past 7 days, the oldest first, and keeps the count across a restart", async () => {
    const dir = scratchDir("spool-");
    let clock = 1_796_770_000_000;
    const spool = new ManagedSpool(dir, { now: () => clock });
    spool.put("logs", usageLogs(1));
    clock += 3 * DAY;
    spool.put("logs", usageLogs(2));
    clock += 4 * DAY + 1;
    expect(spool.waiting()).toBe(1);
    const restarted = new ManagedSpool(dir, { now: () => clock });
    expect(restarted.takeDropped()).toBe(1);
    expect(restarted.takeDropped()).toBe(0);
    const up = collector(() => "accepted");
    await restarted.drain(up.send);
    expect(up.took.map((t) => JSON.parse(t.body))).toEqual([usageLogs(2)]);
    expect(SPOOL_MAX_AGE_MS).toBe(7 * DAY);
  });

  it("drops the oldest batches while the rest are over the size", async () => {
    const dir = scratchDir("spool-");
    const size = JSON.stringify(usageLogs(1)).length;
    // Room for two batches of this size, not three.
    const spool = new ManagedSpool(dir, { maxBytes: 2 * size + 10 });
    for (const row of [1, 2, 3, 4]) spool.put("logs", usageLogs(row));
    expect(spool.waiting()).toBe(2);
    expect(spool.takeDropped()).toBe(2);
    const up = collector(() => "accepted");
    await spool.drain(up.send);
    expect(up.took.map((t) => JSON.parse(t.body))).toEqual([usageLogs(3), usageLogs(4)]);
  });
});

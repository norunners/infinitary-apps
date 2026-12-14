import * as fs from "node:fs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PlacedEventRecord } from "@shared/work";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { steppedOutbox } from "../../../tests/helpers/steppedOutbox";
import { PlacedTasks } from "./placedTasks";
import { SessionHost } from "./sessionHost";

// Intent: #740 (INF-10486, part outbox-writer-thread). The outbox's syncs
// leave the helper's main thread, and two rules hold through any order of
// what happens around them:
// 1. the home is never sent an event before it is synced here;
// 2. after any order of records, syncs, sends, answers, trims and a stop,
//    the outbox keeps every event after the home's kept number, in order,
//    once each.
// And after a power loss at any point, a start numbers no event the home holds.
// A bounded check: every order of these steps up to BOUND steps, on the real
// SessionHost, PlacedTasks and outbox writer code, with the writer stepped
// on this thread (`steppedOutbox`) and the home a stand-in whose answers the
// check releases. Bounded rather than a spec check: the hard cases are the
// orders of the main thread's steps, the writer's and the home's, and at
// this bound every one of them runs on the shipped code itself, where a spec
// would check a copy of the design. Not reached here: more than one task, a
// writer thread that stops on its own (`outboxWriter.test.ts`), a refusal
// and a removal.

const TASK = "task-outbox";
/** Steps in each order, before its stop. */
const BOUND = 7;
/** Events recorded in any one order. */
const RECORDS = 3;

type Step = "record" | "write" | "fail" | "hear" | "answer" | "answer-unkept" | "welcome";

type Internals = {
  hold(task: string): unknown;
  record(held: unknown, event: PlacedEventRecord["event"]): void;
};

/** Each event line in the file as written, numbers only, never deduplicated. */
function lines(file: string): number[] {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => (JSON.parse(line) as { seq: number }).seq);
}

const settle = async () => {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
};

/** Runs one order of steps, then stops; answers which steps could come next, or the rule it broke. */
async function run(
  steps: readonly Step[],
): Promise<{ next: Step[]; broke?: string; sent: boolean; trimmed: boolean }> {
  const dir = scratchDir("infinitary-outbox-order-");
  const file = join(dir, "tasks", TASK, "outbox.jsonl");
  // A write that fails once it has written its bytes, as a full disk can.
  const failing = { armed: false, used: false };
  const io = {
    ...fs,
    writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => {
      fs.writeFileSync(...args);
      if (failing.armed && typeof args[0] === "number") {
        failing.armed = false;
        throw Object.assign(new Error("ENOSPC: no space left on device, write"), {
          code: "ENOSPC",
        });
      }
    },
  } as typeof fs;
  const writer = steppedOutbox(io);
  const tasks = new PlacedTasks(dir, undefined, writer.factory);
  const home = { received: new Map<number, PlacedEventRecord>(), kept: 0 };
  const asks: ((kept: boolean) => void)[] = [];
  let broke: string | undefined;
  const host = new SessionHost({
    tasks,
    factories: {},
    bind: async () => {
      throw new Error("No conversation opens in this check.");
    },
    log: () => {},
    ask: (channel, args) => {
      if (channel !== "inf:work:events") throw new Error(`${channel} is not asked here.`);
      const [{ events }] = args as [{ events: PlacedEventRecord[] }];
      // Rule 1: what the home is sent is in the file already.
      const onDisk = new Set(lines(file));
      for (const record of events)
        if (!onDisk.has(record.seq))
          broke ??= `the home was sent event ${record.seq} before it was synced`;
      for (const record of events) home.received.set(record.seq, record);
      return new Promise((resolve) =>
        asks.push((kept) => {
          const through = Math.max(0, ...home.received.keys());
          if (kept) home.kept = through;
          resolve({ through, kept: home.kept });
        }),
      );
    },
  });
  const internals = host as unknown as Internals;
  host.reached();
  const held = internals.hold(TASK);
  let recorded = 0;
  let welcomed = false;
  const crashCheck = () => {
    // A power loss now: state.json is written unsynced and may come back
    // older or empty, so a start numbers its next event from the outbox's
    // synced lines alone.
    const found = lines(file);
    const restartsAt = found.at(-1) ?? 0;
    const holds = Math.max(0, ...home.received.keys());
    if (restartsAt < holds)
      broke ??= `a start after a power loss would number event ${restartsAt + 1}, which the home holds`;
    for (let i = 1; i < found.length; i++)
      if ((found[i] ?? 0) <= (found[i - 1] ?? 0))
        broke ??= `the file holds ${found.join(",")}, out of order or twice`;
  };
  try {
    for (const step of steps) {
      if (step === "record")
        internals.record(held, { type: "background_work_changed", count: ++recorded });
      else if (step === "write") writer.write();
      else if (step === "fail") {
        failing.armed = failing.used = true;
        writer.write();
        failing.armed = false;
      } else if (step === "welcome") {
        welcomed = true;
        host.reached();
      } else if (step === "hear") writer.hear();
      else asks.shift()?.(step === "answer");
      await settle();
      crashCheck();
    }
    const next: Step[] = [];
    if (recorded < RECORDS) next.push("record");
    if (writer.waiting()) next.push("write");
    // At most one failed write and one welcome in any one order.
    if (writer.waiting() && !failing.used) next.push("fail");
    if (writer.unheard() > 0) next.push("hear");
    if (asks.length > 0) next.push("answer", "answer-unkept");
    if (!welcomed) next.push("welcome");
    await host.close();
    // Rule 2: after the stop, every event after the home's kept, in order, once each.
    const found = lines(file);
    const expected = Array.from({ length: recorded }, (_, i) => i + 1).filter(
      (seq) => seq > home.kept,
    );
    const after = found.filter((seq) => seq > home.kept);
    if (after.join(",") !== expected.join(","))
      broke ??= `after the stop the outbox holds ${after.join(",") || "nothing"} past kept ${home.kept}, not ${expected.join(",")}`;
    crashCheck();
    return {
      next,
      sent: home.received.size > 0,
      trimmed: found.length < recorded,
      ...(broke ? { broke } : {}),
    };
  } finally {
    for (const answer of asks.splice(0)) answer(false);
  }
}

describe("the outbox through every order of records, syncs, sends, answers, trims and a stop", () => {
  it(`keeps both rules in every order up to ${BOUND} steps`, async () => {
    const broken: string[] = [];
    let orders = 0;
    let sent = 0;
    let trimmed = 0;
    const frontier: Step[][] = [[]];
    for (let steps = frontier.pop(); steps; steps = frontier.pop()) {
      const outcome = await run(steps);
      orders++;
      if (outcome.sent) sent++;
      if (outcome.trimmed) trimmed++;
      const { next, broke } = outcome;
      if (broke) {
        broken.push(`${steps.join(" ")}: ${broke}`);
        break;
      }
      if (steps.length < BOUND) for (const step of next) frontier.push([...steps, step]);
    }
    expect(broken).toEqual([]);
    // The orders reached sends and trims: a check where nothing is sent proves nothing.
    expect({ sent: sent > 0, trimmed: trimmed > 0 }).toEqual({ sent: true, trimmed: true });
    console.info(`${orders} orders, ${sent} sent events, ${trimmed} trimmed the outbox`);
  }, 600_000);
});

// Intent: #740 review: the home reads an order's answer with what came before
// it, so the answer goes once the events recorded before it are synced and
// asked of the home, as when each was synced on the main thread.
describe("an order's answer", () => {
  it("goes after the events recorded before it are synced and asked of the home", async () => {
    const dir = scratchDir("infinitary-outbox-answer-");
    const writer = steppedOutbox();
    const heard: string[] = [];
    const host = new SessionHost({
      tasks: new PlacedTasks(dir, undefined, writer.factory),
      factories: {},
      bind: async () => {
        throw new Error("No conversation opens in this check.");
      },
      log: () => {},
      ask: async (channel, args) => {
        if (channel !== "inf:work:events") throw new Error(`${channel} is not asked here.`);
        const [{ events }] = args as [{ events: PlacedEventRecord[] }];
        heard.push(`events ${events.map((record) => record.seq).join(",")}`);
        return { through: events.at(-1)?.seq ?? 0, kept: 0 };
      },
    });
    const internals = host as unknown as Internals;
    host.reached();
    internals.record(internals.hold(TASK), { type: "background_work_changed", count: 1 });
    await settle();
    const answered = host
      .answer("inf:session:close", [{ orderId: "close:1", task: TASK }])
      .then(() => heard.push("answer"));
    await settle();
    expect(heard).toEqual([]);
    while (writer.waiting()) writer.write();
    writer.hearAll();
    await answered;
    expect(heard).toEqual(["events 1", "answer"]);
    await host.close();
  });
});

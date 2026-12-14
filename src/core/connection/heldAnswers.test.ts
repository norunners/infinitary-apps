import { openInMemoryDatabase } from "@core/storage/db";
import { seedTask } from "@core/tasks/seedTask";
import { TaskProtocol } from "@core/tasks/taskProtocol";
import { TaskService } from "@core/tasks/taskService";
import type { DeviceGrant } from "@shared/devices";
import { afterEach, describe, expect, it } from "vitest";
import { home } from "../../../tests/helpers/connectionHome";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { dialHome } from "../devices/dial";
import { HomeLink } from "../devices/homeLink";
import type { CoreDispatch } from "../dispatcher";
import { CONTRACT_CHANGES } from "./contractChanges";
import { FramePartsReader } from "./frameParts";
import { HELD_ANSWERS, HeldAnswers } from "./heldAnswers";

/**
 * Held answers (`held-answers.md`, INF-10325 part C): a view on a slow link
 * re-read a task's record on every board, card and turn push, and almost every
 * answer was the same 121 KiB it already held (INF-10274). Each test drives the
 * real link against the real home connection over loopback TLS, with the real
 * task record behind `inf:tasks:detail`.
 */

const links: HomeLink[] = [];
afterEach(() => {
  for (const link of links.splice(0)) link.close();
});

/** A task's record as the real task protocol answers it, with a brief, notes and progress lines. */
function records() {
  const db = openInMemoryDatabase();
  let now = 1_000_000;
  const tasks = new TaskService({ db, now: () => (now += 1000), strict: true });
  const protocol = new TaskProtocol({
    tasks,
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    broadcastEvent: () => {},
    emit: () => {},
    now: () => now,
    coalesceMs: 0,
  });
  seedTask(tasks, {
    id: "harbour",
    title: "Chart the harbour soundings",
    status: "running",
    goal: "Every sounding on the harbour chart matches the survey.",
  });
  tasks.recordBrief("harbour", [
    "Goal: Every sounding on the harbour chart matches the survey.",
    "Constraints: keep the chart's existing datum; leave the lighthouse layer alone.",
  ]);
  for (let line = 1; line <= 40; line++)
    tasks.noteProgress("harbour", `Checked sounding ${line} against the survey sheet.`);
  tasks.note("harbour", "The survey sheet for the east channel is a year older.", { news: true });
  return { tasks, detail: (id: string) => protocol.detail(id) };
}

/** A view's link to `grant`, keeping every frame it heard as text with its bytes on the wire. */
function viewLink(grant: DeviceGrant, heldLimits?: { count: number; bytes: number }) {
  const heard: { text: string; bytes: number }[] = [];
  const sent: Record<string, unknown>[] = [];
  const link = new HomeLink({
    grant,
    ...(heldLimits ? { heldLimits } : {}),
    dial: async (dialing) => {
      const socket = await dialHome(dialing);
      const reader = new FramePartsReader();
      let bytes = 0;
      socket.on("message", (raw: Buffer) => {
        bytes += raw.length;
        const text = reader.read(raw);
        if (text === undefined) return;
        heard.push({ text, bytes });
        bytes = 0;
      });
      const send = socket.send.bind(socket);
      socket.send = ((data: string, ...rest: never[]) => {
        sent.push(JSON.parse(String(data)));
        return send(data, ...rest);
      }) as typeof socket.send;
      return socket;
    },
    onPush: () => {},
    retryMs: [20],
    pingMs: 60_000,
  });
  links.push(link);
  link.start();
  const results = () =>
    heard
      .map((frame) => ({ ...frame, parsed: JSON.parse(frame.text) as Record<string, unknown> }))
      .filter((frame) => frame.parsed.t === "result");
  return { link, heard, sent, results };
}

async function inReach(link: HomeLink) {
  await expect.poll(() => link.state().contact, { timeout: 4_000, interval: 10 }).toBe("in-reach");
}

describe("a read the view already holds", () => {
  it("crosses an unchanged record re-read as a result frame under 200 bytes, and hands back the record", async () => {
    const { detail } = records();
    const dispatch = (async (channel, args) => {
      if (channel === "inf:tasks:detail") return detail((args as [string])[0]);
      throw new Error(`Rejected ${channel}`);
    }) as CoreDispatch;
    const at = await home({ dispatch });
    const view = viewLink(await at.join());
    await inReach(view.link);

    const first = await view.link.invoke("inf:tasks:detail", ["harbour"]);
    const again = await view.link.invoke("inf:tasks:detail", ["harbour"]);

    const [whole, held] = view.results();
    // The record is the size a real task's is, so the whole answer is far above the bound.
    expect(whole?.bytes).toBeGreaterThan(4_000);
    expect(held?.parsed).toEqual({ t: "result", id: expect.anything(), ok: true, held: true });
    expect(held?.bytes).toBeLessThan(200);
    expect(again).toEqual(first);
    expect(again).toEqual(JSON.parse(JSON.stringify(detail("harbour"))));
  });

  it("crosses a changed record whole, then holds the newer one", async () => {
    const { tasks, detail } = records();
    const dispatch = (async (channel, args) => {
      if (channel === "inf:tasks:detail") return detail((args as [string])[0]);
      throw new Error(`Rejected ${channel}`);
    }) as CoreDispatch;
    const at = await home({ dispatch });
    const view = viewLink(await at.join());
    await inReach(view.link);

    const first = await view.link.invoke("inf:tasks:detail", ["harbour"]);
    tasks.noteProgress("harbour", "Checked the east channel against the newer sheet.");
    const changed = await view.link.invoke("inf:tasks:detail", ["harbour"]);
    const again = await view.link.invoke("inf:tasks:detail", ["harbour"]);

    const [, second, third] = view.results();
    expect(second?.parsed.held).toBeUndefined();
    expect(second?.parsed.value).toEqual(changed);
    expect(changed).not.toEqual(first);
    expect(third?.parsed.held).toBe(true);
    expect(again).toEqual(changed);
    expect(again).toEqual(JSON.parse(JSON.stringify(detail("harbour"))));
  });

  it("names no digest to a home that does not list the change, which answers every read whole", async () => {
    const { detail } = records();
    const dispatch = (async (channel, args) => {
      if (channel === "inf:tasks:detail") return detail((args as [string])[0]);
      throw new Error(`Rejected ${channel}`);
    }) as CoreDispatch;
    const at = await home({
      dispatch,
      changes: CONTRACT_CHANGES.names.filter((name) => name !== HELD_ANSWERS),
    });
    const view = viewLink(await at.join());
    await inReach(view.link);

    const first = await view.link.invoke("inf:tasks:detail", ["harbour"]);
    const again = await view.link.invoke("inf:tasks:detail", ["harbour"]);

    const asked = view.sent.filter((frame) => frame.t === "invoke");
    expect(asked).toHaveLength(2);
    for (const frame of asked) expect(frame).not.toHaveProperty("held");
    expect(view.results().map((frame) => frame.parsed.held)).toEqual([undefined, undefined]);
    expect(again).toEqual(first);
  });
});

/** The property test's fixed seed and length; a wider local run raises the cases. */
const HELD_SEED = 0x4e1d;
const HELD_CASES = 60;
const READS_PER_CASE = 12;

/**
 * An answer a read may get: shapes real answers take (records, rows, words),
 * widened to JSON's edges - keys that read as numbers, `__proto__`, characters
 * outside the basic plane and a lone surrogate, numbers JSON writes in
 * exponent form, an empty value and absent fields.
 */
function answerFrom(next: () => number, depth = 0): unknown {
  const pick = Math.floor(next() * (depth > 2 ? 5 : 8));
  if (pick === 0) return pickFrom(next, [0, -0, 1e21, 1.5e-7, 2 ** 53, -42, Math.PI, 0.1 + 0.2]);
  if (pick === 1) return pickFrom(next, ["", "harbour", "sounding 🌊 east", "\ud800", 'a"b\\c\n']);
  if (pick === 2) return pickFrom(next, [true, false, null]);
  if (pick === 3) return "x".repeat(Math.floor(next() * 2_000));
  if (pick === 4) return undefined;
  if (pick === 5)
    return Array.from({ length: Math.floor(next() * 6) }, () => answerFrom(next, depth + 1));
  const keys = ["id", "title", "2", "10", "__proto__", "notes", "été"];
  const record: Record<string, unknown> = {};
  for (const key of keys)
    if (next() < 0.5)
      Object.defineProperty(record, key, {
        value: answerFrom(next, depth + 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
  return record;
}

describe("formal verification: a held answer gives the view exactly the value the home would have sent", () => {
  // Rule (property): for every sequence of reads over a few channels and arguments, whose
  // answers repeat, change, go absent or outgrow the link's bounds, and with up to four reads
  // of the same keys in flight at once, every value the real link resolves equals the value
  // the home built for that read, as a whole result frame carries it.
  // A property test: answers range over all of JSON, too many for a bounded check, and the rule
  // is about values, not orders across actors.
  it("resolves every read, held or whole, as the JSON the home would have sent", async () => {
    const next = seededRandom(HELD_SEED);
    // The home answers each read in the order it heard them, the next answer in line.
    const answers: unknown[] = [];
    const dispatch = (async () => answers.shift()) as CoreDispatch;
    const at = await home({ dispatch });
    // Small bounds, so cases run past the count and the bytes the link keeps.
    const limits = { count: 3, bytes: 6_000 };
    const view = viewLink(await at.join(), limits);
    await inReach(view.link);
    const reads: [string, unknown[]][] = [
      ["inf:tasks:detail", ["harbour"]],
      ["inf:tasks:detail", ["lighthouse"]],
      ["inf:tasks:crewmate", ["harbour"]],
      ["inf:tasks:board", [{ closed: false }]],
      ["inf:feed:recent", []],
    ];
    for (let round = 0; round < HELD_CASES; round++) {
      const choices = Array.from({ length: 3 }, () => answerFrom(next));
      for (let step = 0; step < READS_PER_CASE; step++) {
        // One to four reads asked together, before any is answered.
        const batch = Array.from({ length: 1 + Math.floor(next() * 4) }, () => {
          const [channel, args] = pickFrom(next, reads);
          const answer = pickFrom(next, choices);
          answers.push(answer);
          return {
            channel,
            expected: JSON.parse(JSON.stringify({ value: answer })).value as unknown,
            got: view.link.invoke(channel, args),
          };
        });
        for (const [at, read] of batch.entries()) {
          const got = await read.got;
          const where = `case ${round}, read ${step}.${at} of ${read.channel}`;
          expect(got, where).toEqual(read.expected);
          expect(JSON.stringify(got), where).toBe(JSON.stringify(read.expected));
        }
      }
    }
    // The run reached the held path, not only whole answers.
    const held = view.results().filter((frame) => frame.parsed.held).length;
    expect(held).toBeGreaterThan(HELD_CASES);
  }, 60_000);

  it("keeps at most the answers and bytes its bounds name, whatever answers come", () => {
    const next = seededRandom(HELD_SEED);
    const limits = { count: 3, bytes: 6_000 };
    const kept = new HeldAnswers(limits);
    for (let step = 0; step < HELD_CASES * READS_PER_CASE; step++) {
      const read = kept.read("inf:tasks:detail", [String(Math.floor(next() * 6))]);
      read.answered({ value: answerFrom(next) });
      const texts = kept.texts();
      expect(texts.length).toBeLessThanOrEqual(limits.count);
      const bytes = texts.reduce((sum, text) => sum + Buffer.byteLength(text), 0);
      expect(bytes).toBeLessThanOrEqual(limits.bytes);
    }
  });
});

import * as fs from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { steppedOutbox } from "../../../tests/helpers/steppedOutbox";
import {
  type OutboxNews,
  type OutboxOrder,
  OutboxWriter,
  outboxThread,
  outboxWriterCore,
} from "./outboxWriter";

// Intent: #740 (INF-10486, part outbox-writer-thread): the outbox's appends,
// syncs and trims run on one writer thread, in order per task; records that
// arrive during a task's sync go in its next one, so a burst costs one sync
// per task, not one per event; a stop leaves every recorded event on disk.

/** One event's line as `PlacedTasks.keepEvents` writes it. */
const line = (seq: number) =>
  `${JSON.stringify({ seq, at: 1_796_000_000_000 + seq, event: { type: "turn_end", taskId: "t" } })}\n`;

const seqs = (file: string) =>
  fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((text) => (JSON.parse(text) as { seq: number }).seq);

/** The real file system, counting syncs, and failing one write once it has written its bytes. */
function countingFs(failNextWrite = { armed: false }) {
  const counts = { fsync: 0 };
  const io = {
    ...fs,
    fsyncSync: (fd: number) => {
      counts.fsync++;
      fs.fsyncSync(fd);
    },
    writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => {
      fs.writeFileSync(...args);
      if (failNextWrite.armed && typeof args[0] === "number") {
        failNextWrite.armed = false;
        throw Object.assign(new Error("ENOSPC: no space left on device, write"), {
          code: "ENOSPC",
        });
      }
    },
  } as typeof fs;
  return { io, counts };
}

describe("the outbox's writer", () => {
  it("writes a burst asked of one task during its sync in one sync, in order", () => {
    const dir = scratchDir("infinitary-outbox-burst-");
    const file = join(dir, "outbox.jsonl");
    const { io, counts } = countingFs();
    const news: OutboxNews[] = [];
    const core = outboxWriterCore(io, (word) => news.push(word));
    for (let seq = 1; seq <= 40; seq++)
      core.receive({ kind: "append", id: seq, file, lines: line(seq), through: seq });
    expect(core.next()).toBe(true);
    expect(counts.fsync).toBe(1);
    expect(seqs(file)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
    expect(news).toEqual([
      { kind: "synced", file, through: 40 },
      { kind: "done", file, id: 40 },
    ]);
    expect(core.next()).toBe(false);
  });

  it("takes back a write that failed and writes it once when tried again", () => {
    const dir = scratchDir("infinitary-outbox-failed-");
    const file = join(dir, "outbox.jsonl");
    const fail = { armed: false };
    const { io } = countingFs(fail);
    const news: OutboxNews[] = [];
    let now = 0;
    const core = outboxWriterCore(
      io,
      (word) => news.push(word),
      () => now,
      1_000,
    );
    core.receive({ kind: "append", id: 1, file, lines: line(1), through: 1 });
    core.next();
    fail.armed = true;
    core.receive({ kind: "append", id: 2, file, lines: line(2), through: 2 });
    core.next();
    expect(news.at(-1)).toMatchObject({ kind: "failed", file });
    expect(seqs(file)).toEqual([1]);
    // Not before its wait; then once, with what was asked meanwhile.
    core.receive({ kind: "append", id: 3, file, lines: line(3), through: 3 });
    expect(core.next()).toBe(false);
    expect(core.wait()).toBe(1_000);
    now = 1_000;
    expect(core.next()).toBe(true);
    expect(seqs(file)).toEqual([1, 2, 3]);
    expect(news.at(-2)).toEqual({ kind: "synced", file, through: 3 });
  });

  it("trims to the home's kept number and keeps the newest line unless told to let all go", () => {
    const dir = scratchDir("infinitary-outbox-trim-");
    const file = join(dir, "outbox.jsonl");
    const core = outboxWriterCore(fs, () => {});
    core.receive({ kind: "append", id: 1, file, lines: line(1) + line(2) + line(3), through: 3 });
    core.receive({ kind: "trim", id: 2, file, kept: 2, keepNewest: true });
    core.next();
    expect(seqs(file)).toEqual([3]);
    core.receive({ kind: "trim", id: 3, file, kept: 3, keepNewest: true });
    core.next();
    expect(seqs(file)).toEqual([3]);
    core.receive({ kind: "trim", id: 4, file, kept: 3, keepNewest: false });
    core.next();
    expect(fs.readFileSync(file, "utf8")).toBe("");
  });

  it("saves the task's state after the events asked before it", () => {
    const dir = scratchDir("infinitary-outbox-state-");
    const file = join(dir, "outbox.jsonl");
    const to = join(dir, "state.json");
    const order: string[] = [];
    const io = {
      ...fs,
      fsyncSync: (fd: number) => {
        order.push("sync");
        fs.fsyncSync(fd);
      },
      renameSync: (from: fs.PathLike, into: fs.PathLike) => {
        order.push(`rename ${String(into).endsWith("state.json") ? "state" : "outbox"}`);
        fs.renameSync(from, into);
      },
    } as typeof fs;
    const core = outboxWriterCore(io, () => {});
    core.receive({ kind: "state", id: 1, file, to, text: '{"seq":0}\n' });
    core.receive({ kind: "append", id: 2, file, lines: line(1), through: 1 });
    core.receive({ kind: "state", id: 3, file, to, text: '{"seq":1}\n' });
    core.next();
    expect(order).toEqual(["sync", "rename state"]);
    expect(fs.readFileSync(to, "utf8")).toBe('{"seq":1}\n');
  });

  it("writes on a thread of its own and leaves every event asked on disk at its close", async () => {
    const dir = scratchDir("infinitary-outbox-thread-");
    const file = join(dir, "outbox.jsonl");
    const synced: number[] = [];
    const writer = new OutboxWriter({
      synced: (_file, through) => synced.push(through),
      failed: (_file, message) => {
        throw new Error(message);
      },
      written: () => {},
    });
    for (let seq = 1; seq <= 500; seq++) writer.append(file, line(seq), seq);
    await writer.close();
    expect(seqs(file)).toEqual(Array.from({ length: 500 }, (_, i) => i + 1));
    expect(synced.at(-1)).toBe(500);
    // A burst asked while the thread writes goes in fewer syncs than events.
    expect(synced.length).toBeLessThan(500);
    // A later order starts another thread.
    writer.append(file, line(501), 501);
    await writer.idle(file);
    expect(seqs(file).at(-1)).toBe(501);
    await writer.close();
  });

  it("asks a new writer for every order not done when its thread stops on its own", async () => {
    const dir = scratchDir("infinitary-outbox-lost-");
    const file = join(dir, "outbox.jsonl");
    const failures: string[] = [];
    let starts = 0;
    const writer = new OutboxWriter(
      { synced: () => {}, failed: (_file, why) => failures.push(why), written: () => {} },
      (news, lost) => {
        starts++;
        if (starts === 1) {
          // The first thread takes the order, then stops before writing it.
          return {
            send: (_order: OutboxOrder) => queueMicrotask(() => lost("the outbox writer stopped")),
            close: async () => {},
          };
        }
        return outboxThread(news, lost);
      },
    );
    writer.append(file, line(1), 1);
    // The wait ends at the loss, as at a failed write, not at the new writer's write.
    await writer.idle(file);
    expect(starts).toBe(1);
    await writer.close();
    expect(failures).toEqual(["the outbox writer stopped"]);
    expect(starts).toBe(2);
    expect(seqs(file)).toEqual([1]);
  });
  // Intent: #740 review: a removal or an order's answer that waits for the
  // outbox never waits on a full disk, nor on events asked after it.
  it("ends a wait at a failed write or at the orders asked before it, and forgets a removed task's writes", async () => {
    const dir = scratchDir("infinitary-outbox-wait-");
    const file = join(dir, "outbox.jsonl");
    const fail = { armed: true };
    const stepped = steppedOutbox(countingFs(fail).io);
    const writer = new OutboxWriter(
      { synced: () => {}, failed: () => {}, written: () => {} },
      stepped.factory,
    );
    let waited = false;
    writer.append(file, line(1), 1);
    const failing = writer.idle(file).then(() => (waited = true));
    stepped.write();
    stepped.hearAll();
    await failing;
    expect(waited).toBe(true);
    expect(seqs(file)).toEqual([]);

    // Event 1 is written again; asked after the wait began, event 2 does not hold it.
    stepped.write();
    let done = false;
    const before = writer.idle(file).then(() => (done = true));
    writer.append(file, line(2), 2);
    stepped.hearAll();
    await before;
    expect(done).toBe(true);
    expect(seqs(file)).toEqual([1]);
    stepped.write();
    stepped.hearAll();
    expect(seqs(file)).toEqual([1, 2]);

    // A removal drops what still waits, and nothing more of it is written.
    writer.append(file, line(3), 3);
    const forgotten = writer.forget(file);
    stepped.hearAll();
    await forgotten;
    expect(stepped.waiting()).toBe(false);
    await writer.close();
    expect(seqs(file)).toEqual([1, 2]);
  });
});

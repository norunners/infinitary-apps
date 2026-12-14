import { Worker } from "node:worker_threads";

/**
 * The thread that writes every task's outbox on a computer that runs work
 * (`PlacedTasks`, docs/helper.md "Holding a conversation"): its appends, its
 * syncs to disk and its trims, and the task's `state.json` after them, in
 * order per task, so none of them costs the helper's main thread, where a
 * crew's event stream is read and every resource reading and shell claim is
 * answered (#740).
 *
 * - One task's writes go in the order they were asked, and what is asked of
 *   it while one of its writes runs goes into its next one: a burst costs
 *   one sync per task, not one per event. Each write appends first, trims
 *   next and saves the newest state asked last, so a state never names an
 *   event its outbox does not hold yet.
 * - The thread calls the file system itself, never through Node's shared
 *   file pool, so 30 files waiting on a sync hold up no other file read.
 * - A line is said synced only once it is on disk; a write that fails is
 *   taken back and tried again later, so no line is written twice.
 * - A trim keeps the file's newest line even when the home keeps it, so the
 *   newest event number is never lost with it.
 */

/** What the main thread asks of the writer, numbered in the order it asks. */
export type OutboxOrder =
  | { kind: "append"; id: number; file: string; lines: string; through: number }
  | { kind: "trim"; id: number; file: string; kept: number; keepNewest: boolean }
  /** The task's state, written whole to `to` and moved into place, unsynced as before. */
  | { kind: "state"; id: number; file: string; to: string; text: string }
  /** Its task goes: what waits for the file is dropped, after any write of it already running. */
  | { kind: "forget"; id: number; file: string };

/** What the writer tells the main thread. */
export type OutboxNews =
  /** Every line asked up to event `through` is on disk. */
  | { kind: "synced"; file: string; through: number }
  /** Every order up to `id` is done, forgotten, or its folder is gone. */
  | { kind: "done"; file: string; id: number }
  /** A write failed and is tried again later. */
  | { kind: "failed"; file: string; message: string };

/** The writer itself, as the thread runs it, or a test steps it. */
export type OutboxWriterCore = {
  receive(order: OutboxOrder): void;
  /** Writes one file's waiting orders; false when none may be written now. */
  next(): boolean;
  /** Tries each file's waiting orders once more, retry wait or not. */
  drain(): void;
  /** Milliseconds until a failed file may be tried again; -1 when none waits. */
  wait(): number;
};

/** How long a write that failed waits before it is tried again. */
export const OUTBOX_RETRY_MS = 1_000;

/**
 * The writer's code, as plain JavaScript a worker thread evaluates
 * (`new Worker(..., { eval: true })`), like `runForce.ts`'s reading: it
 * needs no built file of its own, and no build tool's helper can reach into it.
 */
const CORE = String.raw`
function outboxWriter(fs, post, now, retryMs) {
  const files = new Map();
  const turn = [];
  const waiting = (entry) => entry.lines !== "" || entry.trim !== null || entry.state !== null;
  function entryOf(file) {
    let entry = files.get(file);
    if (!entry) {
      entry = { lines: "", through: 0, trim: null, state: null, id: 0, ended: false, retryAt: 0 };
      files.set(file, entry);
    }
    return entry;
  }
  function receive(order) {
    if (order.kind === "forget") {
      files.delete(order.file);
      const at = turn.indexOf(order.file);
      if (at !== -1) turn.splice(at, 1);
      post({ kind: "done", file: order.file, id: order.id });
      return;
    }
    const entry = entryOf(order.file);
    if (!waiting(entry)) turn.push(order.file);
    entry.id = Math.max(entry.id, order.id);
    if (order.kind === "append") {
      entry.lines += order.lines;
      entry.through = Math.max(entry.through, order.through);
    } else if (order.kind === "state") {
      entry.state = { to: order.to, text: order.text };
    } else if (!entry.trim || order.kept >= entry.trim.kept) {
      // A later trim covers an earlier one: lines appended between them are
      // newer than anything either keeps, so one trim after both is the same.
      entry.trim = { kept: order.kept, keepNewest: order.keepNewest };
    }
  }
  function append(file, entry, lines) {
    const fd = fs.openSync(file, "a+", 0o600);
    let size = -1;
    try {
      size = fs.fstatSync(fd).size;
      let text = lines;
      if (!entry.ended && size > 0) {
        // A stop cut the last line short: the new lines start on a fresh one.
        const last = Buffer.alloc(1);
        fs.readSync(fd, last, 0, 1, size - 1);
        if (last[0] !== 10) text = "\n" + lines;
      }
      fs.writeFileSync(fd, text);
      fs.fsyncSync(fd);
      entry.ended = true;
    } catch (error) {
      // Taken back, so the next try never writes a line twice.
      if (size >= 0) {
        try {
          fs.ftruncateSync(fd, size);
        } catch {}
      }
      throw error;
    } finally {
      fs.closeSync(fd);
    }
  }
  function rewrite(file, entry, trim) {
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch (error) {
      if (error && error.code === "ENOENT") return;
      throw error;
    }
    const lines = [];
    let newest = null;
    let last = 0;
    for (const line of text.split("\n")) {
      if (!line) continue;
      let value;
      try {
        value = JSON.parse(line);
      } catch {
        continue;
      }
      // A line cut short, or one a failed write left twice, goes.
      if (!value || typeof value !== "object" || !Number.isInteger(value.seq) || value.seq <= last)
        continue;
      last = value.seq;
      newest = line;
      if (value.seq > trim.kept) lines.push(line);
    }
    if (trim.keepNewest && lines.length === 0 && newest !== null) lines.push(newest);
    const next = file + ".next";
    const fd = fs.openSync(next, "w", 0o600);
    try {
      fs.writeFileSync(fd, lines.map((line) => line + "\n").join(""));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(next, file);
    entry.ended = true;
  }
  function save(state) {
    const next = state.to + ".next";
    fs.writeFileSync(next, state.text, { mode: 0o600 });
    fs.renameSync(next, state.to);
  }
  function write(file, entry) {
    const lines = entry.lines;
    const through = entry.through;
    const trim = entry.trim;
    const state = entry.state;
    const id = entry.id;
    entry.lines = "";
    entry.trim = null;
    entry.state = null;
    let appended = false;
    try {
      if (lines !== "") {
        append(file, entry, lines);
        appended = true;
      }
      if (trim) rewrite(file, entry, trim);
      if (state) save(state);
    } catch (error) {
      if (appended) post({ kind: "synced", file, through });
      if (error && error.code === "ENOENT") {
        // Its folder is gone with its task: nothing of it is written again.
        files.delete(file);
        post({ kind: "done", file, id });
        return;
      }
      if (!appended) entry.lines = lines + entry.lines;
      if (trim && (!entry.trim || trim.kept > entry.trim.kept)) entry.trim = trim;
      if (state && !entry.state) entry.state = state;
      entry.retryAt = now() + retryMs;
      turn.push(file);
      post({ kind: "failed", file, message: error && error.message ? error.message : String(error) });
      return;
    }
    if (appended) post({ kind: "synced", file, through });
    post({ kind: "done", file, id });
  }
  function next() {
    const at = now();
    for (let i = 0; i < turn.length; i++) {
      const file = turn[i];
      const entry = files.get(file);
      if (entry.retryAt > at) continue;
      turn.splice(i, 1);
      write(file, entry);
      return true;
    }
    return false;
  }
  function drain() {
    for (const file of turn.splice(0)) {
      const entry = files.get(file);
      entry.retryAt = 0;
      write(file, entry);
    }
  }
  function wait() {
    if (turn.length === 0) return -1;
    const at = now();
    let soonest = Infinity;
    for (const file of turn) soonest = Math.min(soonest, files.get(file).retryAt);
    return Math.max(0, soonest - at);
  }
  return { receive, next, drain, wait };
}
`;

const THREAD = `
const { parentPort, workerData } = require("node:worker_threads");
const writer = outboxWriter(require("node:fs"), (news) => parentPort.postMessage(news), Date.now, workerData.retryMs);
let scheduled = false;
let timer = null;
function schedule() {
  if (scheduled) return;
  scheduled = true;
  setImmediate(work);
}
// One file per turn of this thread's loop: what is asked meanwhile arrives
// between turns and joins that file's next write.
function work() {
  scheduled = false;
  if (writer.next()) return schedule();
  const wait = writer.wait();
  if (wait >= 0 && !timer)
    timer = setTimeout(() => {
      timer = null;
      schedule();
    }, wait);
}
parentPort.on("message", (order) => {
  if (order.kind === "close") {
    if (timer) clearTimeout(timer);
    writer.drain();
    parentPort.postMessage({ kind: "closed" });
    parentPort.close();
    return;
  }
  writer.receive(order);
  schedule();
});
`;

/** The writer's code for a test to step on its own thread, with the real file system. */
export function outboxWriterCore(
  fs: typeof import("node:fs"),
  post: (news: OutboxNews) => void,
  now: () => number = Date.now,
  retryMs: number = OUTBOX_RETRY_MS,
): OutboxWriterCore {
  // i18n-exempt: the writer's own source, which no person reads
  return new Function(`${CORE}\nreturn outboxWriter;`)()(fs, post, now, retryMs);
}

/** Where the main thread's orders go: the writer thread, or a test's stepped writer. */
export type OutboxTransport = {
  send(order: OutboxOrder): void;
  /** Resolves once every order sent is tried, then lets the writer go. */
  close(): Promise<void>;
};

export type OutboxTransportFactory = (
  news: (news: OutboxNews) => void,
  lost: (why: string) => void,
) => OutboxTransport;

/** The writer on a worker thread of its own. */
export const outboxThread: OutboxTransportFactory = (news, lost) => {
  const worker = new Worker(`${CORE}\n${THREAD}`, {
    eval: true,
    workerData: { retryMs: OUTBOX_RETRY_MS },
  });
  // It holds nothing open: the helper's stop drains it (`close`), and a
  // process that ends without one keeps what was synced, as after a crash.
  worker.unref();
  let closing: (() => void) | undefined;
  let ended = false;
  worker.on("message", (message: OutboxNews | { kind: "closed" }) => {
    if (message.kind === "closed") closing?.();
    else news(message);
  });
  worker.on("error", (error) => {
    if (!closing) lost(error.message);
  });
  worker.on("exit", () => {
    ended = true;
    if (closing) closing();
    // i18n-exempt: a line in this computer's own log, read in English like its others
    else lost("the outbox writer stopped");
  });
  return {
    send: (order) => worker.postMessage(order),
    close: () =>
      ended
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            closing = resolve;
            worker.postMessage({ kind: "close" });
          }),
  };
};

/**
 * The main thread's side of the writer: it numbers each order, keeps every
 * order not yet done, and starts a writer again with those orders if one
 * stops on its own, so a line asked is written even then.
 */
export class OutboxWriter {
  private transport: OutboxTransport | undefined;
  private id = 0;
  /** Each file's orders sent and not yet done, oldest first. */
  private readonly open = new Map<string, OutboxOrder[]>();
  /** Each wait for the orders asked of a file, or of every file, up to the order `upTo`. */
  private idles: { file: string | undefined; upTo: number; resolve: () => void }[] = [];
  private restart: NodeJS.Timeout | undefined;

  constructor(
    private readonly listener: {
      synced(file: string, through: number): void;
      /** A write failed, or the writer stopped on its own (no file); either is tried again. */
      failed(file: string | undefined, message: string): void;
      /** Every order asked of the file so far is done, or its folder is gone. */
      written(file: string): void;
    },
    private readonly factory: OutboxTransportFactory = outboxThread,
  ) {}

  state(file: string, to: string, text: string): void {
    this.send({ kind: "state", id: ++this.id, file, to, text });
  }

  append(file: string, lines: string, through: number): void {
    this.send({ kind: "append", id: ++this.id, file, lines, through });
  }

  trim(file: string, kept: number, keepNewest: boolean): void {
    this.send({ kind: "trim", id: ++this.id, file, kept, keepNewest });
  }

  /**
   * Resolves once every order asked of `file`, or of every file, so far is
   * done, or a write of it failed: a failed write is tried again later, and
   * nothing waits on a full disk for it. Orders asked later are not waited
   * for, so a task streaming events never holds the wait.
   */
  idle(file?: string): Promise<void> {
    const idle = { file, upTo: this.id, resolve: () => {} };
    if (this.settled(idle)) return Promise.resolve();
    return new Promise((resolve) => this.idles.push({ ...idle, resolve }));
  }

  /** What waits for the file is dropped, after any write of it already running; resolves once it is. */
  forget(file: string): Promise<void> {
    this.open.delete(file);
    this.send({ kind: "forget", id: ++this.id, file });
    return this.idle(file);
  }

  /** Every order asked is tried once more, then the writer lets go; a later order starts another. */
  async close(): Promise<void> {
    if (this.restart) {
      clearTimeout(this.restart);
      this.restart = undefined;
      this.start();
    }
    const transport = this.transport;
    this.transport = undefined;
    await transport?.close();
  }

  private send(order: OutboxOrder): void {
    const open = this.open.get(order.file);
    if (open) open.push(order);
    else this.open.set(order.file, [order]);
    if (this.restart) return;
    // A writer starting sends every open order, this one among them.
    if (this.transport) this.transport.send(order);
    else this.start();
  }

  private start(): void {
    const transport = this.factory(
      (news) => this.heard(news),
      (why) => {
        if (this.transport !== transport) return;
        this.transport = undefined;
        this.listener.failed(undefined, why);
        // As a failed write: nothing waits for the writer started again.
        this.wake(() => true);
        // Started again a little later, with every order not yet done.
        this.restart ??= setTimeout(() => {
          this.restart = undefined;
          this.start();
        }, OUTBOX_RETRY_MS);
      },
    );
    this.transport = transport;
    for (const orders of this.open.values()) for (const order of orders) transport.send(order);
  }

  private heard(news: OutboxNews): void {
    if (news.kind === "synced") {
      this.listener.synced(news.file, news.through);
      return;
    }
    if (news.kind === "failed") {
      this.listener.failed(news.file, news.message);
      this.wake((idle) => idle.file === news.file || this.settled(idle));
      return;
    }
    const open = this.open.get(news.file)?.filter((order) => order.id > news.id);
    if (open?.length) this.open.set(news.file, open);
    else {
      this.open.delete(news.file);
      this.listener.written(news.file);
    }
    this.wake((idle) => this.settled(idle));
  }

  private settled(idle: { file: string | undefined; upTo: number }): boolean {
    const files =
      idle.file === undefined ? [...this.open.values()] : [this.open.get(idle.file) ?? []];
    return files.every((orders) => orders.every((order) => order.id > idle.upTo));
  }

  private wake(done: (idle: { file: string | undefined; upTo: number }) => boolean): void {
    const idles = this.idles;
    this.idles = [];
    for (const idle of idles) {
      if (done(idle)) idle.resolve();
      else this.idles.push(idle);
    }
  }
}

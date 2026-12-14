import { EventEmitter } from "node:events";
import { channelIn } from "@shared/codeNames";
import { PACKAGE_ORDER_PASSWORD_MAX, WORK_PACKAGE_ORDER } from "@shared/workUpdate";
import { describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { FramePartsReader } from "./frameParts";
import { replacedFrame } from "./journal";
import { type FrameAbout, LEAST_TRIP_MS, Outbox } from "./outbox";

/**
 * A socket that records what the outbox writes and pings, and answers only
 * when the test says, as a device on a slow link does.
 */
class Recorded extends EventEmitter {
  readyState: number = WebSocket.OPEN;
  readonly pieces: { data: Buffer; fin: boolean; done?: (error?: Error) => void }[] = [];
  readonly pings: string[] = [];
  /** How many pieces had been written when each ping went: what its pong says arrived. */
  readonly pingedAfter: number[] = [];

  send(data: Buffer, options: { binary: boolean; fin: boolean }, done?: (error?: Error) => void) {
    expect(options.binary).toBe(false);
    this.pieces.push({ data: Buffer.from(data), fin: options.fin, ...(done ? { done } : {}) });
  }

  ping(data: string) {
    this.pings.push(data);
    this.pingedAfter.push(this.pieces.length);
  }

  answer(name: string) {
    this.emit("pong", Buffer.from(name));
  }

  /** Answers every ping it has seen until nothing more is written. */
  answerAll(): void {
    let answered = 0;
    while (answered < this.pings.length) this.answer(this.pings[answered++] as string);
  }

  bytes(): number {
    return this.pieces.reduce((total, piece) => total + piece.data.length, 0);
  }

  close() {
    this.readyState = WebSocket.CLOSED;
    this.emit("close");
  }
}

/**
 * The frames a device reads from what the outbox wrote: a device that reads
 * parts joins them (`FramePartsReader`); one that does not joins each
 * message's fragments up to the one that finishes it.
 */
function framesRead(socket: Recorded, parts: boolean, pieces = socket.pieces.length): string[] {
  const frames: string[] = [];
  const reader = new FramePartsReader();
  let fragments: Buffer[] = [];
  for (const piece of socket.pieces.slice(0, pieces)) {
    if (parts) {
      const frame = reader.read(piece.data);
      if (frame !== undefined) frames.push(frame);
      continue;
    }
    fragments.push(piece.data);
    if (!piece.fin) continue;
    frames.push(Buffer.concat(fragments).toString("utf8"));
    fragments = [];
  }
  return frames;
}

const push = (seq: number, channel: string, bytes: number) => ({
  text: JSON.stringify({ t: "push", seq, channel, payload: "p".repeat(bytes) }),
  about: { seq, channel, spelling: "inf" } as FrameAbout,
});
const result = (id: number, bytes: number) => ({
  text: JSON.stringify({ t: "result", id, ok: true, value: "r".repeat(bytes) }),
  about: "result" as FrameAbout,
});

function outbox(options: { pieceBytes: number; aheadTrips: number; aheadBytes?: number }) {
  let now = 1_000;
  const socket = new Recorded();
  const out = new Outbox(socket as unknown as WebSocket, {
    aheadBytes: Number.POSITIVE_INFINITY,
    ...options,
    now: () => now,
  });
  return {
    socket,
    out,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("the outbox that paces what the home writes to a device", () => {
  it("writes a long frame in pieces of whole characters, the last finishing it and hearing it went", () => {
    const { socket, out } = outbox({ pieceBytes: 8, aheadTrips: 2 });
    const text = "harbour € tide 😀 pilot é ".repeat(20);
    let heard = 0;
    out.send(text, () => heard++);
    socket.answerAll();

    expect(out.waiting).toBe(0);
    expect(Buffer.concat(socket.pieces.map((piece) => piece.data)).toString("utf8")).toBe(text);
    expect(socket.pieces.length).toBeGreaterThan(text.length / 64);
    expect(socket.pieces.map((piece) => piece.fin).filter(Boolean)).toHaveLength(1);
    expect(socket.pieces.at(-1)?.fin).toBe(true);
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for (const piece of socket.pieces) expect(() => decoder.decode(piece.data)).not.toThrow();
    expect(socket.pieces.filter((piece) => piece.done)).toHaveLength(1);
    socket.pieces.at(-1)?.done?.();
    expect(heard).toBe(1);
  });

  it("sends a device that reads parts each piece of a long frame as a whole message after its length", () => {
    const { socket, out } = outbox({ pieceBytes: 8, aheadTrips: 2 });
    out.parts = true;
    const text = "harbour € tide 😀 pilot é ".repeat(20);
    let heard = 0;
    out.send(text, () => heard++);
    out.send("short");
    socket.answerAll();

    const [header, ...rest] = socket.pieces;
    expect(JSON.parse(header?.data.toString("utf8") ?? "")).toEqual({
      t: "parts",
      bytes: Buffer.byteLength(text),
    });
    expect(socket.pieces.every((piece) => piece.fin)).toBe(true);
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for (const piece of rest) expect(() => decoder.decode(piece.data)).not.toThrow();
    // A frame no longer than one piece still goes whole, with no header.
    expect(rest.at(-1)?.data.toString("utf8")).toBe("short");
    expect(socket.pieces.filter((piece) => piece.done)).toHaveLength(1);
    for (const piece of socket.pieces) piece.done?.();
    expect(heard).toBe(1);

    const reader = new FramePartsReader();
    const read = socket.pieces.map((piece) => reader.read(piece.data));
    expect(read.filter((frame) => frame !== undefined)).toEqual([text, "short"]);
    expect(reader.joined).toBe(1);
  });

  it("sends only one piece ahead of a device that has not answered, and the next once it does", () => {
    const { socket, out, advance } = outbox({ pieceBytes: 4, aheadTrips: 1 });
    out.send("a".repeat(40));
    expect(socket.bytes()).toBe(4);
    expect(socket.pings).toEqual(["1"]);
    expect(out.waiting).toBe(36);
    expect(out.unanswered).toBe(4);

    // A slow device: four bytes a second over a one-second round trip is four bytes in one round trip's lead.
    advance(1_000);
    socket.answer("1");
    expect(socket.bytes()).toBe(8);
    expect(socket.pings).toEqual(["1", "2"]);
    expect(out.unanswered).toBe(4);
  });

  it("lets more go ahead as the answers measure a faster link, growing by at most what was answered", () => {
    const { socket, out, advance } = outbox({ pieceBytes: 4, aheadTrips: 2 });
    out.send("a".repeat(4_000));
    const leads: number[] = [];
    for (let round = 0; round < 5; round++) {
      advance(1);
      socket.answer(socket.pings.at(-1) as string);
      leads.push(out.unanswered);
    }
    expect(leads).toEqual([8, 16, 32, 64, 128]);

    // Then the link slows to four bytes a second: the lead falls back to one piece.
    advance(32_000);
    socket.answer(socket.pings.at(-1) as string);
    expect(out.unanswered).toBe(4);
  });

  // INF-5155 review: two seconds of a link faster than about 16 MiB/s passed
  // the home's 32 MiB limit by itself, so a fast computer was cut as behind.
  it("lets no more than its most go ahead, however fast the answers measure the link", () => {
    const { socket, out, advance } = outbox({ pieceBytes: 4, aheadTrips: 2, aheadBytes: 48 });
    out.send("a".repeat(4_000));
    const leads: number[] = [];
    for (let round = 0; round < 6; round++) {
      advance(1);
      socket.answer(socket.pings.at(-1) as string);
      leads.push(out.unanswered);
    }
    expect(leads).toEqual([8, 16, 32, 48, 48, 48]);
  });

  it("takes a pong for its ping and every one before it, and one naming no ping for the oldest", () => {
    const { socket, out, advance } = outbox({ pieceBytes: 4, aheadTrips: 2 });
    out.send("a".repeat(400));
    advance(1);
    socket.answer("1");
    expect(socket.pings).toEqual(["1", "2", "3"]);
    expect(out.unanswered).toBe(8);

    // The device answers only the newest ping it read: both are answered for.
    advance(1);
    socket.answer("3");
    expect(out.unanswered).toBe(16);
    const answered = () => 400 - out.waiting - out.unanswered;
    const before = answered();

    // A pong naming no ping, as a device answering an empty ping would send, answers the oldest: one piece.
    advance(1);
    socket.answer("");
    expect(answered()).toBe(before + 4);
  });

  it("names everything written in the heartbeat's ping, so its pong answers for it", () => {
    const { socket, out, advance } = outbox({ pieceBytes: 1_000, aheadTrips: 2 });
    out.send("small");
    expect(socket.pings).toEqual([]);
    out.mark();
    expect(socket.pings).toEqual(["1"]);
    advance(10);
    socket.answer("1");
    expect(out.unanswered).toBe(0);
  });

  // INF-7084: a removed phone hears `unpaired` after the frame being written, never behind a queue meant for it.
  it("sends its last frame after the frame being written, in place of those not yet begun, and nothing after", async () => {
    const { socket, out } = outbox({ pieceBytes: 4, aheadTrips: 2 });
    out.parts = true;
    const heard: string[] = [];
    const hear = (name: string) => (error?: Error) =>
      heard.push(`${name}: ${error?.message ?? "sent"}`);
    out.send("harbour pilot", hear("being written"));
    out.send("tide table", hear("waiting"));
    // Only the first frame's length has gone ahead of an answer, so the rest of it waits behind it.
    expect(socket.pieces).toHaveLength(1);

    out.last('{"t":"unpaired"}');
    out.send("after", hear("after"));
    socket.answerAll();
    for (const piece of socket.pieces) piece.done?.();
    await Promise.resolve();

    const reader = new FramePartsReader();
    const read = socket.pieces.map((piece) => reader.read(piece.data));
    expect(read.filter((frame) => frame !== undefined)).toEqual([
      "harbour pilot",
      '{"t":"unpaired"}',
    ]);
    expect(heard).toEqual([
      "waiting: The connection is closing.",
      "being written: sent",
      "after: The connection is closing.",
    ]);
    expect(out.waiting).toBe(0);
  });

  it("fails what was still waiting when the connection closes, and what is sent after", async () => {
    const { socket, out } = outbox({ pieceBytes: 4, aheadTrips: 2 });
    const failed: string[] = [];
    out.send("a".repeat(40), (error) => failed.push(error?.message ?? "sent"));
    socket.close();
    expect(failed).toEqual(["The connection closed before this was sent."]);
    expect(out.waiting).toBe(0);

    out.send("late", (error) => failed.push(error?.message ?? "sent"));
    await Promise.resolve();
    expect(failed).toEqual([
      "The connection closed before this was sent.",
      "The connection is closed.",
    ]);
    expect(socket.bytes()).toBe(4);
  });

  // The package install order (docs/devices.md, "Updating a package over the
  // connection"): the account's password is held only for that order, so the
  // bytes the outbox was handed are zeroed once written, or once dropped.
  // The review of the package install order: the account's password never
  // waits in the outbox, even while the window is full, and its bytes are
  // zeroed once the socket wrote them or the connection dropped first.
  it("writes a credential order whole and at once while the window is full, and zeroes its bytes", () => {
    const { socket, out } = outbox({ pieceBytes: 64, aheadTrips: 2 });
    out.send("x".repeat(64));
    out.send("y".repeat(64));
    expect(out.waiting).toBe(64);
    const order = '{"password":"correct horse"}';
    const written = Buffer.from(order, "utf8");
    // Not through `whenClear`: something still waits, so the order is refused, never queued.
    expect(out.sendSecretOrder(written)).toBe(false);
    expect(written.every((byte) => byte === 0)).toBe(true);
    expect(out.waiting).toBe(64);

    socket.answerAll();
    expect(out.waiting).toBe(0);
    // The device answers nothing more, so the window is full again.
    out.send("z".repeat(64));
    const before = socket.pieces.length;
    const credential = Buffer.from(order, "utf8");
    let heard: Error | undefined | null = null;
    expect(out.sendSecretOrder(credential, (error) => (heard = error))).toBe(true);
    expect(out.waiting).toBe(0);
    expect(socket.pieces.slice(before).map((piece) => piece.data.toString("utf8"))).toEqual([
      order,
    ]);
    expect(socket.pieces.at(-1)?.fin).toBe(true);
    expect(credential.every((byte) => byte !== 0)).toBe(true);
    socket.pieces.at(-1)?.done?.();
    expect(heard).toBeUndefined();
    expect(credential.every((byte) => byte === 0)).toBe(true);

    // The longest password the order takes, every character one JSON writes
    // as six bytes, is far past a 4 KiB piece and still goes whole and at once.
    const paced = outbox({ pieceBytes: 4 * 1024, aheadTrips: 2 });
    const longest = JSON.stringify({
      t: "invoke",
      id: Number.MAX_SAFE_INTEGER,
      channel: WORK_PACKAGE_ORDER,
      args: [
        {
          password: "\u0001".repeat(PACKAGE_ORDER_PASSWORD_MAX),
          size: Number.MAX_SAFE_INTEGER,
          sha256: "f".repeat(64),
        },
      ],
    });
    expect(longest.length).toBeGreaterThan(6 * PACKAGE_ORDER_PASSWORD_MAX);
    expect(paced.out.sendSecretOrder(Buffer.from(longest, "utf8"))).toBe(true);
    expect(paced.out.waiting).toBe(0);
    expect(paced.socket.pieces.map((piece) => piece.data.toString("utf8"))).toEqual([longest]);

    // A connection that closed before it: nothing is written, and the bytes are zeroed.
    const closed = outbox({ pieceBytes: 64, aheadTrips: 2 });
    closed.socket.close();
    const dropped = Buffer.from('{"password":"battery staple"}', "utf8");
    expect(closed.out.sendSecretOrder(dropped)).toBe(true);
    expect(closed.socket.pieces).toHaveLength(0);
    expect(dropped.every((byte) => byte === 0)).toBe(true);
  });
});

// #356 (INF-10325's part E): on a 190 ms link with 2% loss a 44 B card answer
// waited 5,794 ms behind the long reads queued before it.
describe("the order the outbox writes frames in", () => {
  it("sends a 44 B answer ahead of a 121 KiB read that has not begun, after the frame being written", () => {
    for (const parts of [true, false]) {
      const { socket, out } = outbox({ pieceBytes: 4 * 1024, aheadTrips: 2 });
      out.parts = parts;
      const board = push(1, "inf:tasks", 10 * 1024);
      const read = result(1, 121 * 1024);
      const click = JSON.stringify({ t: "result", id: 123, ok: true, value: [] });
      out.send(board.text, undefined, board.about);
      out.send(read.text, undefined, read.about);
      out.send(click, undefined, "result");
      expect(Buffer.byteLength(click)).toBe(44);
      socket.answerAll();
      expect(framesRead(socket, parts)).toEqual([board.text, click, read.text]);
    }
  });

  it("lets nothing in between the pieces of a long read once it has begun", () => {
    const { socket, out } = outbox({ pieceBytes: 4 * 1024, aheadTrips: 2 });
    out.parts = true;
    const read = result(1, 121 * 1024);
    out.send(read.text, undefined, read.about);
    const click = result(2, 8);
    out.send(click.text, undefined, click.about);
    socket.answerAll();
    expect(framesRead(socket, true)).toEqual([read.text, click.text]);
  });

  it("keeps pushes in their numbered order, and frames sent with nothing said of them in place", () => {
    const { socket, out } = outbox({ pieceBytes: 64, aheadTrips: 2 });
    out.parts = true;
    const welcome = JSON.stringify({ t: "welcome", seq: 0, padding: "w".repeat(200) });
    const read = result(1, 400);
    const first = push(1, "inf:event", 300);
    const order = JSON.stringify({ t: "invoke", id: 9, padding: "o".repeat(200) });
    const second = push(2, "inf:event", 10);
    out.send(welcome);
    out.send(read.text, undefined, read.about);
    out.send(first.text, undefined, first.about);
    out.sendOrder(order);
    out.send(second.text, undefined, second.about);
    socket.answerAll();
    // The first push goes ahead of the long read; the order holds its place, so the second push follows it.
    expect(framesRead(socket, true)).toEqual([welcome, first.text, read.text, order, second.text]);
  });

  it("lets at most a long read's own length go ahead of it", () => {
    const { socket, out } = outbox({ pieceBytes: 64, aheadTrips: 2 });
    out.parts = true;
    const begun = result(1, 1_000);
    const read = result(2, 300);
    out.send(begun.text, undefined, begun.about);
    out.send(read.text, undefined, read.about);
    const lives = [1, 2, 3, 4, 5].map((n) =>
      JSON.stringify({ t: "live", channel: "inf:event", payload: `${n}`.repeat(40) }),
    );
    for (const live of lives) out.send(live, undefined, "live");
    socket.answerAll();
    expect(Buffer.byteLength(read.text)).toBe(342);
    expect(Buffer.byteLength(lives[0] as string)).toBe(87);
    // 342 B lets three 87 B frames by, and not a fourth.
    const passing = 3;
    expect(framesRead(socket, true)).toEqual([
      begun.text,
      ...lives.slice(0, passing),
      read.text,
      ...lives.slice(passing),
    ]);
  });

  it("sends a waiting whole list a newer one replaces as the empty push under its number", () => {
    const { socket, out } = outbox({ pieceBytes: 256, aheadTrips: 2 });
    out.parts = true;
    const pushes = [
      push(1, "inf:cards", 2_000),
      push(2, "inf:cards", 500),
      push(3, "inf:tasks:delta", 300),
      push(4, "inf:event", 300),
      push(5, "inf:cards", 600),
      push(6, "inf:tasks", 700),
    ];
    for (const { text, about } of pushes) out.send(text, undefined, about);
    socket.answerAll();
    expect(framesRead(socket, true)).toEqual([
      // Begun before the newer lists came, so it ends whole.
      pushes[0]?.text,
      replacedFrame(2, "inf:replaced"),
      replacedFrame(3, "inf:replaced"),
      pushes[3]?.text,
      pushes[4]?.text,
      pushes[5]?.text,
    ]);
    expect(out.waiting).toBe(0);
  });

  it("names the empty push in the spelling the device reads", () => {
    const { socket, out } = outbox({ pieceBytes: 64, aheadTrips: 2 });
    const busy = result(1, 400);
    out.send(busy.text, undefined, busy.about);
    // A device from before the Infinitary rename reads the old spelling (docs/connection.md, "Two spellings").
    const older = { seq: 1, channel: "inf:cards", spelling: "fm" } as const;
    const newer = { ...older, seq: 2 };
    const cards = channelIn("inf:cards", "fm");
    const pushed = (seq: number) => JSON.stringify({ t: "push", seq, channel: cards, payload: [] });
    out.send(pushed(1), undefined, older);
    out.send(pushed(2), undefined, newer);
    socket.answerAll();
    expect(framesRead(socket, false).slice(1)).toEqual([
      replacedFrame(1, channelIn("inf:replaced", "fm")),
      pushed(2),
    ]);
  });
});

describe("waiting for the device to answer for what was sent", () => {
  // Review of #356's fix: the phone's catch-up log heard its long read answered when a short one that went ahead was.
  it("waits for the frames sent before, however a short result goes ahead of them", () => {
    const { socket, out } = outbox({ pieceBytes: 64, aheadTrips: 0 });
    const busy = result(1, 400);
    const long = result(2, 1_000);
    out.send(busy.text, undefined, busy.about);
    out.send(long.text, undefined, long.about);
    let readAtAnswer: string[] | undefined;
    out.whenAnswered((answered) => {
      expect(answered).toBe(true);
      readAtAnswer = framesRead(socket, false);
    });
    const short = result(3, 10);
    out.send(short.text, undefined, short.about);
    socket.answerAll();
    expect(readAtAnswer).toEqual([busy.text, short.text, long.text]);
  });

  // Review of #356's fix: a whole list replaced behind the wait shrank what was sent, so the wait heard only the close.
  it("hears the answer when a whole list it waits behind is replaced", () => {
    const { socket, out } = outbox({ pieceBytes: 64, aheadTrips: 0 });
    const busy = result(1, 400);
    const older = push(1, "inf:cards", 1_000);
    const newer = push(2, "inf:cards", 10);
    out.send(busy.text, undefined, busy.about);
    out.send(older.text, undefined, older.about);
    const heard: boolean[] = [];
    out.whenAnswered((answered) => heard.push(answered));
    out.send(newer.text, undefined, newer.about);
    socket.answerAll();
    expect(heard).toEqual([true]);
  });
});

/**
 * A link that carries `rate` bytes a millisecond in order, and answers each
 * ping `trip` milliseconds after the bytes before it have gone, plus what
 * `late` adds to the ping it counts, in the order the pings went, driven a
 * millisecond at a time. `trip` may change while it runs.
 */
function linked(options: {
  pieceBytes: number;
  rate: number;
  trip: number;
  late?: (ping: number) => number;
}) {
  let now = 0;
  let free = 0;
  let pinged = 0;
  const pongs: { at: number; name: string }[] = [];
  const socket = new Recorded();
  const out = new Outbox(socket as unknown as WebSocket, {
    pieceBytes: options.pieceBytes,
    aheadTrips: 2,
    aheadBytes: Number.POSITIVE_INFINITY,
    now: () => now,
  });
  const arrived: { at: number; bytes: number }[] = [];
  socket.send = (data, _options, done) => {
    free = Math.max(free, now) + data.length / options.rate;
    arrived.push({ at: free, bytes: data.length });
    done?.();
  };
  socket.ping = (name) => {
    const at = Math.max(free, now) + options.trip + (options.late?.(pinged++) ?? 0);
    pongs.push({ at: Math.max(at, pongs.at(-1)?.at ?? 0), name });
  };
  return {
    out,
    arrived,
    set trip(ms: number) {
      options.trip = ms;
    },
    now: () => now,
    tick: () => {
      now += 1;
      while (pongs.length && (pongs[0]?.at ?? Number.POSITIVE_INFINITY) <= now)
        socket.answer((pongs.shift() as { name: string }).name);
    },
  };
}

describe("how much the outbox lets go ahead of an answer", () => {
  // #356: two seconds of the measured rate went ahead, so on a 190 ms link a click waited behind seconds of data.
  it("keeps about two round trips of the link ahead, and the link full, however long its round trip", () => {
    for (const { rate, trip } of [
      { rate: 140, trip: 190 },
      { rate: 1_000, trip: 1 },
    ]) {
      const link = linked({ pieceBytes: 4 * 1024, rate, trip });
      const total = 4 * 1024 * 1024;
      link.out.send("a".repeat(total));
      const leads: number[] = [];
      while (link.out.waiting > 0) {
        link.tick();
        leads.push(link.out.unanswered);
      }
      const last = link.arrived.at(-1)?.at ?? 0;
      // Full: no slower than the link plus a start, which doubles from one piece each round trip.
      expect(last).toBeLessThan((total / rate) * 1.1 + trip * 12);
      // About two round trips: never past three of them and a piece, once started.
      const settled = leads.slice(Math.floor(leads.length / 2));
      expect(Math.max(...settled)).toBeLessThanOrEqual(
        3 * rate * Math.max(trip, LEAST_TRIP_MS) + 4 * 1024 * 3,
      );
    }
  });

  // Review of #356's fix: an event-loop stall of a few milliseconds now and then held the window near one piece for good.
  it("keeps the link full when an answer now and then comes late", () => {
    // A fast local link: 100 MB/s, answered a millisecond after.
    const rate = 100_000;
    const link = linked({
      pieceBytes: 4 * 1024,
      rate,
      trip: 1,
      late: (ping) => (ping % 20 === 0 ? 5 : 0),
    });
    const total = 64 * 1024 * 1024;
    link.out.send("a".repeat(total));
    while (link.out.waiting > 0) link.tick();
    expect(link.arrived.at(-1)?.at ?? 0).toBeLessThan((total / rate) * 1.1 + 12);
  });

  // Review of #356's fix: a round trip measured short early on kept the window small once the link's grew.
  it("keeps the link full after its round trip grows", () => {
    const link = linked({ pieceBytes: 4 * 1024, rate: 140, trip: 20 });
    link.out.send("a".repeat(1024 * 1024));
    while (link.out.waiting > 0) link.tick();
    link.trip = 190;
    // A quiet stretch the heartbeat names every second, as a connection's does.
    for (let second = 0; second < 15; second++) {
      link.out.mark();
      for (let ms = 0; ms < 1_000; ms++) link.tick();
    }
    const total = 4 * 1024 * 1024;
    const start = link.now();
    link.out.send("b".repeat(total));
    while (link.out.waiting > 0) link.tick();
    expect((link.arrived.at(-1)?.at ?? 0) - start).toBeLessThan((total / 140) * 1.1 + 190 * 12);
  });

  // #356: a small frame, or a quiet stretch, measured the link at what it had to send and started over at 4 KiB.
  it("keeps the window a reading over bytes that never filled it would shrink", () => {
    const { socket, out, advance } = outbox({ pieceBytes: 4, aheadTrips: 2, aheadBytes: 128 });
    out.send("a".repeat(4_000));
    for (let round = 0; round < 5; round++) {
      advance(1);
      socket.answer(socket.pings.at(-1) as string);
    }
    expect(out.unanswered).toBe(128);
    socket.answerAll();
    expect(out.waiting).toBe(0);

    // A quiet ten seconds, then one small frame answered a second later.
    advance(10_000);
    out.send("tiny");
    out.mark();
    advance(1_000);
    socket.answer(socket.pings.at(-1) as string);
    expect(out.unanswered).toBe(0);

    out.send("b".repeat(4_000));
    expect(out.unanswered).toBe(128);
  });
});

/**
 * INF-10325's part E, checked over every sequence of up to `STEPS` of these
 * on the real outbox: pushes reach each device in their numbered order, a
 * replaced whole list only as the empty push under its number, and no
 * frame's pieces are split by another frame. And, as the review of #356's
 * fix asked: a wait for the device's answer (`whenAnswered`) hears it only
 * once every frame sent before it was read whole and answered for, however
 * later frames pass it, a whole list replaces it or the closing frame
 * (`last`) takes its place, and it does hear it before the connection closes.
 */
describe("the outbox's order over every sequence of sends and answers", () => {
  const STEPS = 4;
  type Step =
    | { kind: "push"; channel: string; bytes: number }
    | { kind: "frame"; about?: FrameAbout; bytes: number; order?: true }
    | { kind: "answer" | "answer-oldest" | "wait" | "last" };
  const STEP_KINDS: Step[] = [
    { kind: "push", channel: "inf:cards", bytes: 150 },
    { kind: "push", channel: "inf:tasks", bytes: 10 },
    { kind: "push", channel: "inf:tasks:delta", bytes: 150 },
    { kind: "push", channel: "inf:event", bytes: 10 },
    { kind: "frame", about: "result", bytes: 10 },
    { kind: "frame", about: "result", bytes: 150 },
    { kind: "frame", about: "live", bytes: 10 },
    { kind: "frame", bytes: 150, order: true },
    { kind: "answer" },
    { kind: "answer-oldest" },
    { kind: "wait" },
    { kind: "last" },
  ];
  const WHOLE: Record<string, string[]> = {
    "inf:cards": ["inf:cards"],
    "inf:tasks": ["inf:tasks", "inf:tasks:delta"],
  };

  function check(steps: Step[], parts: boolean) {
    const { socket, out } = outbox({ pieceBytes: 32, aheadTrips: 2 });
    out.parts = parts;
    const sent: { text: string; seq?: number; channel?: string }[] = [];
    let seq = 0;
    // Pings answered so far, in the order they went, and the pieces their pongs say arrived.
    let answered = 0;
    let arrived = 0;
    const answerUpTo = (pings: number) => {
      answered = pings;
      arrived = socket.pingedAfter[pings - 1] ?? 0;
      socket.answer(socket.pings[pings - 1] as string);
    };
    const waits: { before: number; heard: { answered: boolean; arrived: number }[] }[] = [];
    let closing: string | undefined;
    for (const step of steps) {
      if (step.kind === "answer" || step.kind === "answer-oldest") {
        if (socket.pings.length > answered)
          answerUpTo(step.kind === "answer" ? socket.pings.length : answered + 1);
        continue;
      }
      if (step.kind === "wait") {
        const wait = { before: sent.length, heard: [] as { answered: boolean; arrived: number }[] };
        waits.push(wait);
        out.whenAnswered((yes) => wait.heard.push({ answered: yes, arrived }));
        continue;
      }
      const tag = `${sent.length}`;
      if (step.kind === "last") {
        const text = JSON.stringify({ t: "closing", tag });
        if (closing === undefined) {
          closing = text;
          out.last(text);
        } else out.send(text);
        sent.push({ text });
        continue;
      }
      if (step.kind === "push") {
        seq++;
        const text = JSON.stringify({
          t: "push",
          seq,
          channel: step.channel,
          payload: tag.padEnd(step.bytes, "."),
        });
        sent.push({ text, seq, channel: step.channel });
        out.send(text, undefined, { seq, channel: step.channel, spelling: "inf" });
        continue;
      }
      if (step.kind !== "frame") continue;
      const text = JSON.stringify({ t: "frame", tag, payload: "x".repeat(step.bytes) });
      sent.push({ text });
      if (step.order) out.sendOrder(text);
      else out.send(text, undefined, step.about);
    }
    while (answered < socket.pings.length) answerUpTo(answered + 1);
    const read = framesRead(socket, parts);
    // Each frame read is one frame sent, whole, or the empty push standing in for a whole list a later one covers.
    const left = new Set(sent.map((frame) => frame.text));
    const seqs: number[] = [];
    for (const frame of read) {
      if (left.delete(frame)) {
        const pushed = sent.find((one) => one.text === frame);
        if (pushed?.seq) seqs.push(pushed.seq);
        continue;
      }
      const replaced = sent.find(
        (one) =>
          one.seq !== undefined &&
          frame === replacedFrame(one.seq, "inf:replaced") &&
          sent.some(
            (later) =>
              later.seq !== undefined &&
              later.seq > (one.seq as number) &&
              WHOLE[later.channel as string]?.includes(one.channel as string),
          ),
      );
      expect(replaced, `${frame} was not sent whole`).toBeDefined();
      left.delete((replaced as { text: string }).text);
      seqs.push((replaced as { seq: number }).seq);
    }
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    if (closing === undefined) {
      expect([...left]).toEqual([]);
      expect(seqs).toHaveLength(seq);
      // The newest whole list of each kind always arrives whole.
      for (const channel of Object.keys(WHOLE)) {
        const newest = sent.filter((one) => one.channel === channel).at(-1);
        if (newest) expect(read).toContain(newest.text);
      }
    } else {
      // The closing frame comes last, and only what had not begun, or came after it, is left out.
      expect(read.at(-1)).toBe(closing);
    }

    // What a device read of each frame sent: itself, the empty push in its place, or nothing once the connection closes.
    const readAs = (frame: { text: string; seq?: number }) => {
      if (read.includes(frame.text)) return frame.text;
      const stub = frame.seq === undefined ? undefined : replacedFrame(frame.seq, "inf:replaced");
      return stub !== undefined && read.includes(stub) ? stub : undefined;
    };
    for (const wait of waits) {
      expect(wait.heard).toHaveLength(1);
      const [heard] = wait.heard as [{ answered: boolean; arrived: number }];
      expect(heard.answered).toBe(true);
      const answeredFor = framesRead(socket, parts, heard.arrived);
      for (const frame of sent.slice(0, wait.before)) {
        const as = readAs(frame) ?? closing;
        expect(as, `${frame.text} was neither read nor closed in place of`).toBeDefined();
        expect(answeredFor, `a wait heard before ${as} was answered for`).toContain(as);
      }
    }
  }

  it(`holds for every sequence of up to ${STEPS} steps, to a device that reads parts and one that does not`, () => {
    let cases = 0;
    const walk = (steps: Step[]) => {
      if (steps.length) {
        check(steps, true);
        check(steps, false);
        cases += 2;
      }
      if (steps.length === STEPS) return;
      for (const step of STEP_KINDS) walk([...steps, step]);
    };
    walk([]);
    expect(cases).toBe(2 * ((12 ** (STEPS + 1) - 12) / 11));
  });
});

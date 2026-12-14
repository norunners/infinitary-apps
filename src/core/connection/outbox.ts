import { channelIn, type Spelling } from "@shared/codeNames";
import { REPLACED_PUSH_CHANNEL } from "@shared/connection";
import { WebSocket } from "ws";
import { partsHeader } from "./frameParts";
import { replacedFrame, WHOLE_LISTS } from "./journal";

/**
 * What the home writes to one device, paced by the device's own answers
 * (docs/connection.md, "Pacing and liveness"; INF-2669). Every frame is
 * written in pieces, each followed by a ping that names it, and the device's
 * pong for that ping says the piece arrived. Only so much goes ahead of the
 * newest answer - a window that follows the rate the device's answers
 * measure - and the rest waits here. So on a slow link the home hears an
 * answer every piece instead of only once the whole catch-up has arrived,
 * and a ping or pong either side sends waits behind about one window rather
 * than behind everything the home had to say. To a device that reads parts
 * (`readsFrameParts`), each piece of a longer frame goes as a whole message
 * after a header naming the frame's length, so it hears every piece too.
 *
 * A frame waits in the order it came, except that a push, a live frame or an
 * answer of at most one piece goes ahead of longer answers that have not
 * begun (`FrameAbout`), each of which lets at most its own length by, so a
 * click's answer does not wait behind a long read that has not started. A
 * frame already begun always ends whole first.
 */
export type OutboxOptions = {
  /** The smallest piece, and the least that may go ahead of an answer. */
  pieceBytes: number;
  /**
   * How many of the link's shortest round trips, at the rate its answers
   * measure, may go ahead of an answer: about what keeps the link full, and
   * no more, so what is sent next waits behind little.
   */
  aheadTrips: number;
  /**
   * The most that may go ahead of an answer, however fast the link: what
   * waits in the socket stays under the home's `maxBufferedBytes` with an
   * order still to come beside it, so a fast link is never cut as behind.
   */
  aheadBytes: number;
  now?: () => number;
};

/**
 * The longest credential order written whole (`sendSecretOrder`), whatever
 * the pacing's piece is then: a password of `PACKAGE_ORDER_PASSWORD_MAX`
 * characters, each of which JSON may write as six bytes (`\u0001`), and the
 * order around it fit with room to spare.
 */
export const SECRET_ORDER_MAX_BYTES = 16 * 1024;

/**
 * The least round trip the window is sized by. A link on the same computer
 * or network answers within a millisecond, which the clock and a busy event
 * loop on either side cannot measure, so a stall of a few milliseconds would
 * otherwise read as the link slowing tenfold.
 */
export const LEAST_TRIP_MS = 25;
/** How long the shortest round trip stands before a newer, longer one may replace it, as a path can change. */
const TRIP_SPAN_MS = 10_000;
/** How many round trips back the window takes the highest rate from, so one late answer does not shrink it. */
const RATE_TRIPS = 10;

/** A numbered push, its channel in the home's own spelling and the spelling the device reads. */
export type PushAbout = { seq: number; channel: string; spelling: Spelling };
/**
 * What a frame is, as its sender knows it, for the order frames wait in: a
 * numbered push, an answer to a request, or a live frame. A frame sent
 * without one (a welcome, an order) keeps its place, and nothing sent after
 * it goes ahead of it.
 */
export type FrameAbout = PushAbout | "result" | "live";

type Piece = {
  data: Buffer;
  fin: boolean;
  /** Of a frame sent as an order (`sendOrder`), counted in `waitingOrder`. */
  order?: true;
  done?: (error?: Error) => void;
};
/** One frame waiting: its pieces not yet written, in order. */
type Frame = {
  pieces: Piece[];
  /** A piece of it was written, so the rest goes next and nothing comes between. */
  begun: boolean;
  about: FrameAbout | undefined;
  /** Its length in bytes, and whether that was more than one piece when it was sent. */
  bytes: number;
  long: boolean;
  /**
   * The bytes of frames that went ahead of it. A long answer lets at most its
   * own length go ahead, so a stream of pushes never keeps it waiting for good.
   */
  passed: number;
};
/**
 * A ping the device has not answered: the bytes written before it, since when
 * they were going, and when the ping went. Its answer measures the rate from
 * what had been answered when it went (`since`, at `sinceAt`), so a reading
 * spans about a round trip however close together answers come. `filled`
 * says the window held something back while its bytes went: a reading over
 * bytes that never filled the window measures what there was to send, not
 * the link.
 */
type Mark = {
  n: number;
  end: number;
  from: number;
  at: number;
  since: number;
  sinceAt: number;
  filled: boolean;
};

export class Outbox {
  private readonly queue: Frame[] = [];
  /** What waits to join the queue until everything ahead of it has been written (`whenClear`). */
  private readonly held: (() => void)[] = [];
  /**
   * Who waits for the device to answer for every byte up to `end`
   * (`whenAnswered`), or, while `after` is still waiting here, for that frame
   * and everything written before it.
   */
  private awaited: { end: number; after?: Frame; go: (answered: boolean) => void }[] = [];
  private releasing = false;
  /** `last` sent its frame: nothing is written after it. */
  private ended = false;
  private queuedBytes = 0;
  private orderBytes = 0;
  private written = 0;
  private answered = 0;
  private marked = 0;
  private marks: Mark[] = [];
  private lastMark = 0;
  private window: number;
  /**
   * The shortest time a ping took to be answered lately, and when it was
   * measured: the link's own round trip.
   */
  private trip: { ms: number; at: number } | undefined;
  /** The rates the answers measured over the last `RATE_TRIPS` round trips. */
  private rates: { at: number; rate: number }[] = [];
  /** The window held something back since the newest mark. */
  private filled = false;
  /** The window held something back since the queue was last empty. */
  private limited = false;
  private lastAnswerAt: number;
  /** When the first byte after the newest mark was written. */
  private writingFrom: number | undefined;
  private readonly now: () => number;
  /** Whether the device reads a frame longer than one piece as parts (`readsFrameParts`), from its hello. */
  parts = false;

  constructor(
    private readonly ws: WebSocket,
    private readonly options: OutboxOptions,
  ) {
    this.now = options.now ?? Date.now;
    this.window = options.pieceBytes;
    this.lastAnswerAt = this.now();
    ws.on("pong", (data: Buffer) => this.answer(data));
    ws.once("close", () => this.drop());
  }

  get waiting(): number {
    return this.queuedBytes;
  }

  /** Of `waiting`, the bytes of frames sent as orders. */
  get waitingOrder(): number {
    return this.orderBytes;
  }

  get unanswered(): number {
    return this.written - this.answered;
  }

  /**
   * Sends one text frame, in pieces if it is longer than one: the pieces of
   * one message, or, to a device that reads parts, a header and then each
   * piece as a whole message. `done` hears the last piece written, or why it
   * never will be.
   */
  send(text: string, done?: (error?: Error) => void, about?: FrameAbout): void {
    this.write(text, false, done, about);
  }

  live(text: string, done?: (error?: Error) => void): void {
    this.write(text, false, done, "live");
  }

  /** Sends an order that joined through `whenClear`, its bytes counted in `waitingOrder` too. */
  sendOrder(text: string, done?: (error?: Error) => void): void {
    this.write(text, true, done);
  }

  /**
   * Sends an order that carries a credential from `data`, which the outbox
   * owns from here: the frame goes to the socket whole and at once, never
   * into the queue, so the credential never waits here behind the window or
   * a slow device. Only a frame that joined through `whenClear` and is at
   * most `SECRET_ORDER_MAX_BYTES` can: any other is refused with false, and
   * `done` is not called.
   * `data` is zeroed once the socket wrote it, or at once when it was not sent.
   */
  sendSecretOrder(data: Buffer, done?: (error?: Error) => void): boolean {
    if (this.queue.length || data.length > SECRET_ORDER_MAX_BYTES) {
      data.fill(0);
      return false;
    }
    if (this.ws.readyState !== WebSocket.OPEN || this.ended) {
      data.fill(0);
      const error = new Error(
        this.ended ? "The connection is closing." : "The connection is closed.",
      );
      if (done) queueMicrotask(() => done(error));
      return true;
    }
    this.writingFrom ??= this.now();
    this.ws.send(data, { binary: false, fin: true }, (error?: Error) => {
      data.fill(0);
      done?.(error);
    });
    this.written += data.length;
    // Named at once, so the device answers for it as for any piece.
    this.mark();
    return true;
  }

  private write(
    text: string,
    order: boolean,
    done?: (error?: Error) => void,
    about?: FrameAbout,
  ): void {
    if (this.ws.readyState !== WebSocket.OPEN || this.ended) {
      const error = this.ended
        ? new Error("The connection is closing.")
        : new Error("The connection is closed.");
      if (done) queueMicrotask(() => done(error));
      return;
    }
    const data = Buffer.from(text, "utf8");
    const frame: Frame = {
      pieces: this.piecesOf(data, order, done),
      begun: false,
      about,
      bytes: data.length,
      long: data.length > this.pieceSize(),
      passed: 0,
    };
    if (typeof about === "object") this.replaceOlder(about);
    this.place(frame);
    for (const piece of frame.pieces) this.counted(piece, 1);
    this.pump();
  }

  /** The pieces `data` is written in: the pieces of one message, or a header and parts. */
  private piecesOf(data: Buffer, order: boolean, done?: (error?: Error) => void): Piece[] {
    const pieces: Piece[] = [];
    const size = this.pieceSize();
    const parted = this.parts && data.length > size;
    if (parted) pieces.push({ data: partsHeader(data.length), fin: true });
    let at = 0;
    do {
      let end = Math.min(at + size, data.length);
      // A piece ends between characters, so each one is whole UTF-8 text.
      while (end < data.length && end > at + 1 && ((data[end] ?? 0) & 0xc0) === 0x80) end--;
      const last = end >= data.length;
      pieces.push({
        data: data.subarray(at, end),
        fin: parted || last,
        ...(order ? { order: true as const } : {}),
        ...(last && done ? { done } : {}),
      });
      at = end;
    } while (at < data.length);
    return pieces;
  }

  /**
   * Puts a frame in line. A push, a live frame or an answer of at most one
   * piece goes ahead of the long answers at the end of the line that have
   * not begun, each while what it lets by, this frame included, comes to at
   * most its own length; anything else goes last. So frames that go ahead
   * keep their order among themselves, pushes keep their numbered order,
   * and nothing goes ahead of a frame that is not a long answer.
   */
  private place(frame: Frame): void {
    const ahead =
      typeof frame.about === "object" ||
      frame.about === "live" ||
      (frame.about === "result" && !frame.long);
    let at = this.queue.length;
    if (ahead)
      while (at > 0) {
        const before = this.queue[at - 1] as Frame;
        const yields =
          before.about === "result" &&
          before.long &&
          !before.begun &&
          before.passed + frame.bytes <= before.bytes;
        if (!yields) break;
        at--;
      }
    for (const passed of this.queue.slice(at)) passed.passed += frame.bytes;
    this.queue.splice(at, 0, frame);
  }

  /**
   * A whole list replaces every older push it covers (`WHOLE_LISTS`) still
   * waiting that has not begun, as a replay does: each goes as the empty push
   * under its own number, in its own place, so the device's numbering stays
   * whole and it reads nothing from it.
   */
  private replaceOlder(push: PushAbout): void {
    const covers = WHOLE_LISTS.get(push.channel);
    if (!covers) return;
    for (const frame of this.queue) {
      const about = frame.about;
      if (frame.begun || typeof about !== "object" || about.seq >= push.seq) continue;
      if (!covers.has(about.channel)) continue;
      const data = Buffer.from(
        replacedFrame(about.seq, channelIn(REPLACED_PUSH_CHANNEL, about.spelling)),
        "utf8",
      );
      const done = frame.pieces.at(-1)?.done;
      for (const piece of frame.pieces) this.counted(piece, -1);
      frame.pieces = this.piecesOf(data, false, done);
      for (const piece of frame.pieces) this.counted(piece, 1);
      frame.about = { ...about, channel: REPLACED_PUSH_CHANNEL };
    }
  }

  /**
   * Sends `text` as the last frame the device is written: the frames waiting
   * here that have not begun are dropped, as a close drops them, and `text`
   * follows the frame being written, which still ends whole, so a device
   * that reads parts never reads `text` as a piece. Nothing is written after
   * it, and pings still are, so `whenAnswered` hears the device has it.
   */
  last(text: string): void {
    const at = this.queue.findIndex((frame) => !frame.begun);
    const droppedFrames = at < 0 ? [] : this.queue.splice(at);
    const dropped = droppedFrames.flatMap((frame) => frame.pieces);
    for (const piece of dropped) this.counted(piece, -1);
    const waits = this.awaited.filter((wait) => wait.after && droppedFrames.includes(wait.after));
    this.send(text);
    // Who waited for a dropped frame waits for `text` instead, which goes in its place.
    for (const wait of waits) this.waitForLast(wait);
    this.ended = true;
    // Heard only once `ended` holds, so a sender that tries again on hearing it adds nothing behind `text`.
    for (const piece of dropped) piece.done?.(new Error("The connection is closing."));
  }

  /**
   * Runs `go` once nothing waits here to be written, in the order asked:
   * at once when nothing does. A caller with much to send - the home's
   * orders to a computer that runs work, each carrying a piece of a file -
   * joins the queue this way, so however many send at once, only one of
   * them waits here while the rest wait their turn outside, and what waits
   * for the device never grows past one frame and the window. When the
   * connection closes, every `go` still held runs, and a send it makes
   * then hears the connection is closed.
   */
  whenClear(go: () => void): void {
    this.held.push(go);
    this.release();
  }

  /**
   * Runs `go(true)` once the device has answered for every frame sent here
   * so far, waiting or written, or `go(false)` if the connection closes
   * first: a frame that goes ahead of them later may be answered for too,
   * and one a newer whole list replaced is answered for as its empty push.
   * The last of those bytes is named by a ping once it is written, so the
   * answer never waits for the heartbeat's.
   */
  whenAnswered(go: (answered: boolean) => void): void {
    if (this.ws.readyState !== WebSocket.OPEN) {
      queueMicrotask(() => go(false));
      return;
    }
    if (!this.queue.length && this.answered >= this.written) {
      go(true);
      return;
    }
    const wait: { end: number; after?: Frame; go: (answered: boolean) => void } = {
      end: this.written,
      go,
    };
    this.waitForLast(wait);
    this.awaited.push(wait);
    this.pump();
  }

  /**
   * Ties a wait to the frame last in line, which is written after every
   * frame now waiting, however later frames go ahead of it or a whole list
   * shrinks; with none waiting, to what has been written.
   */
  private waitForLast(wait: { end: number; after?: Frame }): void {
    const last = this.queue.at(-1);
    if (last) {
      wait.after = last;
      wait.end = Number.POSITIVE_INFINITY;
      return;
    }
    delete wait.after;
    wait.end = this.written;
  }

  private release(): void {
    if (this.releasing) return;
    this.releasing = true;
    try {
      while (this.held.length && !this.queue.length) (this.held.shift() as () => void)();
    } finally {
      this.releasing = false;
    }
  }

  /** Counts a piece in what waits (`sign` 1) or out of it (-1). */
  private counted(piece: Piece, sign: 1 | -1): void {
    this.queuedBytes += sign * piece.data.length;
    if (piece.order) this.orderBytes += sign * piece.data.length;
  }

  /** A ping naming everything written so far: the heartbeat's, and each piece's. */
  mark(): void {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    const n = ++this.lastMark;
    const now = this.now();
    const filled = this.filled || (this.queue.length > 0 && this.unanswered >= this.window);
    const from = this.writingFrom ?? now;
    this.marks.push({
      n,
      end: this.written,
      from,
      at: now,
      since: this.answered,
      sinceAt: Math.max(this.lastAnswerAt, this.marks[0]?.from ?? from),
      filled,
    });
    this.marked = this.written;
    this.writingFrom = undefined;
    this.filled = false;
    this.ws.ping(String(n));
  }

  private pieceSize(): number {
    return Math.max(this.options.pieceBytes, Math.floor(this.window / 4));
  }

  private pump(): void {
    while (this.queue.length && this.unanswered < this.window) {
      if (this.ws.readyState !== WebSocket.OPEN) return;
      const frame = this.queue[0] as Frame;
      const piece = frame.pieces.shift() as Piece;
      frame.begun = true;
      if (!frame.pieces.length) this.queue.shift();
      this.counted(piece, -1);
      this.writingFrom ??= this.now();
      this.ws.send(piece.data, { binary: false, fin: piece.fin }, piece.done);
      this.written += piece.data.length;
      if (!frame.pieces.length)
        for (const wait of this.awaited)
          if (wait.after === frame) {
            delete wait.after;
            wait.end = this.written;
          }
      if (this.written - this.marked >= this.pieceSize()) this.mark();
    }
    if (this.queue.length && this.unanswered >= this.window) {
      this.filled = true;
      this.limited = true;
    }
    const ended = !this.queue.length && this.limited;
    if (!this.queue.length) this.limited = false;
    // Held by the window, the end of what the window held back, or awaited:
    // what went out unmarked is named, so an answer comes for it, and never
    // only with a frame sent after a quiet stretch, which would time the
    // stretch as the link's.
    const awaitedUnmarked = this.awaited.some((wait) => wait.end > this.marked);
    if ((this.queue.length || ended || awaitedUnmarked) && this.written > this.marked) this.mark();
    this.release();
  }

  /**
   * A pong answers for its ping and every one before it. A pong that names
   * no ping of this outbox answers for the oldest: a device may answer only
   * its newest ping, never a ping it has not read.
   */
  private answer(data: Buffer): void {
    if (!this.marks.length) return;
    const named = Number(data.toString("utf8"));
    const found = this.marks.findIndex((mark) => mark.n === named);
    const index = found < 0 ? 0 : found;
    const mark = this.marks[index] as Mark;
    const answeredMarks = this.marks.slice(0, index + 1);
    this.marks = this.marks.slice(index + 1);
    const now = this.now();
    // Only a ping the pong names times the round trip: one naming none may
    // answer an older ping. A longer time replaces the shortest only once
    // that is old and the ping went with little ahead of it, since a ping
    // behind a full window times the queue as well as the link.
    if (found >= 0) {
      const ms = now - mark.at;
      const clear = mark.end - mark.since <= this.options.pieceBytes;
      if (!this.trip || ms <= this.trip.ms || (clear && now - this.trip.at > TRIP_SPAN_MS))
        this.trip = { ms, at: now };
    }
    const bytes = mark.end - this.answered;
    if (bytes > 0) {
      // The rate the device answered at since the ping went, the highest of
      // the last few round trips: about two round trips of it fill the link
      // with room to spare. The window follows it, growing by at most what
      // was answered, as a connection's start does. Bytes that never filled
      // the window say how much there was to send, not how fast the link is,
      // so they may grow the window but never shrink it: a small frame or a
      // quiet stretch does not start it over.
      const took = Math.max(1, now - mark.sinceAt);
      const trip = Math.max(LEAST_TRIP_MS, this.trip?.ms ?? took);
      this.rates = this.rates.filter((reading) => reading.at >= now - RATE_TRIPS * trip);
      this.rates.push({ at: now, rate: (mark.end - mark.since) / took });
      const rate = Math.max(...this.rates.map((reading) => reading.rate));
      const measured = Math.max(
        this.options.pieceBytes,
        Math.min(
          rate * trip * this.options.aheadTrips,
          this.window + bytes,
          this.options.aheadBytes,
        ),
      );
      const filled = answeredMarks.some((answered) => answered.filled);
      this.window = filled ? measured : Math.max(this.window, measured);
      this.answered = mark.end;
      const done = this.awaited.filter((wait) => wait.end <= this.answered);
      this.awaited = this.awaited.filter((wait) => wait.end > this.answered);
      for (const wait of done) wait.go(true);
    }
    this.lastAnswerAt = now;
    this.pump();
  }

  private drop(): void {
    const waiting = this.queue.splice(0).flatMap((frame) => frame.pieces);
    this.queuedBytes = 0;
    this.orderBytes = 0;
    for (const piece of waiting)
      piece.done?.(new Error("The connection closed before this was sent."));
    for (const wait of this.awaited.splice(0)) wait.go(false);
    this.release();
  }
}

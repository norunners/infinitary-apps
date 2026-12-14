import { createHash, randomBytes } from "node:crypto";
import { cpSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer as createNetServer, type Socket } from "node:net";
import { join } from "node:path";
import { cardSchema } from "@shared/cards";
import type { Spelling } from "@shared/codeNames";
import type { DeviceGrant, DeviceView } from "@shared/devices";
import type { HomeMoved } from "@shared/homeMove";
import { HOME_CAPABILITIES, PROTOCOL_VERSION, parseInvokeRequest } from "@shared/ipc";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebSocket } from "ws";
import { claimedPort } from "../../../tests/helpers/claimedPort";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seededRandom } from "../../../tests/helpers/seededRandom";
import { CHANGES_LISTED_FIRST } from "../connection/changesListedFirst";
import {
  type HomeConnection,
  startConnection,
  type WorkDeviceVersion,
} from "../connection/connection";
import {
  CONTRACT_CHANGES,
  contractChange,
  listsChange,
  readContractChanges,
} from "../connection/contractChanges";
import { FramePartsReader } from "../connection/frameParts";
import { STAGED_MISSING } from "../connection/stagedText";
import type { CoreDispatch } from "../dispatcher";
import { CoreEventBus } from "../events";
import { PLACED_REQUEST_WAIT_MS, PLACED_TOOL_WAIT_MS } from "../helper/toolWait";
import { thisDeviceSystem } from "../platform";
import { asDeviceName } from "./computerName";
import { claimLink, dialHome, HOME_DIAL_TIMEOUT_MS, probeHome } from "./dial";
import {
  HOME_WELCOME_TIMEOUT_MS,
  HomeLink,
  type HomeLinkState,
  HomeOutOfReachError,
} from "./homeLink";
import { type HeardTakeOver, writeHomeNumber } from "./homeNumber";
import { DevicePairing } from "./pairing";
import { reachAnother } from "./reachAnother";

/**
 * The device's side of the connection (docs/view.md) against the real
 * connection, the real pairing over a scratch folder and a stand-in core:
 * what it asks and hears while the home is in reach, what it refuses while
 * the home is out of reach, how it catches up after a drop and after the
 * home restarts, and how Leave and a Remove at the home end it.
 */

function standInCore() {
  const asked: { channel: string; args: unknown }[] = [];
  const dispatch = (async (channel, args) => {
    asked.push({ channel, args });
    // A read the home takes its time over, so a device can go mid-request.
    if (channel === "inf:cards:list") return new Promise(() => {});
    if (channel === "inf:app:healthcheck")
      return {
        ok: true,
        version: "9.9.9",
        platform: "test-os",
        protocolVersion: PROTOCOL_VERSION,
        capabilities: [...HOME_CAPABILITIES],
      };
    if (channel === "inf:cards:close") return { ok: true };
    if (channel === "inf:home-move:start-here")
      return { ok: true, text: "Your first mate starts here again." };
    // A change the home reads against its real contract, as its dispatcher does.
    if (channel === "inf:accounts:add" || channel === "inf:task:run")
      return { added: parseInvokeRequest(channel, args) };
    if (channel === "inf:work:progress") return held.then(() => ({ text: "Noted." }));
    // A message the home reads against its real contract, answered by what it read.
    if (channel === "inf:converse") {
      const [said] = parseInvokeRequest(channel, args) as [
        {
          files?: { text: string }[];
          images?: { data: string }[];
          attachedFiles?: { name: string; data: string }[];
        },
      ];
      return {
        files: (said.files ?? []).map((file) => digest(file.text)),
        images: (said.images ?? []).map((image) => digest(image.data)),
        ...(said.attachedFiles?.length
          ? {
              attachedFiles: said.attachedFiles.map((file) => ({
                name: file.name,
                digest: digest(file.data),
              })),
            }
          : {}),
      };
    }
    throw new Error(`Rejected ${channel}: malformed request`);
  }) as CoreDispatch;
  let answer: () => void = () => {};
  let held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  return {
    dispatch,
    asked,
    events: new CoreEventBus(),
    answerWork: () => answer(),
    holdWork: () => {
      held = new Promise<void>((resolve) => {
        answer = resolve;
      });
    },
  };
}

const digest = (text: string) => createHash("sha256").update(text).digest("hex");

const stops: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

/**
 * A home on a free loopback port that can stop and start listening again,
 * keeping its pairing; `speaks` stands in the spelling of channel names it
 * writes, as a home that moved to Infinitary writes its own, and `changes`
 * the contract changes its welcome lists.
 *
 * Its pairing has no network of its own and names the port it listens on,
 * so its welcome offers only that loopback address. Offering this
 * computer's own addresses at the app's port sent a device whose home had
 * quit to whatever answers there, and a listener that never answered held
 * its dial past every wait for the home to read out of reach.
 */
async function home(
  options: {
    speaks?: Spelling;
    changes?: readonly string[];
    startedByCommand?: boolean;
    removalGraceMs?: number;
    /** The contract version its welcome says, as a home on an older major says its own. */
    protocolVersion?: string;
  } = {},
) {
  const core = standInCore();
  const left: DeviceView[] = [];
  const dir = join(scratchDir("infinitary-home-link-"), "devices");
  const port = await claimedPort();
  const pairing = new DevicePairing({
    dir,
    onProblem: () => {},
    onLeft: (device) => left.push(device),
    interfaces: () => ({}),
    port,
  });
  const at = `127.0.0.1:${port}`;
  let connection: HomeConnection | null = null;
  const listen = async () => {
    connection = startConnection({
      ...core,
      devices: pairing,
      port,
      name: () => "MacBook Pro",
      heartbeatMs: 60_000,
      ...(options.speaks ? { speaks: options.speaks } : {}),
      ...(options.changes ? { changes: options.changes } : {}),
      ...(options.startedByCommand ? { startedByCommand: true } : {}),
      ...(options.removalGraceMs ? { removalGraceMs: options.removalGraceMs } : {}),
      ...(options.protocolVersion ? { protocolVersion: options.protocolVersion } : {}),
    });
    await connection.settled();
  };
  const quit = async () => {
    await connection?.close();
    connection = null;
  };
  stops.push(async () => {
    await quit();
    pairing.dispose();
  });
  await listen();
  return {
    ...core,
    pairing,
    /** The pairing's folder: the home's key and its list of devices. */
    dir,
    at,
    left,
    listen,
    quit,
    connection: () => {
      if (!connection) throw new Error("The home is not listening.");
      return connection;
    },
    join: async (name = "MacBook Air"): Promise<DeviceGrant> => {
      const { link } = pairing.invite({ kind: "view", at });
      await connection?.settled();
      return claimLink(link, { kind: "view", name });
    },
    /** Joins as a computer that runs work, as another user on this Mac. */
    joinWork: async (): Promise<DeviceGrant> => {
      const { link } = pairing.invite({ kind: "work", at });
      await connection?.settled();
      return claimLink(link, {
        kind: "work",
        name: "Mac mini",
        user: { name: "builder", uid: (process.getuid?.() ?? 0) + 1 },
      });
    },
  };
}

const channelsOf = (frames: Record<string, unknown>[], t: string) =>
  frames.filter((frame) => frame.t === t).map((frame) => frame.channel);

/** A card the first mate shows, its body long enough to go in parts when `long`. */
function harbourCard(n: number, title: string, long = false) {
  const line = "<p>High water at the outer mark, and the pilot boat waiting.</p>";
  return cardSchema.parse({
    id: `card-harbour-${n}`,
    title,
    author: "firstmate",
    priority: 15,
    meta: "First mate",
    body: long ? line.repeat(1_000) : line,
    actions: [],
    status: "ready",
    createdAt: 1000 + n,
    seen: true,
  });
}

/** The push-order loop's fixed seed and length; a wider local run raises the rounds. */
const PUSH_ORDER_SEED = 0x5ec2e75;
const PUSH_ORDER_ROUNDS = 40;

/** A link from a grant that keeps every state it reports and every push it hears. */
function follow(
  grant: DeviceGrant,
  options: {
    retryMs?: number[];
    pingMs?: number;
    onInvoke?: (channel: string, args: unknown) => Promise<unknown>;
    /** The spelling of channel names it writes, as a device that moved to Infinitary writes its own. */
    speaks?: Spelling;
    /** The contract version its hello advertises, independent of named additions. */
    protocolVersion?: string;
    /** The contract changes its hello lists. */
    changes?: readonly string[];
    /** The highest home number it heard, and what it hears of a move. */
    homeNumber?: number;
    onHomeNumber?: (homeNumber: number) => void;
    onMoved?: (moved: HomeMoved) => void;
    /** The takeover it heard with that number, and what it hears of one. */
    heardTakeOver?: HeardTakeOver;
    onTakeOver?: (heard: HeardTakeOver) => void;
    /**
     * Stands in for a frame lost between the socket and the link: a frame it
     * answers true for never reaches the link, every part of a long one included.
     */
    lose?: (frame: Record<string, unknown>) => boolean;
  } = {},
) {
  const states: HomeLinkState[] = [];
  const pushes: { channel: string; payload: unknown }[] = [];
  /** Each push's place: sent again by a welcome, or new. */
  const replays: boolean[] = [];
  /** Each `live` frame, for this connection alone and never numbered. */
  const lives: { channel: string; payload: unknown }[] = [];
  const catchUps: ("replay" | "reload")[] = [];
  /** How many catch-ups there were each time a welcomed connection closed. */
  const drops: number[] = [];
  /** Each welcome's count of missed pushes, and the contact it was said under. */
  const welcomes: { missed: number; contact: string }[] = [];
  /** How many pushes had been handled each time a replay ended. */
  const replayed: number[] = [];
  /** Each push handed on and each welcome, in order, under the number of the frame that carried it. */
  const numbered: { seq: number; welcome?: "replay" | "reload" }[] = [];
  /** The number of the frame the link is reading now. */
  let reading = -1;
  const sockets: WebSocket[] = [];
  const wire: {
    sent: Record<string, unknown>[];
    heard: Record<string, unknown>[];
    heardInParts: Record<string, unknown>[];
  } = { sent: [], heard: [], heardInParts: [] };
  /** The frames it heard, a long one joined from its parts (`frame-parts`). */
  const heardParts = new FramePartsReader();
  const link = new HomeLink({
    grant,
    ...(options.protocolVersion ? { protocolVersion: options.protocolVersion } : {}),
    dial: async (dialing, _reached, signal) => {
      const socket = await dialHome(dialing, { signal });
      sockets.push(socket);
      const send = socket.send.bind(socket);
      socket.send = ((data: string, ...rest: never[]) => {
        wire.sent.push(JSON.parse(String(data)));
        return send(data, ...rest);
      }) as typeof socket.send;
      // Each frame reaches the link whole, all its parts together, or not at all.
      const emit = socket.emit.bind(socket) as (
        event: string | symbol,
        ...args: unknown[]
      ) => boolean;
      const reaching = new FramePartsReader();
      let parts: unknown[] = [];
      socket.emit = ((event: string | symbol, ...args: unknown[]) => {
        if (event !== "message" || args[1] === true) return emit(event, ...args);
        parts.push(args[0]);
        const text = reaching.read(args[0] as Buffer);
        if (text === undefined) return true;
        const whole = parts;
        parts = [];
        const frame = JSON.parse(text);
        if (options.lose?.(frame)) return true;
        reading = typeof frame.seq === "number" ? frame.seq : -1;
        for (const part of whole) emit("message", part, false);
        return true;
      }) as typeof socket.emit;
      socket.on("message", (raw) => {
        const before = heardParts.joined;
        const text = heardParts.read(raw as Buffer);
        if (text === undefined) return;
        const frame = JSON.parse(text);
        wire.heard.push(frame);
        if (heardParts.joined > before) wire.heardInParts.push(frame);
      });
      return socket;
    },
    ...(options.speaks ? { speaks: options.speaks } : {}),
    ...(options.changes ? { changes: options.changes } : {}),
    onPush: (channel, payload, replayed) => {
      pushes.push({ channel, payload });
      replays.push(replayed);
      numbered.push({ seq: reading });
    },
    onLive: (channel, payload) => lives.push({ channel, payload }),
    onWelcoming: (_catchUp, missed) => welcomes.push({ missed, contact: link.state().contact }),
    onCaughtUp: (catchUp) => {
      catchUps.push(catchUp);
      numbered.push({ seq: reading, welcome: catchUp });
    },
    onDropped: () => drops.push(catchUps.length),
    onReplayed: () => replayed.push(pushes.length),
    onState: (state) => states.push(state),
    ...(options.onInvoke ? { onInvoke: options.onInvoke } : {}),
    ...(options.homeNumber ? { homeNumber: options.homeNumber } : {}),
    ...(options.onHomeNumber ? { onHomeNumber: options.onHomeNumber } : {}),
    ...(options.onMoved ? { onMoved: options.onMoved } : {}),
    ...(options.heardTakeOver ? { heardTakeOver: options.heardTakeOver } : {}),
    ...(options.onTakeOver ? { onTakeOver: options.onTakeOver } : {}),
    retryMs: options.retryMs ?? [20],
    pingMs: options.pingMs ?? 60_000,
  });
  stops.push(() => link.close());
  const until = async (check: () => boolean) => {
    await expect.poll(check, { timeout: 4_000, interval: 10 }).toBe(true);
  };
  return {
    link,
    states,
    pushes,
    replays,
    lives,
    catchUps,
    drops,
    welcomes,
    replayed,
    numbered,
    sockets,
    wire,
    until,
  };
}

/**
 * Runs `body` with setTimeout and clearTimeout faked, in one go: it is
 * synchronous (its type refuses an async body), so no other code runs while
 * the fake clock is installed, and only the timers `body` sets land on it
 * (INF-761). A link's own retry, due on
 * the real clock, would otherwise fire inside the section on a loaded Mac and
 * leave its next dial and retry on the fake clock, where an advance spins
 * through them or real timers drop them. A body past its test's budget fakes
 * nothing (INF-722): Vitest moves on from such a test but lets its body go on,
 * and a late body would fake the clock under the next test.
 */
function withFakeTimers(signal: AbortSignal, body: () => undefined): void {
  signal.throwIfAborted();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    body();
  } finally {
    vi.useRealTimers();
  }
}

describe("the device's side of the connection", () => {
  // INF-335: the journey's 5 s poll expired while a first attempt was still
  // valid. Drive the two sequential phases on a fake clock, not runner load.
  it.each(["welcome", "timeout"] as const)(
    "keeps a slow first dial reaching until its separate welcome limit: %s",
    async (outcome) => {
      const at = await home();
      const grant = await at.joinWork();
      let socket: WebSocket | undefined;
      let opened: () => void = () => {};
      const opening = new Promise<void>((resolve) => {
        opened = resolve;
      });
      let settled: () => void = () => {};
      const settling = new Promise<void>((resolve) => {
        settled = resolve;
      });
      const states: HomeLinkState["contact"][] = [];
      const link = new HomeLink({
        grant,
        onPush: () => {},
        onState: (state) => {
          states.push(state.contact);
          if (state.contact !== "reaching") settled();
        },
        dial: async (dialing) => {
          // A pending dial, then the real pinned TLS and WebSocket. Pause
          // incoming frames at open so the real home's welcome waits too.
          await new Promise((resolve) => setTimeout(resolve, HOME_DIAL_TIMEOUT_MS - 1));
          socket = await dialHome(dialing);
          socket.once("open", () => {
            socket?.pause();
            opened();
          });
          return socket;
        },
      });
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        link.start();
        await vi.advanceTimersByTimeAsync(HOME_DIAL_TIMEOUT_MS - 1);
        await opening;
        expect(link.state().contact).toBe("reaching");
        // More than the old poll's entire allowance, after a slow dial.
        await vi.advanceTimersByTimeAsync(5_001);
        expect(link.state().contact).toBe("reaching");
        expect(states).toEqual([]);
        const welcomeWait = HOME_WELCOME_TIMEOUT_MS - (outcome === "welcome" ? 1 : 0);
        await vi.advanceTimersByTimeAsync(welcomeWait - 5_001);
        if (outcome === "welcome") {
          expect(link.state().contact).toBe("reaching");
          socket?.resume();
          await settling;
          expect(link.state()).toMatchObject({ contact: "in-reach", takesWork: true });
          expect(states).toEqual(["in-reach"]);
        } else {
          await settling;
          expect(link.state().contact).toBe("lost");
          expect(states).toEqual(["lost"]);
        }
        console.info(
          `[first-contact] dial wait=${HOME_DIAL_TIMEOUT_MS - 1}ms; welcome wait=${welcomeWait}ms; contact=${link.state().contact}`,
        );
      } finally {
        socket?.resume();
        link.close();
        vi.useRealTimers();
      }
    },
  );

  it("is welcomed with the home's name, asks what a view may, and hears every push", async () => {
    const at = await home();
    const air = follow(await at.join());
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    expect(air.link.state()).toMatchObject({ name: "MacBook Pro", access: "full", removed: false });
    expect(air.catchUps).toEqual(["reload"]);
    await expect(air.link.invoke("inf:app:healthcheck", [])).resolves.toMatchObject({ ok: true });
    at.events.emit("inf:models:changed", { ok: true });
    await air.until(() => air.pushes.length === 1);
    expect(air.pushes[0]).toEqual({ channel: "inf:models:changed", payload: { ok: true } });
    // Its hello said what this computer is, and the home keeps it beside its kind.
    expect(at.pairing.list()[0]).toMatchObject({ kind: "view", ...thisDeviceSystem() });
  });

  // INF-3153: Subscriptions asks `accounts.add(id, type, undefined)` with no
  // enterprise host, and JSON wrote the empty argument as null, which the home refused.
  it("sends a request whose last arguments are empty as the home's contract reads it", async () => {
    const at = await home();
    const air = follow(await at.join());
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    await expect(
      air.link.invoke("inf:accounts:add", ["claude", "oauth", undefined]),
    ).resolves.toEqual({ added: ["claude", "oauth"] });
  });

  // INF-3159: a panel's move names its panel after an empty review, which no
  // JSON array can leave off, so the home reads that null as no review.
  it("sends a panel's task move with no review as the home's contract reads it", async () => {
    const at = await home();
    const air = follow(await at.join());
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    await expect(
      air.link.invoke("inf:task:run", ["INF-1", "start-task", undefined, { panel: "Board" }]),
    ).resolves.toEqual({ added: ["INF-1", "start-task", null, { panel: "Board" }] });
  });

  // docs/connection.md: current peers read frame parts without a named addition;
  // a view from before major 15 that never listed the addition still receives one whole frame.
  // A growing contract list can split the welcome without changing either push.
  it("reads a long push the home sends in parts as one push, and one sent whole as before", async () => {
    const at = await home();
    const grant = await at.join();
    const line = "<p>High water at the outer mark, and the pilot boat waiting.</p>";
    const card = cardSchema.parse({
      id: "card-tide-table",
      title: "The season's tide table",
      author: "firstmate",
      priority: 15,
      meta: "First mate",
      body: line.repeat(1_000),
      actions: [],
      status: "ready",
      createdAt: 1000,
      seen: true,
    });
    const air = follow(grant);
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    at.events.emit("inf:cards", [card]);
    await air.until(() => air.pushes.length === 1);
    expect(air.pushes[0]).toEqual({ channel: "inf:cards", payload: [card] });
    expect(channelsOf(air.wire.heardInParts, "push")).toEqual(["inf:cards"]);
    air.link.close();

    // Empty names alone do not make a current-major peer older.
    const older = follow(grant, { protocolVersion: "14.0.0", changes: [] });
    older.link.start();
    await older.until(() => older.link.state().contact === "in-reach");
    at.events.emit("inf:cards", [card]);
    await older.until(() => older.pushes.length === 1);
    expect(older.pushes[0]).toEqual({ channel: "inf:cards", payload: [card] });
    expect(channelsOf(older.wire.heardInParts, "push")).toEqual([]);
  });

  // A message's whole set of pictures and four pasted files behind one Send
  // (docs/connection.md, "A request longer than a frame"; the captain's pick on
  // the review of the change that takes whole sets of pictures): 25 MB of
  // pictures are about 33 MB as base64, and four 5 MB files of quotes and
  // backslashes about 40 MB as JSON, together past the 64 MB a frame takes.
  it("sends a message longer than a frame in several to a home that reads them, and refuses it whole to one that does not", async () => {
    const pictures = Array.from({ length: 5 }, () => ({
      mimeType: "image/png" as const,
      data: Buffer.concat([
        Buffer.from("89504e470d0a1a0a", "hex"),
        randomBytes(5 * 1024 * 1024 - 8),
      ]).toString("base64"),
    }));
    // A Windows build's log whose lines quote the JSON a tool printed, which
    // quoted its own: every path and quote in it escaped twice over.
    const entry = { path: "C:\\agent\\_work\\out\\app.log", said: '"done"' };
    const line = `${JSON.stringify(JSON.stringify(JSON.stringify(entry)))}\n`;
    const files = Array.from({ length: 4 }, (_, i) => ({
      name: `build-${i + 1}.log`,
      text: line.repeat(Math.floor((5 * 1024 * 1024) / line.length)),
    }));
    const message = { text: "Every screen and log from the failed build", images: pictures, files };
    expect(Buffer.byteLength(JSON.stringify(message))).toBeGreaterThan(64 * 1024 * 1024);

    const at = await home();
    const air = follow(await at.join());
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    await expect(air.link.invoke("inf:converse", [message])).resolves.toEqual({
      files: files.map((file) => digest(file.text)),
      images: pictures.map((picture) => digest(picture.data)),
    });
    expect(air.wire.sent.filter((frame) => frame.t === "stage")).toHaveLength(9);
    expect(air.link.state().contact).toBe("in-reach");

    // A home from before the change takes one frame: the view refuses the
    // message before sending it, and the connection and the home stay as they were.
    const older = await home({ changes: [] });
    const view = follow(await older.join());
    view.link.start();
    await view.until(() => view.link.state().contact === "in-reach");
    await expect(view.link.invoke("inf:converse", [message])).rejects.toThrow(
      "This message is too long to send to the other computer at once, so nothing was sent.",
    );
    expect(older.asked.map((asked) => asked.channel)).not.toContain("inf:converse");
    await expect(view.link.invoke("inf:app:healthcheck", [])).resolves.toMatchObject({ ok: true });
    expect(view.sockets).toHaveLength(1);
  }, 60_000);

  // INF-8893 part 2: a 25 MB attached file from a view behind one Send rides as a staged string
  // (about 33 MB base64, under the 64 MB frame), and stays under the 128 MB staged limit even
  // beside 25 MB of pictures and four 5 MB text files.
  it("sends a 25 MB attached file from a view behind one Send as staged strings", async () => {
    const pdf25Mb = Buffer.concat([
      Buffer.from("%PDF-1.4\n"),
      randomBytes(25 * 1024 * 1024 - 9),
    ]).toString("base64");
    const attachedFiles = [{ name: "quarterly-report.pdf", data: pdf25Mb }];
    const message = { text: "Summarize this PDF", attachedFiles };

    const at = await home();
    const air = follow(await at.join());
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    await expect(air.link.invoke("inf:converse", [message])).resolves.toEqual({
      files: [],
      images: [],
      attachedFiles: [{ name: "quarterly-report.pdf", digest: digest(pdf25Mb) }],
    });
    expect(air.wire.sent.filter((frame) => frame.t === "stage")).toHaveLength(1);
    expect(air.link.state().contact).toBe("in-reach");

    // Combined with 25 MB of pictures and four 5 MB text files, the whole request exceeds 64 MiB
    // yet stays under the 128 MiB staged limit and still lands behind one Send.
    const pictures = Array.from({ length: 5 }, () => ({
      mimeType: "image/png" as const,
      data: Buffer.concat([
        Buffer.from("89504e470d0a1a0a", "hex"),
        randomBytes(5 * 1024 * 1024 - 8),
      ]).toString("base64"),
    }));
    const textFiles = Array.from({ length: 4 }, (_, i) => ({
      name: `notes-${i + 1}.txt`,
      text: "a".repeat(5 * 1024 * 1024),
    }));
    const full = {
      text: "Everything together",
      images: pictures,
      files: textFiles,
      attachedFiles,
    };
    const stageBefore = air.wire.sent.filter((frame) => frame.t === "stage").length;
    await expect(air.link.invoke("inf:converse", [full])).resolves.toEqual({
      files: textFiles.map((file) => digest(file.text)),
      images: pictures.map((picture) => digest(picture.data)),
      attachedFiles: [{ name: "quarterly-report.pdf", digest: digest(pdf25Mb) }],
    });
    expect(air.wire.sent.filter((frame) => frame.t === "stage").length - stageBefore).toBe(10);
    expect(air.link.state().contact).toBe("in-reach");

    // 33 attached files + 33 pictures of ~770 KB each fit both 25 MB budgets but exceed STAGED_MAX (64):
    // HomeLink refuses with FRAME_REFUSAL before any frame leaves, keeping the connection up.
    const piece770Kb = Buffer.alloc(770 * 1024, 0x41).toString("base64");
    const sentBefore = air.wire.sent.length;
    const askedBefore = at.asked.length;
    await expect(
      air.link.invoke("inf:converse", [
        {
          text: "Too many staged strings",
          attachedFiles: Array.from({ length: 33 }, (_, i) => ({
            name: `f-${i}.pdf`,
            data: piece770Kb,
          })),
          images: Array.from({ length: 33 }, () => ({
            mimeType: "image/png" as const,
            data: piece770Kb,
          })),
        },
      ]),
    ).rejects.toThrow(
      "This message is too long to send to the other computer at once, so nothing was sent.",
    );
    expect(air.wire.sent.length).toBe(sentBefore);
    expect(at.asked.length).toBe(askedBefore);
    expect(air.link.state().contact).toBe("in-reach");
  }, 60_000);

  // INF-8051's review: a string sent ahead is read only into the one request marked as sent in
  // parts that names it, on a request that carries a message, and only from a view.
  it("reads strings sent ahead only into the one marked request that names them", async () => {
    const at = await home();
    const air = follow(await at.join());
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    const socket = air.sockets[0] as WebSocket;
    const ask = async (frame: Record<string, unknown>) => {
      const from = air.wire.heard.length;
      const answer = () => air.wire.heard.slice(from).find((heard) => heard.id === frame.id);
      socket.send(JSON.stringify(frame));
      await air.until(() => answer() !== undefined);
      return answer();
    };
    const said = (id: number) => ({ t: "invoke", id, channel: "inf:converse" });
    const placeholder = [{ text: { $staged: "0" } }];
    const argsOf = () => at.asked.filter((asked) => asked.channel === "inf:converse").at(-1)?.args;
    socket.send(JSON.stringify({ t: "stage", id: 9001, key: "0", text: "Every screen" }));
    // An unmarked request is read as it came, even under the id the string named, and the
    // string is gone with it.
    await ask({ ...said(9001), args: placeholder });
    expect(argsOf()).toEqual(placeholder);
    socket.send(JSON.stringify({ t: "stage", id: 9002, key: "0", text: "Every screen" }));
    await expect(ask({ ...said(9001), args: placeholder, staged: true })).resolves.toMatchObject({
      ok: false,
      error: STAGED_MISSING,
    });
    // The marked request it names reads it back, once.
    await expect(ask({ ...said(9002), args: placeholder, staged: true })).resolves.toMatchObject({
      ok: true,
    });
    expect(argsOf()).toEqual([{ text: "Every screen" }]);
    await expect(ask({ ...said(9003), args: placeholder, staged: true })).resolves.toMatchObject({
      ok: false,
      error: STAGED_MISSING,
    });
    // A request that carries no message is never read in parts.
    socket.send(JSON.stringify({ t: "stage", id: 9004, key: "0", text: "card-1" }));
    await expect(
      ask({ t: "invoke", id: 9004, channel: "inf:cards:close", args: placeholder, staged: true }),
    ).resolves.toMatchObject({ ok: false, error: STAGED_MISSING });
    expect(at.asked.map((asked) => asked.channel)).not.toContain("inf:cards:close");

    // A computer that runs work sends nothing in parts: its strings are never kept.
    const work = follow(await at.joinWork());
    work.link.start();
    await work.until(() => work.link.state().contact === "in-reach");
    const worker = work.sockets[0] as WebSocket;
    worker.send(JSON.stringify({ t: "stage", id: 7, key: "0", text: "Every screen" }));
    worker.send(JSON.stringify({ ...said(7), args: placeholder, staged: true }));
    await work.until(() => work.wire.heard.some((heard) => heard.id === 7));
    expect(work.wire.heard.find((heard) => heard.id === 7)).toMatchObject({
      ok: false,
      error: STAGED_MISSING,
    });
  });

  // A home on major 15 that does not name `every-view-asks` still says a command started it, and a view reads on.
  it("reads the welcome of an older home that still says a command started it", async () => {
    const run = follow(await (await home({ startedByCommand: true })).join());
    run.link.start();
    await run.until(() => run.link.state().contact === "in-reach");
    await expect(
      run.link.invoke("inf:accounts:add", ["claude", "oauth", undefined]),
    ).resolves.toEqual({ added: ["claude", "oauth"] });
  });

  it("holds a read asked while it is still reaching the home, and sends it once welcomed", async () => {
    const at = await home();
    const air = follow(await at.join());
    air.link.start();
    const answer = air.link.invoke("inf:app:healthcheck", []);
    await expect(answer).resolves.toMatchObject({ ok: true });
  });

  it("refuses a change at once while the home is out of reach, and never sends it later", async () => {
    const at = await home();
    const air = follow(await at.join());
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    await at.quit();
    await air.until(() => air.link.state().contact === "closed");
    // As of the last moment it heard the home.
    expect(air.link.state().heardAt).not.toBeNull();
    await expect(air.link.invoke("inf:cards:close", ["card-1"])).rejects.toBeInstanceOf(
      HomeOutOfReachError,
    );
    // So is a read: nothing is on its way to the home.
    await expect(air.link.invoke("inf:app:healthcheck", [])).rejects.toBeInstanceOf(
      HomeOutOfReachError,
    );
    await at.listen();
    await air.until(() => air.link.state().contact === "in-reach");
    // A home that started listening again is a new run: the device reads everything again.
    expect(air.catchUps).toEqual(["reload", "reload"]);
    expect(at.asked.filter((asked) => asked.channel === "inf:cards:close")).toEqual([]);
  });

  it("catches up exactly what it missed after a drop, in order", async () => {
    const at = await home();
    const air = follow(await at.join());
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    at.events.emit("inf:models:changed", { ok: true });
    await air.until(() => air.pushes.length === 1);
    // The device's own socket goes; the home keeps numbering what it misses.
    air.sockets.at(-1)?.terminate();
    at.events.emit("inf:cards", []);
    at.events.emit("inf:models:changed", { ok: true });
    await air.until(() => air.catchUps.length === 2);
    await air.until(() => air.pushes.length === 3);
    expect(air.catchUps).toEqual(["reload", "replay"]);
    expect(air.pushes.map((push) => push.channel)).toEqual([
      "inf:models:changed",
      "inf:cards",
      "inf:models:changed",
    ]);
    // INF-4207 piece 2: the welcome says how many it missed before the state turns in reach, and
    // the replay's end is said once its last push is handled, so a view says live only then.
    expect(air.welcomes.map((welcome) => welcome.missed)).toEqual([0, 2]);
    expect(air.welcomes[0]?.contact).toBe("reaching");
    expect(air.replayed).toEqual([3]);
    // The two it missed came again with the welcome, and it can tell them
    // from a new push: a page to open is opened only as it arrives.
    at.events.emit("inf:cards", []);
    await air.until(() => air.pushes.length === 4);
    expect(air.replays).toEqual([false, true, true, false]);
    // It never said the home was out of reach: the drop was mended at once.
    expect(air.states.some((state) => state.contact === "lost")).toBe(false);
    // Yet the closed connection's end was told before the next one caught up, so what it started ends.
    expect(air.drops).toEqual([1]);
  });

  // INF-3750's option D: streamed reply pieces filled the journal, so a short drop read everything again.
  it("hears a streamed reply live, catches up past it after a drop, and an older view still hears it", async () => {
    const at = await home();
    const air = follow(await at.join());
    const older = follow(await at.join(), { protocolVersion: "15.0.0", changes: [] });
    for (const view of [air, older]) view.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    await older.until(() => older.link.state().contact === "in-reach");
    at.events.emit("inf:models:changed", { ok: true });
    await air.until(() => air.pushes.length === 1);
    air.sockets.at(-1)?.terminate();
    const piece = {
      type: "assistant_delta",
      taskId: "t1",
      text: "The harbour opens at six.",
    } as const;
    at.events.emit("inf:event", piece);
    at.events.emit("inf:cards", []);
    await air.until(() => air.catchUps.length === 2);
    await air.until(() => air.pushes.length === 2);
    // Missed while away, never replayed: the drop still catches up push by push.
    expect(air.catchUps).toEqual(["reload", "replay"]);
    expect(air.pushes.map((push) => push.channel)).toEqual(["inf:models:changed", "inf:cards"]);
    at.events.emit("inf:event", piece);
    await air.until(() => air.lives.length === 1);
    expect(air.lives).toEqual([{ channel: "inf:event", payload: piece }]);
    // A view from before the change hears both as pushes under the newest number, as before.
    await older.until(() => older.pushes.length === 4);
    expect(older.lives).toEqual([]);
    expect(older.pushes.map((push) => push.channel)).toEqual([
      "inf:models:changed",
      "inf:event",
      "inf:cards",
      "inf:event",
    ]);
    expect(older.link.state().contact).toBe("in-reach");
  });

  // A push lost between the socket and the link is caught up before the next
  // is handed on: the window counts the numbers, as the phone does
  // (docs/connection.md, "Catching up").
  it("catches up a push lost on the way before it hands on the next one", async () => {
    const at = await home();
    let lost = 0;
    const air = follow(await at.join(), {
      lose: (frame) => frame.t === "push" && frame.channel === "inf:cards" && lost++ === 0,
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stops.push(() => warn.mockRestore());
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    at.events.emit("inf:models:changed", { ok: true });
    await air.until(() => air.pushes.length === 1);
    const cards = [harbourCard(1, "Secrets: keep the harbour key")];
    at.events.emit("inf:cards", cards);
    at.events.emit("inf:secrets:changed", {});
    await air.until(() => air.pushes.length === 3);
    expect(air.pushes).toEqual([
      { channel: "inf:models:changed", payload: { ok: true } },
      { channel: "inf:cards", payload: cards },
      { channel: "inf:secrets:changed", payload: {} },
    ]);
    // The push after the hole came again with the one the hole lost, and was not handed on before it.
    expect(air.numbered.filter((heard) => !heard.welcome).map((heard) => heard.seq)).toEqual([
      1, 2, 3,
    ]);
    expect(air.catchUps).toEqual(["reload", "replay"]);
    expect(air.states.some((state) => state.contact === "lost")).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("push 3 came after 1"));
  });

  it("reads everything again when a replay keeps skipping a number, rather than dialing for it forever", async () => {
    const at = await home();
    const air = follow(await at.join(), {
      lose: (frame) => frame.t === "push" && frame.seq === 2,
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stops.push(() => warn.mockRestore());
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    at.events.emit("inf:models:changed", { ok: true });
    await air.until(() => air.pushes.length === 1);
    air.sockets.at(-1)?.terminate();
    at.events.emit("inf:cards", [harbourCard(1, "Pilot boat at the outer mark")]);
    at.events.emit("inf:secrets:changed", {});
    await air.until(() => air.catchUps.length === 3);
    expect(air.catchUps).toEqual(["reload", "replay", "reload"]);
    // After the reload the window follows the numbers again from the welcome's.
    at.events.emit("inf:models:changed", { ok: true });
    await air.until(() => air.pushes.length === 2);
    expect(air.numbered).toEqual([
      { seq: 0, welcome: "reload" },
      { seq: 1 },
      { seq: 3, welcome: "replay" },
      { seq: 3, welcome: "reload" },
      { seq: 4 },
    ]);
  });

  // VIEW_FLOOR: a window still follows a home on major 15, which left a
  // replaced card list out of a replay instead of numbering it on `inf:replaced`.
  it("follows a home from before major 16 whose replay leaves a replaced card list out", async () => {
    const at = await home({ protocolVersion: "15.0.0" });
    const air = follow(await at.join(), {
      lose: (frame) => frame.t === "push" && frame.channel === "inf:replaced",
    });
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    at.events.emit("inf:models:changed", { ok: true });
    await air.until(() => air.pushes.length === 1);
    air.sockets.at(-1)?.terminate();
    const newer = [harbourCard(1, "Tide turns at six"), harbourCard(2, "Moor at the north quay")];
    at.events.emit("inf:cards", newer.slice(0, 1));
    at.events.emit("inf:cards", newer);
    await air.until(() => air.pushes.length === 2);
    at.events.emit("inf:secrets:changed", {});
    await air.until(() => air.pushes.length === 3);
    expect(air.pushes.map((push) => push.payload)).toEqual([{ ok: true }, newer, {}]);
    expect(air.catchUps).toEqual(["reload", "replay"]);
    expect(air.sockets).toHaveLength(2);
  });

  it("replays the rest of a major-15 home's replay when the connection drops partway through it", async () => {
    const at = await home({ protocolVersion: "15.0.0" });
    // A drop after the first replayed push: nothing after it reaches the link, as on a real drop.
    let cut = false;
    let dropped = false;
    const air = follow(await at.join(), {
      lose: (frame) => {
        if (frame.t === "welcome") cut = false;
        if (frame.t === "push" && frame.seq === 3 && !dropped) {
          dropped = true;
          cut = true;
          air.sockets.at(-1)?.terminate();
        }
        return cut;
      },
    });
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    at.events.emit("inf:models:changed", { ok: true });
    await air.until(() => air.pushes.length === 1);
    air.sockets.at(-1)?.terminate();
    const cards = [harbourCard(1, "Moor at the north quay")];
    at.events.emit("inf:secrets:changed", {});
    at.events.emit("inf:models:changed", { ok: true });
    at.events.emit("inf:cards", cards);
    await air.until(() => air.pushes.length === 4);
    expect(air.pushes.map((push) => push.payload)).toEqual([{ ok: true }, {}, { ok: true }, cards]);
    expect(air.catchUps).toEqual(["reload", "replay", "replay"]);
  });

  // The rule, one sentence (docs/connection.md, "Catching up"): whichever
  // numbered pushes are lost on the way, live or replayed, and whenever the
  // connection drops, a window hands on each push at most once and in the
  // home's order, and ends holding the newest of each, as a reload reads it.
  // A hand-written seeded loop: the project adds no property-test package.
  it("hands on each push once and in order, whichever are lost on the way or when the connection drops", async () => {
    const random = seededRandom(PUSH_ORDER_SEED);
    const at = await home();
    // How many more times each push's frame is lost when it comes.
    const losses = new Map<number, number>();
    const air = follow(await at.join(), {
      lose: (frame) => {
        if (frame.t !== "push" || typeof frame.seq !== "number") return false;
        const left = losses.get(frame.seq) ?? 0;
        if (left > 0) losses.set(frame.seq, left - 1);
        return left > 0;
      },
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stops.push(() => warn.mockRestore());
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    // Every push the home numbers, in its order: a view connection's close
    // while the same Mac's next one is welcomed pushes a Secrets change too.
    const sent: { channel: string; payload: unknown }[] = [];
    at.events.subscribe((channel, payload) => sent.push({ channel, payload }));
    let cards: ReturnType<typeof harbourCard>[] = [];
    // The window's place: the newest push handed on or welcome reloaded from.
    const placeOf = () => {
      let place = 0;
      for (const heard of air.numbered)
        if (!heard.welcome || heard.welcome === "reload") place = Math.max(place, heard.seq);
      return place;
    };
    for (let round = 0; round < PUSH_ORDER_ROUNDS; round += 1) {
      const count = 1 + Math.floor(random() * 6);
      for (let index = 0; index <= count; index += 1) {
        const last = index === count;
        if (!last && random() < 0.1) air.sockets.at(-1)?.terminate();
        const seq = sent.length + 1;
        // The last of each round always arrives, so a hole before it shows.
        if (!last && random() < 0.3) losses.set(seq, random() < 0.25 ? 2 : 1);
        const pick = random();
        if (pick < 0.4) {
          cards = [...cards, harbourCard(seq, `Harbour notice ${seq}`, random() < 0.3)].slice(-4);
          at.events.emit("inf:cards", cards);
        } else if (pick < 0.7) at.events.emit("inf:models:changed", { ok: true });
        else at.events.emit("inf:secrets:changed", {});
      }
      const roundEnd = sent.length;
      await air.until(() => placeOf() >= roundEnd);
    }
    // Walk what the window heard: each push past the place, a reload reading the newest of each.
    const held = new Map<string, unknown>();
    const outOfOrder: number[] = [];
    const missed: number[] = [];
    let place = 0;
    let pushAt = 0;
    for (const heard of air.numbered) {
      if (heard.welcome === "reload") {
        for (let seq = place + 1; seq <= heard.seq; seq += 1) {
          const push = sent[seq - 1];
          if (push) held.set(push.channel, push.payload);
        }
        place = Math.max(place, heard.seq);
      } else if (!heard.welcome) {
        const push = air.pushes[pushAt++];
        if (heard.seq <= place) outOfOrder.push(heard.seq);
        // Only a card list a later one replaced may be passed over.
        for (let seq = place + 1; seq < heard.seq; seq += 1)
          if (sent[seq - 1]?.channel !== "inf:cards") missed.push(seq);
        place = Math.max(place, heard.seq);
        if (push) held.set(push.channel, push.payload);
      }
    }
    expect(outOfOrder).toEqual([]);
    expect(missed).toEqual([]);
    const newest = new Map(sent.map((push) => [push.channel, push.payload]));
    expect(held).toEqual(newest);
    // The losses happened, so the rule was tried on them.
    expect(warn.mock.calls.length).toBeGreaterThan(0);
  }, 60_000);

  it("refuses a request in flight when the connection goes, and does not ask it again", async () => {
    const at = await home();
    const air = follow(await at.join());
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    const asked = air.link.invoke("inf:cards:list", []);
    await air.until(() => at.asked.some((entry) => entry.channel === "inf:cards:list"));
    air.sockets.at(-1)?.terminate();
    await expect(asked).rejects.toBeInstanceOf(HomeOutOfReachError);
    await air.until(() => air.catchUps.length === 2);
    expect(at.asked.filter((entry) => entry.channel === "inf:cards:list")).toHaveLength(1);
  });

  it("is told when the home removes it, and stops dialing", async () => {
    const at = await home();
    const grant = await at.join();
    const air = follow(grant);
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    at.pairing.remove(grant.deviceId);
    await air.until(() => air.link.state().removed);
    await expect(air.link.invoke("inf:app:healthcheck", [])).rejects.toBeInstanceOf(
      HomeOutOfReachError,
    );
  });

  // docs/connection.md, "Closing": this device lists every change its build knows, `removal-notice` too, so
  // it reads its removal from the home's frame and never waits for the close the home sends a grace later.
  it("hears its removal from the home's word, without the close that follows it", async () => {
    const at = await home({ removalGraceMs: 60_000 });
    // Another Mac keeps the home listening once this one is gone.
    await at.join("Mac mini");
    const grant = await at.join();
    const air = follow(grant);
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    at.pairing.remove(grant.deviceId);
    await air.until(() => air.link.state().removed);
  });

  it("learns it was removed while it was away from the home refusing it twice", async () => {
    const at = await home();
    // Another Mac keeps the home listening once this one is gone.
    await at.join("Mac mini");
    const grant = await at.join();
    const air = follow(grant);
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    await at.quit();
    await air.until(() => air.link.state().contact === "closed");
    at.pairing.remove(grant.deviceId);
    await at.listen();
    await air.until(() => air.link.state().removed);
  });

  it("leaves: the home takes it off its list and says so by its name", async () => {
    const at = await home();
    const grant = await at.join();
    const air = follow(grant);
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    await expect(air.link.leave()).resolves.toBe(true);
    expect(at.pairing.list()).toEqual([]);
    expect(at.left.map((device) => device.name)).toEqual(["MacBook Air"]);
    expect(air.link.state().removed).toBe(false);
  });

  // docs/connection.md, "Closing": a Leave the home heard reads the same way.
  it("hears the home take it off its list from the home's word, without the close that follows it", async () => {
    const at = await home({ removalGraceMs: 60_000 });
    await at.join("Mac mini");
    const grant = await at.join();
    const air = follow(grant);
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    await expect(air.link.leave(4_000)).resolves.toBe(true);
    expect(at.pairing.list().map((device) => device.name)).toEqual(["Mac mini"]);
    expect(air.link.state().removed).toBe(false);
  });

  it("answers false to Leave while the home is out of reach, which still lists it", async () => {
    const at = await home();
    const grant = await at.join();
    const air = follow(grant);
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    await at.quit();
    await air.until(() => air.link.state().contact === "closed");
    await expect(air.link.leave()).resolves.toBe(false);
    expect(at.pairing.list().map((device) => device.id)).toEqual([grant.deviceId]);
  });

  it("says the home is out of reach when it never reached it", async () => {
    const at = await home();
    const grant = await at.join();
    await at.quit();
    const air = follow(grant);
    air.link.start();
    await air.until(() => air.link.state().contact === "lost");
    expect(air.link.state().heardAt).toBeNull();
  });

  // Main's check failed on two uncaught "WebSocket was closed before the
  // connection was established" errors: a computer's restart closed its link
  // while a dial was under way, and the link ended the socket that dial
  // handed back with nothing listening for the error its unfinished
  // handshake raises, which would end the process that holds the link.
  it("ends the socket a dial hands back after the link was closed, raising nothing", async () => {
    const at = await home();
    const grant = await at.join();
    let letDial: () => void = () => {};
    const dialing = new Promise<void>((resolve) => {
      letDial = resolve;
    });
    let ended: (socket: WebSocket) => void = () => {};
    const closed = new Promise<WebSocket>((resolve) => {
      ended = resolve;
    });
    const link = new HomeLink({
      grant,
      onPush: () => {},
      dial: async (dialed) => {
        await dialing;
        const socket = await dialHome(dialed);
        // Heard here, so the close cannot pass before anyone listens; never
        // through `events.once`, whose own error listener would hide the bug.
        socket.once("close", () => ended(socket));
        return socket;
      },
    });
    link.start();
    link.close();
    letDial();
    const socket = await closed;
    expect(socket.readyState).toBe(socket.CLOSED);
  });
});

// Outside request #386 (INF-10489's approved plan, part reach-another-address):
// a window out of reach is told another address; Try it dials it pinned to
// the home's key and keeps it only where the home answered.
describe("a window given another address while out of reach", () => {
  it("keeps an address where the home answers with its key and dials there, and keeps nothing another home answers at", async () => {
    const at = await home();
    const joined = await at.join();
    const reached = joined.at;
    const other = await home();
    const otherGrant = await other.join();
    // The address it joined at no longer answers, as after a move.
    const grant: DeviceGrant = { ...joined, at: `127.0.0.1:${await claimedPort()}`, also: [] };
    const air = follow(grant);
    air.link.start();
    await air.until(() => air.link.state().contact === "lost");

    const kept: { at: string; also: string[] }[] = [];
    const probe = (address: string, homeKey: string) =>
      probeHome({ at: address }, homeKey, { timeoutMs: 2_000 });

    // Another home answers there: refused, nothing kept, the link still dials where it did.
    expect(await reachAnother(otherGrant.at, grant, probe, (routes) => kept.push(routes))).toEqual({
      outcome: "other-key",
      at: otherGrant.at,
    });
    // Nothing answers there.
    const silent = `127.0.0.1:${await claimedPort()}`;
    expect(await reachAnother(silent, grant, probe, (routes) => kept.push(routes))).toEqual({
      outcome: "no-answer",
      at: silent,
    });
    expect(kept).toEqual([]);
    expect(air.link.reachedAddress()).toBeNull();

    // The home answers with its own key: kept first, ahead of the address kept before, and dialed.
    expect(
      await reachAnother(reached, grant, probe, (routes) => {
        kept.push(routes);
        air.link.reachAt(routes.at);
      }),
    ).toEqual({ outcome: "reached", at: reached });
    expect(kept).toEqual([{ at: reached, also: [grant.at] }]);
    await air.until(() => air.link.state().contact === "in-reach");
    expect(air.link.reachedAddress()).toBe(reached);
  });

  // The captain's choice on the review of this part: Try it cuts a dial still under way short.
  it("cuts short a dial still waiting on an old address and dials the one that answered at once", async () => {
    const at = await home();
    const joined = await at.join();
    // An old address that takes the connection and never answers TLS, so a
    // dial there waits out its whole limit unless it is cut short.
    const stalled = new Set<Socket>();
    let closed = 0;
    const silent = createNetServer((socket) => {
      stalled.add(socket);
      // Read what the dial sends, unanswered, so its close is heard.
      socket.resume();
      socket.on("error", () => {});
      socket.on("close", () => {
        closed += 1;
      });
    });
    await new Promise<void>((done) => silent.listen(0, "127.0.0.1", done));
    const old = `127.0.0.1:${(silent.address() as AddressInfo).port}`;
    try {
      // A wait between tries longer than the test, so only a dial at once reaches it.
      const air = follow({ ...joined, at: old, also: [] }, { retryMs: [60_000] });
      air.link.start();
      await vi.waitFor(() => expect(stalled.size).toBe(1));
      const given = Date.now();
      air.link.reachAt(joined.at);
      await air.until(() => air.link.state().contact === "in-reach");
      expect(Date.now() - given).toBeLessThan(HOME_DIAL_TIMEOUT_MS / 2);
      expect(air.link.reachedAddress()).toBe(joined.at);
      await vi.waitFor(() => expect(closed).toBe(1));
    } finally {
      for (const socket of stalled) socket.destroy();
      await new Promise((done) => silent.close(done));
    }
  });

  it("changes nothing for a window that reaches its home only through the home's SSH", async () => {
    const at = await home();
    const joined = await at.join();
    const grant: DeviceGrant = { ...joined, via: "ssh" };
    let probed = false;
    expect(
      await reachAnother(
        joined.at,
        grant,
        async () => {
          probed = true;
        },
        () => {},
      ),
    ).toEqual({ outcome: "no-route" });
    expect(probed).toBe(false);
  });
});

describe("a device when the first mate moves to another computer", () => {
  /**
   * The same record at number 2 on another computer: a move's destination,
   * or with `takeOver`, a computer that kept a copy and took over by that id.
   */
  async function movedHome(
    from: Awaited<ReturnType<typeof home>>,
    { takeOver, name = "Mac mini" }: { takeOver?: string; name?: string } = {},
  ) {
    const dir = join(scratchDir("infinitary-home-link-moved-"), "devices");
    cpSync(from.dir, dir, { recursive: true });
    writeHomeNumber(dir, 2);
    // As the takeover writes it in the record it starts from (src/core/standby/takeOver.ts).
    if (takeOver)
      writeFileSync(
        join(dir, "take-over.json"),
        JSON.stringify({
          version: 1,
          id: takeOver,
          at: Date.now(),
          homeNumber: 2,
          deviceId: name === "Mac mini" ? "mini" : "studio",
          name,
          stream: "c3f0e2a4-5b6d-4e7f-8a9b-0c1d2e3f4a5b",
          seq: 41,
        }),
      );
    // Only its own loopback address, as `home` offers.
    const port = await claimedPort();
    const pairing = new DevicePairing({ dir, onProblem: () => {}, interfaces: () => ({}), port });
    const core = standInCore();
    const connection = startConnection({
      ...core,
      devices: pairing,
      port,
      name: () => name,
      heartbeatMs: 60_000,
    });
    await connection.settled();
    stops.push(async () => {
      await connection.close();
      pairing.dispose();
    });
    return { ...core, at: `127.0.0.1:${port}`, connection, pairing };
  }

  // Intent: the plan's journey "two homes with one number stop and ask" (docs/devices.md,
  // "Two homes with one number"): two copies that each took over reach the same number.
  it("keeps the takeover it heard with a number, and refuses a second home that says that number with another takeover", async () => {
    const pro = await home();
    const grant = await pro.join();
    await pro.quit();
    const first = "6f1c1a52-8d1e-4d7a-9a51-2f0d7c1e4b11";
    const second = "0b8e3f7a-4c2d-4e5f-8a9b-1c2d3e4f5a6b";
    const mini = await movedHome(pro, { takeOver: first });
    const studio = await movedHome(pro, { takeOver: second, name: "Mac Studio" });

    const heard: HeardTakeOver[] = [];
    const air = follow({ ...grant, at: mini.at }, { onTakeOver: (each) => heard.push(each) });
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    expect(heard).toEqual([{ number: 2, id: first }]);
    expect(air.link.state().twoHomes).toBeUndefined();

    // Kept across a restart, it dials the other copy that took over at the same number.
    const stray = follow({ ...grant, at: studio.at }, { homeNumber: 2, heardTakeOver: heard[0] });
    stray.link.start();
    await stray.until(() => stray.link.state().twoHomes !== undefined);
    expect(stray.link.state().twoHomes).toEqual({ name: "Mac Studio" });
    expect(stray.states.map((state) => state.contact)).not.toContain("in-reach");

    // A device that never heard which takeover made its home takes either, as one from before did.
    const before = follow({ ...grant, at: studio.at }, { homeNumber: 2 });
    before.link.start();
    await before.until(() => before.link.state().contact === "in-reach");
    expect(before.link.state().twoHomes).toBeUndefined();
  });

  // Intent: the captain's choice for two homes that cannot reach each other: "The window
  // tells both computers; each pauses and asks" (docs/devices.md, "Two homes with one number").
  it("a window that hears a second home tells it of the home it follows, and that home of the second", async () => {
    const pro = await home();
    const grant = await pro.join();
    await pro.quit();
    const first = "6f1c1a52-8d1e-4d7a-9a51-2f0d7c1e4b11";
    const second = "0b8e3f7a-4c2d-4e5f-8a9b-1c2d3e4f5a6b";
    const mini = await movedHome(pro, { takeOver: first });
    const studio = await movedHome(pro, { takeOver: second, name: "Mac Studio" });
    // Each keeps the other as a copy, so each welcome lists the other's address too.
    mini.pairing.offerCopies(() => [[studio.at]]);
    studio.pairing.offerCopies(() => [[mini.at]]);
    const told = (at: { asked: { channel: string; args: unknown }[] }) =>
      at.asked.filter((each) => each.channel === "inf:standby:other-home");

    // The window followed Mac mini's home 2, and dials Mac Studio first after a restart.
    const window = follow(
      { ...grant, at: studio.at, also: [mini.at] },
      { homeNumber: 2, heardTakeOver: { number: 2, id: first } },
    );
    window.link.start();
    await window.until(() => window.link.state().contact === "in-reach");
    expect(window.link.state().twoHomes).toEqual({ name: "Mac Studio" });
    // Mac Studio heard of the home the window follows, where it answers.
    await vi.waitFor(() => expect(told(studio)).toHaveLength(1));
    expect(told(studio)[0]?.args).toEqual([
      { name: null, homeNumber: 2, takeOver: first, addresses: [mini.at] },
    ]);
    // Mac mini heard of Mac Studio on its welcome, where Mac Studio answered first.
    await vi.waitFor(() => expect(told(mini)).toHaveLength(1));
    const [ofStudio] = (told(mini)[0]?.args ?? []) as [{ addresses: string[] }];
    expect(ofStudio).toMatchObject({ name: "Mac Studio", homeNumber: 2, takeOver: second });
    expect(ofStudio.addresses[0]).toBe(studio.at);
  });

  it("follows the move frame to the new home and keeps its number, then refuses the home the move left behind", async () => {
    const pro = await home();
    const grant = await pro.join();
    const mini = await movedHome(pro);
    const numbers: number[] = [];
    const moves: HomeMoved[] = [];
    const air = follow(grant, {
      onHomeNumber: (number) => numbers.push(number),
      onMoved: (moved) => moves.push(moved),
    });
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    expect(air.link.state().name).toBe("MacBook Pro");

    const moved = { homeNumber: 2, addresses: [mini.at], to: "mini", name: "Mac mini" };
    await pro.connection().moved(moved);
    await air.until(
      () => air.link.state().contact === "in-reach" && air.link.state().name === "Mac mini",
    );
    expect(numbers).toEqual([2]);
    expect(moves).toEqual([moved]);

    // A device that heard number 2 dials the old address, where number 1 answers again: it never takes it.
    await pro.listen();
    const old = follow({ ...grant, at: pro.at }, { homeNumber: 2 });
    old.link.start();
    await old.until(() => old.link.state().contact === "lost");
    expect(old.states.map((state) => state.contact)).not.toContain("in-reach");
  });

  it("follows the old home that started the first mate again above the move's number, and refuses the destination if it comes back", async () => {
    const pro = await home();
    const grant = await pro.join();
    // The destination took the record at number 2 and never answered the old home.
    const mini = await movedHome(pro);
    const numbers: number[] = [];
    const air = follow(grant, { onHomeNumber: (number) => numbers.push(number) });
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    // The captain starts the first mate on the old home again: it takes number 3, never lower.
    pro.pairing.raiseHomeNumber(3);
    pro.pairing.raiseHomeNumber(2);
    await pro.quit();
    await air.until(() => air.link.state().contact !== "in-reach");
    await pro.listen();
    await air.until(() => air.link.state().contact === "in-reach" && numbers.includes(3));
    expect(air.link.state().name).toBe("MacBook Pro");

    // A device that heard number 3 reaching the destination, at number 2, never takes it.
    const stray = follow({ ...grant, at: mini.at }, { homeNumber: 3 });
    stray.link.start();
    await stray.until(() => stray.link.state().contact === "lost");
    expect(stray.states.map((state) => state.contact)).not.toContain("in-reach");
  });

  it("refuses a view's change while the first mate moves, but lets Start my first mate here again through", async () => {
    const pro = await home();
    const air = follow(await pro.join());
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    const holding = "Your first mate is moving to Mac mini. Try again once it has.";
    pro.connection().hold(holding);
    await expect(air.link.invoke("inf:cards:close", ["card-1"])).rejects.toThrow(holding);
    await expect(air.link.invoke("inf:home-move:start-here", [])).resolves.toEqual({
      ok: true,
      text: "Your first mate starts here again.",
    });
    expect(pro.asked.map((asked) => asked.channel)).toContain("inf:home-move:start-here");
    expect(pro.asked.map((asked) => asked.channel)).not.toContain("inf:cards:close");
  });

  it("leaves a work request unanswered while the home moves, and the new home answers it once", async () => {
    const pro = await home();
    const grant = await pro.joinWork();
    const mini = await movedHome(pro);
    const { link, states, until } = follow(grant);
    link.start();
    await until(() => states.at(-1)?.contact === "in-reach");

    pro.connection().hold("Your first mate is moving to Mac mini. Try again once it has.");
    const request = [{ task: "t1", callId: "call-1", text: "While it moves." }];
    const answered = link.ask("inf:work:progress", request);
    await pro.connection().moved({ homeNumber: 2, addresses: [mini.at], to: "mini" });
    await until(() => mini.asked.length === 1);
    mini.answerWork();
    expect(await answered).toEqual({ text: "Noted." });
    // The old home never ran it: the move's record carries nothing it did after the stop.
    expect(pro.asked.filter((each) => each.channel === "inf:work:progress")).toEqual([]);
    expect(mini.asked).toEqual([{ channel: "inf:work:progress", args: request }]);
    expect(link.waiting()).toBe(0);
  });
});

describe("a computer that runs work, on its side of the connection", () => {
  // Intent: INF-311's accepted window 3 guard withdraws both never-sent and previously-sent calls.
  it.for([false, true])(
    "withdraws an expired request permanently (sent before drop: %s) (INF-312)",
    async (sent, { signal }) => {
      expect(PLACED_REQUEST_WAIT_MS).toBeLessThan(PLACED_TOOL_WAIT_MS);
      const at = await home();
      const grant = await at.joinWork();
      const { link, states, until } = follow(grant);
      link.start();
      await until(() => states.at(-1)?.contact === "in-reach");
      const controller = new AbortController();
      if (!sent) {
        await at.quit();
        await until(() => states.at(-1)?.contact !== "in-reach");
      }
      const answer = link.ask(
        "inf:work:progress",
        [{ task: "t1", callId: "expired", text: "Hi." }],
        controller.signal,
      );
      const reason = new Error("Caller withdrew its request");
      // Settled, never rejected: a test abandoned past its budget leaves no
      // rejection unhandled for a later test to be blamed for (INF-722).
      const outcome = Promise.allSettled([answer]);
      if (sent) {
        await until(() => at.asked.length === 1);
        await at.quit();
        await until(() => states.at(-1)?.contact !== "in-reach");
      }
      withFakeTimers(signal, () => {
        setTimeout(() => controller.abort(reason), PLACED_REQUEST_WAIT_MS);
        vi.advanceTimersByTime(PLACED_REQUEST_WAIT_MS);
      });
      expect(await outcome).toMatchObject([
        { status: "rejected", reason: { name: "Error", everSent: sent, cause: reason } },
      ]);
      expect(link.waiting()).toBe(0);
      const requests = at.asked.length;
      await at.listen();
      await until(() => states.at(-1)?.contact === "in-reach");
      expect(at.asked).toHaveLength(requests);
      console.info("Window 3 recovery:", {
        sent,
        waiting: link.waiting(),
        requestsAfterReturn: at.asked.length,
      });
    },
  );

  it("asks a work request again on each new connection until the home answers it, and then once", async () => {
    const at = await home();
    const { link, states, until } = follow(await at.joinWork());
    link.start();
    await until(() => states.at(-1)?.contact === "in-reach");
    const request = [{ task: "t1", callId: "call-1", text: "Across a quit." }];
    const answered = link.ask("inf:work:progress", request);
    await until(() => at.asked.length === 1);

    await at.quit();
    await until(() => states.at(-1)?.contact !== "in-reach");
    expect(link.waiting()).toBe(1);
    await at.listen();
    await until(() => at.asked.length === 2);
    at.answerWork();
    expect(await answered).toEqual({ text: "Noted." });
    expect(at.asked).toEqual([
      { channel: "inf:work:progress", args: request },
      { channel: "inf:work:progress", args: request },
    ]);
    expect(link.waiting()).toBe(0);
  });

  it("answers what the home asks it on the connection it was asked on, refusals included", async () => {
    const at = await home();
    const grant = await at.joinWork();
    const { link, states, until } = follow(grant, {
      onInvoke: async (channel) => {
        if (channel === "inf:session:roster") return { tasksDir: "/w/tasks", tasks: [] };
        throw new Error(`${channel} is not a request this computer answers.`);
      },
    });
    link.start();
    await until(() => states.at(-1)?.contact === "in-reach");
    expect(await at.connection().ask(grant.deviceId, "inf:session:roster", [])).toEqual({
      tasksDir: "/w/tasks",
      tasks: [],
    });
    await expect(at.connection().ask(grant.deviceId, "inf:session:launch", [])).rejects.toThrow(
      "not a request this computer answers",
    );
    // A device that answers nothing refuses every request.
    const plain = await at.joinWork();
    const silent = follow(plain);
    silent.link.start();
    await silent.until(() => silent.states.at(-1)?.contact === "in-reach");
    await expect(at.connection().ask(plain.deviceId, "inf:session:roster", [])).rejects.toThrow(
      "not a request this device answers",
    );
  });

  it("ends a work request unanswered only when it stops", async () => {
    const at = await home();
    const { link, states, until } = follow(await at.joinWork());
    link.start();
    await until(() => states.at(-1)?.contact === "in-reach");
    at.holdWork();
    const asked = link.ask("inf:work:progress", [{ task: "t1", callId: "call-2", text: "Hi." }]);
    await until(() => at.asked.length === 1);
    link.close();
    await expect(asked).rejects.toThrow(HomeOutOfReachError);
    await expect(link.ask("inf:work:progress", [])).rejects.toThrow(HomeOutOfReachError);
  });
});

/**
 * Two spellings of channel names (the Infinitary rename, FI3-1780 step 2;
 * docs/connection.md "Two spellings"): each side writes its own spelling to
 * a side that says it reads it, and Firstmate 3000's otherwise, and reads
 * either as its own. The update order keeps its one name. A home and a
 * device stand in Infinitary's side with `speaks`.
 */
describe("a home and a device on two sides of the Infinitary rename", () => {
  it("reads a Firstmate 3000 home's pushes and orders as its own, and the update order keeps its one name", async () => {
    // A home that writes Firstmate 3000's names and reads both, as the bridge does.
    const at = await home({ speaks: "fm" });
    const grant = await at.joinWork();
    const asked: string[] = [];
    const mini = follow(grant, {
      onInvoke: async (channel) => {
        asked.push(channel);
        return { restarts: true };
      },
    });
    mini.link.start();
    await mini.until(() => mini.link.state().contact === "in-reach");
    expect(mini.wire.sent[0]).toMatchObject({ t: "hello", spellings: ["fm", "inf"] });
    expect(mini.wire.heard[0]).toMatchObject({ t: "welcome", spellings: ["fm", "inf"] });

    await at.connection().ask(grant.deviceId, "inf:session:open", []);
    await at.connection().ask(grant.deviceId, "fm:firstmate:update", [], { anyVersion: true });
    expect(channelsOf(mini.wire.heard, "invoke")).toEqual([
      "fm:session:open",
      "fm:firstmate:update",
    ]);
    expect(asked).toEqual(["inf:session:open", "fm:firstmate:update"]);
    // What it asks goes in its own spelling, which the home said it reads.
    at.answerWork();
    await expect(mini.link.ask("inf:work:progress", { id: "a" })).resolves.toEqual({
      text: "Noted.",
    });
    expect(channelsOf(mini.wire.sent, "invoke")).toEqual(["inf:work:progress"]);
  });

  it("writes its pushes in Infinitary's names, and Firstmate 3000's to a device from before the rename", async () => {
    const at = await home();
    const air = follow(await at.join());
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    // A device whose hello says nothing of spellings, as one from before the rename.
    const old = await connectClient(await at.join("Old Mac"), { spellings: null });
    expect(old.welcome).toMatchObject({ spellings: ["fm", "inf"] });

    at.events.emit("inf:models:changed", { ok: true });
    await air.until(() => air.pushes.length === 1);
    expect(air.pushes[0]).toEqual({ channel: "inf:models:changed", payload: { ok: true } });
    expect(channelsOf(air.wire.heard, "push")).toEqual(["inf:models:changed"]);
    const heard = await old.push((push) => (push.channel as string) === "fm:models:changed");
    expect(heard.seq).toBe(air.wire.heard.find((frame) => frame.t === "push")?.seq);
    await old.close();
  });

  it("answers a device that writes Firstmate 3000's names, as the bridge does", async () => {
    const at = await home();
    const air = follow(await at.join(), { speaks: "fm" });
    air.link.start();
    await air.until(() => air.link.state().contact === "in-reach");
    await expect(air.link.invoke("inf:app:healthcheck", [])).resolves.toMatchObject({ ok: true });
    await expect(air.link.invoke("inf:cards:close", ["card-1"])).resolves.toEqual({ ok: true });
    expect(channelsOf(air.wire.sent, "invoke")).toEqual(["fm:app:healthcheck", "fm:cards:close"]);
    expect(at.asked.map(({ channel }) => channel)).toEqual([
      "inf:app:healthcheck",
      "inf:cards:close",
    ]);
    // It said it reads both, so it is written Infinitary's.
    at.events.emit("inf:models:changed", { ok: true });
    await air.until(() => air.pushes.length === 1);
    expect(channelsOf(air.wire.heard, "push")).toEqual(["inf:models:changed"]);
  });
});

/**
 * Contract changes by name (INF-519, the captain's choice that a feature
 * waits for the other computer by name: each computer lists its changes when
 * it connects): a computer's hello and its home's welcome list this build's
 * changes, each side keeps what the other listed, and a side from before
 * names lists nothing, so it has no change.
 */
describe("a home and a computer that list their contract changes", () => {
  // A change at the next minor, which a feature would wait for.
  const limits = contractChange(
    "plan-label-limits",
    readContractChanges([`major-${CONTRACT_CHANGES.major}.md`, "plan-label-limits.md"]),
  );

  it("lists this build's changes in the hello and the welcome, and each side keeps the other's", async () => {
    const at = await home();
    const heard: (WorkDeviceVersion | null)[] = [];
    at.connection().onWorkVersion((_device, version) => heard.push(version));
    const mini = follow(await at.joinWork());
    expect(mini.link.state().homeChanges).toBeNull();
    mini.link.start();
    await mini.until(() => mini.link.state().contact === "in-reach");
    const [hello] = mini.wire.sent;
    const [welcome] = mini.wire.heard;
    // The names every older build reads stay within its 256; the rest ride the second list.
    const first = CONTRACT_CHANGES.names.filter((name) => CHANGES_LISTED_FIRST.includes(name));
    const later = CONTRACT_CHANGES.names.filter((name) => !CHANGES_LISTED_FIRST.includes(name));
    expect(later).toContain("later-changes");
    expect(first.length).toBeLessThanOrEqual(256);
    for (const frame of [hello, welcome])
      expect(frame).toMatchObject({ changes: first, laterChanges: later });
    expect(mini.link.state().homeChanges).toEqual(CONTRACT_CHANGES.names);
    await expect.poll(() => heard.at(-1)?.changes ?? []).toEqual(CONTRACT_CHANGES.names);
  });

  it("has a change only from a side that listed it", async () => {
    const at = await home({ changes: ["plan-label-limits"] });
    const heard: (WorkDeviceVersion | null)[] = [];
    at.connection().onWorkVersion((_device, version) => heard.push(version));
    const grant = await at.joinWork();
    const mini = follow(grant, { changes: ["plan-label-limits"] });
    mini.link.start();
    await mini.until(() => mini.link.state().contact === "in-reach");
    // A name added after the 256 every older build reads rides the second list both ways.
    for (const frame of [mini.wire.sent[0], mini.wire.heard[0]]) {
      expect(frame).toMatchObject({ laterChanges: ["plan-label-limits"] });
      expect(frame).not.toHaveProperty("changes");
    }
    expect(listsChange(mini.link.state().homeChanges, limits)).toBe(true);
    await expect.poll(() => listsChange(heard.at(-1)?.changes, limits)).toBe(true);
    mini.link.close();
    await expect.poll(() => heard.at(-1)).toBeNull();

    // A computer from before names says none, so its home gives it no change.
    const older = follow(grant, { changes: [] });
    older.link.start();
    await older.until(() => older.link.state().contact === "in-reach");
    expect(older.wire.sent[0]).not.toHaveProperty("changes");
    await expect.poll(() => heard.at(-1)).toMatchObject({ takesWork: true });
    expect(heard.at(-1)).not.toHaveProperty("changes");
    expect(listsChange(heard.at(-1)?.changes, limits)).toBe(false);
  });

  it("gives a home from before names no change", async () => {
    const at = await home({ changes: [] });
    const mini = follow(await at.joinWork(), { changes: ["plan-label-limits"] });
    mini.link.start();
    await mini.until(() => mini.link.state().contact === "in-reach");
    expect(mini.wire.heard[0]).not.toHaveProperty("changes");
    expect(mini.link.state().homeChanges).toEqual([]);
    expect(listsChange(mini.link.state().homeChanges, limits)).toBe(false);
  });
});

describe("a device's own name", () => {
  it("keeps what a device may carry and cuts it to length", () => {
    expect(asDeviceName("  Sam's MacBook Air \n")).toBe("Sam's MacBook Air");
    expect(asDeviceName("x".repeat(80))).toBe("x".repeat(64));
    expect(asDeviceName("")).toBeNull();
    expect(asDeviceName("bad‮name")).toBeNull();
  });
});

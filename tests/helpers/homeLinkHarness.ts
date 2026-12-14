import { createHash } from "node:crypto";
import { join } from "node:path";
import type { Spelling } from "@shared/codeNames";
import type { DeviceGrant, DeviceView } from "@shared/devices";
import type { HomeMoved } from "@shared/homeMove";
import { HOME_CAPABILITIES, PROTOCOL_VERSION, parseInvokeRequest } from "@shared/ipc";
import { expect } from "vitest";
import type { WebSocket } from "ws";
import { type HomeConnection, startConnection } from "../../src/core/connection/connection";
import { FramePartsReader } from "../../src/core/connection/frameParts";
import { claimLink, dialHome } from "../../src/core/devices/dial";
import { HomeLink, type HomeLinkState } from "../../src/core/devices/homeLink";
import type { HeardTakeOver } from "../../src/core/devices/homeNumber";
import { DevicePairing } from "../../src/core/devices/pairing";
import type { CoreDispatch } from "../../src/core/dispatcher";
import { CoreEventBus } from "../../src/core/events";
import type { ViewWindows } from "../../src/core/viewWindows";
import { claimedPort } from "./claimedPort";
import { scratchDir } from "./scratchDirs";

/**
 * The device's side of a home link against the real connection and pairing
 * with a stand-in core, shared by the link's test files (`src/core/devices/homeLink*.test.ts`).
 * A test file that uses `home` or `follow` stops what they start with `stopHomeLinks` after each test.
 */

export function standInCore() {
  const asked: { channel: string; args: unknown }[] = [];
  /** The home's windows, which hear a window's answer to an ask as its dispatcher hands it on. */
  let windows: ViewWindows | undefined;
  const dispatch = (async (channel, args, actor) => {
    asked.push({ channel, args });
    if (channel === "inf:view:answer" && windows) {
      const [id, said] = parseInvokeRequest("inf:view:answer", args);
      return windows.answered(id, said, actor);
    }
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
    hearWindows: (heard: ViewWindows) => {
      windows = heard;
    },
  };
}

export const digest = (text: string) => createHash("sha256").update(text).digest("hex");

export const stops: (() => Promise<void> | void)[] = [];

/** Stops each home and link the last test started, newest first. */
export async function stopHomeLinks(): Promise<void> {
  for (const stop of stops.splice(0).reverse()) await stop();
}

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
export async function home(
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

/** A link from a grant that keeps every state it reports and every push it hears. */
export function follow(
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
    /** Runs from a system package, and whether its own updater runs with no password. */
    systemPackage?: () => boolean;
    updatesItself?: () => Promise<boolean>;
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
    ...(options.systemPackage ? { systemPackage: options.systemPackage } : {}),
    ...(options.updatesItself ? { updatesItself: options.updatesItself } : {}),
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

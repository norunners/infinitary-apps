import { constants as cryptoConstants } from "node:crypto";
import { isIP, type Server, type Socket } from "node:net";
import { createServer, type Server as TlsServer } from "node:tls";
import { CONNECTION_PORT } from "@shared/connection";
import { type HomeFirewall, PAIRING_LINK_ALSO_MAX, splitDialAddress } from "@shared/devices";
import {
  HOME_REACH_LISTEN_MS,
  type HomeDialAnswer,
  type HomeDialAsk,
  type HomeDialWhy,
  type HomeReachAnswer,
  type HomeReachListenFailure,
} from "@shared/homeMove";
import { parseInvokeRequest } from "@shared/ipc";
import { isTailscaleDialTarget } from "@shared/tailscale";
import { onLocalNetwork } from "../connection/addresses";
import {
  HomeDialTimeoutError,
  HomeKeyMismatchError,
  pinnedSocket,
  probeHome,
} from "../devices/dial";

/**
 * Whether the old home can reach the computer it moves to (docs/devices.md,
 * "The Ready list"), checked before Move now and again before the stop
 * (`home-move-reach`): the destination listens a while at each address it
 * would offer, and the old home dials there pinned to the key it keeps for
 * that computer, so only that computer's own answer counts. A computer with
 * built-in Tailscale on also listens there, and its Tailscale address is
 * dialed as a window dials it after the move: directly, then through this
 * computer's own built-in Tailscale.
 */

/** How long the old home waits for each address, in milliseconds. */
export const REACH_DIAL_MS = 5_000;

/** How long the destination waits for its firewall's reading before it answers without one. */
const FIREWALL_LOOK_MS = 3_000;

/** Why the old home could not reach the destination at one address. */
export type ReachWhy = { kind: HomeDialWhy } | { kind: "listen"; failure: HomeReachListenFailure };

export type ReachResult = {
  /** The addresses that answered with the destination's key, in the order it offered them. */
  answered: string[];
  /** Each other address, with why. */
  tried: { address: string; why: ReachWhy }[];
  firewall?: HomeFirewall;
  /**
   * macOS keeps this app off the local network, which holds its dials there
   * (`localNetworkRefused`): read only when an address on the local network
   * had no answer or was refused, and none answered.
   */
  localNetworkRefused?: true;
};

/** A pinned dial: resolves once `address` answered with the key whose pin is `pin`. */
export type ReachDial = (
  address: string,
  pin: string,
  timeoutMs: number,
  signal?: AbortSignal,
) => Promise<void>;

/**
 * The dial the old home uses: TLS 1.3 pinned to `pin`, closed at once, with
 * nothing written (`probeHome`); on macOS it travels through nc to another
 * computer (`relayFor`), as every device's dial to a home does.
 */
export const pinnedReach: ReachDial = (address, pin, timeoutMs, signal) =>
  probeHome({ at: address }, pin, { timeoutMs, ...(signal ? { signal } : {}) });

/**
 * The same dial through this computer's built-in Tailscale (`dialTailscale`),
 * as a device dials a Tailscale address once its direct dial fails
 * (`dialOverTailscale` in `../devices/dial.ts`): the TLS and the pin are the
 * same, only the bytes go through the helper.
 */
export function pinnedReachThrough(
  dialTailscale: (target: string, timeoutMs: number, signal?: AbortSignal) => Promise<Socket>,
): ReachDial {
  return async (address, pin, timeoutMs, signal) => {
    const host = splitDialAddress(address)?.host ?? "";
    const stream = await dialTailscale(address, timeoutMs, signal);
    const socket = await pinnedSocket({ stream, servername: isIP(host) ? "" : host }, pin, null, {
      timeoutMs,
      signal,
    });
    socket.destroy();
  };
}

/**
 * Whether macOS's local network allowance on this computer may be why
 * nothing answered: an address on the local network, where macOS holds a
 * dial it was not allowed, had no answer or was refused, and none answered.
 */
export function mayBeHeldHere(result: ReachResult): boolean {
  if (result.answered.length) return false;
  return result.tried.some(({ address, why }) => {
    const host = splitDialAddress(address)?.host;
    return (
      host !== undefined &&
      onLocalNetwork(host) &&
      (why.kind === "no-answer" || why.kind === "refused")
    );
  });
}

/**
 * Dials every address of the destination's answer at once, each pinned to
 * `pin` for `timeoutMs`. With no pin, nothing can answer as that computer.
 * A Tailscale address that does not answer directly is dialed again through
 * `throughTailscale`, this computer's built-in Tailscale while it runs.
 */
export async function dialReach(
  answer: HomeReachAnswer,
  pin: string | undefined,
  dial: ReachDial,
  timeoutMs = REACH_DIAL_MS,
  throughTailscale?: ReachDial | null,
  signal?: AbortSignal,
): Promise<ReachResult> {
  const outcomes = await Promise.all(
    answer.addresses.map(async ({ address, failure }): Promise<ReachWhy | null> => {
      if (pin === undefined) return failure ? { kind: "listen", failure } : { kind: "refused" };
      try {
        await dial(address, pin, timeoutMs, signal);
        return null;
      } catch (caught) {
        // Its own reason says more than the dial's, another key's included: it could not listen there.
        if (failure) return { kind: "listen", failure };
        const why = await againThroughTailscale(
          address,
          pin,
          caught,
          timeoutMs,
          throughTailscale,
          signal,
        );
        return why ? { kind: why } : null;
      }
    }),
  );
  signal?.throwIfAborted();
  const answered: string[] = [];
  const tried: ReachResult["tried"] = [];
  answer.addresses.forEach(({ address }, index) => {
    const why = outcomes[index];
    if (why) tried.push({ address, why });
    else answered.push(address);
  });
  return { answered, tried, ...(answer.firewall ? { firewall: answer.firewall } : {}) };
}

/**
 * After a direct dial to `address` failed with `caught`: a Tailscale address
 * is dialed again through `throughTailscale` while it runs. Null once it
 * answered; otherwise why, another key's answer on either way first.
 */
async function againThroughTailscale(
  address: string,
  pin: string,
  caught: unknown,
  timeoutMs: number,
  throughTailscale: ReachDial | null | undefined,
  signal?: AbortSignal,
): Promise<HomeDialWhy | null> {
  signal?.throwIfAborted();
  if (!throughTailscale || !isTailscaleDialTarget(address)) return dialWhy(caught);
  try {
    await throughTailscale(address, pin, timeoutMs, signal);
    return null;
  } catch (again) {
    if (caught instanceof HomeKeyMismatchError || again instanceof HomeKeyMismatchError)
      return "other-key";
    return dialWhy(caught);
  }
}

/** Why a pinned dial did not reach its address, from what it threw. */
function dialWhy(caught: unknown): HomeDialWhy {
  if (caught instanceof HomeKeyMismatchError) return "other-key";
  return caught instanceof HomeDialTimeoutError ? "no-answer" : "refused";
}

/**
 * A device's side of your devices' check (`home-move-reach-devices`): a
 * computer that runs work answering `inf:home:dial`, or a window answering
 * `inf:devices:reach`, dials every address it was asked at once, pinned to
 * the pin the home sent, and answers each with why where that key did not
 * answer. A Tailscale address is dialed through `throughTailscale` too, the
 * device's own built-in Tailscale while it runs, as it reaches the first mate
 * there after the move.
 */
export async function answerDial(
  ask: HomeDialAsk,
  dial: ReachDial,
  timeoutMs = REACH_DIAL_MS,
  throughTailscale?: ReachDial | null,
  signal?: AbortSignal,
): Promise<HomeDialAnswer> {
  signal?.throwIfAborted();
  const addresses = await Promise.all(
    ask.addresses.map(async (address) => {
      const why = await dialEitherWay(address, ask.pin, dial, timeoutMs, throughTailscale, signal);
      return why ? { address, why } : { address };
    }),
  );
  signal?.throwIfAborted();
  return { addresses };
}

/**
 * One address of a device's answer, within one dial's `timeoutMs`: the home
 * waits for a device only that long and the way there and back
 * (`DEVICE_REACH_WAIT_MS`), so a Tailscale address is dialed directly and
 * through `throughTailscale` side by side, never one after the other, and a
 * way still dialing at the end counts as no answer; the Tailscale way's
 * helper may first have to start. Null once either way answered; otherwise
 * why, another key's answer on either way first.
 */
function dialEitherWay(
  address: string,
  pin: string,
  dial: ReachDial,
  timeoutMs: number,
  throughTailscale: ReachDial | null | undefined,
  signal?: AbortSignal,
): Promise<HomeDialWhy | null> {
  signal?.throwIfAborted();
  const ways = [dial];
  if (throughTailscale && isTailscaleDialTarget(address)) ways.push(throughTailscale);
  return new Promise((resolve) => {
    const failed: unknown[] = [];
    let done = false;
    const finish = (why: HomeDialWhy | null) => {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      signal?.removeEventListener("abort", stopped);
      resolve(why);
    };
    const verdict = (): HomeDialWhy => {
      if (failed.some((caught) => caught instanceof HomeKeyMismatchError)) return "other-key";
      return failed[0] === undefined ? "no-answer" : dialWhy(failed[0]);
    };
    const deadline = setTimeout(() => finish(verdict()), timeoutMs);
    deadline.unref?.();
    const stopped = () => finish("refused");
    signal?.addEventListener("abort", stopped, { once: true });
    ways.forEach((way, index) => {
      way(address, pin, timeoutMs, signal).then(
        () => finish(null),
        (caught: unknown) => {
          failed[index] = caught ?? new Error("The dial failed.");
          if (ways.every((_, at) => failed[at] !== undefined)) finish(verdict());
        },
      );
    });
  });
}

/** A window's answer to `inf:devices:reach`, asked by the home over `inf:view:ask`. */
export async function answerReachAsk(
  args: readonly unknown[],
  dial: ReachDial = pinnedReach,
  throughTailscale?: ReachDial | null,
  signal?: AbortSignal,
): Promise<HomeDialAnswer> {
  const [ask] = parseInvokeRequest("inf:devices:reach", args);
  return answerDial(ask, dial, REACH_DIAL_MS, throughTailscale, signal);
}

/** `addresses` with those in `first` ahead, each side in its own order. */
export function answeredFirst(addresses: readonly string[], first: readonly string[]): string[] {
  return [
    ...addresses.filter((address) => first.includes(address)),
    ...addresses.filter((address) => !first.includes(address)),
  ];
}

/** The most addresses a move offers, as many as a link carries. */
const OFFERED_MAX = PAIRING_LINK_ALSO_MAX + 1;

/**
 * The addresses a move offers: this computer's own, then its built-in
 * Tailscale ones, as a welcome orders them, nine at most with every
 * Tailscale one kept.
 */
export function withTailnet(own: readonly string[], tailnet: readonly string[]): string[] {
  const kept = [...new Set(tailnet)].slice(0, OFFERED_MAX);
  const mine = [...new Set(own)].filter((address) => !kept.includes(address));
  return [...mine.slice(0, OFFERED_MAX - kept.length), ...kept];
}

/** A listen on this computer's built-in Tailscale device, until `close`. */
export type TailnetListen = (
  port: number,
  accept: (socket: Socket) => void,
) => Promise<{ addresses: string[]; close: () => void; ended: Promise<void> }>;

export type ReachListenerOptions = {
  /** The key and certificate this computer joined with, PEM, whose pin the home keeps for it. */
  own: () => { key: string; cert: string };
  /** Its own addresses it would offer, `host:port`. */
  addresses: () => string[];
  /**
   * Listens on its built-in Tailscale device while it is on
   * (`ClientTailscaleDialer.listen`), at `CONNECTION_PORT`, where the first
   * mate started here listens over Tailscale; absent where it has none.
   */
  tailnet?: TailnetListen;
  /** Its built-in Tailscale addresses while the device runs, as its status reads them; absent where it has none. */
  tailnetTargets?: () => string[];
  /** Its own firewall that may keep devices out, or null; absent on a computer that cannot tell. */
  firewall?: () => Promise<HomeFirewall | null>;
  log: (line: string) => void;
};

/**
 * The destination's side: listens at each address it would offer with TLS
 * 1.3 and the key it joined with, as a copy's own listener does
 * (`StandbyPeers.listenOn`), asks for the dialer's certificate without
 * refusing one, and closes each connection once its handshake ends; nothing
 * is read or written on it. With built-in Tailscale on, it listens there
 * too, through whichever process holds its Tailscale device, and offers its
 * Tailscale addresses after its own. It listens `HOME_REACH_LISTEN_MS` from
 * the last ask, and stops at `close`, which an arrive calls before the first
 * mate starts here and listens at the same addresses.
 */
export class ReachListener {
  private readonly servers = new Map<
    string,
    { server: Server; sockets: Set<Socket>; bound: Promise<HomeReachListenFailure | null> }
  >();
  private lifetime = new AbortController();
  private timer: NodeJS.Timeout | null = null;
  /** Its listen over built-in Tailscale, while one runs. */
  private readonly tailnetSockets = new Set<Socket>();
  private tailnet: Awaited<ReturnType<TailnetListen>> | null = null;
  private tailnetStarting: Promise<string[]> | null = null;
  /** Where its last listen over built-in Tailscale was heard, kept once it ends for an arrive's answer. */
  private tailnetAt: string[] = [];
  /** How many times it closed, so a listen that started across a close ends. */
  private closes = 0;

  constructor(private readonly options: ReachListenerOptions) {}

  /**
   * The addresses a move offers (`inf:home:ready`, `inf:home:arrive`): its
   * own, then its built-in Tailscale ones as its status reads them, or, where
   * another process holds its Tailscale device, as its last listen there
   * heard them.
   */
  offered(): string[] {
    const reading = this.options.tailnetTargets?.() ?? [];
    return withTailnet(this.options.addresses(), reading.length ? reading : this.tailnetAt);
  }

  async answer(policy?: AbortSignal): Promise<HomeReachAnswer> {
    const lifetime = this.lifetime;
    const signal = policy ? AbortSignal.any([lifetime.signal, policy]) : lifetime.signal;
    signal.throwIfAborted();
    const close = () => {
      if (this.lifetime === lifetime && policy?.aborted) this.close();
    };
    policy?.addEventListener("abort", close, { once: true });
    lifetime.signal.addEventListener("abort", () => policy?.removeEventListener("abort", close), {
      once: true,
    });
    const looked = this.firewall();
    const own = [...new Set(this.options.addresses())].slice(0, OFFERED_MAX);
    const [heard, tailnet] = await Promise.all([
      Promise.all(
        own.map(async (address) => ({ address, failure: await this.listenAt(address, signal) })),
      ),
      this.listenOverTailnet(),
    ]);
    signal.throwIfAborted();
    const addresses = withTailnet(own, tailnet);
    const listened = addresses.map((address) => {
      const failure = heard.find((each) => each.address === address)?.failure;
      return failure ? { address, failure } : { address };
    });
    for (const address of this.servers.keys())
      if (!addresses.includes(address)) this.closeAt(address);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.close(), HOME_REACH_LISTEN_MS);
    this.timer.unref?.();
    const firewall = await looked;
    signal.throwIfAborted();
    return { addresses: listened, ...(firewall ? { firewall } : {}) };
  }

  close(): void {
    this.closes += 1;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const lifetime = this.lifetime;
    this.lifetime = new AbortController();
    lifetime.abort();
    for (const address of this.servers.keys()) this.closeAt(address);
    this.tailnet?.close();
    this.tailnet = null;
    for (const socket of this.tailnetSockets) socket.destroy();
  }

  /**
   * Listens on its built-in Tailscale device, or keeps the listen already
   * running; the TLS server that takes each connection it hears never
   * listens itself. Nothing when the device is off or cannot listen.
   */
  private listenOverTailnet(): Promise<string[]> {
    const listen = this.options.tailnet;
    if (!listen) return Promise.resolve([]);
    if (this.tailnet) return Promise.resolve(this.tailnet.addresses);
    this.tailnetStarting ??= this.startTailnet(listen).finally(() => {
      this.tailnetStarting = null;
    });
    return this.tailnetStarting;
  }

  private async startTailnet(listen: TailnetListen): Promise<string[]> {
    const closes = this.closes;
    const server = this.tlsServer();
    try {
      const tailnet = await listen(CONNECTION_PORT, (socket) => {
        if (this.closes !== closes) {
          socket.destroy();
          return;
        }
        this.tailnetSockets.add(socket);
        socket.once("close", () => this.tailnetSockets.delete(socket));
        server.emit("connection", socket);
      });
      // A close that came while it started ends it at once.
      if (this.closes !== closes) {
        tailnet.close();
        return [];
      }
      this.tailnet = tailnet;
      this.tailnetAt = tailnet.addresses;
      // A listen that ends on its own is dropped, so the next answer listens there again.
      void tailnet.ended.then(() => {
        if (this.tailnet === tailnet) this.tailnet = null;
      });
      return tailnet.addresses;
    } catch (error) {
      // i18n-exempt: a line of the work log, not shown
      this.options.log(
        `could not listen over Tailscale for a move's reach check: ${String(error)}`,
      );
      this.tailnetAt = [];
      return [];
    }
  }

  private closeAt(address: string): void {
    const entry = this.servers.get(address);
    if (!entry) return;
    this.servers.delete(address);
    for (const socket of entry.sockets) socket.destroy();
    entry.server.close();
  }

  private async firewall(): Promise<HomeFirewall | null> {
    const look = this.options.firewall;
    if (!look) return null;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), FIREWALL_LOOK_MS);
    });
    try {
      return await Promise.race([look().catch(() => null), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** A TLS 1.3 server with the key it joined with that closes each connection once its handshake ends. */
  private tlsServer(): TlsServer {
    const { key, cert } = this.options.own();
    const server = createServer(
      {
        key,
        cert,
        requestCert: true,
        rejectUnauthorized: false,
        secureOptions: cryptoConstants.SSL_OP_NO_TICKET,
        minVersion: "TLSv1.3",
        handshakeTimeout: 10_000,
      },
      (socket) => socket.end(),
    );
    server.on("tlsClientError", () => {});
    return server;
  }

  private async listenAt(
    address: string,
    signal: AbortSignal,
  ): Promise<HomeReachListenFailure | null> {
    const pending = this.servers.get(address);
    if (pending) return pending.bound;
    const at = splitDialAddress(address);
    if (!at) return "failed";
    const server = this.tlsServer();
    const sockets = new Set<Socket>();
    server.prependListener("connection", (socket: Socket) => {
      if (signal.aborted) {
        socket.destroy();
        return;
      }
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
    });
    const bound = new Promise<HomeReachListenFailure | null>((resolve) => {
      const abort = () => {
        signal.removeEventListener("abort", abort);
        resolve("failed");
      };
      server.once("close", abort);
      signal.addEventListener("abort", abort, { once: true });
      server.once("error", (error: NodeJS.ErrnoException) => {
        // i18n-exempt: a line of the work log, not shown
        this.options.log(`could not listen at ${address} for a move's reach check: ${error.code}`);
        signal.removeEventListener("abort", abort);
        if (this.servers.get(address)?.server === server) this.closeAt(address);
        resolve(
          error.code === "EADDRNOTAVAIL"
            ? "not-here"
            : error.code === "EADDRINUSE"
              ? "in-use"
              : "failed",
        );
      });
      server.listen({ host: at.host, port: at.port, signal }, () => {
        server.on("error", () => {});
        signal.removeEventListener("abort", abort);
        resolve(signal.aborted ? "failed" : null);
      });
    });
    this.servers.set(address, { server, sockets, bound });
    return bound;
  }
}

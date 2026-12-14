import { constants as cryptoConstants } from "node:crypto";
import type { Server } from "node:net";
import { createServer } from "node:tls";
import { type HomeFirewall, splitDialAddress } from "@shared/devices";
import {
  HOME_REACH_LISTEN_MS,
  type HomeReachAnswer,
  type HomeReachListenFailure,
} from "@shared/homeMove";
import { onLocalNetwork } from "../connection/addresses";
import { HomeDialTimeoutError, HomeKeyMismatchError, probeHome } from "../devices/dial";

/**
 * Whether the old home can reach the computer it moves to (docs/devices.md,
 * "The Ready list"), checked before Move now and again before the stop
 * (`home-move-reach`): the destination listens a while at each address it
 * would offer, and the old home dials there pinned to the key it keeps for
 * that computer, so only that computer's own answer counts.
 */

/** How long the old home waits for each address, in milliseconds. */
export const REACH_DIAL_MS = 5_000;

/** How long the destination waits for its firewall's reading before it answers without one. */
const FIREWALL_LOOK_MS = 3_000;

/** Why the old home could not reach the destination at one address. */
export type ReachWhy =
  | { kind: "no-answer" }
  | { kind: "refused" }
  | { kind: "other-key" }
  | { kind: "listen"; failure: HomeReachListenFailure };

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
export type ReachDial = (address: string, pin: string, timeoutMs: number) => Promise<void>;

/**
 * The dial the old home uses: TLS 1.3 pinned to `pin`, closed at once, with
 * nothing written (`probeHome`); on macOS it travels through nc to another
 * computer (`relayFor`), as every device's dial to a home does.
 */
export const pinnedReach: ReachDial = (address, pin, timeoutMs) =>
  probeHome({ at: address }, pin, { timeoutMs });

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
 */
export async function dialReach(
  answer: HomeReachAnswer,
  pin: string | undefined,
  dial: ReachDial,
  timeoutMs = REACH_DIAL_MS,
): Promise<ReachResult> {
  const outcomes = await Promise.all(
    answer.addresses.map(async ({ address, failure }): Promise<ReachWhy | null> => {
      if (pin === undefined) return failure ? { kind: "listen", failure } : { kind: "refused" };
      try {
        await dial(address, pin, timeoutMs);
        return null;
      } catch (caught) {
        // Its own reason says more than the dial's, another key's included: it could not listen there.
        if (failure) return { kind: "listen", failure };
        if (caught instanceof HomeKeyMismatchError) return { kind: "other-key" };
        return caught instanceof HomeDialTimeoutError ? { kind: "no-answer" } : { kind: "refused" };
      }
    }),
  );
  const answered: string[] = [];
  const tried: ReachResult["tried"] = [];
  answer.addresses.forEach(({ address }, index) => {
    const why = outcomes[index];
    if (why) tried.push({ address, why });
    else answered.push(address);
  });
  return { answered, tried, ...(answer.firewall ? { firewall: answer.firewall } : {}) };
}

/** `addresses` with those in `first` ahead, each side in its own order. */
export function answeredFirst(addresses: readonly string[], first: readonly string[]): string[] {
  return [
    ...addresses.filter((address) => first.includes(address)),
    ...addresses.filter((address) => !first.includes(address)),
  ];
}

export type ReachListenerOptions = {
  /** The key and certificate this computer joined with, PEM, whose pin the home keeps for it. */
  own: () => { key: string; cert: string };
  /** The addresses it would offer, `host:port`. */
  addresses: () => string[];
  /** Its own firewall that may keep devices out, or null; absent on a computer that cannot tell. */
  firewall?: () => Promise<HomeFirewall | null>;
  log: (line: string) => void;
};

/**
 * The destination's side: listens at each address it would offer with TLS
 * 1.3 and the key it joined with, as a copy's own listener does
 * (`StandbyPeers.listenOn`), asks for the dialer's certificate without
 * refusing one, and closes each connection once its handshake ends; nothing
 * is read or written on it. It listens `HOME_REACH_LISTEN_MS` from the last
 * ask, and stops at `close`, which an arrive calls before the first mate
 * starts here and listens at the same addresses.
 */
export class ReachListener {
  private readonly servers = new Map<string, Server>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly options: ReachListenerOptions) {}

  async answer(): Promise<HomeReachAnswer> {
    const addresses = [...new Set(this.options.addresses())].slice(0, 9);
    const looked = this.firewall();
    const listened = await Promise.all(
      addresses.map(async (address) => {
        const failure = await this.listenAt(address);
        return failure ? { address, failure } : { address };
      }),
    );
    for (const [address, server] of this.servers)
      if (!addresses.includes(address)) {
        server.close();
        this.servers.delete(address);
      }
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.close(), HOME_REACH_LISTEN_MS);
    this.timer.unref?.();
    const firewall = await looked;
    return { addresses: listened, ...(firewall ? { firewall } : {}) };
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const server of this.servers.values()) server.close();
    this.servers.clear();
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

  private async listenAt(address: string): Promise<HomeReachListenFailure | null> {
    if (this.servers.has(address)) return null;
    const at = splitDialAddress(address);
    if (!at) return "failed";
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
    return new Promise((resolve) => {
      server.once("error", (error: NodeJS.ErrnoException) => {
        // i18n-exempt: a line of the work log, not shown
        this.options.log(`could not listen at ${address} for a move's reach check: ${error.code}`);
        resolve(
          error.code === "EADDRNOTAVAIL"
            ? "not-here"
            : error.code === "EADDRINUSE"
              ? "in-use"
              : "failed",
        );
      });
      server.listen({ host: at.host, port: at.port }, () => {
        server.on("error", () => {});
        this.servers.set(address, server);
        resolve(null);
      });
    });
  }
}

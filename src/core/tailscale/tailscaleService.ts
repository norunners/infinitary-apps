import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection, createServer, type Server as NetServer, type Socket } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { REMOTE_ACCESS_DISABLED } from "@shared/managedPolicy";
import {
  DEFAULT_TAILSCALE_STATUS,
  type TailscaleCaller,
  type TailscaleState,
  type TailscaleStatus,
  tailscaleCallerSchema,
  tailscaleHostname,
  tailscaleTargetsOf,
} from "@shared/tailscale";
import { hostEnv } from "../hostEnv";
import { tagTailscaleCaller } from "./callerTag";

const HEADER_MAX_BYTES = 4096;
const HEADER_TIMEOUT_MS = 5_000;
const READY_TIMEOUT_MS = 10_000;
const CERT_TIMEOUT_MS = 30_000;

export type TailscaleCertPair = {
  readonly domain: string;
  readonly certPem: string;
  readonly keyPem: string;
};

export const TAILSCALE_ENABLED_MARKER = "enabled.json";
export const TAILSCALE_OWNER_FILE = "owner.json";

export type TailscaleOwnerRole = "home" | "window" | "work";

export type TailscaleOwnerRecord = {
  readonly pid: number;
  readonly role: TailscaleOwnerRole;
  readonly token: string;
};

/**
 * Reads the single on/off store (`<userDataDir>/tailscale/enabled.json`) shared
 * by home, controlling-window, and work-helper modes. Defaults to false.
 */
export function readTailscaleEnabledFile(userDataDir: string): boolean {
  const marker = join(userDataDir, "tailscale", TAILSCALE_ENABLED_MARKER);
  if (!existsSync(marker)) return false;
  try {
    const parsed = JSON.parse(readFileSync(marker, "utf8")) as { enabled?: unknown };
    return parsed.enabled === true;
  } catch {
    return false;
  }
}

export function writeTailscaleEnabledFile(userDataDir: string, enabled: boolean): void {
  const stateDir = join(userDataDir, "tailscale");
  try {
    if (enabled) mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    if (existsSync(stateDir)) {
      writeFileSync(join(stateDir, TAILSCALE_ENABLED_MARKER), `${JSON.stringify({ enabled })}\n`, {
        mode: 0o600,
      });
    }
  } catch {
    // Best-effort persistence when folder cannot be written.
  }
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

/**
 * Reads `<userDataDir>/tailscale/owner.json` when held by a live process.
 */
export function readLiveTailscaleOwner(userDataDir: string): TailscaleOwnerRecord | null {
  const ownerFile = join(userDataDir, "tailscale", TAILSCALE_OWNER_FILE);
  if (!existsSync(ownerFile)) return null;
  try {
    const parsed = JSON.parse(readFileSync(ownerFile, "utf8")) as {
      pid?: unknown;
      role?: unknown;
      token?: unknown;
    };
    if (
      typeof parsed.pid === "number" &&
      (parsed.role === "home" || parsed.role === "window" || parsed.role === "work") &&
      typeof parsed.token === "string" &&
      isPidAlive(parsed.pid)
    ) {
      return { pid: parsed.pid, role: parsed.role, token: parsed.token };
    }
  } catch {
    // Corrupt or stale owner file.
  }
  return null;
}

export interface TailscaleServiceOptions {
  readonly remoteAccessDisabled?: () => boolean;
  /** App userData directory; private Tailscale state lives under `<userDataDir>/tailscale` (0700). */
  readonly userDataDir: string;
  /** Path to the `infinitary-tailscale` binary, or null when unavailable. */
  readonly binaryPath: string | null;
  /** Port the built-in Tailscale device listens on (0 for dial-only mode). */
  readonly listenPort: number;
  /** Returns this computer's display name (used for `infinitary-<name>`). */
  readonly computerName: () => string;
  /** Owner role for single-helper coordination on `<userDataDir>/tailscale`. */
  readonly role?: TailscaleOwnerRole;
  /** Optional override for reading on/off state in unit tests (defaults to `enabled.json`). */
  readonly readEnabled?: () => boolean;
  /** Optional override for writing on/off state in unit tests (defaults to `enabled.json`). */
  readonly writeEnabled?: (enabled: boolean) => void;
}

type HelperEvent = {
  event?: string;
  id?: string;
  dialAddr?: string;
  backendState?: string;
  authUrl?: string;
  tailnet?: string;
  account?: string;
  selfName?: string;
  dnsName?: string;
  tailscaleIPs?: string[];
  keyExpiry?: string;
  magicDnsEnabled?: boolean;
  httpsEnabled?: boolean;
  certDomains?: string[];
  domain?: string;
  certPem?: string;
  keyPem?: string;
  ok?: boolean;
  message?: string;
  error?: string;
};

function safeTokenMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function mapBackendState(backendState: string | undefined): TailscaleState {
  switch (backendState) {
    case "Running":
      return "running";
    case "NeedsLogin":
    case "NeedsMachineAuth":
      return "needs-login";
    case "Starting":
    case "NoState":
      return "starting";
    case "Stopped":
      return "off";
    default:
      return "starting";
  }
}

/**
 * Reads a single `\n`-terminated line from `socket` (bounded to `HEADER_MAX_BYTES`
 * and `timeoutMs`), pushing any remaining buffered bytes back onto `socket` so
 * subsequent TLS or protocol readers see an untouched stream.
 */
function readHeaderLine(socket: Socket, timeoutMs = HEADER_TIMEOUT_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onError = (err: Error) => fail(err);
    const onClose = () => fail(new Error("connection closed before header"));
    const timer = setTimeout(() => fail(new Error("header read timed out")), timeoutMs);

    const onData = (chunk: Buffer) => {
      const nl = chunk.indexOf(0x0a);
      if (nl !== -1) {
        total += nl;
        if (total > HEADER_MAX_BYTES) {
          fail(new Error("header exceeds limit"));
          return;
        }
        chunks.push(chunk.subarray(0, nl));
        const rest = chunk.subarray(nl + 1);
        settled = true;
        cleanup();
        socket.pause();
        if (rest.length > 0) {
          socket.unshift(rest);
        }
        resolve(Buffer.concat(chunks).toString("utf8"));
        return;
      }
      total += chunk.length;
      if (total > HEADER_MAX_BYTES) {
        fail(new Error("header exceeds limit"));
        return;
      }
      chunks.push(chunk);
    };

    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("close", onClose);
  });
}

/**
 * Owns this computer's built-in Tailscale device (`infinitary-tailscale` on tsnet).
 *
 * - Off by default; starts only when enabled in Settings -> Devices or via the
 *   first mate's consent card.
 * - Spawns the helper via `hostEnv()` with private state in `userData/tailscale`
 *   (mode 0700) and log upload compiled out.
 * - Incoming Tailscale streams arrive over a token-authenticated loopback channel
 *   and are handed directly into the devices' TLS 1.3 listener unchanged.
 * - Outgoing dials go through the helper's token-authenticated loopback dial proxy
 *   and return a raw socket for `pinnedSocket`.
 */
export const TAILSCALE_DIAL_PROXY_FILE = "dial-proxy.json";

/**
 * Dials `target` (`host:port`) through a running `infinitary-tailscale` helper's
 * token-authenticated loopback dial proxy.
 */
export async function dialTailscaleProxy(
  dialAddr: string,
  token: string,
  target: string,
  timeoutMs = 10_000,
  signal?: AbortSignal,
): Promise<Socket> {
  signal?.throwIfAborted();
  const [host, portStr] = dialAddr.split(":");
  const port = Number(portStr);
  if (!host || !Number.isFinite(port)) {
    throw new Error(`Invalid Tailscale dial proxy address: ${dialAddr}`);
  }
  const socket = await new Promise<Socket>((resolve, reject) => {
    const conn = createConnection({ host, port, ...(signal ? { signal } : {}) });
    const timer = setTimeout(() => {
      conn.destroy();
      reject(new Error("Timed out connecting to Tailscale dial proxy."));
    }, timeoutMs);
    conn.once("connect", () => {
      clearTimeout(timer);
      resolve(conn);
    });
    conn.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  try {
    signal?.throwIfAborted();
    socket.write(`${JSON.stringify({ token, target })}\n`);
    const respLine = await readHeaderLine(socket, timeoutMs);
    signal?.throwIfAborted();
    const resp = JSON.parse(respLine) as { ok?: boolean; error?: string };
    if (!resp.ok) {
      socket.destroy();
      throw new Error(resp.error ?? "Tailscale dial failed.");
    }
    socket.resume();
    return socket;
  } catch (err) {
    socket.destroy();
    throw err;
  }
}

/** A listen on this device's tailnet that lasts until `close`. */
export type TailscaleListen = {
  /** This device's `host:port` targets at the port it listens on, as `TailscaleService.targets` reads them. */
  readonly addresses: string[];
  readonly close: () => void;
  /** Settles once the listen ends, by `close` or on its own: the helper restarting, another process taking the device, or Tailscale turning off. */
  readonly ended: Promise<void>;
};

/**
 * Listens on `port` of this computer's built-in Tailscale device through a
 * running helper's token-authenticated loopback dial proxy, whichever
 * process owns the helper (a move's reach check, docs/devices.md, "The Ready
 * list"): the helper holds the listen while the proxy connection stays open
 * and forwards each connection to a loopback channel opened here, under the
 * same token, where `accept` takes it unchanged. Rejects when the helper
 * cannot listen there, as an older helper that only dials cannot.
 */
export async function listenTailscaleProxy(
  dialAddr: string,
  token: string,
  port: number,
  accept: (socket: Socket, caller: TailscaleCaller) => void,
  timeoutMs = 10_000,
): Promise<TailscaleListen> {
  const forward = createServer((socket) => {
    void acceptForwarded(socket, token, () => accept);
  });
  const forwardAddr = await new Promise<string>((resolve, reject) => {
    forward.once("error", reject);
    forward.listen({ host: "127.0.0.1", port: 0 }, () => {
      forward.off("error", reject);
      const addr = forward.address();
      if (!addr || typeof addr === "string")
        reject(new Error("No loopback channel to listen through."));
      else resolve(`127.0.0.1:${addr.port}`);
    });
  });
  const [host, portStr] = dialAddr.split(":");
  let control: Socket | undefined;
  const close = () => {
    control?.destroy();
    forward.close();
  };
  try {
    control = await new Promise<Socket>((resolve, reject) => {
      const conn = createConnection({ host, port: Number(portStr) });
      const timer = setTimeout(() => {
        conn.destroy();
        reject(new Error("Timed out connecting to Tailscale dial proxy."));
      }, timeoutMs);
      conn.once("connect", () => {
        clearTimeout(timer);
        resolve(conn);
      });
      conn.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    control.write(`${JSON.stringify({ token, listen: port, forwardAddr })}\n`);
    const resp = JSON.parse(await readHeaderLine(control, timeoutMs)) as {
      ok?: boolean;
      error?: string;
      tailscaleIPs?: unknown;
      dnsName?: unknown;
    };
    if (!resp.ok) throw new Error(resp.error ?? "Tailscale listen failed.");
    // The helper ends the listen when this connection closes, from either side.
    control.on("error", () => {});
    const live = control;
    const ended = new Promise<void>((resolve) => {
      live.once("close", () => {
        forward.close();
        resolve();
      });
    });
    control.resume();
    const ips = Array.isArray(resp.tailscaleIPs)
      ? resp.tailscaleIPs.filter((ip): ip is string => typeof ip === "string")
      : [];
    const dnsName = typeof resp.dnsName === "string" ? resp.dnsName : undefined;
    return { addresses: tailscaleTargetsOf(ips, dnsName, port), close, ended };
  } catch (err) {
    close();
    throw err;
  }
}

/** Hands a socket forwarded from the helper to `handler` once its header shows the helper's token. */
async function acceptForwarded(
  socket: Socket,
  expectedToken: string,
  handlerOf: () => ((socket: Socket, caller: TailscaleCaller) => void) | null,
): Promise<void> {
  try {
    const line = await readHeaderLine(socket);
    const parsed = JSON.parse(line) as { token?: unknown; caller?: unknown };
    if (typeof parsed.token !== "string" || !safeTokenMatch(parsed.token, expectedToken)) {
      socket.destroy();
      return;
    }
    const callerParsed = tailscaleCallerSchema.safeParse(parsed.caller ?? {});
    const caller: TailscaleCaller = callerParsed.success ? callerParsed.data : {};
    tagTailscaleCaller(socket, caller);
    const handler = handlerOf();
    if (!handler) {
      socket.destroy();
      return;
    }
    handler(socket, caller);
    socket.resume();
  } catch {
    socket.destroy();
  }
}

export class TailscaleService {
  private current: TailscaleStatus;
  private readonly listeners = new Set<(status: TailscaleStatus) => void>();
  private incomingHandler: ((socket: Socket, caller: TailscaleCaller) => void) | null = null;
  private child: ChildProcess | null = null;
  private forwardServer: NetServer | null = null;
  private readonly forwarded = new Set<Socket>();
  private token: string | null = null;
  private dialAddr: string | null = null;
  private writtenProxyToken: string | null = null;
  private writtenOwnerToken: string | null = null;
  private ownerWatch: NodeJS.Timeout | null = null;
  private reqSeq = 0;
  private readonly pending = new Map<
    string,
    { resolve: (ev: HelperEvent) => void; reject: (err: Error) => void; timer: NodeJS.Timeout }
  >();
  private closing = false;
  private starting: Promise<void> | null = null;
  private readonly role: TailscaleOwnerRole;
  private readonly readEnabledFn: () => boolean;
  private readonly writeEnabledFn: (enabled: boolean) => void;

  constructor(private readonly options: TailscaleServiceOptions) {
    this.role = options.role ?? "home";
    this.readEnabledFn =
      options.readEnabled ?? (() => readTailscaleEnabledFile(options.userDataDir));
    this.writeEnabledFn =
      options.writeEnabled ??
      ((enabled) => writeTailscaleEnabledFile(options.userDataDir, enabled));
    const enabled = !this.options.remoteAccessDisabled?.() && this.readEnabledFn();
    const available = this.options.binaryPath !== null;
    this.current = {
      ...DEFAULT_TAILSCALE_STATUS,
      enabled,
      available,
      state: enabled ? (available ? "starting" : "error") : "off",
    };
  }

  /** Starts the helper if not active, or waits for an in-flight start to settle. */
  async ensureStarted(): Promise<void> {
    if (this.starting) {
      await this.starting;
      return;
    }
    if (this.child !== null) return;
    await this.start();
  }

  /** Current snapshot of the built-in Tailscale device. */
  status(): TailscaleStatus {
    return this.current;
  }

  /** Subscribes to status updates; returns unsubscribe. */
  subscribe(listener: (status: TailscaleStatus) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Registers the devices' server handler that receives raw sockets forwarded
   * from the built-in Tailscale device.
   */
  onIncomingSocket(handler: ((socket: Socket, caller: TailscaleCaller) => void) | null): void {
    this.incomingHandler = handler;
  }

  /**
   * Returns `host:port` targets for pairing links and `welcome` while the
   * built-in Tailscale device is running.
   */
  targets(port = this.options.listenPort): string[] {
    if (
      this.options.remoteAccessDisabled?.() ||
      !this.current.enabled ||
      this.current.state !== "running"
    )
      return [];
    return tailscaleTargetsOf(this.current.ips, this.current.dnsName, port);
  }

  /** Starts the helper if Tailscale is enabled in saved settings. */
  async start(): Promise<void> {
    if (this.closing || this.options.remoteAccessDisabled?.()) return;
    const enabled = this.readEnabledFn();
    if (!enabled) {
      this.updateStatus({
        ...DEFAULT_TAILSCALE_STATUS,
        enabled: false,
        available: this.options.binaryPath !== null,
        state: "off",
      });
      if (this.role === "work" && !this.closing) {
        this.startWorkYieldWatch();
      }
      return;
    }
    this.updateStatus({
      ...this.current,
      enabled: true,
      available: this.options.binaryPath !== null,
      state: this.options.binaryPath ? "starting" : "error",
      error: undefined,
    });
    await this.startHelper();
  }

  /** Turns built-in Tailscale on or off and persists the setting. */
  async setEnabled(enabled: boolean): Promise<TailscaleStatus> {
    if (this.options.remoteAccessDisabled?.()) throw new Error(REMOTE_ACCESS_DISABLED);
    this.writeEnabledFn(enabled);
    if (!enabled) {
      await this.stopHelper();
      this.updateStatus({
        ...DEFAULT_TAILSCALE_STATUS,
        enabled: false,
        available: this.options.binaryPath !== null,
        state: "off",
      });
      if (this.role === "work" && !this.closing) {
        this.startWorkYieldWatch();
      }
      return this.current;
    }
    this.updateStatus({
      ...this.current,
      enabled: true,
      available: this.options.binaryPath !== null,
      state: "starting",
      error: undefined,
    });
    await this.startHelper();
    return this.current;
  }

  /** Signs this computer's built-in Tailscale device out. */
  async logout(): Promise<TailscaleStatus> {
    if (!this.child?.stdin?.writable) {
      return this.current;
    }
    try {
      await this.sendRequest({ cmd: "logout" }, 10_000);
    } catch {
      // Best effort; status watcher will reflect actual state.
    }
    return this.current;
  }

  /**
   * Fetches the PEM-encoded HTTPS certificate and private key for this device's
   * MagicDNS name (used by INF-9492's browser door when HTTPS certificates are on).
   */
  async getCertificate(domain?: string): Promise<TailscaleCertPair> {
    if (!this.child?.stdin?.writable || this.current.state !== "running") {
      throw new Error("Built-in Tailscale is not running.");
    }
    const ev = await this.sendRequest(
      { cmd: "cert", ...(domain ? { domain } : {}) },
      CERT_TIMEOUT_MS,
    );
    if (ev.error || !ev.certPem || !ev.keyPem || !ev.domain) {
      throw new Error(ev.error ?? "Failed to fetch Tailscale HTTPS certificate.");
    }
    return {
      domain: ev.domain,
      certPem: ev.certPem,
      keyPem: ev.keyPem,
    };
  }

  /**
   * Dials a remote `host:port` through this computer's built-in Tailscale device,
   * returning a raw TCP socket for `pinnedSocket` TLS 1.3 handshake.
   */
  async dial(target: string, timeoutMs = 10_000, signal?: AbortSignal): Promise<Socket> {
    if (this.options.remoteAccessDisabled?.()) throw new Error(REMOTE_ACCESS_DISABLED);
    if (!this.dialAddr || !this.token || !this.current.enabled) {
      throw new Error("Built-in Tailscale is not running.");
    }
    return dialTailscaleProxy(this.dialAddr, this.token, target, timeoutMs, signal);
  }

  /** Listens on `port` of this computer's built-in Tailscale device until the answer's `close` (`listenTailscaleProxy`). */
  async listen(
    port: number,
    accept: (socket: Socket, caller: TailscaleCaller) => void,
    timeoutMs = 10_000,
  ): Promise<TailscaleListen> {
    if (this.options.remoteAccessDisabled?.()) throw new Error(REMOTE_ACCESS_DISABLED);
    if (!this.dialAddr || !this.token || !this.current.enabled) {
      throw new Error("Built-in Tailscale is not running.");
    }
    return listenTailscaleProxy(this.dialAddr, this.token, port, accept, timeoutMs);
  }

  async policyChanged(): Promise<void> {
    if (this.options.remoteAccessDisabled?.()) {
      const stopped = this.stopHelper(true);
      this.updateStatus({
        ...DEFAULT_TAILSCALE_STATUS,
        available: this.options.binaryPath !== null,
      });
      await stopped;
    } else {
      await this.starting;
      await this.start();
    }
  }

  /** Stops the helper and closes the private local forward channel. */
  async close(immediately = false): Promise<void> {
    this.closing = true;
    await this.stopHelper(immediately);
  }

  private async startHelper(): Promise<void> {
    if (this.starting) return this.starting;
    this.starting = this.doStartHelper().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async doStartHelper(): Promise<void> {
    if (this.closing || this.options.remoteAccessDisabled?.()) return;
    if (!this.options.binaryPath) {
      this.updateStatus({
        ...this.current,
        enabled: true,
        available: false,
        state: "error",
      });
      return;
    }

    await this.stopHelper();
    if (this.closing || this.options.remoteAccessDisabled?.()) return;

    const stateDir = join(this.options.userDataDir, "tailscale");
    try {
      mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    } catch {
      this.updateStatus({
        ...this.current,
        enabled: true,
        state: "error",
      });
      return;
    }

    // One helper per state folder: a work helper never spawns a second helper
    // while a live home or window owner holds `<userDataDir>/tailscale`. Report
    // the yield cleanly and keep watching so the work helper starts its device
    // once that owner exits while built-in Tailscale is still enabled.
    if (this.role === "work") {
      const existing = readLiveTailscaleOwner(this.options.userDataDir);
      if (existing && (existing.role === "home" || existing.role === "window")) {
        this.updateStatus({
          ...DEFAULT_TAILSCALE_STATUS,
          enabled: true,
          available: this.options.binaryPath !== null,
          state: "off",
        });
        this.startWorkYieldWatch();
        return;
      }
    }

    const token = randomBytes(32).toString("hex");
    this.token = token;
    this.writeOwnerInfo(stateDir, token);
    if (this.role === "work") {
      this.startWorkOwnerWatch(token);
    }

    let forwardAddr = "";
    if (this.options.listenPort > 0) {
      const forwardServer = createServer((socket) => {
        if (this.options.remoteAccessDisabled?.() || this.token !== token) {
          socket.destroy();
          return;
        }
        this.forwarded.add(socket);
        socket.once("close", () => this.forwarded.delete(socket));
        void this.handleForwardedSocket(socket, token);
      });
      try {
        forwardAddr = await new Promise<string>((resolve, reject) => {
          forwardServer.once("error", reject);
          forwardServer.listen({ host: "127.0.0.1", port: 0 }, () => {
            forwardServer.off("error", reject);
            const addr = forwardServer.address();
            if (!addr || typeof addr === "string") {
              reject(new Error("Failed to bind local Tailscale forward channel."));
              return;
            }
            resolve(`127.0.0.1:${addr.port}`);
          });
        });
      } catch {
        forwardServer.close();
        if (this.closing || this.options.remoteAccessDisabled?.() || this.token !== token) return;
        this.updateStatus({
          ...this.current,
          enabled: true,
          state: "error",
        });
        return;
      }
      if (this.closing || this.options.remoteAccessDisabled?.() || this.token !== token) {
        forwardServer.close();
        return;
      }
      this.forwardServer = forwardServer;
    }

    const env = hostEnv({ TS_NO_LOGS_NO_SUPPORT: "true" });
    const child = spawn(this.options.binaryPath, [], {
      stdio: ["pipe", "pipe", "pipe"],
      env,
    });
    this.child = child;

    child.on("error", (err) => {
      if (this.child !== child) return;
      this.child = null;
      this.dialAddr = null;
      this.rejectAllPending(err);
      if (this.current.enabled && !this.closing) {
        this.updateStatus({
          ...this.current,
          state: "error",
        });
      }
    });
    child.stdin?.on("error", () => {
      // Handled by child exit/error listeners; prevent uncaught EPIPE.
    });

    const rl = createInterface({ input: child.stdout });
    rl.on("line", (line) => {
      if (this.child === child && !this.options.remoteAccessDisabled?.())
        this.handleHelperLine(line);
    });

    child.once("exit", (code, signal) => {
      if (this.child !== child) return;
      this.child = null;
      this.dialAddr = null;
      this.rejectAllPending(new Error(`Tailscale helper exited (${code ?? signal ?? "unknown"}).`));
      if (this.current.enabled && !this.closing) {
        this.updateStatus({
          ...this.current,
          state: "error",
        });
      }
    });

    const hostname = tailscaleHostname(this.options.computerName());
    try {
      const ready = await this.sendRequest(
        {
          cmd: "start",
          stateDir,
          hostname,
          listenPort: this.options.listenPort,
          forwardAddr,
          token,
        },
        READY_TIMEOUT_MS,
      );
      if (this.child !== child || this.options.remoteAccessDisabled?.()) return;
      if (ready.event === "error") {
        throw new Error(ready.message ?? "Failed to start Tailscale.");
      }
      this.dialAddr = ready.dialAddr ?? null;
      if (this.dialAddr) {
        this.writeDialProxyInfo(stateDir, this.dialAddr, token);
      }
    } catch (err) {
      if (this.token !== token || this.closing || this.options.remoteAccessDisabled?.()) return;
      await this.stopHelper();
      if (this.child || this.closing || this.options.remoteAccessDisabled?.()) return;
      this.updateStatus({
        ...this.current,
        enabled: true,
        state: "error",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async stopHelper(immediately = false): Promise<void> {
    if (this.ownerWatch) {
      clearInterval(this.ownerWatch);
      this.ownerWatch = null;
    }
    const child = this.child;
    this.child = null;
    this.dialAddr = null;
    this.token = null;
    this.clearDialProxyInfo();
    this.clearOwnerInfo();
    this.rejectAllPending(new Error("Tailscale helper stopped."));

    const forwardServer = this.forwardServer;
    this.forwardServer = null;
    const stopForwarding = forwardServer
      ? new Promise<void>((resolve) => forwardServer.close(() => resolve()))
      : undefined;
    for (const socket of this.forwarded) socket.destroy();

    if (child) {
      try {
        if (immediately) child.kill("SIGKILL");
        else if (child.stdin?.writable) {
          child.stdin.write(`${JSON.stringify({ cmd: "stop" })}\n`);
          child.stdin.end();
        }
      } catch {
        // Ignore broken pipe on shutdown.
      }
      await new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) {
          resolve();
          return;
        }
        const timer = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // Ignore.
          }
          resolve();
        }, 2_000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }

    await stopForwarding;
  }

  private async handleForwardedSocket(socket: Socket, expectedToken: string): Promise<void> {
    await acceptForwarded(socket, expectedToken, () =>
      this.options.remoteAccessDisabled?.() || this.token !== expectedToken
        ? null
        : this.incomingHandler,
    );
  }

  private sendRequest(payload: Record<string, unknown>, timeoutMs: number): Promise<HelperEvent> {
    const stdin = this.child?.stdin;
    if (!stdin?.writable) {
      return Promise.reject(new Error("Tailscale helper is not running."));
    }
    const id = `req-${++this.reqSeq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Tailscale helper request timed out."));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      stdin.write(`${JSON.stringify({ ...payload, id })}\n`);
    });
  }

  private rejectAllPending(err: Error): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
  }

  private handleHelperLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let ev: HelperEvent;
    try {
      ev = JSON.parse(trimmed) as HelperEvent;
    } catch {
      return;
    }
    if (ev.id) {
      const entry = this.pending.get(ev.id);
      if (entry) {
        clearTimeout(entry.timer);
        this.pending.delete(ev.id);
        entry.resolve(ev);
        return;
      }
    }
    if (ev.event === "status") {
      if (!this.current.enabled) return;
      this.updateStatus({
        enabled: true,
        available: true,
        state: mapBackendState(ev.backendState),
        ...(ev.authUrl ? { authUrl: ev.authUrl } : {}),
        ...(ev.account ? { account: ev.account } : {}),
        ...(ev.tailnet ? { tailnet: ev.tailnet } : {}),
        ...(ev.selfName ? { deviceName: ev.selfName } : {}),
        ...(ev.dnsName ? { dnsName: ev.dnsName } : {}),
        ips: Array.isArray(ev.tailscaleIPs) ? ev.tailscaleIPs.slice(0, 8) : [],
        ...(ev.keyExpiry ? { keyExpiry: ev.keyExpiry } : {}),
        ...(typeof ev.magicDnsEnabled === "boolean" ? { magicDnsEnabled: ev.magicDnsEnabled } : {}),
        ...(typeof ev.httpsEnabled === "boolean" ? { httpsEnabled: ev.httpsEnabled } : {}),
        ...(Array.isArray(ev.certDomains) && ev.certDomains.length > 0
          ? { certDomains: ev.certDomains.slice(0, 8) }
          : {}),
      });
    } else if (ev.event === "error" && ev.message && this.current.enabled) {
      this.updateStatus({
        ...this.current,
        state: "error",
        error: ev.message,
      });
    }
  }

  private writeOwnerInfo(stateDir: string, token: string): void {
    try {
      writeFileSync(
        join(stateDir, TAILSCALE_OWNER_FILE),
        `${JSON.stringify({ pid: process.pid, role: this.role, token })}\n`,
        { mode: 0o600 },
      );
      this.writtenOwnerToken = token;
    } catch {
      // Best-effort owner record.
    }
  }

  private clearOwnerInfo(): void {
    const expected = this.writtenOwnerToken;
    this.writtenOwnerToken = null;
    if (!expected) return;
    const ownerFile = join(this.options.userDataDir, "tailscale", TAILSCALE_OWNER_FILE);
    try {
      if (!existsSync(ownerFile)) return;
      const parsed = JSON.parse(readFileSync(ownerFile, "utf8")) as { token?: unknown };
      if (parsed.token === expected) {
        rmSync(ownerFile, { force: true });
      }
    } catch {
      // Never delete another owner's file.
    }
  }

  private startWorkOwnerWatch(ownToken: string): void {
    if (this.ownerWatch) clearInterval(this.ownerWatch);
    this.ownerWatch = setInterval(() => {
      const enabled = this.readEnabledFn();
      if (!enabled) {
        this.updateStatus({
          ...DEFAULT_TAILSCALE_STATUS,
          enabled: false,
          available: this.options.binaryPath !== null,
          state: "off",
        });
        void this.stopHelper().then(() => {
          if (!this.closing) {
            this.startWorkYieldWatch();
          }
        });
        return;
      }
      const owner = readLiveTailscaleOwner(this.options.userDataDir);
      if (owner && owner.token !== ownToken) {
        this.updateStatus({
          ...DEFAULT_TAILSCALE_STATUS,
          enabled: true,
          available: this.options.binaryPath !== null,
          state: "off",
        });
        void this.stopHelper().then(() => {
          if (!this.closing) {
            this.startWorkYieldWatch();
          }
        });
      }
    }, 250);
    this.ownerWatch.unref?.();
  }

  private startWorkYieldWatch(): void {
    if (this.ownerWatch) clearInterval(this.ownerWatch);
    this.ownerWatch = setInterval(() => {
      if (this.closing) {
        if (this.ownerWatch) {
          clearInterval(this.ownerWatch);
          this.ownerWatch = null;
        }
        return;
      }
      if (!this.readEnabledFn()) {
        if (this.current.enabled || this.current.state !== "off") {
          this.updateStatus({
            ...DEFAULT_TAILSCALE_STATUS,
            enabled: false,
            available: this.options.binaryPath !== null,
            state: "off",
          });
        }
        return;
      }
      const owner = readLiveTailscaleOwner(this.options.userDataDir);
      if (!owner || (owner.role !== "home" && owner.role !== "window")) {
        if (this.ownerWatch) {
          clearInterval(this.ownerWatch);
          this.ownerWatch = null;
        }
        void this.start();
      }
    }, 250);
    this.ownerWatch.unref?.();
  }

  private writeDialProxyInfo(stateDir: string, addr: string, token: string): void {
    try {
      writeFileSync(
        join(stateDir, TAILSCALE_DIAL_PROXY_FILE),
        `${JSON.stringify({ addr, token, pid: process.pid })}\n`,
        { mode: 0o600 },
      );
      this.writtenProxyToken = token;
    } catch {
      // Best-effort discovery for sibling work helper on this computer.
    }
  }

  private clearDialProxyInfo(): void {
    const expected = this.writtenProxyToken;
    this.writtenProxyToken = null;
    if (!expected) return;
    const proxyFile = join(this.options.userDataDir, "tailscale", TAILSCALE_DIAL_PROXY_FILE);
    try {
      if (!existsSync(proxyFile)) return;
      const parsed = JSON.parse(readFileSync(proxyFile, "utf8")) as { token?: unknown };
      if (parsed.token === expected) {
        rmSync(proxyFile, { force: true });
      }
    } catch {
      // Never delete another owner's dial-proxy.json.
    }
  }

  private updateStatus(next: TailscaleStatus): void {
    if (JSON.stringify(next) === JSON.stringify(this.current)) return;
    this.current = next;
    for (const listener of this.listeners) {
      listener(this.current);
    }
  }
}

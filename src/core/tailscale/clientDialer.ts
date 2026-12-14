import { existsSync, readFileSync } from "node:fs";
import type { Socket } from "node:net";
import { hostname } from "node:os";
import { join } from "node:path";
import type { TailscaleStatus } from "@shared/tailscale";
import type { DialOptions } from "../devices/dial";
import { resolveTailscaleBinary, type TailscaleBinaryLocation } from "./binary";
import {
  dialTailscaleProxy,
  readLiveTailscaleOwner,
  readTailscaleEnabledFile,
  TAILSCALE_DIAL_PROXY_FILE,
  TAILSCALE_ENABLED_MARKER,
  type TailscaleOwnerRole,
  TailscaleService,
  writeTailscaleEnabledFile,
} from "./tailscaleService";

export { TAILSCALE_ENABLED_MARKER };

/**
 * Reads whether built-in Tailscale is enabled for `dataDir` from the single
 * shared `<dataDir>/tailscale/enabled.json` store.
 */
export function isTailscaleEnabledInDir(dataDir: string): boolean {
  return readTailscaleEnabledFile(dataDir);
}

function readLiveDialProxy(dataDir: string): { addr: string; token: string } | null {
  const proxyFile = join(dataDir, "tailscale", TAILSCALE_DIAL_PROXY_FILE);
  if (!existsSync(proxyFile)) return null;
  try {
    const parsed = JSON.parse(readFileSync(proxyFile, "utf8")) as {
      addr?: unknown;
      token?: unknown;
    };
    if (typeof parsed.addr === "string" && typeof parsed.token === "string") {
      return { addr: parsed.addr, token: parsed.token };
    }
  } catch {
    // Ignore stale/corrupt proxy file.
  }
  return null;
}

export interface ClientTailscaleDialerOptions {
  /** Directory whose `tailscale/` subfolder holds this computer's tsnet state. */
  readonly userDataDir: string;
  /** Path to the `infinitary-tailscale` binary, or binary lookup location. */
  readonly binaryPath?: string | null;
  readonly binaryLocation?: TailscaleBinaryLocation;
  /** Returns this computer's display name (used for `infinitary-<name>`). */
  readonly computerName: () => string;
  /** Whether built-in Tailscale is enabled for this computer (defaults to `enabled.json`). */
  readonly isEnabled?: () => boolean;
  /**
   * When true (work helper on a computer that may also have the controlling
   * window open), uses `role: "work"`, reuses a live `dial-proxy.json`, never
   * starts a second helper while a home or window owner is alive, and yields
   * automatically if a window/home takes ownership or `enabled.json` turns off.
   */
  readonly preferExistingProxy?: boolean;
}

export type ClientTailscaleDialer = {
  readonly status: () => TailscaleStatus;
  readonly setEnabled: (enabled: boolean) => Promise<TailscaleStatus>;
  readonly logout: () => Promise<TailscaleStatus>;
  readonly subscribe: (listener: (status: TailscaleStatus) => void) => () => void;
  readonly startIfEnabled: () => Promise<void>;
  readonly dial: NonNullable<DialOptions["dialTailscale"]>;
  readonly close: () => Promise<void>;
};

export function createViewTailscaleDialer(
  userDataDir: string,
  packaged: boolean,
  resourcesDir: string,
): ClientTailscaleDialer {
  return createClientTailscaleDialer({
    userDataDir,
    binaryLocation: { packaged, resourcesDir },
    computerName: () => hostname(),
  });
}

/**
 * Dial-only `TailscaleService` controller for a controlling computer or work
 * computer. Enforces one helper per `<userDataDir>/tailscale` state folder:
 * - A controlling window (`role: "window"`) owns the state folder while open,
 *   taking over from any background work-helper run via `owner.json`.
 * - A work helper (`preferExistingProxy: true`, `role: "work"`) dials through
 *   the live `dial-proxy.json` when present, never spawns a second helper while
 *   a home or window owner is alive, and stops its own helper if `enabled.json`
 *   turns off or a window/home takes over.
 */
export function createClientTailscaleDialer(
  options: ClientTailscaleDialerOptions,
): ClientTailscaleDialer {
  const role: TailscaleOwnerRole = options.preferExistingProxy ? "work" : "window";
  const checkEnabled = options.isEnabled ?? (() => readTailscaleEnabledFile(options.userDataDir));
  const binaryPath =
    options.binaryPath !== undefined
      ? options.binaryPath
      : options.binaryLocation
        ? resolveTailscaleBinary(options.binaryLocation)
        : null;

  let service: TailscaleService | null = null;
  let unsubService: (() => void) | null = null;
  const listeners = new Set<(status: TailscaleStatus) => void>();

  const ensureService = (): TailscaleService => {
    if (!service) {
      service = new TailscaleService({
        userDataDir: options.userDataDir,
        binaryPath,
        listenPort: 0,
        role,
        computerName: options.computerName,
        readEnabled: checkEnabled,
        writeEnabled: (enabled) => writeTailscaleEnabledFile(options.userDataDir, enabled),
      });
      unsubService = service.subscribe((next) => {
        for (const listener of listeners) listener(next);
      });
    }
    return service;
  };

  return {
    status: () => ensureService().status(),
    setEnabled: async (enabled: boolean) => ensureService().setEnabled(enabled),
    logout: async () => ensureService().logout(),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    startIfEnabled: async () => {
      if (!binaryPath) return;
      if (!options.preferExistingProxy && !checkEnabled()) return;
      await ensureService().ensureStarted();
    },
    dial: async (target: string, timeoutMs?: number): Promise<Socket> => {
      if (!checkEnabled()) {
        throw new Error("Built-in Tailscale is not enabled on this computer.");
      }
      if (options.preferExistingProxy) {
        const proxy = readLiveDialProxy(options.userDataDir);
        if (proxy) {
          try {
            return await dialTailscaleProxy(proxy.addr, proxy.token, target, timeoutMs);
          } catch {
            // Proxy may be stale; check live owner before starting a helper.
          }
        }
        const liveOwner = readLiveTailscaleOwner(options.userDataDir);
        if (liveOwner && (liveOwner.role === "home" || liveOwner.role === "window")) {
          throw new Error(
            "Built-in Tailscale is managed by the open app window and is not ready yet.",
          );
        }
      }
      if (!binaryPath) {
        throw new Error("Built-in Tailscale helper is not available on this computer.");
      }
      const ts = ensureService();
      await ts.ensureStarted();
      return ts.dial(target, timeoutMs);
    },
    close: async (): Promise<void> => {
      unsubService?.();
      unsubService = null;
      const current = service;
      service = null;
      if (current) {
        await current.close();
      }
    },
  };
}

import type { Socket } from "node:net";
import type { TailscaleCaller } from "@shared/tailscale";

/**
 * Tracks raw sockets forwarded from `infinitary-tailscale` into the devices'
 * TLS listener, along with any Tailscale `WhoIs` caller facts.
 *
 * - `isTailscaleSocket` and `socketPeerAddress` carry the transport origin so
 *   `/pair`, `admit()`, and `KeyFront` never mistake a forwarded loopback
 *   socket for a local connection from this computer (`127.0.0.1`).
 * - `tailscaleCallerOf` carries display-only caller identity ("reached over
 *   Tailscale as <name>"); `admit()` reads it only after `peerPin` admission
 *   to update the device's display label and never uses it to decide admission.
 */
const tailscaleSockets = new WeakSet<object>();
const callers = new WeakMap<object, TailscaleCaller>();

export function tagTailscaleCaller(socket: Socket, caller?: TailscaleCaller): void {
  tailscaleSockets.add(socket);
  if (caller) callers.set(socket, caller);
}

/**
 * True when `socket` (or the raw stream wrapped by a `TLSSocket` via `_parent`)
 * was forwarded through the built-in Tailscale loopback bridge.
 */
export function isTailscaleSocket(socket: unknown): boolean {
  if (!socket || typeof socket !== "object") return false;
  if (tailscaleSockets.has(socket)) return true;
  const parent = (socket as { _parent?: unknown })._parent;
  return Boolean(parent && typeof parent === "object" && tailscaleSockets.has(parent));
}

/**
 * Reads caller facts from either a raw forwarded `Socket` or a `TLSSocket`
 * wrapping it (Node stores the wrapped stream on `_parent`).
 */
export function tailscaleCallerOf(socket: unknown): TailscaleCaller | undefined {
  if (!socket || typeof socket !== "object") return undefined;
  const direct = callers.get(socket);
  if (direct) return direct;
  const parent = (socket as { _parent?: unknown })._parent;
  if (parent && typeof parent === "object") {
    return callers.get(parent);
  }
  return undefined;
}

/**
 * Returns the peer IP address for `socket`. For a socket forwarded through the
 * built-in Tailscale bridge, returns the caller's Tailscale IP when known (or
 * `undefined` if unknown) so the loopback bridge address (`127.0.0.1`) is never
 * mistaken for the peer's real address.
 */
export function socketPeerAddress(socket: unknown): string | undefined {
  if (!socket || typeof socket !== "object") return undefined;
  if (isTailscaleSocket(socket)) {
    return tailscaleCallerOf(socket)?.tailscaleIP;
  }
  const addr = (socket as { remoteAddress?: unknown }).remoteAddress;
  return typeof addr === "string" ? addr : undefined;
}

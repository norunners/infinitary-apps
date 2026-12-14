import type { Server } from "node:https";
import type { Duplex } from "node:stream";

/**
 * Node's longest timer: a server holding it checks its connections about
 * once every 25 days, which is never for a process at rest.
 */
export const REQUEST_CHECKS_IDLE_MS = 2 ** 31 - 1;

type CheckedServer = Server & { connectionsCheckingInterval: number };

/**
 * Node holds a server's connections to its header and request limits by
 * checking them on an interval it starts when the server listens and keeps
 * until it closes, and each check wakes the process, open connections or
 * not. Only a connection still waiting on its request can pass those limits:
 * Node takes one off its list once it is upgraded, and a closed one is gone.
 * So the server checks every `everyMs` only while such a connection is open,
 * and at Node's longest interval otherwise. Node starts its checks again at
 * each `listening` with the interval the server holds then, which is how a
 * server behind the key front starts them at all; this restarts them the
 * same way. The server must be made with `REQUEST_CHECKS_IDLE_MS` as its
 * `connectionsCheckingInterval`.
 */
export function checkWhileWaiting(server: Server, everyMs: number): void {
  const checked = server as CheckedServer;
  const waiting = new Set<Duplex>();
  const checkEvery = (ms: number) => {
    if (checked.connectionsCheckingInterval === ms) return;
    checked.connectionsCheckingInterval = ms;
    checked.emit("listening");
  };
  const done = (socket: Duplex) => {
    if (!waiting.delete(socket)) return;
    if (waiting.size === 0) checkEvery(REQUEST_CHECKS_IDLE_MS);
  };
  // Node's own request handling hears the connection first, so it is on
  // Node's list before the checks start.
  checked.on("secureConnection", (socket: Duplex) => {
    waiting.add(socket);
    socket.once("close", () => done(socket));
    checkEvery(everyMs);
  });
  checked.on("upgrade", (_request, socket: Duplex) => done(socket));
}

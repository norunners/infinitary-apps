import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { connect, type TLSSocket } from "node:tls";
import { afterEach, describe, expect, it } from "vitest";
import { createKeyIdentity } from "../devices/identity";
import { checkWhileWaiting, REQUEST_CHECKS_IDLE_MS } from "./requestChecks";

const LIMIT_MS = 300;
const CHECK_MS = 50;

const servers: Server[] = [];
const sockets: TLSSocket[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy();
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
});

async function listening(): Promise<{ server: Server; port: number }> {
  const identity = createKeyIdentity("request checks");
  const server = createServer(
    {
      key: identity.key,
      cert: identity.cert,
      minVersion: "TLSv1.3",
      headersTimeout: LIMIT_MS,
      requestTimeout: LIMIT_MS,
      connectionsCheckingInterval: REQUEST_CHECKS_IDLE_MS,
    },
    (_request, response) => response.end("ok"),
  );
  server.on("upgrade", (_request, socket) => {
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: test\r\nConnection: Upgrade\r\n\r\n",
    );
  });
  checkWhileWaiting(server, CHECK_MS);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: (server.address() as AddressInfo).port };
}

function dial(port: number): Promise<TLSSocket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port, rejectUnauthorized: false }, () =>
      resolve(socket),
    );
    sockets.push(socket);
    socket.once("error", reject);
  });
}

const interval = (server: Server) =>
  (server as Server & { connectionsCheckingInterval: number }).connectionsCheckingInterval;

/** How long until the server ends the connection; a client that never reads never hears it end. */
const closed = (socket: TLSSocket) =>
  new Promise<number>((resolve) => {
    const from = performance.now();
    if (socket.destroyed) resolve(0);
    else socket.once("close", () => resolve(performance.now() - from)).resume();
  });

const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("checkWhileWaiting", () => {
  it("checks nothing while no connection waits on its request", async () => {
    const { server } = await listening();
    expect(interval(server)).toBe(REQUEST_CHECKS_IDLE_MS);
  });

  it("still cuts a connection that never sends its request at the header limit, then rests again", async () => {
    const { server, port } = await listening();
    const socket = await dial(port);
    await settle(CHECK_MS);
    expect(interval(server)).toBe(CHECK_MS);
    const waited = await closed(socket);
    expect(waited).toBeLessThan(LIMIT_MS + 20 * CHECK_MS);
    await settle(CHECK_MS);
    expect(interval(server)).toBe(REQUEST_CHECKS_IDLE_MS);
  });

  it("stops checking once the last waiting connection is upgraded, and leaves that one open", async () => {
    const { server, port } = await listening();
    const socket = await dial(port);
    const switched = new Promise<string>((resolve) =>
      socket.once("data", (data) => resolve(String(data))),
    );
    socket.write("GET / HTTP/1.1\r\nHost: home\r\nUpgrade: test\r\nConnection: Upgrade\r\n\r\n");
    expect(await switched).toMatch(/^HTTP\/1.1 101/);
    expect(interval(server)).toBe(REQUEST_CHECKS_IDLE_MS);
    await settle(LIMIT_MS + 4 * CHECK_MS);
    expect(socket.destroyed).toBe(false);
  });

  it("keeps checking while one connection still waits after another is upgraded", async () => {
    const { server, port } = await listening();
    const upgraded = await dial(port);
    const waiting = await dial(port);
    const switched = new Promise((resolve) => upgraded.once("data", resolve));
    upgraded.write("GET / HTTP/1.1\r\nHost: home\r\nUpgrade: test\r\nConnection: Upgrade\r\n\r\n");
    await switched;
    expect(interval(server)).toBe(CHECK_MS);
    expect(await closed(waiting)).toBeLessThan(LIMIT_MS + 20 * CHECK_MS);
    expect(upgraded.destroyed).toBe(false);
  });
});

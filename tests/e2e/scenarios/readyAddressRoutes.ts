import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { createServer as createTlsServer } from "node:tls";
import { createKeyIdentity } from "../../../src/core/devices/identity";
import { claimedPort } from "../../helpers/claimedPort";

/** The three loopback routes exercise the Ready list's pinned dial without a real port forward. */
export async function readyAddressRoutes(miniPort: number) {
  const sockets = new Set<Socket>();
  let forwarding = true;
  const forward = createServer((client) => {
    if (!forwarding) {
      client.destroy();
      return;
    }
    const target = connect({ host: "127.0.0.1", port: miniPort });
    for (const [socket, peer] of [
      [client, target],
      [target, client],
    ] as const) {
      sockets.add(socket);
      socket.on("error", () => peer.destroy());
      socket.on("close", () => {
        sockets.delete(socket);
        peer.destroy();
      });
      socket.pipe(peer);
    }
  });
  const stranger = createKeyIdentity("Another computer");
  const other = createTlsServer({ key: stranger.key, cert: stranger.cert, minVersion: "TLSv1.3" });
  await new Promise<void>((resolve) => forward.listen(0, "127.0.0.1", resolve));
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
  const given = `127.0.0.1:${(forward.address() as AddressInfo).port}`;
  const otherAt = `127.0.0.1:${(other.address() as AddressInfo).port}`;
  const closed = `127.0.0.1:${await claimedPort()}`;
  return {
    given,
    otherAt,
    closed,
    setForwarding: (enabled: boolean) => {
      forwarding = enabled;
    },
    close: () => {
      for (const socket of sockets) socket.destroy();
      forward.close();
      other.close();
    },
  };
}

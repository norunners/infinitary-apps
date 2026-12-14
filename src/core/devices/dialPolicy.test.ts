import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import { REMOTE_ACCESS_DISABLED } from "@shared/managedPolicy";
import { expect, it } from "vitest";
import { pinnedSocket } from "./dial";
import { createKeyIdentity } from "./identity";

// The approved managed remote-off plan closes an outgoing socket even if its peer has not finished TLS.
it("cuts an outgoing TLS handshake without waiting for its peer or the dial timeout", async () => {
  let accepted: Socket | undefined;
  const server = createServer((socket) => {
    accepted = socket;
    socket.resume();
  });
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test TCP address");
  const policy = new AbortController();
  const refused = new Error(REMOTE_ACCESS_DISABLED);
  const connected = once(server, "connection");
  const attempt = pinnedSocket(
    { address: `127.0.0.1:${address.port}` },
    createKeyIdentity("Firstmate home").pin,
    null,
    { signal: policy.signal, timeoutMs: 700 },
  );
  const refusal = expect(attempt).rejects.toBe(refused);
  try {
    const [peer] = (await connected) as [Socket];
    const closed = once(peer, "close");
    policy.abort(refused);
    await refusal;
    await closed;
  } finally {
    accepted?.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

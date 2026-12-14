import { createServer, type Server, type Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { claimedPort } from "../../../tests/helpers/claimedPort";
import { createKeyIdentity } from "../devices/identity";
import { dialReach, pinnedReach, ReachListener, type ReachListenerOptions } from "./reach";

/**
 * A move checks it can reach the new computer before Move now and before the
 * stop (outside request #386: after a move to a computer whose only offered
 * address the old Mac could not reach, the Mac's window was left with
 * nothing). Real TLS listeners and real pinned dials on this computer's
 * loopback; 192.0.2.1 is a documentation address no computer here holds.
 */

const listeners: ReachListener[] = [];
const servers: Server[] = [];
afterEach(() => {
  for (const listener of listeners.splice(0)) listener.close();
  for (const server of servers.splice(0)) server.close();
});

function listenerAt(addresses: string[], firewall?: ReachListenerOptions["firewall"]) {
  const mini = createKeyIdentity("Mac mini");
  const listener = new ReachListener({
    own: () => mini,
    addresses: () => addresses,
    ...(firewall ? { firewall } : {}),
    log: () => {},
  });
  listeners.push(listener);
  return { mini, listener };
}

/** Takes the connection and never answers its TLS: a computer that says nothing. */
async function silentAt(port: number): Promise<void> {
  const held: Socket[] = [];
  const server = createServer((socket) => held.push(socket));
  server.on("close", () => {
    for (const socket of held) socket.destroy();
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
}

describe("the reach check before a move", () => {
  it("counts an address only where that computer answers with the key it joined with, and says why the others did not", async () => {
    const [own, taken] = await Promise.all([claimedPort(), claimedPort()]);
    await silentAt(taken);
    const { mini, listener } = listenerAt([
      `127.0.0.1:${own}`,
      "192.0.2.1:47623",
      `127.0.0.1:${taken}`,
    ]);

    const answer = await listener.answer();
    // It listens at its own free address, and cannot at one it does not hold or one another program holds.
    expect(answer).toEqual({
      addresses: [
        { address: `127.0.0.1:${own}` },
        { address: "192.0.2.1:47623", failure: "not-here" },
        { address: `127.0.0.1:${taken}`, failure: "in-use" },
      ],
    });
    expect(await dialReach(answer, mini.pin, pinnedReach, 1_000)).toEqual({
      answered: [`127.0.0.1:${own}`],
      tried: [
        { address: "192.0.2.1:47623", why: { kind: "listen", failure: "not-here" } },
        { address: `127.0.0.1:${taken}`, why: { kind: "listen", failure: "in-use" } },
      ],
    });

    // Once it stops, as an arrive stops it, nothing takes the connection there.
    listener.close();
    expect(
      await dialReach(
        { addresses: [{ address: `127.0.0.1:${own}` }] },
        mini.pin,
        pinnedReach,
        1_000,
      ),
    ).toEqual({ answered: [], tried: [{ address: `127.0.0.1:${own}`, why: { kind: "refused" } }] });
  });

  it("refuses an address where another computer answers, and one that takes the connection and says nothing", async () => {
    const [own, silent] = await Promise.all([claimedPort(), claimedPort()]);
    await silentAt(silent);
    const { listener } = listenerAt([`127.0.0.1:${own}`]);
    const answer = await listener.answer();
    const another = createKeyIdentity("Mac mini");

    const reach = await dialReach(
      { addresses: [...answer.addresses, { address: `127.0.0.1:${silent}` }] },
      another.pin,
      pinnedReach,
      1_000,
    );
    expect(reach).toEqual({
      answered: [],
      tried: [
        { address: `127.0.0.1:${own}`, why: { kind: "other-key" } },
        { address: `127.0.0.1:${silent}`, why: { kind: "no-answer" } },
      ],
    });
  });

  it("says that computer could not listen at an address where another computer holds the port, rather than that another computer answered", async () => {
    const port = await claimedPort();
    const holder = listenerAt([`127.0.0.1:${port}`]);
    await holder.listener.answer();
    const { mini, listener } = listenerAt([`127.0.0.1:${port}`]);
    const answer = await listener.answer();
    expect(answer.addresses).toEqual([{ address: `127.0.0.1:${port}`, failure: "in-use" }]);
    expect(await dialReach(answer, mini.pin, pinnedReach, 1_000)).toEqual({
      answered: [],
      tried: [{ address: `127.0.0.1:${port}`, why: { kind: "listen", failure: "in-use" } }],
    });
  });

  it("answers the firewall that computer reports beside where it listens", async () => {
    const own = await claimedPort();
    const { listener } = listenerAt([`127.0.0.1:${own}`], async () => ({ name: "ufw", port: own }));
    expect((await listener.answer()).firewall).toEqual({ name: "ufw", port: own });
  });
});

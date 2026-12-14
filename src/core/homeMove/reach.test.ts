import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONNECTION_PORT } from "@shared/connection";
import { PAIRING_LINK_ALSO_MAX } from "@shared/devices";
import { REMOTE_ACCESS_DISABLED } from "@shared/managedPolicy";
import { tailscaleTargetsOf } from "@shared/tailscale";
import { afterEach, describe, expect, it } from "vitest";
import { claimedPort } from "../../../tests/helpers/claimedPort";
import { writeTailscaleStandIn } from "../../../tests/helpers/tailscaleStandIn";
import { DialStoppedError } from "../devices/dial";
import { createKeyIdentity } from "../devices/identity";
import { type ClientTailscaleDialer, createClientTailscaleDialer } from "../tailscale/clientDialer";
import {
  answerDial,
  answerReachAsk,
  dialReach,
  pinnedReach,
  pinnedReachThrough,
  type ReachDial,
  ReachListener,
  type ReachListenerOptions,
  withTailnet,
} from "./reach";

/**
 * A move checks it can reach the new computer before Move now and before the
 * stop (outside request #386: after a move to a computer whose only offered
 * address the old Mac could not reach, the Mac's window was left with
 * nothing). Real TLS listeners and real pinned dials on this computer's
 * loopback; 192.0.2.1 is a documentation address no computer here holds.
 */

const listeners: ReachListener[] = [];
const servers: Server[] = [];
const tailnets: ClientTailscaleDialer[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const listener of listeners.splice(0)) listener.close();
  for (const server of servers.splice(0)) server.close();
  for (const tailnet of tailnets.splice(0)) await tailnet.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * A computer's built-in Tailscale device through a stand-in helper speaking
 * its protocol (`tests/helpers/tailscaleStandIn.ts`), as
 * `../tailscale/tailscaleService.test.ts` stands one in: its tailnet is this
 * computer's loopback.
 */
async function builtInTailscale(config: Parameters<typeof writeTailscaleStandIn>[1]) {
  const dir = mkdtempSync(join(tmpdir(), "inf-reach-ts-"));
  dirs.push(dir);
  const tailnet = createClientTailscaleDialer({
    userDataDir: dir,
    binaryPath: writeTailscaleStandIn(dir, config),
    computerName: () => "Mac mini",
    isEnabled: () => true,
  });
  tailnets.push(tailnet);
  await tailnet.startIfEnabled();
  return tailnet;
}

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
  // The approved remote-off plan closes pending probes. Ordinary connection cancellation
  // keeps the error type used when the person chooses another address (outside request #386).
  it.each([false, true])(
    "closes the old home's pending probe on cancellation (managed: %s)",
    async (managed) => {
      const port = await claimedPort();
      const server = createServer();
      servers.push(server);
      await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
      const accepted = once(server, "connection");
      const policy = new AbortController();
      const probe = pinnedReach(
        `127.0.0.1:${port}`,
        createKeyIdentity("New home").pin,
        5_000,
        policy.signal,
      );
      void probe.catch(() => {});
      const [socket] = (await accepted) as [Socket];
      try {
        await once(socket, "data");
        const closed = once(socket, "close");
        if (managed) {
          const refusal = new Error(REMOTE_ACCESS_DISABLED);
          policy.abort(refusal);
          await expect(probe).rejects.toBe(refusal);
        } else {
          policy.abort();
          await expect(probe).rejects.toBeInstanceOf(DialStoppedError);
        }
        await closed;
      } finally {
        socket.destroy();
      }
    },
  );

  it("retires a pending bind and closes an accepted TLS handshake at the destination", async () => {
    const port = await claimedPort();
    const address = `127.0.0.1:${port}`;
    const { listener, mini } = listenerAt([address]);
    const pendingPolicy = new AbortController();
    const pending = listener.answer(pendingPolicy.signal);
    pendingPolicy.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expect(pinnedReach(address, mini.pin, 500)).rejects.toThrow();
    const policy = new AbortController();
    await expect(listener.answer(policy.signal)).resolves.toEqual({ addresses: [{ address }] });
    const socket = connect(port, "127.0.0.1");
    socket.on("error", () => {});
    try {
      await once(socket, "connect");
      const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
      policy.abort();
      await closed;
      await expect(pinnedReach(address, mini.pin, 500)).rejects.toThrow();
    } finally {
      socket.destroy();
    }
  });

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

  it("with built-in Tailscale on, listens there too and offers its Tailscale address after its own, which the old home and your devices reach through their own built-in Tailscale", async () => {
    const [own, tailnetPort] = await Promise.all([claimedPort(), claimedPort()]);
    const tailscaleAt = `100.64.0.42:${CONNECTION_PORT}`;
    const dnsAt = `infinitary-mac-mini.tail1234.ts.net:${CONNECTION_PORT}`;
    const minisTailnet = await builtInTailscale({
      tailscaleIPs: ["100.64.0.42"],
      dnsName: "infinitary-mac-mini.tail1234.ts.net",
      listenMap: { [String(CONNECTION_PORT)]: `127.0.0.1:${tailnetPort}` },
    });
    // The old home's own device reaches Mac mini's Tailscale address on the stand-in tailnet.
    const homesTailnet = await builtInTailscale({
      tailscaleIPs: ["100.64.0.77"],
      dialMap: { [tailscaleAt]: `127.0.0.1:${tailnetPort}` },
    });
    const mini = createKeyIdentity("Mac mini");
    const listener = new ReachListener({
      own: () => mini,
      addresses: () => [`127.0.0.1:${own}`],
      tailnet: (port, accept) => minisTailnet.listen(port, accept),
      tailnetTargets: () => {
        const status = minisTailnet.status();
        return tailscaleTargetsOf(status.ips, status.dnsName, CONNECTION_PORT);
      },
      log: () => {},
    });
    listeners.push(listener);

    const answer = await listener.answer();
    expect(answer).toEqual({
      addresses: [{ address: `127.0.0.1:${own}` }, { address: tailscaleAt }, { address: dnsAt }],
    });
    expect(listener.offered()).toEqual([`127.0.0.1:${own}`, tailscaleAt, dnsAt]);
    const throughTailscale = pinnedReachThrough(homesTailnet.dial);
    // This computer has no route to the Tailscale range of its own, as without the Tailscale app.
    const unrouted: ReachDial = async () => {
      throw new Error("connect EHOSTUNREACH");
    };

    // Its Tailscale address answers only through the old home's own built-in Tailscale, pinned as any address is.
    const tailnetOnly = { addresses: [{ address: tailscaleAt }] };
    expect(await dialReach(tailnetOnly, mini.pin, unrouted, 1_000)).toMatchObject({
      answered: [],
    });
    expect(await dialReach(tailnetOnly, mini.pin, unrouted, 1_000, throughTailscale)).toEqual({
      answered: [tailscaleAt],
      tried: [],
    });
    const another = createKeyIdentity("Mac mini");
    expect(await dialReach(tailnetOnly, another.pin, unrouted, 1_000, throughTailscale)).toEqual({
      answered: [],
      tried: [{ address: tailscaleAt, why: { kind: "other-key" } }],
    });

    // A device answering your devices' check tries it the same way, through its own built-in Tailscale.
    const tailnetAsk = { addresses: [tailscaleAt], pin: mini.pin };
    expect(await answerDial(tailnetAsk, unrouted, 1_000)).toEqual({
      addresses: [{ address: tailscaleAt, why: "refused" }],
    });
    expect(await answerDial(tailnetAsk, unrouted, 1_000, throughTailscale)).toEqual({
      addresses: [{ address: tailscaleAt }],
    });
    expect(
      await answerDial({ ...tailnetAsk, pin: another.pin }, unrouted, 1_000, throughTailscale),
    ).toEqual({ addresses: [{ address: tailscaleAt, why: "other-key" }] });

    // Both ways run side by side within one dial's time, the home's wait for a device:
    // a Tailscale way still starting at the end leaves the direct way's reason, and a
    // direct way that never answers does not hold back the Tailscale way's answer.
    const starting: ReachDial = () => new Promise(() => {});
    expect(await answerDial(tailnetAsk, unrouted, 1_000, starting)).toEqual({
      addresses: [{ address: tailscaleAt, why: "refused" }],
    });
    expect(await answerDial(tailnetAsk, starting, 1_000, throughTailscale)).toEqual({
      addresses: [{ address: tailscaleAt }],
    });

    // Its helper restarting ends the listen there; the next check listens again.
    await minisTailnet.close();
    await minisTailnet.startIfEnabled();
    await listener.answer();
    expect(await dialReach(tailnetOnly, mini.pin, unrouted, 1_000, throughTailscale)).toEqual({
      answered: [tailscaleAt],
      tried: [],
    });

    // Once it stops, as an arrive stops it, nothing takes the connection there either.
    listener.close();
    expect(await dialReach(tailnetOnly, mini.pin, unrouted, 1_000, throughTailscale)).toMatchObject(
      { answered: [] },
    );
  });

  it("listens on built-in Tailscale again for the next check once a listen there ended on its own", async () => {
    const ends: (() => void)[] = [];
    const listener = new ReachListener({
      own: () => createKeyIdentity("Mac mini"),
      addresses: () => [],
      tailnet: async () => {
        let end = () => {};
        const ended = new Promise<void>((resolve) => {
          end = resolve;
        });
        ends.push(end);
        return { addresses: ["100.64.0.42:47623"], close: () => {}, ended };
      },
      log: () => {},
    });
    listeners.push(listener);
    expect((await listener.answer()).addresses).toEqual([{ address: "100.64.0.42:47623" }]);
    await listener.answer();
    expect(ends).toHaveLength(1);
    // The helper restarted, or a window took the device over.
    ends[0]?.();
    await Promise.resolve();
    expect((await listener.answer()).addresses).toEqual([{ address: "100.64.0.42:47623" }]);
    expect(ends).toHaveLength(2);
  });

  it("keeps every Tailscale address within the nine a move offers, dropping its own last ones", () => {
    const own = Array.from(
      { length: PAIRING_LINK_ALSO_MAX + 1 },
      (_, i) => `10.0.0.${i + 1}:47623`,
    );
    const tailnet = ["100.64.0.42:47623", "infinitary-mac-mini.tail1234.ts.net:47623"];
    expect(withTailnet(own, tailnet)).toEqual([
      ...own.slice(0, PAIRING_LINK_ALSO_MAX - 1),
      ...tailnet,
    ]);
  });
});

describe("a device's own dial for your devices' check", () => {
  // The managed switch stops other devices' pending checks before they can report a route.
  it("closes the window's pending pinned dial on policy suspension", async () => {
    const port = await claimedPort();
    const server = createServer();
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
    const accepted = once(server, "connection");
    const policy = new AbortController();
    const refusal = new Error(REMOTE_ACCESS_DISABLED);
    const answer = answerReachAsk(
      [{ addresses: [`127.0.0.1:${port}`], pin: createKeyIdentity("New home").pin }],
      pinnedReach,
      null,
      policy.signal,
    );
    const refused = expect(answer).rejects.toBe(refusal);
    const [socket] = (await accepted) as [Socket];
    try {
      await once(socket, "data");
      const closed = once(socket, "close", { signal: AbortSignal.timeout(2_000) });
      policy.abort(refusal);
      await refused;
      await closed;
    } finally {
      socket.destroy();
    }
  });

  it("answers each address with why where the pinned key did not answer, as a window answers the home's ask", async () => {
    const [own, silent, closed] = await Promise.all([claimedPort(), claimedPort(), claimedPort()]);
    await silentAt(silent);
    const { mini, listener } = listenerAt([`127.0.0.1:${own}`]);
    await listener.answer();
    const addresses = [`127.0.0.1:${own}`, `127.0.0.1:${silent}`, `127.0.0.1:${closed}`];

    expect(await answerDial({ addresses, pin: mini.pin }, pinnedReach, 1_000)).toEqual({
      addresses: [
        { address: `127.0.0.1:${own}` },
        { address: `127.0.0.1:${silent}`, why: "no-answer" },
        { address: `127.0.0.1:${closed}`, why: "refused" },
      ],
    });
    // Another computer's key at the address Mac mini listens: not reached.
    const another = createKeyIdentity("Mac mini");
    expect(
      await answerDial({ addresses: [`127.0.0.1:${own}`], pin: another.pin }, pinnedReach, 1_000),
    ).toEqual({ addresses: [{ address: `127.0.0.1:${own}`, why: "other-key" }] });
    // The window's ask arrives as the home sent it; one that is not an ask is refused before any dial.
    expect(await answerReachAsk([{ addresses: [`127.0.0.1:${own}`], pin: mini.pin }])).toEqual({
      addresses: [{ address: `127.0.0.1:${own}` }],
    });
    await expect(answerReachAsk([{ addresses: [], pin: mini.pin }])).rejects.toThrow();
  });
});

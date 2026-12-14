import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type DeviceSsh, deviceLabel } from "@shared/devices";
import {
  type BackgroundState,
  type RemoteLoginAddOptions,
  remoteLoginWords,
} from "@shared/remoteLogin";
import { sshConnectionWords } from "@shared/sshConnection";
import { afterEach, describe, expect, it, vi } from "vitest";
import { claimedPort } from "../../../tests/helpers/claimedPort";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { scratchDir, socketScratchDir } from "../../../tests/helpers/scratchDirs";
import { forwardSocket } from "../../../tests/helpers/socketForward";
import {
  SSH_SERVER_AVAILABLE,
  type SshServer,
  startSshServer,
} from "../../../tests/helpers/sshServer";
import { standInFirstmate } from "../../../tests/helpers/standInFirstmate";
import { type HomeConnection, startConnection } from "../connection/connection";
import type { CoreDispatch } from "../dispatcher";
import { CoreEventBus } from "../events";
import { WorkDevices } from "../placed/workDevices";
import { RETIRED_PROFILE_MARKER } from "../storage/retiredProfile";
import { claimLink, findHomeAgain } from "./dial";
import { JoinedHome } from "./joinedHome";
import { DevicePairing } from "./pairing";
import { RemoteLogin } from "./remoteLogin";
import type { SshProgram } from "./ssh";
import { CLEANUP_HORIZON_MS, type DeviceConnectionEvent, SshConnections } from "./sshConnections";

/**
 * This Mac's own SSH connection to a computer it added by its address
 * (docs/devices.md, "Through the home's SSH"), as the home keeps it: the
 * Mac's own `/usr/bin/ssh` in batch mode against a throwaway SSH server on
 * loopback (`tests/helpers/sshServer.ts`), the real pairing, connection and
 * Remote Login, and a stand-in Firstmate there whose `work connect` speaks
 * the controller's side (`tests/helpers/standInFirstmate.ts`). The real
 * controller is src/core/helper/connect.test.ts's, and the real app on both
 * sides is tests/e2e/run-work.spec.ts's.
 */

// Real processes: sshd, ssh, tar, curl and openssl (slowest measured 4.8 s, the fastest of three runs).
vi.setConfig({ testTimeout: 15_000 });

/** Add it after saying this is the Mac, so the check is not what these tests are about. */
async function addChecked(
  remote: RemoteLogin,
  address: string,
  options: Partial<RemoteLoginAddOptions> = {},
) {
  const asked = await remote.addOrAsk(address, options);
  if (!("asks" in asked) || asked.asks !== "confirm") {
    if ("asks" in asked) throw new Error(remoteLoginWords.leaveQuestion(asked)[0]);
    return asked;
  }
  const again = await remote.addOrAsk(address, { ...options, confirm: asked.line });
  if ("asks" in again) throw new Error(remoteLoginWords.leaveQuestion(again)[0]);
  return again;
}

const standIn = (async (channel) => {
  throw new Error(`Rejected ${channel}`);
}) as CoreDispatch;

const connections: HomeConnection[] = [];
const pairings: DevicePairing[] = [];
const servers: SshServer[] = [];
const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
  await Promise.all(connections.splice(0).map((connection) => connection.close()));
  for (const pairing of pairings.splice(0)) pairing.dispose();
  await Promise.all(servers.splice(0).map((server) => server.stop()));
});

/** The macOS user number the stand-in joins as; the home runs as another. */
const THEIR_UID = 4242;

const MINI = { kind: "work", name: "Mac mini", user: { name: "sam", uid: THEIR_UID } } as const;

async function server(options?: { forwarding?: boolean }): Promise<SshServer> {
  const started = await startSshServer(options);
  servers.push(started);
  return started;
}

/**
 * A home, as the app composes it: pairing, the connection attached to the
 * core's way to its computers, Remote Login, and the SSH connections, with
 * the tries and beats cut short. The stand-in there writes down every
 * start, each forward and beat, and when its connection ended.
 */
async function home(
  ssh: SshProgram,
  options: {
    now?: () => number;
    agent?: string;
    joined?: BackgroundState;
    quietRetryMs?: number;
    connectingMs?: number;
    retryMs?: readonly number[];
    stillSavingMs?: number;
  } = {},
) {
  const port = await claimedPort();
  const pairing = new DevicePairing({
    dir: join(scratchDir("infinitary-ssh-home-"), "devices"),
    onProblem: () => {},
    interfaces: () => ({}),
    port,
    ownUid: THEIR_UID + 1,
    ...(options.now ? { now: options.now } : {}),
  });
  pairings.push(pairing);
  const connection = startConnection({
    dispatch: standIn,
    events: new CoreEventBus(),
    devices: pairing,
    port,
  });
  connections.push(connection);
  const work = new WorkDevices();
  work.attach(connection);
  const record = join(scratchDir("infinitary-ssh-record-"), "started");
  const said: DeviceConnectionEvent[] = [];
  const lines: string[] = [];
  const controlBase = socketScratchDir("fm-c-");
  let changes = 0;
  /** Every state Devices could read of each computer, at each change. */
  const seen: (DeviceSsh | undefined)[] = [];
  const ssh2 = new SshConnections({
    pairing,
    ssh,
    flavor: "dev",
    listening: () => work.listening(),
    settled: () => work.settled(),
    welcomed: (deviceId) => work.inReach(deviceId) || work.version(deviceId) !== undefined,
    onWorkDevice: (listener) => work.onWorkDevice(listener),
    cleanUpThere: (cleanup) => remote.cleanUpThere(cleanup),
    emit: (event) => said.push(event),
    changed: () => {
      changes += 1;
      for (const device of pairing.list()) seen.push(ssh2.state(device.id));
    },
    controlBase,
    retryMs: options.retryMs ?? [50, 100],
    ...(options.connectingMs ? { connectingMs: options.connectingMs } : {}),
    quietRetryMs: options.quietRetryMs ?? 200,
    cleanupRetryMs: [100],
    beatMs: 100,
    revocationWaitMs: 2_000,
    ...(options.now ? { now: options.now } : {}),
  });
  const remote: RemoteLogin = new RemoteLogin({
    pairing,
    ssh,
    flavor: "dev",
    appBundle: () =>
      standInFirstmate(record, THEIR_UID, {
        joined: options.joined ?? "running",
        updated: "running",
        ...(options.agent ? { agent: options.agent } : {}),
      }),
    listening: () => work.settled(),
    inReach: (deviceId) => work.inReach(deviceId),
    connections: ssh2,
    controlBase,
    emit: (event) => lines.push(event.text),
    ...(options.stillSavingMs ? { stillSavingMs: options.stillSavingMs } : {}),
  });
  return {
    pairing,
    port,
    work,
    remote,
    connections: ssh2,
    said,
    lines,
    controlBase,
    changes: () => changes,
    seen,
    record: () => (existsSync(record) ? readFileSync(record, "utf8") : ""),
    /** How many forwards this Mac put in place there, one a connection. */
    forwards: () =>
      [...(existsSync(record) ? readFileSync(record, "utf8") : "").matchAll(/^forwarded /gm)]
        .length,
    /**
     * Whether this Mac read the route of the connection there now. The
     * stand-in writes its forward down before its route reaches this Mac,
     * which beats on that connection only once it read it.
     */
    up: () => {
      const now = existsSync(record) ? readFileSync(record, "utf8") : "";
      const socket = forwarded(now);
      return socket !== "" && now.includes(`\nbeat ${socket}\n`);
    },
    start: () => {
      const stop = ssh2.start();
      stops.push(stop);
      return stop;
    },
  };
}

function otherUser() {
  const home = scratchDir("infinitary-ssh-user-");
  const work = join(home, "work");
  return {
    work,
    env: { HOME: home, INFINITARY_HELPER_DATA_DIR: work, INFINITARY_DEVICE_NAME: "Mac mini" },
  };
}

function sshProcesses(controlBase: string): string[] {
  try {
    return execFileSync("/usr/bin/pgrep", ["-f", controlBase], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean);
  } catch {
    return [];
  }
}

function forwarded(record: string): string {
  return [...record.matchAll(/^forwarded (.+)$/gm)].at(-1)?.[1] ?? "";
}

const state = (connections: SshConnections, deviceId: string): DeviceSsh | undefined =>
  connections.state(deviceId);

describe.runIf(SSH_SERVER_AVAILABLE)(
  "this Mac's own SSH connection to a computer it added by its address",
  () => {
    // INF-1617: controller startup capability survives work start/stop and a new route.
    it.each(["unavailable", "unknown"] as const)(
      "keeps %s automatic startup separate from a reachable explicit worker",
      async (startup) => {
        const sshd = await server();
        const them = otherUser();
        const at = await home(sshd.ssh({ remote: them.env }), { agent: startup, joined: startup });
        let stop = at.start();
        const device = await addChecked(at.remote, sshd.address);
        const unavailable = {
          state: startup === "unavailable" ? "not-started" : "connecting",
          automaticStartup: startup,
        };
        // Unknown already reads connecting before the route exists: dial only once it is up.
        await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });
        await vi.waitFor(() => expect(at.up()).toBe(true), { timeout: 10_000 });
        await vi.waitFor(() => expect(state(at.connections, device.id)).toEqual(unavailable), {
          timeout: 10_000,
        });
        const grant = new JoinedHome(them.work).read()?.grant;
        if (!grant) throw new Error("Nothing joined there.");
        const client = await connectClient(grant, {
          dial: { target: { socket: forwarded(at.record()) } },
        });
        await vi.waitFor(() =>
          expect(state(at.connections, device.id)).toEqual({
            state: "connected",
            automaticStartup: startup,
          }),
        );
        await client.close();
        await vi.waitFor(() => expect(state(at.connections, device.id)).toEqual(unavailable));
        await stop();
        stop = at.start();
        // The new route reached this Mac, so the state below is read after it.
        await vi.waitFor(() => expect(at.forwards()).toBe(2), { timeout: 10_000 });
        await vi.waitFor(() => expect(at.up()).toBe(true), { timeout: 10_000 });
        await vi.waitFor(() => expect(state(at.connections, device.id)).toEqual(unavailable), {
          timeout: 10_000,
        });
        expect(at.pairing.list()).toEqual([
          expect.objectContaining({ id: device.id, automaticStartup: startup }),
        ]);
        await stop();
      },
    );

    // INF-1617 preserves Mac behavior: generic agent unknown is work progress, not startup proof.
    it("keeps ordinary work progress separate from a verified startup outcome", async () => {
      const sshd = await server();
      const them = otherUser();
      const at = await home(sshd.ssh({ remote: them.env }), { agent: "unknown" });
      const device = await addChecked(at.remote, sshd.address);
      at.pairing.noteSystem(device.id, { automaticStartup: "available" });
      const stop = at.start();
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });
      expect(state(at.connections, device.id)).toEqual({ state: "connecting" });
      const grant = new JoinedHome(them.work).read()?.grant;
      if (!grant) throw new Error("Nothing joined there.");
      const client = await connectClient(grant, {
        dial: { target: { socket: forwarded(at.record()) } },
      });
      await vi.waitFor(() =>
        expect(state(at.connections, device.id)).toEqual({ state: "connected" }),
      );
      expect(at.pairing.list()[0]?.automaticStartup).toBe("available");
      await client.close();
      await stop();
    });

    it("keeps one connection: forwards the socket there to this Mac's own listener, carries the computer's pinned connection, beats, and ends whole", async () => {
      const sshd = await server();
      const them = otherUser();
      const at = await home(sshd.ssh({ remote: them.env }));
      const stop = at.start();

      // Added: the computer is set up over its own SSH session, then the connection starts.
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });
      // Its route is out there; its work has not said hello yet.
      expect(state(at.connections, device.id)).toEqual({ state: "connecting" });
      expect(at.record()).toMatch(
        new RegExp(
          `^started: work connect --from-home --home ${at.pairing.identity().pin} --device ${device.id}$`,
          "m",
        ),
      );

      // The work there dials the socket the connection forwards: welcomed, it is connected.
      const socket = forwarded(at.record());
      const grant = new JoinedHome(them.work).read()?.grant;
      if (!grant) throw new Error("Nothing joined there.");
      expect(grant.via).toBe("ssh");
      const client = await connectClient(grant, { dial: { target: { socket } } });
      expect(client.welcome).toMatchObject({ t: "welcome", takesWork: true });
      await vi.waitFor(() =>
        expect(state(at.connections, device.id)).toEqual({ state: "connected" }),
      );
      // Each beat reaches the controller there.
      await vi.waitFor(() => expect(at.record().match(/^beat /gm)?.length ?? 0).toBeGreaterThan(1));
      await client.close();

      // Stopped, as the app quits: the controller there let go, and nothing is left on either side.
      await stop();
      expect(at.record()).toMatch(/^connect ended$/m);
      expect(sshProcesses(at.controlBase)).toEqual([]);
      expect(readdirSync(at.controlBase)).toEqual([]);
      expect(existsSync(socket)).toBe(false);
      expect(state(at.connections, device.id)).toBeUndefined();
    });

    it("tries again on its own after a drop, and stops on what only a person mends until Try again", async () => {
      const sshd = await server();
      const them = otherUser();
      const at = await home(sshd.ssh({ remote: them.env }));
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });
      // Up here too, so what drops is a connection this Mac had.
      await vi.waitFor(() => expect(at.up()).toBe(true), { timeout: 10_000 });

      for (const pid of sshProcesses(at.controlBase)) process.kill(Number(pid), "SIGKILL");
      await vi.waitFor(() => expect(at.forwards()).toBe(2), { timeout: 10_000 });
      await vi.waitFor(() => expect(at.up()).toBe(true), { timeout: 10_000 });

      // The other Mac answers unlike the key that was remembered: this Mac stops, and signs in to nothing.
      const remembered = at.pairing.rememberedHost(sshd.address);
      if (!remembered) throw new Error("Nothing was remembered for that address.");
      at.pairing.rememberHost(sshd.address, {
        ...remembered,
        publicKey: "AQID",
        line: "ED25519 SHA256:not-this-mac",
      });
      for (const pid of sshProcesses(at.controlBase)) process.kill(Number(pid), "SIGKILL");
      // Tried again, it reads the check line before it stops: SSH's own work,
      // which outlasts a second on a busy runner.
      await vi.waitFor(
        () =>
          expect(state(at.connections, device.id)).toEqual({
            state: "stopped",
            reason: "host-changed",
          }),
        { timeout: 10_000 },
      );
      const lines = sshConnectionWords.stopped("host-changed", { address: sshd.address, device });
      expect(at.said.map((event) => event.text)).toEqual(lines);
      expect(at.said.every((event) => event.tone === "warn" && event.state === "stopped")).toBe(
        true,
      );
      const tried = at.forwards();
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(at.forwards()).toBe(tried);

      at.pairing.rememberHost(sshd.address, remembered);
      expect(at.connections.tryAgain()).toBe(1);
      await vi.waitFor(() => expect(at.forwards()).toBe(tried + 1), { timeout: 10_000 });
      // Until its route reaches this Mac it reads reconnecting, as a computer seen before.
      await vi.waitFor(() => expect(at.up()).toBe(true), { timeout: 10_000 });
      expect(state(at.connections, device.id)).toEqual({ state: "connecting" });
      // Its work said hello again: said once that it is back.
      const grant = new JoinedHome(them.work).read()?.grant;
      if (!grant) throw new Error("Nothing joined there.");
      const client = await connectClient(grant, {
        dial: { target: { socket: forwarded(at.record()) } },
      });
      await vi.waitFor(() => expect(at.said.at(-1)?.text).toBe(sshConnectionWords.back(device)));
      await client.close();
    });

    it("a key its app did not approve: its own reason, said once, tried again quietly, and back by itself once approved", async () => {
      const sshd = await server();
      const them = otherUser();
      // The person's SSH, whose key an app holds and asks about before each use.
      sshd.agentAnswers("approve");
      const at = await home(sshd.ssh({ key: "agent", remote: them.env }));
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });

      sshd.agentAnswers("decline");
      for (const pid of sshProcesses(at.controlBase)) process.kill(Number(pid), "SIGKILL");
      await vi.waitFor(
        () =>
          expect(state(at.connections, device.id)).toEqual({
            state: "stopped",
            reason: "agent-declined",
          }),
        { timeout: 10_000 },
      );
      const lines = sshConnectionWords.stopped("agent-declined", { address: sshd.address, device });
      expect(at.said.map((event) => event.text)).toEqual(lines);

      // Tried again by itself, quietly: Devices says why it stopped all along, and the feed nothing new.
      at.seen.splice(0);
      const before = at.changes();
      await vi.waitFor(() => expect(at.changes()).toBeGreaterThan(before + 4), { timeout: 10_000 });
      expect(at.seen).not.toHaveLength(0);
      expect(
        at.seen.every((seen) => seen?.state === "stopped" && seen.reason === "agent-declined"),
      ).toBe(true);
      expect(at.said.map((event) => event.text)).toEqual(lines);
      expect(at.forwards()).toBe(1);

      // Approved: the next quiet try makes it, and the feed says once that it is back.
      sshd.agentAnswers("approve");
      await vi.waitFor(() => expect(at.forwards()).toBe(2), { timeout: 10_000 });
      const grant = new JoinedHome(them.work).read()?.grant;
      if (!grant) throw new Error("Nothing joined there.");
      const client = await connectClient(grant, {
        dial: { target: { socket: forwarded(at.record()) } },
      });
      await vi.waitFor(() =>
        expect(state(at.connections, device.id)).toEqual({ state: "connected" }),
      );
      await vi.waitFor(() =>
        expect(at.said.map((event) => event.text)).toEqual([
          ...lines,
          sshConnectionWords.back(device),
        ]),
      );
      await client.close();
    });

    it("a key whose app is not open: its own reason, said once, tried again quietly, and back by itself once opened", async () => {
      const sshd = await server();
      const them = otherUser();
      // The person's SSH, whose key an app holds, approving while it runs.
      sshd.agentAnswers("approve");
      const at = await home(sshd.ssh({ key: "agent", remote: them.env }));
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });

      // The app quits, leaving its socket behind, and the connection drops.
      await sshd.agentRuns("quit-left");
      for (const pid of sshProcesses(at.controlBase)) process.kill(Number(pid), "SIGKILL");
      await vi.waitFor(
        () =>
          expect(state(at.connections, device.id)).toEqual({
            state: "stopped",
            reason: "agent-not-running",
          }),
        { timeout: 10_000 },
      );
      const lines = sshConnectionWords.stopped("agent-not-running", {
        address: sshd.address,
        device,
      });
      expect(at.said.map((event) => event.text)).toEqual(lines);

      // Tried again by itself, quietly: Devices says why it stopped all along, and the feed nothing new.
      at.seen.splice(0);
      const before = at.changes();
      await vi.waitFor(() => expect(at.changes()).toBeGreaterThan(before + 4), { timeout: 10_000 });
      expect(at.seen).not.toHaveLength(0);
      expect(
        at.seen.every((seen) => seen?.state === "stopped" && seen.reason === "agent-not-running"),
      ).toBe(true);
      expect(at.said.map((event) => event.text)).toEqual(lines);
      expect(at.forwards()).toBe(1);

      // Opened again: the next quiet try makes it, and the feed says once that it is back.
      await sshd.agentRuns("open");
      await vi.waitFor(() => expect(at.forwards()).toBe(2), { timeout: 10_000 });
      const grant = new JoinedHome(them.work).read()?.grant;
      if (!grant) throw new Error("Nothing joined there.");
      const client = await connectClient(grant, {
        dial: { target: { socket: forwarded(at.record()) } },
      });
      await vi.waitFor(() =>
        expect(state(at.connections, device.id)).toEqual({ state: "connected" }),
      );
      await vi.waitFor(() =>
        expect(at.said.map((event) => event.text)).toEqual([
          ...lines,
          sshConnectionWords.back(device),
        ]),
      );
      await client.close();
    });

    it("stops when the other Mac's Remote Login will not carry the connection, or Firstmate is gone there", async () => {
      const sshd = await server();
      const them = otherUser();
      const at = await home(sshd.ssh({ remote: them.env }));
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });
      await at.connections.hold(device.id, async () => {
        // Firstmate there is deleted while the connection is held.
        execFileSync("/bin/rm", ["-rf", join(them.work, "app")]);
      });
      // Made again, it reads the check line and signs in before the controller
      // there refuses: SSH's own work, which outlasts a second on a busy Linux runner.
      await vi.waitFor(
        () =>
          expect(state(at.connections, device.id)).toEqual({
            state: "stopped",
            reason: "not-set-up",
          }),
        { timeout: 10_000 },
      );

      // A Remote Login that refuses every forward refuses to set a Mac up, and nothing joins.
      const closed = await server({ forwarding: false });
      const elsewhere = await home(closed.ssh({ remote: otherUser().env }));
      elsewhere.start();
      await expect(addChecked(elsewhere.remote, closed.address)).rejects.toMatchObject({
        refusal: "forwarding-refused",
      });
      expect(elsewhere.pairing.list()).toEqual([]);
      expect(elsewhere.pairing.any()).toBe(false);
    });

    it("holds the connection while an operation runs on that Mac, and makes it again after", async () => {
      const sshd = await server();
      const them = otherUser();
      const at = await home(sshd.ssh({ remote: them.env }));
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });

      // Updated: the connection lets go first, the copy is replaced, and it is made again to it.
      await at.remote.update(device.id);
      // Made again by design, so this is a fresh connection, not a retry.
      expect(state(at.connections, device.id)).toEqual({ state: "connecting" });
      await vi.waitFor(() => expect(at.forwards()).toBe(2), { timeout: 10_000 });
      expect(at.seen.filter((each) => each?.state === "reconnecting")).toEqual([]);
      const record = at.record();
      const update = record.lastIndexOf("started: work update");
      expect(record.lastIndexOf("connect ended")).toBeLessThan(update);
      expect(record.lastIndexOf("connect ended")).toBeGreaterThan(record.indexOf("forwarded "));
      await vi.waitFor(() => expect(at.forwards()).toBe(2), { timeout: 10_000 });
      expect(at.record().lastIndexOf("forwarded ")).toBeGreaterThan(update);
    });

    // The save, and each ask of it again while the copy moves, reaches the work
    // computer over this connection, so it must still be up then
    // (docs/devices.md, "Saving work before an update").
    it("keeps the connection up while an update saves the crew's work there and its copy moves, and ends it before the update starts", async () => {
      const sshd = await server();
      const them = otherUser();
      const at = await home(sshd.ssh({ remote: them.env }), { stillSavingMs: 1 });
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.up()).toBe(true), { timeout: 10_000 });

      // A held connection reads no state at all.
      let stateAtSave: DeviceSsh | undefined;
      let recordAtSave = "";
      const askedWhileUp: boolean[] = [];
      await at.remote.update(device.id, {
        pause: async () => {
          stateAtSave = state(at.connections, device.id);
          recordAtSave = at.record();
        },
        stillSaving: () => askedWhileUp.push(!at.record().includes("connect ended")),
      });
      expect(stateAtSave).toBeDefined();
      expect(askedWhileUp).not.toEqual([]);
      expect(askedWhileUp.every((up) => up)).toBe(true);
      expect(recordAtSave).not.toContain("connect ended");
      const record = at.record();
      const ended = record.indexOf("connect ended");
      expect(ended).toBeGreaterThanOrEqual(recordAtSave.length);
      expect(ended).toBeLessThan(record.lastIndexOf("started: work update"));
    });

    // A connection kept up through an operation ends and starts again after it,
    // so a computer that stopped answering meanwhile reads so until it answers.
    it("ends and starts again a connection kept up for an operation that never cut it", async () => {
      const sshd = await server();
      const them = otherUser();
      const at = await home(sshd.ssh({ remote: them.env }));
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.up()).toBe(true), { timeout: 10_000 });

      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });
      const before = at.record();
      await at.connections.hold(device.id, async () => {}, { keepUp: true });
      await vi.waitFor(() => expect(at.record().slice(before.length)).toContain("connect ended"), {
        timeout: 10_000,
      });
      await vi.waitFor(() => expect(at.forwards()).toBe(2), { timeout: 10_000 });
    });

    it("after an operation, a computer that cannot be reached reads reconnecting, not connecting for good", async () => {
      const sshd = await server();
      const them = otherUser();
      const at = await home(sshd.ssh({ remote: them.env }));
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });

      // The other Mac goes away while an operation holds the connection: made
      // again, it fails, and that is a drop to say, however fresh the attempt.
      await at.connections.hold(device.id, async () => {
        await sshd.stop();
      });
      await vi.waitFor(
        () => expect(at.seen.filter((each) => each?.state === "reconnecting")).not.toEqual([]),
        { timeout: 10_000 },
      );
      expect(state(at.connections, device.id)?.state).toBe("reconnecting");
    });

    it("after an operation, a connection that cannot even be started reads reconnecting", async () => {
      const sshd = await server();
      const them = otherUser();
      const at = await home(sshd.ssh({ remote: them.env }));
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });

      // The folder for its control sockets is gone while it is held, so making
      // the connection again throws: a failed attempt, not one still starting.
      await at.connections.hold(device.id, async () => {
        rmSync(at.controlBase, { recursive: true, force: true });
      });
      await vi.waitFor(
        () => expect(at.seen.filter((each) => each?.state === "reconnecting")).not.toEqual([]),
        { timeout: 10_000 },
      );
    });

    it("its work's folder moving ends the connection, which is made again as connecting, not as a drop", async () => {
      const sshd = await server();
      const them = otherUser();
      const at = await home(sshd.ssh({ remote: them.env }));
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });

      // The older app's folder there is retired: its controller says moved on the next beat.
      const from = at.seen.length;
      writeFileSync(join(dirname(them.work), RETIRED_PROFILE_MARKER), "{}");
      await vi.waitFor(() => expect(at.record()).toContain("connect ended"), { timeout: 10_000 });
      await vi.waitFor(() => expect(at.forwards()).toBeGreaterThanOrEqual(2), { timeout: 10_000 });
      expect(state(at.connections, device.id)).toEqual({ state: "connecting" });
      expect(at.seen.slice(from).filter((each) => each?.state === "reconnecting")).toEqual([]);
    });

    it("connecting becomes reconnecting once the limit passes (INF-49)", async () => {
      const sshd = await server();
      const them = otherUser();
      // No Firstmate answers there: the connection is made, and its work never says hello.
      // The clock is the test's own, so setup's slowness cannot move the limit.
      let clock = Date.now();
      const at = await home(sshd.ssh({ remote: them.env }), {
        now: () => clock,
        connectingMs: 60_000,
      });
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });
      expect(state(at.connections, device.id)).toEqual({ state: "connecting" });
      clock += 60_001;
      expect(state(at.connections, device.id)).toEqual({ state: "reconnecting" });
    });

    it("a far end that keeps ending as moved keeps backing off, and times out as one", async () => {
      const sshd = await server();
      const them = otherUser();
      const at = await home(sshd.ssh({ remote: them.env }), {
        retryMs: [300, 10_000],
        connectingMs: 1_500,
      });
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });
      writeFileSync(join(dirname(them.work), RETIRED_PROFILE_MARKER), "{}");
      await vi.waitFor(() => expect(at.record()).toContain("connect ended"), { timeout: 10_000 });
      // Each ending makes the next wait longer: after the first retry the next is ten seconds off.
      await vi.waitFor(() => expect(at.forwards()).toBe(2), { timeout: 10_000 });
      await new Promise((resolve) => setTimeout(resolve, 1_800));
      expect(at.forwards()).toBe(2);
      expect(state(at.connections, device.id)?.state).toBe("reconnecting");
    });

    it("a welcomed computer whose work stops answering while SSH stays up reads connecting first, then reconnecting after the limit", async () => {
      const sshd = await server();
      const them = otherUser();
      // The test's own clock drives the limit, so no wall-clock sleep stands for it.
      let clock = Date.now();
      const at = await home(sshd.ssh({ remote: them.env }), {
        now: () => clock,
        connectingMs: 60_000,
      });
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });
      const grant = new JoinedHome(them.work).read()?.grant;
      if (!grant) throw new Error("Nothing joined there.");
      const client = await connectClient(grant, {
        dial: { target: { socket: forwarded(at.record()) } },
      });
      await vi.waitFor(() =>
        expect(state(at.connections, device.id)).toEqual({ state: "connected" }),
      );
      // Long connected: the clock from its first connecting ran out meanwhile.
      clock += 60_001;
      // Its run restarts, SSH staying up: it says hello again, so it reads connecting, counted from now.
      await client.close();
      await vi.waitFor(() =>
        expect(state(at.connections, device.id)).toEqual({ state: "connecting" }),
      );
      expect(at.seen.slice(-3).some((each) => each?.state === "reconnecting")).toBe(false);
      clock += 60_001;
      expect(state(at.connections, device.id)).toEqual({ state: "reconnecting" });
    });

    it("stopping pushes nothing after the connecting limit, which is read when state is read", async () => {
      const sshd = await server();
      const them = otherUser();
      const limit = 800;
      const at = await home(sshd.ssh({ remote: them.env }), { connectingMs: limit });
      const stop = at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });
      // A no-op operation starts a fresh connecting clock just before the stop, whatever setup took.
      await at.connections.hold(device.id, async () => {});
      await stop();
      const settled = at.changes();
      await new Promise((resolve) => setTimeout(resolve, limit + 500));
      expect(at.changes()).toBe(settled);
    });

    it("a computer found again by its address waits for the find to end before its connection is made", async () => {
      const sshd = await server();
      const them = otherUser();
      const at = await home(sshd.ssh({ remote: them.env }));
      at.start();
      // A computer a command joined, which dials this Mac's address itself.
      const direct = at.pairing.invite({ kind: "work", at: `127.0.0.1:${at.port}` }).link;
      await at.work.settled();
      const grant = await claimLink(direct, MINI);
      expect(at.pairing.sshConnections()).toEqual([]);

      // Add it finds it again over this Mac's SSH: the connection pairing now
      // asks for stays held until the find is done, then is made.
      const forward = await forwardSocket(at.port);
      stops.push(() => forward.close());
      await at.connections.hold(grant.deviceId, async () => {
        const { link } = at.pairing.invite(
          { kind: "work" },
          { remoteLogin: sshd.address, via: "ssh", locality: "elsewhere" },
        );
        await at.work.settled();
        await findHomeAgain(link, grant, MINI, { target: { socket: forward.socket } });
        expect(at.pairing.sshConnections()).toEqual([
          { deviceId: grant.deviceId, address: sshd.address },
        ]);
        expect(state(at.connections, grant.deviceId)).toBeUndefined();
        expect(sshProcesses(at.controlBase)).toEqual([]);
      });
      // Nothing was set up there in this test, so the connection made after
      // finds no Firstmate and says so.
      await vi.waitFor(
        () =>
          expect(state(at.connections, grant.deviceId)).toEqual({
            state: "stopped",
            reason: "not-set-up",
          }),
        { timeout: 10_000 },
      );
    });

    it("asleep it tries nothing, and waking tries a computer out of reach at once", async () => {
      const sshd = await server();
      const them = otherUser();
      const at = await home(sshd.ssh({ remote: them.env }));
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });
      // Up here too, so what drops is a connection this Mac had, which reads reconnecting.
      await vi.waitFor(() => expect(at.up()).toBe(true), { timeout: 10_000 });

      at.connections.suspend();
      for (const pid of sshProcesses(at.controlBase)) process.kill(Number(pid), "SIGKILL");
      await vi.waitFor(() => expect(state(at.connections, device.id)?.state).toBe("reconnecting"));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(at.forwards()).toBe(1);

      at.connections.resume();
      await vi.waitFor(() => expect(at.forwards()).toBe(2), { timeout: 10_000 });
    });

    it("a key that is locked, or whose app did not answer: said once, tried again quietly every few minutes, and back by itself once unlocked", async () => {
      const sshd = await server();
      const them = otherUser();
      // The person's SSH, whose key the test locks and unlocks as its app would.
      const ssh: SshProgram = { ...sshd.ssh({ remote: them.env }) };
      const at = await home(ssh);
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });

      // The key's app stops answering, and the connection drops.
      Object.assign(ssh, sshd.ssh({ key: "locked", remote: them.env }));
      for (const pid of sshProcesses(at.controlBase)) process.kill(Number(pid), "SIGKILL");
      await vi.waitFor(
        () =>
          expect(state(at.connections, device.id)).toEqual({
            state: "stopped",
            reason: "key-locked",
          }),
        { timeout: 10_000 },
      );
      const lines = sshConnectionWords.stopped("key-locked", { address: sshd.address, device });
      expect(at.said.map((event) => event.text)).toEqual(lines);

      // Tried again by itself, quietly: Devices says it stopped all along, and the feed nothing new.
      at.seen.splice(0);
      const before = at.changes();
      await vi.waitFor(() => expect(at.changes()).toBeGreaterThan(before + 4), { timeout: 10_000 });
      expect(at.seen).not.toHaveLength(0);
      expect(
        at.seen.every((seen) => seen?.state === "stopped" && seen.reason === "key-locked"),
      ).toBe(true);
      expect(at.said.map((event) => event.text)).toEqual(lines);
      expect(at.forwards()).toBe(1);

      // Unlocked: the next quiet try makes it, and the feed says once that it is back.
      Object.assign(ssh, sshd.ssh({ remote: them.env }));
      await vi.waitFor(() => expect(at.forwards()).toBe(2), { timeout: 10_000 });
      const grant = new JoinedHome(them.work).read()?.grant;
      if (!grant) throw new Error("Nothing joined there.");
      const client = await connectClient(grant, {
        dial: { target: { socket: forwarded(at.record()) } },
      });
      await vi.waitFor(() =>
        expect(state(at.connections, device.id)).toEqual({ state: "connected" }),
      );
      await vi.waitFor(() =>
        expect(at.said.map((event) => event.text)).toEqual([
          ...lines,
          sshConnectionWords.back(device),
        ]),
      );
      await client.close();
    });

    it("a key that is locked, or whose app did not answer: asleep it tries nothing, and waking tries it at once", async () => {
      const sshd = await server();
      const them = otherUser();
      const ssh: SshProgram = { ...sshd.ssh({ remote: them.env }) };
      // Quiet tries far apart, so only waking tries it within the test.
      const at = await home(ssh, { quietRetryMs: 10 * 60_000 });
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });
      Object.assign(ssh, sshd.ssh({ key: "locked", remote: them.env }));
      for (const pid of sshProcesses(at.controlBase)) process.kill(Number(pid), "SIGKILL");
      await vi.waitFor(() => expect(state(at.connections, device.id)?.reason).toBe("key-locked"), {
        timeout: 10_000,
      });

      // Unlocked while this Mac sleeps: nothing is tried until it wakes.
      at.connections.suspend();
      Object.assign(ssh, sshd.ssh({ remote: them.env }));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(at.forwards()).toBe(1);

      at.connections.resume();
      await vi.waitFor(() => expect(at.forwards()).toBe(2), { timeout: 10_000 });
      // Said once, never again for the quiet try.
      const lines = sshConnectionWords.stopped("key-locked", { address: sshd.address, device });
      expect(at.said.map((event) => event.text)).toEqual(lines);
    });

    it("removing a computer in reach: its connection ends once it heard, then what Firstmate set up there is removed over SSH, checked to be this home's", async () => {
      const sshd = await server();
      const them = otherUser();
      const at = await home(sshd.ssh({ remote: them.env }));
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });
      const grant = new JoinedHome(them.work).read()?.grant;
      if (!grant) throw new Error("Nothing joined there.");
      const client = await connectClient(grant, {
        dial: { target: { socket: forwarded(at.record()) } },
      });
      await vi.waitFor(() => expect(at.work.inReach(device.id)).toBe(true));

      // Removed: it is cut off through the connection, which ends once it went.
      at.pairing.remove(device.id, { cleanUpThere: true });
      await client.closed;
      // The removal reads the check line and signs in again over SSH, like the stop above.
      await vi.waitFor(
        () =>
          expect(at.record()).toContain(
            `started: work remove --from-home --home ${at.pairing.identity().pin} --device ${device.id}\n`,
          ),
        { timeout: 10_000 },
      );
      const record = at.record();
      expect(record.lastIndexOf("connect ended")).toBeLessThan(
        record.lastIndexOf("started: work remove"),
      );
      await vi.waitFor(() => expect(at.pairing.sshCleanups()).toEqual([]), { timeout: 10_000 });
      expect(sshProcesses(at.controlBase)).toEqual([]);
    });

    it("removing a computer out of reach: what Firstmate set up there is tried again quietly while it cannot be reached, and given up after thirty days", async () => {
      const sshd = await server();
      const them = otherUser();
      let now = Date.now();
      const at = await home(sshd.ssh({ remote: them.env }), { now: () => now });
      at.start();
      const device = await addChecked(at.remote, sshd.address);
      await vi.waitFor(() => expect(at.forwards()).toBe(1), { timeout: 10_000 });

      await sshd.stop();
      at.pairing.remove(device.id, { cleanUpThere: true });
      expect(at.pairing.sshCleanups()).toEqual([
        { deviceId: device.id, address: sshd.address, name: deviceLabel(device), at: now },
      ]);
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(at.pairing.sshCleanups()).toHaveLength(1);
      expect(at.said).toEqual([]);

      now += CLEANUP_HORIZON_MS;
      await vi.waitFor(() => expect(at.pairing.sshCleanups()).toEqual([]), { timeout: 10_000 });
      expect(at.said.map((event) => event.text)).toEqual(
        sshConnectionWords.gaveUp({ name: deviceLabel(device), address: sshd.address }),
      );
    });
  },
);

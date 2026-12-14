import { X509Certificate } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { NetworkInterfaceInfo } from "node:os";
import { join } from "node:path";
import { type DeviceView, parsePairingLink } from "@shared/devices";
import {
  DeviceOutOfReachError,
  type RunningDeviceVersion,
  type ViewDeviceContact,
  type WorkDeviceContact,
  type WorkDeviceVersion,
} from "../../src/core/connection/connection";
import {
  Computers,
  type ComputersOptions,
  type DeviceUpdateEvent,
} from "../../src/core/devices/computers";
import { createKeyIdentity, type KeyIdentity } from "../../src/core/devices/identity";
import { DevicePairing, type DevicePairingOptions } from "../../src/core/devices/pairing";
import { type WorkDeviceLink, WorkDevices } from "../../src/core/placed/workDevices";
import type { AppDatabase } from "../../src/core/storage/db";
import { TaskService } from "../../src/core/tasks/taskService";
import { RepoRegistry } from "../../src/core/workspace/repoRegistry";
import { freshDatabase } from "./database";
import { scratchDir } from "./scratchDirs";

/**
 * A home's list of computers with a stand-in connection and network, which
 * `src/core/devices/computers.test.ts` reads.
 */

export const PORT = 47_623;

export function manualClock() {
  let now = 5_000_000;
  const timers: { at: number; run: () => void }[] = [];
  return {
    now: () => now,
    schedule: ((ms, run) => {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return () => {
        const index = timers.indexOf(timer);
        if (index >= 0) timers.splice(index, 1);
      };
    }) satisfies DevicePairingOptions["schedule"],
    advance(ms: number) {
      now += ms;
      for (const timer of timers.filter((candidate) => candidate.at <= now)) {
        timers.splice(timers.indexOf(timer), 1);
        timer.run();
      }
    },
  };
}

/** This Mac on one network, at `address`, as `os.networkInterfaces()` lists it. */
export const network = (address: string): NodeJS.Dict<NetworkInterfaceInfo[]> => ({
  en0: [
    {
      address,
      netmask: "255.255.255.0",
      family: "IPv4",
      mac: "00:00:00:00:00:00",
      internal: false,
      cidr: `${address}/24`,
    },
  ],
});

/** A request on a TLS socket where `device` showed its key, dialed to this Mac at `to`. */
export const shown = (device: KeyIdentity, to?: string) =>
  ({
    headers: {},
    socket: {
      remoteAddress: "192.168.65.30",
      ...(to ? { localAddress: to, localPort: PORT } : {}),
      getPeerX509Certificate: () => new X509Certificate(device.cert),
    },
  }) as unknown as IncomingMessage;

/**
 * The connection as `WorkDevices` reads it, listening where the test moves
 * it, and telling each computer's work come and go as the test says.
 */
export function connectionAt(first: string[]) {
  let at = first;
  const listeners = new Set<(listening: string[]) => void>();
  const workListeners = new Set<(contact: WorkDeviceContact) => void>();
  const viewListeners = new Set<(contact: ViewDeviceContact) => void>();
  /** What each live frame to a Mac's window said, and the Macs whose window is connected. */
  const live: { deviceId: string; channel: string; payload: unknown }[] = [];
  const viewsIn = new Set<string>();
  /** What each connection's hello said of its version, as the connection lists them. */
  const running: RunningDeviceVersion[] = [];
  const versionListeners = new Set<(deviceId: string, version: WorkDeviceVersion | null) => void>();
  const link: WorkDeviceLink = {
    runningVersions: () => [...running],
    onWorkVersion: (listener) => {
      versionListeners.add(listener);
      return () => versionListeners.delete(listener);
    },
    ask: async () => {
      throw new DeviceOutOfReachError();
    },
    onWorkDevice: (listener) => {
      workListeners.add(listener);
      return () => workListeners.delete(listener);
    },
    onViewDevice: (listener) => {
      viewListeners.add(listener);
      return () => viewListeners.delete(listener);
    },
    listening: () => [...at],
    liveToView: (deviceId, channel, payload) => {
      live.push({ deviceId, channel, payload });
      return viewsIn.has(deviceId);
    },
    onListening: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    link,
    listensAt(next: string[]) {
      at = next;
      for (const listener of [...listeners]) listener([...at]);
    },
    tell(contact: WorkDeviceContact) {
      for (const listener of [...workListeners]) listener(contact);
    },
    live,
    running,
    /** A computer's work says its version at its welcome, and null once its last connection went. */
    tellVersion(deviceId: string, version: WorkDeviceVersion | null) {
      for (const listener of [...versionListeners]) listener(deviceId, version);
    },
    tellView(contact: ViewDeviceContact) {
      if (contact.contact === "in-reach") viewsIn.add(contact.deviceId);
      else viewsIn.delete(contact.deviceId);
      for (const listener of [...viewListeners]) listener(contact);
    },
  };
}

/** What each home made, to stop after its test, newest first (`computers.test.ts`). */
export const stops: (() => void)[] = [];

/**
 * The real pairing, `WorkDevices` and `Computers` on this Mac at `address`,
 * with the connection listening there, and another Mac that joined with a
 * command after dialing this Mac at that address, as its command said.
 */
export function homeAt(
  address: string,
  home?: ComputersOptions["home"],
  more: Partial<ComputersOptions> = {},
): {
  clock: ReturnType<typeof manualClock>;
  pairing: DevicePairing;
  connection: ReturnType<typeof connectionAt>;
  computers: Computers;
  pushed: DeviceView[][];
  lines: DeviceUpdateEvent[];
  moved: string[];
  db: AppDatabase;
  tasks: TaskService;
  key: KeyIdentity;
  deviceId: string;
  moveTo: (next: string) => void;
} {
  const userData = scratchDir("infinitary-computers-");
  const clock = manualClock();
  let interfaces = network(address);
  const pairing = new DevicePairing({
    dir: join(userData, "devices"),
    ...clock,
    onProblem: () => {},
    interfaces: () => interfaces,
    port: PORT,
    ownUid: 501,
  });
  stops.push(() => pairing.dispose());
  const db = freshDatabase();
  stops.push(() => db.close());
  const work = new WorkDevices();
  const connection = connectionAt([`127.0.0.1:${PORT}`, `${address}:${PORT}`]);
  stops.push(work.attach(connection.link));
  const pushed: DeviceView[][] = [];
  const lines: DeviceUpdateEvent[] = [];
  const moved: string[] = [];
  const tasks = new TaskService({ db, now: clock.now });
  const computers = new Computers({
    pairing,
    work,
    tasks,
    repos: new RepoRegistry(db, join(userData, "fleet")),
    stopTasks: async () => {},
    runsOnMoved: (taskId) => moved.push(taskId),
    bringHome: async () => {},
    emit: (list) => pushed.push(list),
    emitUpdate: (line) => lines.push(line),
    onProblem: () => {},
    now: clock.now,
    schedule: clock.schedule,
    bootedAt: () => 0,
    ...(home ? { home } : {}),
    ...more,
  });
  const key = createKeyIdentity("Mac mini");
  const { link } = pairing.invite({ kind: "work", command: "another-mac" });
  if (parsePairingLink(link).at !== `${address}:${PORT}`)
    throw new Error(`The command dials ${parsePairingLink(link).at}, not this Mac at ${address}`);
  const joined = pairing.claim(
    {
      code: parsePairingLink(link).code,
      kind: "work",
      name: "Mac mini",
      user: { name: "sam", uid: 501 },
    },
    shown(key, `::ffff:${address}`),
  );
  if (!joined.ok) throw new Error(joined.reason);
  return {
    clock,
    pairing,
    connection,
    computers,
    pushed,
    lines,
    moved,
    db,
    tasks,
    key,
    deviceId: joined.grant.deviceId,
    moveTo: (next: string) => {
      interfaces = network(next);
    },
  };
}

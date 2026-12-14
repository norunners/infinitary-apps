import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DeviceView } from "@shared/devices";
import { PROTOCOL_VERSION } from "@shared/ipc";
import type { RemoteLoginUpdateOptions } from "@shared/remoteLogin";
import {
  UPDATE_SAVE_LIMIT_MS,
  WORK_PACKAGE_ORDER,
  WORK_PROGRESS_ORDER,
  WORK_SAVE_ORDER,
} from "@shared/workUpdate";
import { Computers } from "../../src/core/devices/computers";
import { pauseTasksFor } from "../../src/core/devices/saveThere";
import { writeInstalled } from "../../src/core/helper/background";
import { renderWake } from "../../src/core/orchestrator/wakes";
import { catalogRefreshesSettled } from "../../src/core/pi/modelRuntime";
import { HOME_APP } from "./computerUpdateWorld";
import {
  api,
  holdingProgress,
  model,
  said,
  startPlacedModel,
  stopPlacedModel,
  stops,
  world,
} from "./placedWorld";
import { stopPlacedWorld } from "./placedWorldStops";
import { removeScratchDirs, scratchDir } from "./scratchDirs";
import { takeLine } from "./traceLine";
import { debFile, PASSWORD, standInSudo, userSystemd } from "./ubuntuPackage";

/**
 * An Ubuntu package computer's update from its Devices row, traced whole in
 * this Node process for the browser test that drives the row
 * (tests/browser/devices-ubuntu-update-now.test.tsx): a real home and a real
 * computer that runs work over the connection (`placedWorld.ts`), whose
 * crewmate there runs a real Pi turn held on its `note_progress` call; the
 * home's real `Computers`, whose save goes through the home's own crew
 * (`pauseTasksFor`); and that computer's own run, which takes the package
 * install order under a stand-in sudo, installs a real deb and is started
 * again by its user's systemd on this Mac's version (`ubuntuPackage.ts`).
 * Only the save's 30-minute limit is the test's to pass.
 */

const TASK = "t-ubuntu";
const OLD = "0.1.20";

/** What the trace saw, read by the browser test after each step. */
export type UbuntuObserved = {
  /** Each package install order sent there. */
  orders: number;
  /** Each save order sent there: Update now cuts from here and sends none. */
  saveOrders: number;
  /** Whether that computer's stand-in sudo installed the deb. */
  installed: boolean;
  /** The version of Infinitary that computer runs. */
  app: string | undefined;
  /** The model requests the task's crewmate made there. */
  requests: number;
  /** The kinds of the task's rows waiting in its inbox. */
  rows: string[];
  /** The task's outcome once its crewmate finished. */
  outcome: string | undefined;
  /** Whether the last request carried the turn on after the update. */
  carriedOn: boolean;
  /** Whether a held install there waits to be let go (`release`). */
  holding: boolean;
};

type Trace = {
  devices: () => DeviceView[];
  update: (deviceId: string, options?: RemoteLoginUpdateOptions) => Promise<unknown>;
  /** The save's 30-minute limit passes. */
  limit: () => void;
  /** The connection drops while the held install runs there, and comes back. */
  drop: () => Promise<void>;
  /** The held install there fails, and that computer is idle again. */
  release: () => Promise<void>;
  observed: () => UbuntuObserved;
  end: () => Promise<void>;
};

let current: { page: string; trace: Trace } | undefined;

export async function startTrace(page: string): Promise<{ deviceId: string; password: string }> {
  if (current?.page === page) await current.trace.end();
  const free = await takeLine();
  let progress: ReturnType<typeof holdingProgress> | undefined;
  let modelStarted = false;
  // Every stop is tried, in order, whatever an earlier one throws; the line is
  // freed for the next page's trace, and only then is the first failure thrown.
  const end = async () => {
    current = undefined;
    const failed: unknown[] = [];
    const attempt = async (step: () => unknown) => {
      try {
        await step();
      } catch (caught) {
        failed.push(caught);
      }
    };
    progress?.open();
    await attempt(stopPlacedWorld);
    if (modelStarted) await attempt(stopPlacedModel);
    // The computer started again on the new version loads its sign-ins as the
    // home reaches it, and their catalog refresh writes Pi's sign-in file back,
    // folder and all, when it lands: it settles before the folders go.
    await attempt(catalogRefreshesSettled);
    await attempt(removeScratchDirs);
    free();
    if (failed.length === 1) throw failed[0];
    if (failed.length > 1) throw new AggregateError(failed, "The Ubuntu trace's cleanup failed");
  };
  try {
    await startPlacedModel();
    modelStarted = true;
    progress = holdingProgress();
    const { trace, deviceId, password } = await ubuntu(progress);
    current = { page, trace: { ...trace, end } };
    return { deviceId, password };
  } catch (caught) {
    try {
      await end();
    } catch (cleanup) {
      throw new AggregateError([caught, cleanup], "The Ubuntu trace failed to start");
    }
    throw caught;
  }
}

async function ubuntu(progress: ReturnType<typeof holdingProgress>) {
  // The crewmate's call is held; each turn carried on after a cut calls it
  // again, until the computer runs this Mac's version, when it finishes.
  let home: ReturnType<Awaited<ReturnType<typeof world>>["home"]> | undefined;
  const finished = () => home?.devices.version(deviceId)?.app === HOME_APP;
  model(() =>
    finished()
      ? { text: "Picked the footer up again." }
      : { tools: [{ name: "note_progress", args: { text: "Checking the footer." } }] },
  );
  const requests = api.requests.length;
  const bytes = debFile(scratchDir("infinitary-ubuntu-now-deb-"));
  const deb = {
    path: join(scratchDir("infinitary-ubuntu-now-sent-"), "infinitary.deb"),
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  writeFileSync(deb.path, bytes);
  const there = standInSudo("held");
  const appData = scratchDir("infinitary-ubuntu-now-home-");
  const at = await world(undefined, {
    tools: progress.tools,
    ubuntu: {
      app: OLD,
      sudo: there.sudo,
      background: (dataDir) => userSystemd(dataDir, appData),
      build: async (_system, _chip, kind) =>
        kind === "deb" ? { form: "deb" as const, path: deb.path, sha256: deb.sha256 } : null,
    },
  });
  const deviceId = at.deviceId;
  home = at.home();
  // Installed from its package, with its user's service, which starts its run again.
  writeInstalled(at.dataDir, {
    service: { label: "com.kunchenguid.infinitary.work", file: join(at.dataDir, "work.service") },
    app: null,
  });
  await at.start(TASK);
  await progress.reached;
  const placed = at.home();
  // The computer's connection, counting each order sent there.
  let orders = 0;
  let saveOrders = 0;
  const link: Parameters<typeof pauseTasksFor>[0] = {
    ask: async (id, order, args, options) => {
      if (order === WORK_SAVE_ORDER) saveOrders += 1;
      return placed.devices.ask(id, order, args, options);
    },
    inReach: (id) => placed.devices.inReach(id),
    onWorkDevice: (id) => placed.devices.onWorkDevice(id),
    version: (id) => placed.devices.version(id),
  };
  const sent = placed.devices.ask.bind(placed.devices);
  placed.devices.ask = (id, order, args, options) => {
    if (order !== WORK_PACKAGE_ORDER) return sent(id, order, args, options);
    orders += 1;
    const answered = sent(id, order, args, options);
    // Installed, that computer's process exits, ending the call its cut turn
    // still ran; here its run is the test's, which waits for that call.
    void answered.then(
      (answer) => {
        if ((answer as { restarts?: boolean }).restarts) progress.open();
      },
      () => {},
    );
    return answered;
  };
  const limits: (() => void)[] = [];
  // Once the trace ends, no timer of the list's fires on the closed record,
  // and no install restarts the computer.
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let ended = false;
  stops.push(() => {
    ended = true;
    for (const timer of timers) clearTimeout(timer);
  });
  const computers = new Computers({
    pairing: at.pairing(),
    work: placed.devices,
    tasks: placed.tasks,
    repos: placed.repos,
    stopTasks: async () => {},
    bringHome: async () => {},
    pauseTasks: pauseTasksFor(link, placed.supervisor.updates),
    resumeTasks: (id) => placed.supervisor.updates.resumeAfterUpdate(id),
    home: { app: HOME_APP, contract: PROTOCOL_VERSION },
    canSend: () => false,
    packageDeb: async () => ({ size: bytes.length, sha256: deb.sha256 }),
    packageLine: async () => null,
    countEveryMs: 50,
    updateWaitMs: 8_000,
    schedule: (ms, run) => {
      if (ms !== UPDATE_SAVE_LIMIT_MS) {
        if (ended) return () => {};
        const timer = setTimeout(() => {
          timers.delete(timer);
          run();
        }, ms);
        timers.add(timer);
        return () => {
          timers.delete(timer);
          clearTimeout(timer);
        };
      }
      limits.push(run);
      return () => {};
    },
    emit: () => {},
    onProblem: () => {},
    now: Date.now,
    bootedAt: () => 0,
  });
  // Its user's systemd starts the work again once an install ends its run,
  // on the version installed.
  const restartOnInstall = () => {
    const run = at.running();
    void run?.ended.then((how) => {
      if (how !== "updated" || ended) return;
      void at.restartComputer({ appVersion: HOME_APP }).then(restartOnInstall);
    });
  };
  restartOnInstall();
  // An update a failed step left waiting is let go, and settles, before the
  // home and computer stop under it.
  const pending = new Set<Promise<unknown>>();
  stops.push(async () => {
    computers.updateLater(deviceId);
    progress.open();
    await Promise.race([
      Promise.allSettled(pending),
      new Promise((resolve) => setTimeout(resolve, 5_000)),
    ]);
  });
  const computer = computers.list().find((device) => device.id === deviceId)?.name;
  const trace: Omit<Trace, "end"> = {
    devices: () => computers.list(),
    update: (id, options) => {
      const updating = computers.update(id, options);
      pending.add(updating);
      const settle = () => pending.delete(updating);
      updating.then(settle, settle);
      return updating;
    },
    limit: () => {
      const run = limits.shift();
      if (!run) throw new Error("No save is waiting on its limit");
      run();
    },
    drop: async () => {
      await placed.drop();
      await placed.listen();
    },
    release: async () => {
      there.release();
      // Answered while the held install still runs there, the computer would say it is updating.
      const by = Date.now() + 15_000;
      for (;;) {
        const progress = (await placed.devices.ask(deviceId, WORK_PROGRESS_ORDER, [], {
          anyVersion: true,
        })) as { state: string };
        if (progress.state === "idle") return;
        if (Date.now() > by) throw new Error("The held install there did not end");
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    },
    observed: () => {
      const last = api.requests.at(-1);
      return {
        orders,
        saveOrders,
        installed: there.installed() !== null,
        app: placed.devices.version(deviceId)?.app,
        requests: api.requests.length - requests,
        rows: placed.inbox.allFor(TASK).map((row) => row.facts?.kind ?? "message"),
        outcome: placed.tasks.get(TASK)?.outcome ?? undefined,
        carriedOn: said(last).includes(
          renderWake({ facts: { kind: "turn-resumed", stopped: "update", computer } }),
        ),
        holding: there.holding(),
      };
    },
  };
  return { trace, deviceId, password: PASSWORD };
}

function running(page: string): Trace {
  if (current?.page !== page) throw new Error("No Ubuntu trace is running for this page");
  return current.trace;
}

export const traceDevices = (page: string) => running(page).devices();
export const traceUpdate = (page: string, deviceId: string, options?: RemoteLoginUpdateOptions) =>
  running(page).update(deviceId, options);
export const traceLimit = (page: string) => running(page).limit();
export const traceDrop = (page: string) => running(page).drop();
export const traceRelease = (page: string) => running(page).release();
export const traceObserved = (page: string) => running(page).observed();
export const traceEnd = async (page: string) => {
  if (current?.page === page) await current.trace.end();
};

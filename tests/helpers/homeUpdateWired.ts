import type { UpdateStatus } from "@shared/update";
import type { CoreDispatcherOptions } from "../../src/core/dispatcher";
import type { OwnWindow } from "../../src/core/ownWindow";
import { dispatcherHomeUpdates } from "../../src/core/update/homeUpdateWiring";

/** What the window beside a command-started first mate was asked to do for an update. */
export type WindowAsk = Parameters<OwnWindow["ask"]>[0];

/**
 * The home's `inf:home-update:*` handlers as the core wires them on a Mac
 * whose first mate a command started (`dispatcherHomeUpdates`), with work
 * still running. Only the window beside that first mate,
 * which installs the copy, is stood in: it records each request it is asked.
 */
export function wiredHomeUpdates() {
  const status: UpdateStatus = {
    currentVersion: "0.8.13",
    channel: "alpha",
    latestVersion: "0.8.14",
    updateAvailable: true,
    releaseUrl: null,
    upgradeCommand: "",
    install: { asksPassword: false, restarts: true },
    phase: "idle",
  };
  const asked: WindowAsk[] = [];
  const ownWindow = {
    open: () => true,
    ask: async (request: WindowAsk) => {
      asked.push(request);
      return { kind: "update" as const, status };
    },
  } as unknown as OwnWindow;
  const handlers = dispatcherHomeUpdates({
    services: {
      updateChecker: { getStatus: async () => status },
      supervisor: { updates: { wouldStopHere: () => ["Fix the footer"] } },
      jobs: { runningCount: () => 0 },
      devices: { list: () => [] },
    },
    host: { macUpdates: {} },
    emit: () => {},
    ownWindow,
  } as unknown as CoreDispatcherOptions);
  /** The installs the window was asked for, in order. */
  const installs = () =>
    asked.filter((request) => request.kind === "update" && request.step === "install");
  return { handlers, installs };
}

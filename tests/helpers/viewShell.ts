import { join } from "node:path";
import type { HomeConnection } from "@core/connection/connection";
import { dialHome } from "@core/devices/dial";
import { HomeLink } from "@core/devices/homeLink";
import { JoinedHome } from "@core/devices/joinedHome";
import type { Core } from "@core/index";
import type { ThisMac } from "@shared/devices";
import { expect, type Mock, vi } from "vitest";
import type { WebSocket } from "ws";
import { Shell, type ShellOptions } from "../../src/main/shell";
import { scratchDir } from "./scratchDirs";
import { type OwnCore, ownCore, ownUpdates, stops } from "./shellStandIns";

/**
 * A shell that becomes a view of another Mac (docs/view.md), over the real
 * connection and pairing with a stand-in for this Mac's own core: the one
 * src/main/shell.test.ts, src/main/shell.firstMates.test.ts and
 * src/main/shell.signIn.test.ts share.
 */
/** What a test reads and drives of the shell `viewShell` made. */
export type ViewShell = {
  shell: Shell;
  joined: JoinedHome;
  own: OwnCore;
  startCore: Mock<() => Promise<Core>>;
  closeConnection: Mock<() => Promise<void>>;
  startConnectionSpy: Mock<() => HomeConnection>;
  restartWindows: Mock<() => void>;
  relaunch: Mock<() => void>;
  pushes: { channel: string; payload: unknown }[];
  opened: string[];
  notified: { title: string; body: string }[];
  window: { focused: boolean };
  sockets: WebSocket[];
  until: (check: () => boolean) => Promise<void>;
  view: () => Extract<ThisMac, { role: "view" }>;
  ownApp: ReturnType<typeof ownUpdates>;
};

export function viewShell(
  joinedDir = join(scratchDir("infinitary-shell-"), "joined"),
  work?: ShellOptions["work"],
  /** The rest of the shell's options, such as a run's `headless`. */
  more: Partial<ShellOptions> = {},
): ViewShell {
  const own = ownCore();
  // This Mac's Notification Center, and whether its window is in front.
  const notified: { title: string; body: string }[] = [];
  const window = { focused: false };
  // The view's own sockets to the other Mac, so a test can drop one.
  const sockets: WebSocket[] = [];
  const ownApp = ownUpdates();
  const startCore = vi.fn(async () => own.core);
  const closeConnection = vi.fn(async () => {});
  const restartWindows = vi.fn();
  const relaunch = vi.fn();
  const pushes: { channel: string; payload: unknown }[] = [];
  // The pages this Mac opened in its browser for the other Mac.
  const opened: string[] = [];
  const joined = new JoinedHome(joinedDir, () => {});
  const startConnectionSpy = vi.fn(
    (): HomeConnection => ({
      close: closeConnection,
      runningVersions: () => [],
      listening: () => [],
      localDoor: () => null,
      settled: async () => {},
      ask: () => Promise.reject(new Error("Nothing is connected.")),
      onWorkDevice: () => () => {},
      onViewDevice: () => () => {},
      onWorkVersion: () => () => {},
      welcomedNow: () => ({ versions: [], work: [], views: [] }),
      onListening: () => () => {},
      onAppSent: () => () => {},
      hold: () => {},
      moved: async () => {},
      goodbye: async () => {},
      routes: async () => {},
      liveToView: () => false,
    }),
  );
  const made = new Shell({
    ...more,
    joined,
    ...(work ? { work } : {}),
    startCore,
    startConnection: startConnectionSpy,
    broadcast: (channel, payload) => pushes.push({ channel, payload }),
    notifications: {
      supported: () => true,
      focused: () => window.focused,
      show: (notification) => notified.push(notification),
    },
    deviceName: async () => "MacBook Air",
    openPage: async (url) => {
      opened.push(url);
    },
    restartWindows,
    relaunch,
    // A test may stand in its own links to the first mates it keeps.
    view: more.view ?? {
      link: (options) =>
        new HomeLink({
          ...options,
          dial: async (grant) => {
            const socket = await dialHome(grant);
            sockets.push(socket);
            return socket;
          },
          retryMs: [20],
        }),
    },
    updates: ownApp.updates,
  });
  stops.push(() => made.dispose());
  const until = async (check: () => boolean) => {
    await expect.poll(check, { timeout: 4_000, interval: 10 }).toBe(true);
  };
  const view = () => made.thisMac() as Extract<ThisMac, { role: "view" }>;
  return {
    shell: made,
    joined,
    own,
    startCore,
    closeConnection,
    startConnectionSpy,
    restartWindows,
    relaunch,
    pushes,
    opened,
    notified,
    window,
    sockets,
    until,
    view,
    ownApp,
  };
}

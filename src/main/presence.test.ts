import type { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";

// The figures' loops stop while nobody can see the screen (docs/renderer.md,
// "When the figures can be seen"), and a locked screen marks no window
// hidden, so an app started on one has to read the lock itself. On a Mac,
// Electron's idle state reads a lock already in place as "idle", so the app
// reads its own console session's flag; with fast user switching another
// user's session is listed beside it.

/** A console session's entry as `ioreg -n Root -d1` prints it on a Mac, names left out. */
const session = (uid: number, locked: boolean) =>
  `{"kCGSSessionOnConsoleKey"=${uid === 501 ? "Yes" : "No"},"kCGSSessionSystemSafeBoot"=No,"kCGSessionLoginDoneKey"=Yes,"kCGSSessionGroupIDKey"=20,"CGSSessionScreenLockedTime"=3943934983,"CGSSessionScreenIsLocked"=${locked ? "Yes" : "No"},"kCGSSessionSecureInputPID"=202,"kCGSSessionLoginwindowSafeLogin"=No,"kCGSSessionUserIDKey"=${uid}}`;
const consoleUsers = (...sessions: string[]) =>
  `    |   "IOConsoleUsers" = (${sessions.join(",")})\n`;

const monitor = vi.hoisted(() => ({
  emitter: null as EventEmitter | null,
  idleSeconds: 0,
  /** The system notifications the app subscribed to, by name, as macOS would post them. */
  notices: new Map<string, () => void>(),
}));
const ioreg = vi.hoisted(() => ({
  answer: null as ((error: Error | null, out: string) => void) | null,
}));
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  const emitter = new EventEmitter();
  monitor.emitter = emitter;
  const subscribe = (name: string, heard: () => void) => {
    monitor.notices.set(name, heard);
    return monitor.notices.size;
  };
  return {
    powerMonitor: Object.assign(emitter, {
      getSystemIdleState: () => "idle",
      getSystemIdleTime: () => monitor.idleSeconds,
    }),
    systemPreferences: {
      subscribeWorkspaceNotification: subscribe,
      subscribeNotification: subscribe,
    },
  };
});
vi.mock("node:child_process", () => ({
  execFile: (_file: string, _args: string[], _options: unknown, done: typeof ioreg.answer) => {
    ioreg.answer = done;
  },
}));
vi.mock("../core/hostEnv", () => ({ hostEnv: () => ({}) }));
vi.mock("../core/platform", () => ({ hostPlatform: () => "darwin" }));
vi.mock("./windowsDisplay", () => ({ watchWindowsDisplay: () => () => undefined }));

/** A fresh app's presence, started as user 501 on a Mac whose console sessions `ioreg` lists. */
async function startedWith(listing: string) {
  vi.resetModules();
  monitor.emitter?.removeAllListeners();
  monitor.notices.clear();
  monitor.idleSeconds = 0;
  vi.spyOn(process, "getuid").mockReturnValue(501);
  const { choosePresenceReading, presenceWatch } = await import("./presence");
  choosePresenceReading(false);
  const watch = presenceWatch();
  ioreg.answer?.(null, listing);
  return watch;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** macOS posting one of the notifications the app subscribed to. */
function post(name: string) {
  const heard = monitor.notices.get(name);
  if (!heard) throw new Error(`the app never subscribed to ${name}`);
  heard();
}

it("counts nobody present when the app starts on a locked Mac, until it is unlocked", async () => {
  const watch = await startedWith(consoleUsers(session(501, true)));
  expect(watch.presence()).toEqual({ away: true, watched: true });
  monitor.emitter?.emit("unlock-screen");
  expect(watch.presence()).toEqual({ away: false, watched: true });
});

it("reads only its own session: another user's locked session leaves this one present", async () => {
  const watch = await startedWith(consoleUsers(session(502, true), session(501, false)));
  expect(watch.presence()).toEqual({ away: false, watched: true });
});

// INF-13038: a screen saver's stop or a screen's wake that never arrived kept
// the computer away for good, so no card counted as seen and the music and
// the figures stayed paused while the person was there.
it("ends a screen saver whose stop never came at the unlock", async () => {
  const watch = await startedWith(consoleUsers(session(501, false)));
  post("com.apple.screensaver.didstart");
  monitor.emitter?.emit("lock-screen");
  expect(watch.presence()).toEqual({ away: true, watched: true });
  monitor.emitter?.emit("unlock-screen");
  expect(watch.presence()).toEqual({ away: false, watched: true });
});

it("ends a sleeping screen whose wake never came at the next touch, read from the system's idle time", async () => {
  vi.useFakeTimers();
  const watch = await startedWith(consoleUsers(session(501, false)));
  monitor.idleSeconds = 600;
  post("NSWorkspaceScreensDidSleepNotification");
  await vi.advanceTimersByTimeAsync(10_000);
  // A wake from sleep with nobody touching it, as a Mac checking mail in the dark.
  monitor.emitter?.emit("resume");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(watch.presence()).toEqual({ away: true, watched: true });
  monitor.idleSeconds = 0;
  await vi.advanceTimersByTimeAsync(2_000);
  expect(watch.presence()).toEqual({ away: false, watched: true });
});

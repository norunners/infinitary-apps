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

const monitor = vi.hoisted(() => ({ emitter: null as EventEmitter | null }));
const ioreg = vi.hoisted(() => ({
  answer: null as ((error: Error | null, out: string) => void) | null,
}));
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  const emitter = new EventEmitter();
  monitor.emitter = emitter;
  return {
    powerMonitor: Object.assign(emitter, {
      getSystemIdleState: () => "idle",
      getSystemIdleTime: () => 0,
    }),
    systemPreferences: { subscribeWorkspaceNotification: () => 0, subscribeNotification: () => 0 },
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
  vi.spyOn(process, "getuid").mockReturnValue(501);
  const { choosePresenceReading, presenceWatch } = await import("./presence");
  choosePresenceReading(false);
  const watch = presenceWatch();
  ioreg.answer?.(null, listing);
  return watch;
}

afterEach(() => {
  vi.restoreAllMocks();
});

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

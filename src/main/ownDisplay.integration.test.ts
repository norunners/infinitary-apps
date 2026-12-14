import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { connect, createServer, type Server } from "node:net";
import { join } from "node:path";
import { findOnPath } from "@core/userBin";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { type OwnDisplayStart, startOwnDisplay } from "./ownDisplay";

// /tmp is sticky: only a file's owner may remove it there, and the system refuses everyone else
// with EPERM. A test runs as one user, so these paths stand in for another user's files.
const othersFiles = vi.hoisted(() => new Set<string>());
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const rmSync = ((...args: Parameters<typeof fs.rmSync>) => {
    const path = String(args[0]);
    if (!othersFiles.has(path)) return fs.rmSync(...args);
    throw Object.assign(new Error(`EPERM: operation not permitted, rm '${path}'`), {
      code: "EPERM",
      syscall: "rm",
      path,
    });
  }) as typeof fs.rmSync;
  return { ...fs, default: { ...fs, rmSync }, rmSync };
});

// Intent: INF-8182 - on WSL 2 with WSLg, Windows' default, /tmp/.X11-unix is WSLg's own read-only
// mount, where Xvfb cannot make its socket file; the work mode's own display never started there,
// so a joined WSL computer never ran its work or reached its home.
// Intent: INF-8502 - Hyprland's Xwayland holds its display by a socket file and a lock alone, with
// no abstract socket; the work mode's Xvfb took that display's abstract name, deleted its socket
// file, and the person's X programs could no longer open their own display.
// Intent: INF-8200 - a work mode that ended without removing its lock, as one killed while it waits
// for Xvfb does, left that display number skipped until a restart; a lock whose process still runs is held.
// Intent: INF-12619 - where two users run work on one Linux computer, the lock one user's stopped work
// left in /tmp is theirs alone to remove; the other user's work failed to take it over and never started.

/** The key an X authority entry holds: its fourth length-prefixed field, after address, number and name. */
function keyIn(file: string): Buffer {
  const entry = readFileSync(file);
  const fields: Buffer[] = [];
  for (let at = 2; at < entry.length; at += 2 + entry.readUInt16BE(at)) {
    fields.push(entry.subarray(at + 2, at + 2 + entry.readUInt16BE(at)));
  }
  return fields[3] ?? Buffer.alloc(0);
}

/**
 * Opens an X connection to `display` through Linux's abstract socket, as Chromium's X library
 * tries first, and answers the server's first byte: 1 accepted, 0 refused.
 */
function xAnswer(display: string, key?: Buffer): Promise<number> {
  const name = key ? Buffer.from("MIT-MAGIC-COOKIE-1") : Buffer.alloc(0);
  const data = key ?? Buffer.alloc(0);
  const padded = (field: Buffer) =>
    Buffer.concat([field, Buffer.alloc((4 - (field.length % 4)) % 4)]);
  const setup = Buffer.alloc(12);
  setup.write("l", 0);
  setup.writeUInt16LE(11, 2);
  setup.writeUInt16LE(name.length, 6);
  setup.writeUInt16LE(data.length, 8);
  return new Promise((resolve, reject) => {
    const socket = connect({ path: `\0/tmp/.X11-unix/X${display.slice(1)}` });
    socket.once("error", reject);
    socket.once("close", () =>
      reject(new Error(`display ${display} closed the connection unanswered`)),
    );
    socket.once("data", (answer) => {
      resolve(answer[0] ?? -1);
      socket.destroy();
    });
    socket.write(Buffer.concat([setup, padded(name), padded(data)]));
  });
}

describe.runIf(process.platform === "linux")("the work mode's own display on Linux", () => {
  const xvfb = findOnPath("Xvfb", process.env);
  let started: OwnDisplayStart | null = null;
  const cleanups: (() => void)[] = [];
  afterEach(async () => {
    const display = started?.kind === "started" ? started.display : undefined;
    if (started?.kind === "started") started.stop();
    started = null;
    for (const cleanup of cleanups.splice(0)) cleanup();
    // The stop only asks Xvfb to end; the next test reads which displays are free.
    while (display && !(await bindable(`\0/tmp/.X11-unix/X${display.slice(1)}`))) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  });

  async function start(socketDir?: string) {
    expect(xvfb, "Xvfb on this Linux computer's search path").toBeDefined();
    const env: NodeJS.ProcessEnv = {};
    const dataDir = join(scratchDir("inf-own-display-"), "work");
    started = await startOwnDisplay({
      platform: "linux",
      env,
      chromiumPlatform: "x11",
      dataDir,
      xvfb,
      ...(socketDir ? { socketDir } : {}),
    });
    const display = started.kind === "started" ? started.display : "";
    expect(display).toMatch(/^:\d+$/);
    expect(env.DISPLAY).toBe(display);
    expect(env.XAUTHORITY).toBe(join(dataDir, "display.auth"));
    return { display, auth: env.XAUTHORITY ?? "" };
  }

  /** Starts the display with `socketDir` as Xvfb's socket folder, and reaches it as an X client would. */
  async function reachedOnAbstractSocketAlone(socketDir: string) {
    const { display, auth } = await start(socketDir);
    expect(existsSync(`/tmp/.X11-unix/X${display.slice(1)}`)).toBe(false);
    // The refused connection goes first. An X server resets when its last accepted client leaves,
    // and the reset drops every connection it has taken but not yet answered, so a connection
    // opened right after the accepted one closes can be cut off with no answer.
    expect(await xAnswer(display)).toBe(0);
    expect(await xAnswer(display, keyIn(auth))).toBe(1);
  }

  // Root writes any folder that is not on a read-only mount, which a test cannot make.
  it.skipIf(process.getuid?.() === 0)(
    "starts on the abstract socket alone where its socket folder is one this user may not write, as WSLg's read-only mount is",
    async () => {
      const dir = join(scratchDir("inf-x-socket-"), ".X11-unix");
      mkdirSync(dir);
      chmodSync(dir, 0o555);
      await reachedOnAbstractSocketAlone(dir);
    },
  );

  it("starts on the abstract socket alone where its socket folder is a link, as WSLg's was before its mount", async () => {
    const dir = join(scratchDir("inf-x-socket-"), ".X11-unix");
    mkdirSync(dir);
    symlinkSync(dir, `${dir}-link`);
    await reachedOnAbstractSocketAlone(`${dir}-link`);
  });

  it("keeps its socket file where the socket folder takes one", async () => {
    const { display } = await start();
    expect(existsSync(`/tmp/.X11-unix/X${display.slice(1)}`)).toBe(true);
  });

  it("leaves a display a session's X server holds by its socket file and lock alone, as Hyprland's Xwayland does", async () => {
    const session = await holdLowestFreeDisplay();
    cleanups.push(session.release);
    const { display } = await start();
    expect(display).not.toBe(`:${session.number}`);
    expect(lstatSync(session.socketFile).isSocket()).toBe(true);
    expect(await session.reachedThroughFile()).toBe(true);
  });

  // Intent: INF-8200 - where Xvfb was installed but would not start, the work said it needs Xvfb, and
  // only once its 10-second wait ran out: INF-8501's journal of a Ubuntu computer with no xkbcomp.
  it("says what an installed Xvfb that would not start said, as soon as it stops", async () => {
    expect(xvfb, "Xvfb on this Linux computer's search path").toBeDefined();
    // Xvfb itself, given a keymap folder that does not exist: it fails as it does with no xkbcomp.
    const dir = scratchDir("inf-own-display-");
    const failing = join(dir, "Xvfb");
    writeFileSync(failing, `#!/bin/sh\nexec '${xvfb}' "$@" -xkbdir '${dir}/nowhere'\n`, {
      mode: 0o755,
    });
    const env: NodeJS.ProcessEnv = {};
    const began = performance.now();
    started = await startOwnDisplay({
      platform: "linux",
      env,
      chromiumPlatform: "x11",
      dataDir: join(dir, "work"),
      xvfb: failing,
    });
    const took = performance.now() - began;
    expect(started).toEqual({
      kind: "xvfb-failed",
      ended: true,
      said: "Failed to activate virtual core keyboard: 2",
    });
    expect(env).toEqual({});
    // Well inside the 10 seconds a display may take: Xvfb stops in about a tenth of a second.
    expect(took).toBeLessThan(5_000);
  });

  it("takes over a display whose lock names a process that has ended", async () => {
    const number = await lowestFreeDisplay();
    const lock = `/tmp/.X${number}-lock`;
    const ended = spawnSync(process.execPath, ["-e", ""]).pid;
    writeFileSync(lock, `${String(ended).padStart(10)}\n`, { flag: "wx" });
    cleanups.push(() => rmSync(lock, { force: true }));
    const { display } = await start();
    expect(display).toBe(`:${number}`);
    expect(Number(readFileSync(lock, "utf8"))).toBe(process.pid);
  });

  it("skips a display whose lock names a process that has ended but is another user's to remove", async () => {
    const number = await lowestFreeDisplay();
    const lock = `/tmp/.X${number}-lock`;
    const ended = spawnSync(process.execPath, ["-e", ""]).pid;
    writeFileSync(lock, `${String(ended).padStart(10)}\n`, { flag: "wx" });
    othersFiles.add(lock);
    cleanups.push(() => {
      othersFiles.delete(lock);
      rmSync(lock, { force: true });
    });
    const { display } = await start();
    expect(display).not.toBe(`:${number}`);
    expect(Number(readFileSync(lock, "utf8"))).toBe(ended);
  });

  it("leaves a display whose lock names a process still running, with no socket file", async () => {
    const number = await lowestFreeDisplay();
    const lock = `/tmp/.X${number}-lock`;
    writeFileSync(lock, `${String(process.pid).padStart(10)}\n`, { flag: "wx" });
    cleanups.push(() => rmSync(lock, { force: true }));
    const { display } = await start();
    expect(display).not.toBe(`:${number}`);
  });
});

/** Whether a listener can bind `path`, which then lets it go. */
function bindable(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen({ path }, () => server.close(() => resolve(true)));
  });
}

/** The lowest display with no lock, no socket file and a free abstract name. */
async function lowestFreeDisplay(): Promise<number> {
  let number = 0;
  while (
    existsSync(`/tmp/.X${number}-lock`) ||
    existsSync(`/tmp/.X11-unix/X${number}`) ||
    !(await bindable(`\0/tmp/.X11-unix/X${number}`))
  ) {
    number += 1;
  }
  return number;
}

/**
 * Stands in for Hyprland's Xwayland on the lowest display nothing on this computer holds: a lock
 * naming this process in `/tmp/.X{N}-lock` and a listener on `/tmp/.X11-unix/X{N}`, the socket
 * file, with the abstract name of that display left free, as Hyprland makes them by default.
 */
async function holdLowestFreeDisplay() {
  mkdirSync("/tmp/.X11-unix", { recursive: true, mode: 0o1777 });
  const number = await lowestFreeDisplay();
  const lock = `/tmp/.X${number}-lock`;
  const socketFile = `/tmp/.X11-unix/X${number}`;
  writeFileSync(lock, `${String(process.pid).padStart(10)}\n`, { flag: "wx" });
  let reached = false;
  const server: Server = createServer((socket) => {
    reached = true;
    socket.destroy();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ path: socketFile }, resolve);
  });
  return {
    number,
    socketFile,
    /** Whether a client opening the socket file reaches this stand-in, not another server. */
    reachedThroughFile: () =>
      new Promise<boolean>((resolve, reject) => {
        const client = connect({ path: socketFile });
        client.once("error", reject);
        client.once("connect", () =>
          setTimeout(() => {
            client.destroy();
            resolve(reached);
          }, 200),
        );
      }),
    release: () => {
      server.close();
      rmSync(socketFile, { force: true });
      rmSync(lock, { force: true });
    },
  };
}

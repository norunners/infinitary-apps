import { type ChildProcess, type SpawnOptions, spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { startAppImageAfterExit } from "./appImageRestart";

// #697: the replaced file starts only after the installing process has ended,
// so it does not hand itself to the copy that is closing. Two states of the
// waited process cover that: already gone, and still running when the waiter
// starts. A wider order model is not what fails here.

describe("the replaced file starts only after the installing process has ended", () => {
  it("starts at once when the waited process is already gone", async () => {
    const dir = scratchDir("inf-appimage-restart-");
    const marker = join(dir, "started");
    const sleeper = spawn("/bin/sleep", ["30"]);
    const pid = requirePid(sleeper);
    sleeper.kill();
    await new Promise((resolve) => sleeper.once("exit", resolve));
    startAppImageAfterExit({
      target: "/bin/sh",
      args: ["-c", `kill -0 ${pid} 2>/dev/null && echo alive || echo dead > ${marker}`],
      env: { APPDIR: "/tmp/.mount_old", PATH: "/usr/bin:/bin" },
      pid,
    });
    await waitFor(marker);
    expect(readFileSync(marker, "utf8")).toBe("dead\n");
  });

  it("does not start while the waited process is still running", async () => {
    const dir = scratchDir("inf-appimage-restart-");
    const marker = join(dir, "started");
    const sleeper = spawn("/bin/sleep", ["30"]);
    const pid = requirePid(sleeper);
    startAppImageAfterExit({
      target: "/bin/sh",
      args: ["-c", `echo started > ${marker}`],
      env: { PATH: "/usr/bin:/bin" },
      pid,
    });
    await delay(200);
    expect(existsSync(marker)).toBe(false);
    sleeper.kill();
    await new Promise((resolve) => sleeper.once("exit", resolve));
    await waitFor(marker);
    expect(readFileSync(marker, "utf8")).toBe("started\n");
  });
});

// #697 review: the AppImage runtime keeps its mount until every copy of its
// keepalive pipe's read end is closed, and the app holds one it inherited.
// Node's spawn passes such a descriptor on, so the waiter must close it, or
// the old mount lives as long as the new copy.
describe("the replaced file starts without the closing copy's descriptors", () => {
  it("closes a descriptor the waiter inherited before it starts the file", async () => {
    const dir = scratchDir("inf-appimage-restart-");
    const marker = join(dir, "started");
    const held = openSync(join(dir, "held"), "w");
    const sleeper = spawn("/bin/sleep", ["30"]);
    const pid = requirePid(sleeper);
    sleeper.kill();
    await new Promise((resolve) => sleeper.once("exit", resolve));
    try {
      startAppImageAfterExit({
        target: "/bin/sh",
        args: ["-c", `{ [ -e /dev/fd/9 ] && echo open || echo closed; } > ${marker}`],
        env: { PATH: "/usr/bin:/bin" },
        pid,
        spawnImpl: ((command: string, args: string[], options: SpawnOptions) =>
          spawn(command, args, {
            ...options,
            stdio: [
              "ignore",
              "ignore",
              "ignore",
              "ignore",
              "ignore",
              "ignore",
              "ignore",
              "ignore",
              "ignore",
              held,
            ],
          })) as typeof spawn,
      });
      await waitFor(marker);
      expect(readFileSync(marker, "utf8")).toBe("closed\n");
    } finally {
      closeSync(held);
    }
  });
});

function requirePid(child: ChildProcess): number {
  if (child.pid === undefined) throw new Error("the sleeper did not start");
  return child.pid;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(path: string): Promise<void> {
  const deadline = Date.now() + 3000;
  while (!existsSync(path)) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${path}`);
    await delay(20);
  }
}

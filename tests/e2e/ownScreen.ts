import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { DISPOSABLE_DESKTOP } from "./windowMenu";

const PARK_POINTER = fileURLToPath(new URL("../../scripts/park-pointer.ts", import.meta.url));

/** The variables that put an app on its own screen, and that screen's one stop. */
export type OwnScreen = { env: { DISPLAY: string }; stop: () => Promise<void> };

const running = new Set<ChildProcess>();
let stopsWithWorker = false;

/**
 * Starts a virtual screen for one app on the disposable Linux CI desktop
 * (`DISPOSABLE_DESKTOP`), and nothing anywhere else.
 *
 * Every app a lane's workers launch there opens on the one Xvfb
 * `scripts/on-screen.sh` started, and an X server keeps one clipboard for all
 * its clients: a copy in one journey's app replaces what another journey's
 * app had just copied, so a journey that reads its own copy back can read the
 * other's. An app on a screen of its own owns that screen's clipboard alone.
 *
 * The screen is the shared one's twin: the size `SCREEN` names, `-noreset`,
 * and the pointer parked on its last pixel by `scripts/park-pointer.ts`, for
 * the reasons `scripts/on-screen.sh` gives. Xvfb picks a free display number
 * itself and writes it to `-displayfd`, so two workers starting screens at
 * once never take the same one.
 */
export async function startOwnScreen(): Promise<OwnScreen | undefined> {
  if (!DISPOSABLE_DESKTOP) return undefined;
  const size = process.env.SCREEN;
  const [width, height] = (size ?? "").split("x").map(Number);
  if (!size || !width || !height)
    throw new Error(
      `SCREEN names the virtual screen, such as 2560x1600x24 (scripts/on-screen.sh): ${size ?? ""}`,
    );
  const server = spawn(
    "Xvfb",
    ["-displayfd", "3", "-screen", "0", size, "-noreset", "-nolisten", "tcp"],
    { stdio: ["ignore", "ignore", "pipe", "pipe"] },
  );
  running.add(server);
  // A worker that ends without closing its app, such as one Playwright stops
  // at the run's time limit, still takes its screens with it. A killed worker
  // runs no handler, and its screen goes with the disposable machine.
  if (!stopsWithWorker) {
    stopsWithWorker = true;
    process.once("exit", () => {
      for (const each of running) each.kill("SIGKILL");
    });
  }
  const stop = async () => {
    running.delete(server);
    if (server.exitCode !== null || server.signalCode !== null) return;
    const exited = new Promise<void>((resolve) => server.once("exit", () => resolve()));
    server.kill("SIGTERM");
    await exited;
  };
  try {
    const display = `:${await displayNumber(server)}`;
    const park = spawnSync(
      process.execPath,
      [PARK_POINTER, String(width - 1), String(height - 1)],
      {
        env: { ...process.env, DISPLAY: display },
        encoding: "utf8",
      },
    );
    if (park.status !== 0)
      throw new Error(`The pointer did not park on ${display}: ${park.stderr || park.error}`);
    return { env: { DISPLAY: display }, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** The display number Xvfb writes to its -displayfd once it takes clients. */
function displayNumber(server: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    let written = "";
    let said = "";
    server.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      said += chunk;
    });
    (server.stdio[3] as Readable | null)?.setEncoding("utf8").on("data", (chunk: string) => {
      written += chunk;
      const line = /^(\d+)\n/.exec(written);
      if (line?.[1]) resolve(line[1]);
    });
    server.once("error", reject);
    server.once("exit", (code, signal) =>
      reject(new Error(`Xvfb ended (${signal ?? code}) before it took clients: ${said.trim()}`)),
    );
  });
}

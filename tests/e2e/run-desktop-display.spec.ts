import { type ChildProcess, spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Readable } from "node:stream";
import { expect, test } from "@playwright/test";
import { OWN_DISPLAY_SWITCH } from "../../src/core/helper/serviceLifecycle";
import { scratchDir } from "../helpers/scratchDirs";
import { seedMockModelCatalog } from "./accountFixtures";
import { endCommands, run, runEnv } from "./commandRun";
import { launchApp } from "./launch";
import { mockModelsJson } from "./mockModels";
import { SPAWN_PROMPT_MARKER, startMockProvider } from "./mockProvider";
import { promptInput } from "./prompt";
import {
  MOCK_BROWSER_REPORT_PREFIX,
  mockBrowserSaw,
  TASK_BROWSER_PROMPT_MARKER,
  taskBrowser,
} from "./scenarios/taskBrowser";
import { closeSite } from "./taskBrowser";

/**
 * Infinitary started by a command inside a Linux desktop session (#610;
 * docs/run.md, "A display of its own on Linux"): the Linux user service
 * starts `<app> --ozone-platform=x11 run` with the desktop's DISPLAY still
 * set, and the run then draws its hidden pages on a display of its own. Its
 * graphics must composite them on that same display. Chromium's GPU process,
 * left to itself, keeps the display the run started with and asks it for a
 * surface on a window number only the run's own display has; the X call
 * fails, and ANGLE's GLX surface reads the missing window's visual and
 * crashes the GPU process, three times, before Chromium turns graphics off.
 *
 * Data: a throwaway data folder and HOME (`runEnv`, tests/e2e/commandRun.ts),
 * the mock provider's crewmate opening a task's browser on a sign-up page
 * served here (`taskBrowser`), and, as the desktop, a fresh X server with no
 * other client, so the first client to reach it owns no window at the run
 * page's window number, as a desktop's X server owns none at a number another
 * server gave out. Chromium blocklists the software GL driver a virtual X
 * server has, and a desktop's real driver it accepts; `--ignore-gpu-blocklist`
 * stands in for that driver, so the run composites with GL as such a desktop's
 * does.
 */

test.afterEach(endCommands);

const SIGN_UP_PAGE = `<!doctype html><html><head><title>Sign up</title></head><body>
<p id="state">Not signed up yet</p><label>Name <input id="name"></label>
<button id="send" onclick="document.getElementById('out').textContent = 'Thanks, ' + document.getElementById('name').value">Send</button>
<p id="out"></p></body></html>`;

/** What Chromium's browser process logs each time its GPU process ends without being asked. */
const GPU_CRASHED = /GPU process exited unexpectedly/g;

/** The desktop's X server, on a display number it picks for itself, and its stop. */
async function startDesktop(): Promise<{ display: string; stop: () => Promise<void> }> {
  const server: ChildProcess = spawn("Xvfb", ["-displayfd", "3", "-nolisten", "tcp"], {
    stdio: ["ignore", "ignore", "pipe", "pipe"],
  });
  const stop = async () => {
    if (server.exitCode !== null || server.signalCode !== null) return;
    const exited = new Promise<void>((resolve) => server.once("exit", () => resolve()));
    server.kill("SIGTERM");
    await exited;
  };
  try {
    const number = await new Promise<string>((resolve, reject) => {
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
    return { display: `:${number}`, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

/**
 * #610's report and INF-12655's reproduction: "the graphics helper crashed
 * repeatedly while a task browser started", in a run the Linux user service
 * started with the desktop's DISPLAY. Promised result: the crewmate's task
 * browser opens, fills and photographs the page and reports what it said,
 * the run still runs, and its graphics never crashed.
 */
test("a run started inside a desktop session draws its task browser without its graphics crashing", async () => {
  test.skip(process.platform !== "linux", "only Linux runs draw on a display of their own");
  test.setTimeout(240_000);
  const desktop = await startDesktop();
  const site: Server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(SIGN_UP_PAGE);
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  const siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  const provider = await startMockProvider({ scenarios: [taskBrowser] });
  try {
    const userDataDir = scratchDir("infinitary-run-desktop-");
    seedMockModelCatalog(userDataDir, mockModelsJson(provider.port));
    const env = { ...(await runEnv(userDataDir)), DISPLAY: desktop.display };
    const ran = run(env, [], [OWN_DISPLAY_SWITCH, "--ignore-gpu-blocklist"]);
    await ran.started();

    const opened = await launchApp({ userDataDir });
    try {
      const { page } = opened;
      const title = `${TASK_BROWSER_PROMPT_MARKER}${siteUrl} as Sam`;
      const input = promptInput(page);
      await input.click();
      await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
      await input.press("Enter");
      await expect
        .poll(
          () =>
            page.evaluate(async (wanted) => {
              const row = (await window.infinitary.tasks.board()).tasks.find(
                (task) => task.title === wanted,
              );
              return row ? ((await window.infinitary.tasks.detail(row.id))?.outcome ?? "") : "";
            }, title),
          { timeout: 180_000 },
        )
        .toContain(
          `${MOCK_BROWSER_REPORT_PREFIX} ${mockBrowserSaw("Not signed up yet", "Thanks, Sam", "Not signed up yet")}`,
        );
    } finally {
      await opened.close();
    }
    expect(ran.child.exitCode, ran.error()).toBeNull();
    expect(ran.error().match(GPU_CRASHED) ?? [], ran.error()).toEqual([]);
  } finally {
    await provider.close();
    await closeSite(site);
    await desktop.stop();
  }
});

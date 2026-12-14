import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type BackgroundContext, launchctlAt, reloadInBackground } from "./background";

/**
 * The last step of an update that kept the home's copy first (docs/helper.md,
 * "Updated by its home"): a shell outside the agent's run takes the agent
 * away and loads its file again. launchd answers the bootout before the run
 * it ends has exited, and refuses a bootstrap of that label until it has
 * (`Bootstrap failed: 5: Input/output error`), which left a new Mac's work
 * with no agent loaded after the update its home sent (INF-13093). The
 * stand-in launchctl below is a program of the test's that plays launchd that
 * way, against a run of the test's that takes a second to exit after SIGTERM.
 */

// Integration budget (docs/test-cohorts.md): launchd's stand-in run takes a second to end,
// and the reload asks after it every half second.
vi.setConfig({ testTimeout: 10_000 });

const ends: (() => void)[] = [];

afterEach(() => {
  for (const end of ends.splice(0)) end();
});

/** A stand-in launchd holding one agent's run, which ends a second after its SIGTERM. */
function launchdHolding(label: string) {
  const dir = scratchDir("infinitary-reload-launchd-");
  const log = join(dir, "asked.log");
  const loaded = join(dir, "loaded");
  const pidFile = join(dir, "run.pid");
  const run = spawn("/bin/sh", ["-c", "trap 'sleep 1; exit 0' TERM; while :; do sleep 0.1; done"], {
    stdio: "ignore",
  });
  ends.push(() => run.kill("SIGKILL"));
  writeFileSync(pidFile, String(run.pid));
  const program = join(dir, "launchctl");
  writeFileSync(
    program,
    [
      "#!/bin/sh",
      `echo "$*" >> "${log}"`,
      `pid=$(cat "${pidFile}")`,
      'running() { kill -0 "$pid" 2>/dev/null; }',
      'case "$1" in',
      '  bootout) kill -TERM "$pid"; exit 0;;',
      "  print) running && exit 0; exit 113;;",
      '  bootstrap) if running; then echo "Bootstrap failed: 5: Input/output error" >&2; exit 5; fi',
      `    echo "$3" > "${loaded}"; exit 0;;`,
      "esac",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  const context: BackgroundContext = {
    flavor: "release",
    dataDir: join(dir, "work"),
    homeDir: dir,
    uid: 502,
    launchctl: launchctlAt(program),
  };
  const service = { label, file: join(dir, `${label}.plist`) };
  return {
    context,
    service,
    asked: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []),
    loaded: () => (existsSync(loaded) ? readFileSync(loaded, "utf8").trim() : null),
  };
}

describe("reading a Mac's agent anew at the end of an update", () => {
  it("loads the agent again once launchd let go of a run that was still ending at the bootout", async () => {
    const launchd = launchdHolding("com.example.work");
    const { service } = launchd;
    await reloadInBackground(launchd.context, service);

    await expect.poll(launchd.loaded, { timeout: 8_000 }).toBe(service.file);
    const asked = launchd.asked();
    const job = `gui/502/${service.label}`;
    const load = `bootstrap gui/502 ${service.file}`;
    // Refused while the run still ended, asked again only once launchd no longer held its label.
    const waits = asked.slice(2, -1);
    expect([asked[0], asked[1], asked.at(-1)]).toEqual([`bootout ${job}`, load, load]);
    expect(waits.length).toBeGreaterThan(1);
    expect(waits.every((ask) => ask === `print ${job}`)).toBe(true);
  });
});

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { thisDeviceSystem } from "../../src/core/platform";
import { buildDownloadUrl, buildUpdateTarget } from "../../src/core/update/updateChannels";
import * as m from "../../src/shared/i18n/messages.generated";
import {
  ALLOW_UPDATES,
  ALLOW_UPDATES_LINE,
  ROOT_UPDATER,
} from "../../src/shared/passwordFreeUpdates";
import { UPDATE_NOTICES } from "../../src/shared/updateWords";
import { scratchDir } from "../helpers/scratchDirs";
import { leaveSettings } from "./handoverCards";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { heroShot, regionShot } from "./pictures";
import { pressKey, runFromSearch } from "./windowKeys";

const OFFERED = "0.8.14-alpha.106";
const INSTALLED = "0.8.9-alpha.42";

function debBuild(version: string) {
  const release = buildUpdateTarget({
    version,
    assetName: `Infinitary-${version}-universal.zip`,
    sha256: "5".repeat(64),
    sourceCommit: "7".repeat(40),
  });
  const chip = thisDeviceSystem("linux").chip ?? process.arch;
  return {
    version,
    releaseUrl: release.releaseUrl,
    sourceCommit: release.sourceCommit,
    systems: {
      linux: {
        [chip]: {
          deb: {
            url: buildDownloadUrl(version, `infinitary-${version}-linux-amd64.deb`),
            sha256: "b".repeat(64),
          },
        },
      },
    },
  };
}

/**
 * Stand-in `sudo` and `pkexec` in one folder (INFINITARY_UPDATE_ROOT_COMMANDS):
 * `pkexec … on` writes the rule as the package's command does, `sudo -n … off`
 * removes it, `sudo -n -k <updater> check` answers whether it stands, and
 * the updater installs the version it is given. Every call is logged.
 */
function rootCommands() {
  const dir = scratchDir("fm-password-free-root-");
  const rule = join(dir, "rule");
  const log = join(dir, "calls.log");
  const script = (body: string) =>
    `#!/bin/sh\nprintf '%s\\n' "$(basename "$0") $*" >> '${log}'\n${body}\n`;
  writeFileSync(
    join(dir, "sudo"),
    script(`case "$*" in
  "-n -k ${ROOT_UPDATER} check") [ -e '${rule}' ] ;;
  "-n ${ALLOW_UPDATES} off") rm -f '${rule}' ;;
  "-n ${ROOT_UPDATER} "*) [ -e '${rule}' ] && echo "infinitary:installed=$4" ;;
  *) exit 1 ;;
esac`),
    { mode: 0o755 },
  );
  writeFileSync(join(dir, "pkexec"), script(`[ "$*" = "${ALLOW_UPDATES} on" ] && : > '${rule}'`), {
    mode: 0o755,
  });
  return {
    dir,
    allowAtTheComputer: () => writeFileSync(rule, ""),
    allowed: () => existsSync(rule),
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []),
  };
}

// INF-12012 (INF-12006's approved allowed-once route, part C): a deb copy
// offers the one yes beside Install's password and as one line to run at the
// computer; once given, Settings says so with Turn off, and a far window's
// row offers Update from here instead of the line.
test("a deb copy's updates with no password: the yes, Turn off, and a far window's row", async () => {
  test.skip(process.platform !== "linux", "a deb copy is a Linux installation");
  test.setTimeout(240_000);
  const server = createServer((request, response) => {
    if (request.url === "/builds") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ schemaVersion: 1, channels: { alpha: debBuild(OFFERED) } }));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const root = rootCommands();
  const env = {
    INFINITARY_SIMULATE_UPDATE: "0",
    INFINITARY_UPDATE_TARGETS_URL: `${base}/targets`,
    INFINITARY_UPDATE_RELEASES_URL: `${base}/releases`,
    INFINITARY_UPDATE_BUILDS_URL: `${base}/builds`,
    INFINITARY_UPDATE_CURRENT_VERSION: INSTALLED,
    INFINITARY_UPDATE_LINUX_PACKAGE: "deb",
    INFINITARY_UPDATE_ROOT_COMMANDS: root.dir,
  };
  const opened: LaunchedApp[] = [];
  try {
    const home = await launchApp({
      userDataDir: scratchDir("fm-password-free-home-"),
      env: { ...env, INFINITARY_DEVICE_NAME: "Ubuntu server" },
    });
    opened.push(home);
    await resizeWindow(home.app, home.page, { width: 1280, height: 800 });
    await runFromSearch(home.app, home.page, "updates.check");
    const version = home.page.locator('[data-setting="version"]');
    await expect(version.locator("[data-update-line]")).toContainText(
      UPDATE_NOTICES.available(OFFERED),
    );
    // Install asks for the password: the tick beside it, and the one line with Copy.
    const off = version.locator('[data-password-free="off"]');
    await expect(off.locator("[data-password-free-allow]")).not.toBeChecked();
    await expect(off.locator("[data-password-free-line] code")).toHaveText(ALLOW_UPDATES_LINE);
    await pressKey(off.locator("[data-password-free-allow]"), "Space");
    await expect(off.locator("[data-password-free-allow]")).toBeChecked();
    await regionShot(version, test.info().outputPath("evidence/version-row-ask.png"));
    // The release note's pair (docs/testing.md, "A hero picture"), kept with the run's evidence.
    await heroShot(home.app, home.page, {
      region: version,
      name: "linux-updates-no-password",
      dir: test.info().outputPath("evidence"),
    });

    const invite = await home.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "mac" }),
    );
    const view = await launchApp({ env: { INFINITARY_DEVICE_NAME: "Windows laptop" } });
    opened.push(view);
    await resizeWindow(view.app, view.page, { width: 1280, height: 800 });
    await view.page.evaluate((link) => {
      void window.infinitary.devices.join(link);
    }, invite.link);
    await expect(view.page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
    );
    await runFromSearch(view.app, view.page, "updates.home");
    const row = view.page.locator('[data-home-update="elsewhere"]');
    await expect(row.locator("[data-password-free-line] code")).toHaveText(ALLOW_UPDATES_LINE);
    await regionShot(row, test.info().outputPath("evidence/home-update-row-line.png"));

    // The line run at that computer: a pressed check reads the rule again.
    root.allowAtTheComputer();
    await runFromSearch(home.app, home.page, "updates.check");
    const on = version.locator('[data-password-free="on"]');
    await expect(on).toContainText(m.updatePasswordFreeOn());
    await expect(version.locator('[data-password-free="off"]')).toHaveCount(0);
    // Settings was already open, so nothing else waits out the search's blurred
    // backdrop, which outlives its dialog through the closing fade.
    await expect(home.page.locator("[data-command-search-backdrop]")).toHaveCount(0);
    await regionShot(version, test.info().outputPath("evidence/version-row-on.png"));

    // The far window's row, read again as Settings opens, now offers Update from here, with no line.
    await leaveSettings(view.page);
    await runFromSearch(view.app, view.page, "updates.home");
    const offered = view.page.locator('[data-home-update="offered"]');
    await expect(offered).toBeVisible();
    await expect(offered.locator("[data-password-free-line]")).toHaveCount(0);
    await regionShot(offered, test.info().outputPath("evidence/home-update-row-offered.png"));

    // Turn off takes the rule back with no password, and the tick returns.
    await on.getByRole("button", { name: m.updatePasswordFreeTurnOff() }).click();
    await expect(version.locator('[data-password-free="off"]')).toBeVisible();
    expect(root.allowed()).toBe(false);
    expect(root.calls()).toContain(`sudo -n ${ALLOW_UPDATES} off`);
    // Nothing ran the updater or asked for a password on its own.
    expect(root.calls().filter((call) => call !== `sudo -n -k ${ROOT_UPDATER} check`)).toEqual([
      `sudo -n ${ALLOW_UPDATES} off`,
    ]);
  } finally {
    for (const app of opened.reverse()) await app.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

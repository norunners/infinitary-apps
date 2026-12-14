import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { BackgroundContext } from "./background";
import { canKeepPackageCopy } from "./packageCopy";
import { keptCopyRefusedPath } from "./updateTrial";

/**
 * A Linux package computer whose `systemd-run` answers as it does for a
 * user: the system's manager refuses that user a transient unit, a unit
 * without `--wait` is answered once it started, and with it the unit's own
 * exit is the answer. Where `userNamespaces` is false, a unit runs its
 * command with an `unshare` that fails as Ubuntu 24.04 fails it for a program
 * with no AppArmor profile of its own; where `startsCopy` is set, the unit
 * ends as one that passed every probe does, since a test host may have no
 * FUSE device.
 */
function packageComputer(unit: { userNamespaces: false } | { startsCopy: true }) {
  const sys = scratchDir("infinitary-package-systemd-");
  const systemctl = join(sys, "systemctl");
  writeFileSync(systemctl, "#!/bin/sh\n", { mode: 0o700 });
  const asked = join(sys, "units");
  const unitPath = join(sys, "unit-path");
  mkdirSync(unitPath);
  writeFileSync(
    join(unitPath, "unshare"),
    "#!/bin/sh\necho 'unshare: write failed /proc/self/uid_map: Operation not permitted' >&2\nexit 1\n",
    { mode: 0o700 },
  );
  const run = "userNamespaces" in unit ? `PATH='${unitPath}':"$PATH" "$@"` : "exit 0";
  writeFileSync(
    join(sys, "systemd-run"),
    [
      "#!/bin/sh",
      `printf 'unit\\n' >> '${asked}'`,
      "user=; wait=",
      'while [ "$1" != -- ]; do case "$1" in --user) user=1 ;; --wait) wait=1 ;; esac; shift; done',
      "shift",
      'if [ -z "$user" ]; then echo "Failed to start transient service unit: Access denied" >&2; exit 1; fi',
      'if [ -z "$wait" ]; then exit 0; fi',
      run,
      "",
    ].join("\n"),
    { mode: 0o700 },
  );
  const context: BackgroundContext = {
    flavor: "release",
    dataDir: scratchDir("infinitary-package-work-"),
    uid: 1000,
    homeDir: sys,
    configHome: sys,
    runtime: () => "systemd",
    systemctl: Object.assign(
      async (args: readonly string[]) => ({
        ok: true,
        output: args.includes("show") ? "active" : "",
      }),
      { program: systemctl },
    ),
  };
  const units = () => {
    try {
      return readFileSync(asked, "utf8").split("\n").filter(Boolean).length;
    } catch {
      return 0;
    }
  };
  return { context, units };
}

const service = { label: "infinitary-work.service", file: "/nonexistent/infinitary-work.service" };

// #1056: on Ubuntu 24.04 the package's own process may make a user namespace
// under the package's AppArmor profile, while a unit of the user's systemd,
// where the kept copy starts, may not; the home then sent an AppImage that
// could never start. The check answers as such a unit, and says why.
it("keeps no copy where a unit of the user's systemd cannot make a user namespace", async () => {
  const { context, units } = packageComputer({ userNamespaces: false });
  const said: string[] = [];
  expect(await canKeepPackageCopy(context, service, (line) => said.push(line))).toBe(false);
  expect(units()).toBe(1);
  expect(said).toEqual([
    "keeps no copy of Infinitary of its own: a unit of the user's systemd cannot make a user namespace (unshare -Ur true), so the copy could not start its sandbox",
  ]);
});

it("keeps no copy again on a computer whose kept copy lost its sandbox there", async () => {
  const { context, units } = packageComputer({ startsCopy: true });
  const said: string[] = [];
  expect(await canKeepPackageCopy(context, service, (line) => said.push(line))).toBe(true);
  expect(units()).toBe(1);

  const note = keptCopyRefusedPath(context.dataDir);
  mkdirSync(dirname(note), { recursive: true });
  writeFileSync(note, "");
  expect(await canKeepPackageCopy(context, service, (line) => said.push(line))).toBe(false);
  expect(units()).toBe(1);
  expect(said).toEqual([
    "can keep a copy of Infinitary of its own: a unit of the user's systemd can make a user namespace and FUSE 2 can mount an AppImage",
    "keeps no copy of Infinitary of its own: a copy kept here before could not start its sandbox",
  ]);
});

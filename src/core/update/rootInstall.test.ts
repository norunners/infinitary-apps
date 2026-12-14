import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import { rootInstallScript } from "./rootInstall";

// #708, reproduced on openSUSE Tumbleweed, Leap 15.6 and Leap 16.0: an rpm
// update on a system with no dnf fell back to `rpm -U`, which fetches
// nothing the package needs. Where zypper is, the root install hands the
// checked copy to zypper, allowing the published package's missing
// signature; rpm itself stays the last resort.

/**
 * Runs the home's own update install of an rpm with a search path holding
 * only the system tools the script needs and stand-ins for the installers
 * named in `installers`, each recording its arguments and exiting with its
 * given code.
 */
function installRpm(installers: Partial<Record<"dnf" | "zypper" | "rpm", number>>) {
  const at = scratchDir("infinitary-root-rpm-");
  const bin = join(at, "bin");
  mkdirSync(bin);
  for (const tool of ["cp", "chmod", "rm", "mktemp", "cat"]) {
    symlinkSync(
      execFileSync("/bin/sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).trim(),
      join(bin, tool),
    );
  }
  const stand = (name: string, lines: string[]) =>
    writeFileSync(join(bin, name), ["#!/bin/sh", ...lines, ""].join("\n"), { mode: 0o755 });
  // The script checks its copy with GNU's `sha256sum -c --status` on standard input; a Mac's
  // sha256sum takes no --status, so there shasum stands in.
  stand("sha256sum", [
    process.platform === "darwin"
      ? "exec /usr/bin/shasum -a 256 -c -s"
      : `exec ${execFileSync("/bin/sh", ["-c", "command -v sha256sum"], { encoding: "utf8" }).trim()} "$@"`,
  ]);
  for (const [name, code] of Object.entries(installers)) {
    stand(name, [
      `printf '%s\\n' "$@" > ${join(at, `${name}-args`)}`,
      'for arg in "$@"; do pkg="$arg"; done',
      `cp "$pkg" ${join(at, `${name}-installed.rpm`)}`,
      `exit ${code}`,
    ]);
  }
  const src = join(at, "infinitary-0.8.16-linux-x86_64.rpm");
  writeFileSync(src, "the published rpm's bytes");
  const sum = createHash("sha256").update(readFileSync(src)).digest("hex");
  const ran = spawnSync(
    "/bin/sh",
    ["-c", rootInstallScript({ work: false }), "infinitary-update", src, sum, "rpm"],
    { env: { ...hostEnv(), PATH: bin }, encoding: "utf8" },
  );
  const args = (name: string) => {
    const file = join(at, `${name}-args`);
    return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : null;
  };
  return { at, ran, args, src };
}

describe("the root install of an rpm", () => {
  it("hands the checked copy to zypper where there is no dnf, allowing its missing signature", () => {
    const { at, ran, args, src } = installRpm({ zypper: 0, rpm: 0 });
    expect(ran.status, ran.stderr).toBe(0);
    const zypper = args("zypper");
    expect(zypper?.slice(0, -1)).toEqual([
      "--non-interactive",
      "install",
      "--oldpackage",
      "--allow-unsigned-rpm",
    ]);
    expect(zypper?.at(-1)).toMatch(/\/infinitary\.rpm$/);
    expect(readFileSync(join(at, "zypper-installed.rpm"))).toEqual(readFileSync(src));
    expect(args("rpm")).toBeNull();
  });

  it("prefers dnf where both are present", () => {
    const { ran, args } = installRpm({ dnf: 0, zypper: 0, rpm: 0 });
    expect(ran.status, ran.stderr).toBe(0);
    expect(args("dnf")?.slice(0, 2)).toEqual(["install", "-y"]);
    expect(args("zypper")).toBeNull();
  });

  it("falls back to rpm itself only where neither installer is present", () => {
    const { ran, args } = installRpm({ rpm: 0 });
    expect(ran.status, ran.stderr).toBe(0);
    expect(args("rpm")?.slice(0, 2)).toEqual(["-U", "--oldpackage"]);
  });

  // zypper's documented exit codes: 102 a reboot is needed, 103 zypper
  // updated itself, 106 a repository was skipped; each after installing.
  // 4 is a dependency it could not resolve, which installs nothing.
  it("counts zypper's installed-with-a-note exits as installed and passes on its failures", () => {
    for (const code of [102, 103, 106]) {
      const { ran } = installRpm({ zypper: code });
      expect(ran.status, `zypper ${code}`).toBe(0);
    }
    for (const code of [1, 4, 104, 107]) {
      const { ran, args } = installRpm({ zypper: code, rpm: 0 });
      expect(ran.status, `zypper ${code}`).toBe(code);
      expect(args("rpm"), `zypper ${code}`).toBeNull();
    }
  });
});

import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  createLinuxInstaller,
  type LinuxInstallPlan,
  linuxUpdateCommand,
  readLinuxInstallation,
} from "./linuxInstall";

// INF-2245 (INF-2223's approved stop-and-resume update): an in-app Linux
// update saves the crew's work once its download is checked and before it
// replaces anything; when that save does not finish, nothing is replaced.

const NEW_BUILD = "the new build's bytes";

function installer(spawnImpl = vi.fn()) {
  const root = scratchDir("inf-linux-install-");
  const dataRoot = join(root, "data");
  const appFolder = join(root, "apps");
  mkdirSync(dataRoot, { recursive: true });
  mkdirSync(appFolder, { recursive: true });
  const target = join(appFolder, "Infinitary.AppImage");
  writeFileSync(target, "the old build's bytes");
  const relaunch = vi.fn();
  const install = createLinuxInstaller({
    dataRoot,
    fetchImpl: vi.fn(async () => new Response(NEW_BUILD)),
    env: () => ({}),
    relaunch,
    spawnImpl: spawnImpl as never,
  });
  const plan = (kind: LinuxInstallPlan["package"]): LinuxInstallPlan => ({
    package: kind,
    version: "0.6.3",
    channel: "stable",
    download: {
      url: `https://example.invalid/Infinitary-0.6.3.${kind}`,
      sha256: createHash("sha256").update(NEW_BUILD).digest("hex"),
    },
    ...(kind === "appimage" ? { appImage: target } : {}),
  });
  return { install, plan, target, appFolder, dataRoot, relaunch, spawnImpl };
}

describe("the in-app Linux update saves the crew's work before replacing the copy", () => {
  it("replaces the AppImage only after the save, then starts the new build", async () => {
    const f = installer();
    const beforeReplace = vi.fn(async () => {
      // The download is checked and waits beside the old build, untouched.
      expect(readFileSync(f.target, "utf8")).toBe("the old build's bytes");
      expect(readdirSync(f.appFolder)).toHaveLength(2);
    });
    await f.install(f.plan("appimage"), beforeReplace);
    expect(beforeReplace).toHaveBeenCalledTimes(1);
    expect(readFileSync(f.target, "utf8")).toBe(NEW_BUILD);
    expect(f.relaunch).toHaveBeenCalledWith(f.target);
  });

  it("leaves the AppImage and starts nothing when the save does not finish", async () => {
    const f = installer();
    await expect(
      f.install(f.plan("appimage"), async () => {
        throw new Error("Update later");
      }),
    ).rejects.toThrow("Update later");
    expect(readFileSync(f.target, "utf8")).toBe("the old build's bytes");
    expect(readdirSync(f.appFolder)).toEqual(["Infinitary.AppImage"]);
    expect(f.relaunch).not.toHaveBeenCalled();
  });

  it("never asks for the system password for a package when the save does not finish", async () => {
    const f = installer();
    await expect(
      f.install(f.plan("deb"), async () => {
        throw new Error("Update later");
      }),
    ).rejects.toThrow("Update later");
    expect(f.spawnImpl).not.toHaveBeenCalled();
    expect(existsSync(join(f.dataRoot, "updates"))).toBe(false);
    expect(f.relaunch).not.toHaveBeenCalled();
  });
});

// #708: on openSUSE the update notice named only the last line the installer
// printed, and its command by hand named dnf, which openSUSE lacks.
describe("an rpm update on openSUSE", () => {
  const download = {
    url: "https://downloads.example.invalid/releases/v0.8.16/infinitary-0.8.16-linux-x86_64.rpm",
    sha256: "c47d229b063a344e5846348d7e9c920c60a224f5c18c865dc350eb1f50015d6b",
  };

  function pathWith(...programs: string[]) {
    const bin = scratchDir("inf-linux-path-");
    for (const program of programs) {
      writeFileSync(join(bin, program), "#!/bin/sh\n", { mode: 0o755 });
    }
    return { PATH: bin };
  }

  const read = (env: NodeJS.ProcessEnv) =>
    readLinuxInstallation({
      chip: "x64",
      resourcesDir: "/opt/infinitary/resources",
      execPath: "/opt/infinitary/infinitary",
      env,
      override: "rpm",
    });

  it("names zypper, allowing the package's missing signature, where the system has zypper and no dnf", () => {
    const installation = read(pathWith("zypper", "rpm"));
    expect(installation.rpmInstaller).toBe("zypper");
    expect(linuxUpdateCommand(installation, download)).toBe(
      `cd "$(mktemp -d)" && curl -fLO ${download.url} && printf '%s  %s\\n' ${download.sha256} ./infinitary-0.8.16-linux-x86_64.rpm | sha256sum -c && sudo zypper install -y --allow-unsigned-rpm ./infinitary-0.8.16-linux-x86_64.rpm`,
    );
  });

  it("keeps dnf where the system has it, as the root install does", () => {
    const both = read(pathWith("dnf", "zypper"));
    expect(both.rpmInstaller).toBe("dnf");
    expect(linuxUpdateCommand(both, download)).toMatch(
      /&& sudo dnf install -y \.\/infinitary-0\.8\.16-linux-x86_64\.rpm$/,
    );
    expect(linuxUpdateCommand(read(pathWith("rpm")), download)).toMatch(/&& sudo dnf install -y /);
  });

  it("looks for no installer for a deb", () => {
    expect(
      readLinuxInstallation({
        chip: "x64",
        resourcesDir: "/opt/infinitary/resources",
        execPath: "/opt/infinitary/infinitary",
        env: pathWith("zypper"),
        override: "deb",
      }),
    ).toEqual({ chip: "x64", package: "deb" });
  });

  // What the installers printed in disposable openSUSE Tumbleweed containers.
  const RPM_REFUSED = [
    "error: Failed dependencies:",
    "\t(libXtst or libXtst6) is needed by infinitary-0.8.15-1.x86_64",
    "\talsa-lib is needed by infinitary-0.8.15-1.x86_64",
    "\tat-spi2-core is needed by infinitary-0.8.15-1.x86_64",
    "\tgit is needed by infinitary-0.8.15-1.x86_64",
    "\tgtk3 is needed by infinitary-0.8.15-1.x86_64",
    "\tlibXScrnSaver is needed by infinitary-0.8.15-1.x86_64",
    "\tlibnotify is needed by infinitary-0.8.15-1.x86_64",
    "\tlibsecret is needed by infinitary-0.8.15-1.x86_64",
    "\tmesa-libgbm is needed by infinitary-0.8.15-1.x86_64",
    "\tnss is needed by infinitary-0.8.15-1.x86_64",
    "\tpolkit is needed by infinitary-0.8.15-1.x86_64",
    "\txdg-utils is needed by infinitary-0.8.15-1.x86_64",
    "\txorg-x11-server-Xvfb is needed by infinitary-0.8.15-1.x86_64",
    "",
  ].join("\n");
  const ZYPPER_REFUSED = [
    "'/tmp/infinitary-install-f97Cjc/infinitary.rpm' looks like an RPM file. Will try to use it.",
    "Loading repository data...",
    "Reading installed packages...",
    "Resolving package dependencies...",
    "",
    "Problem: 1: Detailed information: ",
    "- nothing provides 'mesa-libgbm' needed by the to be installed infinitary-3.0-1.noarch",
    "- conflicting requests",
    " Solution 1: do not install infinitary-3.0-1.noarch",
    " Solution 2: break infinitary-3.0-1.noarch by ignoring some of its dependencies",
    "",
    "Choose from above solutions by number or cancel [1/2/c/d/?] (c): c",
    "",
  ].join("\n");

  function stoppedInstaller(stdout: string, stderr: string, code: number) {
    return vi.fn(() => {
      const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(),
        stderr: new PassThrough(),
      });
      setImmediate(() => {
        child.stdout.end(stdout);
        child.stderr.end(stderr);
        child.stdout.once("end", () => setImmediate(() => child.emit("close", code)));
        child.stdout.resume();
        child.stderr.resume();
      });
      return child;
    });
  }

  async function problemOf(stdout: string, stderr: string, code: number) {
    const { install, plan } = installer(stoppedInstaller(stdout, stderr, code));
    return install(plan("rpm")).then(
      () => "installed",
      (caught: Error) => caught.message,
    );
  }

  it("names every requirement rpm could not meet, not only its last line", async () => {
    expect(await problemOf("", RPM_REFUSED, 2)).toBe(
      "The system's installer stopped, so nothing changed. It could not install what this version needs: (libXtst or libXtst6), alsa-lib, at-spi2-core, git, gtk3, libXScrnSaver, libnotify, libsecret, mesa-libgbm, nss, polkit, xdg-utils and xorg-x11-server-Xvfb.",
    );
  });

  it("names the requirement zypper could not meet, which it prints on its output", async () => {
    expect(await problemOf(ZYPPER_REFUSED, "", 4)).toBe(
      "The system's installer stopped, so nothing changed. It could not install what this version needs: mesa-libgbm.",
    );
  });

  it("names the requirement dnf could not meet, where its last line suggests a flag", async () => {
    // What dnf5 printed in a disposable Fedora 45 container.
    const DNF_REFUSED = [
      "Updating and loading repositories:",
      "Repositories loaded.",
      "Failed to resolve the transaction:",
      "Problem: conflicting requests",
      "  - nothing provides no-such-package-a needed by infinitary-3.0-1.noarch from @commandline",
      "You can try to add to command line:",
      "  --skip-broken to skip uninstallable packages",
      "",
    ].join("\n");
    expect(await problemOf("", DNF_REFUSED, 1)).toBe(
      "The system's installer stopped, so nothing changed. It could not install what this version needs: no-such-package-a.",
    );
  });

  it("still quotes the last line of any other refusal", async () => {
    expect(
      await problemOf("", "E: Sub-process /usr/bin/dpkg returned an error code (1)\n", 100),
    ).toBe(
      "The system's installer stopped, so nothing changed. It said: E: Sub-process /usr/bin/dpkg returned an error code (1)",
    );
  });
});

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { chmod, mkdir, rename, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { cutTextEnd } from "@shared/textCut";
import type { UpdateChannel } from "@shared/update";
import { onSearchPath } from "../userBin";
import { type BuildDownload, isLinuxPackage, type LinuxPackage } from "./releaseBuilds";
import { ROOT_INSTALL_MISMATCH, rootInstallScript } from "./rootInstall";
import type { RootUpdater } from "./rootUpdater";
import { downloadChecked, rememberUpdateChannel, UpdateInstallProblem } from "./updateDownload";

/**
 * How an installed Linux app updates itself (docs/alpha.md "Updates on
 * Linux"). The one update reader (`updateChecker.ts`) offers its channel's
 * build for this computer's chip and package; this module names which
 * package this installation is, and installs an offered build: a deb or an
 * rpm through the system's installer after the system asks for the
 * person's password, an AppImage in place with no password. An Arch or
 * NixOS installation updates through its own package manager, so the
 * notice names the command instead and nothing here runs for it.
 */

/**
 * The file each package carries in the app's resources folder naming what
 * it is: electron-builder.linux.yml adds it to the deb and the rpm, and the
 * Arch recipe and the Nix package write their own. An AppImage is told by
 * its runtime instead (`APPIMAGE`).
 */
export const PACKAGE_TYPE_FILE = "package-type";

/** The program that installs an rpm here, in the order the root install tries them (`rootInstallScript`). */
export type RpmInstaller = "dnf" | "zypper";

/** This installation, as the update reader keys the builds file. */
export type LinuxInstallation = {
  /** `x64` or `arm64`: the builds file's chip. */
  chip: string;
  /** Which package installed the app; null when it is none Firstmate knows. */
  package: LinuxPackage | null;
  appImage?: string;
  /** For an rpm, the installer on the search path: zypper on openSUSE, which has no dnf. */
  rpmInstaller?: RpmInstaller;
};

/** dnf where it is, else zypper where it is, as the root install chooses. */
export function readRpmInstaller(env: NodeJS.ProcessEnv): RpmInstaller | undefined {
  return (["dnf", "zypper"] as const).find((name) => onSearchPath(name, env, "linux"));
}

function withInstaller(installation: LinuxInstallation, env: NodeJS.ProcessEnv): LinuxInstallation {
  if (installation.package !== "rpm") return installation;
  const rpmInstaller = readRpmInstaller(env);
  return rpmInstaller ? { ...installation, rpmInstaller } : installation;
}

/**
 * Which Linux package this app was installed from. The AppImage runtime
 * sets `APPIMAGE` to the file and `APPDIR` to where it mounted it, which
 * the running program lives under; a package names itself in its resources
 * folder. A development run names nothing unless `override` stands in for
 * a package (only an unpackaged run passes one).
 */
export function readLinuxInstallation(options: {
  chip: string;
  resourcesDir: string;
  execPath: string;
  env: NodeJS.ProcessEnv;
  override?: string | undefined;
}): LinuxInstallation {
  const { chip, env } = options;
  const appImage = env.APPIMAGE?.trim();
  const runsFromAppImage =
    !!appImage &&
    isAbsolute(appImage) &&
    isFile(appImage) &&
    (options.override === "appimage" ||
      (!!env.APPDIR && options.execPath.startsWith(`${env.APPDIR.replace(/\/+$/, "")}/`)));
  if (options.override !== undefined) {
    const named = options.override.trim();
    if (named === "appimage") {
      return runsFromAppImage ? { chip, package: "appimage", appImage } : { chip, package: null };
    }
    return withInstaller({ chip, package: isLinuxPackage(named) ? named : null }, env);
  }
  if (runsFromAppImage) return { chip, package: "appimage", appImage };
  try {
    const named = readFileSync(join(options.resourcesDir, PACKAGE_TYPE_FILE), "utf8").trim();
    return withInstaller(
      { chip, package: isLinuxPackage(named) && named !== "appimage" ? named : null },
      env,
    );
  } catch {
    return { chip, package: null };
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Quotes one word for a POSIX shell. */
export function shellWord(word: string): string {
  return /^[A-Za-z0-9_./:=@%+-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
}

/**
 * The selectable command that installs an offered build by hand: what an
 * Arch or NixOS notice shows, and what a deb, rpm or AppImage notice shows
 * when installing from the app could not finish. Every command checks the
 * build's published checksum before anything installs it. An rpm names
 * zypper where this system has it and no dnf; the published rpm carries no
 * signature, which zypper refuses from a local file unless told.
 */
export function linuxUpdateCommand(
  installation: LinuxInstallation,
  download: BuildDownload,
): string | null {
  const url = shellWord(download.url);
  const name = shellWord(basename(new URL(download.url).pathname));
  const check = (file: string) => `printf '%s  %s\\n' ${download.sha256} ${file} | sha256sum -c`;
  switch (installation.package) {
    case "deb":
      return `cd "$(mktemp -d)" && curl -fLO ${url} && ${check(`./${name}`)} && sudo apt-get install -y ./${name}`;
    case "rpm":
      return installation.rpmInstaller === "zypper"
        ? // i18n-exempt: a shell command a person runs, the same in every language
          `cd "$(mktemp -d)" && curl -fLO ${url} && ${check(`./${name}`)} && sudo zypper install -y --allow-unsigned-rpm ./${name}`
        : `cd "$(mktemp -d)" && curl -fLO ${url} && ${check(`./${name}`)} && sudo dnf install -y ./${name}`;
    case "appimage": {
      if (!installation.appImage) return null;
      const next = shellWord(`${installation.appImage}.new`);
      return `curl -fL -o ${next} ${url} && ${check(next)} && chmod +x ${next} && mv ${next} ${shellWord(installation.appImage)}`;
    }
    case "arch":
      return `cd "$(mktemp -d)" && curl -fL -o PKGBUILD ${url} && ${check("PKGBUILD")} && makepkg -si`;
    case "nix":
      return `nix-env -iE '_: (import <nixpkgs> {}).callPackage (builtins.fetchurl { url = "${download.url}"; sha256 = "${download.sha256}"; }) {}'`;
    default:
      return null;
  }
}

/** The packages the app installs itself, and whether the system asks for a password first. */
export const INSTALLS_IN_APP: Partial<Record<LinuxPackage, { asksPassword: boolean }>> = {
  deb: { asksPassword: true },
  rpm: { asksPassword: true },
  appimage: { asksPassword: false },
};

export type LinuxInstallPlan = {
  package: LinuxPackage;
  version: string;
  channel: UpdateChannel;
  download: BuildDownload;
  /** The file an AppImage installation replaces. */
  appImage?: string;
  /**
   * A deb or rpm: allow Infinitary's own updater first, the person's
   * password asked once, so this install and every later one asks none
   * (`RootUpdater.allow`).
   */
  allowPasswordFree?: boolean;
};

/**
 * What the system's installer could not find for the package, each once, in
 * the order it named them. rpm says `X is needed by P` on a line of its own
 * for each; dnf and zypper say `nothing provides X needed by P`, zypper with
 * X in quotes; apt says `Depends: X but it is not installable`. Each names
 * every requirement it could not meet, where the last line names one.
 */
export function unmetRequirements(said: string): string[] {
  const found: string[] = [];
  for (const raw of said.split("\n")) {
    const line = raw.trim();
    const named =
      /^(.+?) is needed by \S+$/.exec(line)?.[1] ??
      /nothing provides '?(.+?)'? needed by /.exec(line)?.[1] ??
      /\bDepends: (.+?) but /.exec(line)?.[1];
    if (named && !found.includes(named)) found.push(named);
  }
  return found;
}

/** What a stopped installer's notice says: every requirement it could not meet, else its last line. */
export function stoppedInstallerProblem(stdout: string, stderr: string): string {
  const unmet = unmetRequirements(`${stdout}\n${stderr}`);
  if (unmet.length > 0) {
    return m.updateLinuxInstallerNeeds({ needs: formatList(unmet) });
  }
  const said = stderr
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1);
  return `The system's installer stopped, so nothing changed.${said ? ` It said: ${said}` : ""}`;
}

/** pkexec's own exit codes: the person dismissed the prompt, or no prompt could be shown. */
const PROMPT_DISMISSED = 126;
const NO_PROMPT = 127;

export type LinuxInstallerOptions = {
  /** The run's own userData: the downloads folder and the channel marker. */
  dataRoot: string;
  fetchImpl: typeof fetch;
  /** Every child's environment (`hostEnv`). */
  env: () => NodeJS.ProcessEnv;
  /** Quits and starts the app again, from `execPath` when the program moved. */
  relaunch: (execPath?: string) => void;
  spawnImpl?: typeof spawn;
  /**
   * A deb's or rpm's own updater (./rootUpdater.ts): where this account may
   * run it with no password, a deb or rpm installs through it, asking none.
   */
  rootUpdater?: RootUpdater;
};

/**
 * The installer an update notice runs. It downloads the offered build,
 * refuses bytes whose checksum is not the published one, installs them,
 * remembers the channel it installed from - so an alpha installation that
 * took a stable version stays on alpha - and starts the new version.
 *
 * A deb or rpm whose account may run the package's own updater with no
 * password (docs/linux-packages.md, "Updates with no password") hands the
 * whole install to it instead: it downloads the version offered itself,
 * checks it and installs it as root, so the app downloads nothing and the
 * system asks nothing. With `allowPasswordFree` the password is asked once
 * to allow it first; a refused or closed prompt installs nothing.
 */
export function createLinuxInstaller(
  options: LinuxInstallerOptions,
): (plan: LinuxInstallPlan, beforeReplace?: () => Promise<void>) => Promise<void> {
  const spawnImpl = options.spawnImpl ?? spawn;

  const download = (plan: LinuxInstallPlan, file: string) =>
    downloadChecked(options.fetchImpl, plan.download, file);

  function runPrivileged(file: string, plan: LinuxInstallPlan): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawnImpl(
        "pkexec",
        [
          "/bin/sh",
          "-c",
          // Under pkexec, after the system asked for the person's password.
          rootInstallScript({ work: false }),
          "infinitary-update",
          file,
          plan.download.sha256,
          plan.package,
        ],
        // zypper names what it could not install on its output, not its errors.
        { env: options.env(), stdio: ["ignore", "pipe", "pipe"] },
      );
      let stdout = "";
      let stderr = "";
      child.stdout?.on("data", (chunk: Buffer) => {
        stdout = cutTextEnd(`${stdout}${chunk.toString("utf8")}`, 8000);
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr = cutTextEnd(`${stderr}${chunk.toString("utf8")}`, 8000);
      });
      child.once("error", (caught: NodeJS.ErrnoException) => {
        reject(
          new UpdateInstallProblem(
            caught.code === "ENOENT"
              ? "This computer has no way to ask for your password, so nothing was installed."
              : "The system's installer could not start, so nothing was installed.",
          ),
        );
      });
      child.once("close", (code) => {
        if (code === 0) return resolve();
        if (code === PROMPT_DISMISSED) {
          return reject(
            new UpdateInstallProblem("The password prompt was closed, so nothing was installed."),
          );
        }
        if (code === NO_PROMPT) {
          return reject(
            new UpdateInstallProblem(
              "This computer could not ask for your password, so nothing was installed.",
            ),
          );
        }
        if (code === ROOT_INSTALL_MISMATCH) {
          return reject(
            new UpdateInstallProblem(
              "The download did not match its published checksum, so nothing was installed.",
            ),
          );
        }
        reject(new UpdateInstallProblem(stoppedInstallerProblem(stdout, stderr)));
      });
    });
  }

  const rememberChannel = (plan: LinuxInstallPlan) =>
    rememberUpdateChannel(options.dataRoot, plan.channel, plan.version);

  // `beforeReplace` runs once the download is checked and before anything
  // is replaced (docs/alpha.md, "Saving work before an update"); a throw
  // there replaces nothing.
  return async (plan, beforeReplace) => {
    const root = options.rootUpdater;
    if ((plan.package === "deb" || plan.package === "rpm") && root?.ships()) {
      if (plan.allowPasswordFree && !(await root.allowed())) await root.allow();
      if (await root.allowed()) {
        await beforeReplace?.();
        // Exactly the version offered and clicked, or nothing.
        await root.run(plan.channel, plan.version);
        await rememberChannel(plan);
        options.relaunch();
        return;
      }
    }
    if (plan.package === "deb" || plan.package === "rpm") {
      const folder = join(options.dataRoot, "updates");
      await rm(folder, { recursive: true, force: true });
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const file = join(folder, basename(new URL(plan.download.url).pathname));
      await download(plan, file);
      try {
        await beforeReplace?.();
        await runPrivileged(file, plan);
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
      await rememberChannel(plan);
      options.relaunch();
      return;
    }
    if (plan.package === "appimage") {
      const target = plan.appImage;
      if (!target || !existsSync(target)) {
        throw new UpdateInstallProblem(
          "Infinitary cannot find the AppImage it runs from, so nothing was installed.",
        );
      }
      // Beside the file it replaces, so the swap is one rename on one disk.
      const file = join(
        dirname(target),
        `.${basename(target)}.${randomBytes(6).toString("hex")}.download`,
      );
      await download(plan, file);
      try {
        await beforeReplace?.();
      } catch (caught) {
        await rm(file, { force: true });
        throw caught;
      }
      try {
        await chmod(file, 0o755);
        await rename(file, target);
      } catch {
        await rm(file, { force: true });
        throw new UpdateInstallProblem(
          `Infinitary cannot replace ${target}. Move it to a folder you own, such as your home folder, and try again.`,
        );
      }
      await rememberChannel(plan);
      options.relaunch(target);
      return;
    }
    throw new UpdateInstallProblem("This installation updates from the terminal.");
  };
}

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import * as m from "@shared/i18n/messages.generated";
import { ALLOW_UPDATES, DISALLOW_UPDATES_LINE, ROOT_UPDATER } from "@shared/passwordFreeUpdates";
import { cutTextEnd } from "@shared/textCut";
import type { UpdateChannel } from "@shared/update";
import { ROOT_INSTALL_MISMATCH } from "./rootInstall";
import { UpdateInstallProblem } from "./updateDownload";

/**
 * Updates with no password (docs/linux-packages.md, "Updates with no
 * password"). The Ubuntu and Fedora packages ship a program only root owns,
 * `infinitary-update`, that installs only a published version it is given,
 * newer than the installed one, and nothing else (packaging/linux/updater/). One yes, the person's
 * password asked once through `infinitary-allow-updates on`, writes a sudo
 * rule that lets their account run it with no password; from then on an
 * install, and a work computer's update over its connection, runs it
 * through `sudo -n`, which never asks. Without the rule every route asks for
 * the password as before.
 */

/** `infinitary-update`'s own exits (packaging/linux/updater/infinitary-update). */
const UPDATER_CURRENT = 3;
const UPDATER_SOURCE = 5;
const UPDATER_NO_BUILD = 6;
const UPDATER_DOWNLOAD = 7;

/** `infinitary-allow-updates`' own exits. */
const ALLOW_NO_SUDO = 3;
const ALLOW_FOREIGN = 4;
const ALLOW_REFUSED = 5;

/**
 * How long reading the rule may take before it reads as not allowed: sudo
 * that waits on a slow name service or directory must not hold a status
 * read, or a work computer's hello past its home's ten-second welcome
 * (`HOME_WELCOME_TIMEOUT_MS`).
 */
const ALLOWED_READ_MS = 3_000;

/** pkexec's own exits: the person closed the prompt, or no prompt could be shown. */
const PROMPT_DISMISSED = 126;
const NO_PROMPT = 127;

export type RootUpdaterOptions = {
  /** Every child's environment (`hostEnv`). */
  env: () => NodeJS.ProcessEnv;
  spawnImpl?: typeof spawn;
  /**
   * The programs that run a step as root: this system's `sudo` and
   * `pkexec` unless a development run stands in its own.
   */
  commands?: { sudo: string; pkexec: string };
  /** How long reading the rule may take; `ALLOWED_READ_MS` unless a test says. */
  allowedReadMs?: number;
  /** Whether this package ships the updater; read from its place unless a test says. */
  ships?: () => boolean;
};

export type RootUpdater = {
  /** This installation's package carries the updater: an older one does not. */
  ships: () => boolean;
  /** This account may run the updater with no password now, by its rule or its own sudo. */
  allowed: () => Promise<boolean>;
  /** Writes the rule after the system asks for the password once; throws what stopped it. */
  allow: () => Promise<void>;
  /** Removes the rule with no password, as the rule itself allows. */
  turnOff: () => Promise<void>;
  /**
   * Installs exactly `version` with no password, once the release source
   * publishes it, and answers the version installed; throws what stopped it.
   */
  run: (channel: UpdateChannel, version: string) => Promise<string | null>;
};

type Ran = { code: number | null; stdout: string; stderr: string; missing: boolean };

/** What the updater said last under one mark, such as `infinitary:installed=`, without it. */
function saidLine(stdout: string, mark: "installed" | "problem"): string | undefined {
  const prefix = `infinitary:${mark}=`;
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith(prefix))
    .at(-1)
    ?.slice(prefix.length);
}

export function createRootUpdater(options: RootUpdaterOptions): RootUpdater {
  const spawnImpl = options.spawnImpl ?? spawn;
  const commands = options.commands ?? { sudo: "sudo", pkexec: "pkexec" };
  const ships = options.ships ?? (() => existsSync(ROOT_UPDATER) && existsSync(ALLOW_UPDATES));

  let reading: Promise<boolean> | undefined;

  function run(program: string, args: string[], timeoutMs?: number): Promise<Ran> {
    return new Promise((resolve) => {
      let stdout = "";
      let stderr = "";
      let missing = false;
      const child = spawnImpl(program, args, {
        // C words, so what sudo says reads the same on every computer.
        env: { ...options.env(), LC_ALL: "C" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let settled = false;
      const settle = (ran: Ran) => {
        if (settled) return;
        settled = true;
        if (limit) clearTimeout(limit);
        resolve(ran);
      };
      // The limit answers by itself: sudo runs with root as its real user,
      // so this account's kill can fail, and then no close ever comes.
      const limit = timeoutMs
        ? setTimeout(() => {
            try {
              child.kill("SIGKILL");
            } catch {}
            settle({ code: null, stdout, stderr, missing: false });
          }, timeoutMs)
        : undefined;
      child.stdout?.on("data", (chunk: Buffer) => {
        stdout = cutTextEnd(`${stdout}${chunk.toString("utf8")}`, 8000);
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr = cutTextEnd(`${stderr}${chunk.toString("utf8")}`, 8000);
      });
      child.once("error", (caught: NodeJS.ErrnoException) => {
        missing = caught.code === "ENOENT";
      });
      child.once("close", (code) => settle({ code, stdout, stderr, missing }));
    });
  }

  return {
    ships,
    // The updater's `check` word installs nothing and exits 0, so its exit
    // through sudo answers whether the yes stands; `-n` never asks; `-k`
    // ignores a password typed for sudo a moment ago, so only a rule that
    // needs none reads as allowed.
    allowed: () => {
      if (!ships()) return Promise.resolve(false);
      // One read at a time: a caller while one runs shares its answer.
      if (reading) return reading;
      const read = run(
        commands.sudo,
        ["-n", "-k", ROOT_UPDATER, "check"],
        options.allowedReadMs ?? ALLOWED_READ_MS,
      )
        .then((ran) => ran.code === 0)
        .finally(() => {
          reading = undefined;
        });
      reading = read;
      return read;
    },
    allow: async () => {
      const ran = await run(commands.pkexec, [ALLOW_UPDATES, "on"]);
      if (ran.code === 0) return;
      if (ran.missing) throw new UpdateInstallProblem(m.updateRootNoPrompt());
      if (ran.code === PROMPT_DISMISSED) throw new UpdateInstallProblem(m.updateRootPromptClosed());
      if (ran.code === NO_PROMPT) throw new UpdateInstallProblem(m.updateRootNoPrompt());
      if (ran.code === ALLOW_NO_SUDO) throw new UpdateInstallProblem(m.updateRootNoSudo());
      if (ran.code === ALLOW_FOREIGN) throw new UpdateInstallProblem(m.updateRootForeignRule());
      if (ran.code === ALLOW_REFUSED) throw new UpdateInstallProblem(m.updateRootRuleRefused());
      throw new UpdateInstallProblem(m.updateRootAllowFailed());
    },
    turnOff: async () => {
      const ran = await run(commands.sudo, ["-n", ALLOW_UPDATES, "off"]);
      if (ran.code !== 0)
        throw new UpdateInstallProblem(
          m.updateRootTurnOffFailed({ command: DISALLOW_UPDATES_LINE }),
        );
    },
    run: async (channel, version) => {
      const ran = await run(commands.sudo, ["-n", ROOT_UPDATER, channel, version]);
      if (ran.code === 0) return saidLine(ran.stdout, "installed") ?? null;
      if (ran.missing) throw new UpdateInstallProblem(m.updateRootAsksAgain());
      switch (ran.code) {
        case UPDATER_CURRENT:
          throw new UpdateInstallProblem(m.updateRootNothingNewer());
        case UPDATER_SOURCE:
          throw new UpdateInstallProblem(m.updateRootSourceUnreadable());
        case UPDATER_NO_BUILD:
          throw new UpdateInstallProblem(m.updateRootNoBuild());
        case UPDATER_DOWNLOAD:
          throw new UpdateInstallProblem(m.updateDownloadStopped());
        case ROOT_INSTALL_MISMATCH:
          throw new UpdateInstallProblem(m.updateDownloadChecksum());
      }
      // sudo itself answers 1 when the rule is gone and it would need a password.
      if (/password is required/i.test(ran.stderr))
        throw new UpdateInstallProblem(m.updateRootAsksAgain());
      const said = saidLine(ran.stdout, "problem");
      throw new UpdateInstallProblem(
        said ? m.updateRootStopped({ said }) : stoppedLine(ran.stdout, ran.stderr),
      );
    },
  };
}

/** What a stopped system installer said last, through the updater. */
function stoppedLine(stdout: string, stderr: string): string {
  const last = `${stderr}\n${stdout}`
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1);
  return last ? m.updateRootStopped({ said: last }) : m.updateRootStoppedSilent();
}

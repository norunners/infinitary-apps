import { randomUUID } from "node:crypto";
import { type FileHandle, open } from "node:fs/promises";
import type { Writable } from "node:stream";
import { type DeviceChip, type DeviceView, deviceLabel } from "@shared/devices";
import { UNKNOWN_VERSION } from "@shared/localYes";
import {
  type BackgroundState,
  type LocalYesUpdateState,
  localYesUpdateState,
  REMOTE_LOGIN_TIME_LIMIT_MS,
  type RemoteLoginAddAnswer,
  type RemoteLoginCopy,
  type RemoteLoginPasswordQuestion,
  type RemoteLoginReach,
  type RemoteLoginRefusal,
  type RemoteLoginStage,
  readWorkOutcome,
  remoteLoginWords,
} from "@shared/remoteLogin";
import { copyCount } from "./appArchive";
import type { FarBuild, FarBuilds } from "./farBuilds";
import { farSystemOf, onHomeMacWord } from "./farSystems";
import type { DevicePairing } from "./pairing";
import { runSsh, SSH_FAILED, type SshProgram, type SshResult } from "./ssh";
import { sshRefusal } from "./sshRefusal";

/**
 * The save before an update (`SaveBeforeUpdate`), and a check that throws to
 * let the update go once nothing there needs it: run before the package is
 * sent, before it is installed and before the work there restarts.
 */
export type BeforeUpdateSteps = {
  pause?: (lost: () => never) => Promise<void>;
  stillNeeded?: () => void;
  /**
   * Asks the computer's saved work there again, so its wait for the update
   * starts over and nothing new starts there while the copy moves.
   */
  stillSaving?: () => void;
  /** Ends this Mac's connection there, just before anything there is replaced. */
  replacing?: () => Promise<void>;
};

import { STAGE_KEPT_LINE } from "../update/rootInstall";
import {
  lingerOff,
  STAGE_DEB_LINE,
  STAGE_INSTALL_LINE,
  STAGE_READY_LINE,
  STAGE_RECEIVED_LINE,
  SUDO_PROMPT,
  type SudoRight,
  sudoRejected,
  sudoStageCommand,
  UBUNTU_PACKAGE_BIN,
  ubuntuInstallNeed,
  writeSecret,
} from "./ubuntuPackage";

/**
 * The Ubuntu package on a computer reached over Remote Login (docs/devices.md,
 * "The Ubuntu package"): installed when it is missing or another version, with
 * that account's password on `sudo -S`'s input, for an add, a setup from the
 * welcome screen and an update; and a computer that runs it updated in place.
 * `RemoteLogin` composes it over its own SSH trust, builds and list.
 */

/** What the package's install and update reach of `RemoteLogin`. */
type UbuntuHost = {
  options: {
    pairing: Pick<DevicePairing, "identity" | "noteSystem">;
    /** This app's version, which an Ubuntu package there is compared with. */
    version?: string;
    copyEveryMs?: number;
    sendTimeoutMs?: number;
  };
  builds: Pick<FarBuilds, "for">;
  sshFor: (address: string) => { ssh: SshProgram; address: string; options?: readonly string[] };
  refusedOver: (
    address: string,
    refusal: RemoteLoginRefusal,
    sending?: boolean,
  ) => Promise<{ refusal: RemoteLoginRefusal; reach?: RemoteLoginReach }>;
  device: (deviceId: string) => DeviceView;
};

/** One operation's steps in the feed, as `RemoteLogin`'s stepper says them. */
type UbuntuStep = {
  say: (
    stage: RemoteLoginStage,
    text: string,
    extra?: { name?: string; deviceId?: string; copy?: RemoteLoginCopy; run?: { id: string } },
  ) => unknown;
  caution: (said: readonly string[], extra?: { name?: string; deviceId?: string }) => void;
  /** The installer, or the restart, starts there: what each answers from then on is said as it is. */
  installing?: () => void;
  uncertain: (name: string) => never;
  stopped: (name: string, why: NonNullable<SshResult["stopped"]>) => never;
  warn: (refusal: RemoteLoginRefusal) => void;
  refuse: (refusal: RemoteLoginRefusal, at?: { name?: string; reach?: RemoteLoginReach }) => never;
};

/** An update's steps: an install's, and the person there not allowing it. */
type UbuntuUpdateStep = UbuntuStep & {
  localYes: (name: string, state: LocalYesUpdateState) => never;
};

/** What the look found there that the install reads. */
type UbuntuLook = { user?: string; sudo?: SudoRight; pkg?: string };

/**
 * An Ubuntu package that matches this computer's version there: `ready`, or
 * `linger-off` when the install just made it so but could not let that
 * user's work keep running after they log out, where systemd does not run.
 */
type UbuntuReady = "ready" | "linger-off";

/**
 * How `stageAndInstall` ended. Once root's step was told to install: the
 * installer's own answer. Before then, with nothing installed: `wrong` when
 * sudo refused the password, `stopped-sending` by the time limit,
 * `failed-sending` when the deb did not arrive whole, or `letGo` with what the
 * check before sending or installing threw.
 */
type StagedOutcome =
  | "ok"
  | "linger-off"
  | "mismatch"
  | "stopped"
  | "lost"
  | "failed"
  | "wrong"
  | "stopped-sending"
  | "failed-sending"
  | { letGo: unknown };

/** What root's step exits with once this computer let it go (`STAGE_AS_ROOT`). */
const LET_GO_EXIT = 6;

const SEND_TIMEOUT_MS = REMOTE_LOGIN_TIME_LIMIT_MS;
/** The copy's count is said at most this often between its first bytes and its end. */
const COPY_EVERY_MS = 1_000;

export class RemoteLoginUbuntu {
  constructor(private readonly host: UbuntuHost) {}

  /**
   * Installs the Ubuntu package when it is missing or another version, with
   * the password on `sudo -S`'s input. `ready` once the package matches, or
   * `linger-off` once this install put it there but could not let that
   * user's work keep running after they log out (`LINGER_OFF_LINE`).
   * A password that did not work is asked again; it is not logged.
   */
  async installUbuntu(
    look: UbuntuLook,
    at: {
      address: string;
      chip: DeviceChip;
      name: string;
      step: UbuntuStep;
      secret: Buffer | null;
      stage: "setting-up" | "finding" | "updating";
      deviceId?: string;
      /** Runs once the install goes ahead, past the password question and before anything is sent. */
      beforeInstall?: () => Promise<void>;
      /** Runs before the package is sent and again before it is installed; throws to let the install go. */
      beforeRunning?: () => void;
      /** Runs once the package is there, before it is installed. */
      beforeReplacing?: () => Promise<void>;
    },
  ): Promise<RemoteLoginAddAnswer | UbuntuReady> {
    const need = ubuntuInstallNeed(look, this.host.options.version ?? "");
    if (need === "ready") return "ready";
    if (need === "refused") return at.step.refuse("cannot-install", { name: at.name });
    if (need === "ask" && !at.secret) {
      return {
        asks: "password",
        address: at.address,
        ...(look.user ? { user: look.user } : {}),
        for: at.stage === "updating" ? "update" : "install",
        ...(at.deviceId ? { deviceId: at.deviceId } : {}),
      };
    }
    await at.beforeInstall?.();
    const said = {
      name: at.name,
      ...(at.deviceId ? { deviceId: at.deviceId } : {}),
      copy: { state: "preparing" as const },
    };
    at.step.say(
      at.stage === "updating" ? "updating" : at.stage,
      remoteLoginWords.gettingBuild(at.name),
      said,
    );
    const linux = farSystemOf("Linux");
    if (!linux) return at.step.refuse("other-system", { name: at.name });
    const build = await this.host.builds.for(linux, at.chip, "deb");
    if ("refusal" in build) return at.step.refuse(build.refusal, { name: at.name });
    if (build.form === "bundle") return at.step.refuse("failed", { name: at.name });
    at.beforeRunning?.();
    const outcome = await this.stageAndInstall(
      at.address,
      build,
      need === "ask" ? at.secret : null,
      at,
    );
    if (typeof outcome === "object") throw outcome.letGo;
    if (outcome === "stopped-sending") return at.step.stopped(at.name, "timeout");
    if (outcome === "failed-sending") return at.step.refuse("failed", { name: at.name });
    if (outcome === "wrong") {
      // sudo refused it before anything was sent: no password is asked again of one caught up.
      at.beforeRunning?.();
      at.step.warn("password-wrong");
      return {
        asks: "password",
        address: at.address,
        ...(look.user ? { user: look.user } : {}),
        wrong: true,
        for: at.stage === "updating" ? "update" : "install",
        ...(at.deviceId ? { deviceId: at.deviceId } : {}),
      };
    }
    at.step.installing?.();
    if (outcome === "mismatch") return at.step.refuse("build-unverified", { name: at.name });
    // Stopped while the installer ran: it may already have installed it.
    if (outcome === "stopped")
      return at.stage === "updating"
        ? at.step.uncertain(at.name)
        : at.step.stopped(at.name, "timeout");
    // The connection was lost once told to install: nothing says whether it did.
    if (outcome === "lost" && at.stage === "updating") return at.step.uncertain(at.name);
    if (outcome === "linger-off") return "linger-off";
    if (outcome !== "ok") return at.step.refuse("failed", { name: at.name });
    return "ready";
  }

  /**
   * Sends the checked deb to root there (`STAGE_AS_ROOT`) and installs it once
   * `beforeRunning` still lets it, in one session: the password first, when one
   * is needed, then the deb only once sudo let root's step run and
   * `beforeRunning` still lets it, so no byte of it is ever read as a password.
   * sudo asking again, which it does with `SUDO_PROMPT` whatever its language,
   * ends the session with nothing sent. The password is written to `sudo -S`
   * and then zeroed by the caller. stderr is read only for sudo's prompt and
   * refusal, and is not logged; stdout only for the step's own lines and the
   * line that says linger could not be turned on (`linger-off`). The send and
   * the install each have the time limit once. An install let go ends at once:
   * root removes what it received as its session ends, which nothing here
   * waits on, and a removal root could not confirm is logged.
   */
  private async stageAndInstall(
    address: string,
    build: Exclude<FarBuild, { form: "bundle" }>,
    secret: Buffer | null,
    at: {
      name: string;
      step: UbuntuStep;
      stage: RemoteLoginStage;
      deviceId?: string;
      beforeRunning?: () => void;
      beforeReplacing?: () => Promise<void>;
    },
  ): Promise<StagedOutcome> {
    // The size sent is the size of the file read, from one opening of it.
    const file = await open(build.path).catch(() => null);
    if (!file) return "failed-sending";
    const size = await file
      .stat()
      .then((found) => found.size)
      .catch(() => 0);
    if (size <= 0) {
      await file.close();
      return "failed-sending";
    }
    const stage = at.stage === "updating" ? "updating" : at.stage;
    const named = { name: at.name, ...(at.deviceId ? { deviceId: at.deviceId } : {}) };
    const run = { id: `copy-${randomUUID()}` };
    const copy = copyCount(
      (bytes) =>
        at.step.say(stage, remoteLoginWords.sending(at.name, bytes), {
          ...named,
          copy: { state: "sending", sent: bytes },
          run,
        }),
      this.host.options.copyEveryMs ?? COPY_EVERY_MS,
    );
    const ready = heard();
    const received = heard();
    let installing = false;
    let staging = false;
    let lettingGoSeen = false;
    let letGo: (caught: unknown) => void = () => {};
    const lettingGo = new Promise<{ letGo: unknown }>((resolve) => {
      letGo = (caught) => {
        lettingGoSeen = true;
        resolve({ letGo: caught });
      };
    });
    const stillNeeded = () => {
      try {
        at.beforeRunning?.();
        return true;
      } catch (caught) {
        letGo(caught);
        return false;
      }
    };
    const limit = this.host.options.sendTimeoutMs ?? SEND_TIMEOUT_MS;
    const ran = runSsh({
      ...this.host.sshFor(address),
      command: sudoStageCommand(size, build.sha256, secret !== null),
      onLine: (line) => {
        if (line === STAGE_READY_LINE) {
          staging = true;
          ready.hear(true);
        }
        if (line === STAGE_RECEIVED_LINE) received.hear(true);
        return false;
      },
      onStderr: (said) => {
        if (secret && askedAgain(said)) ready.hear(false);
      },
      stdin: async (sink, activity) => {
        sink.once("close", () => {
          ready.hear(false);
          received.hear(false);
        });
        let sent = 0;
        try {
          if (secret) await writeSecret(secret, sink);
          if (!(await ready.said) || !stillNeeded()) return;
          sink.write(`${STAGE_DEB_LINE}\n`);
          sent = await sendBounded(file, size, sink, copy.add).finally(copy.end);
        } finally {
          await file.close().catch(() => {});
        }
        if (sent < size || !(await received.said)) return;
        await at.beforeReplacing?.();
        // Nothing is awaited between the last check and the install line.
        if (!stillNeeded()) return;
        at.step.say(stage, remoteLoginWords.installing(at.name), named);
        installing = true;
        activity.end();
        sink.write(`${STAGE_INSTALL_LINE}\n`);
      },
      // The send is bounded from the start, and the install from its own start.
      idleTimeoutMs: limit,
      timeoutMs: limit,
    });
    // Whatever the outcome, a folder root's step could not confirm it removed is logged on its own:
    // once root made it, a session that ended with no word from root leaves its removal unknown.
    void ran.then((after) => {
      const kept = after.stdout.split("\n").includes(STAGE_KEPT_LINE);
      const unknown =
        (staging && (after.stopped || lost(after))) ||
        (lettingGoSeen && after.code !== LET_GO_EXIT);
      if (kept || unknown)
        console.warn(`[devices] could not confirm the package sent to ${at.name} was removed.`);
    });
    const ended = await Promise.race([ran, lettingGo]);
    if ("letGo" in ended) return ended;
    if (!installing) {
      if (secret && askedAgain(ended.stderr)) return "wrong";
      return ended.stopped ? "stopped-sending" : "failed-sending";
    }
    if (ended.stopped) return "stopped";
    if (lost(ended)) return "lost";
    if (ended.code === 0) return lingerOff(ended.stdout) ? "linger-off" : "ok";
    if (ended.code === 65) return "mismatch";
    return "failed";
  }

  /**
   * Asks the person at an Ubuntu package computer for a yes to the update
   * before anything there is touched (`work update --from-home --ask`), and
   * stops the update unless they allowed it. A package from before it asks
   * nothing, and has no yes to ask for, so any other answer from a program
   * that ran to its own exit lets it go on.
   */
  private async askYesThere(
    device: DeviceView,
    address: string,
    step: UbuntuUpdateStep,
  ): Promise<void> {
    const ran = await runSsh({
      ...this.host.sshFor(address),
      command: [
        UBUNTU_PACKAGE_BIN,
        "work",
        "update",
        "--from-home",
        "--home",
        this.host.options.pairing.identity().pin,
        "--device",
        device.id,
        "--ask",
        this.host.options.version ?? UNKNOWN_VERSION,
      ],
      timeoutMs: this.host.options.sendTimeoutMs ?? SEND_TIMEOUT_MS,
    });
    const yes = localYesUpdateState(readWorkOutcome(ran.stdout));
    if (yes) step.localYes(deviceLabel(device), yes);
    // Only a program that ran to its own exit there answered: a session lost
    // or stopped may have left the question unasked, so nothing is installed.
    if (ran.stopped || lost(ran)) step.refuse("out-of-reach");
  }

  /** Updates an Ubuntu package computer: the password again, then the new package, then a restart. */
  async updateUbuntu(
    device: DeviceView,
    look: UbuntuLook,
    chip: DeviceChip,
    options: { password?: string } & BeforeUpdateSteps,
    step: UbuntuUpdateStep,
    address = device.remoteLogin ?? "",
    verifyReturn = false,
  ): Promise<DeviceView | RemoteLoginPasswordQuestion> {
    if (!verifyReturn && ubuntuInstallNeed(look, this.host.options.version ?? "") === "ready")
      return step.refuse("current");
    const secret = options.password ? Buffer.from(options.password, "utf8") : null;
    // The person there is asked for a yes to this update, where its own policy
    // asks for one, and its crew's work is saved, each once: past the password
    // question and before the package is sent, or before `work update` when
    // none is installed (docs/managed-policy.md, "A yes on this computer").
    let saved = false;
    const save = async () => {
      if (saved) return;
      saved = true;
      await this.askYesThere(device, address, step);
      await options.pause?.(() => step.refuse("out-of-reach"));
    };
    try {
      const installed = await this.installUbuntu(look, {
        address,
        chip,
        name: deviceLabel(device),
        step,
        secret,
        stage: "updating",
        deviceId: device.id,
        beforeInstall: save,
        ...(options.stillNeeded ? { beforeRunning: options.stillNeeded } : {}),
        ...(options.replacing ? { beforeReplacing: options.replacing } : {}),
      });
      if (installed !== "ready" && installed !== "linger-off") {
        if ("asks" in installed && installed.asks === "password") return installed;
        return step.refuse("failed");
      }
      // Saved only on the way to an install: a package went in just now.
      const justInstalled = saved;
      await save();
      try {
        options.stillNeeded?.();
      } catch (caught) {
        // Its install ran, and its work there is back: what that install could not set up is still said.
        if (installed === "linger-off")
          step.caution(afterLogoutLines(device, device.user ?? look.user, "running"), {
            deviceId: device.id,
          });
        throw caught;
      }
      step.installing?.();
      if (verifyReturn) {
        const name = deviceLabel(device);
        step.say("updating", remoteLoginWords.starting(name), {
          deviceId: device.id,
          name,
          copy: { state: "starting" },
        });
      }
      await options.replacing?.();
      const onHomeMac = onHomeMacWord(device);
      const ran = await runSsh({
        ...this.host.sshFor(address),
        command: [
          UBUNTU_PACKAGE_BIN,
          "work",
          "update",
          "--from-home",
          "--home",
          this.host.options.pairing.identity().pin,
          "--device",
          device.id,
          ...(onHomeMac ? ["--on-home-mac", onHomeMac] : []),
        ],
        timeoutMs: this.host.options.sendTimeoutMs ?? SEND_TIMEOUT_MS,
      });
      const outcome = readWorkOutcome(ran.stdout);
      if (outcome?.firstmate === "updated") {
        if (outcome.background === "unavailable" || outcome.background === "unknown") {
          this.host.options.pairing.noteSystem(device.id, { automaticStartup: outcome.background });
          step.caution([remoteLoginWords.startup(device, outcome.background)], {
            deviceId: device.id,
          });
        }
        if (!verifyReturn)
          step.say("done", remoteLoginWords.updated(device, outcome.background), {
            deviceId: device.id,
          });
        if (outcome.background === "failed")
          step.caution(remoteLoginWords.notInBackground(device, "update"), { deviceId: device.id });
        if (installed === "linger-off")
          step.caution(afterLogoutLines(device, device.user ?? look.user, outcome.background), {
            deviceId: device.id,
          });
        return this.host.device(device.id);
      }
      // Stopped by the time limit while `work update` ran there, or the connection lost once a
      // package went in: it may already have updated, and its address needs no correcting.
      if (ran.stopped || (justInstalled && lost(ran))) return step.uncertain(deviceLabel(device));
      // The package is already there: a connection lost now is lost while sending.
      if (ran.code === SSH_FAILED) {
        const refused = await this.host.refusedOver(address, sshRefusal(ran.stderr), true);
        return step.refuse(refused.refusal, reachOf(refused.reach));
      }
      return step.refuse("failed");
    } finally {
      secret?.fill(0);
    }
  }
}

/**
 * After an Ubuntu install that could not turn on linger there, once the work
 * runs in the background or starts at the next login: the one line an
 * administrator runs there so it keeps running after `user` logs out. None
 * when it could not set itself up there, whose own lines say so.
 */
export function afterLogoutLines(
  device: DeviceView,
  user: string | undefined,
  background: BackgroundState,
): readonly string[] {
  if (!user || (background !== "running" && background !== "at-login")) return [];
  return remoteLoginWords.afterLogout(device, user);
}

/** The session ended with no exit from the command there: SSH failed, or was ended by a signal. */
function lost(after: SshResult): boolean {
  return !after.stopped && (after.code === null || after.code === SSH_FAILED);
}

/** sudo asked for the password again, or said it did not work: its prompt is this app's own, in any language. */
function askedAgain(stderr: string): boolean {
  return stderr.split(SUDO_PROMPT).length > 2 || sudoRejected(stderr);
}

/**
 * Writes the first `size` bytes of `file` to `sink`, and answers how many it
 * wrote: fewer when the file ended early or the sink closed.
 */
export async function sendBounded(
  file: FileHandle,
  size: number,
  sink: Writable,
  sent: (bytes: number) => void,
): Promise<number> {
  let written = 0;
  for await (const chunk of file.createReadStream({ start: 0, end: size - 1, autoClose: false })) {
    if (sink.destroyed) break;
    const bytes = chunk as Buffer;
    written += bytes.length;
    sent(bytes.length);
    if (!sink.write(bytes))
      await new Promise<void>((resolve) => {
        const done = () => {
          sink.off("drain", done);
          sink.off("close", done);
          resolve();
        };
        sink.once("drain", done);
        sink.once("close", done);
      });
  }
  return written;
}

/** A line root's step says once, or that it never will: the first answer stands. */
function heard(): { said: Promise<boolean>; hear: (yes: boolean) => void } {
  let hear: (yes: boolean) => void = () => {};
  const said = new Promise<boolean>((resolve) => {
    hear = resolve;
  });
  return { said, hear };
}

/** The step a refusal could not reach the computer at, as the refusal's words take it. */
function reachOf(reach: RemoteLoginReach | undefined): { reach?: RemoteLoginReach } {
  return reach ? { reach } : {};
}

import { restartRoute } from "@shared/deviceActs";
import {
  type DeviceRestartRefusal,
  type DeviceRestartResult,
  restartRefusalLines,
  restartRefusalSaid,
} from "@shared/deviceRestart";
import { type DeviceView, deviceLabel, deviceLabelSaid, deviceRunsWork } from "@shared/devices";
import { englishOf, type Said, said, wordSaid } from "@shared/i18n/said";
import { REMOTE_ACCESS_DISABLED_REASON } from "@shared/managedPolicy";
import { runsForAnotherFirstmate } from "@shared/sshConnection";
import {
  RESTART_SAVE_MS,
  restartOrders,
  WORK_RESTART_CHANGE,
  WORK_RESTART_ORDER,
  type WorkRestartAnswer,
} from "@shared/workUpdate";
import { DeviceOutOfReachError } from "../connection/connection";
import type { WorkDevices } from "../placed/workDevices";

/** What a restart over SSH came to there (`RemoteLogin.restartThere`). */
export type RestartOverSsh =
  | typeof REMOTE_ACCESS_DISABLED_REASON
  | "restarted"
  | "update-instead"
  | "not-logged-in"
  | "out-of-reach"
  | "failed";

/** What a restart needs of the computer list it belongs to (`Computers`). */
export type RestartHost = {
  work: Pick<WorkDevices, "version" | "inReach" | "ask" | "onVersion">;
  /** The computer as it was added, and as the list reads it now. */
  added: (deviceId: string) => DeviceView | undefined;
  view: (deviceId: string) => DeviceView | undefined;
  /** An update, a move or a removal settles it now. */
  settling: (deviceId: string) => boolean;
  /** From here every place reads it as followed (`Computers.updatingOf`), until `unfollow`. */
  follow: (deviceId: string) => void;
  unfollow: (deviceId: string) => void;
  /** Heard from it: its quiet wait starts again. */
  heard: (deviceId: string) => void;
  /** Saves its crew's work for at most `limitMs`; false once Restart later let it go. */
  saveWork: (device: DeviceView, limitMs: number) => Promise<boolean>;
  resumeTasks?: (deviceId: string) => void;
  restartOverSsh?: (device: DeviceView) => Promise<RestartOverSsh>;
  /** A restart's feed line, as a plain note so nothing following an update reads it as one. */
  onNote?: (line: Said, tone: "info" | "warn") => void;
  /** Runs `run` once after the wait for its hello, answering how to cancel it. */
  waitForHello: (run: () => void) => () => void;
};

/**
 * Restart (docs/devices.md, "Restarting"): starts Infinitary on a computer
 * that runs work again. Its crew's work is saved first, for at most
 * `RESTART_SAVE_MS`, while it answers. A Mac or Linux computer added by its
 * address restarts over this computer's SSH, which works even when its
 * program is stuck; any other restarts by the order over its connection,
 * which needs one that lists `work-restart`. From the save until it says
 * hello again, or the wait passes, every place reads it restarting.
 */
export class ComputerRestarts {
  private readonly restarting = new Set<string>();

  constructor(private readonly host: RestartHost) {}

  /** Whether a restart of that computer is under way. */
  has(deviceId: string): boolean {
    return this.restarting.has(deviceId);
  }

  /** Answers typed data; each refusal's two lines are said in the feed too. */
  async restart(deviceId: string): Promise<DeviceRestartResult> {
    const { host } = this;
    const device = host.added(deviceId);
    if (!device) throw new Error("No device with that id is on the list.");
    const view = host.view(deviceId) ?? device;
    const label = deviceLabel(device);
    // Its notes are saved facts, so the computer's label is worded where each is read.
    const named = deviceLabelSaid(device);
    const note = (line: Said, tone: "info" | "warn" = "info") => {
      host.heard(deviceId);
      host.onNote?.(line, tone);
    };
    const refuse = (refused: DeviceRestartRefusal): DeviceRestartResult => {
      for (const line of restartRefusalSaid(refused, named)) note(line, "warn");
      return { refused, lines: restartRefusalLines(refused, named) };
    };
    if (!deviceRunsWork(device.kind))
      throw new Error(`${label} controls your first mate, and runs no work to restart.`);
    if (runsForAnotherFirstmate(view.ssh)) return refuse("other-firstmate");
    if (this.restarting.has(deviceId) || host.settling(deviceId)) return refuse("busy");
    const route = restartRoute(view);
    if (!route) return refuse("out-of-reach");
    if (route === "connection") {
      const version = host.work.version(deviceId);
      if (!version) return refuse("out-of-reach");
      if (!version.changes?.includes(WORK_RESTART_CHANGE)) return refuse("update-instead");
    } else if (!host.restartOverSsh) return refuse("out-of-reach");

    this.restarting.add(deviceId);
    host.follow(deviceId);
    const back = this.backAfterRestart(deviceId);
    let paused = false;
    try {
      note(said("devicesRestarting", { device: named }));
      if (host.work.inReach(deviceId)) {
        paused = true;
        let goOn = true;
        try {
          goOn = await host.saveWork(device, RESTART_SAVE_MS);
        } catch {
          // A save that could not finish never holds a restart: its program is restarted anyway.
        }
        if (!goOn) {
          note(said("devicesRestartLetGo", { device: named }));
          return { letGo: true };
        }
      }
      const refused = await this.ask(device, route);
      if (refused === REMOTE_ACCESS_DISABLED_REASON) {
        const heading = said("settingsPolicyHeading");
        const reason = said("settingsPolicyRemoteOff");
        const words = (fact: Said) => wordSaid(fact) ?? englishOf(fact);
        note(heading, "warn");
        note(reason, "warn");
        return { refused: "failed", lines: [words(heading), words(reason)] };
      }
      if (refused) return refuse(refused);
      const came = await back.came();
      if (came) note(said("devicesRestarted", { device: named }));
      else {
        note(said("devicesRestartNotBack", { device: named }), "warn");
        note(said("devicesRestartNotBackNext"), "warn");
      }
      return { restarted: true, back: came };
    } finally {
      back.cancel();
      this.restarting.delete(deviceId);
      host.unfollow(deviceId);
      if (paused) host.resumeTasks?.(deviceId);
    }
  }

  /** Asks the computer to restart by its route; answers why it did not, or null. */
  private async ask(
    device: DeviceView,
    route: "ssh" | "connection",
  ): Promise<DeviceRestartRefusal | typeof REMOTE_ACCESS_DISABLED_REASON | null> {
    if (route === "ssh") {
      const outcome = (await this.host.restartOverSsh?.(device)) ?? "out-of-reach";
      return outcome === "restarted" ? null : outcome;
    }
    let answer: WorkRestartAnswer;
    try {
      answer = restartOrders[WORK_RESTART_ORDER].response.parse(
        await this.host.work.ask(device.id, WORK_RESTART_ORDER, [], { anyVersion: true }),
      );
    } catch (caught) {
      console.warn(`[devices] could not restart ${deviceLabel(device)}:`, caught);
      return caught instanceof DeviceOutOfReachError ? "out-of-reach" : "failed";
    }
    if ("busy" in answer) return "busy";
    // Its run goes on there with nothing to start it again (docs/helper.md, "Restarted by its home").
    return answer.restarts ? null : "failed";
  }

  /**
   * Resolves true once the computer says hello after it went away, or at
   * once on a hello if it was away when the restart began; false after the
   * wait, which starts once it was asked.
   */
  private backAfterRestart(deviceId: string): { came: () => Promise<boolean>; cancel: () => void } {
    let settle: (came: boolean) => void = () => {};
    const came = new Promise<boolean>((resolve) => {
      settle = resolve;
    });
    let stopWaiting: (() => void) | undefined;
    let away = !this.host.work.version(deviceId);
    const stop = this.host.work.onVersion((id, version) => {
      if (id !== deviceId) return;
      if (!version) away = true;
      else if (away) done(true);
    });
    const done = (value: boolean) => {
      stopWaiting?.();
      stop();
      settle(value);
    };
    return {
      came: () => {
        stopWaiting ??= this.host.waitForHello(() => done(false));
        return came;
      },
      cancel: () => done(false),
    };
  }
}

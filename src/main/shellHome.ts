import type { FirstMates } from "@core/devices/firstMates";
import { JoinedHome } from "@core/devices/joinedHome";
import { workFromWindow } from "@core/helper/fromWindow";
import type { HomeHandOver } from "@core/homeMove/outgoing";
import { HOME_MOVING, setAsideRecord, WAY_BACK_KEY } from "@core/homeMove/record";
import { HERE } from "@shared/deviceNames";
import { replayedPointing } from "@shared/events";
import type { PushChannel } from "@shared/ipc";
import type { Attendance } from "./attendance";
import type { OwnedRun } from "./runCommand";
import { followHomeNetwork } from "./shellHomeNetwork";
import type { SwitchablePreferences } from "./shellLooks";
import type { BesideMode, HomeMode, ShellOptions, ViewMode } from "./shellOptions";
import { LocalWindow } from "./view/localWindow";

/** What this computer's own first mate's start, stop and move read and change of the shell (`Shell`). */
export type ShellHomeHost = {
  mode: HomeMode | ViewMode | BesideMode | null;
  readonly attendance: Attendance | null;
  preferences: SwitchablePreferences;
  now: () => number;
  firstMates: FirstMates;
  ownPush: (channel: PushChannel, payload: unknown) => void;
  readAgainHere: () => void;
  linkBackHere: () => void;
  dropLinks: () => void;
};

/**
 * This computer's own first mate (docs/view.md, "The window on the first
 * mate's own computer"; docs/devices.md, "Moving the first mate"): its start,
 * with the window over its local door, its stop, beside a command too, and
 * its move to another computer. The shell keeps what this app is; this sets
 * it as the first mate here starts and stops.
 */
export class ShellHome {
  private coreStarted = false;
  /**
   * This computer's own first mate while it starts: a home that hears it was
   * taken over as it starts steps down only once it holds its core, so its
   * record goes aside and its core stops.
   */
  homing: Promise<void> | null = null;

  constructor(
    private readonly options: ShellOptions,
    private readonly host: ShellHomeHost,
  ) {}

  async becomeHome(): Promise<void> {
    // Held before the core starts, so a step-down it hears at once waits too.
    let started: () => void = () => {};
    const homing = new Promise<void>((resolve) => {
      started = resolve;
    });
    this.homing = homing;
    try {
      await this.startHome();
    } finally {
      if (this.homing === homing) this.homing = null;
      started();
    }
  }

  private async startHome(): Promise<void> {
    this.coreStarted = true;
    const core = await this.options.startCore({
      onHomeMoved: (handOver) => void this.homeMoved(handOver),
    });
    const connection = this.options.startConnection(core);
    // This computer's window is a view of its first mate like any other
    // (docs/view.md): its requests and pushes go over the connection,
    // through the local door, once the door is open.
    const door = this.options.localDoor?.(core);
    // With no window over the door, the core's pushes go straight to this
    // computer's windows, as before.
    let direct: (() => void) | null = null;
    const goDirect = () => {
      direct ??= core.events.subscribe((channel, payload) => this.host.ownPush(channel, payload));
    };
    let window: LocalWindow | null = null;
    if (door) {
      await connection.settled();
      if (connection.localDoor()) {
        const opened: LocalWindow = new LocalWindow({
          door,
          // An old ask to point the window, sent again after a drop, moves nobody.
          broadcast: (channel, payload, replayed) => {
            if (!replayedPointing(channel, payload, replayed)) this.host.ownPush(channel, payload);
          },
          ...(this.options.keyReminders ? { keyReminders: this.options.keyReminders } : {}),
          // A gap the first mate could not replay: the window reads everything again.
          onReload: () => this.host.readAgainHere(),
          // A drop the link dialed through: the window asks its one-time reads again.
          onBack: () => this.host.linkBackHere(),
          // A door that no longer takes its key: the window asks directly, and reads again.
          onLost: () => {
            if (this.host.mode?.kind !== "home" || this.host.mode.window !== opened) return;
            console.warn(
              "[shell] the local door refused the window; it asks its first mate directly",
            );
            opened.close();
            this.host.mode.window = null;
            goDirect();
            this.host.readAgainHere();
          },
          ...(this.options.localWindow?.link ? { link: this.options.localWindow.link } : {}),
        });
        await opened.ready(this.options.localWindow?.readyMs);
        if (opened.inReach()) window = opened;
        else {
          console.warn(
            "[shell] the window could not reach its first mate through the local door; it asks directly",
          );
          opened.close();
        }
      } else
        console.warn(
          "[shell] the local door did not open; the window asks its first mate directly",
        );
    }
    if (!window) goDirect();
    const detach = () => {
      direct?.();
      direct = null;
    };
    // The core reaches the computers that run work through it (docs/helper.md),
    // each one the connection welcomed while the window opened included.
    const unreach = core.services.workDevices.attach(connection);
    const stopSsh = followHomeNetwork(core.services);
    // The first mate in this program hears whether someone is at this
    // computer from its own reading, and tells it when the captain acts on a phone.
    const stopHearingPhone = this.host.attendance
      ? core.events.subscribe((channel) => {
          if (channel === "inf:window:captain-on-phone") this.host.attendance?.phoneActed();
        })
      : () => {};
    this.host.mode = {
      kind: "home",
      core,
      connection,
      window,
      shown: null,
      stopSsh,
      detach: () => {
        stopHearingPhone();
        unreach();
        detach();
      },
    };
    if (this.host.attendance) core.services.someoneHere.own(this.host.attendance.here());
    this.host.preferences.use(core.services.preferences);
  }

  /**
   * Back to this Mac's own Firstmate after controlling another: in place
   * when this process never ran its core, otherwise in a new process.
   */
  async becomeHomeAgain(): Promise<void> {
    if (this.coreStarted) {
      this.host.mode = null;
      this.options.relaunch();
      return;
    }
    try {
      await this.becomeHome();
    } catch {
      this.host.mode = null;
      this.options.relaunch();
    }
  }

  /**
   * The first mate moved to another computer (docs/devices.md, "Moving the
   * first mate"): it stops here, its record goes aside where nothing opens
   * it again, and this computer opens as a window of the new home with the
   * grant handed over. A move that failed after it stopped starts it again.
   */
  private async homeMoved(handOver: HomeHandOver | null): Promise<void> {
    // Heard as the first mate here starts: it goes once this app holds it.
    await this.homing;
    const end = (how: "moved" | "restart") => {
      this.host.mode = null;
      if (this.options.endRun) this.options.endRun(how);
      else this.options.relaunch();
    };
    if (!handOver) {
      await this.stopHome().catch(() => {});
      end("restart");
      return;
    }
    const userData = this.host.mode?.kind === "home" ? this.host.mode.core.paths.userData : null;
    await this.stopHome().catch((error: unknown) =>
      console.warn(`[shell] the first mate did not stop cleanly: ${String(error)}`),
    );
    try {
      if (userData) setAsideRecord(userData, handOver.move, [HOME_MOVING, WAY_BACK_KEY]);
    } catch (error) {
      console.warn(`[shell] could not set the moved record aside: ${String(error)}`);
    }
    const joinedAt = this.host.now();
    this.host.firstMates.joinAsTop(handOver.grant, joinedAt, handOver.name);
    this.options.joined.keepHomeNumber(handOver.homeNumber);
    if (handOver.steppedDown) this.options.joined.keepSteppedDown(handOver.steppedDown);
    // It stays a computer that runs work: its work keeps the same grant and
    // starts in the background, as a Mac that joined does.
    const work = this.options.work;
    if (work) {
      const outcome = await workFromWindow({
        dataDir: work.dataDir,
        grant: handOver.grant,
        name: handOver.name,
        joinedAt,
        ...(work.background ? { background: work.background } : {}),
      }).catch((error: unknown) => {
        console.warn(`[shell] could not set up ${HERE.this}'s work: ${(error as Error).message}`);
        return "failed" as const;
      });
      if (outcome === "running" || outcome === "at-login" || outcome === "none")
        new JoinedHome(work.dataDir, () => {}).keepHomeNumber(handOver.homeNumber);
      else console.warn(`[shell] ${HERE.this}'s work for the moved first mate: ${outcome}`);
    }
    end("moved");
  }

  async stopHome(only?: OwnedRun | null): Promise<void> {
    const mode = this.host.mode;
    if (mode?.kind === "beside") {
      this.host.mode = null;
      await mode.beside.leave(only);
      return;
    }
    if (mode?.kind !== "home") return;
    this.host.mode = null;
    this.host.dropLinks();
    mode.detach();
    mode.window?.close();
    await closeHome(mode);
  }
}

/**
 * Closes a home in order - its connection, then its SSH connections, through
 * which devices hear it quit, then its core - running every step even when an
 * earlier one fails, and rejecting with the first failure once all have run.
 */
export async function closeHome(mode: {
  connection: { close: () => Promise<void> };
  stopSsh: () => Promise<void>;
  core: { dispose: () => Promise<void> };
}): Promise<void> {
  let failed: { error: unknown } | undefined;
  for (const step of [
    () => mode.connection.close(),
    () => mode.stopSsh(),
    () => mode.core.dispose(),
  ]) {
    try {
      await step();
    } catch (error) {
      failed ??= { error };
    }
  }
  if (failed) throw failed.error;
}

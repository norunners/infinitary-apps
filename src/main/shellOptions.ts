import type { HomeConnection } from "@core/connection/connection";
import type { AddressSignIn } from "@core/devices/addressSignIn";
import type { JoinedHome } from "@core/devices/joinedHome";
import type { Launcher } from "@core/helper/serviceLifecycle";
import type { InBackground } from "@core/helper/words";
import type { HomeHandOver } from "@core/homeMove/outgoing";
import type { HostNotifications } from "@core/host";
import type { Core } from "@core/index";
import type { ClientTailscaleDialer } from "@core/tailscale/clientDialer";
import type { UpdateChecker } from "@core/update/updateChecker";
import type { PushChannel } from "@shared/ipc";
import type { KeySystem } from "@shared/platform";
import type { WindowKeyReminders } from "@shared/windowAnswer";
import type { AttendanceOptions } from "./attendance";
import type { BesideOptions, BesideWindow } from "./besideWindow";
import type { LocalWindow, LocalWindowOptions } from "./view/localWindow";
import type { ViewBackend, ViewBackendOptions } from "./view/viewBackend";

export type HomeMode = {
  kind: "home";
  core: Core;
  connection: HomeConnection;
  /**
   * The window here as a view of this first mate, over the local door
   * (docs/view.md, "The window on the first mate's own computer"); none
   * with no window, or while the door could not open.
   */
  window: LocalWindow | null;
  /** Ends this Mac's own SSH connections to the computers it reaches that way, within their bound. */
  stopSsh: () => Promise<void>;
  detach: () => void;
  /**
   * Another kept first mate the window shows while this one keeps running
   * (docs/view.md, "Several first mates"); null while it shows this one.
   */
  shown: { id: string; view: ViewBackend } | null;
};
/** A view of one kept first mate, by its id on the list (`FirstMates`), with no core here. */
export type ViewMode = { kind: "view"; id: string; view: ViewBackend };
/**
 * The window opened while a command runs this computer's first mate in
 * another program (docs/run.md, "The window opened beside it"): a view of
 * it over its local door, with no core here (`BesideWindow`).
 */
export type BesideMode = {
  kind: "beside";
  beside: BesideWindow;
  /**
   * Another kept first mate the window shows while the command's first mate
   * keeps running, as `HomeMode.shown` (docs/view.md, "Several first mates").
   */
  shown: { id: string; view: ViewBackend } | null;
};

export type ShellOptions = {
  policy?: import("@core/policy/managedPolicy").ManagedPolicyOwner;
  joined: JoinedHome;
  /** This computer's key reminder, once the window's profile has one (`./keyReminders.ts`). */
  keyReminders?: () => WindowKeyReminders | null;
  /**
   * This user's work folder (docs/helper.md, "Where it keeps its data"): a
   * Mac that runs its home's work keeps its grant there, which this app
   * controls that home with, and one that joined here sets its work up
   * there, in the background. None when absent.
   */
  work?: {
    dataDir: string;
    background?: (setUp: {
      launcher: Launcher | null;
      app: string | null;
    }) => Promise<InBackground>;
    /** Where the app that runs now is (`process.execPath`), which the background starts. */
    appPath?: string;
  };
  /**
   * Starts this Mac's own core. A process starts it at most once.
   * `onHomeMoved` hears the first mate move to another computer.
   */
  startCore: (hooks?: { onHomeMoved?: (handOver: HomeHandOver | null) => void }) => Promise<Core>;
  /**
   * A first mate started by a command with no window ends its run once it
   * moved to another computer (docs/devices.md, "Moving the first mate"):
   * `moved` for good, with nothing here to start it again, or `restart`
   * for a move that failed after it stopped. Absent, the app starts again.
   */
  endRun?: (how: "moved" | "restart") => void;
  /**
   * A first mate started by a command with no window: it never opens a grant
   * waiting in the work folder, which only a window opens, following along
   * beside it, so the command and the window never both take it (docs/view.md,
   * "Following along").
   */
  headless?: boolean;
  /**
   * This computer's presence and idle time (./presence.ts), which the
   * window's program reads for the phone sender (./attendance.ts); absent,
   * the computer cannot tell, and someone is here while a window is in front.
   */
  presence?: () => AttendanceOptions["presence"];
  /** Serves a started core to paired devices, and to this computer's window through the local door. */
  startConnection: (core: Core) => HomeConnection;
  /**
   * The local door's folder, which the window reads to reach its first mate
   * over the connection (docs/connection.md, "The local door"). Absent, as
   * for a first mate started by a command with no window, nothing here
   * dials it and the core's pushes go straight to `broadcast`.
   */
  localDoor?: (core: Core) => string;
  /**
   * Opens the window's link through the local door, and how long the shell
   * waits for its first welcome before the window asks directly; tests stand in their own.
   */
  localWindow?: Pick<LocalWindowOptions, "link"> & { readyMs?: number };
  /**
   * A command runs this computer's first mate in another program
   * (docs/run.md, "The window opened beside it"): the window joins it over
   * its local door and this process starts no core.
   */
  beside?: BesideOptions;
  broadcast: (channel: PushChannel, payload: unknown) => void;
  /** Join by its address with no first mate here (`shellSignIn`); absent, such a computer joins by link alone. */
  signIn?: () => AddressSignIn;
  /** This Mac's Notification Center: a view posts the other Mac's cards here. */
  notifications: HostNotifications;
  /** This Mac's own name, which it joins another by. */
  deviceName: () => Promise<string>;
  /**
   * The version of Infinitary this app is, which its window's connection
   * tells the computer it controls (docs/devices.md, "Each copy's version").
   */
  appVersion?: string;
  /** What every window shows changed whole: each starts over. */
  restartWindows: () => void;
  /**
   * Starts the app again in a new process, for a core that already ran in
   * this one; `startHere` as this computer's own first mate, whatever
   * started the command the window stood beside (docs/run.md, "When the
   * command stops").
   */
  relaunch: (how?: { startHere?: boolean; letGoJob?: boolean }) => void;
  /** This Mac's own installed app's update checker, which a view answers its update notice from. */
  updates: UpdateChecker;
  /**
   * Opens a page in this computer's browser, for a view of a first mate
   * (`ViewBackendOptions.openPage`).
   */
  openPage?: (url: string) => Promise<void>;
  /** Where a view catches a sign-in's return (`ViewBackendOptions.returnHost`). */
  returnHost?: string;
  dialTailscale?: ClientTailscaleDialer;
  /** This Mac's approver of Secrets uses, made when it becomes a view (`ViewBackendOptions.approver`). */
  approver?: ViewBackendOptions["approver"];
  secretClipboard?: ViewBackendOptions["secretClipboard"];
  /** This computer's own system confirmation (`ViewBackendOptions.ownAuthentication`). */
  ownAuthentication?: ViewBackendOptions["ownAuthentication"];
  /** How a view hears its home's announcement (`ViewBackendOptions.find`). */
  findHome?: () => Promise<readonly string[]>;
  now?: () => number;
  /** Opens a view; tests stand in their own link. */
  view?: Pick<ViewBackendOptions, "link">;
  /** Whether this computer holds a private-network address, read in place of its own network in a development run. */
  privateNetwork?: () => boolean;
  /**
   * Whose keys this computer's keyboard presses (docs/keyboard.md, "Keys on
   * each system"): the app passes its desktop's; a Mac's when absent.
   */
  keySystem?: KeySystem;
};

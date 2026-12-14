import type { BrowserViewer } from "@core/browser/browserViews";
import type { HomeConnection } from "@core/connection/connection";
import type { AddressSignIn } from "@core/devices/addressSignIn";
import { thisDeviceUser } from "@core/devices/deviceUser";
import { dialHome, PairRefusedError } from "@core/devices/dial";
import { FirstMates, OWN, PRIMARY, runsWorkFor } from "@core/devices/firstMates";
import { JoinedHome } from "@core/devices/joinedHome";
import { reachShown } from "@core/devices/reachAnother";
import { workFromWindow } from "@core/helper/fromWindow";
import { homeDialOptions } from "@core/helper/route";
import type { Launcher } from "@core/helper/serviceLifecycle";
import type { InBackground } from "@core/helper/words";
import { setUpWork } from "@core/helper/workSetup";
import type { HomeHandOver } from "@core/homeMove/outgoing";
import { HOME_MOVING, setAsideRecord, WAY_BACK_KEY } from "@core/homeMove/record";
import type { HostNotifications } from "@core/host";
import type { Core } from "@core/index";
import { hostPlatform, hostPlatformProfile } from "@core/platform";
import type { ClientTailscaleDialer } from "@core/tailscale/clientDialer";
import type { UpdateChecker } from "@core/update/updateChecker";
import { COMPUTER, HERE } from "@shared/deviceNames";
import {
  type DeviceGrant,
  type JoinOutcome,
  linkDialingFirst,
  linkNamesPrivateToo,
  parsePairingLink,
  systemRunsWork,
  type ThisMac,
} from "@shared/devices";
import { replayedPointing } from "@shared/events";
import type { FirstMateReach, FirstMatesView } from "@shared/firstMates";
import type { CoreInvokeChannel, InvokeResponse, PushChannel } from "@shared/ipc";
import type { JoinAtAnswer, JoinAtOptions } from "@shared/joinByAddress";
import type { PanelFiles, PanelFilesRequest, PanelLibrary } from "@shared/personal/panelFiles";
import type { KeySystem } from "@shared/platform";
import type { WindowKeyReminders } from "@shared/windowAnswer";
import type { WorkSetupReport } from "@shared/workSetup";
import { Attendance, type AttendanceOptions } from "./attendance";
import { type BesideOptions, BesideWindow } from "./besideWindow";
import type { PictureSource } from "./frames/frameProtocol";
import { heard, type JoinRefusal, joinRefusal } from "./joinRefusals";
import { InstalledKeymap, type SizeCommandHandlers } from "./keyboard";
import { OwnLookOver } from "./ownLookOver";
import { PresenceWatch } from "./presenceWatch";
import { type OwnedRun, sameRun } from "./runCommand";
import { SwitchablePreferences } from "./shellLooks";
import { ShellTailscale } from "./shellTailscale";
import { LocalWindow, type LocalWindowOptions } from "./view/localWindow";
import { VIEW_PUSHES, ViewBackend, type ViewBackendOptions, WINDOW_LOOK } from "./view/viewBackend";
import { sizeCommands } from "./windowSize";
import { WorkGrant } from "./workGrant";

/**
 * The pushes about a first mate's own work - the ones a view shows from the
 * first mate it controls, an open card's draft, and its standby copies and
 * home move, which Settings -> Devices takes from any push - kept out of a
 * window showing another first mate.
 */
const FIRST_MATE_PUSHES: ReadonlySet<PushChannel> = new Set<PushChannel>([
  ...VIEW_PUSHES,
  "inf:cards:draft",
  "inf:standby:views",
  "inf:home-move:progress",
]);

/**
 * What this app is on its Mac, and the one place the rest of the main
 * process asks (docs/view.md). It holds Firstmate itself - its own core,
 * served to paired devices over the connection - or it controls Firstmate
 * on another Mac as a view, with no core at all. The window's calls, its
 * pushes, its look, its frames and its card pictures all go through here,
 * so nothing else in the main process reads a core directly.
 *
 * A computer keeps several first mates and its window shows one at a time
 * (docs/view.md, "Several first mates"). One that hosts its own first mate
 * keeps its core running while the window shows another over that one's
 * link; one with no first mate of its own is a view of whichever it shows.
 * Joining at a first launch where nothing was done yet switches in place as
 * it always has: the core stops and the window starts over as the other
 * Mac's. Leaving the last first mate, or being removed there, switches back:
 * the core starts - once per process, so a second start means relaunching
 * the app.
 */

type HomeMode = {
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
type ViewMode = { kind: "view"; id: string; view: ViewBackend };
/**
 * The window opened while a command runs this computer's first mate in
 * another program (docs/run.md, "The window opened beside it"): a view of
 * it over its local door, with no core here (`BesideWindow`).
 */
type BesideMode = { kind: "beside"; beside: BesideWindow };

export type ShellOptions = {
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
  /** What this computer confirms Take over with where the approver is not it (`ViewBackendOptions.takeOverAuthentication`). */
  takeOverAuthentication?: ViewBackendOptions["takeOverAuthentication"];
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

/**
 * Whether this computer may run its home's work (docs/devices.md, "Joining"):
 * a Mac, a Linux computer and a Windows PC all may.
 */
function runsWorkHere(): boolean {
  return systemRunsWork(hostPlatformProfile().system ?? undefined);
}

export class Shell {
  readonly preferences = new SwitchablePreferences();
  readonly tailscale: ShellTailscale;
  /** The window's keys, this computer's own whichever this app is (docs/keyboard.md). */
  readonly keymap: InstalledKeymap;
  /**
   * The size steps every window's keys, the View menu and command search
   * share: one queue, written through `dispatch` as the picker's choice is.
   */
  readonly size: SizeCommandHandlers = sizeCommands(this);
  readonly reachAt = (text: string) =>
    reachShown(text, this.firstMates, this.shownView(), this.options.work);
  private mode: HomeMode | ViewMode | BesideMode | null = null;
  /** Whether a window of this program is in front, as it last said (`windowFront`). */
  private inFront = false;
  /** Whether someone is at this computer for the phone sender; none in a program with no window. */
  private attendance: Attendance | null = null;
  /** The windows that hold words not yet sent, as each last said (`windowUnsent`). */
  private readonly unsent = new Set<number>();
  private coreStarted = false;
  /**
   * The times the window on this computer had to read everything again
   * after a gap in what its first mate told it (docs/view.md, "The window
   * on the first mate's own computer"), which the window follows as a
   * view's `caughtUp`.
   */
  private homeCaughtUp = 0;
  /** The times the window's link to its first mate came back after a drop, which the window follows. */
  private homeLinkBack = 0;
  private switching: Promise<void> | null = null;
  /**
   * This computer's own first mate while it starts: a home that hears it was
   * taken over as it starts steps down only once it holds its core, so its
   * record goes aside and its core stops.
   */
  private homing: Promise<void> | null = null;
  /** This Mac's checks of its work half, for the window open now (`checkWork`). */
  private workChecks: {
    view: ViewBackend | null;
    connected: boolean;
    running: Promise<void> | null;
    again: boolean;
  } = { view: null, connected: false, running: null, again: false };
  /** The link Join by its address asked for, held in memory until the captain's yes or Cancel. */
  private held: { link: string; host: string | null } | null = null;
  private readonly now: () => number;
  /** The first mates this computer keeps (docs/view.md, "Several first mates"). */
  readonly firstMates: FirstMates;
  /**
   * The link to each kept first mate, by its id, the shown one's included
   * (docs/view.md, "Several first mates"): opened once and kept while the
   * app runs, so its cards notify here whichever first mate the window shows.
   */
  private readonly links = new Map<string, ViewBackend>();
  /** Each link's reach as the list last said it, so only a change is pushed again. */
  private readonly reachTold = new Map<string, FirstMateReach>();
  private readonly workGrant: WorkGrant;
  /** This computer's own name, once read, which its own first mate's row says. */
  private ownName: string | null = null;
  /** What `keepsOthers` last answered, which the list carries for the join question's words. */
  private keepsNow = false;
  /** A Join by its address step under way, so a second waits for none. */
  private signingIn = false;

  constructor(private readonly options: ShellOptions) {
    this.tailscale = new ShellTailscale(() => this.mode, options);
    this.now = options.now ?? Date.now;
    this.keymap = new InstalledKeymap(this.preferences, options.keySystem ?? "mac");
    this.firstMates = new FirstMates(options.joined.folder());
    this.workGrant = new WorkGrant({
      workDir: options.work?.dataDir,
      joined: options.joined,
      firstMates: this.firstMates,
    });
  }

  /**
   * Starts as whatever this app was: a view of the Mac it joined, or this
   * Mac's own Firstmate. A core that cannot start (saved data from a newer
   * version) throws, as `startCore` does.
   */
  async start(): Promise<void> {
    if (!this.options.headless) {
      const attendance = new Attendance({
        // A computer that cannot tell: someone is here while a window is in front.
        presence: this.options.presence?.() ?? new PresenceWatch(false),
        postsNotices: () => this.options.notifications.supported(),
        now: this.now,
      });
      attendance.front(this.inFront);
      attendance.listen((here) => this.tellHere(here));
      attendance.start();
      this.attendance = attendance;
    }
    if (this.options.beside) {
      await this.becomeBeside(this.options.beside);
      return;
    }
    this.firstMates.tidy();
    void this.readOwnName();
    const list = this.firstMates.read();
    // A grant the work keeps opens the window as that home's view, as it
    // always has for a computer added by a command or its address, unless this
    // window kept its own first mate when that grant came (`WorkGrant.waiting`).
    // A first mate started by a command never opens it: only a window does.
    if (!list.own) {
      const joined = this.options.joined.read();
      if (joined) this.workGrant.follow(joined);
      this.becomeView(list.shown);
      this.openLinks();
      return;
    }
    const fromWork = this.options.headless ? null : this.workGrant.open();
    if (fromWork) {
      this.workGrant.follow(fromWork);
      this.becomeView(PRIMARY);
      this.openLinks();
      return;
    }
    await this.becomeHome();
    // The window opens on the first mate it showed last; never by itself on another.
    if (!this.options.headless && list.shown !== OWN && this.mode?.kind === "home") {
      this.mode.shown = { id: list.shown, view: this.linkFor(list.shown) };
      this.followLook();
    }
    this.openLinks();
  }

  core(): Core | null {
    return this.mode?.kind === "home" ? this.mode.core : null;
  }

  /** The kept first mate the window shows, with its id, or null while it shows this computer's own. */
  private shownView(): { id: string; view: ViewBackend } | null {
    const mode = this.mode;
    if (mode?.kind === "view") return { id: mode.id, view: mode.view };
    if (mode?.kind === "home") return mode.shown;
    return null;
  }

  /** Whether the window shows another first mate than this computer's own running here. */
  showsAnother(): boolean {
    return this.mode?.kind === "home" && this.mode.shown !== null;
  }

  /**
   * This computer's own first mate's notifications (docs/view.md, "Several
   * first mates"): while the window shows another, its window is not this
   * one's, so it posts its cards as it does with no window in front, and a
   * click shows it again before its card opens.
   */
  readonly ownNotifications: HostNotifications = {
    supported: () => this.options.notifications.supported(),
    focused: () => this.options.notifications.focused() && !this.showsAnother(),
    show: (notification) =>
      this.options.notifications.show({
        ...notification,
        ...this.subtitleOf(OWN),
        opening: this.openerOf(OWN),
      }),
  };

  /**
   * One kept first mate's notifications (docs/view.md, "Notifications"): the
   * shown one's stay quiet while a window here has the focus, as ever; one
   * the window does not show posts with the window in front too, since its
   * window is not that one, and a click shows it before its card opens.
   */
  private notificationsOf(id: string, link: () => ViewBackend): HostNotifications {
    const host = this.options.notifications;
    const shown = () => this.shownView()?.view === link();
    return {
      supported: () => host.supported(),
      focused: () => shown() && host.focused(),
      show: (notification) =>
        host.show({ ...notification, ...this.subtitleOf(id), opening: this.openerOf(id, link) }),
    };
  }

  /**
   * What a notification's click does first: shows its first mate, when the
   * window shows another then. It is read at the click, not when the card
   * posted, since the window may have switched between the two; it answers
   * whether the windows started over, false when nothing changed.
   */
  private openerOf(id: string, link?: () => ViewBackend): () => Promise<boolean> {
    return async () => {
      if (id === OWN) return this.showsAnother() ? this.show(OWN) : false;
      const open = this.links.get(id);
      return open !== undefined && open === link?.() && this.shownView()?.view !== open
        ? this.show(id)
        : false;
    };
  }

  /** Which first mate a notification is from, named while this computer keeps more than one. */
  private subtitleOf(id: string): { subtitle?: string } {
    const list = this.firstMates.read();
    if (list.entries.length + (list.own ? 1 : 0) < 2) return {};
    if (id === OWN) return { subtitle: this.ownName ?? HERE.This };
    const said = this.links.get(id)?.thisMac();
    const name =
      said?.role === "view" ? said.name : (this.firstMates.store(id).read()?.name ?? null);
    return name ? { subtitle: name } : {};
  }

  thisMac(): ThisMac {
    const shown = this.shownView();
    if (shown) return this.keptMac(shown.id, shown.view.thisMac());
    const beside = this.mode?.kind === "beside";
    const command = this.mode?.kind === "beside" ? this.mode.beside.notice() : null;
    const workFor = this.ownShown() ? this.workGrant.controlSaid() : null;
    return {
      role: "home",
      left: this.options.joined.left(),
      ...(workFor ? { workFor } : {}),
      ...(this.homeCaughtUp ? { caughtUp: this.homeCaughtUp } : {}),
      ...(this.homeLinkBack ? { linkBack: this.homeLinkBack } : {}),
      ...(command ? { command } : {}),
      ...(beside ? { byCommand: true as const } : {}),
    };
  }

  /**
   * Control it from here, in this own window once the first mate its work
   * runs for turned its Can control back on (docs/view.md, "A computer that
   * cannot control"): the window follows that grant with no new link, even
   * one it kept its own first mate beside, which a launch never adopts.
   */
  async controlFromHere(): Promise<boolean> {
    const joined = this.ownShown() && !this.switching ? this.workGrant.open(true) : null;
    if (!joined) return false;
    this.workGrant.follow(joined);
    return this.show(PRIMARY);
  }

  /** Whether this window shows this computer's own first mate, in a window of its own. */
  private ownShown(): boolean {
    return this.mode?.kind === "home" && !this.mode.shown && !this.options.headless;
  }

  /**
   * Stop, in Settings → General, beside a command (docs/run.md, "Quit and
   * Stop"): its first mate and crew stop cleanly until the person starts
   * Infinitary again. False where the window runs no first mate beside one.
   */
  stopCommand(): boolean {
    return this.mode?.kind === "beside" ? this.mode.beside.stop() : false;
  }

  /**
   * Whether this window's own Reset Infinitary runs here (docs/reset.md): as
   * this computer's own first mate or beside its command. A view of another
   * computer's first mate asks that computer first (`ResetAsk` "of-home").
   */
  resettable(): boolean {
    return (this.mode?.kind === "home" && !this.mode.shown) || this.mode?.kind === "beside";
  }

  /**
   * Whether this window controls another computer's first mate, whose own
   * reset its Reset Infinitary row asks before this computer resets itself
   * (docs/reset.md, "From a computer that controls the first mate").
   */
  controlsAnother(): boolean {
    return this.shownView() !== null;
  }

  /**
   * Reset Infinitary's last step before the app starts again: this
   * computer's first mate stops - beside a command, whichever run holds
   * the folder, with its starter let go for good - so nothing writes the
   * folder the next start wipes.
   */
  async stopForReset(): Promise<void> {
    await this.stopHome();
  }

  /**
   * Start it here, on the notice over the window opened beside a command
   * that stopped (docs/run.md, "When the command stops"): the app starts
   * again as this computer's own first mate. False when nothing offers it.
   */
  startHere(): boolean {
    // A join under way stops no command it did not name, so none starts meanwhile.
    if (this.switching) return false;
    return this.mode?.kind === "beside" ? this.mode.beside.startHere() : false;
  }

  /**
   * Restart it, on the notice over the window opened beside a command that
   * runs and does not answer (docs/run.md, "A command that runs and does
   * not answer"): the command is ended by force and started again. False
   * when nothing offers it.
   */
  restartCommand(): boolean {
    if (this.switching) return false;
    return this.mode?.kind === "beside" ? this.mode.beside.restartCommand() : false;
  }

  /**
   * This program's own update is about to replace the copy and restart
   * it: the first mate a command started ends with its crew's work saved
   * (docs/alpha.md, "Saving work before an update").
   */
  async updateReplacing(): Promise<void> {
    if (this.mode?.kind === "beside") await this.mode.beside.replacing();
  }

  async dispatch<C extends CoreInvokeChannel>(
    channel: C,
    rawArgs: unknown[],
    viewer?: BrowserViewer,
  ): Promise<InvokeResponse<C>> {
    const mode = this.mode;
    if (!mode) throw new Error("Infinitary is still starting.");
    // Another first mate shown: its requests go over its link, but for this
    // computer's one look and the own list it shows, which its own first mate keeps.
    if (mode.kind === "home" && mode.shown && !WINDOW_LOOK.has(channel))
      return mode.shown.view.dispatch(channel, rawArgs, viewer);
    if (mode.kind === "home" && mode.shown && channel === "inf:shell:preferences")
      return this.preferences.get() as InvokeResponse<C>;
    if (mode.kind === "home")
      return mode.window
        ? mode.window.dispatch(channel, rawArgs, viewer)
        : mode.core.dispatch(channel, rawArgs, { kind: "captain" }, viewer);
    if (mode.kind === "beside") return mode.beside.dispatch(channel, rawArgs, viewer);
    return mode.view.dispatch(channel, rawArgs, viewer);
  }

  /**
   * Joins Firstmate on another Mac with a pasted link (docs/view.md): uses
   * the link once, keeps the grant, and starts every window over as the
   * other Mac's. Where a join keeps the others (`keepsOthers`), this Mac's
   * own Firstmate and every kept first mate stay; otherwise its own
   * Firstmate stops, as at a first launch. Joined as a Mac, this Mac
   * also runs that Mac's work: the work folder keeps the same grant and the
   * work starts in the background. A refusal changes nothing here. Beside
   * a command this window starts, that command's first mate is this Mac's
   * own: it stops, and nothing starts it again (docs/run.md, "Joining
   * another computer"). Beside a boot entry, which would start it again, it
   * is refused.
   */
  async join(text: string): Promise<JoinOutcome> {
    // Beside a command, the run this window's starter owns now: only it stops.
    // A view stops nothing: it keeps the first mate it shows and joins one more.
    const view = this.mode?.kind === "view";
    const target = view ? null : this.joinTarget();
    if ((!view && !target) || this.switching) return { ok: false, refused: "other" };
    let kind: string;
    try {
      kind = parsePairingLink(text).kind;
    } catch {
      return { ok: false, refused: "not-a-link" };
    }
    // A link for another user on that Mac is not for Firstmate here.
    if (kind !== "mac" && kind !== "view") return { ok: false, refused: "kind" };
    if (await this.keepsOthers()) return this.joinKeeping(text, kind);
    if (!target || this.switching) return { ok: false, refused: "other" };
    // The claim begins the switch, so a second join asked meanwhile is
    // refused, never run beside this one into a second view.
    const claimed = this.claim(text, kind).then(heard);
    this.switching = claimed.then(() => undefined);
    const grant = await claimed;
    if ("refused" in grant) {
      this.switching = null;
      return { ok: false, refused: grant.refused };
    }
    const joinedAt = this.now();
    this.firstMates.joinAsTop(grant, joinedAt);
    // Its work is set up as the window starts over as the other Mac's (`checkWork`).
    void this.switchToView(target.owned).catch((error: unknown) =>
      console.warn(`[shell] could not open as the computer joined: ${String(error)}`),
    );
    return { ok: true };
  }

  /**
   * Whether a join keeps what this computer has (docs/view.md, "Several first
   * mates"): a view of another first mate keeps it, and so does this
   * computer's own first mate once anything was done with it (no turn,
   * sign-in, connection, ask, task, card or project: `FirstRunView.untouched`).
   * At a first launch where nothing was done yet, and beside a command, a
   * join replaces this computer's own first mate as it always has.
   */
  private async keepsOthers(): Promise<boolean> {
    const mode = this.mode;
    if (mode?.kind === "view") return true;
    if (mode?.kind !== "home") return false;
    if (mode.shown) return true;
    const firstRun = await this.dispatch("inf:app:first-run", []).catch(() => null);
    return firstRun?.untouched !== true;
  }

  /**
   * Joins one more first mate and shows it, keeping every other kept first
   * mate and this computer's own running (docs/view.md, "Several first
   * mates"). This computer only controls it: it hosts its own first mate or
   * runs work for another, and an account runs work for at most one.
   */
  private async joinKeeping(text: string, kind: "mac" | "view"): Promise<JoinOutcome> {
    const claimed = this.claimKeeping(text, kind);
    this.switching = claimed.then(() => undefined);
    const grant = await claimed;
    this.switching = null;
    if ("refused" in grant) return { ok: false, refused: grant.refused };
    const id = this.firstMates.add(grant, this.now());
    void this.showNow(id).catch((error: unknown) =>
      console.warn(`[shell] could not show the first mate joined: ${String(error)}`),
    );
    return { ok: true };
  }

  /**
   * Uses a pasted link once as a computer that only controls. A first mate
   * from before that field refuses it as malformed before spending the link
   * (docs/devices.md, "A computer that only controls"): the link is used
   * again as before, and the shell sets no work up for that first mate here.
   */
  private async claimKeeping(
    text: string,
    kind: "mac" | "view",
  ): Promise<DeviceGrant | { ok: false; refused: JoinRefusal }> {
    const controlled = await this.claim(text, kind, true);
    if (!("refused" in controlled) || controlled.refused !== "malformed") return heard(controlled);
    return heard(await this.claim(text, kind));
  }

  /** Uses a pasted link once, or says why it did not join. */
  private async claim(
    text: string,
    kind: "mac" | "view",
    controls = false,
  ): Promise<DeviceGrant | { ok: false; refused: JoinRefusal | "malformed" }> {
    try {
      // A link for a Mac: it joins with its window, and the work that may
      // run here runs as this user. An older Mac's link for a view hears neither.
      const user =
        kind === "mac"
          ? await thisDeviceUser({ platform: hostPlatform(), getuid: process.getuid })
          : null;
      if (kind === "mac" && !user) return { ok: false, refused: "other" };
      // A Windows PC says so: a home from before Windows ran work lists it
      // as one that only controls, and sets nothing up for work there
      // (docs/devices.md, "Joining").
      const system = hostPlatformProfile().system;
      return await this.tailscale.claimLink(text, {
        kind,
        name: await this.options.deviceName(),
        ...(user ? { window: true as const, user } : {}),
        ...(system === "windows" || (system && !runsWorkHere()) ? { system } : {}),
        ...(controls ? { controls: true as const } : {}),
      });
    } catch (error) {
      if (controls && error instanceof PairRefusedError && error.refused === "malformed")
        return { ok: false, refused: "malformed" };
      return { ok: false, refused: joinRefusal(error) };
    }
  }

  /**
   * What joining would stop here, read once so the check, the stop and the
   * window's answer name the same run (docs/run.md, "Joining another
   * computer"): this app's own first mate (no `owned`), or beside a command
   * this window starts, the run its own agent started, or `owned: null`
   * while none runs, which stops no run however one starts meanwhile
   * (`BesideWindow.joinState`). "starting" while a command this window
   * started or restarted has not welcomed it, "outside" beside one the
   * records say runs that it does not own, and "unknown" while they cannot
   * be read, where joining is refused, as it is in a view.
   */
  private joinState(): { owned?: OwnedRun | null } | "starting" | "outside" | "unknown" | "view" {
    const mode = this.mode;
    if (mode?.kind === "home") return {};
    if (mode?.kind === "beside") return mode.beside.joinState();
    return "view";
  }

  /** The join target, or null where joining is refused (`joinState`). */
  private joinTarget(): { owned?: OwnedRun | null } | null {
    const state = this.joinState();
    return typeof state === "object" ? state : null;
  }

  /**
   * Whether this app's first mate answers Join by its address and following
   * along here: as this computer's own, or beside the run its own agent
   * started; never while no command runs, which has no first mate to ask,
   * nor beside one started by hand, which joining would stop.
   */
  private joinable(): boolean {
    const target = this.joinTarget();
    return target !== null && target.owned !== null;
  }

  /**
   * One step of Join by its address (docs/view.md, "Joining by its
   * address"): this computer's first mate asks the computer at `address`
   * for a one-use link over the person's own SSH - this app's own core, or
   * beside a command this window starts, the command's first mate, which
   * keeps this computer's SSH trust; on a computer with no first mate of its
   * own, the shell, with the sign-in it keeps. Once it has one, the link stays here,
   * never in the window, and the window asks the paste path's question.
   */
  async joinAt(address: string, options: JoinAtOptions = {}): Promise<JoinAtAnswer> {
    this.held = null;
    const mode = this.mode;
    if (!mode || this.switching || this.signingIn) return { refused: "failed" };
    const signIn = mode.kind === "view" ? (this.options.signIn?.() ?? null) : null;
    const ask =
      mode.kind === "home" && this.joinable()
        ? () => mode.core.services.remoteLogin.linkAt(address, { ...options, reach: true })
        : mode.kind === "beside" && this.joinable()
          ? () => mode.beside.linkAt(address, options)
          : signIn
            ? // With no first mate here, no link this computer made can come back.
              () => signIn.linkAt(address, { ...options, reach: true }, null)
            : null;
    if (!ask) return { refused: "failed" };
    this.signingIn = true;
    const answer = await ask().finally(() => {
      this.signingIn = false;
    });
    if (!("link" in answer)) return answer;
    const link = parsePairingLink(answer.link);
    // A link for another user there is not for Firstmate here.
    if (link.kind !== "mac" && link.kind !== "view") return { refused: "no-link" };
    this.held = answer;
    // A join that keeps this computer's own first mate only controls the other.
    const keeps = await this.keepsOthers();
    return {
      asks: "join",
      runsWork: link.kind === "mac" && runsWorkHere() && !keeps,
      alsoPrivate: linkNamesPrivateToo(link),
    };
  }

  /**
   * The captain's answer to the paste path's question after Join by its
   * address: join with the held link exactly as a pasted one, dialing first
   * the host their SSH reached, or forget it.
   */
  async joinHeld(choice: "join" | "forget"): Promise<JoinOutcome> {
    const held = this.held;
    this.held = null;
    if (choice === "forget" || !held) return { ok: false, refused: "other" };
    return this.join(linkDialingFirst(held.link, held.host));
  }

  /**
   * Following along at first launch (docs/view.md, "A Mac that runs work"):
   * while this computer's first launch is still up and nothing has been
   * done here, a home that added it by its address left its grant in the
   * work folder, and the window opens it now with no relaunch, stopping the
   * empty first mate beside it as `join` does. False when nothing changed.
   */
  async followAdded(): Promise<boolean> {
    // Beside a command, only the run this window's starter owns stops by itself.
    const target = this.joinTarget();
    // While no command runs there is no first mate to ask whether anything was done here.
    if (!target || target.owned === null || this.switching || !this.options.work) return false;
    // A window that shows another first mate keeps its own: something was done here.
    if (this.showsAnother()) return false;
    // Only a grant waiting asks the first mate anything: most polls find none.
    const waiting = this.workGrant.waiting();
    if (!waiting) return false;
    const firstRun = await this.dispatch("inf:app:first-run", []).catch(() => null);
    // Only a profile with nothing done here: no turn, sign-in, connection,
    // ask, task, card or project (`FirstRunView.untouched`). A profile with
    // something done keeps its own first mate, after a restart too.
    if (firstRun && firstRun.untouched !== true)
      this.options.joined.keepOwn(waiting.grant.deviceId);
    if (firstRun?.untouched !== true) return false;
    // Asked again after the wait: a join, a switch or another run may have started meanwhile.
    const again = this.joinTarget();
    if (
      !again ||
      again.owned === null ||
      this.switching ||
      ((target.owned || again.owned) && !sameRun(again.owned, target.owned))
    )
      return false;
    const joined = this.workGrant.open();
    if (!joined) return false;
    this.workGrant.follow(joined);
    void this.switchToView(target.owned).catch((error: unknown) =>
      console.warn(`[shell] could not open as the computer joined: ${String(error)}`),
    );
    return true;
  }

  /**
   * What this window does once its first mate's computer adds it: `follows`
   * when it would follow along (`followAdded`), able to join with this
   * computer's work; `joins` when Join by its address works here: as its
   * own first mate, or beside a command its starter owns, never one started
   * by hand (`joinable`); `pastes` when Paste its link works, which a
   * window that starts the command also may while none runs; and `outside`
   * only beside a command this window does not own, never while one it
   * started is still starting. The window promises only these.
   */
  followsAdded(): { follows: boolean; joins: boolean; pastes: boolean; outside: boolean } {
    // One reading for all four, so they never describe two different commands.
    const state = this.joinState();
    const target = typeof state === "object" ? state : null;
    const joins = target !== null && target.owned !== null;
    return {
      follows: joins && Boolean(this.options.work),
      joins,
      pastes: target !== null,
      outside: state === "outside",
    };
  }

  /**
   * Leave (docs/view.md): tells the shown first mate's computer when it is in
   * reach and forgets that one alone (`forget`).
   */
  async leave(): Promise<void> {
    const shown = this.shownView();
    if (!shown || this.switching) return;
    const said = shown.view.thisMac();
    await shown.view.leave();
    await this.forget(shown.id, "left", said);
  }

  /**
   * Forgets one kept first mate, left here or removed there, and leaves every
   * other kept first mate's grant as it was (docs/view.md, "Several first
   * mates"). A window that showed it shows the most recently shown other,
   * else this computer's own, else its own first launch. Leaving the first
   * mate this computer runs work for stops that work, as it always has.
   */
  private async forget(id: string, reason: "left" | "removed", said: ThisMac): Promise<void> {
    const name = said.role === "view" ? said.name : `the other ${COMPUTER.one}`;
    const next = this.firstMates.leave(id, { name, reason, at: this.now() });
    const mode = this.mode;
    if (mode?.kind === "home" && mode.shown?.id === id) {
      await this.switchTo(async () => {
        this.dropLink(id);
        mode.shown = next === OWN ? null : { id: next, view: this.linkFor(next) };
        this.followLook();
      });
      return;
    }
    if (mode?.kind === "view" && mode.id === id) {
      await this.switchTo(async () => {
        this.dropLink(id);
        if (next === OWN) await this.tailscale.stopView().then(() => this.becomeHomeAgain());
        else this.becomeView(next);
      });
      return;
    }
    // One the window does not show goes with no start-over.
    this.dropLink(id);
    this.tellFirstMates();
  }

  /**
   * Shows another kept first mate, or this computer's own (docs/view.md,
   * "Several first mates"): the shown link goes to the background, the list
   * keeps the choice, and the window starts over on the one chosen, over the
   * link already open to it. This computer's own core never stops. False when it is not one this computer keeps, or while a
   * join or another switch is under way.
   */
  async show(id: string): Promise<boolean> {
    const mode = this.mode;
    if (this.switching || !mode || mode.kind === "beside") return false;
    const current = this.shownView()?.id ?? OWN;
    if (id === current) return true;
    if (!this.firstMates.show(id, this.now())) return false;
    await this.showNow(id);
    return true;
  }

  /** Switches the window to a kept first mate, or this computer's own, as `show` and a join do. */
  private showNow(id: string): Promise<void> {
    const mode = this.mode;
    if (mode?.kind === "home")
      return this.switchTo(async () => {
        // Answer the window first; the switch starts it over.
        await new Promise<void>((resolve) => setImmediate(resolve));
        const before = mode.shown?.view ?? null;
        mode.shown = id === OWN ? null : { id, view: this.linkFor(id) };
        if (before) this.toBackground(before);
        this.followLook();
      });
    if (mode?.kind === "view")
      return this.switchTo(async () => {
        await new Promise<void>((resolve) => setImmediate(resolve));
        const before = mode.view;
        this.becomeView(id);
        this.toBackground(before);
      });
    return Promise.resolve();
  }

  /**
   * The link to one kept first mate, opened the first time it is asked for
   * and kept after (docs/view.md, "Several first mates"): showing one already
   * connected needs no new dial. `shown` says whether the window shows it.
   */
  private linkFor(id: string, shown = true): ViewBackend {
    const open = this.links.get(id);
    if (open) {
      open.showing(shown);
      if (shown) {
        open.front(this.inFront);
        // Shown, its reach is no row's mark; the next time it is in the background, any is news.
        this.reachTold.delete(id);
      }
      return open;
    }
    const link = this.makeView(id, { background: !shown });
    this.links.set(id, link);
    return link;
  }

  /**
   * Opens a link to each kept first mate that has none, as the app starts
   * and after a join that began again from one first mate. A run with no
   * window, and the window beside a command, show no other first mate and
   * keep none.
   */
  private openLinks(): void {
    const mode = this.mode;
    if (this.options.headless || !mode || mode.kind === "beside") return;
    const shown = this.shownView()?.id;
    for (const { id } of this.firstMates.kept())
      if (id !== shown && !this.links.has(id)) this.linkFor(id, false);
    this.tellFirstMates();
  }

  /** A link the window no longer shows: its first mate hears the window is not in front. */
  private toBackground(link: ViewBackend): void {
    link.showing(false);
    link.front(false);
  }

  /** Ends one kept first mate's link, for Leave, a removal, or this app stopping. */
  private dropLink(id: string): void {
    this.links.get(id)?.dispose();
    this.links.delete(id);
    this.reachTold.delete(id);
  }

  private dropLinks(): void {
    for (const id of [...this.links.keys()]) this.dropLink(id);
  }

  /**
   * Whether a kept first mate the window does not show answers from here,
   * as its own link says (docs/view.md, "Several first mates"): `checking`
   * while it dials, `answers` once welcomed, `not-answering` after it lost it,
   * `cannot-control` from its refusal of this computer's control until it
   * lets the link in again, its retries included.
   */
  private reachOf(id: string): FirstMateReach {
    const said = this.links.get(id)?.thisMac();
    if (said?.role === "view" && said.controlOff) return "cannot-control";
    if (said?.role !== "view" || said.contact === "reaching") return "checking";
    return said.contact === "in-reach" ? "answers" : "not-answering";
  }

  /**
   * Each kept first mate, as the switcher and Settings → Devices list them
   * (docs/view.md, "Several first mates"): this computer's own first, where
   * it hosts one, then each kept one with how its link answers now.
   */
  firstMatesView(): FirstMatesView {
    const list = this.firstMates.read();
    const shown = this.shownView()?.id ?? OWN;
    const rows: FirstMatesView["rows"] = [];
    if (list.own)
      rows.push({
        id: OWN,
        name: this.ownName ?? HERE.This,
        own: true,
        reach: shown === OWN ? "shown" : "answers",
        runsWork: false,
        listedAsWork: false,
      });
    const kept = this.firstMates.kept();
    const working = runsWorkFor(
      list,
      (id) => kept.find((each) => each.id === id)?.record.grant.kind ?? null,
    );
    for (const { id, record } of kept) {
      const runsWork = working.includes(id);
      rows.push({
        id,
        name: record.name ?? record.grant.at,
        own: false,
        reach: id === shown ? "shown" : this.reachOf(id),
        runsWork,
        listedAsWork: !runsWork && record.grant.kind === "mac",
      });
    }
    return {
      shown,
      rows,
      joinsByAddress:
        (this.mode?.kind === "home" && this.joinable()) ||
        (this.mode?.kind === "view" && this.options.signIn !== undefined),
      keeps: this.keepsNow,
    };
  }

  /** The list as `firstMatesView` says it, with whether a join keeps the others read again now. */
  async readFirstMates(): Promise<FirstMatesView> {
    this.keepsNow = await this.keepsOthers();
    return this.firstMatesView();
  }

  private tellFirstMates(): void {
    this.options.broadcast("inf:devices:first-mates", this.firstMatesView());
  }

  private async readOwnName(): Promise<void> {
    try {
      this.ownName = await this.options.deviceName();
    } catch {
      return;
    }
    this.tellFirstMates();
  }

  /**
   * A kept first mate's state as the window reads it: one this computer only
   * controls offers neither its work notice nor Take over, which stay with
   * the first mate this computer runs work for (docs/view.md, "Several first mates").
   */
  private keptMac(id: string, mac: ThisMac): ThisMac {
    if (id === PRIMARY || mac.role !== "view") return mac;
    const { workSetup: _workSetup, takeOver: _takeOver, ...rest } = mac;
    return { ...rest, runsWork: false };
  }

  /** The window's look: this computer's own first mate's, with the shown one's panels switch. */
  private followLook(): void {
    const mode = this.mode;
    if (mode?.kind !== "home") return;
    const own = mode.core.services.preferences;
    this.preferences.use(mode.shown ? new OwnLookOver(own, mode.shown.view.look) : own);
  }

  /**
   * Take over: this Mac becomes the first mate's computer from the copy it
   * keeps, while that computer is out of reach (docs/devices.md, "Taking
   * over"). On success the window starts over as its own first mate.
   */
  async takeOver(): Promise<{ ok: boolean; text: string }> {
    const mode = this.mode;
    // Take over stays with the first mate this computer runs work for.
    if (mode?.kind !== "view" || mode.id !== PRIMARY || this.switching)
      return { ok: false, text: "This Mac cannot take over now." };
    return mode.view.takeOver();
  }

  /** Whether the window may hear the microphone: voice stays on the Mac where Firstmate lives. */
  dictationEnabled(): boolean {
    if (this.mode?.kind === "beside") return this.mode.beside.dictationEnabled();
    if (this.showsAnother()) return false;
    const core = this.core();
    return core ? core.services.settings.getDictation().enabled : false;
  }

  /**
   * The window was focused: a stale allowance reading is refreshed on the
   * Mac that holds it. That reading observes any login switched meanwhile.
   */
  windowFocused(): void {
    if (this.mode?.kind === "beside") this.mode.beside.focused();
    const core = this.core();
    core?.services.quota.onWindowFocus();
  }

  /**
   * A window of this program came to the front or left it. A first mate in
   * this same program sees its own windows; one a command started, or one
   * on another Mac, hears it, so it pushes no card to a phone meanwhile
   * (docs/phone-push.md). Kept here for the next first mate this window follows.
   * A window whose work could not start checks it again as it comes back to
   * the front, so a trip to System Settings clears its notice
   * (docs/view.md, "Setting its work up again").
   */
  windowFront(inFront: boolean): void {
    this.inFront = inFront;
    // What the work last heard of this computer's Can control is read again as the window comes forward.
    if (inFront && this.ownShown()) this.options.broadcast("inf:devices:this-mac", this.thisMac());
    if (this.mode?.kind === "beside") this.mode.beside.front(inFront);
    this.attendance?.front(inFront);
    // Only the shown first mate's window is this one: every other kept one's stays out of the front.
    if (this.mode?.kind === "home") this.mode.shown?.view.front(inFront);
    if (this.mode?.kind === "view") {
      const view = this.mode.view;
      view.front(inFront);
      const here = view.thisMac();
      if (inFront && here.role === "view" && here.workSetup?.state === "blocked")
        void this.checkWork();
    }
  }

  /**
   * Whether someone is at this computer changed (./attendance.ts): a first
   * mate in this program takes it from here, and one a command started, or
   * one on another Mac, hears it (docs/phone-push.md, "When the computer sends").
   */
  private tellHere(here: boolean): void {
    const mode = this.mode;
    if (mode?.kind === "home") mode.core.services.someoneHere.own(here);
    if (mode?.kind === "beside") mode.beside.here(here);
    // Every kept first mate's link, shown or not: someone here sees its cards here either way.
    for (const link of this.links.values()) link.here(here);
  }

  /**
   * A window said whether it holds words not yet sent, or closed (docs/view.md,
   * "Following the home's version"): an app catching up with the computer it
   * controls starts again only while none does.
   */
  windowUnsent(windowId: number, holds: boolean): void {
    if (holds) this.unsent.add(windowId);
    else this.unsent.delete(windowId);
    if (!holds) this.shownView()?.view.noticed();
  }

  /** The Mac woke. */
  resumed(): void {
    const core = this.core();
    core?.services.quota.onResumed();
    // Each computer out of reach over this Mac's own SSH is tried at once.
    core?.services.sshConnections.resume();
    core?.services.resetFarewells.resume();
  }

  /** The Mac goes to sleep: no SSH connection is tried until it wakes. */
  suspended(): void {
    this.core()?.services.sshConnections.suspend();
    // Each device hears it first, so a computer that keeps a copy says the home slept.
    void this.core()?.services.workDevices.tellGoodbye();
  }

  /** Where a card picture's, recording's or project font's bytes come from now. */
  pictures(): PictureSource {
    const mode = this.mode;
    const shown = this.shownView();
    if (shown) {
      const { view } = shown;
      return {
        fetch: (fileName: string) => view.picture(fileName),
        fetchMedia: (fileName: string, offset: number, length: number) =>
          view.recordingPiece(fileName, offset, length),
        fetchTypeface: (fileName: string) => view.typeface(fileName),
      };
    }
    if (mode?.kind === "beside") return { root: mode.beside.crewmatesDir() };
    return { root: mode?.kind === "home" ? mode.core.paths.crewmatesDir : "" };
  }

  /**
   * A panel's built files, its own or one the captain added, as the first
   * mate answers them: asked the way every core request is, so the window
   * on the first mate's own computer, the window opened beside a first mate
   * a command started and a window on another computer draw the same panel
   * (docs/view.md, "Panels in every window").
   */
  panelFiles(request: PanelFilesRequest): Promise<PanelFiles> {
    return this.dispatch("inf:plugins:files", [request]);
  }

  /**
   * The first mate's panel library at the version a panel's files were
   * built for, asked as a phone asks it, for a window on another version
   * (docs/view.md, "Panels in every window"). Null when the first mate is
   * not on that version.
   */
  panelLibrary(version: string): Promise<PanelLibrary> {
    return this.dispatch("inf:plugins:library", [{ version }]);
  }

  /** Stops whatever this app is running, for a quit. */
  async dispose(): Promise<void> {
    // A start still going on finishes first, so its first mate is stopped too.
    await this.homing;
    await this.switching;
    const mode = this.mode;
    this.mode = null;
    this.attendance?.stop();
    this.dropLinks();
    if (mode?.kind === "view") await this.tailscale.stopView();
    if (mode?.kind === "beside") mode.beside.close();
    if (mode?.kind === "home") {
      mode.detach();
      mode.window?.close();
      await closeHome(mode);
    }
  }

  private async becomeHome(): Promise<void> {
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
      direct ??= core.events.subscribe((channel, payload) => this.ownPush(channel, payload));
    };
    let window: LocalWindow | null = null;
    if (door) {
      await connection.settled();
      if (connection.localDoor()) {
        const opened: LocalWindow = new LocalWindow({
          door,
          // An old ask to point the window, sent again after a drop, moves nobody.
          broadcast: (channel, payload, replayed) => {
            if (!replayedPointing(channel, payload, replayed)) this.ownPush(channel, payload);
          },
          ...(this.options.keyReminders ? { keyReminders: this.options.keyReminders } : {}),
          // A gap the first mate could not replay: the window reads everything again.
          onReload: () => this.readAgainHere(),
          // A drop the link dialed through: the window asks its one-time reads again.
          onBack: () => this.linkBackHere(),
          // A door that no longer takes its key: the window asks directly, and reads again.
          onLost: () => {
            if (this.mode?.kind !== "home" || this.mode.window !== opened) return;
            console.warn(
              "[shell] the local door refused the window; it asks its first mate directly",
            );
            opened.close();
            this.mode.window = null;
            goDirect();
            this.readAgainHere();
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
    // It listens where this Mac is now, and Devices says it, as the network
    // moves (docs/devices.md).
    const unfollow = core.services.devices.followNetwork();
    // And those it added by their address through its own SSH connection to
    // each, which only an attached connection carries (docs/devices.md).
    const stopConnections = core.services.sshConnections.start();
    // And a reset's computers out of reach reached over Remote Login (docs/reset.md).
    const stopFarewells = core.services.resetFarewells.start();
    const stopSsh = () => {
      stopFarewells();
      return stopConnections();
    };
    // The first mate in this program hears whether someone is at this
    // computer from its own reading, and tells it when the captain acts on a phone.
    const stopHearingPhone = this.attendance
      ? core.events.subscribe((channel) => {
          if (channel === "inf:window:captain-on-phone") this.attendance?.phoneActed();
        })
      : () => {};
    this.mode = {
      kind: "home",
      core,
      connection,
      window,
      shown: null,
      stopSsh,
      detach: () => {
        stopHearingPhone();
        unfollow();
        unreach();
        detach();
      },
    };
    if (this.attendance) core.services.someoneHere.own(this.attendance.here());
    this.preferences.use(core.services.preferences);
  }

  private async becomeBeside(options: BesideOptions): Promise<void> {
    const beside = new BesideWindow({
      beside: options,
      broadcast: this.options.broadcast,
      notifications: this.options.notifications,
      updates: this.options.updates,
      ...(this.options.keyReminders ? { keyReminders: this.options.keyReminders } : {}),
      ...(this.options.openPage ? { openPage: this.options.openPage } : {}),
      relaunch: (how) => {
        if (this.mode?.kind === "beside") this.options.relaunch(how);
      },
      readAgain: () => this.readAgainHere(),
      linkBack: () => this.linkBackHere(),
      restartWindows: this.options.restartWindows,
      changed: () => this.options.broadcast("inf:devices:this-mac", this.thisMac()),
      ...(this.options.localWindow ? { localWindow: this.options.localWindow } : {}),
      phoneActed: () => this.attendance?.phoneActed(),
      now: this.now,
    });
    this.mode = { kind: "beside", beside };
    if (this.inFront) beside.front(true);
    if (this.attendance) beside.here(this.attendance.here());
    this.preferences.use(beside.preferences);
    await beside.start();
  }

  /**
   * A push from this computer's own first mate to the windows. While another
   * first mate is shown, the windows show only that one (docs/view.md,
   * "Several first mates"): what the own first mate pushes about its work
   * stays out of them, and its cards reach the captain as notifications
   * instead (`ownNotifications`). Its look still reaches them, as the look
   * is this computer's own.
   */
  private ownPush(channel: PushChannel, payload: unknown): void {
    if (this.showsAnother() && FIRST_MATE_PUSHES.has(channel)) return;
    this.options.broadcast(channel, this.windowPush(channel, payload));
  }

  /**
   * Beside this computer's own first mate, the window's look is `OwnLookOver`'s
   * whichever pushed one: the shown first mate's link keeps a look of its own
   * the window never wears (docs/view.md, "Several first mates").
   */
  private windowPush(channel: PushChannel, payload: unknown): unknown {
    const ours = channel === "inf:shell:preferences" && this.showsAnother();
    return ours ? this.preferences.get() : payload;
  }

  /** The window here reads everything again, as a view does after a gap. */
  private readAgainHere(): void {
    this.homeCaughtUp += 1;
    // The shown first mate's window reads from its own link, which says when it reads again.
    if (this.showsAnother()) return;
    this.options.broadcast("inf:devices:this-mac", this.thisMac());
  }

  /** The window's link came back after a drop: it asks what it read only once again. */
  private linkBackHere(): void {
    this.homeLinkBack += 1;
    if (this.showsAnother()) return;
    this.options.broadcast("inf:devices:this-mac", this.thisMac());
  }

  /**
   * Back to this Mac's own Firstmate after controlling another: in place
   * when this process never ran its core, otherwise in a new process.
   */
  private async becomeHomeAgain(): Promise<void> {
    if (this.coreStarted) {
      this.mode = null;
      this.options.relaunch();
      return;
    }
    try {
      await this.becomeHome();
    } catch {
      this.mode = null;
      this.options.relaunch();
    }
  }

  /**
   * A link to one kept first mate (docs/view.md, "Several first mates"). Only
   * the top entry, the one this computer may run work for, dials over its
   * work's SSH route, folds with its work's entry, checks its work and
   * follows a move here; every other one this computer only controls. The
   * look is the folder's top one, which every kept first mate shares. One
   * the window does not show (`background`) reaches no window: its pushes
   * stay out, its cards notify, and its first mate hears the window is not
   * in front (docs/view.md, "Notifications").
   */
  private makeView(
    id: string,
    {
      background = false,
      carriedOn,
    }: { background?: boolean; carriedOn?: { at: number; from: ViewBackend } } = {},
  ): ViewBackend {
    const store = this.firstMates.store(id);
    const record = store.read();
    if (!record) throw new Error(`This app has joined no other ${COMPUTER.one}.`);
    const primary = id === PRIMARY;
    const workDir = primary ? this.options.work?.dataDir : undefined;
    const view: ViewBackend = new ViewBackend({
      // Reached over that Mac's own SSH, it dials the route its work keeps.
      ...(workDir && record.grant.via === "ssh"
        ? { dial: (grant) => dialHome(grant, homeDialOptions(workDir, grant)) }
        : {}),
      ...this.tailscale.viewOptions(),
      joined: store,
      lookStore: this.options.joined,
      record,
      ...(workDir ? { workDir } : {}),
      // Only the shown first mate's pushes reach the window.
      broadcast: (channel, payload) => {
        if (this.shownView()?.view === view)
          this.options.broadcast(channel, this.windowPush(channel, payload));
      },
      notifications: this.notificationsOf(id, () => view),
      ...(background ? { background } : {}),
      onThisMac: (thisMac) => {
        if (this.shownView()?.view === view)
          this.options.broadcast("inf:devices:this-mac", this.keptMac(id, thisMac));
        else this.reachChanged(id);
      },
      onRemoved: () => void this.removedThere(id, view),
      onMovedHere: () => {
        if (primary) this.options.relaunch();
      },
      updates: this.options.updates,
      ...(this.options.openPage ? { openPage: this.options.openPage } : {}),
      ...(this.options.returnHost ? { returnHost: this.options.returnHost } : {}),
      ...(this.options.approver ? { approver: this.options.approver } : {}),
      ...(this.options.secretClipboard ? { secretClipboard: this.options.secretClipboard } : {}),
      ...(this.options.takeOverAuthentication
        ? { takeOverAuthentication: this.options.takeOverAuthentication }
        : {}),
      name: this.options.deviceName,
      ...(this.options.appVersion ? { appVersion: this.options.appVersion } : {}),
      ...(this.options.findHome ? { find: this.options.findHome } : {}),
      ...(this.options.view?.link ? { link: this.options.view.link } : {}),
      ...(this.options.privateNetwork ? { privateNetwork: this.options.privateNetwork } : {}),
      ...(carriedOn ? { carriedOn: carriedOn.at, from: carriedOn.from } : {}),
      ...(primary ? this.workGrant.foldFor(record) : {}),
      onConnected: () => {
        // A welcome proves this Mac is still on its home's list, so each
        // connection, the first of a launch included, checks its work.
        if (this.workChecks.view !== view) return;
        this.workChecks.connected = true;
        void this.checkWork();
      },
      onSetUpWork: () => {
        if (primary) void this.checkWork();
      },
      ...(this.options.keyReminders ? { keyReminders: this.options.keyReminders } : {}),
      nobodyHere: () => !this.inFront && this.unsent.size === 0,
      wordsLeft: () => this.unsent.size > 0,
      phoneActed: () => this.attendance?.phoneActed(),
    });
    if (this.inFront && !background) view.front(true);
    if (this.attendance) view.here(this.attendance.here());
    return view;
  }

  /** A kept first mate the window does not show answers now, or no longer: the list is pushed again. */
  private reachChanged(id: string): void {
    if (!this.links.has(id)) return;
    const reach = this.reachOf(id);
    if (this.reachTold.get(id) === reach) return;
    this.reachTold.set(id, reach);
    this.tellFirstMates();
  }

  /** The window as a view of one kept first mate, on a computer with no first mate of its own. */
  private becomeView(id: string = PRIMARY, carriedOn?: { at: number; from: ViewBackend }): void {
    let view: ViewBackend;
    if (carriedOn) {
      view = this.makeView(id, { carriedOn });
      this.links.set(id, view);
    } else view = this.linkFor(id);
    this.mode = { kind: "view", id, view };
    this.tailscale.startView(this.options.broadcast);
    this.workChecks = {
      view: id === PRIMARY ? view : null,
      connected: false,
      running: null,
      again: false,
    };
    this.preferences.use(view.look);
  }

  /**
   * Checks this Mac's work half and sets it up again by itself (docs/view.md,
   * "A Mac that runs work"; `setUpWork`): at every connection to its home,
   * the first of each launch included, on the window's Try again, on its
   * home's Fix it, and as its window comes back to the front while its work
   * could not start. Never before this launch's first welcome, which proves the
   * Mac is still on its home's list: a Mac removed while its app was closed
   * sets nothing up again. One check at a time; one asked meanwhile runs once
   * more after it. Nothing for a window that only controls, or on a computer
   * that runs no work.
   */
  async checkWork(): Promise<void> {
    const checks = this.workChecks;
    const work = this.options.work;
    if (!checks.view || this.mode?.kind !== "view" || this.mode.view !== checks.view) return;
    if (!checks.connected) return;
    if (!work || !runsWorkHere() || this.options.joined.read()?.grant.kind !== "mac") return;
    if (checks.running) {
      checks.again = true;
      await checks.running;
      return;
    }
    const view = checks.view;
    checks.running = (async () => {
      do {
        checks.again = false;
        const record = this.options.joined.read();
        if (record?.grant.kind !== "mac") return;
        const found = setUpWork({
          dataDir: work.dataDir,
          grant: record.grant,
          name: record.name ?? null,
          joinedAt: record.joinedAt,
          ...(work.background ? { background: work.background } : {}),
          ...(work.appPath ? { appPath: work.appPath } : {}),
        }).catch((error: unknown): WorkSetupReport | null => {
          console.warn(`[shell] could not check ${HERE.this}'s work: ${(error as Error).message}`);
          return null;
        });
        this.tellWork(view, await found);
      } while (checks.again && this.mode?.kind === "view" && this.mode.view === view);
    })();
    try {
      await checks.running;
    } finally {
      checks.running = null;
    }
  }

  /** What a check found goes to the window it was made for, while it is still the one open. */
  private tellWork(view: ViewBackend, report: WorkSetupReport | null): void {
    if (this.mode?.kind !== "view" || this.mode.view !== view) return;
    if (report?.state === "blocked")
      console.warn(`[shell] ${HERE.this}'s work cannot run: ${report.reason ?? "unknown"}`);
    view.workSetupFound(report);
  }

  /**
   * The other Mac removed this one: that first mate alone is forgotten, as
   * Leave forgets it (`forget`), saying so, whether the window shows it or
   * its link was kept in the background - unless this Mac's work still runs
   * for that same home as another entry, when it carries on as that one at
   * once, and the window says so (docs/view.md, "A Mac that runs work").
   */
  private async removedThere(id: string, view: ViewBackend): Promise<void> {
    // Heard during a switch, it waits for the switch, then acts on the list as it is.
    while (this.switching) await this.switching;
    if (this.links.get(id) !== view) return;
    const mode = this.mode;
    if (mode?.kind !== "view" || id !== PRIMARY) {
      await this.forget(id, "removed", view.thisMac());
      return;
    }
    const record = this.options.joined.read();
    const carryOn = record ? this.workGrant.entryBeside(record) : null;
    if (carryOn) {
      const homeNumber = this.options.joined.homeNumber();
      this.options.joined.join(
        carryOn.grant,
        carryOn.joinedAt,
        carryOn.name ?? record?.name ?? null,
      );
      this.options.joined.keepHomeNumber(homeNumber);
      const at = this.now();
      if (mode.view !== view) {
        // Kept in the background, it carries on there with no start-over.
        this.links.set(
          PRIMARY,
          this.makeView(PRIMARY, { background: true, carriedOn: { at, from: view } }),
        );
        view.dispose();
        this.tellFirstMates();
        return;
      }
      // The same home with the same record: the windows stay as they are,
      // and catch up at the new connection's welcome, which also asks their
      // watches of tasks' browsers again.
      await this.switchTo(async () => {
        this.becomeView(PRIMARY, { at, from: mode.view });
        mode.view.dispose();
      }, true);
      return;
    }
    await this.forget(id, "removed", view.thisMac());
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
      this.mode = null;
      if (this.options.endRun) this.options.endRun(how);
      else this.options.relaunch();
    };
    if (!handOver) {
      await this.stopHome().catch(() => {});
      end("restart");
      return;
    }
    const userData = this.mode?.kind === "home" ? this.mode.core.paths.userData : null;
    await this.stopHome().catch((error: unknown) =>
      console.warn(`[shell] the first mate did not stop cleanly: ${String(error)}`),
    );
    try {
      if (userData) setAsideRecord(userData, handOver.move, [HOME_MOVING, WAY_BACK_KEY]);
    } catch (error) {
      console.warn(`[shell] could not set the moved record aside: ${String(error)}`);
    }
    const joinedAt = this.now();
    this.firstMates.joinAsTop(handOver.grant, joinedAt, handOver.name);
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

  private async stopHome(only?: OwnedRun | null): Promise<void> {
    const mode = this.mode;
    if (mode?.kind === "beside") {
      this.mode = null;
      await mode.beside.leave(only);
      return;
    }
    if (mode?.kind !== "home") return;
    this.mode = null;
    this.dropLinks();
    mode.detach();
    mode.window?.close();
    await closeHome(mode);
  }

  /**
   * Opens the home whose grant was just kept, stopping this computer's own
   * first mate, or beside a command only the run `owned` (none for null). The grant is kept
   * already, so a first mate that does not stop cleanly still leaves the
   * window that home's view, the role a restart would give it.
   */
  private switchToView(owned?: OwnedRun | null): Promise<void> {
    return this.switchTo(async () => {
      // Answer the window first; the switch starts it over.
      await new Promise<void>((resolve) => setImmediate(resolve));
      await this.stopHome(owned).catch((error: unknown) =>
        console.warn(`[shell] the first mate here did not stop cleanly: ${String(error)}`),
      );
      this.becomeView();
      this.openLinks();
    });
  }

  /** Changes mode; the windows start again for the new one unless `keepWindows` (the same home, carried on). */
  private switchTo(change: () => Promise<void>, keepWindows = false): Promise<void> {
    this.switching = (async () => {
      try {
        await change();
      } finally {
        this.switching = null;
        if (this.mode && !keepWindows) this.options.restartWindows();
      }
    })();
    return this.switching;
  }
}

/**
 * Closes a home in order - its connection, then its SSH connections, through
 * which devices hear it quit, then its core - running every step even when an
 * earlier one fails, and rejecting with the first failure once all have run.
 */
async function closeHome(mode: {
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

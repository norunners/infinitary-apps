import type { BrowserViewer } from "@core/browser/browserViews";
import { dialHome } from "@core/devices/dial";
import { FirstMates, OWN, PRIMARY, runsWorkFor } from "@core/devices/firstMates";
import { reachShown } from "@core/devices/reachAnother";
import { homeDialOptions } from "@core/helper/route";
import { setUpWork } from "@core/helper/workSetup";
import type { HostNotifications } from "@core/host";
import type { Core } from "@core/index";
import { COMPUTER, HERE } from "@shared/deviceNames";
import type { JoinOutcome, TakeOverOffer, ThisMac } from "@shared/devices";
import type { FirstMateReach, FirstMatesView, ShowFirstMateAnswer } from "@shared/firstMates";
import type { CoreInvokeChannel, InvokeResponse, PushChannel } from "@shared/ipc";
import type { JoinAtAnswer, JoinAtOptions } from "@shared/joinByAddress";
import { REMOTE_ACCESS_DISABLED, remoteRefusal } from "@shared/managedPolicy";
import type { PanelFiles, PanelFilesRequest, PanelLibrary } from "@shared/personal/panelFiles";
import { remoteAllowed } from "@shared/remoteAccess";
import type { WorkSetupReport } from "@shared/workSetup";
import { Attendance } from "./attendance";
import { type BesideOptions, BesideWindow } from "./besideWindow";
import type { PictureSource } from "./frames/frameProtocol";
import { InstalledKeymap, type SizeCommandHandlers } from "./keyboard";
import { OwnLookOver } from "./ownLookOver";
import { PresenceWatch } from "./presenceWatch";
import type { OwnedRun } from "./runCommand";
import { closeHome, ShellHome } from "./shellHome";
import { runsWorkHere, ShellJoins } from "./shellJoin";
import { SwitchablePreferences } from "./shellLooks";
import type { BesideMode, HomeMode, ShellOptions, ViewMode } from "./shellOptions";
import { ShellTailscale } from "./shellTailscale";
import { VIEW_PUSHES, ViewBackend, WINDOW_LOOK } from "./view/viewBackend";
import { sizeCommands } from "./windowSize";
import { WorkGrant } from "./workGrant";

export type { ShellOptions } from "./shellOptions";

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
  /** This Mac's checks of its work half, for the window open now (`checkWork`). */
  private workChecks: {
    view: ViewBackend | null;
    connected: boolean;
    running: Promise<void> | null;
    again: boolean;
  } = { view: null, connected: false, running: null, again: false };
  private readonly now: () => number;
  /** The first mates this computer keeps (docs/view.md, "Several first mates"). */
  readonly firstMates: FirstMates;
  /**
   * The link to each kept first mate, by its id, the shown one's included
   * (docs/view.md, "Several first mates"): opened once and kept while the
   * app runs, so its cards notify here whichever first mate the window shows.
   */
  private readonly links = new Map<string, ViewBackend>();
  /** Each link's reach and row Take over as the list last said them, so only a change is pushed again. */
  private readonly reachTold = new Map<string, string>();
  private readonly workGrant: WorkGrant;
  /** This computer's own name, once read, which its own first mate's row says. */
  private ownName: string | null = null;
  /** What `keepsOthers` last answered, which the list carries for the join question's words. */
  private keepsNow = false;
  /** Joining another first mate, by its link or its address, and following along. */
  private readonly joins: ShellJoins;
  /** This computer's own first mate's start, stop and move. */
  private readonly home: ShellHome;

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
    // Each owner reads and changes the shell's own state through these
    // accessors, never a copy, so a switch or a mode one sets the shell sees at once.
    const shell = this;
    this.joins = new ShellJoins(options, {
      get mode() {
        return shell.mode;
      },
      get switching() {
        return shell.switching;
      },
      set switching(switching) {
        shell.switching = switching;
      },
      now: this.now,
      firstMates: this.firstMates,
      workGrant: this.workGrant,
      tailscale: this.tailscale,
      dispatch: (channel, rawArgs) => this.dispatch(channel, rawArgs),
      showsAnother: () => this.showsAnother(),
      switchToView: (owned) => this.switchToView(owned),
      showNow: (id) => this.showNow(id),
    });
    this.home = new ShellHome(options, {
      get mode() {
        return shell.mode;
      },
      set mode(mode) {
        shell.mode = mode;
      },
      get attendance() {
        return shell.attendance;
      },
      preferences: this.preferences,
      now: this.now,
      firstMates: this.firstMates,
      ownPush: (channel, payload) => this.ownPush(channel, payload),
      readAgainHere: () => this.readAgainHere(),
      linkBackHere: () => this.linkBackHere(),
      dropLinks: () => this.dropLinks(),
    });
  }

  /**
   * Starts as whatever this app was: a view of the Mac it joined, or this
   * Mac's own Firstmate. A core that cannot start (saved data from a newer
   * version) throws, as `startCore` does.
   */
  // This app as a view of another first mate is a window on another computer
  // (src/shared/remoteAccess.ts), whatever else the policy leaves open.
  private readonly remoteOff = () => {
    const effective = this.options.policy?.current().effective;
    return effective !== undefined && !remoteAllowed(effective, "computer-windows");
  };
  /** Whether the policy keeps this computer's work for another first mate closed. */
  private readonly workOff = () => {
    const effective = this.options.policy?.current().effective;
    return effective !== undefined && !remoteAllowed(effective, "work-computers");
  };
  /** The organization's words for a view it keeps closed. */
  private readonly refusal = () => {
    const effective = this.options.policy?.current().effective;
    return effective ? remoteRefusal(effective) : REMOTE_ACCESS_DISABLED;
  };
  private stopPolicy?: () => void;

  async start(): Promise<void> {
    this.stopPolicy = this.options.policy?.subscribe((policy) => {
      if (!remoteAllowed(policy.effective, "computer-windows")) {
        void this.tailscale.stopView(true).catch((error: unknown) => console.warn(String(error)));
        this.stopRemoteView();
      } else this.openLinks();
    });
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
      void this.readOwnName();
      this.showLastShown();
      this.openLinks();
      return;
    }
    this.firstMates.tidy();
    void this.readOwnName();
    const list = this.firstMates.read();
    if (this.remoteOff()) {
      await this.home.becomeHome();
      return;
    }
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
    await this.home.becomeHome();
    this.showLastShown();
    this.openLinks();
  }

  /**
   * The window opens on the first mate it showed last, beside this computer's
   * own whether this program or a command runs it; never by itself on another.
   */
  private showLastShown(): void {
    const mode = this.mode;
    const shown = this.firstMates.read().shown;
    if (this.remoteOff() || this.options.headless || shown === OWN) return;
    if (mode?.kind !== "home" && mode?.kind !== "beside") return;
    mode.shown = { id: shown, view: this.linkFor(shown) };
    this.followLook();
  }

  core(): Core | null {
    return this.mode?.kind === "home" ? this.mode.core : null;
  }

  /** The kept first mate the window shows, with its id, or null while it shows this computer's own. */
  private shownView(): { id: string; view: ViewBackend } | null {
    const mode = this.mode;
    if (mode?.kind === "view") return { id: mode.id, view: mode.view };
    if (mode?.kind === "home" || mode?.kind === "beside") return mode.shown;
    return null;
  }

  /**
   * Whether the window shows another first mate than this computer's own,
   * which runs here or beside it in a command's program.
   */
  showsAnother(): boolean {
    const mode = this.mode;
    return (mode?.kind === "home" || mode?.kind === "beside") && mode.shown !== null;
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
    // The yes at this computer asks the person here whichever first mate the window shows (docs/managed-policy.md, "A yes on this computer").
    ask: (asked) => this.options.notifications.ask?.(asked) ?? null,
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
      ...(workFor ? { workFor: { name: workFor.name, control: workFor.control } } : {}),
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
    const mode = this.mode;
    return (mode?.kind === "home" || mode?.kind === "beside") && !mode.shown;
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
    await this.home.stopHome();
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
    const shown = mode.kind === "view" ? null : mode.shown;
    if (shown && !WINDOW_LOOK.has(channel)) return shown.view.dispatch(channel, rawArgs, viewer);
    if (shown && channel === "inf:shell:preferences")
      return this.preferences.get() as InvokeResponse<C>;
    if (mode.kind === "home")
      return mode.window
        ? mode.window.dispatch(channel, rawArgs, viewer)
        : mode.core.dispatch(channel, rawArgs, { kind: "captain" }, viewer);
    if (mode.kind === "beside") return mode.beside.dispatch(channel, rawArgs, viewer);
    return mode.view.dispatch(channel, rawArgs, viewer);
  }

  join(text: string): Promise<JoinOutcome> {
    return this.joins.join(text);
  }

  joinAt(address: string, options?: JoinAtOptions): Promise<JoinAtAnswer> {
    return this.joins.joinAt(address, options);
  }

  joinHeld(choice: "join" | "forget"): Promise<JoinOutcome> {
    return this.joins.joinHeld(choice);
  }

  followAdded(): Promise<boolean> {
    return this.joins.followAdded();
  }

  followsAdded(): { follows: boolean; joins: boolean; pastes: boolean; outside: boolean } {
    return this.joins.followsAdded();
  }

  /**
   * Leave (docs/view.md): tells one kept first mate's computer when it is in
   * reach and forgets that one alone (`forget`) - the shown one, or `id`,
   * one the window shows or keeps a link to in the background. False when
   * it is not kept, or while a join or a switch is under way.
   */
  async leave(id?: string): Promise<boolean> {
    if (this.switching) return false;
    const shown = this.shownView();
    const leaving = id ?? shown?.id;
    if (!leaving || !this.firstMates.kept().some((entry) => entry.id === leaving)) return false;
    const link = shown?.id === leaving ? shown.view : this.links.get(leaving);
    const said = link?.thisMac() ?? null;
    await link?.leave();
    await this.forget(leaving, "left", said);
    return true;
  }

  /**
   * Forgets one kept first mate, left here or removed there, and leaves every
   * other kept first mate's grant as it was (docs/view.md, "Several first
   * mates"). A window that showed it shows the most recently shown other,
   * else this computer's own, else its own first launch. Leaving the first
   * mate this computer runs work for stops that work, as it always has.
   */
  private async forget(
    id: string,
    reason: "left" | "removed",
    said: ThisMac | null,
  ): Promise<void> {
    // With no link to ask, the name it was kept under.
    const name =
      said?.role === "view"
        ? said.name
        : ((said ? null : this.firstMates.store(id).read()?.name) ?? `the other ${COMPUTER.one}`);
    const next = this.firstMates.leave(id, { name, reason, at: this.now() });
    const mode = this.mode;
    if ((mode?.kind === "home" || mode?.kind === "beside") && mode.shown?.id === id) {
      await this.switchTo(async () => {
        this.dropLink(id);
        mode.shown =
          next === OWN || this.remoteOff() ? null : { id: next, view: this.linkFor(next) };
        this.followLook();
        this.besideFront();
      });
      return;
    }
    if (mode?.kind === "view" && mode.id === id) {
      await this.switchTo(async () => {
        this.dropLink(id);
        if (next === OWN) await this.tailscale.stopView().then(() => this.home.becomeHomeAgain());
        else this.becomeView(next);
      });
      return;
    }
    // One the window does not show goes with no start-over.
    this.dropLink(id);
    this.tellFirstMates();
  }

  /** Shows a kept first mate as `showFirstMate` does; false when it was refused. */
  async show(id: string): Promise<boolean> {
    return (await this.showFirstMate(id)).shown;
  }

  /**
   * Shows another kept first mate, or this computer's own (docs/view.md,
   * "Several first mates"): the shown link goes to the background, the list
   * keeps the choice, and the window starts over on the one chosen, over the
   * link already open to it. This computer's own first mate never stops,
   * whether this program or a command runs it. A refusal says why: `busy`
   * while the app starts or a join or another switch is under way,
   * `not-kept` for one this computer no longer keeps, or
   * `remote-access-disabled` when policy forbids the remote view.
   */
  async showFirstMate(id: string): Promise<ShowFirstMateAnswer> {
    if (id !== OWN && this.remoteOff()) return { shown: false, refused: "remote-access-disabled" };
    const mode = this.mode;
    if (this.switching || !mode) return { shown: false, refused: "busy" };
    const current = this.shownView()?.id ?? OWN;
    if (id === current) return { shown: true };
    if (!this.firstMates.show(id, this.now())) return { shown: false, refused: "not-kept" };
    await this.showNow(id);
    return { shown: true };
  }

  /** Switches the window to a kept first mate, or this computer's own, as `show` and a join do. */
  private showNow(id: string): Promise<void> {
    const mode = this.mode;
    if (mode?.kind === "home" || mode?.kind === "beside")
      return this.switchTo(async () => {
        // Answer the window first; the switch starts it over.
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (id !== OWN && this.remoteOff()) return;
        const before = mode.shown?.view ?? null;
        mode.shown = id === OWN ? null : { id, view: this.linkFor(id) };
        if (before) this.toBackground(before);
        this.followLook();
        this.besideFront();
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
   * and after a join that began again from one first mate, the window
   * opened beside a command included. A run with no window shows no other
   * first mate and keeps none.
   */
  private openLinks(): void {
    const mode = this.mode;
    if (this.remoteOff() || this.options.headless || !mode) return;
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
   * Whether a kept first mate the window does not show answers from here, as its own link says
   * (docs/view.md, "Several first mates"): `checking` while it dials, `answers` once welcomed,
   * `not-answering` after it lost it, `cannot-control` from its refusal of this computer's control
   * until it lets the link in again (retries included) or once the work hears control is off there.
   */
  private reachOf(id: string, workSaysOff = false): FirstMateReach {
    const said = this.links.get(id)?.thisMac();
    if (workSaysOff || (said?.role === "view" && said.controlOff)) return "cannot-control";
    if (said?.role !== "view" || said.contact === "reaching") return "checking";
    return said.contact === "in-reach" ? "answers" : "not-answering";
  }

  /**
   * Take over on a row the window does not show (docs/view.md, "A computer that cannot
   * control"): its link's offer, only for the first mate this computer runs work for, once
   * its link heard control refused or the work hears control is off there, as Switch hides.
   */
  private rowTakeOver(id: string): TakeOverOffer | undefined {
    const kept = this.firstMates.kept();
    const working = runsWorkFor(
      this.firstMates.read(),
      (each) => kept.find((entry) => entry.id === each)?.record.grant.kind ?? null,
    );
    // `working` holds only PRIMARY, whose offer `keptMac` keeps as it is.
    const said = this.links.get(id)?.thisMac();
    if (!working.includes(id) || said?.role !== "view") return undefined;
    const off = said.controlOff || this.workGrant.controlOffThere(said.deviceId ?? "");
    return off ? said.takeOver : undefined;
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
      const cannotControl = this.workGrant.controlOffThere(record.grant.deviceId);
      rows.push({
        id,
        name: record.name ?? record.grant.at,
        own: false,
        reach: id === shown ? "shown" : this.reachOf(id, cannotControl),
        runsWork: cannotControl || working.includes(id),
        listedAsWork: !cannotControl && !working.includes(id) && record.grant.kind === "mac",
        takeOver: id === shown ? undefined : this.rowTakeOver(id),
      });
    }
    return {
      shown,
      rows,
      joinsByAddress:
        (this.mode?.kind === "home" && this.joins.joinable()) ||
        (this.mode?.kind === "view" && this.options.signIn !== undefined),
      keeps: this.keepsNow,
    };
  }

  /** The list as `firstMatesView` says it, with whether a join keeps the others read again now. */
  async readFirstMates(): Promise<FirstMatesView> {
    this.keepsNow = await this.joins.keepsOthers();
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
    if (mode?.kind !== "home" && mode?.kind !== "beside") return;
    const own = mode.kind === "home" ? mode.core.services.preferences : mode.beside.preferences;
    this.preferences.use(mode.shown ? new OwnLookOver(own, mode.shown.view.look) : own);
  }

  /**
   * Whether the command's first mate hears the window is in front: only
   * while the window shows it, as only the shown link is told so (docs/view.md,
   * "The links in the background").
   */
  private besideFront(): void {
    const mode = this.mode;
    if (mode?.kind === "beside") mode.beside.front(this.inFront && !mode.shown);
  }

  /**
   * Take over: this Mac becomes the first mate's computer from the copy it
   * keeps, while that computer is out of reach (docs/devices.md, "Taking
   * over"). On success the window starts over as its own first mate.
   */
  async takeOver(firstMate?: string): Promise<{ ok: boolean; text: string }> {
    // Taking over is another computer's work, beside the window that asks.
    if (this.remoteOff() || this.workOff()) return { ok: false, text: this.refusal() };
    const refused = { ok: false, text: "This Mac cannot take over now." };
    if (this.switching) return refused;
    const shown = this.shownView();
    if (firstMate !== undefined && firstMate !== shown?.id) {
      // From a row: only where that row offers it, so only the first mate this computer runs work for.
      const link = this.links.get(firstMate);
      return link && this.rowTakeOver(firstMate) ? link.takeOver() : refused;
    }
    const mode = this.mode;
    // Take over stays with the first mate this computer runs work for.
    if (mode?.kind !== "view" || mode.id !== PRIMARY) return refused;
    return mode.view.takeOver();
  }

  /** Whether the window may hear the microphone: voice stays on the Mac where Firstmate lives. */
  dictationEnabled(): boolean {
    if (this.showsAnother()) return false;
    if (this.mode?.kind === "beside") return this.mode.beside.dictationEnabled();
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
    this.besideFront();
    this.attendance?.front(inFront);
    // Only the shown first mate's window is this one: every other kept one's stays out of the front.
    if (this.mode?.kind === "home" || this.mode?.kind === "beside")
      this.mode.shown?.view.front(inFront);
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
    this.stopPolicy?.();
    // A start still going on finishes first, so its first mate is stopped too.
    await this.home.homing;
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

  private stopRemoteView(): void {
    const mode = this.mode;
    this.dropLinks();
    if ((mode?.kind === "home" || mode?.kind === "beside") && mode.shown) {
      mode.shown = null;
      this.followLook();
      this.besideFront();
      this.options.restartWindows();
    } else if (mode?.kind === "view") {
      this.mode = null;
      this.options.relaunch();
    }
  }

  private async becomeBeside(options: BesideOptions): Promise<void> {
    const beside = new BesideWindow({
      beside: options,
      // As this program's own first mate's: kept out of the window while it shows another.
      broadcast: (channel, payload) => this.ownPush(channel, payload),
      notifications: this.ownNotifications,
      updates: this.options.updates,
      ...(this.options.keyReminders ? { keyReminders: this.options.keyReminders } : {}),
      ...(this.options.openPage ? { openPage: this.options.openPage } : {}),
      relaunch: (how) => {
        if (this.mode?.kind === "beside") this.options.relaunch(how);
      },
      readAgain: () => this.readAgainHere(),
      linkBack: () => this.linkBackHere(),
      restartWindows: this.options.restartWindows,
      changed: () => {
        if (!this.showsAnother()) this.options.broadcast("inf:devices:this-mac", this.thisMac());
      },
      ...(this.options.localWindow ? { localWindow: this.options.localWindow } : {}),
      phoneActed: () => this.attendance?.phoneActed(),
      now: this.now,
    });
    this.mode = { kind: "beside", beside, shown: null };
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
    if (this.remoteOff()) throw new Error(this.refusal());
    const store = this.firstMates.store(id);
    const record = store.read();
    if (!record) throw new Error(`This app has joined no other ${COMPUTER.one}.`);
    const primary = id === PRIMARY;
    const workDir = primary ? this.options.work?.dataDir : undefined;
    const signal = this.options.policy?.remoteAccessSignal(["computer-windows"]);
    const view: ViewBackend = new ViewBackend({
      ...(signal ? { remoteAccessSignal: signal } : {}),
      // Reached over that Mac's own SSH, it dials the route its work keeps.
      ...(workDir && record.grant.via === "ssh"
        ? {
            dial: (grant) =>
              dialHome(grant, {
                ...homeDialOptions(workDir, grant),
                ...(signal ? { signal } : {}),
              }),
          }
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
      ...(this.options.ownAuthentication
        ? { ownAuthentication: this.options.ownAuthentication }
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
    // A row's Take over changes without its reach, as its copy, goodbye or answer moves.
    const reach = `${this.reachOf(id)} ${JSON.stringify(this.rowTakeOver(id) ?? null)}`;
    if (this.reachTold.get(id) === reach) return;
    this.reachTold.set(id, reach);
    this.tellFirstMates();
  }

  /** The window as a view of one kept first mate, on a computer with no first mate of its own. */
  private becomeView(id: string = PRIMARY, carriedOn?: { at: number; from: ViewBackend }): void {
    if (this.remoteOff()) {
      void this.home.becomeHomeAgain().catch((error: unknown) => console.warn(String(error)));
      return;
    }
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
    if (this.remoteOff() || this.workOff()) return;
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
   * Opens the home whose grant was just kept, stopping this computer's own
   * first mate, or beside a command only the run `owned` (none for null). The grant is kept
   * already, so a first mate that does not stop cleanly still leaves the
   * window that home's view, the role a restart would give it.
   */
  private switchToView(owned?: OwnedRun | null): Promise<void> {
    return this.switchTo(async () => {
      // Answer the window first; the switch starts it over.
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (this.remoteOff()) return;
      await this.home
        .stopHome(owned)
        .catch((error: unknown) =>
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

import type { BrowserViewer } from "@core/browser/browserViews";
import { contractChange, listsChange } from "@core/connection/contractChanges";
import { type HomeLinkConnection, HomeOutOfReachError } from "@core/devices/homeLink";
import type { JoinedHome } from "@core/devices/joinedHome";
import { STOPPED_RUN_WAIT_MS } from "@core/helper/lock";
import type { KickOutcome } from "@core/helper/runAgent";
import type { HostNotifications, HostPanelCapture, HostPresence } from "@core/host";
import { AskedInstall } from "@core/update/homeUpdate";
import type { UpdateChecker } from "@core/update/updateChecker";
import type { CommandNotice } from "@shared/commandNotice";
import { dictationSettingsSchema } from "@shared/dictation";
import { replayedPointing } from "@shared/events";
import {
  type CoreInvokeChannel,
  type InvokeResponse,
  openPageSchema,
  type PushChannel,
  parseInvokeRequest,
  signInPageSchema,
} from "@shared/ipc";
import type { JoinAtOptions, LinkAtAnswer } from "@shared/joinByAddress";
import type { SavedKeymap, SavedKeymapRead } from "@shared/keymap";
import { removeFromOwnList } from "@shared/ownList";
import {
  dockPresenceSchema,
  type OwnWindowAnswer,
  type OwnWindowAsk,
  ownWindowAskedSchema,
} from "@shared/ownWindow";
import { type ShellPreferences, shellPreferencesSchema } from "@shared/preferences";
import type { UpdateStatus } from "@shared/update";
import type { WindowKeyReminders } from "@shared/windowAnswer";
import {
  commandNotice,
  entryWaitMs,
  type JoinedRun,
  runEnd,
  type StartEntry,
  startsOverOnStop,
} from "./besideRun";
import type { CommandStarter } from "./commandStarter";
import { launchMarks } from "./launchMarks";
import { type OwnedRun, sameRun } from "./runCommand";
import type { RunStatus } from "./runStatus";
import { LocalWindow, type LocalWindowOptions } from "./view/localWindow";
import { answerOwnApp, OWN_APP } from "./view/viewBackend";
import { ViewLook } from "./view/viewLook";
import { ViewNotices } from "./view/viewNotices";
import type { PreferenceSource } from "./windowSize";

/**
 * The window opened beside a first mate a command started (docs/run.md,
 * "The window opened beside it"), under one rule: that first mate keeps
 * the settings, the records and the crew, and only this window touches
 * the desktop. The first mate stores each setting once and tells the
 * window; the window applies it to its own program. So the window joins
 * the first mate over its local door with no core of its own, follows its
 * look and keys, applies its Dock choice, answers what only a program in
 * the person's session can (Start at login, a file picker), posts its
 * cards' notifications, and installs an update for it where only a
 * window can. Once the command no longer runs the window says so over
 * itself and never starts a first mate by itself.
 */

/** Join by its address asked of the command's first mate (`join-by-address-beside.md`). */
const JOIN_BY_ADDRESS_BESIDE = contractChange("join-by-address-beside");
/** Where a join by address could not reach (`join-by-address-reach.md`). */
const JOIN_BY_ADDRESS_REACH = contractChange("join-by-address-reach");
/** The one list of own styles and themes the first mate keeps (`shared-own-list.md`). */
const SHARED_OWN_LIST = contractChange("shared-own-list");

/** How often the window reads whether the command still runs while it is out of reach. */
const BESIDE_RUN_READ_MS = 1_000;

/**
 * How long a command that runs gets to answer the window before the window
 * says it does not (INF-4622): its door never opened, or it welcomed the
 * window and never answered its first asks. Counted after the window's own
 * wait to join, so a first start that updates a large saved-data file has
 * time; the notice goes the moment the command answers.
 */
const ANSWER_WAIT_MS = 30_000;

export type BesideOptions = {
  /** The command's local door, which the window dials. */
  door: string;
  /** Where the command's first mate keeps its card pictures. */
  crewmatesDir: string;
  /** Keeps the copy of the first mate's look and keys this window draws with before it answers. */
  look: JoinedHome;
  /** The command's own records in the data folder, read without starting anything. */
  status: () => Pick<RunStatus, "running" | "run" | "lastStop">;
  /** Which start entry the app wrote is in place now. */
  startEntry: () => StartEntry;
  /**
   * Whether a reset another program took waits for the next start to
   * finish it (docs/reset.md, "A first mate with no window"): once the
   * command ends, the window starts again, which finishes it. A reset this
   * program runs itself reads as none (./reset/ownReset.ts).
   */
  resetAsked?: () => boolean;
  /**
   * The command running now when it is the starter's own, read from the same
   * reading of the records as whether one runs: one this app's own agent
   * started, as the run's own note says (`ownedRunOf`, ./runCommand.ts);
   * null for any other. Joining and following along stop only that run,
   * never one the person started by hand.
   */
  ownedRun?: (status: Pick<RunStatus, "running" | "run" | "lastStop">) => OwnedRun | null;
  /** The entry's own wait before it starts the command again; a test stands in a shorter one. */
  restartWaitMs?: number;
  /** This program's own Dock icon and login item. */
  presence: HostPresence;
  /** This program's own file picker, over its window. */
  chooseFiles: (options: { multiple: boolean }) => Promise<string[]>;
  /** A picture of one panel as this program's window draws it (`HostPanelCapture`). */
  capturePanel?: HostPanelCapture["capturePanel"];
  /**
   * Whether this window installs an update itself, for a first mate that
   * cannot replace the copy with no window (docs/alpha.md, "Saving work
   * before an update"); otherwise the first mate's own updater answers.
   */
  installsUpdates: boolean;
  programReplaced: () => boolean;
  /**
   * The starter this window starts the command with, where it may
   * (docs/run.md, "The window starts it"): Start it here starts the command
   * again through it, and Start at login is the command's.
   */
  starter?: CommandStarter;
  /** When this window started the command it opened beside, while that one has not welcomed it yet. */
  startedAt?: number;
  /**
   * The start the window asked of the service manager as it opened, which it
   * did not wait for (docs/run.md, "The window starts it"): true once the
   * service manager took the command. On false the window lets the agent go
   * and starts again as Start it here does, running its first mate itself.
   */
  starting?: Promise<boolean>;
  /**
   * Stops the command's first mate and its crew cleanly, as a signal does;
   * with `only`, just that run. False when none runs, or another one does.
   */
  stopCommand?: (only?: OwnedRun) => boolean;
  /** How long a running command gets to answer before the window says it does not; a test stands in a shorter one. */
  answerWaitMs?: number;
  /** How long Start it here waits for a run it asked to stop to let the folder go; a test stands in a shorter one. */
  stopWaitMs?: number;
};

export type BesideWindowOptions = {
  beside: BesideOptions;
  /** Hands a push to this computer's windows. */
  broadcast: (channel: PushChannel, payload: unknown) => void;
  notifications: HostNotifications;
  /** This program's own update checker. */
  updates: UpdateChecker;
  /** This computer's key reminder, which the first mate asks of this window (`src/shared/windowAnswer.ts`). */
  keyReminders?: () => WindowKeyReminders | null;
  openPage?: (url: string) => Promise<void>;
  /** Starts the app again; `startHere` as this computer's own first mate, whatever start entry is in place. */
  relaunch: (how?: { startHere?: boolean; letGoJob?: boolean }) => void;
  /** The window reads everything again, as a view does after a gap. */
  readAgain: () => void;
  /** The link came back after a drop, replayed or not: the window asks its one-time reads again. */
  linkBack: () => void;
  /** Every window starts over: what it showed under the notice was read from nobody. */
  restartWindows: () => void;
  /** What this app is changed: every window hears it. */
  changed: () => void;
  localWindow?: Pick<LocalWindowOptions, "link"> & { readyMs?: number };
  /** The first mate said the captain acted on a phone (`inf:window:captain-on-phone`). */
  phoneActed?: () => void;
  now: () => number;
};

/** The ends whose next start the job owes: a crash, an update's and a restart's exit 75. */
const KICKED_ENDINGS: ReadonlySet<CommandNotice["ending"]> = new Set([
  "crashed",
  "updated",
  "restart",
]);

export class BesideWindow {
  /** The followed look and keys, which the window's size steps and installed keys read. */
  readonly preferences: PreferenceSource;
  private readonly window: LocalWindow;
  private readonly look: ViewLook;
  private readonly notices: ViewNotices;
  /** An update a paired view started through the first mate, installed here (`ownUpdate`). */
  private readonly asked: AskedInstall;
  /** The first mate's dictation switch, as last read or told. */
  private dictation = false;
  /** Whether this window is in front, as it last said; said again at each welcome. */
  private inFront = false;
  /** Whether someone is at this computer, as this program last read it; said again at each welcome. */
  private someoneHere: boolean | null = null;
  /** The command this window joined, as its note names it; null when it opened between two. */
  private joined: JoinedRun | null;
  /** When the window first saw that no command runs, for an end whose record names no time. */
  private stoppedAt: number | null = null;
  /** Since when a command that runs has not answered this window; null once it answers or ends. */
  private unansweredSince: number | null = null;
  /**
   * The run that count is for, by its process and start: a command started
   * again is counted anew, and the notice that it does not answer, with
   * Restart it and Start it here, acts on this run alone.
   */
  private unansweredRun: OwnedRun | null = null;
  private shown: CommandNotice | null = null;
  /** The notice asked for last, which `shown` stands in for while Restart it's starter has not answered. */
  private wanted: CommandNotice | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** What the window takes from its first mate on a welcome, while it is being read; true once answered. */
  private reading: Promise<boolean> | null = null;
  /**
   * While the window waits for its first welcome: what it asks the first
   * mate meanwhile, a message typed before the welcome among them, waits
   * here and goes once the welcome was read, in the order it was asked.
   */
  private held: Promise<void> | null = null;
  private release: () => void = () => {};
  /** That reading, or the end of the wait for it: what the window's first draw waits on. */
  private answering: Promise<void> | null = null;
  private welcomed = false;
  private closed = false;
  /** Start it here is stopping a command that does not answer: nothing else is sent until the app starts again. */
  private recovering = false;
  /** Whether the notice Start it here is stopping a run under was the window's own. */
  private recoveringByWindow = false;
  /** The app was to start again on its own while a recovery could still act: it does once that settled. */
  private relaunchDeferred = false;
  /** Reads the records again while they say nothing of whose run a silent one is (`notAnswering`). */
  private ownerTimer: ReturnType<typeof setInterval> | null = null;
  /** When this window last started the command, until that one welcomes it. */
  private startedAt: number | null;
  /**
   * The one direct start this window asked since its last welcome, for a run that ended and was
   * not started again in its wait (`kickRunAgent`), with its answer once it came.
   */
  private kick: { result: KickOutcome | null } | null = null;
  private macStartDiagnostic: {
    startedAt: number;
    result: import("./macStartReason").MacStartReason;
  } | null = null;
  /**
   * Restart it under way, until its own replacement is known or the run it
   * replaces is known to survive (`settleRestart`): the run its notice
   * names; the window's start time before the press; and whether its
   * starter has answered, and refused.
   */
  private restart: {
    from: OwnedRun | null;
    startedBefore: number | null;
    settled: boolean;
    refused: boolean;
  } | null = null;
  /**
   * The connection of the newest welcome, with the run its local door
   * named: a start or Restart it ends only once the run it started welcomed
   * the window on the connection open now (`welcomedBy`).
   */
  private welcomedOn: HomeLinkConnection | null = null;
  /** Start it here took the notice down: the window starts over once the command it started welcomes it. */
  private startsOver = false;
  /** Restart it ended a command that did not answer: the window waits under its notice for the one started again. */
  private restarting = false;
  /**
   * The first mate moved to another computer (docs/devices.md, "Moving the
   * first mate"): once its command ends, the window starts over as a window
   * of the new home, which the command left for it.
   */
  private moved = false;

  /** Whether this window starts the command itself, so leaving it lets nothing start it again. */
  get startsCommand(): boolean {
    return this.options.beside.starter !== undefined;
  }

  /**
   * What a join beside this command would stop, from one reading of the
   * command's records (docs/view.md, "Following along"): `{ owned: null }`
   * while this window starts the command and the records say none runs,
   * which stops no run; `{ owned }` while the run its own agent started runs
   * (`BesideOptions.ownedRun`); "starting" while a command this window
   * started or restarted has not welcomed it yet, whose run may still open
   * this computer's first mate, however long it takes; "outside" only while
   * the records say a command runs that this window does not own or does not
   * start; and "unknown" while they cannot be read.
   */
  joinState(): { owned: OwnedRun | null } | "starting" | "outside" | "unknown" {
    const status = this.options.beside.status();
    if (!this.startsCommand) return status.running === true ? "outside" : "unknown";
    // Start it here is stopping a silent command: no join is offered until the app starts again.
    if (this.recovering) return "starting";
    // The same reading settles Restart it, or a start, and names what a join stops.
    this.settleRestart(status);
    this.settleStart(status);
    if (this.startedAt !== null) return "starting";
    if (status.running === false) return { owned: null };
    if (status.running !== true) return "unknown";
    const owned = this.options.beside.ownedRun?.(status) ?? null;
    return owned ? { owned } : "outside";
  }

  constructor(private readonly options: BesideWindowOptions) {
    const { beside } = options;
    this.asked = new AskedInstall(options.updates);
    this.startedAt = beside.startedAt ?? null;
    this.joined = joinedRun(beside.status());
    this.look = new ViewLook(beside.look, (value) =>
      options.broadcast("inf:shell:preferences", value),
    );
    this.preferences = {
      get: () => this.look.get(),
      subscribe: (listener) => this.look.subscribe(listener),
      keymap: (): SavedKeymapRead => this.look.keymap(),
      // The first mate keeps the keys; this window installs them.
      setKeymap: (keymap: SavedKeymap) => {
        this.look.setKeymap(keymap);
        void this.ask("inf:settings:keys:set", [keymap]).catch(() => {
          // The copy here stands until the first mate is read again.
        });
      },
    };
    this.notices = new ViewNotices(options.notifications, (channel, args) =>
      this.window.dispatch(channel, args),
    );
    this.window = new LocalWindow({
      door: beside.door,
      ...(options.keyReminders ? { keyReminders: options.keyReminders } : {}),
      broadcast: (channel, payload, replayed) => this.heard(channel, payload, replayed),
      onReload: () => {
        this.notices.startOver();
        options.readAgain();
      },
      // A door that no longer takes its key: starting again reads the door anew.
      onLost: () => {
        this.relaunchOnItsOwn();
      },
      onWelcome: () => this.back(),
      onBack: () => options.linkBack(),
      onMoved: () => {
        this.moved = true;
        this.away();
      },
      onContact: (inReach) => {
        if (!inReach) this.away();
      },
      ...(options.localWindow?.link ? { link: options.localWindow.link } : {}),
    });
  }

  /**
   * Returns at once, so the window draws before its first mate answers,
   * with the look kept here (docs/run.md, "The window opened beside it").
   * The door may open only after the window: the link dials until it does,
   * and what the window asks meanwhile waits for the first welcome
   * (`held`). A window opened while no command runs draws under its notice.
   */
  async start(): Promise<void> {
    if (this.startedAt === null && this.options.beside.status().running === false) {
      this.away();
      await this.window.ready(0);
      return;
    }
    this.countUnanswered();
    this.held = new Promise((resolve) => {
      this.release = resolve;
    });
    void this.firstWelcome();
    void this.followStart();
  }

  /**
   * Follows the start the window did not wait for: one the service manager
   * could not take lets the agent go, so a start it gives later never runs
   * beside this window's own first mate, and the app starts again with its
   * own first mate.
   */
  private async followStart(): Promise<void> {
    const { starting, starter } = this.options.beside;
    if (!starting || (await starting) || this.closed) return;
    await starter?.stop({ forget: false }).catch(() => {});
    if (!this.closed) this.options.relaunch({ startHere: true });
  }

  /**
   * Waits for the first welcome as the window of a first mate run here
   * does, then lets what the window asked meanwhile go. A first mate that
   * never welcomes it leaves the window under its notice, and what waited
   * is refused as out of reach.
   */
  private async firstWelcome(): Promise<void> {
    try {
      await this.window.ready(this.options.localWindow?.readyMs);
      if (this.window.inReach()) await this.answering;
      else if (!this.closed) {
        console.warn("[shell] the command's first mate has not welcomed the window yet");
        this.away();
      }
    } finally {
      this.letHeldGo();
    }
  }

  /**
   * What waited for the first welcome goes, and nothing waits for it after:
   * a reaction rescheduled on `held` must find it gone, or it reschedules
   * itself forever and starves the program.
   */
  private letHeldGo(): void {
    this.held = null;
    this.release();
  }

  /** One request to the first mate, once the first welcome was read. */
  private async ask<C extends CoreInvokeChannel>(
    channel: C,
    rawArgs: unknown[],
    viewer?: BrowserViewer,
  ): Promise<InvokeResponse<C>> {
    if (this.held) await this.held;
    return this.window.dispatch(channel, rawArgs, viewer);
  }

  /** The notice over the window, while no command runs. */
  notice(): CommandNotice | null {
    return this.shown;
  }

  dictationEnabled(): boolean {
    return this.dictation;
  }

  crewmatesDir(): string {
    return this.options.beside.crewmatesDir;
  }

  /** The window came to the front: the first mate refreshes a stale allowance reading. */
  focused(): void {
    // A window that came to the front before its first welcome says so once welcomed.
    if (this.held) {
      void this.held.then(() => this.focused());
      return;
    }
    if (!this.window.inReach()) return;
    void this.window.dispatch("inf:own-window:focused", []).catch(() => {});
  }

  /**
   * The window came to the front or left it: a first mate from before
   * `inf:window:someone-here` holds a card's push to a phone while it is in
   * front (docs/phone-push.md); a newer one goes by `here`. A first mate that
   * forgot it as the connection dropped hears it again at the next welcome.
   */
  front(inFront: boolean): void {
    this.inFront = inFront;
    if (this.held || !this.window.inReach()) return;
    this.sayFront(inFront);
  }

  /** A first mate from before this request refuses it, and its phone pushes as it did. */
  private sayFront(inFront: boolean): void {
    void this.window.dispatch("inf:window:front", [inFront]).catch(() => {});
  }

  /**
   * Whether someone is at this computer changed (../attendance.ts): the
   * first mate holds a card's push to a phone while someone is
   * (docs/phone-push.md). A first mate that forgot it as the connection
   * dropped hears it again at the next welcome.
   */
  here(someoneHere: boolean): void {
    this.someoneHere = someoneHere;
    if (this.held || !this.window.inReach()) return;
    this.sayHere(someoneHere);
  }

  /** A first mate from before this request refuses it, and holds the phone only on the front. */
  private sayHere(someoneHere: boolean): void {
    void this.window.dispatch("inf:window:someone-here", [someoneHere]).catch(() => {});
  }

  /**
   * Start it here: this window starts again as the computer's own first
   * mate. Only once the notice offers it, and never while a command runs
   * or its records cannot be read.
   */
  startHere(): boolean {
    if (this.shown?.state !== "stopped" || this.restart?.settled === false || this.recovering)
      return false;
    // A command that runs and does not answer is stopped first, never run beside, and nothing else
    // - a second press, Restart it or a join - is sent while it is being stopped.
    if (this.shown.ending === "not-answering") {
      const byWindow = this.shown.byWindow === true;
      this.recovering = true;
      this.recoveringByWindow = byWindow;
      this.show(this.wanted);
      void this.stopUnanswered(byWindow);
      return true;
    }
    if (this.options.beside.status().running !== false) return false;
    const { starter } = this.options.beside;
    // A command that could not start is not started again: this window runs the first mate itself.
    if (!starter || this.shown.ending === "start-failed") {
      this.options.relaunch({ startHere: true });
      return true;
    }
    this.startedAt = this.options.now();
    this.startsOver = true;
    this.show(null);
    void starter.start().then((started) => {
      if (!started && !this.closed) this.options.relaunch({ startHere: true });
    });
    return true;
  }

  /**
   * Restart it, on the notice over a command that runs and does not
   * answer: the starter this window started it with ends it by force and
   * starts it again, and the window waits under its notice for the new one
   * to welcome it. Should that one not answer either, the notice offers
   * Restart it again once its wait is over. False where nothing offers it:
   * no notice that the command is not answering, no starter to restart it
   * with, or a silent run the starter's own agent did not start, which it
   * cannot end (`notAnswering`).
   */
  restartCommand(): boolean {
    const { starter } = this.options.beside;
    // One restart at a time: the next waits until its starter answered.
    if (
      this.shown?.ending !== "not-answering" ||
      this.shown.byWindow !== true ||
      !starter ||
      this.restart?.settled === false ||
      this.recovering
    )
      return false;
    const since = this.unansweredSince;
    // The run this restart replaces: the one its notice says does not answer, by its process and
    // start. Its starter ends that one alone, and a welcome from it, reconnecting, is not the one
    // started again.
    const outgoing = this.unansweredRun;
    const restart = {
      from: outgoing,
      startedBefore: this.startedAt,
      settled: false,
      refused: false,
    };
    this.restart = restart;
    this.restarting = true;
    this.startedAt = this.options.now();
    // The wait counts from the press, even while the command ending still runs. While a connection
    // is still open, it counts for the run behind that connection, never for a folder holder
    // nothing has contacted.
    this.unansweredSince = null;
    const open = this.window.connection();
    if (open) {
      this.unansweredSince = this.options.now();
      this.unansweredRun = open.run;
    } else this.countUnanswered();
    this.show(this.restartingNotice());
    // The window hears the stopped command go, and dials the one started again.
    this.away();
    void starter.restart(outgoing ?? undefined).then((outcome) => {
      // A force stop the run claimed is waited for until it ended or was declined, so the starter
      // answers only once nothing it asked may still act: until then the window keeps waiting under
      // its notice, its buttons away, through every reading of the records.
      restart.settled = true;
      restart.refused = outcome !== "restarted";
      if (this.closed || this.restart !== restart) return;
      if (this.relaunchAfterRecovery()) return;
      const status = this.options.beside.status();
      // Nothing was ended or started: the run named is not one its agent started that still runs,
      // or its program could not be shown to be that run. The window stands as before the press.
      if (outcome === "untouched") {
        this.restart = null;
        this.restarting = false;
        this.startedAt = restart.startedBefore;
        this.settleStart(status);
        // While the window is still connected, only that connection's answers count: no reading of
        // the records times a run there, which has not been asked anything.
        if (this.window.inReach()) this.stopReading();
        else this.away();
        // A first mate that answered or welcomed meanwhile keeps its answer, or its own wait for one.
        if (this.wanted?.ending !== "restart") {
          this.show(this.wanted);
          return;
        }
        // Still the one that has not answered: its notice again, naming that run while it holds the
        // folder, or while records that cannot be read say nothing of who does; the notice offers
        // Restart it again only once they read again and name that same run (`ownerLater`). A run
        // there since is named by nobody's silence, so that notice ends nothing.
        this.unansweredRun =
          status.running === null || sameRun(outgoing, joinedRun(status)) ? outgoing : null;
        this.unansweredSince = since;
        this.show(this.notAnswering(status));
        return;
      }
      if (outcome === "failed") {
        this.restarting = false;
        // The command was not restarted, and nothing welcomed or answered this window meanwhile:
        // it is still the one that has not answered since then. One that answered meanwhile, on
        // its first connection or a new one, keeps its own answer, or its wait for one.
        if (this.wanted?.ending === "restart") {
          this.unansweredRun = outgoing;
          if (sameRun(outgoing, joinedRun(status))) this.unansweredSince = since;
          this.wanted = this.notAnswering(status);
        }
      }
      // The notice asked for while the starter had not answered shows now: none for a first mate
      // that answered meanwhile, Restart it again for one that welcomed and has not.
      this.settleRestart(status);
      if (this.restart === restart) this.redraw(status);
    });
    return true;
  }

  /**
   * Stop, in Settings → General (docs/run.md, "Quit and Stop"): the
   * command's first mate and its crew stop cleanly, and nothing starts
   * them again until the person does. False while none runs.
   */
  stop(): boolean {
    if (this.shown !== null || !this.options.beside.stopCommand) return false;
    return this.options.beside.stopCommand();
  }

  /**
   * The copy is about to be replaced by this window's update: the first
   * mate ends with its crew's work saved, for whatever started it to start
   * the new copy. A first mate that kept no work saved changes nothing.
   * The starter this window started it with then lets it go: its agent
   * starts the run again after an update's exit, which would start the old
   * copy before the installer replaced it, and macOS's installer refuses
   * to replace a copy that runs. The new copy's window starts it again.
   */
  async replacing(): Promise<void> {
    if (!this.options.beside.installsUpdates || !this.window.inReach()) return;
    await this.window.dispatch("inf:update:hold", ["replaced"]);
    await this.options.beside.starter?.stop({ forget: false });
  }

  /** One core channel the window asked: the first mate's, but for what only this program holds. */
  async dispatch<C extends CoreInvokeChannel>(
    channel: C,
    rawArgs: unknown[],
    viewer?: BrowserViewer,
  ): Promise<InvokeResponse<C>> {
    switch (channel) {
      // Read from the copy kept here, so the window draws right before the first mate answers.
      case "inf:shell:preferences":
      case "inf:settings:appearance:get":
      case "inf:settings:layout:get": {
        await this.answering;
        const look = this.look.get();
        return (
          channel === "inf:shell:preferences"
            ? look
            : channel === "inf:settings:appearance:get"
              ? look.appearance
              : look.layout
        ) as InvokeResponse<C>;
      }
      // Changed at the first mate, which keeps it; the copy follows its answer at once,
      // so a held size key steps from the size just set.
      case "inf:settings:appearance:set": {
        const appearance = await this.ask("inf:settings:appearance:set", rawArgs);
        return this.look.followAppearance(appearance) as InvokeResponse<C>;
      }
      case "inf:settings:layout:set": {
        const layout = await this.ask("inf:settings:layout:set", rawArgs);
        return this.look.followLayout(layout) as InvokeResponse<C>;
      }
      // A first mate from before the one list keeps its own in its look, so Remove
      // takes nothing there: the appearance save that follows carries the shorter list.
      case "inf:settings:own-list:remove": {
        if (this.held) await this.held;
        if (listsChange(this.window.homeChanges(), SHARED_OWN_LIST)) break;
        const [removal] = parseInvokeRequest("inf:settings:own-list:remove", rawArgs);
        return removeFromOwnList(this.look.ownList(), removal) as InvokeResponse<C>;
      }
      default:
    }
    if (OWN_APP.has(channel) && this.options.beside.installsUpdates) {
      // A status names the view that started an update under way (`ownUpdate`).
      const answer =
        channel === "inf:update:status"
          ? await this.asked.status()
          : await answerOwnApp(this.options.updates, channel, rawArgs);
      return (
        channel === "inf:update:status" || channel === "inf:update:check"
          ? await this.withResuming(answer as UpdateStatus)
          : answer
      ) as InvokeResponse<C>;
    }
    const answer = await this.ask(channel, rawArgs, viewer);
    if (channel === "inf:settings:dictation:get" || channel === "inf:settings:dictation:set")
      this.dictation = (answer as InvokeResponse<"inf:settings:dictation:get">).enabled;
    return answer;
  }

  /**
   * One step of Join by its address (docs/run.md, "Joining another
   * computer"): the command's first mate keeps this computer's SSH trust
   * and Infinitary's own key, so it signs in there and answers this
   * program, never the window's page. One from before the request answers
   * as a step that could not ask.
   */
  async linkAt(address: string, options: JoinAtOptions): Promise<LinkAtAnswer> {
    if (this.held) await this.held;
    const changes = this.window.homeChanges();
    if (!listsChange(changes, JOIN_BY_ADDRESS_BESIDE)) return { refused: "failed" };
    // A first mate from before reads its options strictly, so it is asked no `reach`.
    const { reach: _, ...asked } = options;
    return this.window.dispatch("inf:devices:link-at", [
      address,
      listsChange(changes, JOIN_BY_ADDRESS_REACH) ? { ...asked, reach: true } : asked,
    ]);
  }

  /**
   * The window joins a first mate on another computer: it closes, and the
   * command's first mate stops with nothing set to start it again; with
   * `only`, the window stops just that run, the one it joined or followed
   * along from, by a stop asked through the folder that names its process
   * and start, never a signal, so a run started by hand in its place keeps
   * going. Separately, the agent is let go for good: on a Mac or Linux its
   * launchd job or user service ends whichever run it holds, one it started
   * again during the join included, since it only ever runs the agent's own
   * runs. With `only` null, no run ran when the window joined: the agent is
   * let go and no stop is asked, so a run started by hand meanwhile keeps
   * going.
   */
  async leave(only?: OwnedRun | null): Promise<void> {
    this.close();
    await this.options.beside.starter
      ?.stop({ forget: true, ...(only === undefined ? {} : { run: only }) })
      .catch((error: unknown) => {
        console.warn(`[shell] could not let the command's starter go: ${(error as Error).message}`);
      });
    if (only !== null) this.options.beside.stopCommand?.(only);
  }

  close(): void {
    this.closed = true;
    // A window closed before its first welcome lets what waited go; its closed link refuses it.
    this.letHeldGo();
    this.stopReading();
    this.stopOwnerLater();
    this.notices.stop();
    this.window.close();
  }

  /** One push from the first mate. */
  private heard(channel: PushChannel, payload: unknown, replayed: boolean): void {
    switch (channel) {
      // Its look is this window's: followed, kept, and told to the window from the copy.
      case "inf:shell:preferences": {
        const theirs = shellPreferencesSchema.safeParse(payload);
        if (theirs.success) this.look.follow(theirs.data);
        return;
      }
      // The captain acted on a phone: this program reads whether this computer was touched just before.
      case "inf:window:captain-on-phone":
        if (!replayed) this.options.phoneActed?.();
        return;
      // Its Dock choice, applied to this program.
      case "inf:presence:dock": {
        const dock = dockPresenceSchema.safeParse(payload);
        if (dock.success) this.options.beside.presence.setShowInDock(dock.data.showInDock);
        return;
      }
      // What only a program in the person's session can do; an ask a welcome sent again is old.
      case "inf:own-window:ask": {
        const asked = ownWindowAskedSchema.safeParse(payload);
        if (asked.success && !replayed) void this.answer(asked.data.id, asked.data.ask);
        return;
      }
      // A command's first mate opens no page itself: it sends each to the
      // computers that control it, and this window is on the computer the
      // person is at, where a sign-in's return port is the first mate's
      // own. A page a welcome sent again after a drop is old news.
      case "inf:app:open-page":
      case "inf:app:sign-in-page": {
        const page = (
          channel === "inf:app:open-page" ? openPageSchema : signInPageSchema
        ).safeParse(payload);
        if (!replayed && page.success && this.options.openPage)
          void this.options.openPage(page.data.url).catch(() => {
            // The sign-in's own steps still offer its page to open by hand.
          });
        break;
      }
      // The microphone here follows the first mate's switch, wherever it was turned.
      case "inf:settings:dictation": {
        const settings = dictationSettingsSchema.safeParse(payload);
        if (settings.success) this.dictation = settings.data.enabled;
        break;
      }
      // The first mate never posts: its cards' notifications are posted here.
      case "inf:cards":
        this.notices.observe(payload);
        break;
      default:
    }
    if (!replayedPointing(channel, payload, replayed)) this.options.broadcast(channel, payload);
  }

  /** Answers one thing the first mate asked of this computer's window, from this program. */
  private async answer(id: string, ask: OwnWindowAsk): Promise<void> {
    const { presence, chooseFiles } = this.options.beside;
    let answer: OwnWindowAnswer;
    try {
      if (ask.kind === "start-at-login") {
        // Start at login starts the command where this window starts it, never the window.
        const login = this.options.beside.starter?.atLogin ?? {
          get: () => presence.getStartAtLogin(),
          set: (enabled: boolean) => presence.setStartAtLogin(enabled),
        };
        if (ask.set !== undefined) login.set(ask.set);
        answer = { kind: "start-at-login", enabled: login.get() };
      } else if (ask.kind === "update")
        answer = { kind: "update", status: await this.ownUpdate(ask.step, ask.from, ask.now) };
      else if (ask.kind === "capture-panel")
        answer = { kind: "capture-panel", picture: await this.panelPicture(ask) };
      else answer = { kind: "choose-files", paths: await chooseFiles({ multiple: ask.multiple }) };
    } catch (error) {
      answer = { kind: "failed", message: (error as Error).message };
    }
    await this.window.dispatch("inf:own-window:answer", [id, answer]).catch(() => {
      // The first mate left: its ask ended with the connection.
    });
  }

  /**
   * One panel's picture for the first mate's crewmate: only this program
   * draws the panels, so the capture is taken here (docs/personal-panels.md,
   * "Placed on the rail"). Its PNG goes as base64, which the answer's
   * connection sends in parts when it is longer than a frame.
   */
  private async panelPicture(
    ask: Extract<OwnWindowAsk, { kind: "capture-panel" }>,
  ): Promise<Extract<OwnWindowAnswer, { kind: "capture-panel" }>["picture"]> {
    const capture = this.options.beside.capturePanel;
    if (!capture) return "no-window";
    const shot = await capture({ panelId: ask.panelId, theme: ask.theme });
    if (shot === null) return "no-panel";
    if (shot === "no-window") return shot;
    return { png: shot.png.toString("base64"), width: shot.width, height: shot.height };
  }

  /**
   * This Mac's own update, asked by its first mate for a paired view
   * (docs/view.md, "Updating the first mate's computer"): this window
   * installs it as its own Update button does, saving the crew's work first,
   * and its notice opens, naming the view, so someone here can still choose
   * Update later. A window that does not install updates answers its first
   * mate's own status, which never offers one from here.
   */
  private async ownUpdate(
    step: "status" | "install" | "later",
    from: string | undefined,
    now?: true,
  ): Promise<UpdateStatus> {
    if (step === "install") {
      this.asked.start(from, now ? { now } : undefined);
      if (from) this.options.broadcast("inf:update:asked", { from });
    }
    if (step === "later") await this.asked.later();
    return this.withResuming(await this.asked.status());
  }

  /**
   * Waits for the first mate's answers after each welcome, for as long as
   * a running command gets to answer. A command that welcomed the window
   * and never answers would leave the window waiting with no end and no
   * word why (INF-4622): past the wait it draws from the copy kept here,
   * lets what it asked meanwhile go (`held`), and says under its notice
   * that its first mate is not answering. Every welcome
   * waits so, the first and any after Restart it or a reconnect.
   */
  private async firstAnswers(reading: Promise<boolean>): Promise<void> {
    const since = this.options.now();
    // The wait is this connection's: whoever welcomed it is the one that has not answered, however
    // its records read meanwhile.
    const on = this.window.connection();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answered = await Promise.race([
      // Asks refused as the link dropped were never answered: the wait runs on.
      reading.then((answered) => answered || new Promise<boolean>(() => {})),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), this.answerWaitMs());
      }),
    ]);
    clearTimeout(timer);
    // A later welcome waits for its own answers.
    if (answered || this.closed || this.reading !== reading) return;
    // Out of reach, or on another connection since this welcome, read() or that connection's own
    // welcome counts for the command that runs now.
    if (!this.window.inReach() || !on || this.window.connection()?.welcome !== on.welcome) return;
    // The silence is the run behind this connection's, as its door named it. A door that named
    // none, as an earlier version's, says whose it is to nobody: no run is named silent from it,
    // and whichever run holds the folder is read, and counted, on its own wait.
    const status = this.options.beside.status();
    if (!on.run) {
      // Its notice names no run, so it offers no Restart it, and its Start it here ends nothing:
      // the app starting again finds the folder held and joins whichever run holds it again.
      console.warn(
        "[shell] a first mate whose door named no run welcomed the window, and has not answered it",
      );
      this.unansweredSince = since;
      this.unansweredRun = null;
      this.show(this.notAnswering(status));
      return;
    }
    // Where another run holds the folder now, this one is leaving, and the one there gets a wait
    // of its own.
    if (status.running === true && !sameRun(on.run, joinedRun(status))) return;
    console.warn("[shell] the command's first mate welcomed the window and has not answered it");
    // Counted from the welcome, so every later reading agrees it has not answered.
    this.unansweredSince = since;
    this.unansweredRun = on.run;
    this.show(this.notAnswering(status));
  }

  /** The notice while Restart it waits for the command it started again. */
  private restartingNotice(): CommandNotice {
    return { state: "waiting", ending: "restart", byWindow: true };
  }

  /**
   * The notice for a command that runs and has not answered in time. It is
   * the window's own (`byWindow`), offering Restart it and a Start it here
   * that ends the run by force, only where the silent run is the one the
   * starter's own agent started, as the same reading of the records says,
   * and that run's note says a force stop can end it (`recovers`): the
   * starter's service manager can end and start again only that run, and
   * a run frozen before its own reading of force stops ran could never act
   * on one. Any other, started by hand or behind a door that named no run,
   * is stopped as Stop stops one, or not at all.
   */
  private notAnswering(
    status: Pick<RunStatus, "running" | "run" | "lastStop"> = this.options.beside.status(),
  ): CommandNotice {
    const { starter } = this.options.beside;
    const own = starter !== undefined && this.recoverable(status, this.unansweredRun);
    // Records that cannot be read say nothing of whose run it is, an owned run whose reading of
    // force stops is not running yet cannot be ended so, and one whose reading or helper stopped
    // since no longer can: they are read again while the notice stands.
    if (starter && this.unansweredRun !== null) this.ownerLater();
    return {
      state: "stopped",
      ending: "not-answering",
      ...(own ? { byWindow: true as const } : {}),
      // Naming no run, its Start it here stops nothing: the app starting again joins whichever does.
      ...(this.unansweredRun === null ? { retries: true as const } : {}),
    };
  }

  /** Whether `run` is the starter's own agent's, by this reading, and its note says a force stop can end it. */
  private recoverable(
    status: Pick<RunStatus, "running" | "run" | "lastStop">,
    run: OwnedRun | null,
  ): boolean {
    return (
      run !== null &&
      sameRun(this.options.beside.ownedRun?.(status) ?? null, run) &&
      status.run?.recovers === true
    );
  }

  /**
   * While the notice that a run does not answer stands, the records are
   * read again once a second, so it says what they say of that same run:
   * Restart it once they say the starter's own agent started it and a force
   * stop can end it, and no longer once its reading or helper stopped, as
   * after records that could not be read or a reading not yet running. Never
   * for another run, which gets a wait of its own.
   */
  private ownerLater(): void {
    if (this.ownerTimer || this.closed) return;
    const target = this.unansweredRun;
    this.ownerTimer = setInterval(() => {
      const still =
        !this.closed &&
        this.wanted?.ending === "not-answering" &&
        sameRun(this.unansweredRun, target);
      if (!still) {
        this.stopOwnerLater();
        return;
      }
      this.show(this.notAnswering(this.options.beside.status()));
    }, BESIDE_RUN_READ_MS);
    this.ownerTimer.unref?.();
  }

  private stopOwnerLater(): void {
    if (this.ownerTimer) clearInterval(this.ownerTimer);
    this.ownerTimer = null;
  }

  private answerWaitMs(): number {
    return this.options.beside.answerWaitMs ?? ANSWER_WAIT_MS;
  }

  /**
   * Start it here over a command that does not answer: the command is
   * stopped first, asked to end itself by force through the starter this
   * window started it with where the notice is the window's own (it never
   * acts on a polite stop), otherwise asked to stop as Stop asks one, and
   * once it let the folder go the app starts again as this computer's own
   * first mate. The agent stays in place, so a later launch starts the
   * command again as before. A command that did not let the folder go in
   * time is never joined in its own place: the notice offers Start it here
   * again. Only the run its notice names is stopped, by its process and
   * start: another that holds the folder since, started by hand or again,
   * keeps going, and the app starting again joins it.
   */
  private async stopUnanswered(byWindow: boolean): Promise<void> {
    const { starter, stopCommand } = this.options.beside;
    const target = this.unansweredRun;
    // Ended by force through its own agent's starter, whose job may start the run again: the window
    // starting here lets that job go once it holds the folder, and only where that stop ended the
    // run. One that was gone already, or a stop withdrawn, leaves the job as it is.
    let forced = false;
    if (target && starter && byWindow) {
      const ended = await starter.stop({ forget: false, force: target }).catch((error: unknown) => {
        console.warn(
          `[shell] could not stop the command that does not answer: ${(error as Error).message}`,
        );
        return undefined;
      });
      // A run gone on its own, with its stop never acted on, is not one this stop ended. A stop the
      // run claimed is waited for until it ended or was declined, its buttons away meanwhile.
      forced = ended === "ended";
    }
    // A stop asked through the folder is read by its run within a second: the app starts again
    // only once that run let the folder go, so it is never joined again in its own place.
    else if (target && stopCommand?.(target)) await this.released(target);
    if (this.closed) return;
    // The run named still holds the folder, or the records cannot say it let it go: the window
    // never joins it again in place of starting here, and its notice offers Start it here again.
    if (target && !this.letGo(this.options.beside.status(), target)) {
      this.recovering = false;
      if (this.relaunchAfterRecovery()) return;
      this.show(this.wanted);
      return;
    }
    this.options.relaunch({ startHere: true, ...(forced ? { letGoJob: true } : {}) });
  }

  /** Whether Restart it or Start it here sent a stop or start that can still act. */
  private recoveryPending(): boolean {
    return this.restart?.settled === false || this.recovering;
  }

  /**
   * Starts the app again on its own - a door that no longer takes the key,
   * the command back on a replaced program - but never while a recovery
   * this window sent can still act: the stop would outlive the window that
   * waits on it, and on Windows the start it defers to the run's end would
   * be lost. It starts again once that recovery settled
   * (`relaunchAfterRecovery`). True when it started again now.
   */
  private relaunchOnItsOwn(): boolean {
    if (this.closed) return false;
    if (this.recoveryPending()) {
      this.relaunchDeferred = true;
      return false;
    }
    this.options.relaunch();
    return true;
  }

  /** The start again `relaunchOnItsOwn` put off, once no recovery can act any more. True when it started again. */
  private relaunchAfterRecovery(): boolean {
    if (!this.relaunchDeferred || this.closed || this.recoveryPending()) return false;
    this.relaunchDeferred = false;
    this.options.relaunch();
    return true;
  }

  /** Whether `run` let the folder go, by a reading of the records that says so: another, or none, holds it. */
  private letGo(status: Pick<RunStatus, "running" | "run">, run: OwnedRun): boolean {
    return (
      status.running === false || (status.running === true && !sameRun(joinedRun(status), run))
    );
  }

  /** Waits, as long as a command waits for a stopped run, until `run` let the folder go. */
  private async released(run: OwnedRun): Promise<void> {
    const waitMs = this.options.beside.stopWaitMs ?? STOPPED_RUN_WAIT_MS;
    const readings = Math.ceil(waitMs / BESIDE_RUN_READ_MS);
    for (let read = 0; read < readings && !this.closed; read++) {
      if (this.letGo(this.options.beside.status(), run)) return;
      await new Promise((resolve) => setTimeout(resolve, BESIDE_RUN_READ_MS));
    }
  }

  /** The first mate welcomes the window: the notice goes, and the window takes what is the first mate's. */
  private back(): void {
    if (this.closed) return;
    launchMarks.mark("firstMateConnected");
    this.stopReading();
    // A run that welcomed the window: its next end gets a direct start of its own.
    this.kick = null;
    this.stoppedAt = null;
    this.unansweredSince = null;
    // A start, or Restart it, ends only on a welcome from the run it started, through the door that
    // run opened: never the run replaced, or one started by hand meanwhile.
    this.welcomedOn = this.window.connection();
    const status = this.options.beside.status();
    this.settleRestart(status);
    this.settleStart(status);
    this.restarting = false;
    const under = this.shown !== null || this.startsOver;
    this.startsOver = false;
    this.show(null);
    // The command came back on a new copy of the program: this window follows it, once a recovery
    // it sent can no longer act.
    if (this.options.beside.programReplaced() && this.relaunchOnItsOwn()) return;
    // A window that stood under the notice starts over, on the command that came back.
    if (under) this.options.restartWindows();
    this.joined = joinedRun(this.options.beside.status()) ?? this.joined;
    const reading = this.readTheirs().then((answered) => {
      // Only a first mate that answered is back; asks refused as its link dropped say nothing.
      if (!answered || this.reading !== reading) return answered;
      // A later drop of this same command is counted anew, and one that answered is read no more.
      this.reading = null;
      this.unansweredSince = null;
      if (this.window.inReach() && !this.moved) this.stopReading();
      // A first mate that answered after its notice went up, or after Restart it was pressed over
      // it, on this same connection: the window stops counting it and starts over on it.
      const under = this.wanted?.ending === "not-answering" || this.wanted?.ending === "restart";
      if (under && this.window.inReach()) {
        this.stopReading();
        this.show(null);
        this.options.restartWindows();
      }
      return answered;
    });
    this.reading = reading;
    // What the window asks next is answered from the copy kept here once the wait is over.
    this.answering = this.firstAnswers(reading);
  }

  /**
   * What the window takes from its first mate at each welcome: it says it
   * is open, on this connection, then reads the look, the keys, the Dock
   * choice and the dictation switch, and what the first mate shows now.
   * False when its asks were refused because the link dropped before the
   * first mate answered them.
   */
  private async readTheirs(): Promise<boolean> {
    const ask = <C extends CoreInvokeChannel>(channel: C) => this.window.dispatch(channel, []);
    const first = !this.welcomed;
    this.welcomed = true;
    try {
      await ask("inf:own-window:here");
      if (this.inFront) this.sayFront(true);
      if (this.someoneHere !== null) this.sayHere(this.someoneHere);
      const [look, keys, presence, dictation] = await Promise.all([
        ask("inf:shell:preferences"),
        ask("inf:settings:keys:get"),
        ask("inf:presence:get"),
        ask("inf:settings:dictation:get"),
      ]);
      const theirs: ShellPreferences = shellPreferencesSchema.parse(look);
      // Keys the first mate could not read are never installed over the copy here.
      this.look.follow(theirs, keys.unreadable ? undefined : keys.saved);
      this.options.beside.presence.setShowInDock(presence.showInDock);
      this.dictation = dictation.enabled;
    } catch (error) {
      // The copy kept here stands until the next welcome.
      if (error instanceof HomeOutOfReachError) {
        // Nothing was read: the next welcome reads everything, the notices included.
        if (first) this.welcomed = false;
        return false;
      }
    }
    if (first) await this.notices.seed();
    return true;
  }

  /**
   * Restart it's wait ends, from one reading of the records, once its
   * starter answered and either the records name a run this app's own agent
   * started that is not the one replaced, which welcomed this window on the
   * connection open now, through the local door that named that same run,
   * or the starter refused and the run replaced, by its process and start,
   * still runs. A welcome from the replaced run, however late it is handled,
   * came through that run's door, which named it. Read at each
   * welcome, at the starter's answer and at each join reading, so records
   * unreadable at any of them are read again once they recover, with no
   * further welcome.
   */
  private settleRestart(status: Pick<RunStatus, "running" | "run" | "lastStop">): void {
    const restart = this.restart;
    if (!restart?.settled || status.running !== true) return;
    // Refused: the run replaced still runs, or none was named and none ended, and joins again as
    // before the press: a start of it
    // still waiting ends once that same run welcomed the window (`settleStart`).
    if (restart.refused && (restart.from === null || sameRun(status.run, restart.from))) {
      this.restart = null;
      this.startedAt = restart.startedBefore;
      this.settleStart(status);
      this.redraw(status);
      return;
    }
    const owned = this.options.beside.ownedRun?.(status) ?? null;
    if (!owned || sameRun(owned, restart.from) || !this.welcomedBy(owned)) return;
    this.restart = null;
    this.startedAt = null;
    this.redraw(status);
  }

  /**
   * A start this window asked, Start it here or the window's own, ends once
   * the run its own agent started welcomed the window on the connection open
   * now, from one reading of the records: a run started by hand that
   * welcomes and leaves meanwhile ends nothing. Read at each welcome and each
   * join reading, so records unreadable at the welcome are read again once
   * they recover.
   */
  private settleStart(status: Pick<RunStatus, "running" | "run" | "lastStop">): void {
    if (this.startedAt === null || this.restart) return;
    const owned = this.options.beside.ownedRun?.(status) ?? null;
    if (owned && this.welcomedBy(owned)) this.startedAt = null;
  }

  /**
   * Whether `run` welcomed this window on the connection open now: the
   * newest welcome came through the local door that run opened, which named
   * it, and no other connection opened since. Only that run's door admits
   * the key the window dialed with.
   */
  private welcomedBy(run: OwnedRun): boolean {
    const on = this.window.connection();
    const welcomed = this.welcomedOn;
    return Boolean(
      welcomed &&
        on?.welcome === welcomed.welcome &&
        sameRun(welcomed.run, run) &&
        sameRun(on.run, run),
    );
  }

  /** The first mate is out of reach: read whether its command still runs, until it is back. */
  private away(): void {
    if (this.closed || this.timer) return;
    this.read();
    this.timer = setInterval(() => this.read(), BESIDE_RUN_READ_MS);
    this.timer.unref?.();
  }

  /**
   * Starts counting how long the running command has not answered, unless
   * it already counts for that same command: one started again since, as
   * after an update, a crash or Restart it, gets a wait of its own.
   */
  private countUnanswered(status: Pick<RunStatus, "run"> = this.options.beside.status()): void {
    const of = joinedRun(status);
    const same = of === null ? this.unansweredRun === null : sameRun(of, this.unansweredRun);
    if (this.unansweredSince !== null && same) return;
    this.unansweredSince = this.options.now();
    this.unansweredRun = of;
  }

  /**
   * Shows the notice asked for meanwhile, unless it says a run that no
   * longer holds the folder does not answer: the run there now is read, and
   * counted, on its own.
   */
  private redraw(status: Pick<RunStatus, "running" | "run">): void {
    const wanted = this.wanted;
    const left =
      wanted?.ending === "not-answering" &&
      status.running === true &&
      !sameRun(this.unansweredRun, joinedRun(status));
    if (!left) {
      this.show(wanted);
      return;
    }
    this.unansweredSince = null;
    this.show(this.restart ? this.restartingNotice() : null);
    if (!this.window.inReach()) this.away();
  }

  private stopReading(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One reading of the command's records: the notice, or none while a command runs. */
  private read(): void {
    const { beside, now } = this.options;
    const waitMs = entryWaitMs(beside.restartWaitMs, this.options.localWindow?.readyMs);
    const status = beside.status();
    const resetWaiting = () => beside.resetAsked?.() === true;
    if (startsOverOnStop(status, { moved: this.moved, resetWaiting })) {
      this.stopReading();
      if (this.recoveryPending()) {
        this.relaunchDeferred = true;
        return;
      }
      this.closed = true;
      this.options.relaunch();
      return;
    }
    let end = runEnd(status, this.joined);
    // The command this window started has not welcomed it yet: an end
    // recorded before it started is an earlier command's, and the window
    // waits for this one as long as it would for a start entry before showing the stopped notice.
    const started = this.startedAt;
    const neverStarted = started !== null && status.running === false && (end?.at ?? 0) < started;
    if (neverStarted)
      end =
        now() - started < waitMs
          ? null
          : { ending: "crashed", exitCode: null, of: null, at: started };
    if (!end) {
      this.stoppedAt = null;
      // A command that runs and has stayed out of reach past its wait is not answering. While a
      // connection to a run is still open, a reading of the records times no other run there,
      // which nothing has dialed: only the run behind that connection is counted, and only while
      // it still holds the folder; a holder it has not contacted gets its own wait once it does.
      const open = this.window.connection();
      if (status.running === true) {
        if (!open) this.countUnanswered(status);
      } else this.unansweredSince = null;
      const since = this.unansweredSince;
      const silent =
        status.running === true &&
        since !== null &&
        now() - since >= this.answerWaitMs() &&
        (!open || (sameRun(this.unansweredRun, open.run) && sameRun(open.run, joinedRun(status))));
      if (silent) this.restarting = false;
      this.show(
        silent ? this.notAnswering(status) : this.restarting ? this.restartingNotice() : null,
      );
      return;
    }
    this.stoppedAt ??= now();
    // A command that ended is not one that does not answer: the next one is counted anew.
    this.unansweredSince = null;
    const notice = commandNotice({
      end,
      entry: beside.startEntry(),
      // Counted from the command's own record of its stop, where it left one.
      goneFor: now() - (end.at ?? this.stoppedAt),
      waitMs,
    });
    // A run that ended without a clean stop, or a start, that nothing started in its wait: launchd
    // may hold the start it owes the job, as in its on-demand-only mode, so the window asks it once
    // to start the run directly before it says the first mate stopped. Once a start comes, the
    // window waits for it to welcome it as for any start; one that never ran says so.
    const kickStarter = beside.starter?.kick;
    if (notice?.state === "stopped" && kickStarter && KICKED_ENDINGS.has(notice.ending)) {
      if (!this.kick) {
        const kick: { result: KickOutcome | null } = { result: null };
        this.kick = kick;
        void kickStarter().then((result) => {
          if (this.closed || this.kick !== kick) return;
          kick.result = result;
          if (result === "started") this.startedAt = now();
          this.read();
        });
      }
      if (this.kick.result === null) {
        this.show({ state: "waiting", ending: notice.ending, byWindow: true });
        return;
      }
      if (this.kick.result === "never-ran") {
        this.show({ ...notice, byWindow: true, macStartDiagnostic: { kind: "never-ran" } });
        return;
      }
    }
    if (neverStarted && notice?.state === "stopped" && beside.starter?.macStartReason) {
      if (this.macStartDiagnostic?.startedAt !== started) {
        this.macStartDiagnostic = { startedAt: started, result: null };
        void beside.starter.macStartReason(started).then((result) => {
          if (
            this.closed ||
            this.startedAt !== started ||
            this.macStartDiagnostic?.startedAt !== started
          )
            return;
          this.macStartDiagnostic.result = result;
          this.read();
        });
      }
    }
    const diagnostic =
      neverStarted && this.macStartDiagnostic?.startedAt === started
        ? this.macStartDiagnostic.result
        : null;
    // Beside the program this window starts, the notice speaks of the person's first mate.
    this.show(
      notice && beside.starter
        ? { ...notice, byWindow: true, ...(diagnostic ? { macStartDiagnostic: diagnostic } : {}) }
        : notice,
    );
  }

  private show(shown: CommandNotice | null): void {
    // While Restart it's starter has not answered, or Start it here is stopping a silent run, the
    // stop may still end the run it names: whatever is asked for meanwhile, a welcome's or a late
    // answer's no notice included, is kept for when it settles, and the waiting notice stays, with
    // nothing that offers what it would refuse.
    const notice =
      this.restart?.settled === false
        ? this.restartingNotice()
        : this.recovering
          ? {
              state: "waiting" as const,
              ending: "not-answering" as const,
              ...(this.recoveringByWindow ? { byWindow: true as const } : {}),
            }
          : shown;
    this.wanted = shown;
    const was = this.shown;
    if (
      was?.state === notice?.state &&
      was?.ending === notice?.ending &&
      was?.byWindow === notice?.byWindow &&
      was?.retries === notice?.retries &&
      JSON.stringify(was?.macStartDiagnostic) === JSON.stringify(notice?.macStartDiagnostic)
    )
      return;
    this.shown = notice;
    this.options.changed();
  }

  /** This window's own update status, with the work the first mate still resumes after one. */
  private async withResuming(status: UpdateStatus): Promise<UpdateStatus> {
    if (status.work || !this.window.inReach()) return status;
    try {
      const hold = await this.window.dispatch("inf:update:hold", ["status"]);
      return hold.work ? { ...status, work: hold.work } : status;
    } catch {
      return status;
    }
  }
}

function joinedRun(status: Pick<RunStatus, "run">): JoinedRun | null {
  return status.run ? { pid: status.run.pid, startedAt: status.run.startedAt } : null;
}

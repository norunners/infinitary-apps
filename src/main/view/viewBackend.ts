import { createServer, type Server } from "node:http";
import type { Socket } from "node:net";
import type { BrowserViewer } from "@core/browser/browserViews";
import { AUTOMATION_SEVERAL_TIMES, previewArgsFor } from "@core/connection/automationCompatibility";
import {
  HOME_ADDED_ADDRESSES,
  MCP_OWN_APPS,
  SIGN_IN_ATTEMPTS,
} from "@core/connection/cardCompatibility";
import { contractChange, listsChange } from "@core/connection/contractChanges";
import {
  BROWSER_FROM_ANY_VIEW,
  DEVICES_FROM_A_VIEW,
  EVERY_VIEW_ASKS,
  PANELS_IN_EVERY_WINDOW,
} from "@core/connection/viewHello";
import { computerName } from "@core/devices/computerName";
import { dialHome } from "@core/devices/dial";
import { HomeLink, type HomeLinkOptions, type HomeLinkState } from "@core/devices/homeLink";
import type { Joined, JoinedHome } from "@core/devices/joinedHome";
import {
  answerReachAsk,
  pinnedReach,
  pinnedReachThrough,
  type ReachDial,
} from "@core/homeMove/reach";
import type { HostNotifications } from "@core/host";
import { hostPlatform } from "@core/platform";
import type { FreshAuthentication } from "@core/secrets/approvals";
import { SIGN_IN_RETURN } from "@core/signInReturns";
import type { ClientTailscaleDialer } from "@core/tailscale/clientDialer";
import {
  followPrivateNetwork,
  holdsPrivateNetwork,
  tailscaleReport,
} from "@core/tailscale/privateNetwork";
import { AppFollowsHome } from "@core/update/appFollowsHome";
import type { UpdateChecker } from "@core/update/updateChecker";
import { ACTIONS } from "@shared/actions";
import {
  APP_FOLLOW_HOME_FIRST,
  APP_FOLLOWS_HOME,
  APP_UPDATE_LIVE,
  appUpdateAskSchema,
} from "@shared/appFollow";
import {
  type FoldedInto16,
  hasSince16,
  homeAnswersUpdate,
  homeHearsWhileReading,
  sideToUpdate,
} from "@shared/contractFeatures";
import { HERE, HOME } from "@shared/deviceNames";
import { type DeviceFold, splitDialAddress, type ThisMac } from "@shared/devices";
import { replayedPointing } from "@shared/events";
import { HOME_UPDATE_STATUS, homeUpdateSchema } from "@shared/homeUpdate";
import * as m from "@shared/i18n/messages.generated";
import {
  type CoreInvokeChannel,
  type InvokeResponse,
  isViewInvokeChannel,
  openPageSchema,
  PROTOCOL_VERSION,
  type PushChannel,
  parseInvokeRequest,
  signInEndedSchema,
  signInPageSchema,
} from "@shared/ipc";
import { type OwnList, ownListJoinedSchema, ownListSchema } from "@shared/ownList";
import type { PanelSettingName } from "@shared/panelSettingNames";
import { panelSettingsNow } from "@shared/panelSettings";
import { personalSnapshotSchema } from "@shared/personal/manifest";
import { type ShellPreferences, shellPreferencesSchema } from "@shared/preferences";
import type { SecretBringInput } from "@shared/secretBring";
import { SECRET_COPY_WORDS, type SecretsView, secretActionSchema } from "@shared/secrets";
import { HOME_GOODBYE_LIVE } from "@shared/standby";
import type { TailscaleStatus } from "@shared/tailscale";
import {
  answerKeyReminders,
  answerLocalTailscale,
  answerWindowAsk,
  isLocalTailscaleWindowChannel,
  type WindowKeyReminders,
} from "@shared/windowAnswer";
import { WINDOW_ASK_LIVE, WINDOW_ONLY_CHANNELS, windowAskSchema } from "@shared/windowAsks";
import {
  type DeviceWorkSetup,
  deviceWorkSetupSchema,
  WORK_SETUP_LIVE,
  type WorkSetupReport,
  workSetupAskSchema,
} from "@shared/workSetup";
import type { MacApproverHost } from "../../core/secrets/approverKey";
import type { SecretClipboard } from "../../core/secrets/clipboard";
import { BrowserWatches, isBrowserWatchChannel } from "./browserWatches";
import { skippedAnswersFor } from "./cardAnswerSkipped";
import { noteWordsUnheard, pressInputFor } from "./cardPressInput";
import { crewmateFilesUnheard, crewmateLineTooLong } from "./crewmateTabFiles";
import { crewTranscriptArgsFor } from "./crewTranscriptHeld";
import { homeCardReads } from "./homeCardReads";
import { signInRequestForHome } from "./legacySignInChannels";
import { MacApprover } from "./macApprover";
import { namedCards, namedHere, namedHereError } from "./namedHere";
import { PairedClipboard } from "./pairedClipboard";
import { panelReadArgsFor } from "./panelReadNames";
import { projectsListedFrom } from "./projectsListed";
import { ViewLook } from "./viewLook";
import { ViewNotices } from "./viewNotices";
import { type TakeOverOutcome, ViewTakeOver, viewTakeOverWords } from "./viewTakeOver";

/** A reset of the first mate's computer asked from here (`home-reset.md`, docs/reset.md). */
const HOME_RESET = contractChange("home-reset");
/** The first mate takes a whole set of pictures in one message (docs/composer.md, "Paste and limits"). */
const PICTURE_SETS = contractChange("message-picture-sets");
/** The first mate takes any attached file up to 25 MB together in one message (docs/composer.md, "Files"). */
const ANY_FILES = contractChange("message-any-files");
/** A panel's setting change from a view (`panel-settings-from-a-view.md`). */
const PANEL_SETTINGS = contractChange("panel-settings-from-a-view");
/** The first mate takes >25 MB file references up to 1 GB (`message-file-references.md`). */
const FILE_REFERENCES = contractChange("message-file-references");
/** A project's name and tags changed from here (`paired-project-edits.md`). */
const PAIRED_PROJECT_EDITS = contractChange("paired-project-edits");
/** A home that keeps a custom connection's allowance reader (`custom-allowance-reader.md`). */
const CUSTOM_ALLOWANCE_READER = contractChange("custom-allowance-reader");
/** A home that carries a work computer's sign-in with another account there (`computer-sign-in-another.md`). */
const COMPUTER_SIGN_IN_ANOTHER = contractChange("computer-sign-in-another");
/** Settings -> Secrets from a view (`secrets-from-a-view.md`). */
const SECRETS_FROM_A_VIEW = contractChange("secrets-from-a-view");
const PAIRED_SECRET_COPY = contractChange("paired-secret-copy");
const SIGNED_SECRET_REMOVALS = contractChange("signed-secret-removals");
const SECRET_APPROVER_FROM_CONTROLLER = contractChange("secret-approver-from-controller");
/** One list of own styles and themes, kept there (docs/view.md, "Your own styles and themes"). */
const SHARED_OWN_LIST = contractChange("shared-own-list");
/** Settings -> Secrets' requests, which a first mate there answers from here only with `secrets-from-a-view`. */
const SECRETS_PAGE: ReadonlySet<CoreInvokeChannel> = new Set<CoreInvokeChannel>([
  "inf:secrets:shown",
  "inf:secrets:view",
  "inf:secrets:entry",
  "inf:secrets:action",
  "inf:secrets:history",
]);

/** Whether a preview or save sends a schedule with further times of day. */
function timesSent(channel: string, args: readonly unknown[]): boolean {
  const first = args[0] as { alsoAt?: unknown; spec?: { alsoAt?: unknown } } | undefined;
  if (channel === "inf:automation:preview") return first?.alsoAt !== undefined;
  if (channel === "inf:automation:save") return first?.spec?.alsoAt !== undefined;
  return false;
}

/**
 * The app as a view of another Mac (docs/view.md): the main process's
 * stand-in for the core it no longer runs. The window keeps every call it
 * makes; this decides who answers each one.
 *
 * - The core channels a view may ask (`reach: "views"`) go to the other Mac
 *   over the connection (`HomeLink`), as the captain at another Mac, and a
 *   page it would open for one of them opens here.
 * - This Mac's own look is answered here (`ViewLook`), and so is its own
 *   update notice: this Mac's installed app and the release page it opens.
 * - A task's browser is watched over that connection too, as one viewer for
 *   every window here: the other Mac sends this connection its pictures, and
 *   each goes to the windows that watch that task (docs/view.md, "A task's
 *   browser on a view").
 * - Everything else stays on the other Mac - a Secrets use's rehearsal,
 *   voice, panels and Observe - and is refused here without being sent.
 *
 * Only the pushes a view shows reach the window; the other Mac's own look
 * is never one of them. A change asked while that Mac is out of reach is
 * refused at once and never sent later.
 *
 * Its cards notify on this Mac as they do on the other (docs/view.md,
 * "Notifications"): the same notifier reads the same card pushes, while
 * this Mac's window is in the background and the other Mac's own switch
 * is on.
 */

/**
 * The pushes a view shows, with what its Settings follow: a sign-in's steps,
 * the sign-ins where projects live, integrations, Diagnostics, and the
 * computers and phones with their sign-ins (`DEVICES_FROM_A_VIEW`). The
 * rest are the other Mac's own: its look, voice and panels.
 */
export const VIEW_PUSHES: ReadonlySet<PushChannel> = new Set<PushChannel>([
  "inf:event",
  "inf:cards",
  "inf:cards:thread",
  "inf:quota",
  "inf:models:changed",
  "inf:tasks",
  "inf:tasks:delta",
  "inf:auth:prompt",
  "inf:auth:notice",
  "inf:forges",
  "inf:integrations",
  "inf:sharing",
  "inf:devices",
  "inf:devices:addresses",
  "inf:devices:tailscale",
  // The first mate's computer's administrator policy, for Settings' rows Set by your organization.
  "inf:policy",
  "inf:devices:tailscale:devices",
  "inf:devices:nearby",
  "inf:devices:sign-ins",
  "inf:devices:sign-in",
  "inf:computers:presence",
  "inf:computers:resources",
  // Settings -> Secrets follows the first mate's Secrets (`secrets-from-a-view`); the push carries no secret.
  "inf:secrets:changed",
  // The captain's panels, drawn here from the first mate's own files.
  "inf:plugins:personal",
  "inf:plugins:db",
]);

/** A panel being built shows only in a window on the first mate's own computer. */
function withoutDrafts(payload: unknown): unknown {
  const snapshot = personalSnapshotSchema.safeParse(payload);
  if (!snapshot.success) return payload;
  const { drafts: _drafts, ...shown } = snapshot.data;
  return shown;
}

/** Channels answered from this Mac's own look. */
export const OWN_LOOK = new Set<CoreInvokeChannel>([
  "inf:shell:preferences",
  "inf:settings:appearance:get",
  "inf:settings:appearance:set",
  "inf:settings:layout:get",
  "inf:settings:layout:set",
]);

/**
 * What a window beside this computer's own first mate asks of that first mate
 * while it shows another: its look, and the list of own styles and themes
 * that look shows, so Remove acts on the list Settings lists
 * (docs/view.md, "Several first mates").
 */
export const WINDOW_LOOK = new Set<CoreInvokeChannel>([
  ...OWN_LOOK,
  "inf:settings:own-list:get",
  "inf:settings:own-list:remove",
]);

/** Channels about the app installed on this Mac: its update notice and release page. */
export const OWN_APP = new Set<CoreInvokeChannel>([
  "inf:update:status",
  "inf:update:check",
  "inf:update:channel",
  "inf:update:open-release",
  "inf:update:install",
  "inf:update:later",
  "inf:update:password-free-off",
]);

/** The pictures and project fonts this run has shown, by name, up to this many bytes; a name never changes its bytes. */
const PICTURE_CACHE_BYTES = 64 * 1024 * 1024;

/** The home folds a Mac's two entries into one (`devices-fold.md`). */
const DEVICES_FOLD = contractChange("devices-fold");
const USAGE_TASK_SORT = contractChange("usage-task-sort");

type Link = Pick<HomeLink, "start" | "invoke" | "state" | "leave" | "close"> &
  Partial<Pick<HomeLink, "reachAt" | "reachedAddress">>;

export type ViewBackendOptions = {
  joined: JoinedHome;
  /**
   * Where this computer's own look is kept, when not beside `joined`: one
   * look for every first mate a computer with several keeps (docs/view.md,
   * "Several first mates").
   */
  lookStore?: JoinedHome;
  record: Joined;
  /** Hands a push to this Mac's windows. */
  broadcast: (channel: PushChannel, payload: unknown) => void;
  /** This Mac's Notification Center, and whether its window is in front. */
  notifications: HostNotifications;
  /** What this app is changed; the window follows it. */
  onThisMac: (thisMac: ThisMac) => void;
  /** The other Mac took this one off its list. */
  onRemoved: () => void;
  /**
   * The first mate moved to this computer (docs/devices.md, "Moving the
   * first mate"): the window starts over as this computer's own first mate.
   */
  onMovedHere?: () => void;
  /** This Mac's own installed app's update checker. */
  updates: UpdateChecker;
  /**
   * Opens a page in this computer's browser: one the first mate would have
   * opened there (`inf:app:open-page`). Absent, such a page is not opened.
   */
  openPage?: (url: string) => Promise<void>;
  /**
   * The loopback address this computer catches a sign-in's return on
   * (docs/view.md, "A sign-in that returns to the first mate's computer"):
   * 127.0.0.1, as the provider sends the browser there; a test playing two
   * computers on one Linux PC gives another of its own addresses.
   */
  returnHost?: string;
  /**
   * The request that folds this window's entry into the one this Mac's work
   * keeps (`foldProof`, docs/devices.md, "One computer, one entry"), asked
   * once a welcome lists `devices-fold`; the home then removes this entry
   * and the window carries on as the other.
   */
  fold?: DeviceFold;
  /** Opens the link to the other Mac; tests stand in their own. */
  link?: (options: HomeLinkOptions) => Link;
  /**
   * How the link dials: for a Mac that Mac reaches over its own SSH, the
   * route this Mac's work keeps (docs/view.md, "A Mac that runs work");
   * by default every address the grant keeps, then `find`.
   */
  dial?: HomeLinkOptions["dial"];
  remoteAccessSignal?: AbortSignal;
  /**
   * What this Mac approves the other computer's Secrets uses with, made when
   * first needed (docs/secrets.md, "Remote decisions"); none, and an Allow
   * pressed here is refused with where to set this Mac up.
   */
  approver?: () => MacApproverHost | undefined;
  secretClipboard?: SecretClipboard;
  /**
   * This computer's own system confirmation on every system - Touch ID or a
   * Mac's password, Windows Hello or a Windows password, polkit - with which
   * it confirms setting up an approving device on a home that cannot confirm
   * the person (docs/secrets.md, "Setting up from a computer that controls it").
   * A Windows PC also confirms Take over with it, since a copy there approves no
   * other computer's uses (docs/devices.md, "Taking over"); elsewhere Take over
   * asks the approver's Touch ID or password.
   */
  ownAuthentication?: () => FreshAuthentication | undefined;
  /** The system this computer runs, whose words Take over says; this process's own by default. */
  platform?: NodeJS.Platform;
  /** This Mac's own name, as it joined the other computer (`ownComputerName`); macOS's name for it by default. */
  name?: () => Promise<string>;
  /**
   * The version of Infinitary this app is, which its hello tells the other
   * computer (docs/devices.md, "Each copy's version"); unsaid when absent.
   */
  appVersion?: string;
  /**
   * The addresses heard announcing Infinitary on the local network, the
   * default dial's last way to that Mac (docs/devices.md, "Finding the home
   * again"); none when absent.
   */
  find?: () => Promise<readonly string[]>;
  /** Dials a Tailscale target through this computer's built-in Tailscale device when saved addresses fail. */
  dialTailscale?: (target: string, timeoutMs: number, signal?: AbortSignal) => Promise<Socket>;
  /**
   * How this window dials directly for your devices' check before a move
   * (`inf:devices:reach`); `pinnedReach` unless a test stands in a network
   * that does not route there.
   */
  reachDial?: ReachDial;
  /** This computer's built-in Tailscale controller, answered remotely when another controlling app toggles it. */
  localTailscale?: Pick<ClientTailscaleDialer, "status" | "setEnabled" | "logout" | "subscribe">;
  /**
   * Whether this computer holds a private-network address of its own, said
   * beside its Tailscale status (`computer-private-network`); its own
   * addresses unless a test stands one in.
   */
  privateNetwork?: () => boolean;
  /**
   * When this window carried on as the entry its Mac's work keeps, after the
   * entry it held was removed (`Shell`); the window says so.
   */
  carriedOn?: number;
  /**
   * The view this one carries on from (`Shell`): its catch-up count, so the
   * windows here catch up again at this connection's first welcome, and its
   * watches of tasks' browsers, asked again there.
   */
  from?: ViewBackend;
  /**
   * This Mac's own work folder, where it keeps a copy of the first mate's
   * record when the captain named it (docs/devices.md, "Taking over"); none
   * for a Mac that runs no work.
   */
  workDir?: string;
  /**
   * Each time the link to the other Mac is caught up, at the start too: a
   * Mac that runs work checks its work half then (docs/view.md, "A Mac that
   * runs work").
   */
  onConnected?: () => void;
  /** The other Mac's Fix it on this Mac's row: check the work half again. */
  onSetUpWork?: () => void;
  /** This Mac's own key reminder, which the first mate there may ask this window to switch. */
  keyReminders?: () => WindowKeyReminders | null;
  /**
   * Whether nobody uses this app now (docs/view.md, "Following the home's
   * version"): no window of it in front and none holding words not yet sent.
   * Absent, someone always does, so the app starts again only when asked.
   */
  nobodyHere?: () => boolean;
  /**
   * Whether a window of this app holds words not yet sent, which the home's
   * Update app waits for too. Absent, some always may, so it never starts again.
   */
  wordsLeft?: () => boolean;
  /** The first mate there said the captain acted on a phone (`inf:window:captain-on-phone`). */
  phoneActed?: () => void;
  /**
   * A link kept to a first mate the window does not show (docs/view.md,
   * "Several first mates"): until `showing(true)` it opens no page, catches
   * no sign-in's return, follows no version of its own accord, writes no
   * look and answers no ask about the window but a switch, sign-out or
   * status read of this computer's own built-in Tailscale, since the window
   * is another first mate's. Its cards still notify, and Update app pressed on
   * this computer's row there still catches up to that computer's version.
   */
  background?: boolean;
};

/** What this Mac's window found of its work half, told to its home (`work-setup.md`). */
const WORK_SETUP = contractChange("work-setup");
/** Newer saved work and a copy that was gone, in a work report (`work-setup-newer-work.md`). */
const WORK_SETUP_NEWER = contractChange("work-setup-newer-work");
/** An address the captain typed in a task's browser (`browser-typed-address.md`). */
const TYPED_ADDRESS = contractChange("browser-typed-address");
/** What a computer can do, chosen as it is added (`device-add-abilities.md`). */
const ADD_ABILITIES = contractChange("device-add-abilities");

/** Whether an add asks for what its form chose, which only a home with the change reads. */
function formChoseAbilities(channel: string, rawArgs: readonly unknown[]): boolean {
  const options = rawArgs[channel === "inf:devices:invite" ? 0 : 1];
  return typeof options === "object" && options !== null && "abilities" in options;
}
/** The captain's Open over http in a task's browser (`browser-open-over-http.md`). */
const OVER_HTTP = contractChange("browser-open-over-http");

/** A work report as a home reads it: one from before hears neither newer saved work nor a copy that was gone. */
function toldHome(
  report: WorkSetupReport,
  changes: Parameters<typeof listsChange>[0],
): WorkSetupReport {
  if (listsChange(changes, WORK_SETUP_NEWER)) return report;
  const { copyGone: _gone, ...before } = report;
  return before.reason === "newer-work" ? { ...before, reason: "not-reached" } : before;
}

/** Check for new models on an account row (`model-check.md`). */
const MODEL_CHECK = contractChange("model-check");

/** A window that says whether it is in front (`window-front.md`). */
const WINDOW_FRONT = contractChange("window-front");

/** A window that says whether someone is at its computer (`someone-here.md`). */
const SOMEONE_HERE = contractChange("someone-here");

/** A Mac approver's own Touch ID or password; a Windows PC's signer lends no confirmation. */
function macAuthentication(host: MacApproverHost | undefined) {
  return host && "authentication" in host ? host.authentication : undefined;
}

/** An app that follows its home's version and tells it each step (`app-follows-home.md`). */
const APP_FOLLOWS = contractChange(APP_FOLLOWS_HOME);
const POLICY_LOCKED_VALUES = contractChange("policy-locked-values");
const HOME_FIRST = contractChange(APP_FOLLOW_HOME_FIRST);

export class ViewBackend {
  readonly look: ViewLook;
  private readonly link: Link;
  private readonly notices: ViewNotices;
  private readonly approver: MacApprover;
  private readonly pairedClipboard: PairedClipboard | undefined;
  private pairedCopyView: SecretsView | undefined;
  /** The other Mac's cards as last heard, named here, before this Mac's approver shapes them. */
  private cardsHeard: unknown;
  private readonly joined: JoinedHome;
  private readonly record: Joined;
  /**
   * The address Try it reached the first mate at with its key, until this
   * window's next welcome: the window gives it to the home when that
   * connection reached the home there (docs/view.md, "Out of reach: another
   * address").
   */
  private giving: string | null = null;
  private caughtUp = 0;
  /** The times the link came back after a drop, replayed or not (`ThisMac`'s `linkBack`). */
  private linkBack = 0;
  /** Whether the link was welcomed before, so the next welcome is a return. */
  private welcomedOnce = false;
  /** A return counted that the window has not been told yet. */
  private linkBackUntold = false;
  /** The pushes a replaying welcome sent again are still arriving. */
  private replaying = false;
  private readonly pictures = new Map<string, Uint8Array>();
  private pictureBytes = 0;
  private seeding: Promise<void> | null = null;
  /** The one read or join of the list there in flight, after a welcome. */
  private following: Promise<void> | null = null;
  private disposed = false;
  private readonly unsubLocalTailscale?: () => void;
  private readonly unfollowNetwork?: () => void;
  private readonly privateNetwork: () => boolean;
  /** Whether this Mac's window is in front, as it last said (`front`). */
  private inFront = false;
  /** Whether someone is at this Mac, as its program last read it (`here`). */
  private someoneHere: boolean | null = null;
  /** The fold was asked on this view (`foldOnce`). */
  private folded = false;
  /**
   * Each task's browser a window here watches: the other Mac hears one
   * watch per task, asked again whenever this connection is welcomed again.
   */
  private readonly browsers: BrowserWatches;
  /** The sign-in there whose return this computer waits for, and its listener while it has one. */
  private signInReturn: { id: string; caught: boolean; server: Server | null } | null = null;
  /** Take over from the copy this Mac keeps, while the first mate is out of reach. */
  private readonly taking: ViewTakeOver | null;
  /** What this Mac's own check last found of its work half (`workSetupFound`). */
  private workFound: WorkSetupReport | null = null;
  /** What the other Mac's list says of this Mac's work: whether it is in reach, and why not. */
  private workThere: { inReach: boolean; workSetup?: DeviceWorkSetup } | null = null;
  /** This app catching up with the other Mac's version (docs/view.md, "Following the home's version"). */
  private readonly follows: AppFollowsHome;
  /** The window shows another first mate (`ViewBackendOptions.background`). */
  private background: boolean;

  constructor(private readonly options: ViewBackendOptions) {
    this.privateNetwork = options.privateNetwork ?? (() => holdsPrivateNetwork());
    this.joined = options.joined;
    this.record = options.record;
    this.background = options.background ?? false;
    this.look = new ViewLook(
      options.lookStore ?? options.joined,
      (value) => options.broadcast("inf:shell:preferences", value),
      () => this.listShared(),
      options.joined,
    );
    this.notices = new ViewNotices(options.notifications, (channel, args) =>
      this.link.invoke(channel, args),
    );
    this.pairedClipboard = options.secretClipboard?.concealed
      ? new PairedClipboard(options.secretClipboard, () =>
          options.broadcast("inf:secrets:changed", {}),
        )
      : undefined;
    this.approver = new MacApprover({
      host: () => options.approver?.(),
      label: () => (options.name ? options.name() : computerName()),
      home: () => this.homeName(),
      invoke: (channel, args) => this.link.invoke(channel, args),
      authentication: () =>
        options.ownAuthentication?.() ?? macAuthentication(options.approver?.()),
      // The window's cards follow whether this Mac approves and which waiting brings hand kept keys.
      changed: () => {
        if (this.cardsHeard !== undefined)
          options.broadcast("inf:cards", this.approver.shown(this.cardsHeard));
        options.broadcast("inf:secrets:changed", {});
      },
    });
    this.browsers = new BrowserWatches(
      (channel, args) => this.link.invoke(channel, args),
      () => this.homeLacks(BROWSER_FROM_ANY_VIEW),
    );
    if (options.from) {
      this.caughtUp = options.from.caughtUp;
      this.linkBack = options.from.linkBack;
      options.from.browsers.handTo(this.browsers);
    }
    this.taking =
      options.workDir && options.record.grant.kind === "mac"
        ? new ViewTakeOver({
            workDir: options.workDir,
            deviceId: options.record.grant.deviceId,
            authentication: () =>
              ((options.platform ?? hostPlatform()) === "win32"
                ? options.ownAuthentication?.()
                : undefined) ?? macAuthentication(options.approver?.()),
            words: viewTakeOverWords(options.platform ?? hostPlatform()),
            started: () => options.onMovedHere?.(),
            changed: () => this.changed(),
          })
        : null;
    this.taking?.watchReach();
    this.follows = new AppFollowsHome({
      updates: options.updates,
      homeVersion: () => this.homeAppVersion(),
      tell: (report) => {
        if (this.disposed || !listsChange(this.link.state().homeChanges, APP_FOLLOWS)) return;
        this.link.invoke("inf:devices:app-follow", [report]).catch((error: unknown) => {
          console.warn(
            `[view] could not tell the other Mac how this app catches up: ${String(error)}`,
          );
        });
      },
      nobodyHere: () => options.nobodyHere?.() ?? false,
      wordsLeft: () => options.wordsLeft?.() ?? true,
      hearsPolicy: () => listsChange(this.link.state().homeChanges, POLICY_LOCKED_VALUES),
      hearsHomeFirst: () => listsChange(this.link.state().homeChanges, HOME_FIRST),
    });
    const open = options.link ?? ((linkOptions) => new HomeLink(linkOptions));
    this.link = open({
      grant: options.record.grant,
      // A Mac that also runs this home's work says this connection controls it.
      as: "view",
      ...(options.appVersion ? { appVersion: options.appVersion } : {}),
      dial:
        options.dial ??
        ((grant, reached, signal) =>
          dialHome(grant, {
            reached,
            signal:
              options.remoteAccessSignal && signal
                ? AbortSignal.any([options.remoteAccessSignal, signal])
                : (options.remoteAccessSignal ?? signal),
            ...(options.find ? { find: options.find } : {}),
            ...(options.dialTailscale ? { dialTailscale: options.dialTailscale } : {}),
          })),
      // Every address that Mac offers, kept for the next time this Mac starts.
      onRoutes: (routes) => {
        try {
          this.joined.routes(routes.at, routes.also);
        } catch (error) {
          console.warn(`[view] could not keep where the other computer listens: ${String(error)}`);
        }
      },
      // A home a move left behind is never this Mac's again; a move is followed.
      homeNumber: options.joined.homeNumber(),
      onHomeNumber: (homeNumber) => {
        try {
          this.joined.keepHomeNumber(homeNumber);
        } catch (error) {
          console.warn(`[view] could not keep the home number: ${String(error)}`);
        }
      },
      // A second home with the same number but another takeover is refused and asked about.
      heardTakeOver: options.joined.heardTakeOver(),
      onTakeOver: (heard) => {
        try {
          this.joined.keepHeardTakeOver(heard);
        } catch (error) {
          console.warn(`[view] could not keep the takeover: ${String(error)}`);
        }
      },
      onMoved: (moved) => {
        if (moved.to === options.record.grant.deviceId) options.onMovedHere?.();
      },
      onPush: (channel, pushed, replayed) => {
        // The first mate's own cards name its computer where they say this computer.
        if (channel === "inf:cards") this.cardsHeard = namedCards(pushed, () => this.homeName());
        const payload = channel === "inf:cards" ? this.approver.shown(this.cardsHeard) : pushed;
        // A use or the captain's switch for this Mac changed there.
        if (channel === "inf:secrets:changed") void this.approver.refresh();
        if (channel === "inf:cards") this.notices.observe(payload);
        if (channel === "inf:app:open-page") this.openPage(payload, replayed);
        if (channel === "inf:window:captain-on-phone" && !replayed) options.phoneActed?.();
        if (channel === "inf:app:sign-in-page") void this.openSignInPage(payload, replayed);
        if (channel === "inf:app:sign-in-ended") this.signInEnded(payload);
        // The first mate's look stays its own; only its panels switch is heard here.
        if (channel === "inf:shell:preferences") {
          this.heardPanels(payload);
          this.heardOwnList(payload);
        }
        if (channel === "inf:devices") this.heardDevices(payload);
        if (VIEW_PUSHES.has(channel as PushChannel) && !replayedPointing(channel, pushed, replayed))
          options.broadcast(
            channel as PushChannel,
            channel === "inf:plugins:personal" ? withoutDrafts(payload) : payload,
          );
      },
      onLive: (channel, payload) => {
        if (channel === "inf:browser:frame") this.browsers.show(payload);
        // The first mate's computer is going to sleep: Take over says so.
        if (channel === HOME_GOODBYE_LIVE) this.taking?.heardGoodbye();
        // Update app on this app's row there: catch up now, and start again once no words are left unsent.
        if (channel === APP_UPDATE_LIVE) {
          const ask = appUpdateAskSchema.safeParse(payload);
          if (ask.success && ask.data.deviceId === options.record.grant.deviceId)
            this.follows.askedNow();
        }
        // Fix it on this Mac's row there.
        if (channel === WORK_SETUP_LIVE) {
          const ask = workSetupAskSchema.safeParse(payload);
          if (ask.success && ask.data.deviceId === options.record.grant.deviceId)
            options.onSetUpWork?.();
        }
        // A Settings change the first mate there asked of this Mac's own window. Kept in the
        // background, it answers only asks of this Mac's own built-in Tailscale, which its row
        // there offers live from the status this link pushes; every other ask stays unanswered.
        if (channel === WINDOW_ASK_LIVE && (!this.background || asksLocalTailscale(payload)))
          void answerWindowAsk(
            payload,
            options.record.grant.deviceId,
            (asked, args) =>
              isLocalTailscaleWindowChannel(asked)
                ? answerLocalTailscale(options.localTailscale, asked, args)
                : asked === "inf:devices:reach"
                  ? answerReachAsk(
                      args,
                      options.reachDial ?? pinnedReach,
                      options.dialTailscale ? pinnedReachThrough(options.dialTailscale) : null,
                      options.remoteAccessSignal,
                    )
                  : WINDOW_ONLY_CHANNELS.has(asked)
                    ? Promise.resolve(answerKeyReminders(options.keyReminders?.(), asked, args))
                    : this.dispatch(asked as CoreInvokeChannel, [...args]),
            (id, answer) => this.link.invoke("inf:view:answer", [id, answer]),
          );
        // A streamed reply piece or a tool's start or end, outside the numbering.
        if (channel === "inf:event") options.broadcast("inf:event", payload);
        // The computers' live readings, outside the numbering.
        if (channel === "inf:computers:resources")
          options.broadcast("inf:computers:resources", payload);
        // An open card's draft another window changed, outside the numbering.
        if (channel === "inf:cards:draft") options.broadcast("inf:cards:draft", payload);
      },
      // Counted before the state turns in reach, and said with it, so the
      // window goes from out of reach to catching up with no moment of live
      // between.
      onWelcoming: (catchUp, missed) => {
        this.replaying = catchUp === "replay" && missed > 0;
        if (catchUp === "reload") this.caughtUp += 1;
        // A return, replayed or not and however short the drop: the window
        // asks its one-time reads again, live pushes it missed among them.
        if (this.welcomedOnce) {
          this.linkBack += 1;
          this.linkBackUntold = true;
        }
        this.welcomedOnce = true;
      },
      onCaughtUp: (catchUp) => {
        // A return within the link's grace changes no state, so it is said here.
        if (this.linkBackUntold) this.changed();
        this.giveAddress();
        this.taking?.heardAgain();
        // The first mate there forgot it with the last connection.
        if (this.inFront) this.sayFront(true);
        if (this.someoneHere !== null) this.sayHere(this.someoneHere);
        this.followLook();
        void this.readPanels();
        void this.approver.refresh();
        // A new connection: the other Mac forgot every watch with the last one.
        this.browsers.again();
        options.onConnected?.();
        // A home on a newer version has this app follow it, while the window shows it.
        if (!this.background) this.follows.connected();
        if (options.localTailscale) this.sayTailscale(options.localTailscale.status());
        // Read again whole - at the start too - what the other Mac holds is
        // old news here, as restored cards are there. A replay needs
        // nothing: the missed pushes follow, and a card that became ready
        // while this Mac could not hear it is news.
        if (catchUp === "reload") {
          // Whether the sign-in there still waits is not known: its page again starts anew.
          this.endSignInReturn();
          this.notices.startOver();
        }
      },
      // Catching up with the other Mac's version ends with the connection it read it on.
      onDropped: () => this.follows.lost(),
      onReplayed: () => {
        if (!this.replaying) return;
        this.replaying = false;
        this.changed();
      },
      onState: (state) => this.followed(state),
    });
    this.unsubLocalTailscale = options.localTailscale?.subscribe((status) => {
      if (!this.disposed && this.link.state().contact === "in-reach") this.sayTailscale(status);
    });
    const localTailscale = options.localTailscale;
    this.unfollowNetwork = localTailscale
      ? followPrivateNetwork(this.privateNetwork, () => {
          if (!this.disposed && this.link.state().contact === "in-reach")
            this.sayTailscale(localTailscale.status());
        })
      : undefined;
    this.link.start(options.remoteAccessSignal);
  }

  // Its home hears its own private network beside the status once it lists the change.
  private sayTailscale(status: TailscaleStatus): void {
    void this.link
      .invoke(
        "inf:view:tailscale",
        tailscaleReport(status, this.link.state().homeChanges, this.privateNetwork),
      )
      .catch(() => undefined);
  }

  /**
   * Try it answered at `at` with the first mate's key, which this computer
   * kept: the link dials there now, and the home is given it once the
   * connection there is welcomed (docs/view.md, "Out of reach: another
   * address").
   */
  reachAt(at: string): void {
    if (this.disposed || !this.link.reachAt) return;
    this.giving = at;
    this.link.reachAt(at);
  }

  /**
   * Gives the home the address Try it kept, once: only when this welcomed
   * connection was dialed there, which the dial pinned to the home's key,
   * and only to a home that keeps one (`home-added-addresses`).
   */
  private giveAddress(): void {
    const at = this.giving;
    if (!at) return;
    this.giving = null;
    if (this.link.reachedAddress?.() !== at) return;
    if (!listsChange(this.link.state().homeChanges, HOME_ADDED_ADDRESSES)) return;
    void this.link.invoke("inf:devices:added-address:add", [at]).catch((error: unknown) => {
      console.warn(`[view] the first mate did not keep the address it was given: ${String(error)}`);
    });
  }

  private homeAddress(): string {
    const at = this.joined.read()?.grant.at ?? this.record.grant.at;
    return splitDialAddress(at)?.host ?? at;
  }

  /** The other Mac's name: as it says it, as it was saved when this Mac joined, or its address. */
  private homeName(): string {
    return (
      this.link.state().name ?? this.joined.read()?.name ?? this.record.name ?? this.homeAddress()
    );
  }

  thisMac(): ThisMac {
    const state = this.link.state();
    return {
      role: "view",
      deviceId: this.record.grant.deviceId,
      name: this.homeName(),
      address: this.homeAddress(),
      joinedAt: this.record.joinedAt,
      contact: state.contact,
      ...(state.controlOff ? { controlOff: true as const } : {}),
      readOnly: readOnly(state),
      ...(readOnly(state) !== null &&
      homeHearsWhileReading(state.homeVersion ?? undefined, state.homeChanges)
        ? { messagesWhileReading: true as const }
        : {}),
      ...(homeAnswersUpdate(state.homeVersion, state.homeChanges)
        ? { homeUpdates: true as const }
        : {}),
      ...(listsChange(state.homeChanges, HOME_RESET) ? { homeResets: true as const } : {}),
      ...(listsChange(state.homeChanges, PICTURE_SETS) ? { pictureSets: true as const } : {}),
      ...(listsChange(state.homeChanges, ANY_FILES) ? { anyFiles: true as const } : {}),
      ...(listsChange(state.homeChanges, PANEL_SETTINGS) ? { panelSettings: true as const } : {}),
      ...(listsChange(state.homeChanges, FILE_REFERENCES) ? { fileReferences: true as const } : {}),
      ...(listsChange(state.homeChanges, SIGN_IN_ATTEMPTS)
        ? { signInAttempts: true as const }
        : {}),
      ...(listsChange(state.homeChanges, MCP_OWN_APPS) ? { mcpOwnApps: true as const } : {}),
      ...(listsChange(state.homeChanges, USAGE_TASK_SORT)
        ? { homeUsageTaskSort: true as const }
        : {}),
      ...homeCardReads(state.homeVersion, state.homeChanges),
      heardAt: state.heardAt,
      caughtUp: this.caughtUp,
      ...(this.linkBack > 0 ? { linkBack: this.linkBack } : {}),
      ...(this.replaying ? { replaying: true as const } : {}),
      ...(this.record.grant.kind === "mac" ? { runsWork: true } : {}),
      ...(state.controlOff || this.record.grant.via === "ssh"
        ? {}
        : { reachesAnother: true as const }),
      ...(this.options.carriedOn !== undefined
        ? { carriedOn: { at: this.options.carriedOn } }
        : {}),
      ...(() => {
        const workSetup = this.workSetup();
        return workSetup ? { workSetup } : {};
      })(),
      ...(this.homeLacks(EVERY_VIEW_ASKS) ? { needsUpdateThere: true as const } : {}),
      ...(this.homeLacks(BROWSER_FROM_ANY_VIEW) ? { browserNeedsUpdateThere: true as const } : {}),
      ...(this.homeLacks(DEVICES_FROM_A_VIEW) ? { devicesNeedUpdateThere: true as const } : {}),
      ...(state.homeChanges !== null && !listsChange(state.homeChanges, SECRETS_FROM_A_VIEW)
        ? { secretsNeedUpdateThere: true as const }
        : {}),
      ...(this.homeLacks(SIGN_IN_RETURN) ? { returnsNeedUpdateThere: true as const } : {}),
      ...(this.signInReturn
        ? { signInReturn: { id: this.signInReturn.id, caught: this.signInReturn.caught } }
        : {}),
      ...(() => {
        const takeOver = this.taking?.offer(state.contact, state.controlOff === true);
        return takeOver ? { takeOver } : {};
      })(),
      ...(state.twoHomes ? { twoHomes: { name: state.twoHomes.name } } : {}),
      ...(() => {
        const steppedDown = this.joined.steppedDown();
        return steppedDown ? { steppedDown } : {};
      })(),
    };
  }

  /**
   * The captain's Take over (docs/devices.md, "Taking over"), confirmed with
   * Touch ID or the password, then asked of this Mac's own work.
   */
  async takeOver(): Promise<TakeOverOutcome> {
    if (!this.taking)
      return {
        ok: false,
        text: viewTakeOverWords(this.options.platform ?? hostPlatform()).noOffer,
      };
    const state = this.link.state();
    return this.taking.takeOver(state.contact, this.homeName(), state.controlOff === true);
  }

  async dispatch<C extends CoreInvokeChannel>(
    channel: C,
    rawArgs: unknown[],
    viewer?: BrowserViewer,
  ): Promise<InvokeResponse<C>> {
    if (OWN_LOOK.has(channel)) return (await this.ownLook(channel, rawArgs)) as InvokeResponse<C>;
    if (channel === "inf:settings:own-list:get") return this.look.ownList() as InvokeResponse<C>;
    if (channel === "inf:settings:own-list:remove")
      return (await this.removeOwn(rawArgs)) as InvokeResponse<C>;
    if (channel === "inf:settings:current")
      return (await this.settingsNow(rawArgs)) as InvokeResponse<C>;
    if (OWN_APP.has(channel)) return (await this.ownApp(channel, rawArgs)) as InvokeResponse<C>;
    if (viewer && isBrowserWatchChannel(channel))
      return (await this.browsers.view(channel, rawArgs, viewer)) as InvokeResponse<C>;
    if (channel === "inf:secrets:action" && this.pairedClipboard?.copied && this.pairedCopyView) {
      const input = secretActionSchema.safeParse(rawArgs[0]);
      if (input.success && input.data.kind === "clear-copy") {
        await this.pairedClipboard.clear();
        const { copied: _copied, ...view } = this.pairedCopyView;
        this.pairedCopyView = undefined;
        return namedHere(channel, { ...view, message: SECRET_COPY_WORDS.cleared }, () =>
          this.homeName(),
        ) as InvokeResponse<C>;
      }
    }
    // A first mate there without the change refuses Secrets from here: the tab
    // still shows, saying to update it there, and nothing is sent.
    if (
      SECRETS_PAGE.has(channel) &&
      !listsChange(this.link.state().homeChanges, SECRETS_FROM_A_VIEW)
    ) {
      if (channel === "inf:secrets:shown") return { shown: true } as InvokeResponse<C>;
      throw new Error(m.viewSecretsUpdateThere({ mac: this.homeName() }));
    }
    if (!isViewInvokeChannel(channel))
      throw new Error(`${channel} is answered only on ${HOME.the}.`);
    // An Allow on a Secrets use is this Mac's own signed answer, never a press there.
    if (
      channel === "inf:cards:act" &&
      typeof rawArgs[0] === "string" &&
      typeof rawArgs[1] === "string"
    ) {
      const answered = await this.approver.act(rawArgs[0], rawArgs[1], rawArgs[3]);
      if (answered) return answered as InvokeResponse<C>;
    }
    // A bring that gives kept keys to its program goes with this Mac's own signed Allow.
    let forwarded = rawArgs;
    if (channel === "inf:secrets:bring" && rawArgs[0] && typeof rawArgs[0] === "object") {
      const signed = await this.approver.bring(rawArgs[0] as SecretBringInput);
      if ("answer" in signed) return signed.answer as InvokeResponse<C>;
      forwarded = [signed.input];
    }
    // An older home strips unknown command settings, potentially preserving an old key.
    const commandInput =
      channel === "inf:accounts:custom:connect"
        ? rawArgs[0]
        : channel === "inf:devices:custom:connect"
          ? rawArgs[1]
          : undefined;
    if (
      commandInput &&
      typeof commandInput === "object" &&
      "tokenCommand" in commandInput &&
      !this.homeHas("custom-token-command")
    )
      throw new Error(`Update Infinitary on ${HOME.the} before saving a token command.`);
    if (
      commandInput &&
      typeof commandInput === "object" &&
      "allowanceReader" in commandInput &&
      !listsChange(this.link.state().homeChanges, CUSTOM_ALLOWANCE_READER)
    )
      throw new Error(`Update Infinitary on ${HOME.the} before saving an allowance reader.`);
    if (
      (channel === "inf:projects:rename" || channel === "inf:projects:tags") &&
      !listsChange(this.link.state().homeChanges, PAIRED_PROJECT_EDITS)
    )
      throw new Error(
        `Update Infinitary on ${HOME.the} before changing a project's name or tags here.`,
      );
    // An older home reads a schedule strictly, and would refuse further times in its own words.
    if (
      timesSent(channel, rawArgs) &&
      !listsChange(this.link.state().homeChanges, AUTOMATION_SEVERAL_TIMES)
    )
      throw new Error(m.settingsAutomationUpdateHomeForTimes());
    // An older home's request schema has no typed address, and would refuse it as malformed.
    if (
      channel === "inf:browser:input" &&
      (rawArgs[1] as { kind?: unknown } | undefined)?.kind === "open" &&
      !listsChange(this.link.state().homeChanges, TYPED_ADDRESS)
    )
      return {
        ok: false,
        text: m.viewBrowserAddressUpdateThere({ mac: this.homeName() }),
      } as InvokeResponse<C>;
    if (
      channel === "inf:browser:input" &&
      (rawArgs[1] as { kind?: unknown } | undefined)?.kind === "http" &&
      !listsChange(this.link.state().homeChanges, OVER_HTTP)
    )
      return {
        ok: false,
        text: m.viewBrowserHttpUpdateThere({ mac: this.homeName() }),
      } as InvokeResponse<C>;
    // An older home reads an add strictly, and would refuse what its form chose unnamed.
    if (
      (channel === "inf:devices:invite" || channel === "inf:devices:add") &&
      formChoseAbilities(channel, rawArgs) &&
      !listsChange(this.link.state().homeChanges, ADD_ABILITIES)
    )
      throw new Error(m.viewDevicesAddAbilitiesUpdateThere({ mac: this.homeName() }));
    // An older home has no such request, and would refuse it unnamed.
    if (channel === "inf:models:check" && !listsChange(this.link.state().homeChanges, MODEL_CHECK))
      throw new Error(m.viewModelCheckUpdateThere({ mac: this.homeName() }));
    // An older home drops `another` for a work computer's account, which would use the sign-in already there.
    if (
      channel === "inf:accounts:sign-in" &&
      (rawArgs[1] as { another?: unknown; deviceId?: unknown } | undefined)?.another === true &&
      typeof (rawArgs[1] as { deviceId?: unknown }).deviceId === "string" &&
      !listsChange(this.link.state().homeChanges, COMPUTER_SIGN_IN_ANOTHER)
    )
      throw new Error(m.viewSignInAnotherUpdateThere({ mac: this.homeName() }));
    if (noteWordsUnheard(channel, rawArgs, this.link.state().homeChanges))
      throw new Error(
        `Update Infinitary on ${HOME.the} before words go with this button. Send them with Chat first.`,
      );
    if (crewmateFilesUnheard(channel, rawArgs, this.link.state().homeChanges))
      throw new Error(
        `Update Infinitary on ${HOME.the} before pictures or files go from the Crewmate tab.`,
      );
    if (crewmateLineTooLong(channel, rawArgs, this.link.state().homeChanges))
      throw new Error(
        `This message is too large to send to ${HOME.the}. Send fewer or smaller pictures or files.`,
      );
    // The window's preload reads the answer against the contract, as it reads this Mac's own,
    // with the other Mac's own words naming it where they say this computer.
    const name = () => this.homeName();
    try {
      const homeChanges = this.link.state().homeChanges;
      if (channel === "inf:forges:projects-listed")
        return namedHere(
          channel,
          await projectsListedFrom(homeChanges, rawArgs[0], {
            listed: (args) =>
              this.link.invoke(channel, args) as Promise<
                InvokeResponse<"inf:forges:projects-listed">
              >,
            projects: (args) =>
              this.link.invoke("inf:forges:projects", args) as Promise<
                InvokeResponse<"inf:forges:projects">
              >,
          }),
          name,
        ) as InvokeResponse<C>;
      const args = panelReadArgsFor(
        channel,
        crewTranscriptArgsFor(
          channel,
          skippedAnswersFor(
            channel,
            pressInputFor(channel, previewArgsFor(channel, forwarded, homeChanges), homeChanges),
            homeChanges,
          ),
          homeChanges,
        ),
        homeChanges,
      );
      const signedRemovals = listsChange(homeChanges, SIGNED_SECRET_REMOVALS);
      const pairedCopy = listsChange(homeChanges, PAIRED_SECRET_COPY)
        ? this.pairedClipboard
        : undefined;
      const setUp = listsChange(homeChanges, SECRET_APPROVER_FROM_CONTROLLER);
      const paired = this.record.grant.deviceId;
      let answer: unknown;
      if ((signedRemovals || pairedCopy) && channel === "inf:secrets:action") {
        const input = secretActionSchema.parse(args[0]);
        if (signedRemovals && input.kind === "answer" && !input.proof)
          answer = await this.approver.answerRemoval(input);
        if (pairedCopy && input.kind === "copy") {
          const read = async () => (await this.link.invoke("inf:secrets:view", [])) as SecretsView;
          const view = await read();
          if (await this.approver.canCopy(view, paired)) {
            const message = await this.approver.copy(input, view, paired, (value) =>
              pairedCopy.write(input.ref, value),
            );
            // A failed refresh cannot change what the local clipboard already did.
            answer = { ...(await read().catch(() => view)), message };
          }
        }
      }
      if (answer === undefined) {
        const sent = await signInRequestForHome(
          channel,
          args,
          homeChanges,
          () =>
            this.link.invoke("inf:devices:sign-ins", []) as Promise<
              InvokeResponse<"inf:devices:sign-ins">
            >,
        );
        answer = await this.link.invoke(sent.channel, sent.args);
      }
      if (
        (signedRemovals || pairedCopy || setUp) &&
        (channel === "inf:secrets:action" ||
          channel === "inf:secrets:view" ||
          channel === "inf:secrets:entry")
      ) {
        const view = answer as SecretsView;
        const here = pairedCopy && (await this.approver.canCopy(view, paired));
        const copied = pairedCopy?.copied;
        // A home that cannot confirm the person lets this computer confirm setting up an approver there.
        const setUpHere =
          setUp && !!view.allows && view.allows !== "here" && (await this.approver.canSetUp());
        answer = {
          ...view,
          ...(setUpHere ? { setUpHere: true } : {}),
          ...(signedRemovals
            ? { signedRemovalsHere: await this.approver.canSignRemoval(view, paired) }
            : {}),
          ...(here ? { pairedCopyHere: true } : {}),
          ...(copied ? { copied } : {}),
        };
        if (copied) this.pairedCopyView = answer as SecretsView;
      }
      return namedHere(channel, answer, name) as InvokeResponse<C>;
    } catch (caught) {
      throw namedHereError(caught, name);
    }
  }

  /** A card picture by its name, from the other Mac, kept for this run. */
  async picture(fileName: string): Promise<Uint8Array> {
    const kept = this.pictures.get(fileName);
    if (kept) return kept;
    const answer = (await this.link.invoke("inf:cards:picture", [
      fileName,
    ])) as InvokeResponse<"inf:cards:picture">;
    const bytes = new Uint8Array(Buffer.from(answer.data, "base64"));
    this.keepPicture(fileName, bytes);
    return bytes;
  }

  /**
   * A project font by its name, from the other Mac (`inf:cards:typeface`),
   * kept for this run with the pictures.
   */
  async typeface(fileName: string): Promise<Uint8Array> {
    const kept = this.pictures.get(fileName);
    if (kept) return kept;
    const answer = (await this.link.invoke("inf:cards:typeface", [
      fileName,
    ])) as InvokeResponse<"inf:cards:typeface">;
    const bytes = new Uint8Array(Buffer.from(answer.data, "base64"));
    this.keepPicture(fileName, bytes);
    return bytes;
  }

  /**
   * A piece of a card's demo recording by its name, from the other Mac
   * (`inf:cards:media`): never kept, since a player asks for what it needs.
   */
  async recordingPiece(
    fileName: string,
    offset: number,
    length: number,
  ): Promise<{ data: Uint8Array; size: number }> {
    const answer = (await this.link.invoke("inf:cards:media", [
      fileName,
      offset,
      length,
    ])) as InvokeResponse<"inf:cards:media">;
    return { data: new Uint8Array(Buffer.from(answer.data, "base64")), size: answer.size };
  }

  /**
   * Leave: tells the other Mac when it is in reach, then stops. True when
   * that Mac heard it.
   */
  async leave(): Promise<boolean> {
    if (this.disposed) return false;
    return this.link.leave();
  }

  dispose(): void {
    this.pairedClipboard?.close();
    if (this.disposed) return;
    this.disposed = true;
    this.unsubLocalTailscale?.();
    this.unfollowNetwork?.();
    this.taking?.dispose();
    // Only the shown link's follow is the updater's; one in the background stepped aside already.
    this.follows.dispose(!this.background);
    this.notices.stop();
    this.browsers.clear();
    this.signInReturn?.server?.close();
    this.signInReturn = null;
    this.link.close();
  }

  /**
   * Whether the first mate there has an addition major 16 folded in: it
   * speaks that major, or it is on major 15 and lists the addition's name
   * (`hasSince16`). False before any welcome.
   */
  private homeHas(name: FoldedInto16): boolean {
    const state = this.link.state();
    return hasSince16(state.homeVersion, state.homeChanges, name);
  }

  /**
   * This Mac's window came to the front or left it: a first mate there from
   * before `inf:window:someone-here` holds a card's push to a phone while it
   * is in front (docs/phone-push.md); a newer one goes by `here`. Said again
   * at each welcome, since the first mate forgets it as the connection drops.
   */
  front(inFront: boolean): void {
    this.inFront = inFront;
    this.sayFront(inFront);
    this.approver.front(inFront);
    if (!inFront) this.follows.noticed();
  }

  /**
   * The window shows this first mate now, or another (docs/view.md, "Several
   * first mates"): only the shown one's link follows its version unasked, so
   * a first mate kept in the background starts this app over only when
   * Update app is pressed on this computer's row there.
   */
  showing(shown: boolean): void {
    if (this.background !== shown || this.disposed) return;
    this.background = !shown;
    if (!shown) {
      this.follows.stepAside();
      // Only the shown first mate's pictures are drawn; the next showing asks again.
      this.pictures.clear();
      this.pictureBytes = 0;
      return;
    }
    // Every first mate shares this computer's one look, which another may have changed meanwhile.
    this.look.reread();
    if (this.link.state().contact !== "in-reach") return;
    this.follows.connected();
    this.followLook();
  }

  /**
   * The look's two reads after a welcome, or on being shown while in reach:
   * the other Mac's look once, when this Mac has none, and the list there.
   * A link in the background writes no look, since the look it would write
   * is the one the shown first mate draws with.
   */
  private followLook(): void {
    if (this.background) return;
    if (!this.look.seeded()) void this.seedLook();
    void this.followOwnList();
  }

  /**
   * Who uses this app may have changed, such as a window's words sent: a
   * version waiting for nobody to use it starts now if nobody does.
   */
  noticed(): void {
    this.follows.noticed();
  }

  /**
   * The version of Infinitary the other Mac runs, as its own update status
   * says it (`inf:home-update:status`, asked on every major); null from a
   * home too old to answer it.
   */
  private async homeAppVersion(): Promise<string | null> {
    const state = this.link.state();
    if (!homeAnswersUpdate(state.homeVersion, state.homeChanges)) return null;
    const parsed = homeUpdateSchema.safeParse(await this.link.invoke(HOME_UPDATE_STATUS, []));
    return parsed.success ? parsed.data.version : null;
  }

  /**
   * Whether someone is at this Mac changed (../attendance.ts): the first
   * mate there holds a card's push to a phone while someone is
   * (docs/phone-push.md), and forgets it when this connection drops, so the
   * next welcome says it again.
   */
  here(someoneHere: boolean): void {
    this.someoneHere = someoneHere;
    this.sayHere(someoneHere);
  }

  /** A first mate from before the request is not told, and holds its phone only on the front. */
  private sayHere(someoneHere: boolean): void {
    if (this.disposed || !listsChange(this.link.state().homeChanges, SOMEONE_HERE)) return;
    this.link.invoke("inf:window:someone-here", [someoneHere]).catch(() => {
      // Out of reach: the first mate forgot it, and the next welcome says it again.
    });
  }

  /** A first mate from before the request is not told, and its phone pushes as it did. */
  private sayFront(inFront: boolean): void {
    if (this.disposed || !listsChange(this.link.state().homeChanges, WINDOW_FRONT)) return;
    this.link.invoke("inf:window:front", [inFront]).catch(() => {
      // Out of reach: the first mate forgot it, and the next welcome says it again.
    });
  }

  /**
   * What this Mac's own check found of its work half (`setUpWork`): kept for
   * the window's notice, and told to the other Mac for its row when it
   * listens for it (`work-setup.md`). Null when there is nothing to say.
   */
  workSetupFound(report: WorkSetupReport | null): void {
    this.workFound = report;
    this.changed();
    const changes = this.link.state().homeChanges;
    if (!report || !listsChange(changes, WORK_SETUP)) return;
    this.link
      .invoke("inf:devices:work-setup", [toldHome(report, changes)])
      .catch((error: unknown) => {
        console.warn(`[view] could not say what this Mac found of its work: ${String(error)}`);
      });
  }

  /**
   * What the window says of this Mac's work half: nothing once the other
   * Mac has it in reach; otherwise why this Mac's own check could not set it
   * up, or why the other Mac finds it has not reached it.
   */
  private workSetup(): DeviceWorkSetup | undefined {
    if (this.record.grant.kind !== "mac" || this.workThere?.inReach) return undefined;
    if (this.workFound?.state === "blocked")
      return { state: "blocked", reason: this.workFound.reason ?? "not-reached" };
    if (this.workThere?.workSetup) return this.workThere.workSetup;
    return this.workFound?.state === "starting" ? { state: "starting" } : undefined;
  }

  private heardDevices(payload: unknown): void {
    if (!Array.isArray(payload)) return;
    const id = this.record.grant.deviceId;
    const row = payload.find(
      (entry): entry is { id: string; inReach?: unknown; workSetup?: unknown } =>
        typeof entry === "object" && entry !== null && (entry as { id?: unknown }).id === id,
    );
    const parsed = deviceWorkSetupSchema.safeParse(row?.workSetup);
    this.workThere = row
      ? { inReach: row.inReach === true, ...(parsed.success ? { workSetup: parsed.data } : {}) }
      : null;
    this.changed();
  }

  /** A first mate there that is known, from its welcome, not to have such an addition. */
  private homeLacks(name: FoldedInto16): boolean {
    return this.link.state().homeChanges !== null && !this.homeHas(name);
  }

  /**
   * A panel's `settings.current` here: a line this Mac's own look holds
   * (`OWN_LOOK`) is read from it, as this window shows it, and only the rest
   * is asked of the other Mac.
   */
  private async settingsNow(rawArgs: unknown[]): Promise<unknown> {
    const [names] = parseInvokeRequest("inf:settings:current", rawArgs);
    const ownLine = (name: PanelSettingName) =>
      OWN_LOOK.has(ACTIONS[name].current as CoreInvokeChannel);
    const there = names.filter((name) => !ownLine(name));
    const fromHome =
      there.length > 0 ? ((await this.link.invoke("inf:settings:current", [there])) as object) : {};
    const here = await panelSettingsNow(names.filter(ownLine), (name) =>
      this.ownLook(ACTIONS[name].current as CoreInvokeChannel, []),
    );
    return { ...fromHome, ...here };
  }

  private async ownLook(channel: CoreInvokeChannel, rawArgs: unknown[]): Promise<unknown> {
    // The window paints nothing until it has a look; a first one waits for
    // the other Mac's, which this Mac starts from.
    if (!this.look.seeded()) await this.seedLook();
    return answerOwnLook(this.look, channel, rawArgs);
  }

  /**
   * A page the first mate would have opened, opened here as it arrives. One
   * a welcome sent again after a drop is old news and is not opened.
   */
  private openPage(payload: unknown, replayed: boolean): void {
    if (replayed || !this.options.openPage || this.background) return;
    const page = openPageSchema.safeParse(payload);
    if (!page.success) return;
    void this.options.openPage(page.data.url).catch(() => {
      // The sign-in's own steps still offer its page to open by hand.
    });
  }

  /**
   * A sign-in page whose browser comes back to the other computer's loopback
   * address (docs/view.md, "A sign-in that returns to the first mate's
   * computer"): this computer listens on the same port of its own, then
   * opens the page here. What the browser brings back goes to the other
   * computer, and its answer back to the browser. When the port is taken
   * here, Settings asks for the address the browser ended on instead.
   */
  private async openSignInPage(payload: unknown, replayed: boolean): Promise<void> {
    if (replayed || !this.options.openPage || this.disposed || this.background) return;
    const page = signInPageSchema.safeParse(payload);
    if (!page.success) return;
    this.endSignInReturn();
    const { id, port, url } = page.data;
    const waiting: { id: string; caught: boolean; server: Server | null } = {
      id,
      caught: false,
      server: null,
    };
    this.signInReturn = waiting;
    const server = createServer((request, response) => {
      if (request.method !== "GET") {
        response.writeHead(405, { connection: "close" }).end();
        return;
      }
      void this.handBack(waiting, request.url ?? "/").then(({ status, page: answer }) => {
        response.writeHead(status, {
          "content-type": "text/html; charset=utf-8",
          connection: "close",
        });
        response.end(answer);
      });
    });
    waiting.caught = await new Promise<boolean>((resolve) => {
      server.once("error", () => resolve(false));
      server.listen(port, this.options.returnHost ?? "127.0.0.1", () => resolve(true));
    });
    if (this.signInReturn !== waiting) {
      server.close();
      return;
    }
    if (waiting.caught) waiting.server = server;
    this.changed();
    void this.options.openPage(url).catch(() => {
      // The sign-in's own steps still offer its page again.
    });
  }

  /** Hands the browser's return to the other computer, answering the page it said. */
  private async handBack(
    waiting: { id: string; caught: boolean; server: Server | null },
    address: string,
  ): Promise<{ status: number; page: string }> {
    try {
      const answer = (await this.link.invoke("inf:integrations:sign-in-return", [
        { id: waiting.id, address },
      ])) as InvokeResponse<"inf:integrations:sign-in-return">;
      // Taken once: nothing else reaches the other computer through here.
      if (answer.status === 200) {
        waiting.server?.close();
        waiting.server = null;
      }
      return answer;
    } catch (refusal) {
      // Out of reach, or no longer waiting: Settings asks for the address.
      if (this.signInReturn === waiting && waiting.caught) {
        waiting.caught = false;
        this.changed();
      }
      return { status: 502, page: returnLostPage((refusal as Error).message) };
    }
  }

  private signInEnded(payload: unknown): void {
    const ended = signInEndedSchema.safeParse(payload);
    if (!ended.success || this.signInReturn?.id !== ended.data.id) return;
    this.endSignInReturn();
  }

  private endSignInReturn(): void {
    const waiting = this.signInReturn;
    if (!waiting) return;
    this.signInReturn = null;
    waiting.server?.close();
    waiting.server?.closeAllConnections();
    this.changed();
  }

  /**
   * This Mac's own update notice, never the other Mac's: a newer Firstmate
   * there asks this Mac to update, and this is where it finds how.
   */
  private ownApp(channel: CoreInvokeChannel, rawArgs: unknown[]): Promise<unknown> {
    return answerOwnApp(this.options.updates, channel, rawArgs);
  }

  /**
   * The first mate's panels switch, read at every welcome (docs/view.md,
   * "Panels in every window"): a first mate that sends no panel's files
   * yet leaves them off here, as before.
   */
  private async readPanels(): Promise<void> {
    if (!this.homeHas(PANELS_IN_EVERY_WINDOW)) {
      this.look.heardPanels(null);
      return;
    }
    try {
      this.heardPanels(await this.link.invoke("inf:shell:preferences", []));
    } catch {
      // Out of reach: the next welcome reads it.
    }
  }

  /**
   * A switch heard before this Mac has a look of its own waits for the
   * seed: told at once, it would paint the window in the catalog's look
   * before the other Mac's saved one arrives. Each waits on the same seed,
   * so they are told in the order heard; none is told once this view is
   * gone, when closing refuses the seed.
   */
  private heardPanels(payload: unknown): void {
    if (!this.homeHas(PANELS_IN_EVERY_WINDOW)) return;
    const heard = shellPreferencesSchema.safeParse(payload);
    if (!heard.success) return;
    const { panels } = heard.data;
    // In the background it seeds no look: being shown seeds it first.
    if (this.look.seeded() || this.background) this.look.heardPanels(panels);
    else
      void this.seedLook().then(() => {
        if (!this.disposed) this.look.heardPanels(panels);
      });
  }

  /** A first mate there known, from its welcome, to keep no list of its own. */
  private homeLacksList(): boolean {
    const changes = this.link.state().homeChanges;
    return changes !== null && !listsChange(changes, SHARED_OWN_LIST);
  }

  /** This Mac's own styles and themes joined the list there, which it now only copies. */
  private listShared(): boolean {
    return this.joined.ownListJoined() && !this.homeLacksList();
  }

  /**
   * The first mate's look, heard after each change there, carries the list:
   * this Mac's copy follows it, once its own has joined.
   */
  private heardOwnList(payload: unknown): void {
    if (this.background || !this.listShared()) return;
    const heard = shellPreferencesSchema.safeParse(payload);
    if (!heard.success) return;
    const { ambientOwnStyles, ownColorThemes } = heard.data.appearance;
    this.look.keepList({ styles: ambientOwnStyles ?? [], themes: ownColorThemes ?? [] });
  }

  /**
   * After each welcome, from a first mate that keeps the list: the first one
   * joins this Mac's own styles and themes to it, once; each later one reads
   * it again, for what changed while out of reach. Out of reach, the next
   * welcome asks again.
   */
  private followOwnList(): Promise<void> {
    if (
      this.disposed ||
      this.background ||
      this.homeLacksList() ||
      this.link.state().homeChanges === null
    )
      return Promise.resolve();
    this.following ??= (async () => {
      if (!this.look.seeded()) await this.seedLook();
      if (this.joined.ownListJoined()) {
        this.look.keepList(
          ownListSchema.parse(await this.link.invoke("inf:settings:own-list:get", [])),
        );
        return;
      }
      const joined = ownListJoinedSchema.parse(
        await this.link.invoke("inf:settings:own-list:join", [this.look.ownList()]),
      );
      this.joined.markOwnListJoined();
      this.look.joinedList(joined.list, joined.renamed);
    })()
      .catch(() => {
        // Out of reach or refused: the next welcome asks again.
      })
      .finally(() => {
        this.following = null;
      });
    return this.following;
  }

  /**
   * Remove in Settings: from the list there, and so from every computer;
   * facing a first mate from before the list, from this Mac's own alone.
   */
  private async removeOwn(rawArgs: unknown[]): Promise<OwnList> {
    const [removal] = parseInvokeRequest("inf:settings:own-list:remove", rawArgs);
    if (this.homeLacksList()) return this.look.removeOwn(removal);
    if (!this.joined.ownListJoined()) await this.followOwnList();
    // Unjoined, the list there lacks this Mac's own, which taking its answer would drop.
    if (!this.joined.ownListJoined())
      throw new Error(m.viewOwnListOutOfReach({ mac: this.homeName() }));
    const list = ownListSchema.parse(
      await this.link.invoke("inf:settings:own-list:remove", [removal]),
    );
    this.look.keepList(list);
    return list;
  }

  /** Takes the other Mac's look once, when this Mac has none of its own yet. */
  private seedLook(): Promise<void> {
    this.seeding ??= this.link
      .invoke("inf:shell:preferences", [])
      .then((value) => {
        const parsed: ShellPreferences = shellPreferencesSchema.parse(value);
        this.look.seed({ appearance: parsed.appearance, layout: parsed.layout });
      })
      .catch(() => {
        // Out of reach: the defaults stand in until it is back.
      })
      .finally(() => {
        this.seeding = null;
      });
    return this.seeding;
  }

  private followed(state: HomeLinkState): void {
    if (state.name) {
      try {
        this.joined.name(state.name);
      } catch {
        // Said again at the next welcome.
      }
    }
    if (state.removed) {
      this.options.onRemoved();
      return;
    }
    if (state.contact === "in-reach") this.foldOnce(state);
    // A replay cut short ends with the connection; the next welcome says again.
    if (state.contact === "lost" || state.contact === "closed") this.replaying = false;
    this.changed();
  }

  /** Asks the fold once per view, of a home that lists it; a refusal leaves both entries as they are. */
  private foldOnce(state: HomeLinkState): void {
    const fold = this.options.fold;
    if (!fold || this.folded || !listsChange(state.homeChanges, DEVICES_FOLD)) return;
    this.folded = true;
    this.link.invoke("inf:devices:fold", [fold]).catch(() => {
      // Refused or out of reach: the next launch asks again.
    });
  }

  private changed(): void {
    this.linkBackUntold = false;
    if (!this.disposed) this.options.onThisMac(this.thisMac());
  }

  private keepPicture(fileName: string, bytes: Uint8Array): void {
    if (bytes.byteLength > PICTURE_CACHE_BYTES) return;
    this.pictures.set(fileName, bytes);
    this.pictureBytes += bytes.byteLength;
    for (const [name, kept] of this.pictures) {
      if (this.pictureBytes <= PICTURE_CACHE_BYTES) break;
      this.pictures.delete(name);
      this.pictureBytes -= kept.byteLength;
    }
  }
}

export function answerOwnLook(
  look: ViewLook,
  channel: CoreInvokeChannel,
  rawArgs: unknown[],
): unknown {
  switch (channel) {
    case "inf:shell:preferences":
      return look.get();
    case "inf:settings:appearance:get":
      return look.get().appearance;
    case "inf:settings:layout:get":
      return look.get().layout;
    case "inf:settings:appearance:set": {
      const [appearance] = parseInvokeRequest("inf:settings:appearance:set", rawArgs);
      return look.setAppearance(appearance);
    }
    case "inf:settings:layout:set": {
      const [layout] = parseInvokeRequest("inf:settings:layout:set", rawArgs);
      return look.setLayout(layout);
    }
    default:
      throw new Error(`${channel} is not ${HERE.this}'s own.`);
  }
}

export async function answerOwnApp(
  updates: UpdateChecker,
  channel: CoreInvokeChannel,
  rawArgs: unknown[],
): Promise<unknown> {
  switch (channel) {
    case "inf:update:channel": {
      const [next] = parseInvokeRequest("inf:update:channel", rawArgs);
      if (!updates.setChannel)
        throw new Error("This installation does not support changing its update channel here.");
      return updates.setChannel(next);
    }
    case "inf:update:status":
      return updates.getStatus();
    case "inf:update:check":
      return updates.checkNow();
    case "inf:update:open-release":
      await updates.openReleasePage();
      return { ok: true };
    case "inf:update:install": {
      // An Update now from an older view waits as Update does: the checker reads only the yes to
      // updates with no password, which this computer's own window alone gives.
      const [options] = parseInvokeRequest("inf:update:install", rawArgs);
      return updates.install(options);
    }
    case "inf:update:later":
      return updates.later?.() ?? updates.getStatus();
    case "inf:update:password-free-off":
      return updates.passwordFreeOff?.() ?? updates.getStatus();
    default:
      throw new Error(`${channel} is not ${HERE.this}'s own.`);
  }
}

/**
 * The page the browser shows when its return could not reach the first
 * mate's computer: what happened, and the way through Settings.
 */
function returnLostPage(why: string): string {
  const words = `${why} If Infinitary is still waiting, copy this page's address and paste it in Settings, Integrations.`;
  const escaped = words.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!doctype html><meta charset="utf-8"><title>Infinitary</title><body style="font:15px system-ui;margin:3em">${escaped}</body>`;
}

/** Whether the two Firstmates are too far apart for this Mac to make changes, and which is newer. */
function readOnly(state: HomeLinkState): "newer-there" | "older-there" | null {
  if (!state.access || !state.homeVersion) return null;
  const side = sideToUpdate(state.access, PROTOCOL_VERSION, state.homeVersion);
  return side === "home" ? "older-there" : side === "this" ? "newer-there" : null;
}

function asksLocalTailscale(payload: unknown): boolean {
  const asked = windowAskSchema.safeParse(payload);
  return asked.success && isLocalTailscaleWindowChannel(asked.data.channel);
}

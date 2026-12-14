import type { Socket } from "node:net";
import type { NetworkInterfaceInfo } from "node:os";
import type { MachineLoginOutcome } from "@shared/accounts";
import type { BuildIdentity } from "@shared/buildIdentity";
import type { DeviceGrant, HomeFirewall } from "@shared/devices";
import type { WorkInvokeChannel } from "@shared/ipc";
import type { ResourceMemory, ResourceMemoryGate } from "@shared/resources";
import type { CopyOrderChannel } from "@shared/standbyPeers";
import type { SystemPackageKind } from "@shared/workUpdate";
import type { WebSocket } from "ws";
import type { HomeLinkOptions, HomeLinkState } from "../devices/homeLink";
import type { MoveDeps } from "../folderMove/move";
import type { ReachDial } from "../homeMove/reach";
import type { FreeBytes } from "../homeMove/space";
import type { HostCapabilities, HostChildSpawner, HostKeychain, HostNotifications } from "../host";
import type { MediaProbe, TypefaceProbe } from "../pi/cardImages";
import type { DiskDiscovery } from "../placed/diskVolumes";
import type { LoadLine } from "../placed/loadLine";
import type { ShellGroups } from "../placed/shellGroups";
import type { ManagedPolicyOwner } from "../policy/managedPolicy";
import type { SessionFactories } from "../session/session";
import type { StandbyLockHost } from "../standby/lock";
import type { ClientTailscaleDialer } from "../tailscale/clientDialer";
import type { LeftBehindHere } from "../tasks/leftBehind";
import type { RootUpdater } from "../update/rootUpdater";
import type { createOrgTelemetry } from "../usageReport/createOrgTelemetry";
import type { ComputerAccounts } from "./accounts";
import type { BackgroundContext } from "./background";
import type { CleanUpResult } from "./cleanUp";
import type { ComputerBrowserParts, Conversations } from "./conversations";
import type { PlacedTasks } from "./placedTasks";
import type { HeldSignIns } from "./signIns";
import type { SourceBuilt } from "./sourceBuild";
import type { UpdatedHere } from "./update";

/**
 * How a run ended: `removed` when the home took it off its list, `updated`
 * when the home updated Firstmate here and the background starts it again,
 * `restarted` when the home asked it to restart and the background starts it
 * again unchanged, `stopped` otherwise.
 */
export type HelperEnded = "removed" | "updated" | "restarted" | "stopped";

export type HelperRun = {
  state: () => HomeLinkState;
  readonly ended: Promise<HelperEnded>;
  /**
   * Lets every conversation it holds go, stops dialing, lets the folder go,
   * and resolves `ended`; resolves once all of that is done.
   */
  stop: () => Promise<void>;
  /**
   * Asks another computer that keeps a copy an order over the link between
   * the copies (docs/devices.md, "Copies that reach each other"), home or no
   * home; rejects while that copy is out of reach.
   */
  askCopy: (deviceId: string, channel: CopyOrderChannel, args: unknown[]) => Promise<unknown>;
};

export type StartHelperOptions = {
  managedPolicy?: ManagedPolicyOwner;
  source?: import("../selfSource/resolve").SelfSourceReader;
  dataDir: string;
  say: (lines: readonly string[]) => void;
  /** Whether it runs from a packaged app; the dev and test endpoint overrides are read only off one. */
  packaged?: boolean;
  /**
   * The app's own git helper (`resources/git-askpass`), which every child
   * it starts is given to answer a host with this computer's own sign-in.
   * A test that starts no git leaves it out, and the process's git is left
   * as it is.
   */
  gitAskpass?: string;
  /**
   * The app's own automatic fseventsd restart program on a Mac, which turning
   * the job on copies for root and every reading compares root's copy with.
   * Without it the reading carries no automatic state, so the card treats the
   * Mac as one built before the feature and offers no opt-in.
   */
  fseventsdHelper?: string;
  /**
   * This Mac's saved passwords, where Claude Code keeps its login: a Claude
   * sign-in looks there for the login already here, and its allowance is
   * read with it, only ever without asking (docs/helper.md, "Its own
   * sign-ins"). Without one, only the login's file is read.
   */
  keychain?: HostKeychain;
  /** This computer's decoder for a card's demo recording; absent, a card naming one is refused here. */
  mediaProbe?: MediaProbe;
  /** This computer's loader for a preview's project font; absent, a card naming one is refused here. */
  typefaceProbe?: TypefaceProbe;
  /** Host memory observations, independent of accounts and conversations. */
  resourceMemory?: (gate?: ResourceMemoryGate) => Promise<ResourceMemory | null>;
  /**
   * This computer's browser engine and command process, which its tasks'
   * own browsers run on (docs/task-browser.md, "On another computer");
   * absent, it keeps none and its tasks have no browser.
   */
  browser?: Omit<ComputerBrowserParts, "version" | "installedOnly">;
  /**
   * Starts the process each file the home copies from here is set aside in,
   * so a copy never drops this process's own locks
   * (`FileReachOptions.setAsideProcess`).
   */
  setAsideProcess?: HostChildSpawner;
  diskDiscovery?: DiskDiscovery | undefined;
  interfaces?: () => NodeJS.Dict<NetworkInterfaceInfo[]>;
  /**
   * Where it listens for the other copies while it keeps one (docs/devices.md,
   * "Copies that reach each other"): by default this computer's own
   * addresses on the network, at `COPY_LINK_PORT` when it is free. A test
   * listens on loopback at a port it claimed.
   */
  copies?: { hosts: () => readonly string[]; port: number };
  /** The contract version it speaks to the home; this build's own unless a test stands in another. */
  protocolVersion?: string;
  /**
   * The contract changes its hello lists by name; this build's own unless a
   * test stands in a computer from before one (`HomeLinkOptions.changes`).
   */
  changes?: readonly string[];
  /** What its hello says it is; this computer's own system and chip unless a test stands in another (`HomeLinkOptions.system`). */
  system?: HomeLinkOptions["system"];
  /** The version of Firstmate it runs, which its hello tells the home; unsaid when absent. */
  appVersion?: string;
  /** Hands each process of the app's own that ends to the listener; a test leaves it out. */
  processesGone?: HostCapabilities["processesGone"];
  /**
   * Where this computer's own process asks its person for a yes when its
   * policy sets `requireLocalApproval` (docs/managed-policy.md, "A yes on
   * this computer"): the work mode's desktop notification with Allow and
   * Not now; without it, only this computer's window and `work allow` answer.
   */
  notifications?: Pick<HostNotifications, "ask">;
  /**
   * Builds this computer's errors and heartbeat for its administrator's
   * managed Claude Code setup (`createOrgTelemetry`). A test leaves it out:
   * reading the managed tier loads the Claude SDK and this computer's own
   * managed settings.
   */
  orgTelemetry?: typeof createOrgTelemetry;
  /** Which build it runs (`buildIdentityOf`, ./sourceBuild.ts), which its hello tells the home; unsaid when absent. */
  build?: BuildIdentity;
  /**
   * The folder of the home's source build this run started from, kept in
   * the work folder (`runsSourceBuild`): an update to a release moves the
   * background back to the installed copy. Absent for any other run.
   */
  sourceRun?: string;
  /**
   * Builds the home's source here when the home asks (`buildSourceHere`),
   * unless a test stands in its own.
   */
  sourceBuild?: (
    grant: DeviceGrant,
    commit: string,
    signal: AbortSignal,
    onStep: (step: "fetching" | "installing" | "building") => void,
  ) => Promise<SourceBuilt>;
  /**
   * Opens the WebSocket to the home: by default where the grant dials now,
   * read again on every dial (`homeDialOptions`), then every other address
   * it keeps, then `findHome`, unless a test stands in its own.
   */
  dial?: (grant: DeviceGrant, reached: (at: string) => void) => Promise<WebSocket>;
  /**
   * The addresses heard announcing Infinitary on the local network, the
   * dial's last way to the home (docs/helper.md, "Finding the home again"):
   * the command passes this computer's own Bonjour, or a development run's
   * dns-sd stand-in (`homeFinder`); none when left out.
   */
  findHome?: (signal?: AbortSignal) => Promise<readonly string[]>;
  /** Dials a Tailscale target through this computer's built-in Tailscale device when saved addresses fail. */
  dialTailscale?: (target: string, timeoutMs: number) => Promise<Socket>;
  /** This computer's built-in Tailscale controller, answered remotely when the home toggles or signs it out. */
  tailscale?: ClientTailscaleDialer;
  /**
   * Whether this computer holds a private-network address of its own, said
   * beside its Tailscale status (`computer-private-network`); its own
   * addresses (`holdsPrivateNetwork`) unless a test stands one in.
   */
  privateNetwork?: () => boolean;
  retryMs?: readonly number[];
  /** How long a stop waits for what it holds to let go; `HELPER_LET_GO_MS` when left out. */
  letGoMs?: number;
  now?: () => number;
  /**
   * Starts the conversations it holds; this computer's own Pi and Claude
   * (`startConversations`) unless a test stands in its own.
   */
  conversations?: (options: {
    dataDir: string;
    tasks: PlacedTasks;
    placedClaudePolicy?: string;
    /** This computer's own session factories, each failed turn heard (`OrgTelemetry.factories`). */
    watchFactories?: (factories: Partial<SessionFactories>) => Partial<SessionFactories>;
    load?: LoadLine;
    leftBehind?: LeftBehindHere;
    /** Where the crew's shells here are kept, which the yes door refuses (`ShellGroups`). */
    shellGroups?: ShellGroups;
    ask: (channel: WorkInvokeChannel, args: unknown, signal?: AbortSignal) => Promise<unknown>;
    tell: (channel: WorkInvokeChannel, args: unknown) => Promise<unknown>;
    browser?: ComputerBrowserParts;
    policy?: import("../policy/managedPolicy").ManagedPolicyOwner;
    accounts: () => Promise<ComputerAccounts>;
    /** This computer's own sign-ins when it keeps or is making any, never loaded for nothing. */
    signedIn: () => Promise<ComputerAccounts> | undefined;
    mediaProbe?: MediaProbe;
    typefaceProbe?: TypefaceProbe;
    source?: import("../selfSource/resolve").SelfSourceReader;
    homeVersion?: () => string | null;
    homeChanges?: () => readonly string[] | null;
    /** Whether its crewmates' builds and tests stay below the UI: on the home's own Mac (`separateMac`). */
    belowUi: boolean;
    /** Whether it runs from a packaged app: an unpackaged one may name its own Exa Free. */
    packaged?: boolean;
  }) => Promise<Conversations>;
  /**
   * Loads this computer's own sign-ins (`startSignIns`) unless a test
   * stands in its own.
   */
  signIns?: (options: {
    dataDir: string;
    packaged: boolean;
    tell: (channel: "inf:work:sign-in" | "inf:work:sign-ins", args: unknown) => Promise<unknown>;
    log: (line: string) => void;
    keychain?: HostKeychain;
    homeChanges?: () => readonly string[] | null | undefined;
  }) => Promise<HeldSignIns>;
  /**
   * This computer's own lock for the first mate's secrets kept with its copy
   * (docs/devices.md, "Secrets on a computer that keeps a copy"): its custody
   * and its own confirmation of the person; absent, it keeps no secrets.
   */
  standbyLock?: StandbyLockHost;
  /** Where notes about the work go; the folder's own `work.log` unless a test stands in its own. */
  log?: (line: string) => void;
  /**
   * Removes what Firstmate set up here once the home removed it
   * (`cleanUp`), after every conversation and sign-in let go; nothing is
   * removed when absent.
   */
  cleanUp?: () => Promise<CleanUpResult>;
  /**
   * Brings Firstmate here to the home's version when the home asks
   * (`updateHere`), unless a test stands in its own. `signal` aborts when
   * the run stops part way, which lets the copy go.
   */
  update?: (grant: DeviceGrant, signal: AbortSignal) => Promise<UpdatedHere>;
  /**
   * This Linux computer keeps no copy of its own for an update to replace,
   * as on Ubuntu's system package, which its hello tells the home
   * (`system-package-hello.md`); read from the work folder unless a test says.
   */
  systemPackage?: boolean;
  /**
   * Which system package this run comes from, which its hello says beside
   * `systemPackage` (`package-install-order.md`); read from a packaged
   * app's resources folder unless a test says.
   */
  packageKind?: SystemPackageKind | null;
  /** The program that runs the package install's root step; this system's `sudo` unless a test stands in its own. */
  sudo?: string;
  /**
   * The deb's or rpm's own updater (docs/linux-packages.md, "Updates with no
   * password"): where this account may run it with no password, the hello
   * says no system package and the update order runs it. A packaged deb or
   * rpm run reads the system's unless a test stands in its own.
   */
  rootUpdater?: RootUpdater;
  /**
   * The program a download here checks its publisher with (`downloadHere`):
   * this Mac's own codesign unless a development run or a test stands in
   * its own.
   */
  verifier?: string;
  /** No byte moving this long stops a download here; two minutes unless a test says. */
  downloadIdleSeconds?: number;
  /** How long a copy an update kept has to reach the home before it goes back; the update's wait unless a test says. */
  trialSeconds?: number;
  /**
   * The installed package's program a kept AppImage goes back to when it
   * loses its sandbox (`giveWayBackToPackage`); the Linux packages' own
   * unless a test says.
   */
  packageProgram?: string;
  /**
   * How the one-time move runs here when the home sends an app that keeps
   * its work in another folder (`updateHere`); this computer's own unless a
   * test stands in its own.
   */
  moveDeps?: MoveDeps;
  /**
   * This user's background, which the update moves to another spelling's
   * app the home sends, and whose agent left beside it by a move that
   * stopped partway the run takes away (`retireStrays`); none for a run
   * started where nothing runs it in the background.
   */
  background?: { context: BackgroundContext; env: Readonly<Record<string, string>> } | null;
  /**
   * Signs out the Claude logins Firstmate made for one account here, as its
   * records name them (`ClaudeAuthBackend.logout`): those a join that left a
   * home kept for this run (`LEFT_CLAUDE_ACCOUNTS`) go before anything else
   * here can use them. Nothing is signed out when absent.
   */
  signOutClaude?: (accountDir: string) => Promise<MachineLoginOutcome>;
  /**
   * Starts the first mate here in the background once its home moves here
   * (docs/devices.md, "Moving the first mate"), answering whether it
   * started; a computer that cannot start one takes no move.
   */
  startHome?: () => Promise<boolean>;
  /** Where a first mate here would answer; this computer's own offered addresses unless a test says. */
  homeAddresses?: () => string[];
  /** This user's home folder, where a moved first mate's projects and Claude conversations land; the real one unless a test says. */
  homeFolder?: string;
  /** Reads a disk's free space for a move here; the disk's own reading unless a test stands in one with known room. */
  homeMoveFree?: FreeBytes;
  /** Reads this computer's own firewall for a move's reach check; the platform's own reading unless a test stands in one. */
  homeFirewall?: () => Promise<HomeFirewall | null>;
  /**
   * How this computer dials another for your devices' check before a move
   * (`inf:home:dial`); `pinnedReach` unless a test stands in a network that
   * does not route there.
   */
  homeMoveDial?: ReachDial;
};

export type StartHelperOutcome =
  | { ok: true; run: HelperRun }
  | { ok: false; reason: "busy" | "not-joined" | "newer" };

/**
 * How long a stop waits for what this computer holds to let go. Past it the
 * run ends with what is left, so a crewmate's tool call or program that
 * ignores the stop cannot keep the process from exiting.
 */
export const HELPER_LET_GO_MS = 20_000;

import type { AccountView, CredentialKind } from "@shared/accounts";
import type { AllowanceReaderCheck } from "@shared/allowanceReader";
import type {
  CustomApiAddress,
  CustomApiConnectInput,
  CustomApiConnectResult,
  CustomApiReview,
  CustomApiView,
  CustomCapabilityProfile,
  CustomListedModel,
  CustomNetworkMode,
} from "@shared/customApi";
import type { ComputerReach } from "@shared/devices";
import type { KnownForgeHost } from "@shared/forge";
import type {
  CommitIdentity,
  ForgeBrowserSignIn,
  ForgeCliSignInResult,
  ForgeKeySignIn,
  ForgeKeySignInResult,
  ForgeSignInFlow,
} from "@shared/forges";
import type { ManagedPolicy } from "@shared/managedPolicy";
import type { QuotaSnapshotView } from "@shared/quota";
import type { AntigravityMoved, ComputerSignIns, LimitRefusal, SignInPlace } from "@shared/signIns";
import type { ContractChangeName } from "../connection/contractChanges";
import type { AuthInteractionBridge } from "../pi/piAuth";
import type { CustomTokenConnection } from "../quota/readerless";
import { LOCAL_MACHINE_ID } from "../session/session";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import { copyKeeper } from "../workspace/copyKeeper";
import { REMOTE_TIMEOUT_MS } from "../workspace/git";
import type { WorkspacePaths, WorkspaceService } from "../workspace/workspaceService";
import type { ComputerCopiesSide } from "./copies";
import { type DeviceComputerOptions, deviceComputer } from "./deviceComputer";
import { type HomeComputerOptions, homeComputer } from "./homeComputer";
import { type HomeCopiesWorkspace, homeCopies, recordedCopy } from "./homeCopies";

/**
 * The computer port (docs/helper.md, "A new feature"; docs/architecture.md
 * §14): each rule at the home reads a computer's facts and sends it orders
 * through `ComputerPort.at`, where null is the home itself, and never asks
 * whether it is at home. Two adapters answer it: the home's own by direct
 * calls (`./homeComputer.ts`), and a computer that runs work's by its last
 * report and orders over the link (`./deviceComputer.ts`). What must differ
 * between them is a fact here - its reach, the report's age, what an older
 * contract lacks - which a rule handles for every computer alike.
 */

/** Where a computer stands from the home: `here` is the home itself, always in reach. */
export type Reach = "here" | ComputerReach;

/** A computer's sign-ins as it last said them, and when the home heard them. */
export type SaidSignIns = { signIns: ComputerSignIns; asOf: number };

/** One change to one of a computer's own accounts, saved only on that computer. */
export type AccountChange =
  | { kind: "rename"; accountId: string; label: string }
  | { kind: "set-enabled"; accountId: string; enabled: boolean }
  | { kind: "pin"; providerId: string; accountId: string | null }
  | { kind: "keep-going"; accountId: string; on: boolean }
  /** Saves its allowance reader there, or removes it with null (docs/quota.md, "An allowance reader"). */
  | { kind: "allowance-reader"; accountId: string; command: string | null }
  /** The projects it may serve, or null for All projects (docs/subscriptions-tab.md, "Use on"). */
  | { kind: "use-on"; accountId: string; projects: string[] | null }
  | { kind: "allow-new-project"; accountId: string; projectId: string }
  /**
   * Holds the account as its provider refused it, read by the first mate
   * from a crewmate's report, or ends that refusal on the captain's word
   * (docs/inbox.md, "A refusal in a crewmate's report").
   */
  | { kind: "refusal"; accountId: string; refused: boolean }
  /** Signs the computer out of the account; its row goes. */
  | { kind: "remove"; accountId: string };

/**
 * One of a computer's own accounts as the home's card rules read it now
 * (`ClaudeAccountCards`, `syncSignInAgainCards`), the same facts whether the
 * home holds the account or another computer last said them.
 */
export type AccountNow = {
  id: string;
  providerId: string;
  label: string;
  enabled: boolean;
  /**
   * Its sign-in's kind: a subscription's own sign-in or an API key. A Grok
   * account without it is never read as a subscription, so it makes no
   * picture (`imageAccountsOf`).
   */
  kind?: CredentialKind;
  /** A Claude account still on its computer's Terminal login, not a folder of its own. */
  onTerminalLogin: boolean;
  /** A Claude account on access set up for Claude Code, which has no sign-in to ask for. */
  onAccess: boolean;
  /** A spent allowance cut it off (`no_headroom`) and its reset has not come. */
  spent: boolean;
  /** The organization a Claude account's client last named. */
  organization?: string;
};

/** A computer's own accounts and allowance reading as they stand now, read without asking it. */
export type SignInsNow = {
  accounts: readonly AccountNow[];
  /** Its newest allowance reading; null while it has none. */
  allowance: QuotaSnapshotView | null;
  /**
   * Each of its accounts a turn was refused for its limit on while its run
   * lasts, with when (`OwnAllowance.refusedForLimit`); absent or empty from
   * a computer too old to say.
   */
  limitRefused?: readonly LimitRefusal[];
  /** Its enabled custom connections with a token command and no allowance reader (`readerlessOf`); absent, none. */
  readerless?: readonly CustomTokenConnection[];
  /** What its start's move onto one Antigravity account did (`AntigravityHome.moved`); absent, nothing moved. */
  antigravityMoved?: AntigravityMoved;
};

/** Interactive sign-in bridge supplied by the dispatcher for home-side account sign-ins. */
export type SignInBridge = {
  stoppable: <T>(run: (bridge: AuthInteractionBridge) => Promise<T>) => Promise<T>;
  claudeSignInEnded?: (accountId: string) => void;
};

/** Home-side prompt-reply and cancel callbacks held by the dispatcher for running sign-ins. */
export type SignInFlowBridge = {
  answer: (promptId: string, value: string | null) => { ok: true };
  cancel: () => { ok: true };
};

/** Custom API connection setup and recheck on one computer. */
export type ComputerCustomSide = {
  profiles: () => Promise<CustomCapabilityProfile[]> | CustomCapabilityProfile[];
  review: (
    baseUrl: string,
    mode: CustomNetworkMode,
    pem?: string,
  ) => Promise<CustomApiReview> | CustomApiReview;
  address: (baseUrl: string) => Promise<CustomApiAddress> | CustomApiAddress;
  connect: (input: CustomApiConnectInput) => Promise<CustomApiConnectResult>;
  check: (draftId: string, modelId: string) => Promise<CustomApiView>;
  discover: (draftId: string) => Promise<CustomListedModel[]>;
  cancel: (draftId: string) => Promise<{ ok: true }> | { ok: true };
  save: (
    draftId: string,
    paused: boolean,
    after?: { reapplyCustomFile?: () => void },
  ) => Promise<CustomApiView>;
  recheck: (accountId: string) => Promise<CustomApiView>;
};

/** Project-host sign-ins on one computer. */
export type ComputerForgesSide = {
  signIn: (host: string) => Promise<ForgeSignInFlow | { signInId: string }> | ForgeSignInFlow;
  signInBrowser: (
    input: ForgeBrowserSignIn,
  ) => Promise<ForgeSignInFlow | { signInId: string }> | ForgeSignInFlow;
  signInKey: (input: ForgeKeySignIn) => Promise<ForgeKeySignInResult>;
  signInCli: (address: string) => Promise<ForgeCliSignInResult>;
  cancel: () => Promise<void> | void;
  setCommitIdentity: (
    host: string,
    identity: CommitIdentity | null,
    revision: string,
  ) => Promise<void> | void;
  signOut: (host: string) => Promise<void> | void;
};

/** A computer's own sign-ins, read and changed from the home. */
export type ComputerSignInsSide = {
  /**
   * What it holds now, read in place and never asked for, as the home's
   * cards read it each tick: the home's own from its store, another
   * computer's from what it last said. Null while that computer has said
   * nothing since the home started, so what was raised from it stays.
   */
  now: () => SignInsNow | null;
  /**
   * What it last said, with its age; null when it has said nothing since
   * the home started. The home's own is read now, so its age is now.
   */
  said: () => Promise<SaidSignIns | null>;
  /**
   * Asks it now and answers what it said then. An out-of-reach computer
   * answers what it said before, or null, and never throws.
   */
  fresh: () => Promise<SaidSignIns | null>;
  /**
   * Makes one change there and resolves once the next `said` shows it.
   * Refuses, in words a person reads, a computer out of reach, one too
   * old to take the change, or an account it does not hold.
   */
  set: (change: AccountChange) => Promise<void>;
  /** Check now: runs an allowance reader's command once there and answers what it read, saving nothing. */
  checkReader: (command: string) => Promise<AllowanceReaderCheck>;
  /** Adds a new account on that computer (`AccountView` at home, `{ signInId }` on a work computer). */
  add: (
    providerId: string,
    type: "oauth" | "api_key",
    options: { enterpriseHost?: string; connectedAtHome?: boolean },
    bridge: SignInBridge,
  ) => Promise<AccountView | { signInId: string }>;
  /** Signs an existing account in again (`AccountView` at home, `{ signInId }` on a work computer). */
  signIn: (
    accountId: string,
    options: { another?: true },
    bridge: SignInBridge,
  ) => Promise<AccountView | { signInId: string }>;
  /** Answers a waiting sign-in prompt on that computer (`signInId` identifies a remote flow). */
  answer: (
    promptId: string,
    value: string | null,
    bridge: SignInFlowBridge,
    signInId?: string,
  ) => Promise<{ ok: true }> | { ok: true };
  /** Cancels running sign-in flows on that computer (`signInId` identifies a remote flow). */
  cancel: (bridge: SignInFlowBridge, signInId?: string) => Promise<{ ok: true }> | { ok: true };
  /** Custom API connection setup, checks and recheck on that computer. */
  readonly custom: ComputerCustomSide;
  /** Project-host sign-ins, cancellation and sign-out on that computer. */
  readonly forges: ComputerForgesSide;
};

export type Computer = {
  /** The device id; null is the home. */
  readonly id: string | null;
  /** How words name it (`signInPlace`); null for the home, whose words say no place. */
  readonly place: SignInPlace | null;
  reach: () => Reach;
  /** Whether its contract lists a change; the home's own always does. */
  supports: (change: ContractChangeName) => boolean;
  readonly signIns: ComputerSignInsSide;
  /**
   * Its administrator's policy (docs/managed-policy.md): the home's own as it
   * reads it now, another computer's as it last said it, or null while that
   * computer has said nothing since the home started.
   */
  policy: () => ManagedPolicy | null;
  /** Its working copies, retired by one rule on every computer (`./copies.ts`). */
  readonly copies: ComputerCopiesSide;
};

export class ComputerPort {
  constructor(
    private readonly home: Computer,
    private readonly there: (deviceId: string) => Computer,
    private readonly signInDevice: (signInId: string) => string | null,
  ) {}

  /** The home for null, or the computer that runs work with that id. */
  at(deviceId: string | null): Computer {
    return deviceId === null ? this.home : this.there(deviceId);
  }

  /** The computer a crew machine id names: the home for `LOCAL_MACHINE_ID`. */
  atMachine(machineId: string): Computer {
    return this.at(machineId === LOCAL_MACHINE_ID ? null : machineId);
  }

  /**
   * The computer owning a sign-in flow: the home when no remote `signInId`
   * is given, that flow's work computer when tracked, or null when the
   * remote flow is unknown.
   */
  forSignIn(signInId: string | undefined): Computer | null {
    if (signInId === undefined) return this.home;
    const deviceId = this.signInDevice(signInId);
    return deviceId === null ? null : this.at(deviceId);
  }
}

/**
 * The home's copy keeper: the hosts the person
 * signs in to, the pool's own limits, the dispatch fetch's bound and each
 * project's working branch.
 */
export function homeCopyKeeper(
  paths: WorkspacePaths,
  knownHosts: () => readonly KnownForgeHost[],
  workingBranch?: (repoDir: string, taskId?: string) => string | null | undefined,
): WorkspaceService {
  return copyKeeper(paths, {
    knownHosts,
    pool: {},
    fetchTimeoutMs: REMOTE_TIMEOUT_MS,
    ...(workingBranch ? { workingBranch } : {}),
  });
}

/** The home's own working copies on the port: a running task's by its record, a leftover by its folder. */
export function homeCopiesOf(
  tasks: { get: (taskId: string) => TaskRecord | undefined },
  workspace: HomeCopiesWorkspace & Pick<WorkspaceService, "workspaceAt">,
): ComputerCopiesSide {
  return homeCopies(workspace, recordedCopy(tasks, workspace), (taskId) => {
    const record = tasks.get(taskId);
    return record !== undefined && TaskService.isClosed(record);
  });
}

/**
 * The port over the home's own adapter and one for each computer that runs
 * work, every one reading the home's clock.
 */
export function computerPortOf(
  home: HomeComputerOptions,
  there: Omit<DeviceComputerOptions, "now">,
) {
  return new ComputerPort(
    homeComputer(home),
    (deviceId) => deviceComputer({ ...there, now: home.now }, deviceId),
    (signInId) => there.signIns.deviceIdFor(signInId),
  );
}

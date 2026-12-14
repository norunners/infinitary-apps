import { randomBytes } from "node:crypto";
import type { AllowanceReaderCheck } from "@shared/allowanceReader";
import { hasSince16, speaksCustomApi } from "@shared/contractFeatures";
import type { CustomHomeDefinition } from "@shared/customApiFile";
import { HERE } from "@shared/deviceNames";
import { type ComputerReach, type DeviceView, deviceRunsWork, reachFrom } from "@shared/devices";
import type { FmEvent } from "@shared/events";
import { hostOfAddress } from "@shared/forge";
import {
  type CommitIdentity,
  type ForgeBrowserSignIn,
  type ForgeCliSignInResult,
  type ForgeKeySignIn,
  type ForgeKeySignInResult,
  isForgeHostName,
} from "@shared/forges";
import * as m from "@shared/i18n/messages.generated";
import { catalogEntry, keepsOneAccount } from "@shared/providers";
import type { SavedResetResult } from "@shared/savedResets";
import {
  type ComputerSignIns,
  computerSignInsSchema,
  type DeviceSignInEvent,
  type DeviceSignInFlow,
  type DeviceSignIns as DeviceSignInsView,
  type SignInOrderChannel,
  type SignInOrderResponse,
  type SignInStep,
  signInOrders,
  signInPlace,
} from "@shared/signIns";
import { savedUseOn } from "../../shared/accountUseOn";
import { oneAntigravityRow } from "../antigravity/oneAccount";
import { ANTIGRAVITY_ON_COMPUTERS } from "../antigravity/placedContract";
import { accountWords } from "../codex/savedResets";
import { FORGE_COMMIT_IDENTITY } from "../connection/cardCompatibility";
import { DeviceOutOfReachError, type WorkDeviceContact } from "../connection/connection";
import { contractChange, listsChange } from "../connection/contractChanges";
import type { CoreEventSink } from "../events";
import { narrowServedThere, withoutComingSoon } from "../models/piAccountLists";
import type { WorkDevices } from "../placed/workDevices";

/**
 * The home's side of a computer that runs work signing in to its own
 * subscriptions (docs/helper.md, "Its own sign-ins"): Settings ->
 * Intelligence asks here, and this asks that computer (src/shared/signIns.ts).
 *
 * What it keeps is only in memory, and only what the computer said of
 * itself: its account rows and the allowance it read. The captain's answer
 * to a prompt - a pasted code, a key - passes through `answer` into one
 * order and is held nowhere: not here, not in an event, a feed line, the
 * action trail or a saved file. The home has no store for these accounts,
 * so it can neither renew one nor bind a task of its own to it.
 *
 * The same holds for the computer's own sign-in where projects live, which
 * its clones and pushes use (docs/forge.md, "A computer's own sign-in"):
 * Settings -> Integrations starts the host's device flow there, the code to read
 * comes back as a step, and that computer finishes the sign-in itself. A key
 * for GitLab or GitHub Enterprise rides one order to it, as a custom API key
 * does, and is held nowhere here.
 */

/** A computer that takes Keep going on credits for its own accounts (`computer-keep-going.md`). */
const COMPUTER_KEEP_GOING = contractChange("computer-keep-going");
/** A computer that runs an allowance reader for its own accounts (`allowance-reader.md`). */
const ALLOWANCE_READER = contractChange("allowance-reader");
/** A computer that keeps a custom connection's allowance reader (`custom-allowance-reader.md`). */
const CUSTOM_ALLOWANCE_READER = contractChange("custom-allowance-reader");
/** A computer that takes Use on for its own accounts (`account-use-on.md`). */
const ACCOUNT_USE_ON = contractChange("account-use-on");
const ALLOW_NEW_PROJECT = contractChange("project-setup-account-choices");
/** Using a computer's own account's saved Codex reset there (`use-saved-reset.md`). */
const USE_SAVED_RESET = contractChange("use-saved-reset");
/** A computer that takes Use saved resets on their own for its own accounts (`auto-saved-resets.md`). */
const AUTO_SAVED_RESETS = contractChange("auto-saved-resets");
/** A computer that renames, pauses and prefers its own accounts and reads its allowance on request. */
const COMPUTER_ACCOUNT_SETTINGS = contractChange("computer-account-settings");
/** A computer that holds and resumes its own account's refusal on the home's order (`computer-account-refusal.md`). */
const COMPUTER_ACCOUNT_REFUSAL = contractChange("computer-account-refusal");

/** A computer that approves and follows the home's own custom connections (`custom-connection-from-home.md`). */
const CUSTOM_FROM_HOME = contractChange("custom-connection-from-home");

/** A computer that checks several of a custom connection's models at once (`custom-checks-at-once.md`). */
const CUSTOM_CHECKS_AT_ONCE = contractChange("custom-checks-at-once");

/** A computer that signs in to GitLab and GitHub Enterprise from here (`computer-forge-servers.md`). */
const COMPUTER_FORGE_SERVERS = contractChange("computer-forge-servers");

/** A computer that accepts a GitHub Copilot Enterprise host on `inf:sign-ins:start` (`computer-sign-in-enterprise-host.md`). */
const SIGN_IN_ENTERPRISE_HOST = contractChange("computer-sign-in-enterprise-host");

/** A computer that signs an account in with another of its provider's on `inf:sign-ins:start` (`computer-sign-in-another.md`). */
const SIGN_IN_ANOTHER = contractChange("computer-sign-in-another");

type Running = DeviceSignInFlow & {
  /** The person's word for a project host ("GitHub"). */
  readonly name?: string;
};

type Said = { signIns: ComputerSignIns | null; asOf?: number; unanswered?: boolean };

export type DeviceSignInsOptions = {
  /** The paired devices, as pairing lists them. */
  devices: () => DeviceView[];
  work: Pick<WorkDevices, "ask" | "onWorkDevice" | "inReach" | "version">;
  emit: CoreEventSink;
  broadcastEvent: (event: FmEvent) => void;
  /**
   * A computer said something new of its sign-ins: a task there waits on a
   * cut-off it names, and goes on once it no longer does.
   */
  changed?: (deviceId: string) => void;
  /** The setup card follows a refusal without waking routing as if a report came in. */
  unanswered?: (deviceId: string) => void;
  /**
   * A sign-in of one of a computer's accounts ended, done or not: a Claude
   * account it left on the Terminal's login is asked again
   * (`ClaudeAccountCards.signInEnded`). One that signed in is told once the
   * computer's next report is heard, which says what the sign-in changed;
   * the report before it still names the account as it was.
   */
  accountSignInEnded?: (deviceId: string, accountId: string) => void;
  /**
   * The ids of one provider a computer's account list may never be trusted
   * to take away: the rail this Mac narrows its own accounts behind, read
   * whenever a computer's list is (`narrowServedThere`). Absent, a
   * computer's Codex and Grok lists stay as Pi's catalog serves them.
   */
  protectedIds?: (providerId: string) => readonly string[];
  /**
   * What this Mac lays over what a computer said: the spending budget rows
   * of the home's connections on their copies there (`withBudgetRows`).
   */
  laid?: (signIns: ComputerSignIns | null) => ComputerSignIns | null;
  /** The one reach value (`reachFrom`). Absent, out of reach. */
  reachOf?: (deviceId: string) => ComputerReach;
  /** Whether the home follows that computer's update now (`Computers.updatingOf`); absent, never. */
  updatingOf?: (deviceId: string) => boolean;
  /** Whether that followed update is a restart (`Computers.restartingOf`). */
  restartingOf?: (deviceId: string) => boolean;
  now?: () => number;
};

export class DeviceSignIns {
  private projection: Map<ComputerSignIns | null, ComputerSignIns | null> | undefined;

  /** A read of many task rows narrows each computer's answer once. */
  readProjection<T>(read: () => T): T {
    if (this.projection) return read();
    this.projection = new Map();
    try {
      return read();
    } finally {
      this.projection = undefined;
    }
  }

  private readonly said = new Map<string, Said>();
  private readonly running = new Map<string, Running>();
  /** Each older computer's last custom model check in line (`custom-checks-at-once.md`). */
  private readonly customChecks = new Map<string, Promise<void>>();
  /** Each saved-reset use waiting for its end, by its flow's id. */
  private readonly uses = new Map<string, (step: Extract<SignInStep, { kind: "ended" }>) => void>();
  /** Each Use saved resets on their own switch turning on there, waiting for its end: it uses no reset. */
  private readonly switching = new Map<
    string,
    (step: Extract<SignInStep, { kind: "ended" }>) => void
  >();
  /** Each computer's accounts signed in there whose ends wait for its next report. */
  private readonly endedBeforeReport = new Map<string, Set<string>>();
  private readonly askUseOn = new Set<string>();
  private readonly reading = new Map<string, Promise<boolean>>();
  /** What this computer's own custom connections say now (`followCustomDefinitions`). */
  private customDefinitions: (() => CustomHomeDefinition[]) | undefined;
  /** What each computer was last sent of them, until its next contact. */
  private readonly customSent = new Map<string, string>();
  /** Each computer with a send in flight, which sends again once it ends. */
  private readonly customSending = new Set<string>();
  private readonly now: () => number;
  private readonly unsubscribe: () => void;

  constructor(private readonly options: DeviceSignInsOptions) {
    this.now = options.now ?? Date.now;
    this.unsubscribe = options.work.onWorkDevice((contact) => this.contact(contact));
  }

  /** Each computer that runs work, with what it last said of its sign-ins. */
  view(): DeviceSignInsView[] {
    return this.computers().map((device) => {
      const said = this.said.get(device.id);
      const inReach = this.options.work.inReach(device.id);
      return {
        deviceId: device.id,
        name: device.name,
        ...(device.user ? { user: device.user } : {}),
        onThisMac: device.onThisMac === true,
        reach: this.options.reachOf?.(device.id) ?? (inReach ? "in-reach" : "out-of-reach"),
        ...(this.options.updatingOf?.(device.id) ? { updating: true as const } : {}),
        ...(this.options.restartingOf?.(device.id) ? { restarting: true as const } : {}),
        ...this.setupStatus.get(device.id),
        customApi: speaksCustomApi(this.options.work.version(device.id)?.contract ?? ""),
        ...(this.takesCustomFromHome(device.id) ? { customFromHome: true } : {}),
        keepGoing: this.takesKeepGoing(device.id),
        allowanceReader: this.takesAllowanceReader(device.id),
        ...(this.takesUseOn(device.id) ? { useOn: true } : {}),
        ...(this.takesNewProjectChoices(device.id) ? { allowNewProject: true } : {}),
        ...(this.takesSavedReset(device.id) ? { savedReset: true } : {}),
        ...(this.takesAutoSavedResets(device.id) ? { autoSavedResets: true } : {}),
        accountSettings: this.takesAccountSettings(device.id),
        signIns: this.narrowed(said?.signIns ?? null),
        flows: [...this.running.values()]
          .filter((flow) => flow.deviceId === device.id)
          .map(({ name: _name, ...flow }) => flow),
        ...(said?.asOf !== undefined ? { asOf: said.asOf } : {}),
        ...(said?.unanswered ? { unanswered: true } : {}),
      };
    });
  }

  /** The id of each computer that runs work, paired now. */
  deviceIds(): string[] {
    return this.computers().map((device) => device.id);
  }

  /**
   * The window's read: every computer in reach that has said nothing yet is
   * asked, and its answer arrives as a push. One that refused is asked again
   * when it next comes into reach.
   */
  read(): DeviceSignInsView[] {
    for (const device of this.computers())
      if (!this.said.has(device.id) && this.options.work.inReach(device.id))
        void this.ask(device.id);
    return this.view();
  }

  /**
   * What one computer last said of its sign-ins, for routing a task there
   * (docs/helper.md, "Its own sign-ins"): asked now when it has said nothing
   * yet and is in reach, as a task about to run there would load them
   * anyway. Null when it cannot say.
   */
  async signInsOf(deviceId: string): Promise<ComputerSignIns | null> {
    if (!this.said.get(deviceId)?.signIns && this.options.work.inReach(deviceId))
      await this.ask(deviceId);
    return this.narrowed(this.said.get(deviceId)?.signIns ?? null);
  }

  /**
   * What one computer last said of its sign-ins, read now without asking:
   * null when it has said nothing since this Mac started, or could not.
   */
  lastSaid(deviceId: string): ComputerSignIns | null {
    return this.narrowed(this.said.get(deviceId)?.signIns ?? null);
  }

  /** When the home heard what `lastSaid` answers; undefined when that is nothing. */
  saidAt(deviceId: string): number | undefined {
    const said = this.said.get(deviceId);
    return said?.signIns ? said.asOf : undefined;
  }

  didNotAnswer(deviceId: string): boolean {
    return this.said.get(deviceId)?.unanswered === true;
  }

  /**
   * Asks one computer its sign-ins again, after any ask already on its way,
   * and resolves once it answered or could not: what it says then was
   * written after everything the home heard from it before this call, such
   * as a turn there that met a cut-off. True only when it answered this
   * ask with its sign-ins; false when it was out of reach or refused, and
   * what it said before is all there is.
   */
  async refresh(deviceId: string): Promise<boolean> {
    await this.reading.get(deviceId);
    return this.options.work.inReach(deviceId) ? this.ask(deviceId) : false;
  }

  /** Starts a sign-in on that computer; its steps arrive as `inf:devices:sign-in`. */
  async start(
    deviceId: string,
    providerId: string,
    type: "oauth" | "api_key",
    accountId?: string,
    enterpriseHost?: string,
    connectedAtHome = false,
    another?: true,
  ): Promise<{ signInId: string }> {
    const device = this.computer(deviceId);
    const words = signInPlace({ ...device, onThisMac: device.onThisMac === true });
    const signInId = randomBytes(16).toString("base64url");
    if (
      !accountId &&
      this.takesUseOn(deviceId) &&
      (connectedAtHome ||
        this.view().some((device) => device.signIns?.accounts.some((account) => account.connected)))
    ) {
      this.askUseOn.add(signInId);
    }
    this.begin({
      signInId,
      deviceId,
      providerId,
      target: "account",
      phase: "running",
      ...(accountId ? { accountId } : {}),
    });
    try {
      // An out-of-reach computer reports no version, so reach is checked before any change it must list.
      if (!this.options.work.inReach(deviceId))
        throw new Error(`${words.who} is out of reach, so no sign-in started.`);
      if (
        enterpriseHost !== undefined &&
        !listsChange(this.options.work.version(deviceId)?.changes, SIGN_IN_ENTERPRISE_HOST)
      )
        throw new Error(
          `Update Infinitary on ${words.who} to sign in with GitHub Enterprise there.`,
        );
      // Antigravity on one account runs on the sign-in agy keeps there, on a
      // computer of any version (docs/antigravity-client.md, "One account on
      // agy's own sign-in"): no other Google account, and no second account.
      if (
        keepsOneAccount(providerId) &&
        (another ||
          (!accountId &&
            this.said
              .get(deviceId)
              ?.signIns?.accounts.some((account) => account.providerId === providerId)))
      )
        throw new Error(m.accountsConnectAntigravityAgySignIn({ here: words.who }));
      if (another && !listsChange(this.options.work.version(deviceId)?.changes, SIGN_IN_ANOTHER))
        throw new Error(m.settingsDevicesSignInsAnotherUpdate({ here: words.who }));
      await this.options.work.ask(deviceId, "inf:sign-ins:start", [
        {
          signInId,
          providerId,
          type,
          ...(accountId ? { accountId } : {}),
          ...(enterpriseHost ? { enterpriseHost } : {}),
          ...(another ? { another } : {}),
        },
      ]);
    } catch (error) {
      this.end(signInId, {
        kind: "ended",
        outcome: "failed",
        error: reachable(error, words.who).message,
      });
      throw reachable(error, words.who);
    }
    return { signInId };
  }

  /**
   * Signs an existing account on that computer in again, reading its provider
   * and auth kind from its last report; `another` with another account of its
   * provider's.
   */
  async signInAccount(
    deviceId: string,
    accountId: string,
    another?: true,
  ): Promise<{ signInId: string }> {
    this.computer(deviceId);
    const account = this.said
      .get(deviceId)
      ?.signIns?.accounts.find((entry) => entry.id === accountId);
    if (!account)
      throw new Error(
        `${this.who(deviceId)} has no account with that id. Look in Settings → Intelligence.`,
      );
    return this.start(
      deviceId,
      account.providerId,
      account.kind === "api_key" ? "api_key" : "oauth",
      accountId,
      undefined,
      false,
      another,
    );
  }

  /** Cancels every running or ended forge sign-in flow on that computer. */
  async cancelForge(deviceId: string): Promise<{ ok: true }> {
    this.computer(deviceId);
    const ids = [...this.running.values()]
      .filter((flow) => flow.deviceId === deviceId && flow.target === "forge")
      .map((flow) => flow.signInId);
    for (const id of ids) await this.cancel(id);
    return { ok: true };
  }

  /**
   * Starts that computer's own sign-in where a project lives (GitHub's
   * device flow) there; its code to read and its end arrive as
   * `inf:devices:sign-in`, and `cancel` stops it.
   */
  async startForge(deviceId: string, host: string): Promise<{ signInId: string }> {
    const device = this.computer(deviceId);
    const words = signInPlace({ ...device, onThisMac: device.onThisMac === true });
    const offered = this.said
      .get(deviceId)
      ?.signIns?.forges?.hosts.find((entry) => entry.host === host);
    const signInId = randomBytes(16).toString("base64url");
    this.begin({
      signInId,
      deviceId,
      providerId: host,
      target: "forge",
      phase: "running",
      ...(offered ? { name: offered.name } : {}),
    });
    try {
      if (!this.options.work.inReach(deviceId))
        throw new Error(`${words.who} is not connected for work, so no sign-in started.`);
      if (!this.said.get(deviceId)?.signIns && !this.said.get(deviceId)?.unanswered)
        throw new Error(`${words.who} has not reported its sign-ins yet, so no sign-in started.`);
      if (!offered)
        throw new Error(
          `${words.who} does not offer a sign-in there. It may need ${HERE.this}'s version of Infinitary.`,
        );
      await this.options.work.ask(deviceId, "inf:sign-ins:forge", [{ signInId, host }]);
    } catch (error) {
      this.end(signInId, {
        kind: "ended",
        outcome: "failed",
        error: reachable(error, words.who).message,
      });
      throw reachable(error, words.who);
    }
    return { signInId };
  }

  /**
   * Signs that computer in where a project lives through its own GitHub
   * CLI's sign-in, there; only a computer whose forges say `githubCli` is
   * asked. Nothing crosses but the host and whether it was kept, so no
   * token is here, in an event or a feed line; the rows it changed arrive as
   * that computer's sign-ins.
   */
  async forgeWithCli(deviceId: string, host: string): Promise<ForgeCliSignInResult> {
    const device = this.computer(deviceId);
    const words = signInPlace({ ...device, onThisMac: device.onThisMac === true });
    const forges = this.said.get(deviceId)?.signIns?.forges;
    // A GitHub Enterprise host it is not signed in to yet is named by its
    // address, only to a computer that signs in to such hosts from here.
    const offered =
      forges?.hosts.some((entry) => entry.host === host) ||
      (this.takesForgeServers(deviceId) &&
        forges?.servers?.some((server) => server.kind === "github"));
    if (!forges?.githubCli || !offered)
      throw new Error(`${words.who} does not offer GitHub CLI's sign-in there.`);
    if (!this.options.work.inReach(deviceId))
      throw new Error(`${words.who} is out of reach, so nothing was asked.`);
    let answer: unknown;
    try {
      answer = await this.options.work.ask(deviceId, "inf:sign-ins:forge-cli", [{ host }]);
    } catch (error) {
      throw reachable(error, words.who);
    }
    const parsed = signInOrders["inf:sign-ins:forge-cli"].response.safeParse(answer);
    if (!parsed.success)
      throw new Error(`${words.who} answered in a shape ${HERE.this} does not know.`);
    return parsed.data;
  }

  /**
   * Signs that computer in to GitLab or a host on the person's own server
   * with a key made there. The key rides one order and is held nowhere
   * here: not in this object, an event, or a feed line. The answer says
   * only whether the host answered for it; the rows it changed arrive as
   * that computer's sign-ins, and this resolves once they have.
   */
  async forgeWithKey(deviceId: string, input: ForgeKeySignIn): Promise<ForgeKeySignInResult> {
    const who = this.offersServers(deviceId, input.kind);
    let answer: unknown;
    try {
      answer = await this.options.work.ask(deviceId, "inf:sign-ins:forge-key", [input]);
    } catch (error) {
      throw reachable(error, who);
    }
    const parsed = signInOrders["inf:sign-ins:forge-key"].response.safeParse(answer);
    if (!parsed.success) throw new Error(`${who} answered in a shape ${HERE.this} does not know.`);
    if (parsed.data.ok) await this.refresh(deviceId);
    return parsed.data;
  }

  /**
   * Starts GitLab's browser code sign-in on that computer with the public
   * application the person registered on the host; its code and end arrive
   * as `inf:devices:sign-in`, as the device flow's do, and `cancel` stops it.
   */
  async forgeBrowser(deviceId: string, input: ForgeBrowserSignIn): Promise<{ signInId: string }> {
    const who = this.offersServers(deviceId, input.kind);
    const host = hostOfAddress(input.address);
    if (!host || !isForgeHostName(host)) throw new Error("Check the server address.");
    const signInId = randomBytes(16).toString("base64url");
    this.begin({
      signInId,
      deviceId,
      providerId: host,
      target: "forge",
      phase: "running",
      name: host,
    });
    try {
      await this.options.work.ask(deviceId, "inf:sign-ins:forge-browser", [{ signInId, ...input }]);
    } catch (error) {
      this.end(signInId, {
        kind: "ended",
        outcome: "failed",
        error: reachable(error, who).message,
      });
      throw reachable(error, who);
    }
    return { signInId };
  }

  /** Whether that computer signs in to GitLab and GitHub Enterprise from here (`computer-forge-servers.md`). */
  takesForgeServers(deviceId: string): boolean {
    return listsChange(this.options.work.version(deviceId)?.changes, COMPUTER_FORGE_SERVERS);
  }

  private offersServers(deviceId: string, kind: string): string {
    this.computer(deviceId);
    const who = this.who(deviceId);
    if (!this.takesForgeServers(deviceId))
      throw new Error(`Update Infinitary on ${who} to sign in to this host there.`);
    if (!this.said.get(deviceId)?.signIns?.forges?.servers?.some((server) => server.kind === kind))
      throw new Error(`${who} does not offer a sign-in to that kind of server.`);
    if (!this.options.work.inReach(deviceId))
      throw new Error(`${who} is out of reach, so nothing was sent.`);
    return who;
  }

  /**
   * Forwards one custom API order to that computer. The key rides inside
   * connect's arguments and is held nowhere here: not in this object, an
   * event, or a feed line. The answer is a view, never the key.
   */
  async custom<C extends SignInOrderChannel>(
    deviceId: string,
    channel: C,
    args: unknown[],
  ): Promise<SignInOrderResponse<C>> {
    this.computer(deviceId);
    const who = this.who(deviceId);
    const version = this.options.work.version(deviceId);
    if (!speaksCustomApi(version?.contract ?? ""))
      throw new Error(`Update Infinitary on ${who} first.`);
    // Sign-in orders cross majors, so an older computer has token commands only by their name.
    if (
      channel === "inf:sign-ins:custom-connect" &&
      args[0] &&
      typeof args[0] === "object" &&
      "tokenCommand" in args[0] &&
      !hasSince16(version?.contract, version?.changes, "custom-token-command")
    )
      throw new Error(`Update Infinitary on ${who} before saving a token command.`);
    // An older computer would drop the reader and save the connection without it.
    if (
      channel === "inf:sign-ins:custom-connect" &&
      args[0] &&
      typeof args[0] === "object" &&
      "allowanceReader" in args[0] &&
      !listsChange(version?.changes, CUSTOM_ALLOWANCE_READER)
    )
      throw new Error(`Update Infinitary on ${who} before saving an allowance reader.`);
    // An older computer would drop the link and save a connection that never follows this one.
    if (
      channel === "inf:sign-ins:custom-connect" &&
      args[0] &&
      typeof args[0] === "object" &&
      "home" in args[0] &&
      !this.takesCustomFromHome(deviceId)
    )
      throw new Error(`Update Infinitary on ${who} to use this connection there.`);
    if (
      channel === "inf:sign-ins:custom-check" &&
      !listsChange(version?.changes, CUSTOM_CHECKS_AT_ONCE)
    ) {
      // A computer from before refuses a second check while one runs, so its checks wait in line here.
      const before = this.customChecks.get(deviceId) ?? Promise.resolve();
      const turn = before.then(() => this.send(deviceId, channel, args, who));
      const settled = turn.then(
        () => {},
        () => {},
      );
      this.customChecks.set(deviceId, settled);
      void settled.then(() => {
        if (this.customChecks.get(deviceId) === settled) this.customChecks.delete(deviceId);
      });
      return turn;
    }
    return this.send(deviceId, channel, args, who);
  }

  private async send<C extends SignInOrderChannel>(
    deviceId: string,
    channel: C,
    args: unknown[],
    who: string,
  ): Promise<SignInOrderResponse<C>> {
    if (!this.options.work.inReach(deviceId))
      throw new Error(`${who} is out of reach, so nothing was sent.`);
    let answer: unknown;
    try {
      answer = await this.options.work.ask(deviceId, channel, args);
    } catch (error) {
      throw reachable(error, who);
    }
    const parsed = signInOrders[channel].response.safeParse(answer);
    if (!parsed.success) throw new Error(`${who} answered in a shape ${HERE.this} does not know.`);
    return parsed.data as SignInOrderResponse<C>;
  }

  /**
   * Turns Keep going on credits on or off for one of that computer's own
   * accounts (docs/quota.md), saved only there. Only the account id and the
   * switch cross; its rows come back as that computer's sign-ins, whole,
   * and this resolves once they have.
   */
  async keepGoing(deviceId: string, accountId: string, on: boolean): Promise<{ ok: true }> {
    this.computer(deviceId);
    const who = this.who(deviceId);
    if (!this.takesKeepGoing(deviceId))
      throw new Error(`Update Infinitary on ${who} to keep going on credits there.`);
    if (!this.said.get(deviceId)?.signIns?.accounts.some((account) => account.id === accountId))
      throw new Error(`${who} has no account with that id. Look in Settings → Intelligence.`);
    if (!this.options.work.inReach(deviceId))
      throw new Error(`${who} is out of reach, so nothing was sent.`);
    try {
      await this.options.work.ask(deviceId, "inf:sign-ins:keep-going", [{ accountId, on }]);
    } catch (error) {
      throw reachable(error, who);
    }
    await this.refresh(deviceId);
    return { ok: true };
  }

  /**
   * Saves or removes the allowance reader of one of that computer's own
   * accounts there (docs/quota.md, "An allowance reader"), on the person's
   * Save or Remove in Settings. The command crosses only to a computer that
   * lists the `allowance-reader` change; its rows come back as that
   * computer's sign-ins, whole, and this resolves once they have.
   */
  async setAllowanceReader(
    deviceId: string,
    accountId: string,
    command: string | null,
  ): Promise<{ ok: true }> {
    this.computer(deviceId);
    const who = this.who(deviceId);
    if (!this.takesAllowanceReader(deviceId))
      throw new Error(`Update Infinitary on ${who} to read an allowance there.`);
    if (!this.said.get(deviceId)?.signIns?.accounts.some((account) => account.id === accountId))
      throw new Error(`${who} has no account with that id. Look in Settings → Intelligence.`);
    if (!this.options.work.inReach(deviceId))
      throw new Error(`${who} is out of reach, so nothing was sent.`);
    try {
      await this.options.work.ask(deviceId, "inf:sign-ins:allowance-reader", [
        { accountId, command },
      ]);
    } catch (error) {
      throw reachable(error, who);
    }
    await this.refresh(deviceId);
    return { ok: true };
  }

  /**
   * Sets Use on for one of that computer's own accounts (docs/subscriptions-tab.md,
   * "Use on"), saved only there: the projects it may serve, or null for All
   * projects. Its rows come back as that computer's sign-ins, whole, and this
   * resolves once they have.
   */
  async setUseOn(
    deviceId: string,
    accountId: string,
    projects: readonly string[] | null,
  ): Promise<{ ok: true }> {
    this.computer(deviceId);
    const who = this.who(deviceId);
    if (!this.takesUseOn(deviceId))
      throw new Error(`Update Infinitary on ${who} to limit its accounts to projects there.`);
    if (!this.said.get(deviceId)?.signIns?.accounts.some((account) => account.id === accountId))
      throw new Error(`${who} has no account with that id. Look in Settings → Intelligence.`);
    if (!this.options.work.inReach(deviceId))
      throw new Error(`${who} is out of reach, so nothing was sent.`);
    const saved = savedUseOn(projects) ?? null;
    try {
      await this.options.work.ask(deviceId, "inf:sign-ins:use-on", [
        { accountId, projects: saved },
      ]);
    } catch (error) {
      throw reachable(error, who);
    }
    // Saved only once that computer's own rows read it back: a refresh that
    // failed, rows still showing the old limit, or rows that no longer list
    // the account at all are no save to report.
    const read = await this.refresh(deviceId);
    const row = this.said
      .get(deviceId)
      ?.signIns?.accounts.find((account) => account.id === accountId);
    if (!read || !row || JSON.stringify(row.useOn ?? null) !== JSON.stringify(saved))
      throw new Error(
        `${who} has not confirmed the new Use on yet. Look in Settings → Intelligence once it is back in reach.`,
      );
    return { ok: true };
  }

  /** Check now for one of that computer's own accounts: the command runs once there. */
  async checkAllowanceReader(deviceId: string, command: string): Promise<AllowanceReaderCheck> {
    this.computer(deviceId);
    const who = this.who(deviceId);
    if (!this.takesAllowanceReader(deviceId))
      throw new Error(`Update Infinitary on ${who} to read an allowance there.`);
    return this.send(deviceId, "inf:sign-ins:allowance-reader-check", [{ command }], who);
  }

  /** Whether that computer takes `inf:sign-ins:allowance-reader` (`allowance-reader.md`). */
  takesAllowanceReader(deviceId: string): boolean {
    return listsChange(this.options.work.version(deviceId)?.changes, ALLOWANCE_READER);
  }

  /**
   * Uses one saved Codex reset of that computer's own account there
   * (docs/codex-client.md), and resolves with what it came to. With
   * `signIn`, Codex there may sign in, its link and paste-back prompt shown
   * under the account's row as a sign-in's are; a failure stays on the row.
   */
  async redeemSavedReset(
    deviceId: string,
    accountId: string,
    signIn: boolean,
  ): Promise<SavedResetResult> {
    this.computer(deviceId);
    const who = this.who(deviceId);
    const account = this.said
      .get(deviceId)
      ?.signIns?.accounts.find((entry) => entry.id === accountId);
    if (!account)
      throw new Error(`${who} has no account with that id. Look in Settings → Intelligence.`);
    // One use of an account at a time: a second could spend a second reset.
    for (const [id, running] of this.running)
      if (
        this.uses.has(id) &&
        running.deviceId === deviceId &&
        running.accountId === accountId &&
        running.phase === "running"
      )
        throw new Error(m.accountsSavedResetBusy({ account: accountWords(account) }));
    // A use that cannot start ends under the account's row, saying why.
    if (!this.takesSavedReset(deviceId))
      throw this.refusedUse(
        deviceId,
        account,
        new Error(`Update Infinitary on ${who} to use a saved reset there.`),
      );
    if (!this.options.work.inReach(deviceId))
      throw this.refusedUse(
        deviceId,
        account,
        new Error(`${who} is out of reach, so nothing was sent.`),
      );
    const signInId = randomBytes(16).toString("base64url");
    const ended = new Promise<Extract<SignInStep, { kind: "ended" }>>((resolve) =>
      this.uses.set(signInId, resolve),
    );
    this.begin({
      signInId,
      deviceId,
      providerId: account.providerId,
      accountId,
      target: "account",
      phase: "running",
    });
    try {
      await this.options.work.ask(deviceId, "inf:sign-ins:use-saved-reset", [
        { signInId, accountId, signIn },
      ]);
    } catch (error) {
      this.end(signInId, {
        kind: "ended",
        outcome: "failed",
        error: reachable(error, who).message,
      });
    }
    const step = await ended;
    if (step.savedReset) return step.savedReset;
    throw new Error(step.error ?? `The saved reset on ${who} stopped before it ended.`);
  }

  /** A flow's account as words name it ("Codex · Work"), from that computer's rows. */
  private accountWordsOf(running: {
    deviceId: string;
    providerId: string;
    accountId?: string;
  }): string {
    const account = this.said
      .get(running.deviceId)
      ?.signIns?.accounts.find((entry) => entry.id === running.accountId);
    return accountWords(account ?? { providerId: running.providerId, label: "" });
  }

  /**
   * A use refused before it was sent, or the Use saved resets on their own
   * switch refused or failed, its reason left under the account's row as its end.
   */
  private refusedUse(
    deviceId: string,
    account: { id: string; providerId: string },
    error: Error,
  ): Error {
    const signInId = randomBytes(16).toString("base64url");
    this.uses.set(signInId, () => {});
    this.begin({
      signInId,
      deviceId,
      providerId: account.providerId,
      accountId: account.id,
      target: "account",
      phase: "running",
    });
    this.end(signInId, { kind: "ended", outcome: "failed", error: error.message });
    return error;
  }

  canUseSavedReset(deviceId: string): boolean {
    return this.takesSavedReset(deviceId) && this.options.work.inReach(deviceId);
  }

  /**
   * Turns that computer's own Codex account's Use saved resets on their own
   * on or off, saved there (docs/quota.md, "Saved resets on their own").
   * Turning it on with `signIn` lets Codex there sign in first, its link and
   * paste-back prompt shown under the account's row as a sign-in's are.
   */
  async setUseSavedResets(
    deviceId: string,
    accountId: string,
    on: boolean,
    signIn: boolean,
  ): Promise<{ ok: true }> {
    this.computer(deviceId);
    const who = this.who(deviceId);
    const account = this.said
      .get(deviceId)
      ?.signIns?.accounts.find((entry) => entry.id === accountId);
    if (!account)
      throw new Error(`${who} has no account with that id. Look in Settings → Intelligence.`);
    // A refusal, or a turn-off that failed, ends under the account's row, saying why.
    if (!this.takesAutoSavedResets(deviceId))
      throw this.refusedUse(
        deviceId,
        account,
        new Error(`Update Infinitary on ${who} to use saved resets on their own there.`),
      );
    if (!this.options.work.inReach(deviceId))
      throw this.refusedUse(
        deviceId,
        account,
        new Error(`${who} is out of reach, so nothing was sent.`),
      );
    const signInId = randomBytes(16).toString("base64url");
    // Turning it off signs nothing in: that computer saves it and answers, with no flow under the row.
    if (!on) {
      try {
        await this.options.work.ask(deviceId, "inf:sign-ins:use-saved-resets", [
          { signInId, accountId, on, signIn: false },
        ]);
      } catch (error) {
        throw this.refusedUse(deviceId, account, reachable(error, who));
      }
      await this.refresh(deviceId);
      return { ok: true };
    }
    const ended = new Promise<Extract<SignInStep, { kind: "ended" }>>((resolve) =>
      this.switching.set(signInId, resolve),
    );
    this.begin({
      signInId,
      deviceId,
      providerId: account.providerId,
      accountId,
      target: "account",
      phase: "running",
    });
    try {
      await this.options.work.ask(deviceId, "inf:sign-ins:use-saved-resets", [
        { signInId, accountId, on, signIn },
      ]);
    } catch (error) {
      this.end(signInId, {
        kind: "ended",
        outcome: "failed",
        error: reachable(error, who).message,
      });
    }
    const step = await ended;
    if (step.outcome !== "signed-in")
      throw new Error(step.error ?? `Turning it on ${who} stopped before it ended.`);
    await this.refresh(deviceId);
    return { ok: true };
  }

  /** Whether that computer takes `inf:sign-ins:use-saved-resets` (`auto-saved-resets.md`). */
  takesAutoSavedResets(deviceId: string): boolean {
    return listsChange(this.options.work.version(deviceId)?.changes, AUTO_SAVED_RESETS);
  }

  /** Whether that computer takes `inf:sign-ins:use-saved-reset` (`use-saved-reset.md`). */
  takesSavedReset(deviceId: string): boolean {
    return listsChange(this.options.work.version(deviceId)?.changes, USE_SAVED_RESET);
  }

  /** Whether that computer takes `inf:sign-ins:custom-definitions` (`custom-connection-from-home.md`). */
  takesCustomFromHome(deviceId: string): boolean {
    return listsChange(this.options.work.version(deviceId)?.changes, CUSTOM_FROM_HOME);
  }

  /**
   * Reads what this computer's own custom connections say now, each by its
   * account id (`customHomeDefinition`), and sends each computer its share.
   */
  followCustomDefinitions(read: () => CustomHomeDefinition[]): void {
    this.customDefinitions = read;
    this.sendCustomDefinitions();
  }

  /**
   * Sends each computer in reach what each of this computer's connections it
   * approved one of its own from says now, whole, when that differs from what
   * it last heard. One this computer no longer has is left out, which holds
   * it there as gone. One send per computer is in flight at a time, so an
   * older reading never lands after a newer one; a refused send waits for
   * the next change or contact rather than asking again at once.
   */
  sendCustomDefinitions(): void {
    const read = this.customDefinitions;
    if (!read) return;
    let ours: CustomHomeDefinition[] | undefined;
    for (const device of this.computers()) {
      const deviceId = device.id;
      if (this.customSending.has(deviceId)) continue;
      if (!this.takesCustomFromHome(deviceId) || !this.options.work.inReach(deviceId)) continue;
      const followed = new Set(
        (this.said.get(deviceId)?.signIns?.custom ?? []).flatMap((view) =>
          view.home ? [view.home.name] : [],
        ),
      );
      if (followed.size === 0) continue;
      ours ??= read();
      const share = ours.filter((entry) => followed.has(entry.name));
      const key = JSON.stringify(share);
      if (this.customSent.get(deviceId) === key) continue;
      this.customSent.set(deviceId, key);
      this.customSending.add(deviceId);
      void this.options.work
        .ask(deviceId, "inf:sign-ins:custom-definitions", [share])
        .catch(() => undefined)
        .finally(() => {
          this.customSending.delete(deviceId);
          this.sendCustomDefinitions();
        });
    }
  }

  /**
   * Records that the provider refused one of that computer's own accounts,
   * or ends that refusal on the captain's word, saved only there
   * (`computer-account-refusal.md`). Resolves once that computer's rows
   * came back.
   */
  async setRefusal(deviceId: string, accountId: string, refused: boolean): Promise<{ ok: true }> {
    this.computer(deviceId);
    const who = this.who(deviceId);
    if (!listsChange(this.options.work.version(deviceId)?.changes, COMPUTER_ACCOUNT_REFUSAL))
      throw new Error(`Update Infinitary on ${who} to hold its accounts from here.`);
    if (!this.said.get(deviceId)?.signIns?.accounts.some((account) => account.id === accountId))
      throw new Error(`${who} has no account with that id. Look in Settings → Intelligence.`);
    if (!this.options.work.inReach(deviceId))
      throw new Error(`${who} is out of reach, so nothing was sent.`);
    try {
      await this.options.work.ask(
        deviceId,
        refused ? "inf:sign-ins:hold-refused" : "inf:sign-ins:try-again",
        [{ accountId }],
      );
    } catch (error) {
      throw reachable(error, who);
    }
    await this.refresh(deviceId);
    return { ok: true };
  }

  /** Whether that computer takes `inf:sign-ins:use-on` (`account-use-on.md`). */
  takesUseOn(deviceId: string): boolean {
    return listsChange(this.options.work.version(deviceId)?.changes, ACCOUNT_USE_ON);
  }

  private takesNewProjectChoices(deviceId: string): boolean {
    return listsChange(this.options.work.version(deviceId)?.changes, ALLOW_NEW_PROJECT);
  }

  async allowNewProject(deviceId: string, accountId: string, projectId: string): Promise<void> {
    this.computer(deviceId);
    const who = this.who(deviceId);
    if (!this.takesNewProjectChoices(deviceId)) throw new Error("Update Infinitary there first.");
    if (!this.options.work.inReach(deviceId)) throw new Error(`${who} is out of reach.`);
    try {
      await this.options.work.ask(deviceId, "inf:sign-ins:allow-new-project", [
        { accountId, projectId },
      ]);
    } catch (error) {
      throw reachable(error, who);
    }
    const read = await this.refresh(deviceId);
    const row = this.said.get(deviceId)?.signIns?.accounts.find((one) => one.id === accountId);
    if (!read || !row || (row.useOn && !row.useOn.includes(projectId)))
      throw new Error(`${who} has not confirmed the new project.`);
  }

  /** Whether that computer takes `inf:sign-ins:keep-going` (`computer-keep-going.md`). */
  takesKeepGoing(deviceId: string): boolean {
    return listsChange(this.options.work.version(deviceId)?.changes, COMPUTER_KEEP_GOING);
  }

  /**
   * Renames, pauses or resumes, or prefers one of that computer's own
   * accounts (docs/helper.md, "Its own sign-ins"), saved only there. Its
   * rows come back as that computer's sign-ins, whole, and this resolves
   * once they have.
   */
  async setAccount(
    deviceId: string,
    order:
      | { kind: "rename"; accountId: string; label: string }
      | { kind: "set-enabled"; accountId: string; enabled: boolean }
      | { kind: "pin"; providerId: string; accountId: string | null },
  ): Promise<{ ok: true }> {
    this.computer(deviceId);
    const who = this.who(deviceId);
    if (!this.takesAccountSettings(deviceId))
      throw new Error(`Update Infinitary on ${who} to change its accounts from here.`);
    const accounts = this.said.get(deviceId)?.signIns?.accounts ?? [];
    if (order.accountId !== null && !accounts.some((account) => account.id === order.accountId))
      throw new Error(`${who} has no account with that id. Look in Settings → Intelligence.`);
    if (!this.options.work.inReach(deviceId))
      throw new Error(`${who} is out of reach, so nothing was sent.`);
    try {
      if (order.kind === "rename")
        await this.options.work.ask(deviceId, "inf:sign-ins:rename", [
          { accountId: order.accountId, label: order.label },
        ]);
      else if (order.kind === "set-enabled")
        await this.options.work.ask(deviceId, "inf:sign-ins:set-enabled", [
          { accountId: order.accountId, enabled: order.enabled },
        ]);
      else
        await this.options.work.ask(deviceId, "inf:sign-ins:pin", [
          { providerId: order.providerId, accountId: order.accountId },
        ]);
    } catch (error) {
      throw reachable(error, who);
    }
    await this.refresh(deviceId);
    return { ok: true };
  }

  /**
   * Has every computer in reach read its accounts' allowance now, as
   * Settings' Refresh and the first mate's refresh read this Mac's
   * (docs/quota.md). A computer without `computer-account-settings` is
   * only asked for its sign-ins again. Resolves once each answered or
   * could not; a refusal leaves that computer's last reading as it was.
   */
  async readAllowance(trigger: "refresh" | "opened" = "refresh"): Promise<void> {
    await Promise.all(
      this.computers()
        .filter(
          (device) =>
            this.options.work.inReach(device.id) &&
            (trigger === "refresh" ||
              listsChange(this.options.work.version(device.id)?.changes, ANTIGRAVITY_ON_COMPUTERS)),
        )
        .map(async (device) => {
          if (this.takesAccountSettings(device.id))
            await this.options.work
              .ask(device.id, "inf:sign-ins:read-allowance", [])
              .catch(() => undefined);
          await this.refresh(device.id);
        }),
    );
  }

  /** Whether that computer takes the orders of `computer-account-settings.md`. */
  takesAccountSettings(deviceId: string): boolean {
    return listsChange(this.options.work.version(deviceId)?.changes, COMPUTER_ACCOUNT_SETTINGS);
  }

  async setCommitIdentity(
    deviceId: string,
    host: string,
    identity: CommitIdentity | null,
    revision: string,
  ): Promise<void> {
    this.computer(deviceId);
    if (!listsChange(this.options.work.version(deviceId)?.changes, FORGE_COMMIT_IDENTITY))
      throw new Error(`${this.who(deviceId)} needs an update before it can set a commit identity.`);
    await this.options.work.ask(deviceId, "inf:sign-ins:commit-identity", [
      host,
      identity,
      revision,
    ]);
    await this.refresh(deviceId);
  }

  /** Signs that computer out where a project lives; its sign-in there is deleted. */
  async signOutForge(deviceId: string, host: string): Promise<{ ok: true }> {
    this.computer(deviceId);
    const forges = this.said.get(deviceId)?.signIns?.forges;
    if (forges && !forges.signIns.some((signIn) => signIn.host === host))
      throw new Error(
        `${this.who(deviceId)} has no sign-in to ${host}. Signed in: ${forges.signIns.map((signIn) => signIn.host).join(", ") || "none"}.`,
      );
    try {
      await this.options.work.ask(deviceId, "inf:sign-ins:forge-out", [{ host }]);
    } catch (error) {
      throw reachable(error, this.who(deviceId));
    }
    // Its rows come back whole before this resolves, so a trail reads them.
    await this.refresh(deviceId);
    return { ok: true };
  }

  /** The work computer that owns a tracked sign-in flow, or null when none is tracked. */
  deviceIdFor(signInId: string): string | null {
    return this.running.get(signInId)?.deviceId ?? null;
  }

  /**
   * What the captain typed or chose for one prompt, sent to that computer
   * once. Nothing here keeps it, and it never rides an event.
   */
  async answer(signInId: string, promptId: string, value: string | null): Promise<{ ok: true }> {
    const running = this.running.get(signInId);
    if (running?.phase !== "running") throw new Error("That sign-in is no longer running.");
    if (running.prompt?.promptId !== promptId)
      throw new Error("That sign-in is no longer waiting for an answer.");
    const { prompt: _prompt, ...answered } = running;
    this.running.set(signInId, answered);
    this.push();
    try {
      await this.options.work.ask(running.deviceId, "inf:sign-ins:answer", [
        { signInId, promptId, value },
      ]);
    } catch (error) {
      // A refused send can be answered again, but never restore a prompt over
      // a newer step or an end that arrived while the order was on its way.
      if (this.running.get(signInId) === answered) {
        this.running.set(signInId, running);
        this.push();
      }
      throw reachable(error, this.who(running.deviceId));
    }
    return { ok: true };
  }

  /** Stops a sign-in wherever it waits; its end arrives as a step. */
  async cancel(signInId: string): Promise<{ ok: true }> {
    const running = this.running.get(signInId);
    if (!running) return { ok: true };
    if (running.phase === "ended") {
      this.running.delete(signInId);
      this.push();
      return { ok: true };
    }
    // A saved reset's use may be spending the reset there: it stays until that computer says how it ended.
    if (!this.uses.has(signInId)) this.end(signInId, { kind: "ended", outcome: "cancelled" });
    try {
      await this.options.work.ask(running.deviceId, "inf:sign-ins:cancel", [{ signInId }]);
    } catch {
      // The computer stops old work when contact is lost or welcomed again.
    }
    return { ok: true };
  }

  /**
   * Signs that computer out of one of its own accounts. The feed says so,
   * and for Claude what became of that computer's own Claude login, as the
   * computer answered.
   */
  async signOut(deviceId: string, accountId: string): Promise<{ ok: true }> {
    this.computer(deviceId);
    const providerId = this.said
      .get(deviceId)
      ?.signIns?.accounts.find((account) => account.id === accountId)?.providerId;
    let answer: unknown;
    try {
      answer = await this.options.work.ask(deviceId, "inf:sign-ins:remove", [{ accountId }]);
    } catch (error) {
      throw reachable(error, this.who(deviceId));
    }
    await this.refresh(deviceId);
    const parsed = signInOrders["inf:sign-ins:remove"].response.safeParse(answer);
    const login = parsed.success ? parsed.data.login : undefined;
    if (providerId)
      this.options.broadcastEvent({
        type: "device_signed_out",
        deviceId,
        who: this.who(deviceId),
        provider: catalogEntry(providerId)?.name ?? providerId,
        ...(login ? { login } : {}),
      });
    return { ok: true };
  }

  /** `inf:work:sign-in`: one step of a sign-in that computer runs for this home. */
  step(deviceId: string, request: { signInId: string; step: SignInStep }): { ok: true } {
    const running = this.running.get(request.signInId);
    if (!running || running.deviceId !== deviceId)
      throw new Error("No sign-in of this home runs on that computer.");
    if (request.step.kind === "ended") this.end(request.signInId, request.step);
    else if (running.phase === "running") {
      const step = request.step;
      const next =
        step.kind === "prompt"
          ? { ...running, prompt: step.prompt }
          : {
              ...running,
              notice: step.notice,
              ...(step.notice.url ? { link: step.notice.url } : {}),
            };
      this.running.set(request.signInId, next);
      this.tell(request.signInId, next, step);
    }
    return { ok: true };
  }

  /** `inf:work:sign-ins`: that computer's sign-ins, whole, after a change. */
  changed(deviceId: string, signIns: ComputerSignIns): { ok: true } {
    this.computer(deviceId);
    this.said.set(deviceId, { signIns, asOf: this.now() });
    this.push();
    this.options.emit("inf:models:changed", { ok: true });
    this.options.changed?.(deviceId);
    this.reported(deviceId);
    return { ok: true };
  }

  dispose(): void {
    this.unsubscribe();
    for (const [id, running] of this.running)
      if (running.phase === "running") this.end(id, { kind: "ended", outcome: "cancelled" });
    this.running.clear();
  }

  /** What a computer said, its lists narrowed behind this Mac's rules. */
  private narrowed(signIns: ComputerSignIns | null): ComputerSignIns | null {
    if (this.projection?.has(signIns)) return this.projection.get(signIns) ?? null;
    const narrowed = narrowServedThere(
      oneAntigravityRow(
        withoutComingSoon(this.options.laid ? this.options.laid(signIns) : signIns),
      ),
      this.options.protectedIds,
    );
    this.projection?.set(signIns, narrowed);
    return narrowed;
  }

  private contact(contact: WorkDeviceContact): void {
    // A computer that restarted holds nothing the home sent before; it is sent again once its sign-ins are read.
    this.customSent.delete(contact.deviceId);
    // Quick redial can keep the computer in reach without running its dropped
    // cleanup. End the old view here and cancel its work through the new link.
    for (const [signInId, running] of [...this.running]) {
      if (running.deviceId !== contact.deviceId) continue;
      if (running.phase === "running")
        this.end(signInId, {
          kind: "ended",
          outcome: "failed",
          // A saved reset's use there may have spent the reset: its outcome is unknown, and trying again asks about the same one.
          error: this.uses.has(signInId)
            ? m.accountsSavedResetUnclear({ account: this.accountWordsOf(running) })
            : contact.contact === "gone"
              ? `${this.who(contact.deviceId)} went out of reach, so the sign-in stopped.`
              : `${this.who(contact.deviceId)} reconnected, so the earlier sign-in stopped. Try signing in again.`,
        });
      if (contact.contact === "in-reach")
        void this.options.work
          .ask(contact.deviceId, "inf:sign-ins:cancel", [{ signInId }])
          .catch(() => {});
    }
    if (contact.contact === "in-reach" && this.said.has(contact.deviceId))
      void this.ask(contact.deviceId);
    this.push();
  }

  private ask(deviceId: string): Promise<boolean> {
    let pending = this.reading.get(deviceId);
    if (pending) return pending;
    pending = this.options.work
      .ask(deviceId, "inf:sign-ins:list", [])
      .then(
        (answer) => {
          const parsed = computerSignInsSchema.safeParse(answer);
          this.said.set(
            deviceId,
            parsed.success
              ? { signIns: parsed.data, asOf: this.now() }
              : { ...this.said.get(deviceId), signIns: null, unanswered: true },
          );
          if (parsed.success) {
            this.options.emit("inf:models:changed", { ok: true });
            this.options.changed?.(deviceId);
            this.reported(deviceId);
          } else {
            this.options.unanswered?.(deviceId);
          }
          return parsed.success;
        },
        (error: unknown) => {
          // Out of reach is a state, not an answer; anything else is a refusal.
          if (!(error instanceof DeviceOutOfReachError)) {
            this.said.set(deviceId, { signIns: null, unanswered: true });
            this.options.unanswered?.(deviceId);
          }
          return false;
        },
      )
      .finally(() => {
        this.reading.delete(deviceId);
        this.push();
      });
    this.reading.set(deviceId, pending);
    return pending;
  }

  private begin(flow: Running): void {
    // A saved reset's use keeps its own place beside a sign-in: Codex may be
    // spending the reset, so no sign-in cancels it, and it cancels none.
    // A use replaces only its own account's ended one.
    const use = this.uses.has(flow.signInId);
    for (const [id, previous] of this.running) {
      if (previous.deviceId !== flow.deviceId || previous.target !== flow.target) continue;
      if (
        use
          ? previous.accountId === flow.accountId && previous.phase === "ended"
          : !this.uses.has(id)
      )
        void this.cancel(id);
    }
    this.running.set(flow.signInId, flow);
    this.push();
  }

  private end(signInId: string, step: Extract<SignInStep, { kind: "ended" }>): void {
    const running = this.running.get(signInId);
    if (!running || running.phase === "ended") return;
    const { prompt: _prompt, ...identity } = running;
    if (step.outcome === "signed-in" || step.outcome === "cancelled") this.running.delete(signInId);
    else this.running.set(signInId, { ...identity, phase: "ended", ended: step });
    this.tell(signInId, running, step, this.askUseOn.delete(signInId));
    const use = this.uses.get(signInId);
    const turned = this.switching.get(signInId);
    this.uses.delete(signInId);
    this.switching.delete(signInId);
    use?.(step);
    turned?.(step);
    if (running.accountId && !use && !turned) {
      if (step.outcome !== "signed-in")
        this.options.accountSignInEnded?.(running.deviceId, running.accountId);
      else {
        const waiting = this.endedBeforeReport.get(running.deviceId) ?? new Set<string>();
        this.endedBeforeReport.set(running.deviceId, waiting.add(running.accountId));
      }
    }
    // A saved reset used, or the switch turned on, there signed nothing new in; each says what it came to.
    if (step.outcome === "signed-in" && !use && !turned)
      this.options.broadcastEvent({
        type: "device_signed_in",
        deviceId: running.deviceId,
        who: this.who(running.deviceId),
        provider: running.name ?? catalogEntry(running.providerId)?.name ?? running.providerId,
      });
  }

  private reported(deviceId: string): void {
    const ended = this.endedBeforeReport.get(deviceId);
    if (!ended) return;
    this.endedBeforeReport.delete(deviceId);
    for (const accountId of ended) this.options.accountSignInEnded?.(deviceId, accountId);
  }

  private tell(signInId: string, running: Running, step: SignInStep, askUseOn = false): void {
    const event: DeviceSignInEvent = {
      signInId,
      deviceId: running.deviceId,
      providerId: running.providerId,
      ...(running.accountId ? { accountId: running.accountId } : {}),
      ...(askUseOn && step.kind === "ended" && step.outcome === "signed-in" && step.accountId
        ? { askUseOn: true }
        : {}),
      step,
    };
    this.options.emit("inf:devices:sign-in", event);
  }

  private reachSaid = "";
  private setupStatus = new Map<
    string,
    Pick<DeviceView, "controlling" | "workSetup" | "heldOnLocalNetwork">
  >();

  /** Push sign-in setup status when it moves, ignoring unrelated Devices row changes. */
  reachChanged(devices: DeviceView[]): void {
    const reach = JSON.stringify(
      devices
        .filter((device) => deviceRunsWork(device.kind))
        .map((device) => [
          device.id,
          device.name,
          device.user,
          device.onThisMac,
          // The reach its view says, the first minute after start included.
          this.options.reachOf?.(device.id) ?? reachFrom(device),
          device.updating,
          device.restarting,
          device.controlling,
          device.workSetup,
          device.heldOnLocalNetwork,
        ]),
    );
    if (reach === this.reachSaid) return;
    this.reachSaid = reach;
    this.setupStatus = new Map(
      devices
        .filter((device) => deviceRunsWork(device.kind))
        .map((device) => {
          const { id, controlling, workSetup, heldOnLocalNetwork } = device;
          return [
            id,
            {
              ...(controlling !== undefined ? { controlling } : {}),
              ...(workSetup ? { workSetup } : {}),
              ...(heldOnLocalNetwork ? { heldOnLocalNetwork } : {}),
            },
          ];
        }),
    );
    this.push();
  }

  private push(): void {
    this.projection?.clear();
    this.options.emit("inf:devices:sign-ins", this.view());
  }

  private computers(): DeviceView[] {
    return this.options.devices().filter((device) => deviceRunsWork(device.kind));
  }

  private computer(deviceId: string): DeviceView {
    const device = this.computers().find((candidate) => candidate.id === deviceId);
    if (!device)
      throw new Error("No computer that runs work has that id. Look in Settings → Devices.");
    return device;
  }

  /** How words name a computer that runs work (`signInPlace`); undefined for no such computer. */
  placeOf(deviceId: string): ReturnType<typeof signInPlace> | undefined {
    const device = this.computers().find((candidate) => candidate.id === deviceId);
    return device ? signInPlace({ ...device, onThisMac: device.onThisMac === true }) : undefined;
  }

  private who(deviceId: string): string {
    const device = this.computers().find((candidate) => candidate.id === deviceId);
    return device
      ? signInPlace({ ...device, onThisMac: device.onThisMac === true }).who
      : "That computer";
  }
}

/** A refusal in the words the window shows: out of reach says so, anything else is the computer's own. */
function reachable(error: unknown, who: string): Error {
  if (error instanceof DeviceOutOfReachError)
    return new Error(`${who} is out of reach, so nothing was sent.`);
  return error instanceof Error ? error : new Error(String(error));
}

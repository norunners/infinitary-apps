import { randomUUID } from "node:crypto";
import type { AuditEvent } from "@shared/auditEvents";
import { HERE } from "@shared/deviceNames";
import * as m from "@shared/i18n/messages.generated";
import type { InvokeRequest, InvokeResponse } from "@shared/ipc";
import { type BrowserRuleValues, browserRuleValues, NO_POLICY } from "@shared/managedPolicy";
import type {
  ComputerSignIns,
  OfferedSignIn,
  SavedSignIn,
  SavedSignInsView,
  TaskBrowserAskAnswer,
  TaskBrowserCommandResult,
  TaskBrowserFact,
  TaskBrowserHandle,
  TaskBrowserInput,
  TaskBrowserInputResult,
  TaskBrowserPlaces,
  TaskBrowserRequest,
  TaskBrowserReturn,
  TaskBrowserSize,
} from "@shared/taskBrowser";
import {
  type BrowserOrderChannel,
  type BrowserOrderRequest,
  type BrowserOrderResponse,
  browserOrders,
} from "@shared/workBrowsers";
import { askingView } from "../askedFromAView";
import { browserPolicyRefusal, browserPolicyResult } from "../browser/browserPolicy";
import { siteNamed } from "../browser/browserRecord";
import type { BrowserAnswer } from "../browser/crewmateCommands";
import type { PrivateSites } from "../browser/privateSites";
import { offeredSignIn } from "../browser/savedSignInGrants";
import type {
  BrowserFrameSink,
  BrowserReturned,
  BrowserSlotFree,
  CrewmateBrowser,
  PageUnanswered,
  ProjectPage,
  TaskBrowsers,
} from "../browser/taskBrowsers";
import { signInSite } from "../browser/webSignIns";
import { DeviceOutOfReachError } from "../connection/connection";
import { ComputerBehindError, contractChange, listsChange } from "../connection/contractChanges";
import { NotOpenThere, type PlacedBrowserSink } from "./crewMachines";
import type { BrowserRevocation, PlacedLedger } from "./placedLedger";
import type { WorkDevices } from "./workDevices";

/**
 * The captain's side of the browsers of tasks that run on another computer
 * (docs/task-browser.md, "On another computer"). Each such browser runs on
 * its task's computer, owned there by that computer's own `TaskBrowsers`
 * (`src/core/helper/browsers.ts`); this Mac keeps what the captain reads of
 * it and asks that computer for everything he does to it.
 *
 * - Its fact is the one that computer last said, kept until it says
 *   another, and asked for whole each time it comes back into reach; what
 *   the record's Browser line, a card's door, the idle ladder and the view
 *   read is that fact, as for a browser here.
 * - The view's pictures come from there while any view here watches, the
 *   newest one at a time; the room a maximized view gives the page goes
 *   there, and goes back when that view restores or stops watching.
 * - Take control, his input, Return control, Stop browser and Open again,
 *   a request card's pause and the task's close are orders to that
 *   computer, answered there by the same rules a browser here keeps; out
 *   of reach, each is refused in words and nothing is done.
 * - A signed-in site stays that computer's (docs/task-browser.md,
 *   "Signed-in sites"): the captain signs in in its kept profile, his rule
 *   for the site and its entry are kept there, and Settings asks it for its
 *   list, a rule or a Remove. Nothing of a sign-in crosses to this Mac.
 * - What that computer has this Mac do once - a timeline line, the
 *   crewmate's wake on a return - arrives as a work request the
 *   conversations' ledger answers once (`PlacedSessions`).
 */

/** A computer that keeps its own signed-in sites (`kept-sign-ins.md`). */
const BROWSER_POLICY = contractChange("task-browser-policy");
const POLICY_READER = contractChange("managed-policy");
const KEPT_SIGN_INS = contractChange("kept-sign-ins");

/** A computer that puts a page's asks to the captain (`browser-asks.md`). */
const BROWSER_ASKS = contractChange("browser-asks");
/** A page's named places, for the captain's Point at (`card-note-places.md`). */
const CARD_NOTE_PLACES = contractChange("card-note-places");
/** A page's saved start there, which lives through its crewmate's turn (`page-start.md`). */
const PAGE_START = contractChange("page-start");
/** An address the captain typed in the view's address field (`browser-typed-address.md`). */
const TYPED_ADDRESS = contractChange("browser-typed-address");
/** The captain's Open over http there (`browser-open-over-http.md`). */
const OVER_HTTP = contractChange("browser-open-over-http");

export type PlacedBrowsersOptions = {
  devices: Pick<WorkDevices, "ask" | "onWorkDevice" | "version">;
  homeDisabled?: () => boolean;
  taskDisabled?: (taskId: string) => boolean;
  computerDisabled?: (deviceId: string) => boolean | undefined;
  browserPolicyReported?: ((deviceId: string) => boolean) | undefined;
  legacyGrant?:
    | ((
        task: string,
      ) => Pick<
        PlacedLedger,
        "browserRevocation" | "keepBrowserRevocation" | "browserlessGrant" | "keepBrowserlessGrant"
      >)
    | undefined;
  cancelSavedHandoffs?: (task: string, stillHeld?: TaskBrowserHandle) => void;
  browserCapability?: (deviceId: string) => boolean | undefined;
  /** The computer a task runs on, by its record; null or absent for this Mac. */
  deviceOf: (taskId: string) => string | null | undefined;
  onTaskPlacementChange?: (check: (taskId?: string) => void) => () => void;
  activeTasks?: () => readonly string[];
  /** A computer's name, as the captain reads it. */
  nameOf: (deviceId: string) => string;
  /** Every computer that runs work for this Mac, by id, for Settings' list of signed-in sites. */
  computers?: () => readonly string[];
  /** The captain's private sites list, lent whole to a browser there as it opens a page. */
  privateSites?: Pick<PrivateSites, "list">;
  /** Whether this Mac's administrator turned off the built-in engine, which a browser there also follows. */
  installedOnly?: () => boolean;
  /** This Mac's administrator's browser keys, which a browser there also follows. */
  browserRules?: () => BrowserRuleValues;
  /** One line on the task's own timeline. */
  note: (taskId: string, text: string) => void;
  /** A task's browser changed for the captain: its record and view read it again. */
  onChange: (taskId: string) => void;
  /** The captain returned a task's browser there: its crewmate's one wake. */
  onReturned: (taskId: string, returned: BrowserReturned) => void;
  /** Nothing answers at a task's page there: its crewmate's one wake for that outage. */
  onUnanswered?: (taskId: string, unanswered: PageUnanswered) => void;
  /** Room came free there while a task waited for it: its crewmate's one wake for that. */
  onSlotFree?: (taskId: string, free: BrowserSlotFree) => void;
  /** An audit event a task's browser or session there heard, for this Mac's own managed setup (docs/audit-stream.md). */
  onAudit?: (crossed: AuditCrossed) => void;
  now?: () => number;
  log?: (line: string) => void;
};

/** An audit event from a computer that runs work, and the address it already sent it to. */
export type AuditCrossed = {
  event: AuditEvent;
  computer: { name: string; account: string };
  sentTo: string | undefined;
};

/** One task's browser there, as this Mac last heard it. */
type Heard = { deviceId: string; fact: TaskBrowserFact; unstarted?: true };

export class PlacedBrowsers implements PlacedBrowserSink {
  private readonly facts = new Map<string, Heard>();
  private readonly watchers = new Map<string, Set<BrowserFrameSink>>();
  private readonly policyOrders = new Map<string, Promise<void>>();
  /** Tasks whose crewmate's turn that computer was last told runs. */
  private readonly turning = new Set<string>();
  private readonly connected = new Map<string, object>();
  private readonly acknowledged = new Map<string, boolean>();
  private readonly readingLegacy = new Set<string>();
  private readonly policyWaiters = new Map<string, Set<(error?: Error) => void>>();
  private readonly placementWaiters = new Map<string, Set<() => void>>();
  private readonly revoked = new Map<string, BrowserRevocation>();
  private readonly policyRetries = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly stopContact: () => void;
  private readonly stopPlacement?: () => void;
  private readonly safeLegacyTasks = new Map<string, string>();
  private readonly pendingLegacyTasks = new Map<string, string>();
  private readonly legacyHandoffs = new Map<
    string,
    { deviceId: string; returned: BrowserReturned }
  >();
  /** The room a maximized view gives each task's page, with the view that asked. */
  private readonly sizes = new Map<string, { sink: BrowserFrameSink; size: TaskBrowserSize }>();
  private readonly log: (line: string) => void;

  constructor(private readonly options: PlacedBrowsersOptions) {
    this.log = options.log ?? ((line) => console.warn(`[placed-browsers] ${line}`));
    this.stopPlacement = options.onTaskPlacementChange?.((task) => this.taskPlacementChanged(task));
    this.stopContact = options.devices.onWorkDevice(({ deviceId, contact }) => {
      if (contact === "in-reach") {
        this.connected.set(deviceId, {});
        this.acknowledged.delete(deviceId);
        if (!this.supportsPolicy(deviceId)) this.readingLegacy.add(deviceId);
        void this.reached(deviceId);
      } else {
        this.connected.delete(deviceId);
        this.acknowledged.delete(deviceId);
        this.policyOrders.delete(deviceId);
        this.readingLegacy.delete(deviceId);
        this.cancelPolicyRetry(deviceId);
        this.settlePolicyWaiters(deviceId, new DeviceOutOfReachError());
      }
    });
  }

  policyChanged(deviceId?: string): void {
    for (const device of deviceId === undefined ? (this.options.computers?.() ?? []) : [deviceId]) {
      if (!this.connected.has(device)) continue;
      this.lendCurrentSites(device);
      if (this.supportsPolicy(device)) {
        if (deviceId === undefined) void this.syncPolicy(device).catch(() => undefined);
      } else {
        this.settlePolicyWaiters(device);
        if (!this.readingLegacy.has(device)) void this.syncPolicy(device).catch(() => undefined);
      }
    }
    for (const [task, heard] of this.facts) {
      if (deviceId !== undefined && heard.deviceId !== deviceId) continue;
      this.options.onChange(task);
    }
  }

  private workerPolicyUnknown(deviceId: string): boolean {
    return (
      listsChange(this.options.devices.version(deviceId)?.changes, POLICY_READER) &&
      !(
        this.options.browserPolicyReported?.(deviceId) ??
        this.options.computerDisabled?.(deviceId) !== undefined
      )
    );
  }

  private disabledOn(deviceId: string): boolean {
    return (
      this.options.homeDisabled?.() === true || this.options.computerDisabled?.(deviceId) === true
    );
  }

  disabledFor(task: string): boolean {
    const deviceId = this.options.deviceOf(task);
    return deviceId ? this.disabledOn(deviceId) : this.options.taskDisabled?.(task) === true;
  }

  async beforeWork(
    deviceId: string,
    taskId?: string,
    freshWithoutBrowser?: boolean,
    browserOpen?: boolean,
  ): Promise<void> {
    const stillPlaced = () => {
      if (taskId && this.options.deviceOf(taskId) !== deviceId) throw new NotOpenThere(taskId);
    };
    stillPlaced();
    if (this.options.browserCapability?.(deviceId) === false) {
      if (taskId) this.settleWithoutEngine(deviceId, taskId);
      return;
    }
    if (this.supportsPolicy(deviceId)) {
      for (;;) {
        stillPlaced();
        const pending = this.policyOrders.get(deviceId);
        if (!pending && this.acknowledged.get(deviceId) === this.homeRestriction()) return;
        try {
          await this.awaitPolicy(
            deviceId,
            taskId,
            pending ?? (this.policyRetries.has(deviceId) ? undefined : this.syncPolicy(deviceId)),
          );
        } catch (error) {
          if (error instanceof NotOpenThere) throw error;
          stillPlaced();
          if (!this.connected.has(deviceId)) throw new DeviceOutOfReachError();
          if (!this.policyOrders.has(deviceId) && this.policyRetries.has(deviceId))
            await this.awaitPolicy(deviceId, taskId);
        }
      }
    }
    const safe = () =>
      freshWithoutBrowser || (!browserOpen && taskId && this.browserlessOn(taskId) === deviceId);
    while (freshWithoutBrowser || !this.disabledOn(deviceId)) {
      stillPlaced();
      const pending = this.policyOrders.get(deviceId);
      // A legacy close already sent can delete the key even after the restriction lifts.
      if (pending)
        await this.awaitPolicy(
          deviceId,
          taskId,
          pending.catch(() => undefined),
        );
      else if (taskId && this.unconfirmedRevocation(deviceId, taskId)) {
        if (!this.connected.has(deviceId)) throw new DeviceOutOfReachError();
        if (this.policyRetries.has(deviceId)) await this.awaitPolicy(deviceId, taskId);
        else
          await this.awaitPolicy(
            deviceId,
            taskId,
            this.syncPolicy(deviceId, taskId).catch(() => undefined),
          );
      } else if (safe() || !this.workerPolicyUnknown(deviceId)) break;
      else {
        if (!this.connected.has(deviceId)) throw new DeviceOutOfReachError();
        await this.awaitPolicy(deviceId, taskId);
      }
    }
    stillPlaced();
    if (this.disabledOn(deviceId) && !safe())
      throw new ComputerBehindError(browserPolicyRefusal().text, deviceId, BROWSER_POLICY, () =>
        this.disabledOn(deviceId),
      );
  }

  openingBrowser(taskId: string): void {
    this.keepBrowserless(taskId);
  }

  private browserlessOn(taskId: string): string | undefined {
    return (
      this.options.legacyGrant?.(taskId).browserlessGrant() ?? this.safeLegacyTasks.get(taskId)
    );
  }

  private keepBrowserless(taskId: string, deviceId?: string): void {
    this.options.legacyGrant?.(taskId).keepBrowserlessGrant(deviceId);
    if (deviceId) this.safeLegacyTasks.set(taskId, deviceId);
    else this.safeLegacyTasks.delete(taskId);
  }

  private homeRestriction(): boolean {
    return this.options.homeDisabled?.() === true;
  }

  private taskPlacementChanged(taskId?: string): void {
    if (taskId === undefined) {
      for (const task of this.placementWaiters.keys()) this.taskPlacementChanged(task);
      return;
    }
    for (const check of this.placementWaiters.get(taskId) ?? []) check();
  }

  private awaitPolicy(deviceId: string, taskId?: string, pending?: Promise<void>): Promise<void> {
    return new Promise((resolve, reject) => {
      const waiters = this.policyWaiters.get(deviceId) ?? new Set();
      const placements = taskId ? (this.placementWaiters.get(taskId) ?? new Set()) : undefined;
      let finished = false;
      const finish = (error?: { cause: unknown }) => {
        if (finished) return;
        finished = true;
        waiters.delete(settle);
        if (!waiters.size && this.policyWaiters.get(deviceId) === waiters)
          this.policyWaiters.delete(deviceId);
        placements?.delete(check);
        if (taskId && !placements?.size) this.placementWaiters.delete(taskId);
        if (error) reject(error.cause);
        else resolve();
      };
      const settle = (error?: Error) => {
        if (error || !pending) finish(error && { cause: error });
      };
      const check = () => {
        if (taskId && this.options.deviceOf(taskId) !== deviceId)
          finish({ cause: new NotOpenThere(taskId) });
      };
      waiters.add(settle);
      this.policyWaiters.set(deviceId, waiters);
      if (taskId && placements) {
        placements.add(check);
        this.placementWaiters.set(taskId, placements);
      }
      void pending?.then(
        () => finish(),
        (cause: unknown) => finish({ cause }),
      );
      check();
    });
  }

  private settlePolicyWaiters(deviceId: string, error?: Error): void {
    const waiters = this.policyWaiters.get(deviceId);
    for (const settle of waiters ?? []) settle(error);
  }

  legacyRefreshRequired(deviceId: string, taskId: string): string | undefined {
    const pending = this.revokedOn(taskId);
    return pending?.device === deviceId &&
      (!this.disabledOn(deviceId) || this.options.browserCapability?.(deviceId) === false)
      ? pending.token
      : undefined;
  }

  legacyRefreshed(deviceId: string, taskId: string, token: string): void {
    if (
      this.options.deviceOf(taskId) !== deviceId ||
      this.revocationToken(deviceId, taskId) !== token ||
      (this.browserlessOn(taskId) !== deviceId &&
        this.legacyRefreshRequired(deviceId, taskId) !== token) ||
      this.unconfirmedRevocation(deviceId, taskId)
    )
      return;
    this.options.legacyGrant?.(taskId).keepBrowserRevocation(undefined);
    this.revoked.delete(taskId);
  }

  private unconfirmedRevocation(deviceId: string, taskId: string): BrowserRevocation | undefined {
    const revoked = this.revokedOn(taskId);
    return revoked?.device === deviceId && revoked.pageUnknown ? revoked : undefined;
  }

  private revokedOn(task: string): BrowserRevocation | undefined {
    return this.options.legacyGrant?.(task).browserRevocation() ?? this.revoked.get(task);
  }

  private cancelPolicyRetry(deviceId: string): void {
    clearTimeout(this.policyRetries.get(deviceId));
    this.policyRetries.delete(deviceId);
  }

  private policySendFailed(deviceId: string, error: unknown): void {
    // i18n-exempt: a host diagnostic, not shown in the app.
    this.log(`could not send the browser policy: ${messageOf(error)}`);
    if (!this.connected.has(deviceId) || this.policyRetries.has(deviceId)) return;
    const retry = setTimeout(() => {
      this.policyRetries.delete(deviceId);
      void this.syncPolicy(deviceId).catch(() => undefined);
    }, 1_000);
    retry.unref();
    this.policyRetries.set(deviceId, retry);
  }

  private syncPolicy(deviceId: string, lateTask?: string): Promise<void> {
    const prior = this.policyOrders.get(deviceId) ?? Promise.resolve();
    const contact = this.connected.get(deviceId);
    const disabled = this.homeRestriction();
    const sent = prior
      .catch(() => undefined)
      .then(async () => {
        if (this.connected.get(deviceId) !== contact) throw new DeviceOutOfReachError();
        try {
          await this.sendPolicy(deviceId, disabled, lateTask);
          if (this.connected.get(deviceId) !== contact) throw new DeviceOutOfReachError();
          if (this.policyOrders.get(deviceId) !== sent) return;
          this.acknowledged.set(deviceId, disabled);
          this.cancelPolicyRetry(deviceId);
          this.settlePolicyWaiters(deviceId);
        } catch (error) {
          if (this.connected.get(deviceId) === contact && this.policyOrders.get(deviceId) === sent)
            this.policySendFailed(deviceId, error);
          throw error;
        }
      })
      .finally(() => {
        if (this.policyOrders.get(deviceId) === sent) this.policyOrders.delete(deviceId);
      });
    this.acknowledged.delete(deviceId);
    this.policyOrders.set(deviceId, sent);
    return sent;
  }

  dispose(): void {
    this.stopContact();
    this.stopPlacement?.();
    this.connected.clear();
    this.policyOrders.clear();
    this.acknowledged.clear();
    for (const deviceId of this.policyWaiters.keys())
      this.settlePolicyWaiters(deviceId, new DeviceOutOfReachError());
    for (const deviceId of this.policyRetries.keys()) this.cancelPolicyRetry(deviceId);
  }

  private supportsPolicy(deviceId: string): boolean {
    return listsChange(this.options.devices.version(deviceId)?.changes, BROWSER_POLICY);
  }

  revocationToken(deviceId: string, task: string): string | undefined {
    const close = this.revokedOn(task);
    return close?.device === deviceId ? close.token : undefined;
  }

  /** An open already in flight can issue a legacy key after the policy changed. */
  async afterOpen(
    deviceId: string,
    task: string,
    freshWithoutBrowser?: boolean,
    beforeOpen?: string,
  ): Promise<false | string | undefined> {
    if (this.options.deviceOf(task) !== deviceId || this.supportsPolicy(deviceId)) return;
    if (freshWithoutBrowser) {
      // The worker can grant before it finishes opening. If close crossed this
      // open, a fresh reply alone cannot tell which operation owned the last key.
      if (this.revocationToken(deviceId, task) !== beforeOpen) return false;
      this.keepBrowserless(task, deviceId);
    }
    if (
      this.disabledOn(deviceId) &&
      this.options.browserCapability?.(deviceId) !== false &&
      (this.browserlessOn(task) !== deviceId || this.facts.get(task)?.fact.state === "open")
    )
      await this.syncPolicy(deviceId, task).catch(() => undefined);
    if (freshWithoutBrowser)
      return this.revocationToken(deviceId, task) === beforeOpen ? beforeOpen : false;
  }

  private async revokeLegacyTask(deviceId: string, task: string): Promise<void> {
    const fact = this.facts.get(task)?.fact;
    if (fact?.state === "open" && !fact.own && fact.control && fact.session && fact.generation) {
      this.legacyHandoffs.set(task, {
        deviceId,
        returned: {
          site: fact.site,
          cancelled: { session: fact.session, generation: fact.generation },
          once: `${fact.session}:${task}:${fact.generation}:disableBrowser`,
        },
      });
    }
    // Legacy keys grant the whole channel. Browser close revokes the key without
    // closing the conversation or running the task's stops.
    const revoked = { device: deviceId, token: randomUUID(), pageUnknown: true as const };
    this.keepRevocation(task, revoked);
    this.keepBrowserless(task);
    browserOrders["inf:task-browser:close"].response.parse(
      await this.options.devices.ask(deviceId, "inf:task-browser:close", [{ task }]),
    );
    this.reconciledLegacyPage(task, revoked);
    // A page the captain opened can outlive a normal task close.
    browserOrders["inf:task-browser:stop"].response.parse(
      await this.options.devices.ask(deviceId, "inf:task-browser:stop", [{ task }]),
    );
    if (fact?.state === "open" && this.facts.get(task)?.fact === fact)
      this.heard(deviceId, task, null);
    this.pendingLegacyTasks.delete(task);
  }

  private keepRevocation(task: string, revocation: BrowserRevocation): void {
    this.options.legacyGrant?.(task).keepBrowserRevocation(revocation);
    this.revoked.set(task, revocation);
  }

  private reconciledLegacyPage(
    task: string,
    revocation: BrowserRevocation,
    fact?: TaskBrowserFact,
  ): void {
    if (this.revokedOn(task)?.token !== revocation.token) return;
    const stillHeld =
      fact?.state === "open" && fact.control && fact.session && fact.generation
        ? { session: fact.session, generation: fact.generation }
        : undefined;
    const handoff = this.legacyHandoffs.get(task);
    if (handoff?.deviceId === revocation.device) {
      this.legacyHandoffs.delete(task);
      const ended = handoff.returned.cancelled;
      if (ended?.session !== stillHeld?.session || ended?.generation !== stillHeld?.generation)
        this.options.onReturned(task, handoff.returned);
    }
    this.options.cancelSavedHandoffs?.(task, stillHeld);
    this.keepRevocation(task, { device: revocation.device, token: revocation.token });
  }

  private async readBrowserFacts(device: string) {
    return browserOrders["inf:task-browser:facts"].response.parse(
      await this.options.devices.ask(device, "inf:task-browser:facts", []),
    ).facts;
  }

  private settleWithoutEngine(deviceId: string, task: string): void {
    if (this.facts.get(task)?.deviceId === deviceId) this.heard(deviceId, task, null);
    const revoked = this.unconfirmedRevocation(deviceId, task);
    if (!revoked) return;
    this.reconciledLegacyPage(task, revoked);
    this.pendingLegacyTasks.delete(task);
  }

  private async reconcileLegacyPages(deviceId: string, tasks: Set<string>): Promise<void> {
    const pages = [...tasks].flatMap((task) => {
      const revoked = this.unconfirmedRevocation(deviceId, task);
      return this.options.deviceOf(task) === deviceId && revoked ? [{ task, revoked }] : [];
    });
    if (!pages.length) return;
    const contact = this.connected.get(deviceId);
    const facts = new Map(
      (await this.readBrowserFacts(deviceId)).map(({ task, fact }) => [task, fact]),
    );
    if (this.connected.get(deviceId) !== contact) throw new DeviceOutOfReachError();
    for (const { task, revoked } of pages) {
      if (this.options.deviceOf(task) !== deviceId) continue;
      this.reconciledLegacyPage(task, revoked, facts.get(task));
      this.pendingLegacyTasks.delete(task);
    }
  }

  private async sendPolicy(deviceId: string, disabled: boolean, lateTask?: string): Promise<void> {
    const modern = this.supportsPolicy(deviceId);
    if (modern) {
      browserOrders["inf:task-browser:policy"].response.parse(
        await this.options.devices.ask(deviceId, "inf:task-browser:policy", [{ disabled }]),
      );
    }
    if (lateTask) this.pendingLegacyTasks.set(lateTask, deviceId);
    const tasks = new Set([...(this.options.activeTasks?.() ?? []), ...this.facts.keys()]);
    for (const [task, device] of this.pendingLegacyTasks) if (device === deviceId) tasks.add(task);
    if (this.options.browserCapability?.(deviceId) === false) {
      for (const task of tasks)
        if (this.options.deviceOf(task) === deviceId) this.settleWithoutEngine(deviceId, task);
      return;
    }
    if (modern || !this.disabledOn(deviceId)) return this.reconcileLegacyPages(deviceId, tasks);
    const results = await Promise.allSettled(
      [...tasks]
        .filter(
          (task) =>
            this.options.deviceOf(task) === deviceId &&
            (this.browserlessOn(task) !== deviceId || this.facts.get(task)?.fact.state === "open"),
        )
        .map((task) => this.revokeLegacyTask(deviceId, task)),
    );
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
  }

  /** Whether a task runs on another computer, so its browser is there. */
  holds(taskId: string): boolean {
    return Boolean(this.options.deviceOf(taskId));
  }

  /** A retired copy's lending: that computer keeps its own sign-ins, so this Mac lends none. */
  automaticSignIn(): InvokeResponse<"inf:work:browser-sign-in">["signIn"] {
    return undefined;
  }

  privateSiteList(taskId: string): string[] {
    const device = this.options.deviceOf(taskId);
    return this.disabledFor(taskId) || (device && this.workerPolicyUnknown(device))
      ? []
      : (this.options.privateSites?.list() ?? []);
  }

  installedOnly(): boolean {
    return this.options.installedOnly?.() === true;
  }

  browserRules(): BrowserRuleValues {
    return this.options.browserRules?.() ?? browserRuleValues(NO_POLICY);
  }

  heardFact(deviceId: string, task: string, fact: TaskBrowserFact | null, unstarted?: true): void {
    this.heard(deviceId, task, fact, unstarted);
  }

  /** Its page is served there with no saved start, as that computer last said. */
  unstarted(taskId: string): boolean {
    return !this.options.taskDisabled?.(taskId) && this.facts.get(taskId)?.unstarted === true;
  }

  heardFrame(task: string, frame: InvokeRequest<"inf:work:browser-frame">[0]["frame"]): void {
    if (this.options.taskDisabled?.(task)) return;
    for (const sink of this.watchers.get(task) ?? []) sink(frame);
  }

  heardEvent(
    deviceId: string,
    task: string,
    event: InvokeRequest<"inf:work:browser-event">[0]["event"],
  ): void {
    switch (event.kind) {
      case "note":
        this.options.note(task, event.text);
        return;
      case "returned":
        this.options.onReturned(task, {
          site: event.site,
          ...(event.cancelled ? { cancelled: event.cancelled } : {}),
          ...(event.after ? { after: event.after } : {}),
          ...(event.saved ? { saved: true as const } : {}),
          ...(event.kept ? { kept: event.kept } : {}),
          once: event.once,
        });
        return;
      case "unanswered":
        this.options.onUnanswered?.(task, {
          site: event.site,
          url: event.url,
          once: event.once,
          ...(event.start ? { start: event.start } : {}),
        });
        return;
      case "slot-free":
        // Room there helps only a task that still runs there.
        if (this.options.deviceOf(task) !== deviceId) return;
        this.options.onSlotFree?.(task, { once: event.once });
        return;
      case "sign-in":
        // A retired copy from an older computer: nothing on this Mac keeps one.
        return;
      case "audit":
        // Only a task that runs there: its browser and session are there, and its id is the request's own.
        if (this.options.deviceOf(task) !== deviceId) return;
        this.options.onAudit?.({
          event: { ...event.event, task: { id: task } },
          computer: event.computer,
          sentTo: event.sentTo,
        });
        return;
    }
  }

  /** An open browser there carries that computer's name, so its kept-profile words name where a sign-in stays. */
  fact(taskId: string): TaskBrowserFact | undefined {
    return this.options.taskDisabled?.(taskId) ? undefined : this.lifecycleFact(taskId);
  }

  lifecycleFact(taskId: string): TaskBrowserFact | undefined {
    const heard = this.facts.get(taskId);
    if (heard?.fact.state !== "open") return heard?.fact;
    return { ...heard.fact, computer: this.options.nameOf(heard.deviceId) };
  }

  isOpen(taskId: string): boolean {
    return this.fact(taskId)?.state === "open";
  }

  withCaptain(taskId: string): boolean {
    const fact = this.fact(taskId);
    return fact?.state === "open" && fact.control !== undefined;
  }

  watch(taskId: string, sink: BrowserFrameSink): () => void {
    let sinks = this.watchers.get(taskId);
    if (!sinks) {
      sinks = new Set();
      this.watchers.set(taskId, sinks);
    }
    const first = sinks.size === 0;
    sinks.add(sink);
    if (first) this.tell(taskId, "inf:task-browser:watch", { watching: true });
    let watching = true;
    return () => {
      if (!watching) return;
      watching = false;
      const current = this.watchers.get(taskId);
      current?.delete(sink);
      // A maximized view that goes gives the page back its own size.
      if (this.sizes.get(taskId)?.sink === sink) {
        this.sizes.delete(taskId);
        this.tell(taskId, "inf:task-browser:size", { size: null });
      }
      if (current && current.size > 0) return;
      this.watchers.delete(taskId);
      this.tell(taskId, "inf:task-browser:watch", { watching: false });
    };
  }

  sizeView(taskId: string, sink: BrowserFrameSink, size: TaskBrowserSize | null): void {
    if (!this.watchers.get(taskId)?.has(sink)) return;
    if (size) {
      this.sizes.set(taskId, { sink, size: { width: size.width, height: size.height } });
    } else if (this.sizes.get(taskId)?.sink === sink) {
      this.sizes.delete(taskId);
    } else {
      return;
    }
    this.tell(taskId, "inf:task-browser:size", { size });
  }

  stopByCaptain(taskId: string): Promise<TaskBrowserCommandResult> {
    return this.command(taskId, "inf:task-browser:stop", {});
  }

  reopen(taskId: string): Promise<TaskBrowserCommandResult> {
    return this.command(taskId, "inf:task-browser:reopen", {});
  }

  /** A turn of the task's crewmate began or ended; a computer without saved starts is not told. */
  turn(taskId: string, running: boolean): void {
    const deviceId = this.options.deviceOf(taskId);
    if (!deviceId || !listsChange(this.options.devices.version(deviceId)?.changes, PAGE_START))
      return;
    // An end is always said: one lost, or forgotten by a restart here, must not keep a build running.
    if (running && this.turning.has(taskId)) return;
    if (running) this.turning.add(taskId);
    else this.turning.delete(taskId);
    this.tell(taskId, "inf:task-browser:turn", { running });
  }

  takeControl(taskId: string, handle?: TaskBrowserHandle): Promise<TaskBrowserCommandResult> {
    // The worker can open a kept profile for a request newer than the fact shown here.
    return this.command(
      taskId,
      "inf:task-browser:take",
      {
        ...(handle ? { handle } : {}),
        here: this.captainThere(taskId),
      },
      true,
    );
  }

  /** The captain's input there; its answer carries what the page copied there back (`browser-copy-carried`). */
  async captainInput(taskId: string, input: TaskBrowserInput): Promise<TaskBrowserInputResult> {
    const deviceId = this.options.deviceOf(taskId);
    if (
      input.kind === "open" &&
      !listsChange(
        deviceId ? this.options.devices.version(deviceId)?.changes : undefined,
        TYPED_ADDRESS,
      )
    ) {
      return { ok: false, text: m.cardBrowserAddressUpdate() };
    }
    if (
      input.kind === "http" &&
      !listsChange(
        deviceId ? this.options.devices.version(deviceId)?.changes : undefined,
        OVER_HTTP,
      )
    ) {
      return { ok: false, text: m.cardBrowserHttpUpdate() };
    }
    const answer = (await this.order(
      taskId,
      "inf:task-browser:input",
      {
        input,
        here: this.captainThere(taskId),
      },
      input.kind === "open" || input.kind === "http" || input.kind === "go",
    )) as TaskBrowserInputResult;
    if (!answer.ok) return { ok: false, text: answer.text };
    return {
      ok: true,
      ...(answer.copied !== undefined ? { copied: answer.copied } : {}),
      ...(answer.menu ? { menu: answer.menu } : {}),
    };
  }

  /** What the page there names on screen; a computer not yet updated answers that it cannot say. */
  async places(taskId: string): Promise<TaskBrowserPlaces> {
    const deviceId = this.options.deviceOf(taskId);
    if (
      !deviceId ||
      !listsChange(this.options.devices.version(deviceId)?.changes, CARD_NOTE_PLACES)
    ) {
      return { ok: false };
    }
    return this.order(taskId, "inf:task-browser:places", {});
  }

  /** The captain's answer to what a page there asks; a computer not yet updated never asks. */
  answerAsk(
    taskId: string,
    handle: TaskBrowserHandle,
    id: number,
    answer: TaskBrowserAskAnswer,
  ): Promise<TaskBrowserCommandResult> {
    const deviceId = this.options.deviceOf(taskId);
    if (!deviceId || !listsChange(this.options.devices.version(deviceId)?.changes, BROWSER_ASKS)) {
      return Promise.resolve({ ok: false, text: "The page no longer asks for that." });
    }
    return this.command(taskId, "inf:task-browser:ask", {
      handle,
      id,
      answer,
      here: this.captainThere(taskId),
    });
  }

  /**
   * Whether the window the captain uses now is on the computer the task
   * runs on: a paired view's request names its own computer
   * (docs/task-browser.md, "A site's asks").
   */
  private captainThere(taskId: string): boolean {
    const view = askingView();
    return view !== undefined && view === this.options.deviceOf(taskId);
  }

  /**
   * His Return control. From that computer's kept profile, his rule for the
   * site he signed in to goes with it, and that computer keeps both.
   */
  async returnControl(
    taskId: string,
    handle: TaskBrowserHandle,
    options: TaskBrowserReturn = {},
  ): Promise<TaskBrowserCommandResult> {
    const shown = this.fact(taskId);
    const site =
      options.site ?? (shown?.state === "open" && shown.kept ? signInSite(shown.site) : undefined);
    const rule =
      site && this.keeps(taskId) ? { rule: { site, automatic: options.automatic === true } } : {};
    const answer = await this.order(taskId, "inf:task-browser:return", { handle, ...rule }, true);
    if (!answer.ok) return answer;
    return { ok: true, ...(answer.warning ? { warning: answer.warning } : {}) };
  }

  async requestHelp(
    taskId: string,
    request: TaskBrowserRequest & { site: string },
  ): Promise<{ ok: true; handle: TaskBrowserHandle } | { ok: false; text: string }> {
    return this.order(taskId, "inf:task-browser:request", { request });
  }

  savedSignInFor(taskId: string, site: string): OfferedSignIn | undefined {
    return this.keeps(taskId) ? offeredSignIn(this.fact(taskId), site) : undefined;
  }

  /**
   * The crewmate said the signed-in site its browser there was given did
   * not sign the page in: once the browser was given a kept sign-in, that
   * computer marks its own entry, and its own note puts the line on the
   * task's timeline, so the home writes none.
   */
  markSavedSignInFailed(taskId: string, site: string): boolean {
    const key = siteNamed(site);
    const fact = this.fact(taskId);
    // The fact names only the kept sites the browser was given, never the sign-in
    // pages they passed through, so that computer finds the entry the page's
    // site names (`SavedSignInGrants.markFailed`) and writes its own line.
    if (fact?.state !== "open" || !fact.saved?.length || !this.keeps(taskId)) return false;
    this.tell(taskId, "inf:task-browser:sign-in-failed", { site: key });
    return true;
  }

  /** The captain's click on a request card's signed-in site: the browser there uses that computer's own. */
  grantSavedSignIn(taskId: string, handle: TaskBrowserHandle): Promise<TaskBrowserCommandResult> {
    if (!this.keeps(taskId)) {
      return Promise.resolve({
        ok: false,
        text: `${this.where(taskId)} keeps no sign-ins until Infinitary there is updated.`,
      });
    }
    return this.command(taskId, "inf:task-browser:use-sign-in", { handle });
  }

  /** Each computer's signed-in sites, for Settings: one out of reach or not yet updated says so. */
  async signInsThere(): Promise<ComputerSignIns[]> {
    const ids = this.options.computers?.() ?? [];
    return Promise.all(
      ids
        .filter((deviceId) =>
          listsChange(this.options.devices.version(deviceId)?.changes, KEPT_SIGN_INS),
        )
        .map(async (deviceId): Promise<ComputerSignIns> => {
          const name = this.options.nameOf(deviceId);
          try {
            const answer = browserOrders["inf:task-browser:sign-ins"].response.parse(
              await this.options.devices.ask(deviceId, "inf:task-browser:sign-ins", []),
            );
            return {
              deviceId,
              name,
              signIns: answer.signIns,
              ...(this.options.computerDisabled?.(deviceId) || this.workerPolicyUnknown(deviceId)
                ? { browserDisabled: true as const }
                : {}),
            };
          } catch {
            return { deviceId, name, signIns: [], unreachable: true };
          }
        }),
    );
  }

  /** The captain's rule for a site on that computer. */
  ruleThere(
    deviceId: string,
    site: string,
    id: string,
    automatic: boolean,
  ): Promise<TaskBrowserCommandResult> {
    if (this.options.computerDisabled?.(deviceId)) return Promise.resolve(browserPolicyResult());
    if (this.workerPolicyUnknown(deviceId))
      return Promise.resolve({
        ok: false,
        text: m.settingsDevicesMoveCouldNot({ device: this.options.nameOf(deviceId) }),
      });
    return this.atComputer(deviceId, "inf:task-browser:sign-in-rule", [{ site, id, automatic }]);
  }

  /** The captain's Remove for a site on that computer: its kept profile signs the site out. */
  removeThere(deviceId: string, site: string): Promise<TaskBrowserCommandResult> {
    return this.atComputer(deviceId, "inf:task-browser:sign-in-remove", [{ site }]);
  }

  /** The captain's Remove all on that computer: its kept profile signs out of every site. */
  removeAllThere(deviceId: string): Promise<TaskBrowserCommandResult> {
    return this.atComputer(deviceId, "inf:task-browser:sign-in-remove-all", []);
  }

  /** Whether the computer a task runs on keeps its own signed-in sites. */
  private keeps(taskId: string): boolean {
    const deviceId = this.options.deviceOf(taskId);
    return (
      Boolean(deviceId) &&
      listsChange(this.options.devices.version(deviceId as string)?.changes, KEPT_SIGN_INS)
    );
  }

  /** One Settings order to a computer, answered or refused in words. */
  private async atComputer<
    C extends
      | "inf:task-browser:sign-in-rule"
      | "inf:task-browser:sign-in-remove"
      | "inf:task-browser:sign-in-remove-all",
  >(
    deviceId: string,
    channel: C,
    request: BrowserOrderRequest<C>,
  ): Promise<TaskBrowserCommandResult> {
    try {
      const answer = browserOrders[channel].response.parse(
        await this.options.devices.ask(deviceId, channel, request),
      ) as TaskBrowserCommandResult;
      return answer.ok ? { ok: true } : { ok: false, text: answer.text };
    } catch (caught) {
      return {
        ok: false,
        text:
          caught instanceof DeviceOutOfReachError
            ? `${this.options.nameOf(deviceId)} is out of reach right now. Try again once it is back.`
            : messageOf(caught),
      };
    }
  }

  /**
   * The captain changed the private sites list: each computer with an open
   * browser takes it at once (`inf:task-browser:private-sites`), and one
   * out of reach takes it when it is heard from again (`reached`); one that
   * opens later reads it then.
   */
  privateSitesChanged(sites: readonly string[]): void {
    if (this.options.homeDisabled?.()) return;
    const devices = new Set<string>();
    for (const [task, { deviceId, fact }] of this.facts)
      if (fact.state === "open" && !this.disabledFor(task) && !this.workerPolicyUnknown(deviceId))
        devices.add(deviceId);
    for (const deviceId of devices) this.lendSites(deviceId, sites);
  }

  private lendCurrentSites(deviceId: string): void {
    if (
      !this.options.privateSites ||
      this.disabledOn(deviceId) ||
      this.workerPolicyUnknown(deviceId)
    )
      return;
    if (
      [...this.facts.values()].some(
        ({ deviceId: on, fact }) => on === deviceId && fact.state === "open",
      )
    )
      this.lendSites(deviceId, this.options.privateSites.list());
  }

  private lendSites(deviceId: string, sites: readonly string[]): void {
    void this.options.devices
      .ask(deviceId, "inf:task-browser:private-sites", [{ sites: [...sites] }])
      .catch((caught: unknown) =>
        this.log(
          `could not give ${deviceId}'s browsers the private sites list: ${messageOf(caught)}`,
        ),
      );
  }

  /**
   * The task closed: its browser there goes, at once or once that computer
   * closes its conversation, and the captain reads it stopped now.
   */
  closeTask(taskId: string): void {
    this.keepBrowserless(taskId);
    this.options.legacyGrant?.(taskId).keepBrowserRevocation(undefined);
    this.revoked.delete(taskId);
    this.legacyHandoffs.delete(taskId);
    this.pendingLegacyTasks.delete(taskId);
    this.turning.delete(taskId);
    const heard = this.facts.get(taskId);
    if (heard) {
      const { fact } = heard;
      if (fact.state === "open") {
        this.facts.set(taskId, {
          ...heard,
          fact: {
            state: "stopped",
            site: fact.site,
            url: fact.url,
            stopped: "task-closed",
            at: this.now(),
            ...(fact.session ? { session: fact.session } : {}),
            ...(fact.generation ? { generation: fact.generation } : {}),
          },
        });
        this.options.onChange(taskId);
      } else if (fact.stopped !== "task-closed") {
        this.facts.set(taskId, { ...heard, fact: { ...fact, stopped: "task-closed" } });
        this.options.onChange(taskId);
      }
    }
    this.tell(taskId, "inf:task-browser:close", {});
  }

  /**
   * What its crewmate's commands reach - nothing here: its crewmate drives
   * it through its own shell on that computer.
   */
  forTask(taskId: string): CrewmateBrowser {
    const refuse = async (): Promise<BrowserAnswer> => ({
      text: `This task's browser runs on ${this.where(taskId)}, where its crewmate drives it.`,
      refused: "refused",
    });
    return {
      navigate: refuse,
      inspect: refuse,
      act: refuse,
      capture: refuse,
      close: refuse,
      pages: refuse,
    };
  }

  private heard(
    deviceId: string,
    task: string,
    fact: TaskBrowserFact | null,
    unstarted?: true,
    revokeLate = true,
  ): void {
    // A computer speaks only for the tasks it holds.
    if (this.options.deviceOf(task) !== deviceId) return;
    const previous = this.facts.get(task)?.fact;
    if (fact) this.facts.set(task, { deviceId, fact, ...(unstarted ? { unstarted } : {}) });
    else this.facts.delete(task);
    this.options.onChange(task);
    // A legacy command that had already passed its key check can finish opening after close.
    // Its newly reported page is stopped even though the key is now gone.
    if (
      revokeLate &&
      !this.readingLegacy.has(deviceId) &&
      fact?.state === "open" &&
      (previous?.state !== "open" ||
        previous.session !== fact.session ||
        previous.generation !== fact.generation)
    )
      void this.afterOpen(deviceId, task);
  }

  /**
   * Back in reach: every fact it keeps, whole, in place of what this Mac
   * last heard of its tasks, and what the views here watch, asked again.
   */
  private async reached(deviceId: string): Promise<void> {
    const modern = this.supportsPolicy(deviceId);
    const contact = this.connected.get(deviceId);
    if (modern)
      await (this.policyOrders.get(deviceId) ?? this.syncPolicy(deviceId)).catch(() => undefined);
    if (this.connected.get(deviceId) !== contact) return;
    let facts: Awaited<ReturnType<PlacedBrowsers["readBrowserFacts"]>>;
    try {
      facts = await this.readBrowserFacts(deviceId);
    } catch {
      if (this.connected.get(deviceId) !== contact) return;
      this.readingLegacy.delete(deviceId);
      if (!modern) await this.syncPolicy(deviceId).catch(() => undefined);
      // A computer that keeps no browsers, or speaks an older contract, has none to say.
      return;
    }
    if (this.connected.get(deviceId) !== contact) return;
    const said = new Map(facts.map((entry) => [entry.task, entry]));
    for (const [task, heard] of [...this.facts])
      if (heard.deviceId === deviceId && !said.has(task)) this.heard(deviceId, task, null);
    for (const [task, { fact, unstarted }] of said)
      this.heard(deviceId, task, fact, unstarted, modern);
    this.readingLegacy.delete(deviceId);
    if (!modern) await this.syncPolicy(deviceId).catch(() => undefined);
    // A turn's begin or end said while it was out of reach, or before this Mac restarted, again.
    if (listsChange(this.options.devices.version(deviceId)?.changes, PAGE_START))
      for (const task of said.keys())
        this.tell(task, "inf:task-browser:turn", { running: this.turning.has(task) });
    this.lendCurrentSites(deviceId);
    for (const task of this.watchers.keys()) {
      if (this.options.deviceOf(task) !== deviceId) continue;
      this.tell(task, "inf:task-browser:watch", { watching: true });
      const size = this.sizes.get(task);
      if (size) this.tell(task, "inf:task-browser:size", { size: size.size });
    }
  }

  private async order<C extends BrowserOrderChannel>(
    taskId: string,
    channel: C,
    fields: Omit<BrowserOrderRequest<C>[0], "task">,
    opensPage = channel === "inf:task-browser:reopen" || channel === "inf:task-browser:use-sign-in",
  ): Promise<BrowserOrderResponse<C> | { ok: false; text: string }> {
    const deviceId = this.options.deviceOf(taskId);
    const disabled = () => channel !== "inf:task-browser:stop" && this.disabledFor(taskId);
    if (disabled()) return browserPolicyResult();
    if (!deviceId) return { ok: false, text: "This task's browser is not running." };
    try {
      if (opensPage) {
        if (this.supportsPolicy(deviceId)) await this.beforeWork(deviceId, taskId);
        else
          while (
            this.options.deviceOf(taskId) === deviceId &&
            this.workerPolicyUnknown(deviceId) &&
            !disabled()
          ) {
            if (!this.connected.has(deviceId)) throw new DeviceOutOfReachError();
            await this.awaitPolicy(deviceId, taskId);
          }
        if (disabled() || this.options.deviceOf(taskId) !== deviceId) return browserPolicyResult();
      }
      const answer = await this.options.devices.ask(deviceId, channel, [
        { task: taskId, ...fields },
      ]);
      return browserOrders[channel].response.parse(answer) as BrowserOrderResponse<C>;
    } catch (caught) {
      return {
        ok: false,
        text:
          caught instanceof DeviceOutOfReachError
            ? `${this.options.nameOf(deviceId)} is out of reach right now, so this task's browser there cannot be reached.`
            : messageOf(caught),
      };
    }
  }

  private async command<C extends BrowserOrderChannel>(
    taskId: string,
    channel: C,
    fields: Omit<BrowserOrderRequest<C>[0], "task">,
    opensPage?: boolean,
  ): Promise<TaskBrowserCommandResult> {
    const answer = (await this.order(
      taskId,
      channel,
      fields,
      opensPage,
    )) as TaskBrowserCommandResult;
    return answer.ok ? { ok: true } : { ok: false, text: answer.text };
  }

  /** An order whose answer nobody waits for: what a view watches, and a close. */
  private tell<C extends BrowserOrderChannel>(
    taskId: string,
    channel: C,
    fields: Omit<BrowserOrderRequest<C>[0], "task">,
  ): void {
    const deviceId = this.options.deviceOf(taskId);
    if (!deviceId) return;
    void this.options.devices
      .ask(deviceId, channel, [{ task: taskId, ...fields }])
      .catch((caught: unknown) => {
        // Out of reach, what a view watches is asked again once it is back.
        if (!(caught instanceof DeviceOutOfReachError))
          this.log(`${channel} for ${taskId} was refused: ${messageOf(caught)}`);
      });
  }

  private where(taskId: string): string {
    const deviceId = this.options.deviceOf(taskId);
    return deviceId ? this.options.nameOf(deviceId) : "another computer";
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }
}

/**
 * Every task browser the captain reads and drives from this Mac
 * (docs/task-browser.md): this Mac's own, and, for a task that runs on
 * another computer, its browser there (`PlacedBrowsers`). Each call goes to
 * the one that holds the task's browser; the rules stay with each
 * computer's own `TaskBrowsers`.
 */
/**
 * Whether the captain's window is this Mac's own: a paired view's request
 * comes from another computer (docs/task-browser.md, "A site's asks").
 */
function captainHere(): boolean {
  return askingView() === undefined;
}

export class HomeBrowsers {
  constructor(
    private readonly local: TaskBrowsers,
    /** The browsers of tasks on other computers, which hear what those computers say. */
    readonly there: PlacedBrowsers,
    /** The captain's private sites list, which every computer's task browsers read. */
    readonly privateSites: PrivateSites,
  ) {}

  isOpen(taskId: string): boolean {
    return this.there.holds(taskId) ? this.there.isOpen(taskId) : this.local.isOpen(taskId);
  }

  fact(taskId: string): TaskBrowserFact | undefined {
    return this.there.holds(taskId) ? this.there.fact(taskId) : this.local.fact(taskId);
  }

  lifecycleFact(taskId: string): TaskBrowserFact | undefined {
    return this.there.holds(taskId)
      ? this.there.lifecycleFact(taskId)
      : this.local.lifecycleFact(taskId);
  }

  /** A task held elsewhere waits there, and that computer forgets it as its conversation closes. */
  waits(taskId: string): boolean {
    return !this.there.holds(taskId) && this.local.waits(taskId);
  }

  /** A task that moved to a computer that runs work forgets its refusal on this Mac. */
  forgetWait(taskId: string): void {
    this.local.forgetWait(taskId);
  }

  withCaptain(taskId: string): boolean {
    return this.there.holds(taskId)
      ? this.there.withCaptain(taskId)
      : this.local.withCaptain(taskId);
  }

  watch(taskId: string, sink: BrowserFrameSink): () => void {
    return this.there.holds(taskId)
      ? this.there.watch(taskId, sink)
      : this.local.watch(taskId, sink);
  }

  sizeView(taskId: string, sink: BrowserFrameSink, size: TaskBrowserSize | null): void {
    if (this.there.holds(taskId)) this.there.sizeView(taskId, sink, size);
    else this.local.sizeView(taskId, sink, size);
  }

  async stopByCaptain(taskId: string): Promise<TaskBrowserCommandResult> {
    return this.there.holds(taskId)
      ? this.there.stopByCaptain(taskId)
      : this.local.stopByCaptain(taskId);
  }

  reopen(taskId: string): Promise<TaskBrowserCommandResult> {
    return this.there.holds(taskId) ? this.there.reopen(taskId) : this.local.reopen(taskId);
  }

  /**
   * A page its computer serves with no saved start for it (emit_card's one
   * line); a task on another computer keeps its start there, which says so.
   */
  unstarted(taskId: string): boolean {
    return this.there.holds(taskId) ? this.there.unstarted(taskId) : this.local.unstarted(taskId);
  }

  /** A turn of the task's crewmate began or ended, told to the computer that holds its browser. */
  turn(taskId: string, running: boolean): void {
    if (this.there.holds(taskId)) this.there.turn(taskId, running);
    else this.local.turn(taskId, running);
  }

  /**
   * The captain's click on a page from the task's project
   * (docs/task-browser.md, "A page from the project"): the project folder is
   * this Mac's, so only a browser here opens it.
   */
  async openPage(
    taskId: string,
    page: ProjectPage,
  ): Promise<{ ok: true; handle: TaskBrowserHandle } | { ok: false; text: string }> {
    if (this.there.holds(taskId)) {
      return {
        ok: false,
        text: `This task runs on another computer, so its project's page does not open on ${HERE.this}.`,
      };
    }
    this.local.captainAt(taskId, captainHere());
    const opened = await this.local.openPage(taskId, page);
    // A browser the click started is new: it learns where the captain sits now.
    this.local.captainAt(taskId, captainHere());
    return opened;
  }

  forTask(taskId: string): CrewmateBrowser {
    return this.there.holds(taskId) ? this.there.forTask(taskId) : this.local.forTask(taskId);
  }

  requestHelp(
    taskId: string,
    request: TaskBrowserRequest & { site: string },
  ): Promise<{ ok: true; handle: TaskBrowserHandle } | { ok: false; text: string }> {
    return this.there.holds(taskId)
      ? this.there.requestHelp(taskId, request)
      : this.local.requestHelp(taskId, request);
  }

  takeControl(taskId: string, handle?: TaskBrowserHandle): Promise<TaskBrowserCommandResult> {
    if (this.there.holds(taskId)) return this.there.takeControl(taskId, handle);
    this.local.captainAt(taskId, captainHere());
    return this.local.takeControl(taskId, handle);
  }

  returnControl(
    taskId: string,
    handle: TaskBrowserHandle,
    options?: TaskBrowserReturn,
  ): Promise<TaskBrowserCommandResult> {
    return this.there.holds(taskId)
      ? this.there.returnControl(taskId, handle, options)
      : this.local.returnControl(taskId, handle, options);
  }

  captainInput(taskId: string, input: TaskBrowserInput): Promise<TaskBrowserInputResult> {
    if (this.there.holds(taskId)) return this.there.captainInput(taskId, input);
    this.local.captainAt(taskId, captainHere());
    return this.local.captainInput(taskId, input);
  }

  /** What the task's page names on screen now (docs/task-browser.md, "Pointing at a page"). */
  places(taskId: string): Promise<TaskBrowserPlaces> {
    return this.there.holds(taskId) ? this.there.places(taskId) : this.local.places(taskId);
  }

  /** The captain's answer to what the task's page asks (docs/task-browser.md, "A site's asks"). */
  answerAsk(
    taskId: string,
    handle: TaskBrowserHandle,
    id: number,
    answer: TaskBrowserAskAnswer,
  ): Promise<TaskBrowserCommandResult> {
    if (this.there.holds(taskId)) return this.there.answerAsk(taskId, handle, id, answer);
    this.local.captainAt(taskId, captainHere());
    return this.local.answerAsk(taskId, handle, id, answer);
  }

  savedSignIns(): SavedSignIn[] {
    return this.local.savedSignIns();
  }

  /** Settings' list: this Mac's signed-in sites, and each computer's that runs work for it. */
  async signInsView(): Promise<SavedSignInsView> {
    const computers = await this.there.signInsThere();
    return {
      available: true,
      signIns: this.local.savedSignIns(),
      ...(computers.length > 0 ? { computers } : {}),
    };
  }

  savedSignInFor(taskId: string, site: string): OfferedSignIn | undefined {
    return this.there.holds(taskId)
      ? this.there.savedSignInFor(taskId, site)
      : this.local.savedSignInFor(taskId, site);
  }

  markSavedSignInFailed(taskId: string, site: string): boolean {
    return this.there.holds(taskId)
      ? this.there.markSavedSignInFailed(taskId, site)
      : this.local.markSavedSignInFailed(taskId, site);
  }

  grantSavedSignIn(taskId: string, handle: TaskBrowserHandle): Promise<TaskBrowserCommandResult> {
    return this.there.holds(taskId)
      ? this.there.grantSavedSignIn(taskId, handle)
      : this.local.grantSavedSignIn(taskId, handle);
  }

  /** The captain's rule for a site: this Mac's, or, with `deviceId`, that computer's. */
  async allowAutomaticSignIn(
    site: string,
    id: string,
    automatic: boolean,
    deviceId?: string,
  ): Promise<TaskBrowserCommandResult> {
    return deviceId
      ? this.there.ruleThere(deviceId, site, id, automatic)
      : this.local.allowAutomaticSignIn(site, id, automatic);
  }

  /** Remove in Settings: the site goes from this Mac's kept profile, or, with `deviceId`, that computer's. */
  removeSavedSignIn(site: string, deviceId?: string): Promise<TaskBrowserCommandResult> {
    return deviceId ? this.there.removeThere(deviceId, site) : this.local.removeSavedSignIn(site);
  }

  /** Remove all in Settings: this Mac's kept profile signs out of every site, or, with `deviceId`, that computer's. */
  removeAllSavedSignIns(deviceId?: string): Promise<TaskBrowserCommandResult> {
    return deviceId ? this.there.removeAllThere(deviceId) : this.local.removeAllSavedSignIns();
  }

  closeTask(taskId: string, options: { gone?: boolean } = {}): void {
    if (this.there.holds(taskId)) this.there.closeTask(taskId);
    else this.local.closeTask(taskId, options);
  }

  /** This app quits: its own browsers go; a browser on another computer goes with that computer's run. */
  policyChanged(deviceId?: string): void {
    if (deviceId === undefined) this.local.policyChanged();
    this.there.policyChanged(deviceId);
  }

  closeAll(): void {
    this.there.dispose();
    this.local.closeAll();
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

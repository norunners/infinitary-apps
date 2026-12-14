import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { AuditBody, AuditEvent } from "@shared/auditEvents";
import { browserRulesOf } from "@shared/browserRules";
import type { WorkInvokeChannel } from "@shared/ipc";
import {
  type BrowserRuleValues,
  browserRuleValues,
  browserRuleValuesSchema,
  NO_POLICY,
  strictestBrowserRules,
  UNKNOWN_HOME_BROWSER_RULES,
} from "@shared/managedPolicy";
import type { TaskBrowserCommandResult } from "@shared/taskBrowser";
import { workRequests } from "@shared/work";
import {
  type BrowserOrderChannel,
  type BrowserOrderRequest,
  browserOrders,
  isBrowserOrderChannel,
} from "@shared/workBrowsers";
import { AxiChannel, type TaskShell } from "../axi/channel";
import { type ComputerSize, taskBrowserLimit, thisComputerSize } from "../browser/browserLimit";
import { browserPolicyResult } from "../browser/browserPolicy";
import type { GuardLookup } from "../browser/connectionGuard";
import { keptPagesIn } from "../browser/keptPages";
import { PageStarts } from "../browser/pageStarts";
import { type BrowserFrameSink, type CrewmateBrowser, TaskBrowsers } from "../browser/taskBrowsers";
import { WebSignIns } from "../browser/webSignIns";
import { contractChange, listsChange } from "../connection/contractChanges";
import { writePrivate } from "../devices/identity";
import type { TaskFiles } from "../files/taskFiles";
import type { HostBrowserFrame, HostChildSpawner, HostTaskBrowser } from "../host";
import type { TaskIntegrations } from "../integrations";
import type { JobStop } from "../jobs/jobManager";
import type { LoadLine, TaskLoad } from "../placed/loadLine";
import type { SecretsCatalog, SecretsCommand } from "../secrets/requests";
import type { BoundTool } from "../session/tools";
import type { LeftBehindHere } from "../tasks/leftBehind";
import { keepsThere, taskStopsCommand } from "../tasks/taskStops";

/**
 * The browsers of the tasks a computer that runs work holds
 * (docs/task-browser.md, "On another computer"): each task's own browser
 * runs here, beside its crewmate's shell, so the pages it opens on this
 * computer's loopback are this computer's, its connection guard checks
 * every address from here, and its pictures land in the task's evidence
 * folder here. `TaskBrowsers` owns them here as it owns the home's own, with
 * every rule it keeps; the crewmate reaches its browser through this
 * computer's own task channel (`infinitary-browser-axi`, docs/axi-commands.md).
 * The same channel carries `infinitary-integrations-axi` to the home's
 * integrations, which the home answers (docs/integrations.md, "On a
 * computer that runs work"); none of them is here. It carries
 * `infinitary-secrets-axi` to the home's Secrets catalog too, which lists
 * metadata only: no use, value or custody is here (docs/secrets.md).
 *
 * The captain's side is the home's: it asks the orders in
 * `browserOrders` (src/shared/workBrowsers.ts) - his view's pictures and room, his
 * Take control, input and Return control, Stop browser and Open again, a
 * request card's pause, a saved sign-in he lends or removes, the task's
 * close - and hears each browser's fact as it changes, and its pictures
 * while he watches, once each while it is in reach. What must reach the
 * home once - a timeline line, the crewmate's wake on a return - is asked
 * until it answers.
 *
 * This computer keeps its own signed-in sites (docs/task-browser.md,
 * "Signed-in sites"): what the captain signs in to here stays in this
 * computer's kept profile, on its disk, as his own browser's profile rests
 * on his, and the list of those sites and his rule for each is this
 * computer's too. Nothing of a sign-in crosses to the home.
 */

export type ComputerBrowsersOptions = {
  /** This computer's browser engine (`src/main/host/taskBrowser.ts`). */
  host?: HostTaskBrowser;
  policy?: Pick<import("../policy/managedPolicy").ManagedPolicyOwner, "current" | "subscribe">;
  /**
   * Whether this computer's administrator turned off the built-in engine
   * (docs/managed-policy.md): its own policy, which the home's joins as each
   * browser opens.
   */
  installedOnly?: () => Promise<boolean>;
  /** Starts the process one command runs in (`src/main/host/axiProcess.ts`). */
  spawner: HostChildSpawner;
  /** The launcher's folder (`resources/axi-bin`). */
  binDir: string;
  /** The app's version, which `-v` prints. */
  version: string;
  /** This computer's folder for the tasks' keys, emptied when the channel opens and closes. */
  keysDir: string;
  load?: LoadLine;
  /** Stops one of a task's own background jobs here by its id, through its load command's cancel (`JobManager.stopOwned`). */
  stopJob?: (task: string, jobId: string) => Promise<JobStop | undefined>;
  /** Told the shell a command came from once it reached this computer (`AxiChannelOptions.answering`). */
  answering?: (shell: string) => void;
  /** Where a crewmate's shell that names itself is kept (`AxiChannelOptions.shellGroups`). */
  shellGroups?: Pick<import("../placed/shellGroups").ShellGroups, "add">;
  /** Where a task's pictures go: its evidence folder here. */
  evidenceDir: (task: string) => string;
  /** What this computer's finished tasks left, which a cleanup look acts on (docs/leftover-programs.md). */
  leftBehind?: LeftBehindHere;
  /** A task's own folder here, which keeps its registered stops (docs/leftover-programs.md). */
  taskFolder?: (task: string) => string;
  /** The tasks held here, whose page kept from a stop the home reads after this computer restarts. */
  heldTasks?: () => readonly string[];
  /** The task's working copy here: the only folder its crewmate attaches a page's file from. */
  workingCopy?: (task: string) => string | undefined;
  /** Asked once, while the home is in reach, and never again (`HomeLink.invoke`). */
  tell: (channel: WorkInvokeChannel, args: unknown) => Promise<unknown>;
  /** Asked until the home answers, under one call id (`HomeLink.ask`). */
  ask: (channel: WorkInvokeChannel, args: unknown) => Promise<unknown>;
  /** How a guard resolves a name; the system's resolver when absent. */
  lookup?: GuardLookup;
  /** Where this computer keeps its list of signed-in sites; with none, it keeps none. */
  signInsDir?: string;
  /**
   * Where this computer keeps its home's last answer to
   * `inf:work:browser-policy`, which stands while the home is out of reach
   * and across a restart; ComputerBrowsers is its only writer.
   */
  homeKeyFile?: string;
  /**
   * The grant's device id this computer joined its home with; the saved
   * answer counts only for that grant, so a computer that joins another home
   * never applies the last one's.
   */
  homeDevice?: string;
  /** The contract changes the home listed, read when a browser has news only a newer home hears. */
  homeChanges?: () => readonly string[] | null;
  /**
   * This computer's sender of the organization's signals (`OrgTelemetry`):
   * each audit event goes to its own managed setup, and crosses to the home
   * for the home's (docs/audit-stream.md).
   */
  audit?: ComputerAudit;
  /** This computer's size, which sets how many task browsers it runs at once; read from it when absent. */
  size?: ComputerSize;
  log: (line: string) => void;
};

/** What a computer that runs work sends its task browsers' audit events with. */
export type ComputerAudit = {
  audit(owner: string, body: AuditBody): AuditEvent | undefined;
  auditAddress(): string | undefined;
  computerNames(): { name: string; account: string };
  /** Each audit event this computer's own sessions made of their shell commands (`OrgTelemetry.sessionAudits`). */
  sessionAudits?(listener: (owner: string, event: AuditEvent) => void): () => void;
};

type Watching = { sink: BrowserFrameSink; unwatch: () => void };

/** A home that hears a page nothing answers at (`page-unanswered.md`). */
const PAGE_UNANSWERED = contractChange("page-unanswered");
/** A home that hears a browser stop leave room for a refused task (`browser-slot-free.md`). */
const BROWSER_SLOT_FREE = contractChange("browser-slot-free");
const BROWSER_POLICY = contractChange("task-browser-policy");
/** A home that answers its disableBuiltInBrowserEngine key (`managed-browser-engine.md`). */
const MANAGED_BROWSER_ENGINE = contractChange("managed-browser-engine");
/** A home that answers its own browser keys beside its engine key (`home-browser-rules.md`). */
const HOME_BROWSER_RULES = contractChange("home-browser-rules");

/** The home's last answer to `inf:work:browser-policy`, saved here. */
type HomeKey = { installedOnly: boolean; rules?: BrowserRuleValues | null };
/** A home that takes a browser's audit events (`audit-events.md`). */
const AUDIT_EVENTS = contractChange("audit-events");
/** A home that takes the shell commands' audit events too (`audit-shell-commands.md`). */
const AUDIT_SHELL_COMMANDS = contractChange("audit-shell-commands");

export class ComputerBrowsers {
  /** The tasks whose browser has said anything here: the facts the home asks for. */
  private readonly known = new Set<string>();
  /** The tasks the captain watches now, from the home. */
  private readonly watching = new Map<string, Watching>();
  /** A fact being told per task, and whether it changed again meanwhile. */
  private readonly telling = new Map<string, { again: boolean }>();
  /** A picture being sent per task, and the newest one that came meanwhile. */
  private readonly sending = new Map<string, { next?: HostBrowserFrame }>();
  private closed = false;
  private homeKeyRead = false;
  private homeKeyHeld: HomeKey | undefined;
  private readonly unsubscribePolicy: (() => void) | undefined;
  private readonly unsubscribeShell: (() => void) | undefined;
  readonly browsers: TaskBrowsers;

  private constructor(
    private readonly options: ComputerBrowsersOptions,
    private readonly channel: AxiChannel,
    private readonly disabled: () => boolean,
    private readonly setHomeDisabled: (value: boolean) => void,
  ) {
    this.browsers = new TaskBrowsers({
      host: options.host ?? {
        open: async () => {
          throw new Error("No browser engine.");
        },
      },
      max: taskBrowserLimit(options.size ?? thisComputerSize()),
      disabled,
      installedOnly: (task) => this.installedOnly(task),
      // The organization's browser rules here are the strictest of this
      // computer's own and its home's (docs/managed-policy.md).
      rules: () =>
        browserRulesOf(
          strictestBrowserRules(
            browserRuleValues(options.policy?.current().effective ?? NO_POLICY),
            this.homeRules(),
          ),
        ),
      evidenceDir: options.evidenceDir,
      ...(options.workingCopy ? { workingCopy: options.workingCopy } : {}),
      ...(options.lookup ? { lookup: options.lookup } : {}),
      // What happens to a task's browser is news on its record at the home.
      note: (task, text) => this.event(task, { kind: "note", text }),
      // Sent to this computer's own managed setup, and to the home's from
      // a home that takes it; an older one hears nothing.
      ...(options.audit
        ? {
            audit: (task: string, body: AuditBody) => {
              const sender = options.audit;
              const event = sender?.audit(task, body);
              if (!sender || !event) return;
              if (!listsChange(options.homeChanges?.() ?? null, AUDIT_EVENTS)) return;
              this.crossAudit(task, event);
            },
            auditing: () =>
              options.audit?.auditAddress() !== undefined ||
              listsChange(options.homeChanges?.() ?? null, AUDIT_EVENTS),
          }
        : {}),
      onChange: (task) => {
        this.known.add(task);
        this.tellFact(task);
      },
      // The captain's Return control wakes its crewmate once, from the home.
      onReturned: (task, returned) => {
        if (returned.cancelled && !listsChange(options.homeChanges?.() ?? null, BROWSER_POLICY))
          return;
        this.event(task, {
          kind: "returned",
          site: returned.site,
          ...(returned.cancelled ? { cancelled: returned.cancelled } : {}),
          ...(returned.after ? { after: returned.after } : {}),
          ...(returned.saved ? { saved: true as const } : {}),
          ...(returned.kept ? { kept: returned.kept } : {}),
          once: returned.once,
        });
      },
      // Nothing answers at a task's page: its crewmate's one wake, from a
      // home that hears it (`page-unanswered.md`); an older one hears nothing.
      onUnanswered: (task, unanswered) => {
        if (!listsChange(options.homeChanges?.() ?? null, PAGE_UNANSWERED)) return;
        this.event(task, { kind: "unanswered", ...unanswered });
      },
      // Room came free here while a task waited for it: its crewmate's
      // one wake, from a home that hears it; an older one hears nothing.
      onSlotFree: (task, free) => {
        if (!listsChange(options.homeChanges?.() ?? null, BROWSER_SLOT_FREE)) return;
        this.event(task, { kind: "slot-free", once: free.once });
      },
      // A stopped page is kept in its task's folder here, beside its stops.
      // A page's saved start beside it, run here when nothing answers there.
      ...(options.taskFolder
        ? {
            kept: keptPagesIn(options.taskFolder),
            starts: new PageStarts({ folderOf: options.taskFolder }),
          }
        : {}),
      ...(options.signInsDir ? { signIns: new WebSignIns(options.signInsDir) } : {}),
      // The home's private sites list, included by every admitted work peer
      // and lent as each page opens; out of reach keeps the last read (none at first).
      // The home's browser keys are read beside it, so a page is checked
      // against the home's rules as they stand now.
      privateSites: async (task) => {
        const [said] = await Promise.all([
          options.tell("inf:work:private-sites", [{ task }]),
          this.askHome(task),
        ]);
        return workRequests["inf:work:private-sites"].response.parse(said).sites;
      },
    });
    this.unsubscribePolicy = options.policy?.subscribe(() => this.policyChanged());
    // The shell commands this computer's own sessions ran, for the home's
    // managed setup too, from a home that takes them; an older one hears none.
    this.unsubscribeShell = options.audit?.sessionAudits?.((task, event) => {
      if (this.closed || !listsChange(options.homeChanges?.() ?? null, AUDIT_SHELL_COMMANDS))
        return;
      this.crossAudit(task, event);
    });
  }

  /** One audit event this computer heard, crossed to the home for its own managed setup. */
  private crossAudit(task: string, event: AuditEvent): void {
    const sender = this.options.audit;
    if (!sender) return;
    const sentTo = sender.auditAddress();
    this.event(task, {
      kind: "audit",
      event,
      computer: sender.computerNames(),
      ...(sentTo ? { sentTo } : {}),
    });
  }

  private policyChanged(): void {
    if (this.disabled()) this.dropped();
    this.browsers.policyChanged();
  }

  keepsBrowserEngine(): boolean {
    return this.options.host !== undefined;
  }

  /**
   * The task's effective disableBuiltInBrowserEngine: this computer's own,
   * or else its home's, read live as the browser opens; true wins. A home
   * known to lack the change has no such key. While the home does not
   * answer, or before it said its changes since a restart, its last answer
   * saved here stands, and a home that never answered counts as on. The
   * same answer carries the home's browser keys (`homeRules`).
   */
  private async installedOnly(task: string): Promise<boolean> {
    const own = (await this.options.installedOnly?.()) === true;
    const answer = await this.askHome(task);
    return own || (answer ?? this.homeKey()?.installedOnly ?? true);
  }

  /**
   * Asks the home its browser keys for a task and keeps its answer: the
   * engine key, and the five browser keys of a home that lists
   * `home-browser-rules`, null for an older home. Undefined while the home
   * has not said its changes since a restart or does not answer.
   */
  private async askHome(task: string): Promise<boolean | undefined> {
    const changes = this.options.homeChanges?.() ?? null;
    if (changes === null) return undefined;
    if (!listsChange(changes, MANAGED_BROWSER_ENGINE)) {
      // An older home has no such key: kept as its answer, so a restart while it is away is not a home never heard.
      this.keepHomeKey({ installedOnly: false, rules: null });
      return false;
    }
    const said = await this.options
      .tell("inf:work:browser-policy", [{ task }])
      .then((answer) => workRequests["inf:work:browser-policy"].response.parse(answer))
      .catch(() => undefined);
    if (!said) return undefined;
    const rules = listsChange(changes, HOME_BROWSER_RULES)
      ? (said.rules ?? UNKNOWN_HOME_BROWSER_RULES)
      : null;
    this.keepHomeKey({ installedOnly: said.installedOnly, rules });
    return said.installedOnly;
  }

  /**
   * The home's browser keys a task's browser here follows beside this
   * computer's own: none from a home known to lack them, its last answer
   * saved here otherwise, and every address refused while it never
   * answered, as its engine key counts as on.
   */
  private homeRules(): BrowserRuleValues | null {
    const changes = this.options.homeChanges?.() ?? null;
    if (changes !== null && !listsChange(changes, HOME_BROWSER_RULES)) return null;
    const kept = this.homeKey();
    return kept?.rules === undefined ? UNKNOWN_HOME_BROWSER_RULES : kept.rules;
  }

  /**
   * The home's policy changed: asked again for an open task, so its browser
   * keys hold here without waiting for the next browser to open.
   */
  private async homePolicyChanged(): Promise<void> {
    const task = [...this.known].find((each) => this.browsers.fact(each)?.state === "open");
    if (task === undefined) return;
    if ((await this.askHome(task)) !== undefined) this.policyChanged();
  }

  /**
   * The home's last answer saved here for this grant, or undefined when it
   * never answered; `rules` is undefined when it never answered its browser
   * keys. Read from the file once, then kept in memory, since every request
   * a page makes reads it.
   */
  private homeKey(): HomeKey | undefined {
    if (this.homeKeyRead) return this.homeKeyHeld;
    this.homeKeyRead = true;
    const { homeKeyFile: file, homeDevice: device } = this.options;
    if (!file || !device) return undefined;
    try {
      const kept = JSON.parse(readFileSync(file, "utf8")) as {
        device?: unknown;
        installedOnly?: unknown;
        rules?: unknown;
      };
      if (kept.device !== device || typeof kept.installedOnly !== "boolean") return undefined;
      const rules = kept.rules === null ? null : browserRuleValuesSchema.safeParse(kept.rules).data;
      this.homeKeyHeld = {
        installedOnly: kept.installedOnly,
        ...(rules !== undefined ? { rules } : {}),
      };
    } catch {
      // No saved answer: the home never answered.
    }
    return this.homeKeyHeld;
  }

  private keepHomeKey(key: Required<HomeKey>): void {
    const before = this.homeKey();
    this.homeKeyHeld = key;
    const { homeKeyFile: file, homeDevice: device } = this.options;
    if (!file || !device || JSON.stringify(before) === JSON.stringify(key)) return;
    try {
      writePrivate(file, `${JSON.stringify({ version: 1, device, ...key })}\n`);
    } catch (error) {
      // i18n-exempt: a log line, never shown to a person
      this.options.log(`could not keep the home's browser keys: ${String(error)}`);
    }
  }

  /** The browsers and their channel, listening on this computer's loopback. */
  static async open(options: ComputerBrowsersOptions): Promise<ComputerBrowsers> {
    let homeDisabled = false;
    const disabled = () =>
      homeDisabled || options.policy?.current().effective.disableBrowser === true;
    const channel = await AxiChannel.open({
      browserDisabled: disabled,
      spawner: options.spawner,
      binDir: options.binDir,
      version: options.version,
      keysDir: options.keysDir,
      ...(options.answering ? { answering: options.answering } : {}),
      ...(options.shellGroups ? { shellGroups: options.shellGroups } : {}),
    });
    return new ComputerBrowsers(options, channel, disabled, (value) => {
      homeDisabled = value;
    });
  }

  /** A task's load command here, whose cancel also stops its own background jobs here. */
  private loadFor(task: string, line: LoadLine): TaskLoad {
    const stopJob = this.options.stopJob;
    return {
      ...line.forTask(task),
      ...(stopJob ? { stopJob: (jobId: string) => stopJob(task, jobId) } : {}),
    };
  }

  /**
   * A task's crewmate is given its commands: its browser, when the home says
   * it has one, the integrations it reaches through the home, and the
   * home's Secrets catalog, with what its shell carries to reach them. A
   * task granted again keeps its key, so a shell already given it still
   * answers, and takes the tools granted now.
   */
  grant(
    task: string,
    tools: {
      browser: boolean;
      integrations?: TaskIntegrations;
      load?: boolean;
      files?: TaskFiles;
      secretsCatalog?: SecretsCatalog;
      /** Its uses, asked of the home and run here (docs/secrets.md, "On a computer that runs work"). */
      secrets?: SecretsCommand;
      stops?: boolean;
      /** Whether its crewmate may keep a job past the close: false for another user on the home's own computer. */
      keeps?: boolean | undefined;
    },
  ): { browser?: CrewmateBrowser; shell: TaskShell } {
    const browser =
      this.keepsBrowserEngine() && tools.browser ? this.browsers.forTask(task) : undefined;
    const shell = this.channel.grant(task, {
      ...(tools.load && this.options.load ? { load: this.loadFor(task, this.options.load) } : {}),
      ...(browser ? { browser } : {}),
      ...(tools.integrations ? { integrations: tools.integrations } : {}),
      ...(tools.files ? { files: tools.files } : {}),
      ...(tools.secretsCatalog ? { secretsCatalog: tools.secretsCatalog } : {}),
      ...(tools.secrets ? { secrets: tools.secrets } : {}),
      // Its stops are kept in its folder here, beside its shell (docs/leftover-programs.md).
      ...(tools.stops && this.options.taskFolder
        ? {
            stops: taskStopsCommand(
              this.options.taskFolder(task),
              Date.now,
              this.options.leftBehind,
              keepsThere(tools.keeps),
            ),
          }
        : {}),
    });
    return { ...(browser && !this.disabled() ? { browser } : {}), shell };
  }

  /**
   * Grants the session's bound forwarded app tools (after `openReads.serve`
   * and `serveAnswerFiles`) to the task's channel here, keeping any existing
   * grants on that task (INF-9584 part 1).
   */
  grantAppTools(
    task: string,
    appTools: readonly BoundTool[],
    appHome?: (command: string) => Promise<Record<string, unknown>>,
  ): TaskShell {
    return this.channel.grantAppTools(task, appTools, appHome);
  }

  /** The task's conversation closed for good here: its browser goes, and its command answers nothing more. */
  close(task: string): void {
    this.unwatch(task);
    this.browsers.closeTask(task);
    this.channel.revoke(task);
  }

  /** The home is out of reach: nobody watches from there now, so an unused browser may stop. */
  dropped(): void {
    for (const task of [...this.watching.keys()]) this.unwatch(task);
  }

  /** This computer stops: every browser goes, and every key with it. */
  closeAll(): void {
    if (this.closed) return;
    this.closed = true;
    this.unsubscribePolicy?.();
    this.unsubscribeShell?.();
    for (const task of [...this.watching.keys()]) this.unwatch(task);
    this.browsers.closeAll();
    this.channel.close();
  }

  /** Answers one order about a task's browser (`browserOrders`), or throws why not. */
  async answer(channel: string, args: unknown): Promise<unknown> {
    if (this.closed) throw new Error("This computer is stopping.");
    if (!isBrowserOrderChannel(channel))
      throw new Error(`${channel} is not a request this computer answers.`);
    const parsed = browserOrders[channel].request.safeParse(args);
    if (!parsed.success) throw new Error(`Rejected ${channel}: malformed request`);
    return this.act(channel, parsed.data);
  }

  private async act(channel: BrowserOrderChannel, request: unknown): Promise<unknown> {
    const browsers = this.browsers;
    switch (channel) {
      case "inf:task-browser:policy": {
        const [{ disabled }] = request as BrowserOrderRequest<"inf:task-browser:policy">;
        this.setHomeDisabled(disabled);
        this.policyChanged();
        void this.homePolicyChanged();
        return { ok: true };
      }
      case "inf:task-browser:facts":
        return {
          // A restart here forgets which browsers spoke; a page kept with a held task still answers.
          facts: [...new Set([...this.known, ...(this.options.heldTasks?.() ?? [])])].flatMap(
            (task) => {
              const fact = browsers.fact(task);
              return fact ? [{ task, fact, ...this.startFact(task) }] : [];
            },
          ),
        };
      case "inf:task-browser:watch": {
        const [{ task, watching }] = request as BrowserOrderRequest<"inf:task-browser:watch">;
        if (watching && !this.disabled()) this.watch(task);
        else this.unwatch(task);
        return { ok: true };
      }
      case "inf:task-browser:size": {
        const [{ task, size }] = request as BrowserOrderRequest<"inf:task-browser:size">;
        const watch = this.watching.get(task);
        if (watch) browsers.sizeView(task, watch.sink, size);
        return { ok: true };
      }
      case "inf:task-browser:input": {
        const [{ task, input, here }] = request as BrowserOrderRequest<"inf:task-browser:input">;
        browsers.captainAt(task, here === true);
        return browsers.captainInput(task, input);
      }
      case "inf:task-browser:places": {
        const [{ task }] = request as BrowserOrderRequest<"inf:task-browser:places">;
        return browsers.places(task);
      }
      case "inf:task-browser:take": {
        const [{ task, handle, here }] = request as BrowserOrderRequest<"inf:task-browser:take">;
        browsers.captainAt(task, here === true);
        return browsers.takeControl(task, handle);
      }
      case "inf:task-browser:ask": {
        const [{ task, handle, id, answer, here }] =
          request as BrowserOrderRequest<"inf:task-browser:ask">;
        browsers.captainAt(task, here);
        return browsers.answerAsk(task, handle, id, answer);
      }
      case "inf:task-browser:return": {
        const [{ task, handle, rule }] = request as BrowserOrderRequest<"inf:task-browser:return">;
        return browsers.returnControl(
          task,
          handle,
          rule ? { site: rule.site, automatic: rule.automatic } : {},
        );
      }
      case "inf:task-browser:stop": {
        const [{ task }] = request as BrowserOrderRequest<"inf:task-browser:stop">;
        return browsers.stopByCaptain(task);
      }
      case "inf:task-browser:reopen": {
        const [{ task }] = request as BrowserOrderRequest<"inf:task-browser:reopen">;
        return browsers.reopen(task);
      }
      case "inf:task-browser:turn": {
        const [{ task, running }] = request as BrowserOrderRequest<"inf:task-browser:turn">;
        browsers.turn(task, running);
        return { ok: true };
      }
      case "inf:task-browser:request": {
        const [{ task, request: asked }] =
          request as BrowserOrderRequest<"inf:task-browser:request">;
        return browsers.requestHelp(task, asked);
      }
      // The retired copies: this computer keeps its own sign-ins.
      case "inf:task-browser:grant":
        return {
          ok: false,
          text: "That computer keeps its own sign-ins now. Update Infinitary on this computer to use them.",
        } satisfies TaskBrowserCommandResult;
      case "inf:task-browser:sign-out":
        return { ok: true };
      case "inf:task-browser:use-sign-in": {
        const [{ task, handle }] = request as BrowserOrderRequest<"inf:task-browser:use-sign-in">;
        return browsers.grantSavedSignIn(task, handle);
      }
      case "inf:task-browser:sign-in-failed": {
        const [{ task, site }] = request as BrowserOrderRequest<"inf:task-browser:sign-in-failed">;
        return { ok: browsers.markSavedSignInFailed(task, site) };
      }
      case "inf:task-browser:sign-ins":
        return { signIns: browsers.savedSignIns() };
      case "inf:task-browser:sign-in-rule": {
        const [{ site, id, automatic }] =
          request as BrowserOrderRequest<"inf:task-browser:sign-in-rule">;
        return this.disabled()
          ? browserPolicyResult()
          : browsers.allowAutomaticSignIn(site, id, automatic);
      }
      case "inf:task-browser:sign-in-remove": {
        const [{ site }] = request as BrowserOrderRequest<"inf:task-browser:sign-in-remove">;
        return browsers.removeSavedSignIn(site);
      }
      case "inf:task-browser:sign-in-remove-all":
        return browsers.removeAllSavedSignIns();
      case "inf:task-browser:private-sites": {
        const [{ sites }] = request as BrowserOrderRequest<"inf:task-browser:private-sites">;
        if (!this.disabled()) browsers.privateSitesChanged(sites);
        return { ok: true };
      }
      case "inf:task-browser:close": {
        const [{ task }] = request as BrowserOrderRequest<"inf:task-browser:close">;
        this.close(task);
        return { ok: true };
      }
    }
  }

  private watch(task: string): void {
    if (this.watching.has(task)) return;
    const sink: BrowserFrameSink = (frame) => this.sendFrame(task, frame);
    this.watching.set(task, { sink, unwatch: this.browsers.watch(task, sink) });
  }

  private unwatch(task: string): void {
    const watch = this.watching.get(task);
    if (!watch) return;
    this.watching.delete(task);
    watch.unwatch();
  }

  /**
   * One picture home, while the captain watches: one at a time per task,
   * and only the newest of those that came meanwhile, so a slow connection
   * shows the page as it is now rather than as it was.
   */
  private sendFrame(task: string, frame: HostBrowserFrame): void {
    const sending = this.sending.get(task);
    if (sending) {
      sending.next = frame;
      return;
    }
    const state: { next?: HostBrowserFrame } = {};
    this.sending.set(task, state);
    const send = (picture: HostBrowserFrame): void => {
      void this.options
        .tell("inf:work:browser-frame", [{ task, frame: picture }])
        .catch(() => undefined)
        .finally(() => {
          const next = state.next;
          state.next = undefined;
          if (next && this.watching.has(task)) send(next);
          else this.sending.delete(task);
        });
    };
    send(frame);
  }

  /** Its page is served here with no saved start: the home's emit_card says so in one line. */
  private startFact(task: string): { unstarted?: true } {
    return this.browsers.unstarted(task) ? { unstarted: true } : {};
  }

  /** The browser's fact home, whole: one at a time per task, then once more if it changed meanwhile. */
  private tellFact(task: string): void {
    const telling = this.telling.get(task);
    if (telling) {
      telling.again = true;
      return;
    }
    const state = { again: false };
    this.telling.set(task, state);
    const tell = (): void => {
      void this.options
        .tell("inf:work:browser", [
          { task, fact: this.browsers.fact(task) ?? null, ...this.startFact(task) },
        ])
        .catch(() => undefined)
        .finally(() => {
          if (state.again && !this.closed) {
            state.again = false;
            tell();
          } else this.telling.delete(task);
        });
    };
    tell();
  }

  /** Something the home does once for a task's browser, or an audit event, asked until it answers. */
  private event(task: string | undefined, event: BrowserOrderEvent): void {
    if (!task) return;
    void this.options
      .ask("inf:work:browser-event", [{ task, callId: randomUUID(), event }])
      .catch((error: unknown) =>
        this.options.log(
          // i18n-exempt: a log line, never shown to a person
          `${event.kind === "audit" ? "an audit event" : `a browser's ${event.kind}`} did not reach the home: ${messageOf(error)}`,
        ),
      );
  }
}

type BrowserOrderEvent =
  | { kind: "note"; text: string }
  | { kind: "returned"; site: string; after?: string; saved?: true; kept?: string; once: string }
  | {
      kind: "unanswered";
      site: string;
      url: string;
      once: string;
      start?: { command: string; exit?: number | null; ranOut?: true; log: string };
    }
  | { kind: "slot-free"; once: string }
  | {
      kind: "audit";
      event: AuditEvent;
      computer: { name: string; account: string };
      sentTo?: string;
    };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

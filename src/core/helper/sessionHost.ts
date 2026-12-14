import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { UseOnLeftOut } from "@shared/accountUseOn";
import type { CrewApproval } from "@shared/approvalMode";
import { crewSpeedSchema } from "@shared/crewSpeed";
import { HOME } from "@shared/deviceNames";
import type { HookRun } from "@shared/hooks";
import * as m from "@shared/i18n/messages.generated";
import { invokeContract, type WorkInvokeChannel } from "@shared/ipc";
import { NO_POLICY } from "@shared/managedPolicy";
import {
  isWorkOrderChannel,
  type PlacedEvent,
  type PlacedSpec,
  type PlacedState,
  requestRepeatsSafely,
  type WorkOrderChannel,
  type WorkOrderRequest,
  type WorkOrderResponse,
  workOrders,
} from "@shared/work";
import {
  placedSecretAskAnswerSchema,
  placedSecretBringAnswerSchema,
  placedSecretTakeAnswerSchema,
  placedSecretUseAnswerSchema,
} from "@shared/workSecrets";
import { WORK_RELEASE_ORDER, WORK_SAVE_ORDER } from "@shared/workUpdate";
import { ANTIGRAVITY_ON_COMPUTERS, checkAntigravitySave } from "../antigravity/placedContract";
import { isBridgedAppTool } from "../axi/appToolRegistry";
import { appToolWordsFor, splitAppCommands } from "../axi/appToolSwitch";
import { withAppToolWords } from "../axi/appToolWords";
import { contractChange, listsChange } from "../connection/contractChanges";
import { revisionFor } from "../connection/projectFileCompatibility";
import {
  HomeLinkStoppedError,
  HomeRefusalError,
  WorkRequestAbortedError,
} from "../devices/homeLink";
import { hostEnv } from "../hostEnv";
import {
  ClaudeFiles,
  conversationFiles,
  type DueFile,
  dueIn,
  dueRule,
  keptWrites,
} from "../integrations";
import type { JobExit } from "../jobs/jobManager";
import {
  crewmateContractStamp,
  crewmateResume,
  crewmateResumeToken,
} from "../orchestrator/crewSession";
import { crewmateToolsFor } from "../pi/crewmateTaskTools";
import { sessionPolicy } from "../policy/sessionPolicy";
import { sourceContext } from "../selfSource/resolve";
import { serveAnswerFiles } from "../session/answerFiles";
import { SESSION_COMPACTION } from "../session/compaction";
import {
  type ConversationFacts,
  CREWMATE_RETRIES,
  conversationBusy,
  conversationWorking,
  JobEnds,
  keepsClient,
  type Told,
} from "../session/conversationRules";
import { followCompletions } from "../session/followCompletions";
import { OpenReads } from "../session/openReads";
import type { PersonalVersion } from "../session/personalSet";
import {
  LOCAL_MACHINE_ID,
  type ModelSession,
  type SessionBackend,
  type SessionCompaction,
  type SessionEvent,
  type SessionRenewal,
  type SessionSpec,
  StoppedBeforeStartError,
} from "../session/session";
import { APP_TOOL_REQUESTS } from "../session/toolCrossing";
import { bindTools, OutcomeUnknownError } from "../session/tools";
import { changeRecoveryCheck, sameNames } from "../session/workRecovery";
import { HANDOVER_IN_DIR_NAME } from "../tasks/handoverFiles";
import { withCommitName } from "../workspace/commitName";
import { conversationHostedTools } from "./besideHosted";
import { homeActionGate, homeCrewHooks } from "./homeActionGate";
import { jobEndForHome } from "./jobEndForHome";
import { heldAccountLeavesOut, LEFT_OUT_HERE } from "./ownAccounts";
import { keepOrdered } from "./personalCopy";
import { SecretUsesThere } from "./secretUses";
import type { SessionHostOptions } from "./sessionHostOptions";
import { messageOf, type OutboxTask, SessionHostOutbox } from "./sessionHostOutbox";
import { recordName, rewriteSessionRecords } from "./sessionRecordFiles";
import { refuseSessionOpen, refuseSessionPrompt } from "./sessionRefusals";
import {
  filesCommand,
  integrationsCommand,
  secretsCommand,
  type TaskAsks,
  toolCallbacks,
} from "./toolCallbacks";
import { PLACED_REQUEST_WAIT_MS } from "./toolWait";
import { UpdateSaves } from "./updateSaves";
import { type WorkingCopyHost, workingCopyOrder } from "./workingCopyOrders";

export type { SessionHostOptions } from "./sessionHostOptions";

/**
 * A crewmate's conversation held on a computer that runs work, for its home
 * (docs/helper.md, "Holding a conversation"): the computer's side of the
 * orders and work requests in src/shared/work.ts.
 *
 * The real Pi or Claude conversation runs here, with the crewmate's file
 * tools and shell in this computer's own folder for the task and this
 * computer's own sign-ins. The crewmate's own tools run here too, so a card
 * body file or a picture is read where it was written; each tool's callback
 * - a card, a report, a follow-up, a progress note, a reply, a look at the
 * tasks, a read or write of the home's knowledge - asks the home, which does
 * it exactly as for a crewmate of its own. So does each list, show and call
 * of its integrations' command, whose sign-ins stay the home's. Those
 * callbacks and commands are `toolCallbacks.ts`'s, asking through this host.
 *
 * Each task's conversation runs in its own working copy here, which the
 * home has made first (`WorkingCopies`, docs/helper.md "Its working
 * copies"); the orders about the working copy ride the same answers
 * (`workingCopyOrder`). Its home's update saves the crew's work here
 * first (`UpdateSaves`).
 *
 * Nothing is done twice. An order carries an id from what the home saved,
 * and one this conversation already applied is answered as it was, without
 * acting. A callback asks under one id and asks again under it after a drop.
 * What the conversation does is numbered per task and written to the task's
 * outbox before it is sent, one request at a time, and forgotten only once
 * the home keeps it. A turn this computer quit in the middle of ends as
 * `interrupted` at its next start, as a turn on the home ends when the home
 * quits, and each background job's end it had not told yet - an exit the
 * home had not answered, or a job its end cut off, a Claude client's
 * background tasks among them - is told to its home once. So is each
 * background task a Claude client still ran when it ended while this
 * computer ran on.
 */

/** The crewmate tools a conversation here serves by asking its home: those declared in `WORK_TOOL_REQUESTS`. */
const FORWARDED_TOOLS = new Set<string>(Object.keys(APP_TOOL_REQUESTS));
const JOINED_CREW_PROMPT = contractChange("joined-crew-prompt");
/** The home answers what a bare task command shows (`task-command-facts.md`). */
const TASK_COMMAND_FACTS = contractChange("task-command-facts");
/**
 * How long a bare task command waits for the home's facts before it shows
 * its verbs alone: well inside the 60-second process bound and any shell's
 * cap, which would otherwise park the command and answer it busy.
 */
const TASK_COMMAND_FACTS_MS = 5_000;
/** A home that draws an ask's how-to (`secret-ask-how.md`). */
const SECRET_ASK_HOW = contractChange("secret-ask-how");
/** A home that answers a status read of an ask (`secret-ask-status.md`). */
const SECRET_ASK_STATUS = contractChange("secret-ask-status");
/** A home that hands a bring's kept keys to its program here (`secret-bring-uses-elsewhere.md`). */
const SECRET_BRING_USES_ELSEWHERE = contractChange("secret-bring-uses-elsewhere");

type Held = OutboxTask & {
  session: ModelSession | null;
  /** Reopening the home’s side can enable the policy without interrupting this conversation. */
  speed: boolean;
  /**
   * The home's summary rule: its open's, then the newest a prompt carried,
   * read at each prompt so a changed Settings choice applies at the next
   * message (`summary-point.md`); unset keeps the app's own rule.
   */
  compaction?: SessionCompaction | undefined;
  /** The crew's approval mode and review rules the home sent with the open (`crew-approval.md`). */
  approval?: CrewApproval | undefined;
  /** The task's turned-on hooks: its open's, then the newest a prompt carried (`personal-hooks.md`). */
  hooks?: HookRun[] | undefined;
  backend: SessionBackend | null;
  /** The version of the home's personal set the open conversation read, when it read one. */
  personal?: PersonalVersion | undefined;
  /** Lets the version folder the open conversation reads go once it ends (`PersonalCopy.forHome`). */
  releasePersonal?: (() => void) | undefined;
  /** The last Pi shell count sent, so another task's job does not repeat it. */
  jobs: number | undefined;
  /** The job that count last named, so a change of its longest-running job is sent too. */
  jobId: string | undefined;
  /** The app's own reads the open conversation has open, which the home's quiet check may answer (INF-2603). */
  readonly openReads: OpenReads;
  /**
   * Aborted by the home's stop order (`inf:session:abort`), then replaced: it
   * ends every request of this task's tool callbacks and commands still
   * waiting on the home, so an answer that never comes cannot hold an
   * interrupt (INF-7527).
   */
  waits: AbortController;
  /** The account of this computer's own the open conversation is bound to, if it is one. */
  account: string | undefined;
  project?: string | null; // Its newest open's, kept on a reattach (`heldAccountLeavesOut`).
  /** The session the open conversation started over from, until a turn of it finishes (`PlacedState.renewal`). */
  renewal: SessionRenewal | undefined;
  /** The renewal a conversation let go of for the home to open again carries into that open (`holdReopen`). */
  heldRenewal?: SessionRenewal;
  opening: Promise<void> | null;
  unsubscribe: (() => Promise<void>) | null;
  readonly orders: Map<string, unknown>;
  /** Orders run one at a time per task. */
  chain: Promise<unknown>;
  /** Settles once the prompt's turn running here has ended and its end is written. */
  turnOver: Promise<void> | undefined;
  settledPrompt?: { orderId: string; unread: boolean };
  /** The working copy's orders being done now, by id: one asked again waits for the same. */
  copying: Map<string, Promise<unknown>>;
  /** The tool names, instructions and commands this conversation was opened with. */
  opened:
    | {
        tools: readonly string[];
        instructions: string;
        sourceContext: string;
        browser: boolean;
        integrations: boolean;
        load: boolean;
        stops: boolean;
        files: boolean;
        secrets: boolean;
      }
    | undefined;
  /** What the home opened the open conversation with, so a pass that rewrites its files opens it again. */
  spec: PlacedSpec | undefined;
};

/**
 * An open that failed leaving no new conversation here, once any it began
 * was let go (`open-not-opened.md`); `cause` is why it failed.
 */
class NothingOpened extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "NothingOpened";
  }
}

export class SessionHost {
  private readonly held = new Map<string, Held>();
  /** Each task's Secrets uses here, kept across its grants so an intent answers its first use. */
  private readonly secretUses = new Map<string, SecretUsesThere>();
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private stopped = false;
  private closed = false;
  /** Nothing is sent until the home is first in reach, or asks something. */
  private live = false;
  /** Its home's update while it saves the crew's work here. */
  private readonly updates: UpdateSaves<Held>;
  /** What a working copy's order asks of this host (`workingCopyOrder`). */
  private readonly copyHost: WorkingCopyHost<Held>;
  private readonly outbox: SessionHostOutbox;
  private readonly stopHearingOutboxes: () => void;
  /** Every job's end this computer's tasks wait on, and each open Claude client's background tasks. */
  private readonly jobEnds: JobEnds;

  constructor(private readonly options: SessionHostOptions) {
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((line) => console.warn(`[session-host] ${line}`));
    this.outbox = new SessionHostOutbox(options, {
      held: () => this.held.values(),
      now: () => this.now(),
      log: (line) => this.log(line),
      stopped: () => this.stopped,
      live: () => this.live,
      updateHolding: () => this.updates.holding,
      homeTakesAntigravity: () => this.homeTakesAntigravity(),
    });
    this.stopHearingOutboxes = options.tasks.listenToOutboxes({
      synced: (task, through) => {
        const held = this.held.get(task);
        if (!held || through <= held.synced) return;
        held.synced = through;
        this.outbox.pump(held);
      },
      failed: (task, message) =>
        // i18n-exempt: a line in this computer's own log, read in English like its others
        this.log(`could not keep ${task ?? "the tasks"}'s events yet: ${message}`),
    });
    this.jobEnds = new JobEnds({
      store: options.tasks.jobRowStore,
      tell: (end) => this.tellJobEnd(end),
      now: () => this.now(),
      log: (line) => this.log(line),
    });
    this.updates = new UpdateSaves({
      held: this.held,
      stopped: () => this.stopped,
      busy: (held) => conversationBusy(this.facts(held)),
      writeOut: (held) => this.outbox.writeOut(held),
      flushed: (held) => this.outbox.flushed(held),
      log: (line) => this.log(line),
      updateReturnMs: options.updateReturnMs,
    });
    this.copyHost = {
      copies: options.copies,
      tasks: options.tasks,
      hold: (task) => this.hold(task),
      remember: (held, orderId, answer) => this.remember(held, orderId, answer),
      busy: (held) => conversationBusy(this.facts(held)),
      releaseConversation: (held) => this.releaseConversation(held),
    };
    // A turn left running by a quit, or a crash, ended then: say so first.
    for (const task of options.tasks.list()) {
      const held = this.load(task);
      // The quit cut the turn its home's update was stopping: the save's.
      if (held.state.updateStop === "stopping") {
        held.state = { ...held.state, updateStop: "stopped" };
        this.outbox.writeOut(held);
      }
      if (held.state.running) {
        this.interruptNumberedTurn(held, options.lastRunEndedUnexpectedly);
        this.outbox.writeOut(held);
      }
      this.interruptContinuation(held, options.lastRunEndedUnexpectedly);
    }
    // No conversation is open yet, so no job of this run is: each row is a
    // job the last run's end cut off, or an end the home had not answered.
    this.jobEnds.recover();
  }

  /** Answers one order the home asked (src/shared/work.ts), or throws why not. */
  async answer(channel: string, args: unknown): Promise<unknown> {
    if (this.stopped) throw new Error("This computer is stopping.");
    if (!isWorkOrderChannel(channel))
      throw new Error(`${channel} is not a request this computer answers.`);
    const parsed = workOrders[channel].request.safeParse(args);
    if (!parsed.success) throw new Error(`Rejected ${channel}: malformed request`);
    this.live = true;
    return this.order(channel, parsed.data);
  }

  /**
   * The home is in reach again: whatever it has not taken goes now. A home
   * that restarted holds only what it kept, so the events after its `kept`
   * go again; one that only lost the connection skips the ones it has.
   */
  reached(): void {
    this.live = true;
    for (const held of this.held.values()) {
      held.refused = false;
      held.through = Math.min(held.through, held.state.kept);
      this.outbox.pump(held);
    }
  }

  /** A task's key as its home last opened its conversation here; null before that. */
  taskKeyOf(task: string): string | null {
    return this.held.get(task)?.spec?.taskKey ?? null;
  }

  jobsChanged(): void {
    if (this.stopped) return;
    for (const held of this.held.values()) this.recordJobs(held);
  }

  private recordJobs(held: Held, snapshot = false): void {
    if (!held.session || held.state.closed || held.backend !== "pi") return;
    const count = this.options.runningJobCount?.(held.task);
    if (count === undefined) return;
    // The home cannot see these jobs, so the count names the oldest one
    // for its words about it.
    const oldest = count > 0 ? this.options.oldestRunningJob?.(held.task) : undefined;
    if (!snapshot && count === held.jobs && oldest?.jobId === held.jobId) return;
    held.jobs = count;
    held.jobId = oldest?.jobId;
    this.record(held, {
      type: "background_work_changed",
      count,
      ...(oldest ? { job: { id: oldest.jobId, command: oldest.command } } : {}),
    });
  }

  /**
   * A background job a crewmate's shell started here ended: its home hears
   * it as a wake (`JobEnds`).
   */
  jobExit(exit: JobExit): void {
    this.jobEnds.exited(exit);
  }

  /**
   * Tells the home a job's end, the one its crewmate waits for, under the
   * job's own call id, which the home keeps once (`JobEnds`). A closed or
   * removed conversation has nobody waiting. The end is worded for what
   * the home's contract reads (`jobEndForHome`).
   */
  private tellJobEnd(end: JobExit): Told | Promise<Told> {
    const held = this.held.get(end.ownerId);
    if (!held || held.removed || held.state.closed) return "refused";
    // A job's end is its own request: it carries no tool's cancellation,
    // so a tool that started the job cannot withdraw the end.
    return this.call(held, "inf:work:job-exit", {
      callId: `job:${end.jobId}`,
      exit: jobEndForHome(end, this.options.homeVersion?.() ?? null, this.options.homeChanges?.()),
    }).then(
      (): Told => "kept",
      (error: unknown): Told => {
        // Only the home's own refusal lets the row go. Anything else is
        // unanswered - this computer stops, or the request's deadline
        // withdrew it (`withDeadline` rewraps both) - and its row stays for
        // the next start.
        if (this.stopped || !(error instanceof HomeRefusalError)) return "later";
        this.log(`a job's end was refused: ${messageOf(error)}`);
        return "refused";
      },
    );
  }

  /**
   * This computer is stopping, before its link to the home closes: an
   * answer or refusal the link's close brings reads as the stop's, never
   * as the home's, and nothing waits any longer for events the pump will
   * not send.
   */
  stopping(): void {
    this.stopped = true;
    for (const held of this.held.values())
      for (const flush of held.flushes.splice(0)) flush.reject(new HomeLinkStoppedError(false));
  }

  /** The first mate arriving here takes this computer's work over (`UpdateSaves.saveForHandOver`). */
  saveForHandOver(limitMs: number): Promise<void> {
    return this.updates.saveForHandOver(limitMs);
  }

  /**
   * This computer stops: every conversation lets go, a running turn ends
   * as `interrupted`, and what is not on disk is written.
   */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.stopping();
    this.outbox.clearWriteTimer();
    this.updates.close();
    const sessions: ModelSession[] = [];
    for (const held of this.held.values()) {
      if (held.state.running) {
        this.interruptNumberedTurn(held);
      }
      this.interruptContinuation(held);
      await held.unsubscribe?.();
      held.unsubscribe = null;
      // The client's background tasks end with it: their rows say this stop
      // killed them, for the next start to tell.
      this.jobEnds.clientStopping(held.task);
      if (held.session) sessions.push(held.session);
      held.session = null;
      this.outbox.writeOut(held);
    }
    for (const session of sessions) session.dispose();
    await Promise.all(sessions.map((session) => session.closed().catch(() => undefined)));
    // Every event recorded is on disk before the stop ends.
    await this.options.tasks.closeOutboxes();
    this.stopHearingOutboxes();
  }

  private async order<C extends WorkOrderChannel>(
    channel: C,
    request: WorkOrderRequest<C>,
  ): Promise<WorkOrderResponse<C>> {
    if (channel === "inf:session:roster") return this.roster() as WorkOrderResponse<C>;
    if (channel === WORK_SAVE_ORDER) {
      if (!this.homeTakesAntigravity()) checkAntigravitySave(this.held.values());
      return this.updates.saveForUpdate() as Promise<WorkOrderResponse<C>>;
    }
    if (channel === WORK_RELEASE_ORDER)
      return this.updates.releaseUpdate() as Promise<WorkOrderResponse<C>>;
    if (channel === "inf:session:personal")
      return keepOrdered(this.options.personal, request as never) as WorkOrderResponse<C>;
    // Outside the task's order of orders: an order waiting on the stuck turn never holds it.
    if (channel === "inf:session:answer-reads") {
      const [ask] = request as WorkOrderRequest<"inf:session:answer-reads">;
      const answered = (this.held.get(ask.task)?.openReads.answer(ask.through) ?? []).map(
        (read) => ({ tool: read.tool, waitedMs: Math.max(0, this.now() - read.since) }),
      );
      return { answered: answered.slice(0, 100) } as WorkOrderResponse<C>;
    }
    const [fields] = request as [{ task: string; orderId?: string }];
    if (channel === "inf:session:copy") {
      const [copy] = request as WorkOrderRequest<"inf:session:copy">;
      if (copy.refresh) await this.held.get(copy.task)?.session?.recordPath({ refresh: true });
      return this.options.tasks.copy(copy.task, copy.from) as WorkOrderResponse<C>;
    }
    if (channel === "inf:session:source-file") {
      const [piece] = request as WorkOrderRequest<"inf:session:source-file">;
      return this.options.tasks.sourceFile(piece) as Promise<WorkOrderResponse<C>>;
    }
    if (channel === "inf:working-copy:revision")
      return workingCopyOrder(this.copyHost, channel, request).then((answer) =>
        revisionFor(answer, this.options.homeChanges?.()),
      ) as Promise<WorkOrderResponse<C>>;
    if (channel.startsWith("inf:working-copy:"))
      return workingCopyOrder(this.copyHost, channel, request) as Promise<WorkOrderResponse<C>>;
    const held = this.hold(fields.task);
    // A new order is news from the home: what it refused before goes again.
    held.refused = false;
    const run = held.chain.then(async () => {
      try {
        return await this.act(held, channel, request);
      } finally {
        await this.eventsBeforeAnswer(held);
      }
    });
    held.chain = run.catch(() => undefined);
    return run as Promise<WorkOrderResponse<C>>;
  }

  /**
   * An order's answer goes after the events it recorded, on disk and asked
   * of the home: the home reads an answer with what came before it, such as
   * the conversation an outside-data deletion opened again. A write that
   * fails does not hold the answer (`OutboxWriter.idle`).
   */
  private async eventsBeforeAnswer(held: Held): Promise<void> {
    if (held.removed) return;
    this.outbox.writeEvents(held);
    await this.options.tasks.outboxWritten(held.task);
  }

  private async act(held: Held, channel: WorkOrderChannel, request: unknown): Promise<unknown> {
    const [fields] = request as [{ orderId: string }];
    // Applied before: answered as it was, and nothing is done again.
    // A pending temporary-folder removal is not final, so it is tried again.
    if (channel !== "inf:session:open" && held.orders.has(fields.orderId)) {
      const remembered = held.orders.get(fields.orderId) as { status?: string } | undefined;
      if (!(channel === "inf:session:clean-temp" && remembered?.status === "pending")) {
        return remembered;
      }
      held.orders.delete(fields.orderId);
    }
    let answer: unknown;
    switch (channel) {
      case "inf:session:open": {
        const [open] = request as WorkOrderRequest<"inf:session:open">;
        try {
          const state = await this.open(held, open.spec);
          return state ? { state } : { needsOpen: true };
        } catch (caught) {
          // One that left no new conversation here says so, when asked, so
          // the home may pass its model over (`open-not-opened.md`).
          if (open.spec.notOpened && caught instanceof NothingOpened)
            return caught.cause instanceof UseOnLeftOut
              ? { notOpened: caught.message, leftOut: true }
              : { notOpened: caught.message };
          throw caught instanceof NothingOpened ? caught.cause : caught;
        }
      }
      case "inf:session:prompt": {
        const [prompt] = request as WorkOrderRequest<"inf:session:prompt">;
        if (prompt.compaction) held.compaction = prompt.compaction;
        // Every prompt carries the approval as it is now; none means Full
        // access with no review rules, as from a home before the change.
        held.approval = prompt.approval;
        refuseSessionPrompt(held.backend, this.options.policy?.(), this.options.homeChanges?.());
        // Likewise its hooks: none is Hooks off, or a home before the change.
        held.hooks = prompt.hooks;
        const leftOut = await heldAccountLeavesOut(this.options.accounts, held);
        answer = this.prompt(held, prompt.orderId, prompt.text, prompt.images, leftOut);
        break;
      }
      case "inf:session:steer": {
        const [steer] = request as WorkOrderRequest<"inf:session:steer">;
        const session = this.conversation(held);
        // A turn that ended took nothing: the home puts the words back on its
        // lane. Whether one runs is the live session's answer, so a turn the
        // crewmate carries on by itself takes them too (INF-2603).
        if (!held.state.running && !session.isStreaming()) answer = { delivered: false };
        else {
          // The app's own input goes ahead of the steers still queued
          // (`steer-first.md`), where this session can put it there.
          if (steer.first && session.steerFirst) await session.steerFirst(steer.text, steer.images);
          else await session.steer(steer.text, steer.images, steer.orderId);
          answer = { delivered: true };
        }
        break;
      }
      case "inf:session:abort": {
        const [abort] = request as WorkOrderRequest<"inf:session:abort">;
        // Nothing open: nothing to do, now or when asked again.
        if (!held.session) return { ok: true };
        // The turn is told to stop before its waiting tools answer, so the
        // model does not take their answers as a reason to go on.
        const session = held.session;
        const stopping = session.abort(abort.failure);
        held.waits.abort();
        held.waits = new AbortController();
        await stopping;
        const promptUnread = !abort.promptOrderId
          ? undefined
          : held.state.running?.orderId === abort.promptOrderId
            ? (session.hasUnreadPrompt?.() ?? false)
            : held.settledPrompt?.orderId === abort.promptOrderId
              ? held.settledPrompt.unread
              : undefined;
        answer = { ok: true, ...(promptUnread !== undefined ? { promptUnread } : {}) };
        break;
      }
      case "inf:session:detach": {
        const [detach] = request as WorkOrderRequest<"inf:session:detach">;
        if (!held.session) return { ok: true, letGo: true };
        // A conversation in a turn, or carrying on by itself, keeps its client;
        // the idle form also keeps one whose client runs background work.
        if (keepsClient(this.facts(held), detach.idle === true)) {
          answer = { ok: true, letGo: false };
          break;
        }
        await held.session.detach();
        answer = { ok: true, letGo: true };
        break;
      }
      case "inf:session:close": {
        const [close] = request as WorkOrderRequest<"inf:session:close">;
        const wasClosed = held.state.closed;
        const closeAndSweep = async () => {
          await this.closeTask(held);
          // Its stops run, and the programs holding its folders end, once its
          // conversation and commands are gone and before its folders go
          // (docs/leftover-programs.md, "On a computer that runs work").
          return !wasClosed && this.options.leftovers
            ? await this.options.leftovers(held.task, close).catch((error: unknown) => {
                this.options.log?.(
                  `could not stop what ${held.task} left running: ${error instanceof Error ? error.message : String(error)}`,
                );
                return undefined;
              })
            : undefined;
        };
        const leftovers =
          !wasClosed && this.options.closing
            ? await this.options.closing(held.task, closeAndSweep)
            : await closeAndSweep();
        answer = { ok: true, ...(leftovers ? { leftovers } : {}) };
        break;
      }
      case "inf:session:clean-files":
      case "inf:session:clean-temp": {
        if (held.session || held.opening || held.state.running || !held.state.closed)
          throw new Error("This task's conversation is not closed here yet.");
        // With a keep, the files move into this computer's kept-files folder instead (`kept-files-there.md`).
        const [{ keep }] = request as WorkOrderRequest<"inf:session:clean-files">;
        answer = await (channel === "inf:session:clean-files"
          ? this.options.tasks.removeLeftovers(held.task, keep)
          : this.options.tasks.removeOwnedTemp(held.task, keep));
        break;
      }
      case "inf:session:remove":
        // Nothing is remembered: its orders go with its folder, and asked
        // again it finds nothing left to remove.
        await this.removeTask(held);
        return { ok: true };
      case "inf:session:delete-outside": {
        // Nothing is remembered: asked again, it finds nothing left to replace.
        const [asked] = request as WorkOrderRequest<"inf:session:delete-outside">;
        return this.deleteOutside(held, asked);
      }
      default:
        throw new Error(`${channel} is not a request this computer answers.`);
    }
    this.remember(held, fields.orderId, answer);
    return answer;
  }

  /** An applied order and its answer, kept for this conversation's life. */
  private remember(held: Held, orderId: string, answer: unknown): void {
    if (held.orders.has(orderId)) return;
    held.orders.set(orderId, answer);
    this.options.tasks.applied(held.task, orderId, answer);
  }

  private homeTakesAntigravity(): boolean {
    return listsChange(this.options.homeChanges?.(), ANTIGRAVITY_ON_COMPUTERS);
  }

  private roster(): WorkOrderResponse<"inf:session:roster"> {
    const open = [...this.held.values()].filter((held) => held.session).map((held) => held.task);
    const copies = this.options.copies;
    const tasks = new Set([
      ...this.options.tasks.list(),
      ...open,
      ...(copies?.list() ?? []),
      ...(copies?.leftovers() ?? []),
    ]);
    const personal = this.options.personal?.held();
    return {
      tasksDir: this.options.tasks.tasksDir,
      ...(copies ? { worktreesDir: copies.worktreesDir } : {}),
      ...(this.options.commands
        ? { taskCommands: true, browsers: this.options.commands.keepsBrowserEngine !== false }
        : {}),
      ...(personal ? { personal } : {}),
      tasks: [...tasks].sort().map((task) => {
        const held = this.hold(task);
        const state =
          held.session && (held.backend !== "antigravity" || this.homeTakesAntigravity())
            ? this.stateOf(held)
            : undefined;
        const account = held.account ?? held.state.account;
        return {
          task,
          open: state !== undefined,
          closed: held.state.closed,
          ...(held.state.running
            ? { running: { turn: held.state.running.turn, orderId: held.state.running.orderId } }
            : {}),
          seq: held.state.seq,
          ...(state ? { state } : {}),
          ...(account ? { accountId: account } : {}),
          ...(copies ? { workingCopy: copies.has(task) || copies.leftover(task) } : {}),
        };
      }),
    };
  }

  /**
   * Opens the task's conversation from `spec`. A `reattach` open keeps only
   * the conversation held, running or idle with the same contract, and
   * otherwise opens nothing and answers undefined, so the home routes the
   * new conversation first (`reattach-only-open.md`).
   */
  private async open(held: Held, spec: PlacedSpec): Promise<PlacedState>;
  private async open(
    held: Held,
    spec: PlacedSpec,
    reattach: boolean,
  ): Promise<PlacedState | undefined>;
  private async open(
    held: Held,
    spec: PlacedSpec,
    reattach = spec.reattach === true,
  ): Promise<PlacedState | undefined> {
    if (held.state.closed)
      throw new Error("This task's conversation was closed here, so it opens no more.");
    if (
      (spec.binding.backend === "antigravity" || held.backend === "antigravity") &&
      !this.homeTakesAntigravity()
    ) {
      if (reattach) return undefined;
      throw new Error(m.commandHomeUpdate());
    }
    const sourceFacts = sourceContext(await this.options.source?.(), spec.homeSource);
    if (this.stopped) throw new Error("This computer is stopping.");
    held.speed = spec.speed === true;
    held.compaction = spec.compaction;
    held.approval = spec.approval;
    held.hooks = spec.hooks;
    if (held.opening) await held.opening;
    held.project = spec.binding.project;
    const excluded = await heldAccountLeavesOut(this.options.accounts, held);
    const moved = () => excluded || this.contractMoved(held, spec, sourceFacts, !reattach);
    if (held.session) {
      // An idle conversation whose named tools, instructions or model
      // changed, because the home reopened it for a contract this computer
      // now speaks or routed it off a model that left, or whose account's Use on here now leaves
      // its project out, lets go and opens again, so a version-gated tool arrives without a
      // restart here. A turn in progress keeps the tools it started with, and so does one its crewmate carries on by itself:
      // closing it would cut that turn and lose what it still sends, such
      // as a report waiting for the home. Its answer says it still streams,
      // and the home asks again once the turn ends (INF-2332). A reattach
      // keeps a held conversation on whatever model it runs, and answers it.
      // A fresh open never answers the one held: an idle one is let go of
      // and a new one opens, and one still in a turn opens nothing yet, so
      // the home asks again (`fresh-open.md`).
      if (spec.fresh && !reattach) {
        if (conversationBusy(this.facts(held)))
          throw new Error(
            "This task's conversation is still in a turn here, so its new one opens once that ends.",
          );
      } else if (conversationBusy(this.facts(held)) || !moved()) {
        this.recordJobs(held, true);
        return this.stateOf(held);
      }
      if (reattach) return undefined;
      await this.releaseConversation(held);
    } else if (reattach) return undefined;
    // Set while a conversation that began may still be held here.
    let lingering = false;
    let state: PlacedState | undefined;
    const opening = (async () => {
      // This computer's own policy, as it is at the open and at each turn, holds what the home
      // sent, the strictest winning (docs/managed-policy.md, "On every computer").
      const ownPolicy = () => this.options.policy?.() ?? NO_POLICY;
      const own = ownPolicy();
      refuseSessionOpen(spec, held.approval, own, this.options.homeChanges?.());
      const binding = await this.options.bind(spec.binding, spec.model);
      const factory = this.options.factories[binding.backend];
      if (!factory) throw new Error(`This computer holds no ${binding.backend} conversations.`);
      if (this.options.copies && !this.options.copies.has(held.task))
        throw new Error("This task has no working copy here yet.");
      const folders = this.options.tasks.ensure(held.task);
      // Read before the personal copy and the granted commands: it fails
      // closed, and only a failed factory.open below releases the personal
      // copy's reader.
      const commitName = await this.options.commitName?.(folders.work, held.task);
      const instructions = `${spec.instructions}\n${sourceFacts}`;
      // This computer's own policy adds to what the home read for the task:
      // with personal resources off here, neither the kept copy nor this
      // user's own home folder is read (docs/managed-policy.md).
      const personalResources =
        spec.personalResources === undefined
          ? undefined
          : spec.personalResources && !own.disablePersonalResources;
      const noClaudePluginSkills = spec.noClaudePluginSkills || own.disableClaudePluginSkills;
      const noRepositorySkills = spec.noRepositorySkills || own.disableRepositorySkills;
      const personal = personalResources
        ? this.options.personal?.forHome(this.options.homeChanges?.() ?? null)
        : undefined;
      // Pi records belong to this task's sessions folder, never a path a
      // home cached before an update. Claude's token is its session id.
      const token =
        spec.resume && binding.backend === "pi"
          ? join(folders.sessions, basename(spec.resume))
          : spec.resume;
      const resume = crewmateResume(token, binding.backend);
      // Its own browser, here beside its shell, when the home says it has
      // one, and its integrations and the files on the captain's other
      // computers, asked of the home, when it says it reaches them.
      // An unsafe data reader has no shell, so none of the commands that ride
      // it are granted (docs/agents-reach.md, "An unsafe data reader").
      const granted =
        !spec.fenced &&
        (spec.browser || spec.integrations || spec.load || spec.files || spec.secrets || spec.stops)
          ? this.options.commands?.grant(held.task, {
              browser: spec.browser === true,
              ...(spec.load ? { load: true } : {}),
              ...(spec.stops ? { stops: true, keeps: spec.keeps } : {}),
              ...(spec.integrations
                ? { integrations: integrationsCommand(this.asks(held), this.options.homeChanges) }
                : {}),
              ...(spec.files ? { files: filesCommand(this.asks(held)) } : {}),
              ...(spec.secrets ? { secretsCatalog: secretsCommand(this.asks(held)) } : {}),
              // Its uses, decided by the home and run here (docs/secrets.md, "On a computer that runs work").
              ...(spec.secrets && spec.secretUses && this.options.secretRunsDir
                ? { secrets: this.secretUsesOf(held, this.options.secretRunsDir, spec) }
                : {}),
            })
          : undefined;
      // Served commands, the home's prompt names them, and so do the tools'
      // descriptions their help reads and the grant its command processes
      // render in (docs/axi-commands.md, "The switch").
      const commands =
        spec.appCommands === true &&
        !spec.fenced &&
        this.options.commands?.grantAppTools !== undefined;
      const words = appToolWordsFor(commands);
      const hosted = conversationHostedTools(this.options, spec, {
        ask: (channel, args) => this.call(held, channel, { callId: randomUUID(), ...args }),
        log: (line) => this.log(line),
        ...{ taskId: held.task, binding, cwd: folders.work, taskFolder: folders.root },
      });
      // An answer too long to read whole is saved here, beside its shell.
      const bound = serveAnswerFiles(
        held.openReads.serve(
          bindTools(
            (
              this.options.tools ??
              crewmateToolsFor(words).filter(
                (tool) => FORWARDED_TOOLS.has(tool.name) || hosted.runsHere(tool.name),
              )
            ).filter((tool) => spec.tools.includes(tool.name)),
            {
              ...toolCallbacks(this.asks(held), folders, this.options),
              ...(granted?.browser ? { browser: granted.browser } : {}),
              ...hosted.callbacks,
            },
          ),
        ),
        folders.temp,
      );
      const split = commands ? splitAppCommands(bound) : undefined;
      const tools = split ? split.kept : bound;
      // Grant the forwarded bound app tools to this computer's AxiChannel so
      // the bridged task commands work here too (panel tools stay home-only).
      const bridged = spec.fenced
        ? []
        : split
          ? split.commands
          : bound.filter((tool) => isBridgedAppTool(tool.name));
      const appShell =
        bridged.length > 0
          ? withAppToolWords(words, () =>
              this.options.commands?.grantAppTools?.(
                held.task,
                bridged,
                listsChange(this.options.homeChanges?.(), TASK_COMMAND_FACTS)
                  ? (command) => this.taskCommandFacts(held, command)
                  : undefined,
              ),
            )
          : undefined;
      const baseShell = appShell ?? granted?.shell;
      const sessionSpec: SessionSpec = {
        machine: LOCAL_MACHINE_ID,
        owner: held.task,
        cwd: folders.work,
        binding,
        ...(spec.model ? { model: spec.model } : {}),
        speed: {
          requested: async (model) =>
            held.speed
              ? crewSpeedSchema.parse(
                  await this.call(held, "inf:work:speed", {
                    callId: randomUUID(),
                    model: { provider: model.provider, id: model.id },
                  }),
                )
              : "standard",
          record: (model, selection) => {
            if (!held.speed) return;
            void this.call(held, "inf:work:speed-note", {
              callId: randomUUID(),
              model: { provider: model.provider, id: model.id },
              selection,
            }).catch((error: unknown) =>
              this.log(`speed could not be recorded: ${messageOf(error)}`),
            );
          },
        },
        thinking: {
          level: spec.thinking.level,
          ...(spec.thinking.quick ? { quick: true } : {}),
        },
        instructions: { base: instructions },
        ...(spec.runbookSkills ? { runbookSkills: spec.runbookSkills } : {}),
        ...(personalResources !== undefined ? { personalResources } : {}),
        ...(personal ? { personalRoot: personal.root } : {}),
        ...(noClaudePluginSkills ? { noClaudePluginSkills: true as const } : {}),
        ...(noRepositorySkills ? { noRepositorySkills: true as const } : {}),
        builtins: "coding",
        // The fence this computer's own factories build, as the home's (`fenced-reader.md`).
        ...(spec.fenced ? { fenced: true as const } : {}),
        tools,
        ...(hosted.providerSearch !== undefined ? { providerSearch: hosted.providerSearch } : {}),
        ...(commitName
          ? { shell: withCommitName(baseShell, commitName) }
          : baseShell
            ? { shell: baseShell }
            : {}),
        ...(spec.load && granted ? { load: true } : {}),
        shape: {
          turns: "rolling",
          record: {
            dir: folders.sessions,
            ...(resume ? { resume } : {}),
            // Stamped here, on the tools this computer serves.
            stamp: crewmateContractStamp(instructions, tools),
          },
        },
        bounds: { request: { retries: spec.retries ?? CREWMATE_RETRIES } },
        compaction: () => held.compaction ?? SESSION_COMPACTION,
        approval: () => sessionPolicy({ approval: held.approval }, ownPolicy()).approval,
        ...homeCrewHooks(
          this.options.homeChanges?.(),
          held,
          this.options.personal?.root(),
          ownPolicy,
        ),
        ...homeActionGate(this.options.homeChanges?.(), (channel, fields, signal) =>
          this.call(held, channel, fields, signal),
        ),
      };
      let session: ModelSession;
      try {
        session = await factory.open(sessionSpec);
      } catch (caught) {
        personal?.release();
        throw caught;
      }
      // An open that fails once its conversation began lets it go, and says
      // it left nothing new here only once that let-go is over.
      try {
        if (this.stopped) throw new Error("This computer is stopping.");
        held.session = session;
        held.releasePersonal = personal?.release;
        held.opened = {
          tools: spec.tools,
          instructions: spec.instructions,
          sourceContext: sourceFacts,
          browser: spec.browser === true,
          integrations: spec.integrations === true,
          load: spec.load === true,
          stops: spec.stops === true,
          files: spec.files === true,
          secrets: spec.secrets === true,
        };
        held.spec = spec;
        held.personal = personal?.held;
        held.backend = binding.backend;
        held.account = this.options.accounts?.of(binding);
        held.state = { ...held.state, account: held.account };
        this.outbox.writeOut(held);
        held.renewal = session.takeRenewal() ?? held.heldRenewal;
        held.heldRenewal = undefined;
        held.unsubscribe = await followCompletions(
          session,
          (event) => {
            // Work was admitted on this home's major, which includes folds:
            // its crewmate's directions go again.
            if (event.type === "context_compacted") {
              this.record(held, {
                type: "context_compacted",
                ...(event.turn ? { turn: event.turn } : {}),
              });
              return;
            }
            // A cut-off is a fact about the account that served the turn: this
            // computer's own, kept in its own store and never the home's.
            if (event.type === "turn_failed") {
              if (held.state.running) {
                held.state = { ...held.state, running: { ...held.state.running, failure: event } };
                this.outbox.writeOut(held);
              }
              if (event.cutOff && held.account)
                this.options.accounts?.noteCutOff(held.account, event.cutOff);
            }
            if (event.type === "background_work_changed") {
              // The home hears the count, as before; the tasks stay here.
              this.record(held, { type: "background_work_changed", count: event.count });
              // A client that ended (`count` unknown) took what it ran with it.
              if (event.count === undefined) this.jobEnds.clientEnded(held.task);
              else if (!held.state.closed) this.jobEnds.clientNamed(held.task, event.tasks);
              return;
            }
            this.record(held, event);
            // A turn its crewmate carries on by itself while the save holds stops too.
            if (event.type === "continuation_started") this.updates.carriedOn(held);
          },
          this.now,
          // The work major includes owner-only completed-operation observations.
          true,
          join(folders.root, "completions.sqlite"),
        );
        if (this.stopped) throw new Error("This computer is stopping.");
        this.recordJobs(held, true);
        state = this.stateOf(held);
      } catch (caught) {
        lingering = true;
        if (held.session === session) await this.releaseConversation(held);
        else {
          session.dispose();
          personal?.release();
        }
        lingering = false;
        throw caught;
      }
    })();
    held.opening = opening;
    try {
      await opening;
    } catch (caught) {
      throw lingering ? caught : new NothingOpened(caught);
    } finally {
      held.opening = null;
    }
    return state as PlacedState;
  }

  /**
   * Whether this open names tools or instructions the held conversation was
   * not opened with, a model it does not run, or an account of this computer's other
   * than the one it is bound to: the home routed it again off a model that
   * left every level, or off an account that does not serve it (docs/routing.md),
   * and an idle conversation opens again on the new one. Without
   * `withModel`, only the rest is compared.
   */
  private contractMoved(
    held: Held,
    spec: PlacedSpec,
    sourceFacts: string,
    withModel = true,
  ): boolean {
    const opened = held.opened;
    if (!opened) return false;
    const key = (model: { provider: string; id: string } | undefined) =>
      model ? `${model.provider}/${model.id}` : "";
    // The model the held conversation runs, as it says - one that says none
    // runs no model asked - when a model is asked; and the account it is
    // bound to, or none.
    const running = spec.model ? held.session?.modelRef() : held.spec?.model;
    return (
      (withModel &&
        (key(running) !== key(spec.model) ||
          (this.options.accounts !== undefined &&
            spec.binding.accountId !== undefined &&
            spec.binding.accountId !== held.account))) ||
      !sameNames(opened.tools, spec.tools) ||
      opened.instructions !== spec.instructions ||
      opened.sourceContext !== sourceFacts ||
      opened.browser !== (spec.browser === true) ||
      opened.integrations !== (spec.integrations === true) ||
      opened.load !== (spec.load === true) ||
      opened.stops !== (spec.stops === true) ||
      opened.files !== (spec.files === true) ||
      opened.secrets !== (spec.secrets === true)
    );
  }

  /**
   * Replaces the words from outside this conversation holds, once due
   * (`inf:session:delete-outside`; docs/helper.md, "Words from outside"):
   * its record and the Claude client's own files for it, only between its
   * turns and with nothing of its client's own still running. One open here
   * is let go of first, so no writer holds its files and nothing of them
   * stays in memory, and opened again from them as the home opened it.
   * The files from outside it names go from the hand-over folder first.
   */
  private async deleteOutside(
    held: Held,
    asked: WorkOrderRequest<"inf:session:delete-outside">[0],
  ): Promise<WorkOrderResponse<"inf:session:delete-outside">> {
    if (held.removed) return { status: "unchanged", files: [] };
    const folders = this.options.tasks.folders(held.task);
    // Files from outside in its hand-over folder go first, whatever its conversation is doing.
    for (const file of asked.files ?? [])
      await rm(join(folders.temp, HANDOVER_IN_DIR_NAME, file), { force: true });
    if (conversationWorking(this.facts(held))) return { status: "waiting", files: [] };
    const rule = dueRule(asked.kinds);
    const token = held.session ? crewmateResumeToken(held.session.resume()) : undefined;
    const claude = this.options.claudeConfigDirs?.();
    const files = conversationFiles(
      { dir: folders.sessions, ...(token ? { token } : {}), cwd: folders.work },
      claude ? new ClaudeFiles(claude, true) : undefined,
    );
    const due: DueFile[] = [];
    const kept = keptWrites();
    for (const file of files) {
      const found = await dueIn(file, rule, asked.legacy, undefined, kept);
      if (found) due.push(found);
    }
    if (due.length === 0) return { status: "unchanged", files: [] };
    // A turn may have started while the files were read.
    if (conversationWorking(this.facts(held))) return { status: "waiting", files: [] };
    const session = held.session;
    const reopen =
      session && held.spec
        ? { spec: held.spec, resume: crewmateResumeToken(session.resume()), renewal: held.renewal }
        : undefined;
    if (session) await this.releaseConversation(held);
    const { changed, replaced } = rewriteSessionRecords(folders.sessions, due, rule, asked.legacy);
    let state: PlacedState | undefined;
    // The home opens it again itself, after routing it (`reattach-only-open.md`).
    if (reopen && asked.holdReopen) {
      held.heldRenewal = reopen.renewal;
      return { status: replaced > 0 ? "changed" : "unchanged", files: changed, reopen: true };
    }
    if (reopen) {
      try {
        state = await this.open(held, {
          ...reopen.spec,
          ...(reopen.resume ? { resume: reopen.resume } : {}),
        });
        // The session it started over from earlier still stands until a turn of it finishes.
        held.renewal ??= reopen.renewal;
      } catch (error) {
        this.log(`${held.task}'s conversation did not open again: ${messageOf(error)}`);
      }
    }
    return {
      status: replaced > 0 ? "changed" : "unchanged",
      files: changed,
      ...(state ? { state } : {}),
    };
  }

  /**
   * What this computer knows of the conversation now, for the rules both
   * sides share (`conversationBusy`). Its live session follows Claude's or
   * Pi's own start and stop signals (INF-2332), so it answers for a
   * prompt's turn and for a turn the crewmate carries on by itself alike. A
   * prompt's turn this computer started counts from its start until its end
   * is written (`running`), which covers the moment between the session
   * settling and that end.
   */
  private facts(held: Held): ConversationFacts {
    return {
      opening: held.opening !== null,
      turn: held.state.running !== undefined,
      streaming: held.session?.isStreaming() === true,
      clientTasks: this.jobEnds.clientTasks(held.task).size,
    };
  }

  private async releaseConversation(held: Held): Promise<void> {
    await held.unsubscribe?.();
    held.unsubscribe = null;
    // A carried-on turn the home was told of ends with the session, after
    // this stopped listening: the home hears that end from here.
    this.interruptContinuation(held);
    const session = held.session;
    held.session = null;
    held.opened = undefined;
    held.renewal = undefined;
    held.backend = null;
    if (!session) return;
    this.jobEnds.clientEnded(held.task);
    session.dispose();
    await session.closed().catch(() => undefined);
    held.releasePersonal?.();
    held.releasePersonal = undefined;
  }

  private prompt(
    held: Held,
    orderId: string,
    text: string,
    images: WorkOrderRequest<"inf:session:prompt">[0]["images"],
    leftOut = false,
  ): { turn: number } {
    const session = this.conversation(held);
    if (held.state.running) throw new Error("A turn is already running here.");
    const turn = held.state.turn + 1;
    held.state = {
      ...held.state,
      turn,
      running: { turn, orderId },
    };
    this.record(held, { type: "turn_started", turn, orderId });
    this.outbox.writeOut(held);
    // Kept before the turn starts: asked again after a quit here, it is
    // answered and never started twice; that turn ended `interrupted`.
    this.remember(held, orderId, { turn });
    // No model takes the turn while its account's Use on here leaves the project out (the home
    // lets it go), or while the home updates this computer (it sends the words again after).
    if (leftOut || this.updates.holding) {
      const why = leftOut ? LEFT_OUT_HERE : new StoppedBeforeStartError().message;
      this.ended(held, turn, "failed", why, leftOut ? "leftOut" : true);
      return { turn };
    }
    const join = listsChange(this.options.homeChanges?.(), JOINED_CREW_PROMPT);
    const prompting =
      join && session.promptOrJoin
        ? session.promptOrJoin(text, images, orderId)
        : session.prompt(text, images, orderId);
    held.turnOver = prompting.then(
      (read) =>
        this.ended(held, turn, "done", undefined, undefined, read === "unread" || undefined),
      (error: unknown) =>
        this.ended(
          held,
          turn,
          "failed",
          messageOf(error),
          error instanceof StoppedBeforeStartError || undefined,
        ),
    );
    return { turn };
  }

  private ended(
    held: Held,
    turn: number,
    outcome: "done" | "failed",
    error?: string,
    unstarted?: true | "leftOut",
    promptUnread?: true,
  ): void {
    // Closed, or this computer stopped, first: that turn already ended.
    const running = held.state.running;
    if (running?.turn !== turn || !held.session) return;
    const undelivered = held.session.takeUndeliveredSteers();
    const unread = promptUnread === true || unstarted === "leftOut";
    held.settledPrompt = { orderId: running.orderId, unread };
    held.state = { ...held.state, running: undefined };
    // The home told the crewmate why with this turn's prompt, so a home
    // that opens it again later hears of no move.
    if (outcome === "done") held.renewal = undefined;
    this.record(held, {
      type: "turn_ended",
      turn,
      outcome,
      ...(error !== undefined ? { error } : {}),
      ...(unstarted ? { unstarted: true as const } : {}),
      ...(unstarted === "leftOut" ? { leftOut: true as const } : {}),
      ...(promptUnread ? { promptUnread } : {}),
      orderId: running.orderId,
      ...(running.failure ? { failure: running.failure } : {}),
      undelivered,
      state: this.stateOf(held),
    });
    this.outbox.writeOut(held);
  }

  /**
   * What a bare task command shows of its task, read from the home's record
   * (`task-command-facts.md`); with the home out of reach, the command shows
   * its command and verbs alone.
   */
  private async taskCommandFacts(held: Held, command: string): Promise<Record<string, unknown>> {
    try {
      const answer = (await this.call(
        held,
        "inf:work:task-command-facts",
        { callId: randomUUID(), command },
        AbortSignal.timeout(TASK_COMMAND_FACTS_MS),
      )) as { facts: Record<string, unknown> };
      return answer.facts;
    } catch (error) {
      // i18n-exempt: a line in this computer's own log, read in English like its others
      this.log(`task command facts could not be read: ${messageOf(error)}`);
      return {};
    }
  }

  /** Its home asked something (`UpdateSaves.homeAsked`). */
  homeAsked(): void {
    this.updates.homeAsked();
  }

  private interruptNumberedTurn(held: Held, unexpected?: true): void {
    const running = held.state.running;
    if (!running) return;
    held.state = { ...held.state, running: undefined };
    this.record(held, {
      type: "turn_ended",
      turn: running.turn,
      outcome: "interrupted",
      ...(unexpected ? { unexpected } : {}),
      orderId: running.orderId,
      ...(running.failure ? { failure: running.failure } : {}),
      undelivered: [],
    });
  }

  private async closeTask(held: Held): Promise<void> {
    if (held.state.closed) return;
    if (held.opening) await held.opening.catch(() => undefined);
    this.interruptNumberedTurn(held);
    held.state = { ...held.state, closed: true };
    this.outbox.writeOut(held);
    await held.unsubscribe?.();
    held.unsubscribe = null;
    const session = held.session;
    held.session = null;
    this.options.killJobs?.(held.task);
    // Its client's background tasks end with it, and nobody waits on them.
    this.jobEnds.clientClosed(held.task);
    // Its browser goes with it, copying a saved sign-in back as any stop
    // does, and its commands answer nothing more.
    this.options.commands?.close(held.task);
    // A program already started keeps running and still tells the home how it
    // ended; a report that arrives after the home hears this conversation
    // closed finds that use already ended as unknown.
    this.secretUses.delete(held.task);
    if (session) {
      session.dispose();
      await session.closed();
    }
    held.releasePersonal?.();
    held.releasePersonal = undefined;
  }

  /**
   * The task's folder goes, for a task its home no longer records here:
   * only once its conversation is closed for good and its working copy is
   * gone, so nothing it holds is still in use or holds work.
   */
  private async removeTask(held: Held): Promise<void> {
    const copies = this.options.copies;
    // Without working copies, the crewmate's working folder is inside it.
    if (!copies) throw new Error("This computer keeps a task's work in its folder.");
    if (held.session || held.opening || held.state.running)
      throw new Error("This task's conversation is still open here.");
    if (copies.has(held.task)) throw new Error("This task's working copy is still here.");
    const tasks = this.options.tasks;
    // No folder is one removed already, or never made.
    if (tasks.has(held.task) && !held.state.closed)
      throw new Error("This task's conversation is not closed here yet.");
    held.removed = true;
    held.outbox = [];
    held.unwritten = [];
    // Nobody waits on events that are no longer anywhere.
    for (const flush of held.flushes.splice(0)) flush.resolve();
    // A write the outbox's thread still runs ends before the folder goes, so
    // none makes it again; the held stays until then, so an order meanwhile
    // finds it removed instead of loading the folder again.
    await tasks.forgetOutbox(held.task);
    tasks.remove(held.task);
    this.held.delete(held.task);
  }

  private conversation(held: Held): ModelSession {
    if (!held.session) throw new Error("No conversation is open for this task here.");
    return held.session;
  }

  private stateOf(held: Held): PlacedState {
    const session = this.conversation(held);
    const resume = crewmateResumeToken(session.resume());
    const record = recordName(this.options.tasks.folders(held.task).sessions, session.recordPath());
    const model = session.modelRef();
    const modelLabel = session.modelLabel();
    const reasoning = session.reasoning();
    return {
      sessionId: session.sessionId,
      backend: held.backend ?? "pi",
      controlProfile: session.controlProfile,
      streaming: session.isStreaming(),
      ...(resume ? { resume } : {}),
      ...(record ? { record } : {}),
      ...(model ? { model } : {}),
      ...(modelLabel ? { modelLabel } : {}),
      ...(reasoning ? { reasoning } : {}),
      ...(held.renewal ? { renewal: { ...held.renewal, changed: [...held.renewal.changed] } } : {}),
      ...(held.account ? { accountId: held.account } : {}),
      ...(held.personal ? { personal: held.personal } : {}),
    };
  }

  /**
   * The task's Secrets uses here: each asked of the home, which decides it and
   * hands an approved use's values once; never kept in a call's record.
   */
  private secretUsesOf(held: Held, runsDir: string, spec: PlacedSpec): SecretUsesThere {
    const catalog = secretsCommand(this.asks(held));
    const uses =
      this.secretUses.get(held.task) ??
      new SecretUsesThere({
        runsDir,
        environment: () => hostEnv(),
        kept: {
          read: () => this.options.tasks.secretReceipts(held.task),
          write: (receipts) => this.options.tasks.keepSecretReceipts(held.task, receipts),
        },
        log: (line) => this.log(line),
        home: {
          list: () => catalog.list(),
          use: async (input) =>
            placedSecretUseAnswerSchema.parse(
              await this.call(held, "inf:work:secret-use", { callId: randomUUID(), input }),
            ),
          take: async (request) =>
            placedSecretTakeAnswerSchema.parse(
              await this.call(held, "inf:work:secret-take", { callId: randomUUID(), request }),
            ),
        },
      });
    this.secretUses.set(held.task, uses);
    // Its asks to keep a secret, raised on the home's own card, while the home takes them.
    uses.offerAsks(
      spec.secretAsks
        ? async (input) =>
            placedSecretAskAnswerSchema.parse(
              await this.call(held, "inf:work:secret-ask", { callId: randomUUID(), input }),
            )
        : undefined,
      listsChange(this.options.homeChanges?.() ?? null, SECRET_ASK_HOW),
      listsChange(this.options.homeChanges?.() ?? null, SECRET_ASK_STATUS),
    );
    // Its brings from another tool here, kept by the home's Secrets, while the home takes them.
    uses.offerBrings(
      spec.secretBrings
        ? async (input) =>
            placedSecretBringAnswerSchema.parse(
              await this.call(held, "inf:work:secret-bring", { callId: randomUUID(), input }),
            )
        : undefined,
      listsChange(this.options.homeChanges?.() ?? null, SECRET_BRING_USES_ELSEWHERE),
    );
    return uses;
  }

  /**
   * One deadline spans all requests in a callback, including its asset transfers.
   * The tool's own cancellation, when it passed one, ends them too.
   */
  private async withDeadline<T>(
    channel: WorkInvokeChannel,
    run: (signal: AbortSignal) => Promise<T>,
    toolSignal?: AbortSignal,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PLACED_REQUEST_WAIT_MS);
    const signal = toolSignal
      ? AbortSignal.any([controller.signal, toolSignal])
      : controller.signal;
    try {
      return await run(signal);
    } catch (error) {
      const stopped = error instanceof HomeLinkStoppedError;
      if (!signal.aborted && !stopped) throw error;
      const days = PLACED_REQUEST_WAIT_MS / (24 * 60 * 60 * 1000);
      const ended = stopped
        ? // i18n-exempt: the crewmate's tool answer, served only to a model
          `This computer stopped before ${HOME.the} answered`
        : controller.signal.aborted
          ? `The request waited ${days} days for ${HOME.the}`
          : `The conversation stopped waiting for ${HOME.the}`;
      const sent =
        (error instanceof WorkRequestAbortedError || error instanceof HomeLinkStoppedError) &&
        error.everSent;
      if (invokeContract[channel].effect === "read")
        throw new Error(
          sent
            ? `${ended}; the request was sent, but its answer did not arrive. You can ask for the read again.`
            : `${ended}; the request was not sent. It will not be sent when ${HOME.the} returns. You can ask again.`,
        );
      throw sent
        ? new OutcomeUnknownError(
            `${ended}; the change may already be done. ${changeRecoveryCheck(channel)}`,
          )
        : new Error(
            `${ended}; the change was not sent. It will not be sent when ${HOME.the} returns. You can ask again.`,
          );
    } finally {
      clearTimeout(timer);
    }
  }

  /** This task's requests of its home, which its tools and commands here ask through (`toolCallbacks`). */
  private asks(held: Held): TaskAsks {
    return {
      task: held.task,
      call: (channel, fields, signal) => this.call(held, channel, fields, signal),
      // The home's stop order ends what waits here: every tool callback and
      // the files, integrations and secrets-list commands. A request no stop
      // may end, such as a refusal record, is asked through `call` alone.
      withDeadline: (channel, run, toolSignal) =>
        this.withDeadline(
          channel,
          run,
          toolSignal ? AbortSignal.any([toolSignal, held.waits.signal]) : held.waits.signal,
        ),
      log: (line) => this.log(line),
    };
  }

  /** One work request, after prior events reach the home, within its callback's deadline. */
  private async call(
    held: Held,
    channel: WorkInvokeChannel,
    fields: object,
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (!signal)
      return this.withDeadline(channel, (deadline) => this.call(held, channel, fields, deadline));
    signal.throwIfAborted();
    await this.outbox.flushed(held, signal);
    signal.throwIfAborted();
    try {
      return await this.options.ask(channel, [{ task: held.task, ...fields }], signal);
    } catch (error) {
      const finalRequest = !requestRepeatsSafely(channel);
      if (error instanceof HomeLinkStoppedError)
        throw new HomeLinkStoppedError(finalRequest && error.everSent);
      if (!(error instanceof WorkRequestAbortedError)) throw error;
      throw new WorkRequestAbortedError(finalRequest && error.everSent, error.cause);
    }
  }

  private hold(task: string): Held {
    return this.held.get(task) ?? this.load(task);
  }

  private load(task: string): Held {
    const tasks = this.options.tasks;
    const state = tasks.state(task);
    const outbox = tasks.outbox(task, state.kept);
    const seq = Math.max(state.seq, outbox.at(-1)?.seq ?? 0, state.kept);
    // A closed conversation with nothing left past its `kept` has no event
    // that can still go: an earlier run let its refused ones go without
    // moving `kept` (`letGoOfEvents`), and a save waiting on them would never
    // answer (INF-11578).
    const kept = state.closed && outbox.length === 0 ? seq : state.kept;
    // Older folders have the boundaries in their outbox but no state flag yet.
    const continuing = outbox.reduce(
      (active, { event }) =>
        event.type === "continuation_started"
          ? true
          : event.type === "continuation_ended"
            ? false
            : active,
      state.continuing === true,
    );
    const held: Held = {
      task,
      state: { ...state, seq, kept, continuing: continuing ? true : undefined },
      session: null,
      speed: false,
      backend: null,
      jobs: undefined,
      jobId: undefined,
      // Marked by event number: the home names reads by the events it has taken.
      openReads: new OpenReads(this.now, () => held.state.seq),
      waits: new AbortController(),
      account: undefined,
      renewal: undefined,
      opening: null,
      unsubscribe: null,
      orders: tasks.orders(task),
      outbox,
      unwritten: [],
      synced: seq,
      through: kept,
      sending: false,
      refused: false,
      flushes: [],
      chain: Promise.resolve(),
      turnOver: undefined,
      copying: new Map(),
      removed: false,
      opened: undefined,
      spec: undefined,
    };
    this.held.set(task, held);
    return held;
  }

  private record(held: Held, event: SessionEvent | PlacedEvent): void {
    this.outbox.record(held, event);
  }

  /**
   * This computer owns the terminal boundary when its client cannot send
   * one: at a start after a quit or crash, at its own stop, and when it lets
   * the session go. A home on this contract also reads the roster's live
   * answer and ends such a turn itself; an older home reads only this end.
   */
  private interruptContinuation(held: Held, unexpected?: true): void {
    if (held.state.closed || !held.state.continuing) return;
    this.record(held, {
      type: "continuation_ended",
      interrupted: true,
      ...(unexpected ? { unexpected } : {}),
      // Older homes can still read a plain error when they ignore the new marker.
      error: "Work stopped before the turn finished.",
    });
  }
}

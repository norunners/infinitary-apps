import { join } from "node:path";
import type { ShellAuditBody } from "@shared/auditEvents";
import { stageRunbookSkills } from "../runbooks/runbooks";
import { ShellCalls } from "../session/shellCalls";
import { clampThinkingLevel } from "./reasoning";

export { clampThinkingLevel } from "./reasoning";

import { createHash } from "node:crypto";
import {
  type AssistantMessage,
  type Context,
  getCurrentSystemPrompt,
  getCurrentTools,
  isContextOverflow,
} from "@earendil-works/pi-ai";
import {
  type AgentSession,
  createAgentSession,
  DEFAULT_COMPACTION_SETTINGS,
  type EditToolInput,
  estimateTokens,
  type FindToolInput,
  type GrepToolInput,
  type LsToolInput,
  type ReadToolInput,
  SessionManager,
  SettingsManager,
  type ToolDefinition,
  type WriteToolInput,
} from "@earendil-works/pi-coding-agent";
import type { CrewSpeed } from "@shared/crewSpeed";
import { isCustomApiProvider } from "@shared/customApi";
import { isMessageTooBig } from "@shared/plainProblem";
import { COPILOT_PROVIDER_ID } from "@shared/providers";
import type { Reasoning } from "@shared/reasoning";
import type { BashOutcome } from "../jobs/jobManager";
import type { ServedInstructions, ServedMessage, ServedState } from "../orchestrator/seat";
import { modelTurnsErrorMessage, requestTimeoutErrorMessage } from "../session/bounds";
import { compactionNow } from "../session/compaction";
import { personalPluginSource, personalResources } from "../session/personalResources";
import { projectSkillFolders } from "../session/projectResources";
import {
  admits,
  type ContractStamp,
  LOCAL_MACHINE_ID,
  type ModelSession,
  type RunningCall,
  SAFE_STOP_BLOCKED_TEXT,
  type SafeStopOptions,
  type SafeStopOutcome,
  type SessionCompaction,
  type SessionEvent,
  type SessionFactory,
  type SessionImage,
  type SessionResume,
  type SessionSpec,
  StoppedBeforeStartError,
  type TaskShell,
  type ThinkingLevel,
  type WritingModel,
} from "../session/session";
import { stagePluginTrees } from "../session/stagedPlugins";
import { claimStagingFolder } from "../session/stagingFolders";
import { createWebSearchTool, runCodexSearch, servesCodexSearch } from "./codexSearch";
import { PI_CONTROL_PROFILE } from "./controlProfile";
import { speedRuntime } from "./crewSpeed";
import { customCompaction } from "./customCompaction";
import { customPictureContext } from "./customPictureContext";
import { piCardWriter, type WireEffort, wireEffort } from "./piCardWriter";
import { typedWordsBlocks } from "./typedWordsBlocks";

export { PI_CONTROL_PROFILE } from "./controlProfile";

import { createEventBashTool, type EventBashInput } from "./bashTool";
import {
  cutShortTurn,
  eventType,
  holdingRecoverableAttempt,
  isFailedTurnEnd,
  rewriteTimedOutTurn,
  stripFailedThinking,
} from "./failedTurns";
import { fencedPiReadTools } from "./fencedTools";
import { inputTokens, LOCAL_CONTEXT_RESERVE, localInputFits } from "./ollamaStream";
import {
  type ObservedRequest,
  type PiRequestClock,
  type PiSessionShared,
  piSessionEvents,
  REQUEST_END_ENTRY,
} from "./piEvents";
import { gatePiCalls } from "./piGate";
import { createCrewmateResourceLoader } from "./piResourceLoader";
import { observeRequests, retentionLifetimeMs, sentRetention } from "./requestObserver";
import { type QueuedMessage, steeringQueue } from "./steeringQueue";
import {
  guardSummaries,
  SUMMARY_FAILED_TEXT,
  type SummaryGuard,
  summaryAtLimit,
} from "./summaryLimit";
import { summaryCrowded } from "./summaryRoom";
import { piToolsOf } from "./toolSpec";
import type { ModelRuntime } from "./types";
import { answerUnansweredCalls } from "./unansweredCalls";

export {
  holdingRecoverableAttempt,
  ROOM_CUT_TEXT,
  rewriteTimedOutTurn,
  stripFailedThinking,
} from "./failedTurns";

/**
 * Pi's implementation of the one session contract (`src/core/session/`):
 * the only place a Pi session is built from a `SessionSpec`. It serves the
 * three roles' shapes: the seat's rolling session and the adapted decision
 * model's one-shot question with no built-ins, and the crewmate's rolling
 * session with Pi's coding set.
 *
 * Every Pi session shares one construction discipline: the app-scoped
 * agentDir, a hand-built resource loader whose system prompt is the spec's
 * base prompt served byte for byte (with the captain's served text appended
 * after it), and the spec's tools generated as Pi custom tools. With no
 * built-ins, Pi's own are off structurally (`noTools: "builtin"`); the
 * coding set is Pi's own tools beside the spec's, with the host's
 * event-driven bash in place of Pi's blocking one when the factory has it,
 * and its loader also serves the working copy's own AGENTS.md (or
 * CLAUDE.md) and skills. The spec says the rest: the request bounds clamp
 * the model's output and Pi's retries and cap a rolling prompt's model
 * turns, the thinking level is the spec's, and a rolling record is stamped
 * with the spec's contract. The watched time bounds are not Pi's to keep:
 * the one watcher on the host's clock (`session/bounds.ts`) holds a session
 * to them and cuts a turn with `abort(failure)`. It sits behind
 * `src/core/pi/` like every other Pi touchpoint.
 */

export type PiSessionDeps = {
  /** The app-scoped Pi agentDir, never ~/.pi/agent. */
  agentDir: string;
  speedCapabilities?: (
    accountId: string | undefined,
    modelId: string,
  ) => readonly CrewSpeed[] | undefined | Promise<readonly CrewSpeed[] | undefined>;
  /**
   * The event-driven bash runner (R2), keyed by the spec's owner. Present,
   * the coding set's bash shadows Pi's blocking builtin: long commands
   * become background jobs whose exit arrives as the owner's next turn.
   * Absent (tests), stock bash stands.
   */
  runBash?: (input: {
    ownerId: string;
    command: string;
    cwd: string;
    background?: boolean;
    /** What the session's shell carries beyond the host's environment (`SessionSpec.shell`). */
    shell?: TaskShell;
    /** The job the command became exited (`JobManager.run`). */
    jobEnded?: (end: { jobId: string; exitCode: number | null; durationMs: number }) => void;
  }) => Promise<BashOutcome>;
  /** A summary request's provider timeout; `SUMMARY_TIMEOUT_MS` unless a test shortens it. */
  summaryTimeoutMs?: number;
};

/** Pi's coding set: the full toolset a crewmate gets - its worktree is the isolation. */
export const PI_CODING_BUILTINS = ["read", "bash", "edit", "write", "grep", "find", "ls"] as const;

/**
 * A call of one of the coding builtins, typed by the arguments Pi's own
 * definitions take - bash by the event-driven one that replaces Pi's.
 */
export type PiCodingBuiltinCall = {
  [N in (typeof PI_CODING_BUILTINS)[number]]: {
    name: N;
    args: {
      read: ReadToolInput;
      bash: EventBashInput;
      edit: EditToolInput;
      write: WriteToolInput;
      grep: GrepToolInput;
      find: FindToolInput;
      ls: LsToolInput;
    }[N];
  };
}[(typeof PI_CODING_BUILTINS)[number]];

/** A rolling session's custom entry recording the contract that served it. */
export const FIRSTMATE_CONTRACT_ENTRY = "fm-contract";

/**
 * Pi's retry.provider.timeoutMs, forwarded to the provider SDK as the
 * request timeout of a rolling session. On a continuously streaming
 * reasoning loop this may be idle-based (the 2026-09-03 hang ran 60 minutes
 * against Pi's 5-minute httpIdleTimeoutMs default) - the spec's watched
 * request bound, on the host's clock, is the one that actually fires. A
 * summary request is sent with its own (`SUMMARY_TIMEOUT_MS`).
 */
export const PI_PROVIDER_TIMEOUT_MS = 180_000;

/**
 * The provider timeout for a local model (the dev local seat): five
 * minutes, the longest one inference is ever allowed, since a cold local
 * model can take minutes to answer at all.
 */
const LOCAL_PROVIDER_TIMEOUT_MS = 300_000;

/**
 * Pi carries user-turn images in PromptOptions.images / steer's second
 * argument as flat `{ type, data, mimeType }` parts - never as a content
 * array in the text position (its prompt() does string work on `text`).
 * The rebind contract test pins this call shape.
 */
export function toImageContents(
  images: SessionImage[] | undefined,
): Array<{ type: "image"; data: string; mimeType: string }> | undefined {
  if (!images || images.length === 0) return undefined;
  return images.map((image) => ({ type: "image", data: image.data, mimeType: image.mimeType }));
}

type PromptParts = ReturnType<typeof toImageContents>;

/**
 * A model that says it takes no pictures refuses them by name: the words
 * and the picture stay with the message, never sent as words alone. A model
 * that does not say is tried - its provider's own answer decides.
 */
export function refuseUnreadablePictures(
  model: { name?: string; id?: string; input?: readonly string[] } | undefined,
  images: SessionImage[] | undefined,
): void {
  if (!images?.length || !model?.input || model.input.includes("image")) return;
  throw new Error(
    `${model.name ?? model.id ?? "This model"} cannot read pictures. Choose a model that can, or send the words without the picture.`,
  );
}

/** The requests each session's runtime sent (`observeRequests`), for marking them. */
const sentRequests = new WeakMap<AgentSession, readonly ObservedRequest[]>();
/** Each session's request facts, shared by its subscriptions (`PiRequestClock.shared`). */
const sharedFacts = new WeakMap<AgentSession, PiSessionShared>();
/** The newest request end each session kept, so its subscriptions save it once. */
const keptEnds = new WeakMap<AgentSession, number>();

/**
 * The session's cache facts for marking its requests: each observed
 * request's own retention, else the model's listed lifetime for the
 * retention Pi resolves when a request names none.
 */
function requestClock(session: AgentSession): PiRequestClock {
  return {
    cacheLifetimeMs: () => {
      const model = session.model;
      return model ? retentionLifetimeMs(model, sentRetention(model, undefined)) : undefined;
    },
    entries: () => session.sessionManager.getBranch(),
    now: Date.now,
    requests: () => sentRequests.get(session) ?? [],
    shared: () => {
      const shared = sharedFacts.get(session) ?? {};
      sharedFacts.set(session, shared);
      return shared;
    },
    keepEnd: (endedAt) => {
      if (keptEnds.get(session) === endedAt) return;
      try {
        session.sessionManager.appendCustomEntry(REQUEST_END_ENTRY, { endedAt });
        keptEnds.set(session, endedAt);
      } catch (error) {
        // Timing for Observe only: the summary's own outcome is still delivered.
        console.error("[session] could not save a request's end", error);
      }
    },
  };
}

/** What a second prompt, a steer, or a prompt after dispose is told. */
const ONE_QUESTION_TEXT = "A one-shot session answers one question.";
const ENDED_SESSION_TEXT = "This conversation has ended.";
/**
 * A line Pi adds after a message's words for one of its pictures: shrunk
 * (`[Image: original 1320x2868, displayed at ...]`), converted or left out.
 */
const PI_PICTURE_NOTE = /^\[Image\b.*\]$/;
/** A crewmate prompt that would not fit its model's context window, even after shortening. */
// i18n-exempt: a turn's failure text; a person reads the catalog's conversation-full line for it (`crewProblem`)
export const PAST_WINDOW_TEXT =
  "This conversation and its next message do not fit the model's context window, even after shortening it, so the request was not sent.";

class PiOneShotSession implements ModelSession {
  readonly controlProfile = PI_CONTROL_PROFILE;
  private asked = false;
  private disposed = false;
  /** The failure an `abort(failure)` asked the cut turn to report. */
  private failure: string | undefined;
  private markClosed!: () => void;
  private readonly closedPromise = new Promise<void>((resolve) => {
    this.markClosed = resolve;
  });

  constructor(
    private readonly session: AgentSession,
    private readonly owner: string,
  ) {}

  get sessionId(): string {
    return this.session.sessionId;
  }

  resume(): undefined {
    return undefined;
  }

  recordPath(): undefined {
    return undefined;
  }

  modelRef(): { provider: string; id: string } | undefined {
    const model = this.session.model;
    return model ? { provider: model.provider, id: model.id } : undefined;
  }

  modelLabel(): string | undefined {
    return this.session.model?.name;
  }

  isStreaming(): boolean {
    return this.session.isStreaming;
  }

  subscribe(listener: (event: SessionEvent) => void): () => void {
    const translate = piSessionEvents(
      this.owner,
      () => this.modelRef()?.provider,
      requestClock(this.session),
    );
    const deliver = holdingRecoverableAttempt((event) => {
      const reported = rewriteTimedOutTurn(event, this.failure !== undefined, this.failure ?? "");
      for (const sessionEvent of translate(reported)) listener(sessionEvent);
    });
    return this.session.subscribe((event) => deliver(event));
  }

  async prompt(text: string, images?: SessionImage[]): Promise<void> {
    if (this.disposed || this.asked) throw new Error(ONE_QUESTION_TEXT);
    this.asked = true;
    refuseUnreadablePictures(this.session.model, images);
    const parts = toImageContents(images);
    return this.session.prompt(text, parts ? { source: "rpc", images: parts } : { source: "rpc" });
  }

  steer(): Promise<void> {
    return Promise.reject(new Error(ONE_QUESTION_TEXT));
  }

  takeUndeliveredSteers(): string[] {
    return [];
  }

  /** A one-shot's thinking is fixed by its spec. */
  setThinkingLevel(): void {}

  reasoning(): undefined {
    return undefined;
  }

  /** A one-shot's instructions are fixed by its spec. */
  serveInstructions(): void {}

  takeRenewal(): undefined {
    return undefined;
  }

  servedState(): undefined {
    return undefined;
  }

  abort(failure?: string): Promise<void> {
    if (failure !== undefined && this.session.isStreaming) this.failure = failure;
    return this.session.abort();
  }

  /** Nothing is held between turns: an in-process session has no client to let go of. */
  async detach(): Promise<void> {}

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.session.dispose();
    this.markClosed();
  }

  closed(): Promise<void> {
    return this.closedPromise;
  }
}

/**
 * A rolling Pi session: one file-backed Pi session in the spec's record
 * dir that survives restarts, compacted by Pi as it grows. It serves the
 * captain's instructions after the base prompt and re-serves a change only
 * at an idle boundary, stamps the spec's contract in its own file, and
 * stops a prompt whose model turns reach the spec's cap. A session held to
 * watched bounds also strips a failed turn's thinking so it cannot poison
 * the next prompt. A local binding (the dev local seat) gets bounded
 * compaction and terminal failures, empty answers included.
 */
class PiRollingSession implements ModelSession {
  readonly controlProfile = PI_CONTROL_PROFILE;
  /** The failure an `abort(failure)` asked the cut turn to report. */
  private failure: string | undefined;
  /** The first request of the summary Pi is writing now, while it writes one. */
  private summaryFrom: number | undefined;
  /** The summary before the last prompt failed at the limit (`SummaryGuard.early`). */
  private endsNext = false;
  /** The summary before the prompt (`SummaryGuard.early`) is being written; the prompt is not sent yet. */
  private earlySummary = false;
  private promptOpen = false;
  /** The prompt's model turns that answered, for the model-turn cap. */
  private modelTurns = 0;
  private readonly unsubscribeTracking: () => void;
  private readonly readListeners = new Set<(event: SessionEvent) => void>();
  /** User messages Pi appended while the current prompt was open, in order. */
  private served: Array<{
    message: object;
    textSha256: string;
    parentEntryId: string | null;
    prefix?: { messageCount: number; sha256: string };
  }> = [];
  private servedPromptPending = false;
  /** The order of the prompt open now, and of each steer queued into it not yet served, oldest first. */
  private promptOrder: string | undefined;
  private steerOrders: Array<{ textSha256: string; order: string }> = [];
  /** The words of the prompt open now and of each steer given into it, as their owners gave them. */
  private given: string[] = [];
  private lastAssistant: AssistantMessage | undefined;
  private writer: WritingModel | undefined;
  private disposed = false;
  /** Includes host-side prompt preparation before Pi itself becomes busy. */
  private readonly promptFinishes = new Set<Promise<void>>();
  /** The app's own inputs that go before every queued steer (`steerFirst`). */
  private readonly firstSteers = new WeakSet<object>();
  /** Calls the tool gate let run in this prompt whose result Pi has not recorded yet. */
  private readonly executing = new Map<string, RunningCall>();
  /** A tool batch is running: from its first call until its turn ends. */
  private inToolBatch = false;
  /** The safe stop under way (`stopSafely`): no tool starts while it stands. */
  private stop:
    | { promise: Promise<SafeStopOutcome>; cut: boolean; options: SafeStopOptions }
    | undefined;
  /** Steers the safe stop took out of Pi's queue before its cut, for the owner. */
  private keptSteers: string[] = [];
  private markClosed!: () => void;
  private failClosed!: (error: unknown) => void;
  private readonly closedPromise = new Promise<void>((resolve, reject) => {
    this.markClosed = resolve;
    this.failClosed = reject;
  });

  constructor(
    private readonly session: AgentSession,
    private readonly options: {
      owner: string;
      /** The spec's `maxModelTurns`; 0 is no cap. */
      maxModelTurns: number;
      local: boolean;
      perTurn: boolean;
      compaction: SessionSpec["compaction"];
      summaryBudget: { maxTokens: number | undefined };
      /** Drop a failed turn's thinking from the live state (the runaway hardening). */
      stripFailed: boolean;
      stamp: ContractStamp | undefined;
      instructions: { current: ServedInstructions | undefined };
      /** What a coding session opened at on its spec's model. */
      reasoning?: Reasoning;
      /** A coding session's shell commands, which its bash runner shares (`openCoding`). */
      shellCalls?: ShellCalls;
      /** The runtime's summary guard; a local session has none (`guardSummaries`). */
      summaries?: SummaryGuard;
      /** The failure the watched request bound cuts a turn with (`requestTimeoutErrorMessage`). */
      requestCut?: string;
    },
  ) {
    if (options.stripFailed) stripFailedThinking(session.messages);
    this.unsubscribeTracking = session.subscribe((event) => this.onPiEvent(event));
    // Pi polls for steers after preparing its next request (where it folds
    // before the next response) only when it holds none already, so an input
    // that must reach that request - the first mate's recovery from the fold -
    // goes with it, ahead of the steers Pi holds (INF-1746 R43). Every other
    // steer keeps Pi's order.
    const agent = session.agent;
    if (agent?.convertToLlm) {
      const convert = agent.convertToLlm;
      const pictures = customPictureContext(session.sessionManager);
      agent.convertToLlm = async (messages) =>
        typedWordsBlocks(
          await convert.call(
            agent,
            isCustomApiProvider(session.model?.provider ?? "") ? pictures(messages) : messages,
          ),
        );
    }
    // The safe stop's gate (`stopSafely`), after Pi's own check: a call
    // asked once the stop stands never runs and says why, and a call it
    // lets run is one the stop waits on.
    if (agent) {
      let request: WireEffort | undefined;
      if (options.perTurn) {
        const payload = agent.onPayload;
        agent.onPayload = async (body, model) => {
          const changed = await payload?.call(agent, body, model);
          request = {
            provider: model.provider,
            model: model.id,
            level: wireEffort(changed ?? body),
          };
          return changed;
        };
      }
      const before = agent.beforeToolCall;
      agent.beforeToolCall = async (context, signal) => {
        if (this.stop) return { block: true, reason: SAFE_STOP_BLOCKED_TEXT };
        const result = await before?.call(agent, context, signal);
        if (result?.block) return result;
        if (this.stop) return { block: true, reason: SAFE_STOP_BLOCKED_TEXT };
        const { id, name } = context.toolCall;
        if (name === "emit_card" && options.perTurn)
          this.writer = piCardWriter(
            context.assistantMessage,
            session.modelRuntime,
            request,
            options.local,
          );
        this.executing.set(id, { callId: id, toolName: name });
        return result;
      };
    }
    const prepare = agent?.prepareNextTurnWithContext;
    if (agent && prepare)
      agent.prepareNextTurnWithContext = async (turn, signal) => {
        const update = await prepare.call(agent, turn, signal);
        const first = this.takeFirstSteers();
        return first.length > 0
          ? { ...update, messages: [...(update?.messages ?? []), ...first] }
          : update;
      };
  }

  get sessionId(): string {
    return this.session.sessionId;
  }

  resume(): SessionResume | undefined {
    const sessionFile = this.session.sessionFile;
    return sessionFile ? { backend: "pi", sessionFile } : undefined;
  }

  recordPath(): string | undefined {
    return this.session.sessionFile;
  }

  isStreaming(): boolean {
    return this.session.isStreaming;
  }

  modelRef(): { provider: string; id: string } | undefined {
    const model = this.session.model;
    return model ? { provider: model.provider, id: model.id } : undefined;
  }

  modelLabel(): string | undefined {
    return this.session.model?.name;
  }

  writingModel(): WritingModel | undefined {
    return this.writer;
  }

  subscribe(listener: (event: SessionEvent) => void): () => void {
    const translate = piSessionEvents(
      this.options.owner,
      () => this.modelRef()?.provider,
      requestClock(this.session),
    );
    const deliver = holdingRecoverableAttempt((event) => {
      const rewritten = rewriteTimedOutTurn(event, this.failure !== undefined, this.failure ?? "");
      for (const sessionEvent of translate(rewritten)) {
        listener(sessionEvent);
      }
    });
    this.readListeners.add(listener);
    const unsubscribe = this.session.subscribe((event) => {
      // Pi may recover an overflow by compacting and retrying. A local session
      // raises no failure card until that recovery has settled; prompt() throws
      // the final failure through the owner's existing visible-error path instead.
      if (!(this.options.local && isFailedTurnEnd(event))) {
        // A local session keeps its own path: prompt() reads a length stop as unfinished.
        deliver(
          this.options.local ? event : cutShortTurn(event, sentRequests.get(this.session) ?? []),
        );
      }
      if (this.options.stripFailed && (this.failure !== undefined || isFailedTurnEnd(event))) {
        stripFailedThinking(this.session.messages);
      }
    });
    return () => {
      this.readListeners.delete(listener);
      unsubscribe();
    };
  }

  serveInstructions(instructions: ServedInstructions): void {
    const holder = this.options.instructions;
    if (holder.current?.sha === instructions.sha) return;
    // Never mid-turn: a change waits for the next prompt's own boundary.
    if (this.promptOpen || this.session.isStreaming) return;
    holder.current = instructions;
    // Pi rebuilds its prompt sections from the loader on a loadout change;
    // the same loadout is the cheapest way to ask for that. The next prompt
    // then patches only the changed section into the transcript.
    this.session.setActiveToolsByName(this.session.getActiveToolNames());
    recordContract(this.session.sessionManager, this.options.stamp, instructions.sha);
  }

  /** Pi serves its prompt afresh on every request: a resumed session never starts over. */
  takeRenewal(): undefined {
    return undefined;
  }

  async prompt(text: string, images?: SessionImage[], order?: string): Promise<void> {
    if (this.disposed) throw new Error(ENDED_SESSION_TEXT);
    refuseUnreadablePictures(this.session.model, images);
    const parts = toImageContents(images);
    this.promptOrder = order;
    this.steerOrders = [];
    this.given = [text];
    this.keptSteers = [];
    this.failure = undefined;
    if (this.endsNext) this.options.summaries?.stop();
    this.endsNext = false;
    this.modelTurns = 0;
    this.lastAssistant = undefined;
    this.served = [];
    this.servedPromptPending = true;
    this.promptOpen = true;
    let finished!: () => void;
    const promptFinished = new Promise<void>((resolve) => {
      finished = resolve;
    });
    this.promptFinishes.add(promptFinished);
    try {
      const reserve = budgetCustomCompaction(
        this.session,
        compactionNow(this.options.compaction),
        this.options.summaryBudget,
        this.options.local ? LOCAL_CONTEXT_RESERVE : DEFAULT_COMPACTION_SETTINGS.reserveTokens,
      );
      if (this.options.local) {
        const fits = async () =>
          localInputFits(await this.nextInput(text, parts), this.session.model?.contextWindow ?? 0);
        // Pi's built-in pre-prompt check excludes the incoming user message.
        // Include it here, use Pi's real compactor, and recheck before sending.
        if (!(await fits())) {
          try {
            await this.session.compact();
          } catch {
            throw new Error(
              this.failure ??
                "Your first mate could not shorten this conversation enough for the local model. Send less at once or choose a model with more room.",
            );
          }
          if (!(await fits()))
            throw new Error(
              "This request is too large for the local model, even after shortening the conversation. Send less at once or choose a model with more room.",
            );
        }
      }
      // Every Pi conversation is measured whole before sending (`fitsWindow`); a local
      // model keeps its own measure above.
      const fits = this.options.local ? true : await this.fitsWindow(text, parts, reserve);
      if (this.disposed) throw new Error(ENDED_SESSION_TEXT);
      if (this.failure !== undefined) throw new Error(this.failure);
      // A safe stop came while the prompt was prepared: Pi never takes it,
      // and its input goes again.
      if (this.stop?.cut) throw new StoppedBeforeStartError();
      if (fits !== true) {
        this.failUnsent(fits);
        return;
      }
      await this.session.prompt(text, parts ? { source: "rpc", images: parts } : { source: "rpc" });
      if (this.options.local) {
        if (this.failure !== undefined) throw new Error(this.failure);
        const last = this.lastAssistant as AssistantMessage | undefined;
        if (last && isContextOverflow(last, this.session.model?.contextWindow)) {
          throw new Error(
            "Your first mate could not shorten this conversation enough for the local model. Send less at once or choose a model with more room.",
          );
        }
        if (
          !last ||
          last.stopReason === "error" ||
          last.stopReason === "aborted" ||
          last.stopReason === "length"
        ) {
          throw new Error(
            last?.errorMessage ||
              "The local model did not finish its answer. Try again or choose a different model.",
          );
        }
      }
    } finally {
      this.promptOpen = false;
      this.executing.clear();
      this.inToolBatch = false;
      this.promptFinishes.delete(promptFinished);
      finished();
    }
  }

  /** The request the next prompt would send, as Pi's compactor counts it. */
  private async nextInput(text: string, parts: PromptParts): Promise<Context> {
    const messages = await this.session.agent.convertToLlm([
      ...this.session.messages,
      { role: "user", content: [{ type: "text", text }, ...(parts ?? [])], timestamp: Date.now() },
    ]);
    // Pi 0.87 keeps the prompt and the tool list on transcript system
    // messages. The estimator's prefix already counts those, so leaving
    // the system messages in the chat list counts them twice: a short
    // retry then looks too big to send and too small for Pi to compact.
    const prompt = getCurrentSystemPrompt(messages) || this.session.systemPrompt;
    const tools = getCurrentTools(messages);
    return {
      systemPrompt: prompt,
      tools: tools.length > 0 ? tools : this.session.agent.state.tools,
      messages: messages.filter((message) => message.role !== "system"),
    };
  }

  /**
   * Whether the conversation and this prompt fit the model's context window
   * less the smaller of Pi's 16,384 and `reserve`, the session's compaction
   * reserve: a custom connection's small window reserves less
   * (`budgetCustomCompaction`), and a reserve a connection file states above
   * Pi's own leaves the room as it is
   * (docs/inbox.md, "The honest retry"), shortened first by Pi's own
   * compactor when they do not. A conversation that alone already passes the
   * window is never compacted: the summary request would carry all of it,
   * as large as the request it replaces. A model with no known window is
   * not measured. A prompt that fits is still preceded by a summary when
   * Pi's next summary would no longer have `reserve` tokens to be
   * written in (`summaryCrowded`); that summary failing fails nothing, since
   * the prompt fits without it, and one failing at the limit ends the
   * conversation at the next prompt instead (`SummaryGuard.early`). True when it fits; otherwise the turn's
   * failure: the context limit, also when the summary could not be written
   * at it (`summaryAtLimit`), or the summary request's own error when the
   * provider failed it otherwise, which says nothing about the window.
   */
  private async fitsWindow(
    text: string,
    parts: PromptParts,
    reserve: number,
  ): Promise<true | { error: string; contextOverflow?: true }> {
    const window = this.session.model?.contextWindow ?? 0;
    if (window <= 0) return true;
    const room = window - Math.min(reserve, DEFAULT_COMPACTION_SETTINGS.reserveTokens);
    const measure = async () => {
      const input = await this.nextInput(text, parts);
      const total = inputTokens(input);
      const prompt = input.messages.at(-1);
      return { total, conversation: total - (prompt ? estimateTokens(prompt) : 0) };
    };
    const pastWindow = { error: PAST_WINDOW_TEXT, contextOverflow: true } as const;
    const first = await measure();
    if (first.total <= room) {
      if (await summaryCrowded(this.session, reserve)) {
        // The prompt fits as it is, so a summary failing here fails nothing. One that failed
        // at the limit, or that the request bound cuts (`cutSummary`), would only fail again before
        // every later prompt: the next prompt ends the conversation instead (`summaryAtLimit`).
        const compact = () => this.session.compact();
        const summaries = this.options.summaries;
        if (summaries) {
          this.earlySummary = true;
          try {
            this.endsNext = await summaries.early(compact);
          } finally {
            this.earlySummary = false;
          }
        } else await compact().catch(() => {});
      }
      return true;
    }
    if (first.conversation > window) return pastWindow;
    const sentBefore = sentRequests.get(this.session)?.at(-1)?.seq ?? -1;
    try {
      await this.session.compact();
    } catch (caught) {
      const error = caught instanceof Error ? caught.message : String(caught);
      // Pi's two refusals before any request: nothing older to fold, so no shortening can help.
      if (error === "Nothing to compact (session too small)" || error === "Already compacted")
        return pastWindow;
      // The summary request itself too long for the provider: Pi throws its overflow text, or the
      // connection closes as too big (`isMessageTooBig`), which a retry would only send again, so
      // it is the context limit too.
      const refused = {
        role: "assistant",
        stopReason: "error",
        errorMessage: error,
        provider: this.session.model?.provider,
      } as AssistantMessage;
      if (isContextOverflow(refused) || isMessageTooBig(error)) return pastWindow;
      // A summary cut for room or out of time had no way to be written either.
      const sent = sentRequests.get(this.session) ?? [];
      if (sent.some((call) => call.seq > sentBefore && summaryAtLimit(call))) return pastWindow;
      return { error };
    }
    return (await measure()).total <= room ? true : pastWindow;
  }

  /**
   * The turn ends with no request sent, as a provider's failure would end
   * it: past the window it is the context limit and its owner opens a fresh
   * conversation (`CrewTurns.endTurn`); a failed summary request goes to the
   * same retry as any other provider failure.
   */
  private failUnsent(failure: { error: string; contextOverflow?: true }): void {
    const taskId = this.options.owner;
    for (const listener of [...this.readListeners]) {
      listener({ type: "turn_failed", taskId, ...failure });
      listener({ type: "turn_end", taskId });
    }
  }

  setThinkingLevel(level: ThinkingLevel): void {
    if (!this.options.perTurn) return;
    this.session.setThinkingLevel(level);
  }

  reasoning(): Reasoning | undefined {
    return this.options.reasoning;
  }

  async steer(text: string, images?: SessionImage[], order?: string): Promise<void> {
    if (this.disposed) throw new Error(ENDED_SESSION_TEXT);
    refuseUnreadablePictures(this.session.model, images);
    this.given.push(text);
    // Pi 0.99 returns the queued input disposition; callers only need the
    // queueing to finish, not its internal placement decision.
    await this.session.steer(text, toImageContents(images));
    if (order) this.steerOrders.push({ textSha256: sha256(text), order });
  }

  /**
   * Queued at once, ahead of every steer still queued and behind earlier
   * first steers, so the turn's next request takes it: the first poll of a
   * run (a prompt, or the retry after a fold) takes the queue's head, and a
   * request after Pi prepares a step takes it from `takeFirstSteers`. It
   * skips Pi's own input handling, which awaits before queueing and would let
   * a retry start without it.
   */
  async steerFirst(text: string, images?: SessionImage[]): Promise<void> {
    if (this.disposed) throw new Error(ENDED_SESSION_TEXT);
    refuseUnreadablePictures(this.session.model, images);
    const message = {
      role: "user" as const,
      content: [{ type: "text" as const, text }, ...(toImageContents(images) ?? [])],
      timestamp: Date.now(),
    };
    this.firstSteers.add(message);
    this.given.push(text);
    this.session.agent.steer(message);
    const queue = steeringQueue(this.session.agent);
    if (!queue) return;
    const rest = queue.messages.filter((queued) => queued !== message);
    const ahead = rest.filter((queued) => this.firstSteers.has(queued));
    queue.messages = [...ahead, message, ...rest.filter((queued) => !this.firstSteers.has(queued))];
  }

  private takeFirstSteers(): QueuedMessage[] {
    const queue = steeringQueue(this.session.agent);
    if (!queue) return [];
    const first = queue.messages.filter((queued) => this.firstSteers.has(queued));
    if (first.length > 0)
      queue.messages = queue.messages.filter((queued) => !this.firstSteers.has(queued));
    return first;
  }

  takeUndeliveredSteers(): string[] {
    // A first steer no turn took is the app's own input; its owner sends it
    // again with the next input, so it is dropped here, never handed back.
    if (!this.session.isStreaming) this.takeFirstSteers();
    if (this.session.isStreaming) return [];
    const kept = this.keptSteers.splice(0);
    if (this.session.getSteeringMessages().length === 0) return kept;
    return [...kept, ...this.session.clearQueue().steering];
  }

  servedState(): ServedState | undefined {
    if (this.served.length === 0 && this.servedPromptPending) {
      return { sessionFile: this.session.sessionFile ?? null, prompt: null, steers: [] };
    }
    if (this.served.length === 0) return undefined;
    const entries = this.session.sessionManager.getEntries();
    const locate = (message: object): string | null =>
      entries.find((entry) => entry.type === "message" && entry.message === message)?.id ?? null;
    const [first, ...rest] = this.served;
    const asServed = (item: (typeof this.served)[number]): ServedMessage => ({
      textSha256: item.textSha256,
      entryId: locate(item.message),
      parentEntryId: item.parentEntryId,
    });
    const prompt = first?.prefix ? { ...asServed(first), prefix: first.prefix } : null;
    const steers = (prompt ? rest : this.served).map(asServed);
    return { sessionFile: this.session.sessionFile ?? null, prompt, steers };
  }

  cutSummary(failure: string): boolean {
    if (!this.earlySummary || !this.promptOpen || this.failure !== undefined) return false;
    if (this.summaryFrom === undefined || failure !== this.options.requestCut) return false;
    const summaries = this.options.summaries;
    if (!summaries) return false;
    // The prompt fits without the summary written before it, so only that summary is cut:
    // the prompt is sent and answered, and the next one ends the conversation (`early`).
    summaries.stop();
    this.session.abortCompaction();
    return true;
  }

  /** With a failure, the cut turn reports it as a failed turn: a bound's, or the owner's own. */
  abort(failure?: string): Promise<void> {
    if (failure !== undefined && this.promptOpen && this.failure === undefined) {
      // The request bound cutting a summary is that summary out of time (`summaryAtLimit`);
      // the whole-turn bound or the owner's own cut says nothing about the summary.
      const timedOut = this.summaryFrom !== undefined && failure === this.options.requestCut;
      const summaries = timedOut ? this.options.summaries : undefined;
      summaries?.stop();
      this.failure = summaries ? SUMMARY_FAILED_TEXT : failure;
    }
    if (this.options.local) this.session.abortCompaction();
    return this.session.abort();
  }

  /**
   * The safe stop (`ModelSession.stopSafely`): the gate refuses every call
   * from now on, the calls it let run finish and Pi records their results,
   * the batch's refused calls record why they did not run, and then the
   * turn is cut - before Pi polls for steers, so the ones it holds stay the
   * owner's. A second ask joins the first.
   */
  stopSafely(options: SafeStopOptions = {}): Promise<SafeStopOutcome> {
    if (this.stop) return this.stop.promise;
    const finishes = [...this.promptFinishes];
    if (finishes.length === 0 && !this.session.isStreaming) return Promise.resolve("stopped");
    const { signal } = options;
    if (signal?.aborted) return Promise.resolve("withdrawn");
    let settle!: (outcome: SafeStopOutcome) => void;
    const promise = new Promise<SafeStopOutcome>((resolve) => {
      settle = resolve;
    });
    const stop = { promise, cut: false, options };
    this.stop = stop;
    const end = (outcome: SafeStopOutcome) => {
      if (this.stop === stop) this.stop = undefined;
      signal?.removeEventListener("abort", withdraw);
      settle(outcome);
    };
    const withdraw = () => {
      if (!stop.cut) end("withdrawn");
    };
    signal?.addEventListener("abort", withdraw, { once: true });
    void Promise.all(finishes)
      .then(() => this.session.waitForIdle())
      .then(
        () => end("stopped"),
        () => end("stopped"),
      );
    this.checkStop();
    return promise;
  }

  /** The safe stop cuts the turn once nothing it let run is still running. */
  private checkStop(): void {
    const stop = this.stop;
    if (!stop || stop.cut) return;
    const calls = [...this.executing.values()];
    if (calls.length > 0 || this.inToolBatch) {
      stop.options.waiting?.(calls);
      return;
    }
    stop.cut = true;
    stop.options.waiting?.([]);
    this.keptSteers.push(...this.session.clearQueue().steering);
    void this.abort().catch(() => {});
  }

  /** Nothing is held between turns: an in-process session has no client to let go of. */
  async detach(): Promise<void> {}

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    // abort() waits for Pi's run (including noncancellable callbacks), unlike
    // dispose(), which immediately disconnects the transcript writer.
    void this.session
      .abort()
      .then(async () => {
        await Promise.all(this.promptFinishes);
        this.unsubscribeTracking();
        this.options.shellCalls?.close();
        this.session.dispose();
        this.markClosed();
      })
      .catch(this.failClosed);
  }

  closed(): Promise<void> {
    return this.closedPromise;
  }

  shellCommands(listener: (body: ShellAuditBody) => void): () => void {
    return this.options.shellCalls?.listen(listener) ?? (() => {});
  }

  private onPiEvent(event: unknown): void {
    const type = eventType(event);
    if (type === "tool_execution_start" || type === "tool_execution_end") this.noteShell(event);
    // A run Pi began after the safe stop's cut is cut too.
    if (this.stop?.cut && (type === "agent_start" || type === "turn_start"))
      void this.session.abort().catch(() => {});
    if (type === "tool_execution_start") this.inToolBatch = true;
    if (type === "compaction_start")
      this.summaryFrom = (sentRequests.get(this.session)?.at(-1)?.seq ?? -1) + 1;
    if (type === "compaction_end") this.summaryEnded(event);
    if (type === "message_end") {
      const message = (event as { message?: { role?: unknown; toolCallId?: unknown } }).message;
      if (message?.role === "toolResult" && typeof message.toolCallId === "string") {
        if (this.executing.delete(message.toolCallId)) this.checkStop();
      }
    }
    if (type === "turn_end" && this.inToolBatch) {
      this.inToolBatch = false;
      this.checkStop();
    }
    if (this.promptOpen && type === "message_end") {
      this.noteServed(event);
      const message = (event as { message?: AssistantMessage }).message;
      if (message?.role === "assistant") this.lastAssistant = message;
    }
    if (this.promptOpen && this.failure === undefined && type === "turn_end") {
      this.countModelTurn(event);
    }
  }

  /** A failed summary with a try at the limit (`summaryAtLimit`) ends the conversation. */
  private summaryEnded(event: unknown): void {
    const from = this.summaryFrom;
    this.summaryFrom = undefined;
    if (from === undefined || !(event as { errorMessage?: unknown }).errorMessage) return;
    const sent = sentRequests.get(this.session) ?? [];
    if (sent.some((call) => call.seq >= from && summaryAtLimit(call)))
      this.options.summaries?.stop();
  }

  /**
   * A bash call as Pi runs it: its arguments as the model gave them, so a
   * shell prefix or wrapper of the person's own cannot hide the command.
   */
  private noteShell(event: unknown): void {
    const shells = this.options.shellCalls;
    const call = event as {
      type: string;
      toolCallId?: unknown;
      toolName?: unknown;
      args?: unknown;
      isError?: unknown;
    };
    if (!shells || call.toolName !== "bash" || typeof call.toolCallId !== "string") return;
    if (call.type === "tool_execution_end") {
      shells.ended(call.toolCallId, call.isError === true);
      return;
    }
    const args = (call.args ?? {}) as { command?: unknown; description?: unknown };
    if (typeof args.command !== "string") return;
    shells.started(call.toolCallId, {
      command: args.command,
      ...(typeof args.description === "string" ? { description: args.description } : {}),
    });
  }

  /**
   * One model turn answered. Its tools have run by the time Pi ends the
   * turn, and their results are what the loop would ask the model about
   * next, so a turn at the cap whose tools ran is where the loop stops,
   * before that request - where Claude's client stops at `maxTurns`. A
   * failed attempt Pi retries is not a turn that answered.
   */
  private countModelTurn(event: unknown): void {
    const cap = this.options.maxModelTurns;
    const turn = event as { message?: { stopReason?: unknown }; toolResults?: unknown };
    const stopReason = turn.message?.stopReason;
    if (cap <= 0 || stopReason === "error" || stopReason === "aborted") return;
    this.modelTurns += 1;
    const toolsRan = Array.isArray(turn.toolResults) && turn.toolResults.length > 0;
    if (this.modelTurns >= cap && toolsRan) void this.abort(modelTurnsErrorMessage(cap));
  }

  /**
   * The words an input was given with. Pi shrinks a picture past the model's
   * size (2000 pixels a side by default) and adds a line saying so after the
   * words it serves, so a message served with only those lines added reads
   * as the words its owner gave and knows it by.
   */
  private givenWords(served: string): string {
    if (this.given.includes(served)) return served;
    const given = this.given.find(
      (words) =>
        served.startsWith(`${words}\n\n`) &&
        served
          .slice(words.length + 2)
          .split("\n")
          .every((line) => PI_PICTURE_NOTE.test(line)),
    );
    return given ?? served;
  }

  private takeSteerOrder(textSha256: string): string | undefined {
    const at = this.steerOrders.findIndex((queued) => queued.textSha256 === textSha256);
    return at < 0 ? undefined : this.steerOrders.splice(at, 1)[0]?.order;
  }

  /**
   * A user message reached the model's context. Agent state already holds
   * it and Pi persists it right after the listeners, so the tree's current
   * leaf is the entry it follows, and its read names the entry Pi saved it
   * as once the listeners return. A save that failed stops the prompt
   * before its model request, so it reads nothing: the input never
   * reached the model. The first
   * one of a prompt is the prompt itself; later ones are steers queued into
   * the running turn, each the oldest queued with its words, as Pi serves
   * its queue in order.
   */
  private noteServed(event: unknown): void {
    const message = (event as { message?: unknown }).message;
    if (!message || typeof message !== "object") return;
    if ((message as { role?: unknown }).role !== "user") return;
    const text = this.givenWords(userText((message as { content?: unknown }).content));
    const item: (typeof this.served)[number] = {
      message,
      textSha256: sha256(text),
      parentEntryId: this.session.sessionManager.getLeafId(),
    };
    if (this.servedPromptPending) {
      this.servedPromptPending = false;
      const live = this.session.messages;
      const prefix = live.at(-1) === message ? live.slice(0, -1) : live;
      item.prefix = { messageCount: prefix.length, sha256: sha256(JSON.stringify(prefix)) };
    }
    const order = item.prefix ? this.promptOrder : this.takeSteerOrder(item.textSha256);
    this.served.push(item);
    queueMicrotask(() => {
      const manager = this.session.sessionManager;
      const saved = manager
        .getEntries()
        .find((entry) => entry.type === "message" && entry.message === message);
      if (!saved) return;
      for (const listener of this.readListeners) {
        listener({
          type: "input_read",
          textSha256: item.textSha256,
          entry: `id:${manager.getSessionId()}/${saved.id}`,
          ...(order ? { order } : {}),
        });
      }
    });
  }
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function requestCutOf(spec: Pick<SessionSpec, "bounds">): { requestCut?: string } {
  const ms = spec.bounds?.watched?.requestTimeoutMs ?? 0;
  return ms > 0 ? { requestCut: requestTimeoutErrorMessage(ms) } : {};
}

function userText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) =>
      part && typeof part === "object" && (part as { type?: unknown }).type === "text"
        ? String((part as { text?: unknown }).text ?? "")
        : "",
    )
    .join("");
}

/**
 * Record the contract that serves this session in the session file itself
 * (contract v1.1 provenance): a custom entry, which never reaches the
 * model, appended when the session's newest one names a different contract
 * version, prompt, tool surface, or served instructions. The stamp is the
 * spec's - the role computed it - and the dispatch corpus stamps every
 * later turn with it. `prompt_sha` covers the byte-stable prompt alone, so
 * the trainable contract is never moved by the captain's own text;
 * `instructions_sha` is that text's (docs/sequences.md).
 */
function recordContract(
  sessionManager: SessionManager,
  stamp: ContractStamp | undefined,
  instructionsSha?: string,
): void {
  if (!stamp) return;
  const recorded = sessionManager
    .getEntries()
    .filter((entry) => entry.type === "custom" && entry.customType === FIRSTMATE_CONTRACT_ENTRY)
    .at(-1) as
    | {
        data?: {
          version?: unknown;
          prompt_sha?: unknown;
          tools_sha?: unknown;
          instructions_sha?: unknown;
        };
      }
    | undefined;
  if (
    recorded?.data?.version === stamp.version &&
    recorded.data.prompt_sha === stamp.promptSha &&
    recorded.data.tools_sha === stamp.toolsSha &&
    recorded.data.instructions_sha === instructionsSha
  ) {
    return;
  }
  sessionManager.appendCustomEntry(FIRSTMATE_CONTRACT_ENTRY, {
    version: stamp.version,
    prompt_sha: stamp.promptSha,
    ...(instructionsSha ? { instructions_sha: instructionsSha } : {}),
    tools_sha: stamp.toolsSha,
  });
}

/** Pi derives the request's output budget from model.maxTokens: a copy with the cap bounds every assistant message. */
function boundedModel<M extends { maxTokens?: number }>(
  model: M,
  maxOutput: number | undefined,
): M {
  // The catalog object itself is shared and never mutated.
  return maxOutput !== undefined &&
    typeof model.maxTokens === "number" &&
    model.maxTokens > maxOutput
    ? { ...model, maxTokens: maxOutput }
    : model;
}

function modelOf(spec: SessionSpec, runtime: ModelRuntime) {
  if (!spec.model) throw new Error("A Pi session needs a model.");
  const model = runtime.getModel(spec.model.provider, spec.model.id);
  if (!model) {
    throw new Error(`Unknown model ${spec.model.provider}/${spec.model.id}`);
  }
  return boundedModel(model, spec.bounds?.request?.maxOutputTokens);
}

async function openOneShot(
  deps: PiSessionDeps,
  spec: SessionSpec,
  runtime: ModelRuntime,
): Promise<ModelSession> {
  const request = spec.bounds?.request;
  const sessionManager = SessionManager.inMemory(spec.cwd);
  const custom = Boolean(spec.model && isCustomApiProvider(spec.model.provider));
  const settingsManager = SettingsManager.inMemory({
    ...(custom ? { cacheWarming: "off" as const } : {}),
    // One bounded call: nothing rolls, so nothing compacts. The retries are
    // the spec's: an answer that has to be fought for is one the caller is
    // better off abstaining from.
    compaction: { enabled: false },
    retry: {
      enabled: !custom,
      ...(request?.retries !== undefined ? { maxRetries: request.retries } : {}),
    },
  });

  const resourceLoader = createCrewmateResourceLoader(
    spec.instructions.base,
    () => spec.instructions.served?.text,
  );
  await resourceLoader.reload();

  const observed = observeRequests(runtime);
  const { session } = await createAgentSession({
    cwd: spec.cwd,
    agentDir: deps.agentDir,
    modelRuntime: observed.runtime,
    model: modelOf(spec, runtime),
    thinkingLevel: spec.thinking.level,
    resourceLoader,
    sessionManager,
    settingsManager,
    noTools: "builtin",
    customTools: piToolsOf(spec.tools),
  });
  sentRequests.set(session, observed.requests);
  return new PiOneShotSession(session, spec.owner);
}

/**
 * Budget compaction in Pi's own token count. Kept turns are a quarter of the
 * history room and never more than Pi's default; the reserve is sized so the
 * summary is that quarter, and never more than Pi's default. A connection's
 * stated values replace those within the history room, kept turns within
 * what the reserve Pi is given leaves of it. The spec's app-owned rule
 * lowers the trigger further (`compactionCeiling`). Rebudget at
 * each prompt boundary so a resumed session uses the current model. Overflow
 * still uses Pi's real compactor and its single retry.
 */
function budgetCustomCompaction(
  session: AgentSession,
  compaction: SessionCompaction | undefined,
  summaryBudget: { maxTokens: number | undefined },
  defaultReserve = DEFAULT_COMPACTION_SETTINGS.reserveTokens,
): number {
  summaryBudget.maxTokens = undefined;
  const model = session.model;
  if (!model) return defaultReserve;
  const custom = isCustomApiProvider(model.provider);
  if (!custom && !compaction) return defaultReserve;
  const historyRoom = custom
    ? Math.max(0, model.contextWindow - model.maxTokens - piPrefixTokens(session))
    : 0;
  const quarter = Math.max(1, Math.floor(historyRoom / 4));
  const stated = custom ? customCompaction(model.provider, model.id) : undefined;
  const within = (tokens: number) => Math.max(1, Math.min(tokens, historyRoom));
  const summaryShare = 0.8;
  const reserve = custom
    ? stated?.reserveTokens
      ? within(stated.reserveTokens)
      : Math.min(DEFAULT_COMPACTION_SETTINGS.reserveTokens, Math.ceil(quarter / summaryShare))
    : defaultReserve;
  const ceiling = compactionCeiling(session, model, compaction, reserve);
  // Pi triggers above window - reserve. Recompute rather than retaining a
  // previous large-window reserve when the next attachment uses a smaller model.
  const reserveTokens = Math.max(
    reserve,
    ceiling === undefined ? 0 : model.contextWindow - ceiling,
  );
  session.settingsManager.applyOverrides({
    compaction: {
      ...(custom
        ? {
            // Kept turns and the summary share the history room below Pi's trigger:
            // keeping more leaves the session above it right after compacting.
            keepRecentTokens: stated?.keepRecentTokens
              ? Math.max(1, Math.min(stated.keepRecentTokens, historyRoom - reserveTokens))
              : Math.min(DEFAULT_COMPACTION_SETTINGS.keepRecentTokens, quarter),
          }
        : {}),
      reserveTokens,
    },
  });
  // Size the first summary attempt from the history reserve, not from an
  // earlier trigger for price. The request observer handles a failed attempt.
  summaryBudget.maxTokens = custom ? Math.max(1, Math.floor(reserve * summaryShare)) : undefined;
  return reserve;
}

/**
 * The context an app-owned rule keeps a session under, when it states one.
 * Past a price step every input token costs more, so a session asked to stay
 * below one treats it as Pi treats the window: it summarizes once the context
 * passes the step less the same reserve, which leaves room for the incoming
 * prompt and the error in Pi's estimate.
 *
 * A step counts only when that trigger sits a reserve above what a summary
 * keeps (the instructions, tool schemas and Pi's kept turns); below it Pi
 * would summarize before every request and never get under, so the rule
 * takes the model's next step, or leaves Pi's own trigger. Copilot's plan
 * counts premium requests, not tokens (docs/quota.md), so its listed prices
 * are no cost a summary saves.
 */
function compactionCeiling(
  session: AgentSession,
  model: NonNullable<AgentSession["model"]>,
  compaction: SessionCompaction | undefined,
  reserve: number,
): number | undefined {
  let steps: number[] = [];
  const tiers = model.cost.tiers ?? [];
  if (compaction?.belowPriceStep && model.provider !== COPILOT_PROVIDER_ID && tiers.length > 0) {
    const kept =
      piPrefixTokens(session) + session.settingsManager.getCompactionKeepRecentTokens(model);
    steps = tiers
      .map((tier) => tier.inputTokensAbove)
      .filter((step) => step - reserve > kept + reserve);
  }
  const limits = [
    ...(compaction?.maxContextTokens === undefined ? [] : [compaction.maxContextTokens]),
    ...(steps.length > 0 ? [Math.min(...steps) - reserve] : []),
  ];
  return limits.length > 0 ? Math.min(...limits) : undefined;
}

/** Instructions and tool schemas, counted the way Pi's compactor counts them. */
function piPrefixTokens(session: AgentSession): number {
  const prompt = estimateTokens({ role: "system", content: session.systemPrompt, timestamp: 0 });
  const tools = session.agent.state.tools;
  return prompt + (tools.length > 0 ? Math.ceil(JSON.stringify(tools).length / 4) : 0);
}

async function openRolling(
  deps: PiSessionDeps,
  spec: SessionSpec,
  record: Extract<SessionSpec["shape"], { turns: "rolling" }>["record"],
  binding: Extract<SessionSpec["binding"], { backend: "pi" }>,
): Promise<ModelSession> {
  const local = binding.local === true;
  const custom = Boolean(spec.model && isCustomApiProvider(spec.model.provider));
  const request = spec.bounds?.request;
  const sessionFile = record.resume?.backend === "pi" ? record.resume.sessionFile : undefined;
  const sessionManager = sessionFile
    ? SessionManager.open(sessionFile, record.dir, spec.cwd)
    : SessionManager.create(spec.cwd, record.dir);
  // A quit in the middle of a tool call leaves it unanswered (INF-3089).
  if (sessionFile) answerUnansweredCalls(sessionManager);

  const settingsManager = SettingsManager.inMemory({
    ...(custom ? { cacheWarming: "off" as const } : {}),
    compaction: {
      enabled: true,
      ...(local ? { reserveTokens: LOCAL_CONTEXT_RESERVE, keepRecentTokens: 4096 } : {}),
    },
    retry: {
      enabled: !custom,
      ...(request?.retries !== undefined ? { maxRetries: request.retries } : {}),
      provider: {
        timeoutMs: local ? LOCAL_PROVIDER_TIMEOUT_MS : PI_PROVIDER_TIMEOUT_MS,
      },
    },
    defaultThinkingLevel: spec.thinking.level,
  });

  // The served instructions are read through this holder at every rebuild,
  // so a re-serve only swaps what it holds (`serveInstructions`).
  const instructions = { current: spec.instructions.served };
  const resourceLoader = createCrewmateResourceLoader(
    spec.instructions.base,
    () => instructions.current?.text,
  );
  await resourceLoader.reload();

  const summaryBudget: { maxTokens: number | undefined } = { maxTokens: undefined };
  const observed = observeRequests(binding.runtime, () => summaryBudget.maxTokens);
  // A local model keeps its own bounded summaries and terminal failures.
  const summaries = local ? undefined : guardSummaries(observed.runtime, deps.summaryTimeoutMs);
  const { session } = await createAgentSession({
    cwd: spec.cwd,
    agentDir: deps.agentDir,
    modelRuntime: summaries?.runtime ?? observed.runtime,
    model: modelOf(spec, binding.runtime),
    thinkingLevel: spec.thinking.level,
    resourceLoader,
    sessionManager,
    settingsManager,
    // The built-ins stay off structurally; the session's whole surface is
    // the spec's tools (they are enabled without a `tools` allowlist).
    noTools: "builtin",
    customTools: piToolsOf(spec.tools),
  });
  sentRequests.set(session, observed.requests);
  // Resume can restore a previous medium/high from the JSONL; pin the
  // spec's level again so a grok-4.6 rebind cannot inherit an unbounded
  // effort. A per-turn session raises it for one turn only (WI-13).
  session.setThinkingLevel(spec.thinking.level);
  recordContract(sessionManager, record.stamp, instructions.current?.sha);

  return new PiRollingSession(session, {
    owner: spec.owner,
    maxModelTurns: request?.maxModelTurns ?? 0,
    local,
    perTurn: spec.thinking.perTurn === true,
    compaction: spec.compaction,
    summaryBudget,
    stripFailed: spec.bounds?.watched !== undefined,
    stamp: record.stamp,
    instructions,
    ...(summaries ? { summaries } : {}),
    ...requestCutOf(spec),
  });
}

/** A line about the person's plugins for a developer, as the Claude sessions' log keeps it. */
const notePlugins = (line: string) => console.warn(`[pi-session] ${line}`);

/**
 * A rolling session with Pi's coding set: the spec's tools beside Pi's own
 * (a tool of the spec's that shares a builtin's name replaces it, and the
 * host's bash replaces Pi's when the factory has one), in the spec's
 * record dir. With no model the spec defers to Pi, which reopens a resumed
 * session on the model and effort its record names; a model is served at
 * the spec's effort, clamped to what the model offers.
 */
async function openCoding(
  deps: PiSessionDeps,
  spec: SessionSpec,
  record: Extract<SessionSpec["shape"], { turns: "rolling" }>["record"],
  binding: Extract<SessionSpec["binding"], { backend: "pi" }>,
  staged: string | undefined,
  ownTools: readonly ToolDefinition[] = [],
): Promise<ModelSession> {
  const request = spec.bounds?.request;
  const sessionFile = record.resume?.backend === "pi" ? record.resume.sessionFile : undefined;
  const sessionManager = sessionFile
    ? SessionManager.open(sessionFile, record.dir, spec.cwd)
    : SessionManager.create(spec.cwd, record.dir);
  // A quit in the middle of a tool call leaves it unanswered (INF-3089).
  if (sessionFile) answerUnansweredCalls(sessionManager);

  const custom = Boolean(spec.model && isCustomApiProvider(spec.model.provider));
  const settingsManager = SettingsManager.inMemory({
    ...(custom ? { cacheWarming: "off" as const } : {}),
    compaction: { enabled: true },
    retry: {
      enabled: !custom,
      ...(request?.retries !== undefined ? { maxRetries: request.retries } : {}),
    },
  });

  // The working copy's own AGENTS.md (or CLAUDE.md) and skills, from its
  // root alone (FI3-789).
  const read = spec.personalResources
    ? personalResources(
        spec.personalRoot,
        new Set(projectSkillFolders(spec).map((skill) => skill.name)),
        await personalPluginSource(spec),
      )
    : undefined;
  // A plugin is served from its own files alone, staged beside the record;
  // with nowhere to stage them, or a stage that fails, no plugin is served.
  const personal = read && {
    ...read,
    plugins: staged
      ? await stagePluginTrees(read.plugins, join(staged, "plugin-files"), notePlugins).catch(
          (error: unknown) => {
            // i18n-exempt: a line in the app's own log, for a developer.
            notePlugins(`the plugin skills were not staged: ${String(error)}`);
            return [];
          },
        )
      : [],
  };
  const runbookSkills =
    spec.runbookSkills && staged
      ? await stageRunbookSkills(spec.runbookSkills, join(staged, "runbook-skills"))
      : [];
  const resourceLoader = createCrewmateResourceLoader(spec.instructions.base, undefined, {
    runbookSkills,
    cwd: spec.cwd,
    ...(spec.noRepositorySkills ? { noRepositorySkills: true as const } : {}),
    ...(personal ? { personal } : {}),
  });
  await resourceLoader.reload();

  const runBash = deps.runBash;
  // Pi's own call events start and end each command; the bash runner adds
  // its exit code, or the job it became and that job's end.
  const shellCalls = new ShellCalls({ workingCopy: spec.cwd });
  // A fenced session has only reads confined to its working copy: none of
  // Pi's own set, and no shell.
  const customTools: ToolDefinition[] = [
    ...piToolsOf(spec.tools),
    ...ownTools,
    ...(spec.fenced ? fencedPiReadTools(spec.cwd) : []),
    ...(runBash && !spec.fenced
      ? [
          createEventBashTool(async (input, callId) => {
            const outcome = await runBash({
              ownerId: spec.owner,
              command: input.command,
              cwd: spec.cwd,
              ...(input.background !== undefined ? { background: input.background } : {}),
              ...(spec.shell ? { shell: spec.shell } : {}),
              jobEnded: (end) => shellCalls.jobEnded(callId, end),
            });
            shellCalls.answered(
              callId,
              outcome.kind === "done" ? { exitCode: outcome.exitCode } : { jobId: outcome.jobId },
            );
            return outcome;
          }, spec.load),
        ]
      : []),
  ];
  const runtime = binding.runtime;
  const routedModel = spec.model ? runtime.getModel(spec.model.provider, spec.model.id) : undefined;
  const level = spec.thinking.level;
  const reasoning = routedModel
    ? clampThinkingLevel(
        routedModel,
        runtime,
        level === "off" ? undefined : level,
        spec.thinking.quick === true,
      )
    : undefined;
  // A custom tool sharing a builtin's name replaces it (R2: the event-driven
  // bash shadows Pi's blocking bash), so the builtin never competes.
  const customNames = new Set(customTools.map((tool) => tool.name));
  const builtins = spec.fenced ? [] : PI_CODING_BUILTINS.filter((name) => !customNames.has(name));
  const summaryBudget: { maxTokens: number | undefined } = { maxTokens: undefined };
  const observed = observeRequests(runtime, () => summaryBudget.maxTokens);
  const summaries = guardSummaries(observed.runtime, deps.summaryTimeoutMs);
  const { session } = await createAgentSession({
    cwd: spec.cwd,
    agentDir: deps.agentDir,
    modelRuntime: summaries.runtime,
    ...(routedModel ? { model: routedModel } : {}),
    // Model's own sends no level, as off does for a model Pi marks non-reasoning.
    ...(reasoning
      ? { thinkingLevel: reasoning.level === "default" ? "off" : reasoning.level }
      : {}),
    resourceLoader,
    sessionManager,
    settingsManager,
    // The allowlist gates custom tools too: every custom tool must be named
    // here or it is silently disabled.
    tools: [...builtins, ...customTools.map((tool) => tool.name)],
    customTools,
  });
  sentRequests.set(session, observed.requests);
  gatePiCalls(session, spec);

  if (personal) sessionManager.appendCustomEntry("personal-resources", personal.digests);
  return new PiRollingSession(session, {
    owner: spec.owner,
    maxModelTurns: request?.maxModelTurns ?? 0,
    local: false,
    perTurn: spec.thinking.perTurn === true,
    compaction: spec.compaction,
    summaries,
    ...requestCutOf(spec),
    summaryBudget,
    stripFailed: spec.bounds?.watched !== undefined,
    stamp: record.stamp,
    instructions: { current: undefined },
    ...(reasoning ? { reasoning } : {}),
    shellCalls,
  });
}

/**
 * Pi's session factory. Its exact call shape into Pi is pinned by the
 * crewmate's, the seat's and the classifier's realSession contract tests;
 * change them together.
 */
export function createPiSessionFactory(deps: PiSessionDeps): SessionFactory {
  const factory: SessionFactory = {
    backend: "pi",
    controlProfile: PI_CONTROL_PROFILE,
    open: async (spec) => {
      if (spec.machine !== LOCAL_MACHINE_ID) {
        throw new Error(`A Pi session cannot run on machine ${spec.machine}.`);
      }
      const originalBinding = spec.binding;
      // A Codex crewmate's web search runs on its own account's runtime as
      // it came, so the crewmate's speed choice never rides the search.
      const searchModel = servesCodexSearch(spec) ? spec.model : undefined;
      const searchTools =
        searchModel && originalBinding.backend === "pi"
          ? [
              createWebSearchTool((query, signal) =>
                runCodexSearch(
                  {
                    open: factory.open,
                    runtime: originalBinding.runtime,
                    ...(originalBinding.accountId ? { accountId: originalBinding.accountId } : {}),
                    machine: spec.machine,
                    owner: spec.owner,
                    model: searchModel,
                    cwd: spec.cwd,
                  },
                  query,
                  signal,
                ),
              ),
            ]
          : [];
      if (originalBinding.backend === "pi") {
        spec = {
          ...spec,
          binding: {
            ...originalBinding,
            runtime: speedRuntime(
              originalBinding.runtime,
              spec,
              deps.speedCapabilities ?? (() => undefined),
            ),
          },
        };
      }
      const binding = spec.binding;
      if (binding.backend !== "pi") {
        throw new Error(`A Pi session cannot serve a ${binding.backend} binding.`);
      }
      if (!admits(PI_CONTROL_PROFILE, spec.needs)) {
        throw new Error("A Pi session cannot steer the way this session needs.");
      }
      if (spec.builtins === "coding") {
        if (spec.shape.turns !== "rolling") {
          throw new Error("A Pi session serves the coding built-ins on a rolling session only.");
        }
        // The runbook skills and the person's plugins are staged in this
        // session's own folder beside its record, held until it closes
        // (INF-2054): Pi reads them where it was told they are for as long
        // as it runs.
        const staging =
          spec.runbookSkills || spec.personalResources
            ? await claimStagingFolder(spec.shape.record.dir)
            : undefined;
        try {
          const session = await openCoding(
            deps,
            spec,
            spec.shape.record,
            binding,
            staging?.dir,
            searchTools,
          );
          if (staging) void session.closed().then(staging.release, staging.release);
          return session;
        } catch (caught) {
          staging?.release();
          throw caught;
        }
      }
      return spec.shape.turns === "rolling"
        ? openRolling(deps, spec, spec.shape.record, binding)
        : openOneShot(deps, spec, binding.runtime);
    },
  };
  return factory;
}

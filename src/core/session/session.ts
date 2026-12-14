import type { CrewApproval } from "@shared/approvalMode";
import type { ShellAuditBody } from "@shared/auditEvents";
import type { CutOff } from "@shared/authFailure";
import type { CrewSpeed, SpeedSelection } from "@shared/crewSpeed";
import type { FmEvent } from "@shared/events";
import type { Reasoning } from "@shared/reasoning";
import type { SourceIdentity } from "@shared/selfSource";
import type { ToolObservation } from "@shared/toolCompletion";
import type { RunbookSkillFiles, ServedRunbook } from "../../shared/runbooks";
import type { ServedInstructions, ServedState } from "../orchestrator/seat";
import type { ModelRuntime } from "../pi/types";
import type { BoundTool, CrewmateToolDelegate } from "./tools";

/**
 * One model session for three roles: the backend-neutral contract the
 * crewmate, the Firstmate seat and the classifier each open a session
 * through, the role being nothing but the options it passes (its preset:
 * `crewmateSessionSpec`, `seatSessionSpec`, `questionSessionSpec`). Pi,
 * Claude and Antigravity are its implementations, each behind its own seam
 * (`src/core/pi/`, `src/core/claude/`, `src/core/antigravity/`, which so far
 * serves crewmates only); nothing here imports a backend's
 * runtime. An account becomes a binding in one place (`binding.ts`).
 *
 * Every session is opened on a machine (decision D-11): `machine` rides
 * every spec and every factory refuses a machine it cannot reach. This Mac
 * is `LOCAL_MACHINE_ID`; a crewmate's conversation held on a computer that
 * runs work opens on that computer's factories (src/core/placed/).
 */

/** This Mac, where every session runs unless its task names another computer. */
export const LOCAL_MACHINE_ID = "local";

export type SessionBackend = "pi" | "claude" | "antigravity" | "kiro";

/**
 * What a backend can honestly deliver on the control plane. Steer is the
 * axis that splits the field: the Firstmate role requires native mid-turn
 * steer (steer-only turns, captain rev-5); crewmates tolerate an explicit
 * followup-queue emulation (deliver as the next turn, surfaced honestly).
 * `steer: "none"` is deliberately not representable - it is never built.
 * A role states what it needs on its spec (`needs`), and a factory refuses
 * a spec its profile does not admit (`admits`).
 */
export type ControlProfile = {
  steer: "native" | "followup-queue";
  interruptGranularity: "turn" | "process";
  /** Whether the backend pushes plan-window quota events on its own. */
  quotaEvents: boolean;
  /**
   * Where this backend's background work runs, and so whether the host can
   * ever prove a crewmate has STOPPED (S7c, R4.8 question 2). `host`: the
   * backend's shell is the host's own tool, so a background job sits in the
   * job registry and its exit arrives as a lane row - with the registry,
   * the lane, the runtime state and a pending settle all empty, nothing
   * will ever start the next turn. `client`: the backend runs its own
   * background work (Claude's continuations), so the host sees
   * activity but never a provable stop, and the whose-turn rule answers
   * "cannot tell" and lets the stall clock decide.
   */
  backgroundWork: "host" | "client";
  /**
   * How this backend says why a turn failed (docs/quota.md "Typed
   * cut-offs"). `typed`: every failure is classified from the provider's
   * own fields, so a `turn_failed` carries its `cutOff` or is an ordinary
   * failure, and the host never reads the error's words. `text`: the
   * backend has only prose, which the one prose classifier
   * (`isAuthFailureMessage`) reads.
   */
  failureSignals: "typed" | "text";
  /**
   * The longest first mate tool answer this client hands its model whole,
   * in characters and in UTF-8 bytes; absent when it hands over any answer
   * whole. The first mate's tools page a longer answer inside it
   * (`pageToolAnswers`, src/core/session/answerPages.ts), since a client
   * that cuts or files one on its own leaves the first mate, which has no
   * file tool, reading part of it.
   */
  toolAnswerWhole?: number;
};

/**
 * Which backend serves a session, and on what. A Pi binding carries the
 * runtime its account (or the base runtime) resolved to; a Claude binding
 * names the account whose login serves it, because the Claude client holds
 * its own sign-in and the app never builds a runtime for it. `local` marks
 * the dev local seat's runtime (bounded compaction, terminal failures).
 */
export type SessionBinding =
  | { backend: "pi"; accountId?: string; runtime: ModelRuntime; local?: boolean }
  | { backend: "claude"; accountId: string }
  /** Antigravity holds its own Google sign-in, as Claude's client holds its own (`src/core/antigravity/`). */
  | { backend: "antigravity"; accountId: string }
  | { backend: "kiro"; accountId: string; rootDir: string };

/** An image riding a prompt or steer (base64, no data: prefix). */
export type SessionImage = { mimeType: string; data: string };

export type ThinkingLevel = "low" | "medium" | "high" | "xhigh" | "max";

/** One offered rung below the level the model would actually serve, never below its floor. */
export function quickThinkingLevel<T extends string>(served: T, offered: readonly T[]): T {
  const index = offered.indexOf(served);
  return (index > 0 ? offered[index - 1] : undefined) ?? served;
}

/**
 * The level a coding session opens at, out of `offered` (weakest first, in
 * `order`'s terms): the requested level, or the nearest below it the model
 * offers (its weakest when none is), then one offered rung lower for Quick
 * care. `lower` says which of the two put it below the request (FI3-439);
 * undefined when the model offers no level at all.
 */
export function openingReasoning<T extends string>(
  order: readonly T[],
  offered: readonly T[],
  requested: T,
  quick: boolean,
): { level: T; lower?: "quick" | "capped" } | undefined {
  const at = order.indexOf(requested);
  const served = [...offered].reverse().find((level) => order.indexOf(level) <= at) ?? offered[0];
  if (served === undefined) return undefined;
  const level = quick ? quickThinkingLevel(served, offered) : served;
  if (level !== served) return { level, lower: "quick" };
  return order.indexOf(level) < at ? { level, lower: "capped" } : { level };
}

/**
 * Where a rolling session resumes from. Each backend keeps its own: the two
 * transcript formats do not carry across.
 */
export type SessionResume =
  | { backend: "pi"; sessionFile: string }
  | { backend: "claude"; sessionId: string }
  | { backend: "antigravity"; sessionId: string }
  | { backend: "kiro"; sessionId: string };

/**
 * How an Antigravity conversation's resume token starts: the program names
 * its own conversations, so the prefix keeps one from reading as a Claude
 * session (`crewmateResume`, src/core/orchestrator/crewSession.ts).
 */
export const ANTIGRAVITY_TOKEN = "antigravity:";
export const KIRO_TOKEN = "kiro:";

/**
 * The name a resume token's record takes in a task's sessions folder
 * (`<name>.jsonl`): a Claude session's id, or an Antigravity conversation's
 * id without its prefix, the name `AntigravityRecord` writes. A Pi token is
 * its own file's path and keeps it.
 */
export function recordNameOf(token: string): string {
  if (token.startsWith(KIRO_TOKEN)) return token.slice(KIRO_TOKEN.length);
  return token.startsWith(ANTIGRAVITY_TOKEN) ? token.slice(ANTIGRAVITY_TOKEN.length) : token;
}

/**
 * A rolling session that started over under a new id at an attachment
 * point instead of resuming: the id it would have resumed, and which part
 * of the prompt array it serves had changed since that session started.
 * `prompt` is the prompt as the client recorded it at the start: the
 * system prompt and the tools it had then, as they were described then.
 */
export type SessionRenewal = { from: string; changed: readonly ("prompt" | "instructions")[] };

/**
 * The contract fingerprint a role stamps on its record. `tools`, when the
 * role fingerprints each tool too, names each tool's own sha: a resumed
 * session whose client serves the tools it recorded at its start then
 * starts over when a tool it had is described differently now, or a tool
 * came or went.
 */
export type ContractStamp = {
  version: string;
  promptSha: string;
  toolsSha: string;
  tools?: Readonly<Record<string, string>>;
};

/**
 * A rolling session takes many prompts and steers and keeps an app-owned
 * durable record in `dir`; a one-shot answers one prompt, takes no steer
 * and writes nothing.
 */
export type SessionShape =
  | {
      turns: "rolling";
      record: {
        dir: string;
        resume?: SessionResume;
        stamp?: ContractStamp;
        /** Only reattach to the conversation held on a computer that runs work (`CrewmateSpec.reattach`). */
        reattach?: boolean;
        /** A new conversation, never the one held on a computer that runs work (`CrewmateSpec.fresh`). */
        fresh?: boolean;
      };
    }
  | { turns: "one" };

/**
 * Time bounds (`watched`) are enforced by one neutral watcher on the host's
 * ticker over the session's own events, both backends identically; request
 * bounds are applied by each backend in its own terms.
 */
export type SessionBounds = {
  watched?: {
    /** One uninterrupted inference: from a request start or the last tool end. */
    requestTimeoutMs?: number;
    /** One prompt, whole. */
    turnTimeoutMs?: number;
  };
  request?: {
    maxOutputTokens?: number;
    /** Model round trips per prompt: Claude's `maxTurns`; Pi counts its own turn ends. */
    maxModelTurns?: number;
    /** Provider-side retries: Pi's knob; the Claude client keeps its own. */
    retries?: number;
  };
};

/** Variables, and folders to put first on the search path, that a session's shell carries. */
export type TaskShell = { env: Readonly<Record<string, string>>; path: readonly string[] };

/**
 * `maxContextTokens` is a ceiling; `belowPriceStep` summarizes before a
 * request crosses the model's first price step; the lower of the two wins.
 * Neither leaves the backend's own trigger (`summaryCompaction`).
 */
export type SessionCompaction = { maxContextTokens?: number; belowPriceStep?: true };

export type SessionSpec = {
  homeSource?: SourceIdentity;
  /**
   * The machine the session runs on (D-11): "local" for this Mac, or a
   * computer that runs work by its device id, which only that computer's
   * factories serve.
   */
  machine: string;
  /** The id events carry (a task id, or "firstmate"), and host bash's owner. */
  owner: string;
  cwd: string;
  binding: SessionBinding;
  /** Absent defers to the backend's default. */
  model?: { provider: string; id: string };
  /** Opt-in request policy. Missing means Standard, including supporting calls. */
  speed?: {
    requested: (model: { provider: string; id: string }) => CrewSpeed | Promise<CrewSpeed>;
    record: (model: { provider: string; id: string }, selection: SpeedSelection) => void;
  };
  thinking: { level: ThinkingLevel | "off"; perTurn?: boolean; quick?: boolean };
  /** The base prompt the role built, and the captain-owned text served after it. */
  instructions: { base: string; served?: ServedInstructions };
  /** Beyond the app's tools: nothing, or the backend's own coding set. */
  builtins: "none" | "coding";
  /**
   * With the coding set, only its read-only tools, each refusing a path
   * outside `cwd`: no shell, no file change, no web and no subagent (an
   * unsafe data reader, docs/agents-reach.md). Only this computer's factories
   * build it; a computer that runs work refuses it.
   */
  fenced?: true;
  /**
   * The provider's own web search with the coding set (Claude's client
   * WebSearch, the Pi factory's Codex `web_search`): false takes it away, as
   * when its row of the Web search list is off or the app's routed
   * `web_search` serves the session instead (docs/web-search.md). A function
   * is asked before each of Claude's searches, so a switch turned off reaches
   * a session already open; on a computer that runs work it asks the home.
   * Absent keeps it.
   */
  providerSearch?: false | (() => boolean | Promise<boolean>);
  /**
   * A one-shot Claude session that searches for the app (docs/web-search.md,
   * "Claude for other crewmates"): its only tool is the client's WebSearch,
   * and each search's output is handed to `onResult`.
   */
  clientSearch?: { onResult(output: unknown): void };
  /** Opt-in to personal instructions and skills: this user's own, or `personalRoot`'s. */
  personalResources?: boolean;
  /**
   * Read in place of this user's home folder: the home's set as a computer
   * that runs work kept it (docs/personal-resources.md, "One set, kept on
   * each computer").
   */
  personalRoot?: string;
  /**
   * An administrator's policy turned off the skills of the person's Claude
   * Code plugins (`disableClaudePluginSkills`, docs/managed-policy.md): the
   * personal reader serves none, from the home's setting or a kept set.
   */
  noClaudePluginSkills?: true;
  /**
   * An administrator's policy turned off the working copy's own skills
   * (`disableRepositorySkills`): its AGENTS.md or CLAUDE.md still loads, and
   * no provider lists or stages a skill from it.
   */
  noRepositorySkills?: true;
  runbookSkills?: RunbookSkillFiles[];
  /**
   * The runbooks the home served this session, whose text is in its
   * instructions and whose skills are `runbookSkills`: a computer that runs
   * work holds them to its own policy (`sessionPolicy`).
   */
  runbooks?: ServedRunbook[];
  tools: readonly BoundTool[];
  /**
   * Bound app tools the session holds as task commands in its shell instead
   * of in `tools`, when its runtime's switch serves commands
   * (docs/axi-commands.md, "The switch"); absent, its shell is granted the
   * bridged ones among `tools`, which it is also served.
   */
  appCommands?: readonly BoundTool[];
  shape: SessionShape;
  bounds?: SessionBounds;
  /**
   * App-owned automatic compaction, or a reader of the current rule
   * (`compactionNow`); smaller model budgets still win.
   */
  compaction?: SessionCompaction | (() => SessionCompaction);
  /**
   * How much a crewmate does without a person's yes, read at each client
   * start (docs/managed-policy.md, "Approval modes"): the person's Crew
   * actions pick within the task's policy, and the administrator's review
   * rules. Absent, Full access.
   */
  approval?: () => CrewApproval;
  /**
   * The home's action gate (docs/action-gate.md), which every runtime asks
   * through `gateCall` before a call that is not its first-step pass runs
   * under a mode other than Full access. Absent, such a call does not run.
   */
  actionGate?: import("../policy/gateCall").ActionGateAsk;
  /**
   * The person's turned-on hooks for this task (docs/hooks.md), which every
   * runtime runs at its gate before and after each call; absent while Hooks
   * is off. A runtime fills the session's own id and record.
   */
  hooks?: Omit<import("../hooks/hookStep").CrewHooks, "sessionId" | "transcriptPath">;
  /**
   * Told each file one of the runtime's own write or edit tools is about to
   * write inside the working copy, relative to it, once the gate lets the
   * call run (`editedPaths`); a shell command's writes are never told. The
   * personal workspace reads it to know which live task wrote each folder
   * (docs/personal-panels.md, "Build, live").
   */
  edits?: (path: string) => void;
  needs?: Partial<Pick<ControlProfile, "steer">>;
  /**
   * What the session's shell carries beyond the host's environment: a
   * task's commands (docs/axi-commands.md) and a crewmate's commit name
   * (`workspace/commitName.ts`). Every command the session runs -
   * Pi's own shell, the Claude client and whatever it runs - gets it.
   */
  shell?: TaskShell;
  /** Eligible for a placed browser route even while policy refuses its commands. */
  browserEligible?: true;
  /** The role has declared heavy runs on its execution computer. */
  load?: boolean;
  /** The role's shell keeps its task's stops on its execution computer (docs/leftover-programs.md). */
  stops?: boolean;
  /**
   * The host's callbacks the role's crewmate tools were bound to. A factory
   * whose conversation runs on another computer (src/core/placed/) binds the
   * same tools there and answers each callback they ask back with these; a
   * factory here serves `tools` as bound and never reads them.
   */
  callbacks?: CrewmateToolDelegate;
};

/** A background task a backend's own client runs (`background_work_changed`). */
export type ClientBackgroundTask = { id: string; description: string };

/** A running background job out of the host's sight, as its runner names it (`background_work_changed`). */
export type BackgroundJobName = { id: string; command: string };

/**
 * What a session tells its owner. Only the `FmEvent`s are ever broadcast;
 * the rest stay with the owner.
 */
export type SessionEvent =
  /** The backend replaced older context with a summary. Owner-only, never a feed event. */
  | {
      type: "context_compacted";
      /**
       * The backend makes another model request in this turn after the fold
       * (Pi's overflow recovery, or its threshold fold before the next
       * response), so the turn goes on. Absent on a fold after the turn's
       * last request, which goes on only for input already queued.
       * A backend that cannot tell leaves it absent and says `unknown`.
       */
      turn?: "goes-on" | "unknown";
    }
  | {
      type: "background_work_changed";
      count: number | undefined;
      /**
       * The background tasks the backend's own client runs now and ends
       * with it, when it names them (a Claude session's): each by the id
       * its model was given and what the model said it is. Whoever holds
       * the client keeps them, so the crewmate is told of each the client's
       * end or a stop cuts off (`CrewSupervisor`, `SessionHost`).
       */
      tasks?: readonly ClientBackgroundTask[];
      /**
       * The longest-running job of that work, when whoever runs it names
       * it (a computer that runs work, for its Pi shell's jobs): by its id
       * and the command it runs, so the host's words about the job name it.
       */
      job?: BackgroundJobName;
    }
  | FmEvent
  | ToolObservation
  /** One model turn closed, with its closing words when it said any. */
  | { type: "turn_closed"; text?: string }
  /** A model request began: the watched request clock starts over. */
  | { type: "request_started" }
  /**
   * A prompt or steer entered the model context, not merely the send queue. Owner-only. `entry`
   * names the session record's entry that holds it, where the backend knows it: `id:<uuid>` for
   * an id unique to every record, `id:<session id>/<entry id>` for one unique within its session's
   * record. `order` is the order the owner gave that very prompt or steer, where it gave one, so
   * of two inputs with the same words the read names the one it took.
   */
  | { type: "input_read"; textSha256: string; entry?: string; order?: string }
  /**
   * The backend resumed work on its own (a Claude background continuation),
   * or a conversation on another computer runs a turn this owner did not
   * start here (src/core/placed/): `order` is what that turn delivers, the
   * id the owner gave its prompt.
   */
  | { type: "continuation_started"; order?: string }
  /**
   * That work ended. `unheard`: its end never arrived, and the live session
   * that ran it says it no longer works, so its owner ends it as interrupted
   * (INF-2332).
   */
  | {
      type: "continuation_ended";
      error?: string;
      cutOff?: CutOff;
      unheard?: true;
      promptUnread?: true;
      /** Its account there leaves the task's project out of its Use on (`UseOnRefusal`). */
      leftOut?: true;
      /**
       * The computer that ran it stopped or crashed before it ended, as the
       * home's own quit cuts one: no provider failed it (`continuation-cut.md`).
       */
      cut?: true;
      /** Beside `cut`: that computer ended without its stop, a crash, a kill or a power loss. */
      unexpected?: true;
    }
  /**
   * The model answering for the conversation, as the backend reports it:
   * its first report and every change after it. `fallback` says the backend
   * moved the conversation off `from` on its own (Claude Code's refusal
   * fallback, docs/claude-client.md), with the category the provider gave.
   */
  | {
      type: "model_served";
      model: { provider: string; id: string };
      fallback?: { from: { provider: string; id: string }; category?: string };
    };

export type WritingModel = { model: string; modelEffort?: Reasoning["level"] };

/** A live session. */
export type ModelSession = {
  readonly sessionId: string;
  readonly controlProfile: ControlProfile;
  /** What the owner persists to reattach; undefined for a one-shot. */
  resume(): SessionResume | undefined;
  /** The app-owned transcript's path, undefined for a one-shot. */
  recordPath(): string | undefined;
  /** A refresh finishes discovering and copying the client-owned tail before answering. */
  recordPath(options: { refresh?: boolean }): string | undefined | Promise<string | undefined>;
  modelRef(): { provider: string; id: string } | undefined;
  modelLabel(): string | undefined;
  /** The request executing a tool on this attachment, where the backend can identify it. */
  writingModel?(): WritingModel | undefined;
  isStreaming(): boolean;
  subscribe(listener: (event: SessionEvent) => void): () => void;
  /**
   * The shell commands its agent asks for, read from the harness's own view
   * of each call, for the audit stream alone (`ShellCalls`): in-process
   * only, never on `subscribe`'s events, which reach windows and phones.
   * Absent where the harness's own client reports its commands (Claude).
   */
  shellCommands?(listener: (body: ShellAuditBody) => void): () => void;
  /**
   * `order` is the durable id of what this prompt delivers - its owner's
   * lane rows - so a conversation held on another computer starts it once
   * however often it is asked (src/core/placed/); a session here ignores it.
   */
  prompt(text: string, images?: SessionImage[], order?: string): Promise<void>;
  /**
   * A session on another computer: a prompt is taken only once its read (`input_read`) names the
   * prompt's order, since that computer answers a prompt an update stopped before its model too. A
   * session here takes a prompt as it is called.
   */
  readonly answersPrompts?: true;
  /**
   * How many bytes past what one order to its computer carries this `prompt` would be, zero or
   * less when it fits; absent on a session here, where nothing bounds a prompt's size.
   */
  promptOverflow?(text: string, images?: SessionImage[], order?: string): number;
  /** Cancellation can finish before the prompt promise settles. */
  hasUnreadPrompt?(): boolean;
  /** A crewmate prompt that may join a client-started turn; returns unread when it did not read the prompt. */
  promptOrJoin?(
    text: string,
    images?: SessionImage[],
    order?: string,
  ): Promise<undefined | "unread">;
  /** Into the running turn at its next step; a one-shot rejects. `order` as for `prompt`. */
  steer(text: string, images?: SessionImage[], order?: string): Promise<void>;
  /**
   * The app's own input that must reach the turn's next request, ahead of
   * the steers still queued, which keep their order: the first mate's
   * recovery after a fold. A session without it takes a steer.
   */
  steerFirst?(text: string, images?: SessionImage[]): Promise<void>;
  /** Steers accepted that no turn took in, taken idle at a turn's end. */
  takeUndeliveredSteers(): string[];
  /** Honored when the spec asked for `thinking.perTurn`. */
  setThinkingLevel(level: ThinkingLevel): void;
  /**
   * The reasoning a coding session opened at on the spec's model, as the
   * backend served it (FI3-439); undefined for a one-shot and for a session
   * that named no model, which keeps whatever its record names.
   */
  reasoning(): Reasoning | undefined;
  /** Served at the next idle boundary and stamped in the record, never mid-turn. */
  serveInstructions(instructions: ServedInstructions): void;
  /**
   * The session this one started over from, taken once: set when an open
   * or `serveInstructions` found the prompt array changed on a backend that
   * cannot serve a changed one on resume (Claude); undefined otherwise.
   */
  takeRenewal(): SessionRenewal | undefined;
  servedState(): ServedState | undefined;
  /** Cuts the running turn; with a failure, the turn reports `turn_failed` with it. */
  abort(failure?: string): Promise<void>;
  /**
   * The request bound's cut, `failure`, when it would end only a summary written before the
   * prompt was sent, which the prompt fits without: cuts just that summary and answers true, and
   * the turn goes on to send its prompt with no `turn_failed`. False cuts nothing. Only a backend
   * that summarizes before sending implements it.
   */
  cutSummary?(failure: string): boolean;
  /**
   * Stops the running turn where nothing it did is lost, for an update
   * (docs/alpha.md, "Saving work before an update"): once asked, no tool call starts and none is
   * handed to the client, a call already running finishes and its result
   * is kept, and only then is the turn cut; a steer no request took stays
   * the owner's (`takeUndeliveredSteers`). Resolves `stopped` once the turn
   * has ended, at once when none runs. Aborting `signal` while it waits
   * withdraws it: the turn carries on as if never asked, and it resolves
   * `withdrawn`. A session that cannot hold its tools leaves this out and
   * its owner cuts the turn with `abort`.
   */
  stopSafely?(options?: SafeStopOptions): Promise<SafeStopOutcome>;
  /** Lets go of the live client at an idle boundary; the next prompt reattaches. */
  detach(): Promise<void>;
  /**
   * Lets go of the live client only while nothing of the conversation runs,
   * its client's own background work included, deciding that where the
   * client runs; answers whether it let go. A session whose client runs
   * here leaves this out, and its owner checks that work itself before it
   * detaches (`CrewSessions.letGoIdleClients`).
   */
  letGoIdle?(): Promise<boolean>;
  dispose(): void;
  /** Resolves once the backend's client is gone and its store is free. */
  closed(): Promise<void>;
};

export type RunningCall = { callId: string; toolName: string };

export type SafeStopOptions = {
  signal?: AbortSignal;
  /** Each change in the calls the stop still waits on; `[]` once none runs. */
  waiting?: (calls: readonly RunningCall[]) => void;
};

export type SafeStopOutcome = "stopped" | "withdrawn";

/**
 * What a call the safe stop refused says to the model that asked for it,
 * read when its turn carries on (every backend's gate serves these words).
 */
export const SAFE_STOP_BLOCKED_TEXT =
  "Infinitary stopped this turn at a safe point before this call started, so it did not run. Run it again if it is still needed.";

/**
 * A prompt a safe stop ended before its model took it: nothing of it
 * reached the conversation, so its owner sends its input again.
 */
export class StoppedBeforeStartError extends Error {
  constructor() {
    super("Infinitary stopped this turn to update before it started.");
    this.name = "StoppedBeforeStartError";
  }
}

export type SessionFactory = {
  readonly backend: SessionBackend;
  readonly controlProfile: ControlProfile;
  open(spec: SessionSpec): Promise<ModelSession>;
};

export type SessionFactories = {
  pi: SessionFactory;
  claude?: SessionFactory;
  antigravity?: SessionFactory;
  kiro?: SessionFactory;
};

/** Generic admission: a role's needs against a backend's profile, with no role names. */
export function admits(profile: ControlProfile, needs: SessionSpec["needs"]): boolean {
  return !needs?.steer || needs.steer === profile.steer;
}

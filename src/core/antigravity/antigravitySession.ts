import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { antigravityMissingText } from "@shared/antigravity";
import type { CutOff } from "@shared/authFailure";
import { HERE } from "@shared/deviceNames";
import type { FmUsage } from "@shared/events";
import * as m from "@shared/i18n/messages.generated";
import type { Reasoning } from "@shared/reasoning";
import { servedTextBlocks } from "@shared/servedFrame";
import { hostEnv, withTaskShell } from "../hostEnv";
import type { ServedInstructions, ServedState } from "../orchestrator/seat";
import { hostPlatform } from "../platform";
import { stageRunbookSkills } from "../runbooks/runbooks";
import { modelTurnsErrorMessage, outputCapErrorMessage } from "../session/bounds";
import {
  PERSONAL_RESOURCE_RULES,
  personalInstructionsText,
  personalResources,
} from "../session/personalResources";
import { projectInstructions, projectSkillFolders } from "../session/projectResources";
import type {
  ControlProfile,
  ModelSession,
  SessionEvent,
  SessionImage,
  SessionResume,
  SessionSpec,
  ThinkingLevel,
} from "../session/session";
import { claimStagingFolder, type StagingFolder } from "../session/stagingFolders";
import { CLAUDE_SEAT_TOOL_SERVER } from "../storage/sessionReader";
import { ACP_AUTH_REQUIRED, AcpConnection, AcpError, AcpTimeout, isRecord } from "./acpConnection";
import {
  antigravityModelRefusal,
  chooseGeminiModel,
  contentText,
  isOfferedAntigravityModel,
  type ModelChoice,
  modelChoiceOf,
  type OfferedModel,
  openingThinking,
  type ThinkingChoice,
  thinkingChoiceOf,
  toolArgsOf,
  toolNameOf,
  toolResultText,
  usageOf,
  versionAtLeast,
  versionOf,
} from "./acpReading";
import { AcpToolServer } from "./acpToolServer";
import { resolveAgyExecutable } from "./agyExecutable";
import {
  applyAntigravityLink,
  buildAgyFolderLaunch,
  hasAntigravityTokenFile,
  unlinkAntigravityToken,
} from "./antigravityFolder";
import { AntigravityRecord } from "./antigravityRecord";
import { withoutKeptAnswers, withoutKeptWords } from "./seatOutsideWords";
import { agyCut, agyFieldGuide, agyNotEnabled } from "./toolBudget";

/**
 * One Antigravity crewmate's conversation, run by the Antigravity program
 * the person installed, in its mode for other apps (`agy acp`, the Agent
 * Client Protocol over its stdin and stdout), on the person's own Google
 * sign-in, which only the program holds (INF-3776, the captain's approved
 * plan). Infinitary never reads that sign-in, never calls Google itself,
 * names itself as itself and offers Gemini models only.
 *
 * The program runs its own coding tools; the app's tools reach it as a
 * loopback MCP server with a key of its own (`AcpToolServer`). Every
 * permission question a crewmate's program asks is answered yes, as a
 * Claude crewmate runs with its permissions skipped. Instructions have no field of their own in
 * the protocol, so the app's arrive at the head of the conversation's first
 * prompt, and again at the head of the next prompt after they change.
 *
 * The first mate's seat (`builtins: "none"`) runs as a custom agent of the
 * program's own, in a folder the app owns (`seatHome`, the program's
 * `--gemini-dir`), never the person's own Antigravity folder: the agent
 * leaves out the program's own tools and the person's rules, hooks and
 * servers, its system prompt is the seat's base prompt, and the app's tools
 * are its one MCP server, named in that folder's config with every tool
 * loaded up front. A server named in `session/new` stays hidden from such
 * an agent, and the config's headers are read literally, so the key is
 * written into the file, readable by this user alone. The seat opens only
 * on the version that shape was checked on, and a tool it was not given -
 * the sign of the program falling back to an agent of its own - is refused
 * and stops the turn.
 *
 * What it can honestly deliver (`ANTIGRAVITY_CONTROL_PROFILE`): on the seat,
 * a steer is another `session/prompt` sent while a turn runs, which the
 * program takes into the running turn - it answers the earlier prompt at
 * once with `end_turn` and no usage, and answers the steer as the turn goes
 * on - and a crewmate's waits for its next turn (`ANTIGRAVITY_CREW_PROFILE`); a
 * turn is stopped with `session/cancel`; background work runs inside the
 * program, out of the host's sight; and only a spent plan arrives typed, as
 * the `refusal` stop, so every other failure is prose.
 */

/**
 * The longest tool answer the program hands its model whole, in bytes. The
 * program cuts a longer one to its two ends, about 9,800 bytes in all, and
 * saves the whole in its own folder, which the seat has no tool to open.
 * Measured on the seat's sessions with program 1.5.23: the largest answer
 * served whole was 9,280 bytes and the smallest cut one 10,709. The
 * program's documented settings name no such limit for an MCP server.
 */
export const ANTIGRAVITY_TOOL_ANSWER_WHOLE = 9_000;

export const ANTIGRAVITY_CONTROL_PROFILE: ControlProfile = {
  steer: "native",
  interruptGranularity: "turn",
  quotaEvents: false,
  backgroundWork: "client",
  failureSignals: "text",
  toolAnswerWhole: ANTIGRAVITY_TOOL_ANSWER_WHOLE,
};

/**
 * A crewmate's profile: its steer waits for the next turn, as it did before
 * the seat proved a steer into a running turn; that proof covers the seat's
 * custom agent alone.
 */
export const ANTIGRAVITY_CREW_PROFILE: ControlProfile = {
  ...ANTIGRAVITY_CONTROL_PROFILE,
  steer: "followup-queue",
};

/**
 * How long each exchange that opens a conversation may wait for the
 * program's answer before the program is stopped: reopening a long
 * conversation is the slowest of them. A turn's prompt has no such limit.
 */
const OPEN_WAIT_MS = 120_000;

/** The provider an Antigravity-served model is named under. */
export const ANTIGRAVITY_MODEL_PROVIDER = "google-antigravity";

/**
 * The oldest program served: 1.5.0 added `agy acp`, and 1.5.1 fixed a
 * cancelled prompt also stopping the next one and updates arriving after a
 * prompt's answer (the program's changelog).
 */
export const AGY_OLDEST_SERVED = [1, 5, 1] as const;

/**
 * The oldest program the first mate's seat runs on: 1.5.20 is the version
 * its custom agent, its tool config and its steer were checked on, signed in.
 */
export const AGY_SEAT_OLDEST = [1, 5, 20] as const;

/**
 * The tools the checked custom agent keeps beside the app's own, all on the
 * app's tool server or idle: its resource listing and reading, and its
 * background-task manager, which nothing in the seat can start a task for.
 */
const SEAT_PROGRAM_TOOLS: ReadonlySet<string> = new Set([
  "list_resources",
  "read_resource",
  "manage_task",
]);

/**
 * The slash commands the checked custom agent names, and nothing more: the
 * program's own agent, which it falls back to when it cannot load the custom
 * one, also names its default components and skills (`goal`, `browser`, ...).
 */
const SEAT_COMMANDS: ReadonlySet<string> = new Set(["plan", "grill-me", "learn"]);

/**
 * What the seat sends a new conversation before any work, cancelled at the
 * program's first update and before any model reads it: the program names
 * the agent's commands only once a prompt arrives.
 */
// i18n-exempt: served to the model's conversation, never shown
const SEAT_OPENING = "Infinitary is opening this conversation. There is nothing to answer.";

/** The custom agent the first mate's seat runs as, inside the seat's own folder. */
export const ANTIGRAVITY_SEAT_AGENT = "infinitary-firstmate";

/**
 * Characters of streamed answer and thinking taken as one output token, to
 * hold a model request to the spec's `maxOutputTokens`: the program has no
 * setting for it and reports usage only when a prompt is answered.
 */
const CHARS_PER_OUTPUT_TOKEN = 4;

/** The Agent Client Protocol version the client speaks. */
const ACP_PROTOCOL_VERSION = 1;

/** How long a cancelled turn may take to end before its program is stopped. */
const CANCEL_GRACE_MS = 10_000;

/** What a failed or refused session says, read when said so it speaks the current language. */
export const ANTIGRAVITY_WORDS = {
  get missing() {
    return antigravityMissingText();
  },
  get old() {
    return m.accountsAntigravityTooOld({ here: HERE.this, version: AGY_OLDEST_SERVED.join(".") });
  },
  get oldSeat() {
    return m.accountsAntigravityTooOld({ here: HERE.this, version: AGY_SEAT_OLDEST.join(".") });
  },
  get notIsolated() {
    return m.accountsAntigravitySeatNotIsolated({ here: HERE.this });
  },
  get noTools() {
    return m.accountsAntigravityNoTools({ here: HERE.this });
  },
  get signedOut() {
    return m.accountsAntigravitySignedOut({ here: HERE.this });
  },
  get spent() {
    return m.accountsAntigravitySpent();
  },
  get ended() {
    return m.accountsAntigravityEnded();
  },
  get busy() {
    return m.accountsAntigravityBusy();
  },
  get noOneShot() {
    return m.accountsAntigravityNoOneShot();
  },
  get stopped() {
    return m.accountsAntigravityStopped();
  },
  get noReader() {
    return m.accountsAntigravityNoReader();
  },
  overBudget(tools: readonly string[]) {
    return m.accountsAntigravityToolsOverBudget({ tools: tools.join(", ") });
  },
  toolCut(tool: string) {
    return m.accountsAntigravityToolCut({ here: HERE.this, tool });
  },
};

/**
 * The names a call of the program's own tools reads as (`toolNameOf`): a
 * shell, file or web call can print the program's cut sentence without any
 * tool of the app's being cut.
 */
const PROGRAM_TOOL_NAMES: ReadonlySet<string> = new Set([
  "bash",
  "read",
  "edit",
  "delete",
  "move",
  "search",
  "fetch",
  "think",
]);

/** How a session finds and starts the program; a stand-in replaces it in tests. */
export type AgyLaunch = (env: NodeJS.ProcessEnv) => { command: string; args: string[] } | undefined;

export type AntigravitySessionDeps = {
  /** This app's version, which the client names itself with. */
  clientVersion: string;
  launch?: AgyLaunch;
  log?: (line: string) => void;
  cancelGraceMs?: number;
  /** How long an exchange that opens a conversation may wait (`OPEN_WAIT_MS`). */
  openWaitMs?: number;
  now?: () => number;
  /** The home the person's own instructions and skills are read from; this user's by default. */
  home?: string;
  /**
   * The app-owned folder the first mate's seat runs the program in (its
   * `--gemini-dir`); without it the seat is refused.
   */
  seatHome?: string;
  /**
   * Returns the `.gemini` folder for a folder-isolated Antigravity account, or
   * undefined for a legacy terminal account.
   */
  accountFolder?: (accountId: string) => string | undefined;
  /** The models the program offered when a conversation opened, for the account's own list. */
  onOffered?: (accountId: string, models: readonly OfferedModel[]) => void;
  /**
   * A turn started (true) or ended (false), once each, so the allowance is
   * read while work runs (`AntigravityAllowance.turnStarted`).
   */
  onTurn?: (running: boolean) => void;
  /**
   * Opening the conversation met a typed cut-off, such as a signed-out
   * program: there is no turn yet to carry it, so it is recorded here and
   * the account is withheld as a failed turn's cut-off would withhold it.
   */
  onCutOff?: (accountId: string, cutOff: CutOff) => void;
  /**
   * The fence labels of words the seat never receives, read at each send:
   * the kinds the app keeps for a while (`IntegrationsService.kept`).
   */
  seatWithheld?: () => readonly string[];
  /** Platform override for tests; defaults to `hostPlatform()`. */
  platform?: NodeJS.Platform;
};

/**
 * What an Antigravity crewmate on Windows is told about its shell
 * (docs/antigravity-client.md, "Instructions"): the program runs commands in
 * PowerShell there (PowerShell 7 when installed, else Windows PowerShell 5.1),
 * not bash, and the task commands' Windows launchers run in PowerShell by name.
 */
// i18n-exempt: served to the crewmate's model, never shown
export const ANTIGRAVITY_WINDOWS_SHELL =
  "On Windows, your shell commands run in PowerShell (PowerShell 7 when installed, otherwise Windows PowerShell 5.1), not bash. Infinitary's task commands (such as infinitary-load-axi, infinitary-stops-axi, infinitary-browser-axi, infinitary-secrets-axi, infinitary-files-axi and infinitary-integrations-axi) run there by name. When calling a task command from PowerShell, pass compact JSON (no spaces outside JSON strings, using \\u0022 for a quote inside a JSON string), use single quotes inside plain words, wrap a spaceless word holding & | < > in double quotes inside single quotes (as '\"R&D\"'), and pass untrusted text through a file where the command takes one (such as infinitary-feedback-axi draft --body-file). Quote browser refs such as '@g1:e5' or write them without @ (g1:e5), because PowerShell reads a bare @ref as splatting.";
/** A refusal that carries the class it was typed with, when the program typed it. */
class AntigravityRefusal extends Error {
  constructor(
    message: string,
    readonly cutOff?: CutOff,
  ) {
    super(message);
    this.name = "AntigravityRefusal";
  }
}

type Live = {
  acp: AcpConnection;
  sessionId: string;
  /**
   * The program reports its context use once in each model request, so that
   * report, not a call, opens the request after a round of tool answers.
   */
  reportsContext?: boolean;
};
/** One `session/prompt` of a turn: its own (no steer) or a steer's. */
type Sent = {
  steer?: { text: string; read: boolean };
  answered: boolean;
  /** The program answered it rather than refusing it. */
  taken?: boolean;
  /** Its answer, kept: a turn's end can come before a later prompt is refused. */
  answer?: unknown;
};
type Running = {
  kind: "running";
  resolve: () => void;
  /** The turn's own words and pictures, for the record and its read acknowledgement. */
  text: string;
  images?: SessionImage[];
  /** The order its owner gave the prompt, which its read names. */
  order?: string;
  read: boolean;
  /** The record's entry for its words, written once the model answered them. */
  entry?: string;
  /** Asked to stop; with words, the turn reports them as its failure. */
  cancel?: { cut?: string };
  ended: Set<string>;
  started: Set<string>;
  /** The conversation the turn's prompts went to, once its own was sent. */
  live?: Live;
  /** The turn's prompts in the order sent; the last one unanswered carries the turn. */
  sent: Sent[];
  /** Steers that arrived before the turn's own prompt went out. */
  queued: { text: string; images?: SessionImage[] }[];
  /** Usage the answered prompts reported, added up. */
  usage?: FmUsage;
  /** Model requests this turn: its first, and one after each round of tool answers. */
  requests: number;
  /** A tool answered since the model last said anything. */
  afterTool: boolean;
  /** Characters of answer and thinking streamed in the current model request. */
  streamed: number;
};
type Turn = { kind: "idle" } | Running;

export const defaultAgyLaunch: AgyLaunch = (env) => {
  const command = resolveAgyExecutable(env);
  return command ? { command, args: ["acp"] } : undefined;
};

export class AntigravitySession implements ModelSession {
  get controlProfile(): ControlProfile {
    return this.seat ? ANTIGRAVITY_CONTROL_PROFILE : ANTIGRAVITY_CREW_PROFILE;
  }
  private id: string | undefined;
  private live: Live | undefined;
  private attaching: Promise<Live> | undefined;
  private turn: Turn = { kind: "idle" };
  private life: "open" | "disposed" = "open";
  private readonly listeners = new Set<(event: SessionEvent) => void>();
  private held: string[] = [];
  private record: AntigravityRecord | undefined;
  private model: OfferedModel | undefined;
  /** The model the owner was last told of. */
  private said: string | undefined;
  private opened: Reasoning | undefined;
  private instructions: ServedInstructions | undefined;
  /** The instructions the conversation holds already: a fresh one holds none. */
  private instructionsHeld = false;
  /** The config option that chooses the model, when the program offers one. */
  private modelConfigId: string | undefined;
  /** The thinking levels the conversation offers, and the value it runs at now. */
  private thinking: { choice: ThinkingChoice; value: string | undefined } | undefined;
  /** The level the owner asked for the next turn (`thinking.perTurn`). */
  private wantedThinking: ThinkingLevel | undefined;
  /**
   * The model the program last said for each conversation, by its ID, while
   * an attachment is starting and no turn listens yet: its replies (each
   * request's `onAnswer`) and its model updates, in the order their lines
   * arrive. An awaited reply resumes only after every line read with it, so
   * it is never applied there. Keyed by conversation so that one which failed
   * to reopen, or another the program mentions, never confirms the one
   * opened; `chooseModel` confirms that one's model at the end of startup.
   */
  private startup:
    | {
        acp: AcpConnection;
        models: Map<string, string | undefined>;
        /**
         * The thinking levels each conversation's model offers, by the last
         * full option list the program sent (a reply's `configOptions` or a
         * `config_option_update`), in the same wire order as `models`.
         */
        levels: Map<string, ThinkingChoice | undefined>;
        /**
         * The slash commands each conversation's agent named, by conversation
         * (`openSeat`); a list it named malformed is held as empty.
         */
        commands: Map<string, string[]>;
        /** The conversations the program did any work in: words, thinking or a tool. */
        worked: Set<string>;
        /** Wakes `openSeat` once the program names commands or starts work. */
        heard?: (sessionId: string) => void;
      }
    | undefined;
  private loading = false;
  private staging: StagingFolder | undefined;
  /** The runbook skills staged beside the record, by name and folder. */
  private runbookSkills: { name: string; dir: string }[] = [];
  private afterSettle: (() => void)[] = [];
  private readonly toolServer: AcpToolServer;
  private readonly own: ReadonlySet<string>;
  /** The field descriptions the served schemas leave out, carried by the instructions. */
  private readonly fieldGuide: string;
  private readonly retirement: { promise: Promise<void>; resolve: () => void };

  private constructor(
    private readonly spec: SessionSpec,
    private readonly recordDir: string,
    private resumeId: string | undefined,
    private readonly deps: AntigravitySessionDeps,
  ) {
    this.toolServer = new AcpToolServer(
      spec.builtins === "none"
        ? spec.tools.map((tool) => withoutKeptAnswers(tool, this.withheld))
        : spec.tools,
    );
    this.own = new Set(spec.tools.map((tool) => tool.name));
    this.fieldGuide = agyFieldGuide(spec.tools);
    this.instructions = spec.instructions.served;
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    this.retirement = { promise, resolve };
  }

  /**
   * Opens a crewmate's or the first mate's conversation: the program
   * started, the conversation new or reopened.
   */
  static async open(spec: SessionSpec, deps: AntigravitySessionDeps): Promise<AntigravitySession> {
    if (spec.shape.turns !== "rolling" || (spec.builtins === "none" && !deps.seatHome)) {
      throw new Error(ANTIGRAVITY_WORDS.noOneShot);
    }
    const record = spec.shape.record;
    const resumeId = record.resume?.backend === "antigravity" ? record.resume.sessionId : undefined;
    const session = new AntigravitySession(spec, record.dir, resumeId, deps);
    // A list past the program's budget would lose its largest tools without
    // a word, so it never reaches the program (issue #324).
    const cut = agyCut(session.toolServer.served);
    if (cut.length > 0) {
      session.dispose();
      throw new Error(ANTIGRAVITY_WORDS.overBudget(cut));
    }
    try {
      await session.stageSkills();
      await session.attach();
    } catch (caught) {
      session.dispose();
      if (
        caught instanceof AntigravityRefusal &&
        caught.cutOff &&
        spec.binding.backend === "antigravity"
      ) {
        deps.onCutOff?.(spec.binding.accountId, caught.cutOff);
      }
      throw caught;
    }
    return session;
  }

  /** The first mate's seat: the app's tools alone, as the program's custom agent. */
  private get seat(): boolean {
    return this.spec.builtins === "none";
  }

  /** The labels the seat never receives now (`AntigravitySessionDeps.seatWithheld`). */
  private readonly withheld = (): readonly string[] => this.deps.seatWithheld?.() ?? [];

  private get openWaitMs(): number {
    return this.deps.openWaitMs ?? OPEN_WAIT_MS;
  }

  get sessionId(): string {
    return this.id ?? "";
  }

  resume(): SessionResume | undefined {
    return this.id ? { backend: "antigravity", sessionId: this.id } : undefined;
  }

  recordPath(): string | undefined;
  recordPath(options: { refresh?: boolean }): string | undefined;
  recordPath(): string | undefined {
    return this.record?.path;
  }

  modelRef(): { provider: string; id: string } | undefined {
    return this.model ? { provider: ANTIGRAVITY_MODEL_PROVIDER, id: this.model.id } : undefined;
  }

  modelLabel(): string | undefined {
    return this.model?.name;
  }

  isStreaming(): boolean {
    return this.turn.kind !== "idle";
  }

  subscribe(listener: (event: SessionEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  prompt(text: string, images?: SessionImage[], order?: string): Promise<void> {
    if (this.life !== "open") return Promise.reject(new Error(ANTIGRAVITY_WORDS.ended));
    if (this.isStreaming()) return Promise.reject(new Error(ANTIGRAVITY_WORDS.busy));
    return new Promise<void>((resolve) => {
      const turn: Running = {
        kind: "running",
        resolve,
        text,
        ...(images?.length ? { images } : {}),
        ...(order ? { order } : {}),
        read: false,
        ended: new Set(),
        started: new Set(),
        sent: [],
        queued: [],
        requests: 1,
        afterTool: false,
        streamed: 0,
      };
      this.turn = turn;
      this.deps.onTurn?.(true);
      void this.run(turn, text, images);
    });
  }

  /**
   * On the seat, into the running turn as another prompt (`native`). One
   * that arrives before the turn's own prompt went out follows it at once;
   * a crewmate's, one with no turn running, and one the turn did not end
   * well after are given back undelivered (`takeUndeliveredSteers`).
   */
  steer(text: string, images?: SessionImage[]): Promise<void> {
    if (this.life !== "open") return Promise.reject(new Error(ANTIGRAVITY_WORDS.ended));
    const turn = this.turn;
    if (!this.seat || turn.kind !== "running" || turn.cancel) {
      this.held.push(text);
    } else if (!turn.live) {
      turn.queued.push({ text, images });
    } else {
      this.sendSteer(turn, turn.live, text, images);
    }
    return Promise.resolve();
  }

  takeUndeliveredSteers(): string[] {
    const held = this.held;
    this.held = [];
    return held;
  }

  /**
   * The level the next turn runs at, when the spec asked for per-turn
   * thinking (the first mate's seat); a crewmate's is fixed when it opens.
   */
  setThinkingLevel(level: ThinkingLevel): void {
    if (this.spec.thinking.perTurn) this.wantedThinking = level;
  }

  reasoning(): Reasoning | undefined {
    return this.opened;
  }

  serveInstructions(instructions: ServedInstructions): void {
    if (instructions.sha === this.instructions?.sha) return;
    this.instructions = instructions;
    this.instructionsHeld = false;
  }

  takeRenewal(): undefined {
    return undefined;
  }

  servedState(): ServedState | undefined {
    return undefined;
  }

  async abort(failure?: string): Promise<void> {
    const turn = this.turn;
    if (turn.kind !== "running") return;
    turn.cancel = { cut: failure ?? turn.cancel?.cut };
    const live = this.live;
    if (!live) return;
    live.acp.notify("session/cancel", { sessionId: live.sessionId });
    const timer = setTimeout(() => {
      // The program did not end the turn: stop it, and its exit ends the turn.
      if (this.turn === turn && this.live === live) void live.acp.close(500);
    }, this.deps.cancelGraceMs ?? CANCEL_GRACE_MS);
    timer.unref?.();
  }

  async detach(): Promise<void> {
    if (this.isStreaming()) await new Promise<void>((done) => this.afterSettle.push(done));
    const live = this.live;
    this.live = undefined;
    await live?.acp.close();
  }

  dispose(): void {
    if (this.life === "disposed") return;
    this.life = "disposed";
    const turn = this.turn;
    if (turn.kind === "running") this.finish(turn, { error: ANTIGRAVITY_WORDS.ended });
    const live = this.live;
    this.live = undefined;
    this.staging?.release();
    void (async () => {
      await this.attaching?.catch(() => undefined);
      await Promise.all([live?.acp.close(), this.live?.acp.close(), this.toolServer.stop()]);
      this.retirement.resolve();
    })();
  }

  closed(): Promise<void> {
    return this.retirement.promise;
  }

  // ---- the program ------------------------------------------------------------

  private attach(): Promise<Live> {
    if (this.live) return Promise.resolve(this.live);
    this.attaching ??= this.connect().finally(() => {
      this.attaching = undefined;
    });
    return this.attaching;
  }

  private async connect(): Promise<Live> {
    const env = withTaskShell(hostEnv(), this.spec.shell);
    const found = (this.deps.launch ?? defaultAgyLaunch)(env);
    if (!found) throw new Error(ANTIGRAVITY_WORDS.missing);
    const accountGeminiDir =
      this.spec.binding.backend === "antigravity"
        ? this.deps.accountFolder?.(this.spec.binding.accountId)
        : undefined;
    let launch = found;
    let launchEnv = env;
    if (accountGeminiDir) {
      if (!hasAntigravityTokenFile(accountGeminiDir)) throw signedOut();
      if (this.seat) {
        const seatHome = await this.writeSeatHome();
        const built = buildAgyFolderLaunch({
          kind: "seat",
          baseArgs: found.args,
          geminiDir: accountGeminiDir,
          seatHome,
          seatAgent: ANTIGRAVITY_SEAT_AGENT,
          env,
        });
        if (built.link) applyAntigravityLink(built.link);
        launch = { command: found.command, args: built.args };
        launchEnv = built.env;
      } else {
        const crewHome = await this.crewHome();
        const built = buildAgyFolderLaunch({
          kind: "crewmate",
          baseArgs: found.args,
          geminiDir: accountGeminiDir,
          crewHome,
          env,
        });
        if (built.link) applyAntigravityLink(built.link);
        launch = { command: found.command, args: built.args };
        launchEnv = built.env;
      }
    } else if (this.seat) {
      const seatHome = await this.writeSeatHome();
      unlinkAntigravityToken(seatHome);
      launch = {
        ...found,
        args: [...found.args, "--gemini-dir", seatHome, "--agent", ANTIGRAVITY_SEAT_AGENT],
      };
    } else {
      const crewHome = await this.crewHome();
      unlinkAntigravityToken(crewHome);
      launch = { ...found, args: [...found.args, "--gemini-dir", crewHome] };
    }
    const acp = new AcpConnection(
      { ...launch, cwd: this.spec.cwd, env: launchEnv },
      (method, params) => this.answerRequest(method, params),
    );
    acp.onNotification((method, params) => this.onNotification(acp, method, params));
    acp.onExit(() => this.onExit(acp));
    this.startup = {
      acp,
      models: new Map(),
      levels: new Map(),
      commands: new Map(),
      worked: new Set(),
    };
    try {
      return await this.handshake(acp);
    } catch (caught) {
      await acp.close(500);
      // Any startup exchange may answer that the sign-in is gone; each
      // becomes the typed refusal `open` and a turn report as a cut-off.
      if (caught instanceof AcpError && caught.code === ACP_AUTH_REQUIRED) throw signedOut();
      throw caught;
    } finally {
      if (this.startup?.acp === acp) this.startup = undefined;
    }
  }

  private async handshake(acp: AcpConnection): Promise<Live> {
    let init: unknown;
    try {
      init = await acp.request(
        "initialize",
        {
          protocolVersion: ACP_PROTOCOL_VERSION,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
          clientInfo: { name: "infinitary", title: "Infinitary", version: this.deps.clientVersion },
        },
        this.openWaitMs,
      );
    } catch (caught) {
      // A program with no `acp` mode exits on the unknown command.
      if (!acp.alive && !(caught instanceof AcpTimeout)) throw new Error(ANTIGRAVITY_WORDS.old);
      throw caught;
    }
    const info = isRecord(init) ? init : {};
    const agentInfo = isRecord(info.agentInfo) ? info.agentInfo : {};
    const version = versionOf(agentInfo.version);
    if (version && !versionAtLeast(version, AGY_OLDEST_SERVED)) {
      throw new Error(ANTIGRAVITY_WORDS.old);
    }
    // The seat's isolation was checked on one version: an older or unnamed
    // program may not know the custom agent and fall back to its own.
    if (this.seat && !(version && versionAtLeast(version, AGY_SEAT_OLDEST))) {
      throw new Error(ANTIGRAVITY_WORDS.oldSeat);
    }
    const capabilities = isRecord(info.agentCapabilities) ? info.agentCapabilities : {};
    const mcp = isRecord(capabilities.mcpCapabilities) ? capabilities.mcpCapabilities : {};
    // The installed program (1.5.6) advertises no MCP capabilities at all,
    // yet reaches an HTTP tool server named in `session/new` and lists its
    // tools before it answers. A program that says it serves HTTP is
    // trusted; any other is held to that listing, its one observable sign.
    if (mcp.http === false) throw new Error(ANTIGRAVITY_WORDS.noTools);
    const advertised = mcp.http === true;
    const address = await this.toolServer.start();
    // The seat's program may list its configured tool server before it
    // answers `initialize`; `writeSeatHome` clears the listing before launch.
    if (!this.seat) this.toolServer.takeListed();
    // The seat's tool server is named in its own folder's config
    // (`writeSeatHome`): one named here stays hidden from its agent.
    const mcpServers = this.seat ? [] : [{ type: "http", ...address }];
    const cwd = this.spec.cwd;
    let opened: unknown;
    let sessionId: string | undefined;
    // The recorded conversation when the session opens, its own after the
    // program stops. A recorded one gets the instructions again on its first
    // prompt: nothing this session sent is in it yet (`instructionsHeld`).
    const reopen = this.resumeId ?? this.id;
    if (reopen) {
      const sessions = isRecord(capabilities.sessionCapabilities)
        ? capabilities.sessionCapabilities
        : {};
      const method =
        sessions.resume !== undefined && sessions.resume !== null
          ? "session/resume"
          : capabilities.loadSession === true
            ? "session/load"
            : undefined;
      if (method) {
        this.loading = method === "session/load";
        try {
          opened = await acp.request(
            method,
            { sessionId: reopen, cwd, mcpServers },
            this.openWaitMs,
            (result) => this.heardModel(acp, reopen, modelChoiceOf(result).current),
          );
          sessionId = reopen;
        } catch (caught) {
          if (caught instanceof AcpError && caught.code === ACP_AUTH_REQUIRED) throw signedOut();
          if (!acp.alive) throw caught;
          this.startup?.models.delete(reopen);
          // i18n-exempt: a log line for developers
          this.note(`the program could not reopen conversation ${reopen}; starting fresh`);
        } finally {
          this.loading = false;
        }
      } else {
        // i18n-exempt: a log line for developers
        this.note("the program reopens no conversation; starting fresh");
      }
      this.resumeId = undefined;
    }
    if (!sessionId) {
      opened = await acp.request("session/new", { cwd, mcpServers }, this.openWaitMs, (result) => {
        if (isRecord(result) && typeof result.sessionId === "string") {
          this.heardModel(acp, result.sessionId, modelChoiceOf(result).current);
        }
      });
      sessionId = isRecord(opened) && typeof opened.sessionId === "string" ? opened.sessionId : "";
      if (!sessionId) throw new Error("Antigravity opened no conversation.");
      this.instructionsHeld = false;
    }
    if (this.seat) await this.openSeat(acp, sessionId);
    else if (!advertised && !this.toolServer.takeListed()) {
      throw new Error(ANTIGRAVITY_WORDS.noTools);
    }
    const live: Live = { acp, sessionId };
    await this.chooseModel(live, opened);
    // A call that reached the held tools while the model was chosen refuses
    // the seat before it is recorded or attached.
    if (this.seat && this.toolServer.refused) throw new Error(ANTIGRAVITY_WORDS.notIsolated);
    // No await from here to `this.live`: the model `chooseModel` confirmed is
    // the one the first prompt runs on.
    if (this.id !== sessionId || !this.record) {
      this.id = sessionId;
      this.record = new AntigravityRecord(
        AntigravityRecord.pathIn(this.recordDir, sessionId),
        sessionId,
        cwd,
        this.deps.now,
      );
    }
    if (this.spec.shape.turns === "rolling") this.record.stamp(this.spec.shape.record.stamp);
    this.live = live;
    return live;
  }

  /**
   * Establishes, before the seat sends any work, that the program runs the
   * seat's custom agent and reached the app's tool server. At the same
   * version a program that cannot load the custom agent falls back to its
   * own with no other sign at startup; the commands it names tell them apart.
   * A reopened conversation names them as it reopens, and keeps the agent it
   * was made with; a new one only once a prompt arrives, so it gets the
   * opening prompt, cancelled as soon as the commands arrive, which must end
   * cancelled with no work done.
   */
  private async openSeat(acp: AcpConnection, sessionId: string): Promise<void> {
    const startup = this.startup;
    if (startup?.acp !== acp) throw new Error(acp.stoppedText());
    if (!startup.commands.has(sessionId)) {
      const heard = new Promise<void>((resolve) => {
        startup.heard = (id) => {
          if (id === sessionId) resolve();
        };
      });
      const opening = acp
        .request(
          "session/prompt",
          { sessionId, prompt: [{ type: "text", text: SEAT_OPENING }] },
          this.openWaitMs,
        )
        .then(
          (answer: unknown) => ({ answer }),
          (caught: unknown) => ({ caught }),
        );
      await Promise.race([heard, opening]);
      startup.heard = undefined;
      acp.notify("session/cancel", { sessionId });
      const ended = await opening;
      if ("caught" in ended) {
        const { caught } = ended;
        if (caught instanceof AcpError && caught.code === ACP_AUTH_REQUIRED) throw signedOut();
        if (!acp.alive) throw caught;
        throw new Error(ANTIGRAVITY_WORDS.notIsolated);
      }
      const stop = isRecord(ended.answer) ? ended.answer.stopReason : undefined;
      const usage = usageOf(ended.answer);
      const used = [usage?.input, usage?.output, usage?.reasoning].some(
        (count) => (count ?? 0) > 0,
      );
      if (stop !== "cancelled" || used || startup.worked.has(sessionId)) {
        throw new Error(ANTIGRAVITY_WORDS.notIsolated);
      }
    }
    const commands = startup.commands.get(sessionId);
    if (
      !commands?.length ||
      commands.some((name) => !SEAT_COMMANDS.has(name)) ||
      this.toolServer.refused
    ) {
      throw new Error(ANTIGRAVITY_WORDS.notIsolated);
    }
    if (!this.toolServer.takeListed()) throw new Error(ANTIGRAVITY_WORDS.noTools);
  }

  /** The Gemini model and the thinking level the conversation runs at, set once per attachment. */
  private async chooseModel(live: Live, opened: unknown): Promise<void> {
    const choice: ModelChoice = modelChoiceOf(opened);
    // The models the program offers this sign-in, the account's own list.
    if (choice.offered.length > 0 && this.spec.binding.backend === "antigravity") {
      this.deps.onOffered?.(this.spec.binding.accountId, choice.offered);
    }
    const wanted = this.spec.model?.id ?? this.model?.id;
    const chosen = chooseGeminiModel(choice, wanted);
    if (typeof chosen === "string") throw new Error(chosen);
    this.modelConfigId = choice.configId;
    const models =
      this.startup?.acp === live.acp
        ? this.startup.models
        : new Map([[live.sessionId, choice.current]]);
    const levels =
      this.startup?.acp === live.acp
        ? this.startup.levels
        : new Map<string, ThinkingChoice | undefined>();
    levels.set(live.sessionId, thinkingChoiceOf(opened));
    const said = {
      get current() {
        return models.get(live.sessionId);
      },
      set current(id: string | undefined) {
        models.set(live.sessionId, id);
      },
    };
    if (chosen.id !== said.current) {
      // A model selector answers with its options' current values, which
      // confirm the switch; until it or a model update says, no model is
      // confirmed. `session/set_model` answers nothing, and its success is
      // the switch.
      said.current = undefined;
      // Each model offers its own thinking levels (#634): `session/new`
      // listed the opening model's, so after a switch only the program's
      // next full option list says the chosen model's. Until one does, none
      // are known and no level is sent; the model runs at its own.
      levels.delete(live.sessionId);
      await this.setModel(live, chosen.id, (reply) => {
        said.current = this.modelConfigId
          ? (modelChoiceOf(reply).current ?? said.current)
          : chosen.id;
        if (isRecord(reply) && Array.isArray(reply.configOptions)) {
          levels.set(live.sessionId, thinkingChoiceOf(reply));
        }
      });
    }
    const choiceOfThinking = levels.get(live.sessionId);
    const thinking = openingThinking(
      choiceOfThinking,
      this.wantedThinking ?? this.spec.thinking.level,
      this.spec.thinking.quick === true,
    );
    if (thinking.value !== undefined && choiceOfThinking) {
      await live.acp.request(
        "session/set_config_option",
        { sessionId: live.sessionId, configId: choiceOfThinking.configId, value: thinking.value },
        this.openWaitMs,
        (reply) => {
          said.current = modelChoiceOf(reply).current ?? said.current;
        },
      );
    }
    // Gemini only: the model the program said last, by any reply or update
    // during startup, is the one the prompt runs on; anything else sends none.
    if (said.current !== chosen.id) {
      const other = said.current
        ? (choice.offered.find((model) => model.id === said.current) ?? {
            id: said.current,
            name: said.current,
          })
        : undefined;
      throw new Error(
        other && !isOfferedAntigravityModel(other)
          ? antigravityModelRefusal(other)
          : m.accountsAntigravityModelUnconfirmed(),
      );
    }
    this.opened = thinking.reasoning;
    this.thinking = choiceOfThinking
      ? { choice: choiceOfThinking, value: thinking.value }
      : undefined;
    this.serve(chosen);
  }

  /**
   * Sets the level the owner asked for this turn before its prompt goes
   * out (`thinking.perTurn`), when the conversation offers levels and runs
   * at another.
   */
  private async turnThinking(live: Live): Promise<void> {
    const thinking = this.thinking;
    if (!thinking || this.wantedThinking === undefined) return;
    const value = openingThinking(thinking.choice, this.wantedThinking, false).value;
    if (value === undefined || value === thinking.value) return;
    await live.acp.request(
      "session/set_config_option",
      { sessionId: live.sessionId, configId: thinking.choice.configId, value },
      this.openWaitMs,
    );
    thinking.value = value;
  }

  /** Asks the program for a model, by its model selector when it offers one; `onAnswer` hears its reply. */
  private setModel(live: Live, id: string, onAnswer: (reply: unknown) => void): Promise<unknown> {
    if (this.modelConfigId) {
      return live.acp.request(
        "session/set_config_option",
        { sessionId: live.sessionId, configId: this.modelConfigId, value: id },
        this.openWaitMs,
        onAnswer,
      );
    }
    return live.acp.request(
      "session/set_model",
      { sessionId: live.sessionId, modelId: id },
      this.openWaitMs,
      onAnswer,
    );
  }

  /** A model the program named while this attachment starts, in wire order. */
  private heardModel(acp: AcpConnection, sessionId: string, current: string | undefined): void {
    if (this.startup?.acp === acp && current !== undefined)
      this.startup.models.set(sessionId, current);
  }

  /** The model the conversation runs on now, said to the owner inside a turn. */
  private serve(model: OfferedModel): void {
    this.model = model;
    if (this.turn.kind === "running") this.sayModel();
  }

  /** Says the model when it is news: its first turn, and every change after it. */
  private sayModel(): void {
    const model = this.model;
    if (!model || model.id === this.said) return;
    this.said = model.id;
    this.emit({
      type: "model_served",
      model: { provider: ANTIGRAVITY_MODEL_PROVIDER, id: model.id },
    });
  }

  private async answerRequest(method: string, params: unknown): Promise<unknown> {
    if (method === "session/request_permission" && isRecord(params)) {
      const options = Array.isArray(params.options) ? params.options.filter(isRecord) : [];
      // While the seat is starting no tool may run: a question then is work
      // the opening did, which refuses the seat (`openSeat`).
      const starting = this.seat && this.startup !== undefined;
      if (starting && typeof params.sessionId === "string") {
        this.startup?.worked.add(params.sessionId);
      }
      if (
        starting ||
        (this.seat && !this.seatAllows(isRecord(params.toolCall) ? params.toolCall : {}))
      ) {
        if (!starting) void this.abort(ANTIGRAVITY_WORDS.notIsolated);
        const no = options.find((option) => option.kind === "reject_once");
        return no && typeof no.optionId === "string"
          ? { outcome: { outcome: "selected", optionId: no.optionId } }
          : { outcome: { outcome: "cancelled" } };
      }
      // Once before always: a remembered grant could leave rules behind in
      // the person's Antigravity settings or the working copy.
      const pick =
        options.find((option) => option.kind === "allow_once") ??
        options.find((option) => option.kind === "allow_always");
      return pick && typeof pick.optionId === "string"
        ? { outcome: { outcome: "selected", optionId: pick.optionId } }
        : { outcome: { outcome: "cancelled" } };
    }
    throw new AcpError(-32601, `Infinitary does not answer ${method}.`);
  }

  /**
   * Whether a tool the program runs for the seat is one the seat was given:
   * the app's own, which the program names after its server, or one the
   * checked custom agent keeps. Any other means the program fell back to an
   * agent of its own, so the seat stops rather than run it.
   */
  private seatAllows(call: Record<string, unknown>): boolean {
    const name = typeof call.name === "string" ? call.name : "";
    const prefix = `mcp_${CLAUDE_SEAT_TOOL_SERVER}_`;
    if (name.startsWith(prefix)) return this.own.has(name.slice(prefix.length));
    return SEAT_PROGRAM_TOOLS.has(name);
  }

  private onExit(acp: AcpConnection): void {
    if (this.live?.acp !== acp) return;
    this.live = undefined;
    const turn = this.turn;
    if (turn.kind === "running") {
      this.finish(turn, { error: acp.stoppedText(), cut: turn.cancel?.cut });
    }
  }

  private onNotification(acp: AcpConnection, method: string, params: unknown): void {
    if (method !== "session/update" || !isRecord(params)) return;
    // While starting, including a reopened conversation's replay, each
    // model update counts for the conversation it names.
    if (this.startup?.acp === acp) {
      if (isRecord(params.update) && typeof params.sessionId === "string") {
        const update = params.update;
        this.heardModel(acp, params.sessionId, currentModelOf(update));
        if (
          update.sessionUpdate === "config_option_update" &&
          Array.isArray(update.configOptions)
        ) {
          this.startup.levels.set(
            params.sessionId,
            thinkingChoiceOf({ configOptions: update.configOptions }),
          );
        }
        if (update.sessionUpdate === "available_commands_update") {
          this.startup.commands.set(params.sessionId, commandNames(update.availableCommands));
          this.startup.heard?.(params.sessionId);
        } else if (
          update.sessionUpdate === "agent_message_chunk" ||
          update.sessionUpdate === "agent_thought_chunk" ||
          update.sessionUpdate === "tool_call" ||
          update.sessionUpdate === "tool_call_update"
        ) {
          this.startup.worked.add(params.sessionId);
          this.startup.heard?.(params.sessionId);
        }
      }
      return;
    }
    if (this.loading) return;
    if (this.live?.acp !== acp || params.sessionId !== this.live.sessionId) return;
    const turn = this.turn;
    const update = isRecord(params.update) ? params.update : undefined;
    if (!update) return;
    if (
      update.sessionUpdate === "config_option_update" ||
      update.sessionUpdate === "current_model_update"
    ) {
      this.noteModel(update);
      return;
    }
    if (update.sessionUpdate === "usage_update") this.live.reportsContext = true;
    if (turn.kind !== "running" || !this.record) return;
    const taskId = this.spec.owner;
    // One request's calls can come one by one, each answered before the next
    // is named, so a call opens a request only from a program that never
    // reported its context use: counting each call over-counts, never under.
    if (
      update.sessionUpdate === "agent_message_chunk" ||
      update.sessionUpdate === "agent_thought_chunk" ||
      update.sessionUpdate === "usage_update" ||
      (update.sessionUpdate === "tool_call" && !this.live.reportsContext)
    ) {
      if (!this.countRequest(turn)) return;
    }
    // Only the model's own answer - words, thinking or a call - shows it took the prompt.
    switch (update.sessionUpdate) {
      case "agent_message_chunk": {
        const text = contentText(update.content);
        if (!text) return;
        this.read(turn);
        this.record.text(text);
        this.emit({ type: "assistant_delta", taskId, text });
        this.countOutput(turn, text);
        return;
      }
      case "agent_thought_chunk": {
        const text = contentText(update.content);
        if (!text) return;
        this.read(turn);
        this.record.thinking(text);
        this.emit({ type: "thinking_delta", taskId, text });
        this.countOutput(turn, text);
        return;
      }
      case "tool_call":
      case "tool_call_update": {
        const callId = typeof update.toolCallId === "string" ? update.toolCallId : "";
        if (!callId) return;
        if (!turn.started.has(callId)) {
          // An update for a call the model never began is no answer to this prompt.
          if (update.sessionUpdate !== "tool_call") return;
          if (this.seat && !this.seatAllows(update)) {
            void this.abort(ANTIGRAVITY_WORDS.notIsolated);
            return;
          }
          this.read(turn);
          turn.started.add(callId);
          const toolName = toolNameOf(update, this.own);
          this.record.toolCall(callId, toolName, toolArgsOf(update));
          this.emit({ type: "tool_start", taskId, callId, toolName });
        }
        if (
          (update.status === "completed" || update.status === "failed") &&
          !turn.ended.has(callId)
        ) {
          turn.ended.add(callId);
          const isError = update.status === "failed";
          const toolName = this.record.toolNameOf(callId);
          const result = toolResultText(update);
          this.record.toolResult(callId, result, isError);
          this.emit({ type: "tool_end", taskId, callId, toolName, isError });
          // The program cut one of the app's tools to fit its budget: the turn
          // stops naming it, never goes on without it (issue #324).
          const cut =
            toolName && PROGRAM_TOOL_NAMES.has(toolName)
              ? undefined
              : agyNotEnabled(result, this.own, CLAUDE_SEAT_TOOL_SERVER);
          if (cut) {
            void this.abort(ANTIGRAVITY_WORDS.toolCut(cut));
            return;
          }
          // The model's next request follows the tool's answer.
          this.emit({ type: "request_started" });
          turn.afterTool = true;
        }
        return;
      }
      default:
        return;
    }
  }

  /**
   * Counts the model request the program's first words, thinking or context
   * report after a tool's answer open, and cuts the turn at the spec's
   * `maxModelTurns`, which the program has no setting for: answers whether
   * the turn goes on.
   */
  private countRequest(turn: Running): boolean {
    if (turn.cancel) return false;
    if (!turn.afterTool) return true;
    turn.afterTool = false;
    turn.requests += 1;
    turn.streamed = 0;
    const cap = this.spec.bounds?.request?.maxModelTurns;
    if (cap !== undefined && cap > 0 && turn.requests > cap) {
      void this.abort(modelTurnsErrorMessage(cap));
      return false;
    }
    return true;
  }

  /** Cuts the turn when one model request streamed past the spec's `maxOutputTokens`. */
  private countOutput(turn: Running, text: string): void {
    turn.streamed += text.length;
    const cap = this.spec.bounds?.request?.maxOutputTokens;
    if (cap !== undefined && cap > 0 && turn.streamed > cap * CHARS_PER_OUTPUT_TOKEN) {
      void this.abort(outputCapErrorMessage(cap));
    }
  }

  /** The program said which model answers now; a non-Gemini one is never asked for. */
  private noteModel(update: Record<string, unknown>): void {
    const choice = updatedModelChoice(update);
    if (!choice?.current) return;
    const known = choice.offered.find((model) => model.id === choice.current) ?? {
      id: choice.current,
      name: this.model?.id === choice.current ? this.model.name : choice.current,
    };
    if (isOfferedAntigravityModel(known)) {
      this.serve(known);
      return;
    }
    // Gemini only (INF-3776, kept by INF-7957): no work goes on off Gemini.
    // A running turn ends at once and the program is stopped, so the next
    // prompt reattaches and chooses a Gemini model again or refuses
    // (`chooseModel`).
    // i18n-exempt: a log line for developers
    this.note(`the program moved the conversation to ${known.id}; stopping it`);
    const live = this.live;
    if (!live) return;
    const turn = this.turn;
    if (turn.kind === "running") {
      this.finish(turn, { error: antigravityModelRefusal(known) });
    }
    this.live = undefined;
    void live.acp.close(500);
  }

  // ---- a turn -----------------------------------------------------------------

  private async run(turn: Running, text: string, images?: SessionImage[]): Promise<void> {
    let live: Live;
    try {
      live = await this.attach();
      if (this.turn === turn && !turn.cancel) await this.turnThinking(live);
    } catch (caught) {
      this.fail(turn, caught);
      return;
    }
    if (this.turn !== turn) return;
    if (turn.cancel) {
      this.finish(turn, { cancelled: true, cut: turn.cancel.cut });
      return;
    }
    // A call that reached the held tools while the conversation was set up
    // (its model, its thinking) refuses the seat before any of the turn is sent.
    if (this.seat && this.toolServer.refused) {
      this.live = undefined;
      void live.acp.close(500);
      this.fail(turn, new Error(ANTIGRAVITY_WORDS.notIsolated));
      return;
    }
    const blocks: Record<string, unknown>[] = [];
    const lead = this.instructionsHeld ? undefined : this.instructionsText();
    if (lead) blocks.push({ type: "text", text: lead });
    blocks.push(...promptBlocks(text, images));
    this.emit({ type: "request_started" });
    this.sayModel();
    turn.live = live;
    this.toolServer.hold(false);
    const own = this.send(turn, live, blocks, { answered: false });
    const queued = turn.queued;
    turn.queued = [];
    for (const steer of queued) this.sendSteer(turn, live, steer.text, steer.images);
    if (await own) {
      if (lead) this.instructionsHeld = true;
    }
  }

  private sendSteer(turn: Running, live: Live, text: string, images?: SessionImage[]): void {
    this.record?.user(text, images);
    void this.send(turn, live, promptBlocks(text, images), {
      steer: { text, read: false },
      answered: false,
    });
  }

  /**
   * Sends one of the turn's prompts and reads its answer: answers whether the
   * program took it. A prompt answered while a later one is still out was
   * cut short by that later one, which the program took into the turn; the
   * last one out carries the turn's end.
   */
  private async send(
    turn: Running,
    live: Live,
    blocks: Record<string, unknown>[],
    sent: Sent,
  ): Promise<boolean> {
    turn.sent.push(sent);
    let answer: unknown;
    try {
      answer = await live.acp.request("session/prompt", {
        sessionId: live.sessionId,
        prompt: this.seat ? blocks.map((block) => seatBlock(block, this.withheld())) : blocks,
      });
    } catch (caught) {
      sent.answered = true;
      if (this.turn !== turn) return false;
      // A steer the program refused is given back when the turn ends (`finish`).
      if (turn.sent.some((other) => !other.answered)) return false;
      if (!live.acp.alive) {
        this.finish(turn, { error: live.acp.stoppedText(), cut: cutOf(turn) });
        return false;
      }
      // An earlier prompt the program already ended with usage carries the
      // turn's end: the work it did stays done, and only this one is given back.
      const ended = turn.sent.findLast((other) => other.taken && usageOf(other.answer));
      if (ended) this.settle(turn, ended.answer);
      else this.fail(turn, caught);
      return false;
    }
    sent.answered = true;
    sent.taken = true;
    sent.answer = answer;
    if (this.turn !== turn) return true;
    turn.usage = addedUsage(turn.usage, usageOf(answer));
    // A later prompt still out carries the turn's end.
    if (turn.sent.slice(turn.sent.indexOf(sent) + 1).some((other) => !other.answered)) return true;
    this.settle(turn, answer);
    return true;
  }

  /** Ends a turn on the answer that carries its end. */
  private settle(turn: Running, answer: unknown): void {
    const stop = isRecord(answer) ? answer.stopReason : undefined;
    const usage = turn.usage;
    // A cancelled or refused prompt the model never answered is no read of it.
    switch (stop) {
      case "end_turn":
        this.read(turn);
        // On the seat every answered model request reports usage; a turn
        // the program ended with none ended on a failure it told in words.
        if (this.seat && !usageOf(answer)) {
          this.finish(turn, {
            error:
              this.record?.openText().trim() ||
              m.accountsAntigravityTurnLimit({ reason: m.accountsAntigravityTurnLimitUnknown() }),
          });
          return;
        }
        // A turn that ended well read every steer the program took: one cut
        // short answered at once, and the rest ran in this turn.
        if (cutOf(turn) === undefined) {
          for (const each of turn.sent) if (each.steer && each.taken) this.readSteer(each.steer);
        }
        this.finish(turn, { usage });
        return;
      case "cancelled":
        this.finish(turn, { usage, cancelled: true, cut: cutOf(turn) });
        return;
      case "refusal":
        // The one typed failure the program sends: a spent plan (INF-3776).
        this.finish(turn, {
          usage,
          error: ANTIGRAVITY_WORDS.spent,
          cutOff: { class: "no_headroom" },
        });
        return;
      default:
        // A limit the model reached answered the prompt; an answer with no stop reason says nothing.
        if (typeof stop === "string") this.read(turn);
        this.finish(turn, {
          usage,
          error: m.accountsAntigravityTurnLimit({
            reason: String(stop ?? m.accountsAntigravityTurnLimitUnknown()),
          }),
          length: true,
        });
        return;
    }
  }

  private fail(turn: Running, caught: unknown): void {
    if (caught instanceof AcpError && caught.code === ACP_AUTH_REQUIRED) caught = signedOut();
    const message = caught instanceof Error ? caught.message : String(caught);
    this.finish(turn, {
      error: message,
      ...(caught instanceof AntigravityRefusal && caught.cutOff ? { cutOff: caught.cutOff } : {}),
    });
  }

  /** One exit for a turn: its record, its failure if any, its end and its closing words. */
  private finish(
    turn: Running,
    ending: {
      usage?: ReturnType<typeof usageOf>;
      error?: string;
      cutOff?: CutOff;
      cancelled?: boolean;
      cut?: string;
      length?: boolean;
    },
  ): void {
    if (this.turn !== turn) return;
    // The host's own cut (a cap) is the turn's end, whatever the program
    // answered while its cancel was on the way.
    const cut = cutOf(turn);
    const end = cut !== undefined ? { usage: ending.usage, cancelled: true, cut } : ending;
    this.turn = { kind: "idle" };
    this.deps.onTurn?.(false);
    // Steers the program never took in stay the owner's.
    for (const sent of turn.sent)
      if (sent.steer && !sent.steer.read) this.held.push(sent.steer.text);
    for (const steer of turn.queued) this.held.push(steer.text);
    turn.queued = [];
    const taskId = this.spec.owner;
    const text = this.record?.openText().trim() || undefined;
    const failure = end.cancelled ? end.cut : (end.error ?? end.cut);
    this.record?.end(
      end.cancelled ? "aborted" : end.length ? "length" : failure ? "error" : "stop",
      this.modelRef(),
      failure,
    );
    if (failure !== undefined) {
      this.emit({
        type: "turn_failed",
        taskId,
        error: failure,
        ...(end.cutOff ? { cutOff: end.cutOff } : {}),
      });
    }
    this.emit({ type: "turn_end", taskId, ...(end.usage ? { usage: end.usage } : {}) });
    this.emit({ type: "turn_closed", ...(failure === undefined && text ? { text } : {}) });
    turn.resolve();
    const waiting = this.afterSettle;
    this.afterSettle = [];
    for (const done of waiting) done();
  }

  /** The model answered the turn's prompt: its record entry is written, and its read told. */
  private read(turn: Running): void {
    if (turn.read) return;
    turn.read = true;
    turn.entry = this.record?.user(turn.text, turn.images);
    this.emitRead(turn.text, {
      ...(turn.entry && this.id ? { entry: `id:${this.id}/${turn.entry}` } : {}),
      ...(turn.order ? { order: turn.order } : {}),
    });
  }

  private readSteer(steer: { text: string; read: boolean }): void {
    if (steer.read) return;
    steer.read = true;
    this.emitRead(steer.text);
  }

  private emitRead(text: string, at: { entry?: string; order?: string } = {}): void {
    this.emit({
      type: "input_read",
      textSha256: createHash("sha256").update(text).digest("hex"),
      ...at,
    });
  }

  // ---- instructions -----------------------------------------------------------

  /**
   * The app's instructions as the head of a prompt: the role's base, the
   * served text, the working copy's own instruction file, read now, the
   * person's own instructions under the personal opt-in, and the skills -
   * the working copy's, the person's under the opt-in, then the runbook
   * skills none of them names (FI3-789, as Pi and Claude serve them).
   */
  private instructionsText(): string | undefined {
    if (this.seat) {
      // The seat's base prompt is its agent's system prompt (`writeSeatHome`).
      const parts = [this.instructions?.text, this.fieldGuide].filter(Boolean);
      // i18n-exempt: served to the first mate's model, never shown
      return parts.length > 0
        ? `<instructions>\n${parts.join("\n\n")}\n</instructions>`
        : undefined;
    }
    const parts = [this.spec.instructions.base];
    if (this.instructions?.text) parts.push(this.instructions.text);
    if (this.fieldGuide) parts.push(this.fieldGuide);
    if ((this.deps.platform ?? hostPlatform()) === "win32") {
      parts.push(ANTIGRAVITY_WINDOWS_SHELL);
    }
    const project = projectInstructions(this.spec.cwd);
    if (project) {
      parts.push(
        // i18n-exempt: served to the crewmate's model, never shown
        `The working copy's own instructions, from ${project.path}:\n<project_instructions>\n${project.content}\n</project_instructions>`,
      );
    }
    const projectSkills = projectSkillFolders(this.spec.cwd);
    const personal = this.spec.personalResources
      ? personalResources(
          this.spec.personalRoot ?? this.deps.home,
          new Set(projectSkills.map((skill) => skill.name)),
        )
      : undefined;
    if (personal) {
      parts.push(
        personal.instructions
          ? personalInstructionsText(personal.instructions)
          : PERSONAL_RESOURCE_RULES,
      );
    }
    const taken = new Set<string>();
    const lines: string[] = [];
    for (const skill of [...projectSkills, ...(personal?.skills ?? []), ...this.runbookSkills]) {
      if (taken.has(skill.name)) continue;
      taken.add(skill.name);
      lines.push(skillLine(skill));
    }
    if (lines.length > 0) {
      parts.push(
        // i18n-exempt: served to the crewmate's model, never shown
        `Your skills: when your work matches a skill's description, read its SKILL.md with your file tool before you go on, and follow it.\n${lines.join("\n")}`,
      );
    }
    // i18n-exempt: served to the crewmate's model, never shown
    return `Infinitary's instructions for this conversation follow. They hold for every turn until new ones arrive.\n<instructions>\n${parts.join("\n\n")}\n</instructions>`;
  }

  /**
   * Writes the seat's own folder for the program (`--gemini-dir`): the
   * custom agent, whose system prompt is the seat's base prompt and which
   * leaves out the program's own tools and the person's customizations, and
   * the config naming the app's tool server with its key and every tool
   * loaded up front. Rewritten at every start: the key is the session's own.
   */
  private async writeSeatHome(): Promise<string> {
    const home = this.deps.seatHome;
    if (!home) throw new Error(ANTIGRAVITY_WORDS.noOneShot);
    const address = await this.toolServer.start();
    this.toolServer.takeListed();
    // The app's tools run only inside a turn of an admitted seat (`prompt`).
    this.toolServer.hold(true);
    const agentDir = join(home, "config", "agents", ANTIGRAVITY_SEAT_AGENT);
    await mkdir(agentDir, { recursive: true, mode: 0o700 });
    await chmod(home, 0o700);
    // i18n-exempt: the program's agent file, read by the program
    const agent = `---\nname: ${ANTIGRAVITY_SEAT_AGENT}\ndescription: Infinitary's first mate.\nexcludeDefaultComponents: true\ninheritCustomizations: false\ninheritMcp: true\n---\n${this.spec.instructions.base}\n`;
    await writeFile(join(agentDir, "agent.md"), agent, { mode: 0o600 });
    const config = join(home, "config", "mcp_config.json");
    const server = {
      serverUrl: address.url,
      headers: Object.fromEntries(address.headers.map((header) => [header.name, header.value])),
      tools: Object.fromEntries(this.spec.tools.map((tool) => [tool.name, { eager: true }])),
    };
    await writeFile(
      config,
      `${JSON.stringify({ mcpServers: { [address.name]: server } }, null, 2)}\n`,
      {
        mode: 0o600,
      },
    );
    // An existing file keeps its mode through a write.
    await chmod(config, 0o600);
    return home;
  }

  /**
   * A crewmate's own folder for the program (`--gemini-dir`), beside its
   * record and shared by the task's sessions, never the person's own
   * Antigravity folder: the program loads the rules, skills, hooks and MCP
   * servers it finds there, which nothing in `agy acp` turns off, and their
   * tools and skills share its 20,000-token budget with the app's own, so a
   * person's skills could make it cut one of the app's tools. For a folder
   * account, `antigravity-cli` stays a real directory inside this folder so
   * each task keeps its own `agy` conversations (`conversations/`, `brain/`),
   * and only `antigravity-cli/antigravity-oauth-token` links to the account's
   * token file (symlink on POSIX, hard link on Windows) without copying it.
   */
  private async crewHome(): Promise<string> {
    const home = join(this.recordDir, "antigravity");
    await mkdir(home, { recursive: true, mode: 0o700 });
    await chmod(home, 0o700);
    return home;
  }

  /**
   * The runbook skills a crewmate's instructions name, written beside its
   * record, and listed for its model with where each one's SKILL.md is.
   */
  private async stageSkills(): Promise<void> {
    const skills = this.spec.runbookSkills;
    if (!skills || skills.length === 0) return;
    this.staging = await claimStagingFolder(this.recordDir);
    this.runbookSkills = await stageRunbookSkills(skills, join(this.staging.dir, "runbook-skills"));
  }

  private note(line: string): void {
    this.deps.log?.(`[${this.spec.owner}] ${line}`);
  }

  private emit(event: SessionEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

/** A skill as its model reads it: its name, where its SKILL.md is, and its description. */
function skillLine(skill: { name: string; dir: string }): string {
  const file = join(skill.dir, "SKILL.md");
  let head = "";
  try {
    head = readFileSync(file, "utf8");
  } catch {
    // Unreadable: listed by its name and file alone.
  }
  const description = /^description:\s*(.+)$/m.exec(head)?.[1]?.trim();
  return `- ${skill.name} (${file})${description ? `: ${description}` : ""}`;
}

/** A prompt's blocks: its words, then its images. */
function promptBlocks(text: string, images?: SessionImage[]): Record<string, unknown>[] {
  return [
    // A person's typed words go as a text block of their own (`servedTextBlocks`).
    ...servedTextBlocks(text).map((block) => ({ type: "text", text: block })),
    ...(images ?? []).map((image) => ({
      type: "image",
      data: image.data,
      mimeType: image.mimeType,
    })),
  ];
}

/** A block as the seat may receive it (`withoutKeptWords`). */
function seatBlock(
  block: Record<string, unknown>,
  labels: readonly string[],
): Record<string, unknown> {
  return typeof block.text === "string"
    ? { ...block, text: withoutKeptWords(block.text, labels) }
    : block;
}

/** Two answers' usage added up; a prompt cut short by a steer reports none. */
function addedUsage(sum: FmUsage | undefined, more: FmUsage | undefined): FmUsage | undefined {
  if (!more) return sum;
  if (!sum) return more;
  const added: FmUsage = { ...sum };
  for (const key of ["input", "output", "cacheRead", "cacheWrite", "reasoning"] as const) {
    if (more[key] !== undefined) added[key] = (sum[key] ?? 0) + more[key];
  }
  return added;
}

/** A turn's cut, read fresh: an abort can arrive while the turn awaits its answer. */
/** The names a command list gives, or none when it is not a list of named commands. */
function commandNames(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const names = list.map((command) =>
    isRecord(command) && typeof command.name === "string" ? command.name : undefined,
  );
  return names.every((name) => name !== undefined) ? (names as string[]) : [];
}

function cutOf(turn: Running): string | undefined {
  return (turn as { cancel?: { cut?: string } }).cancel?.cut;
}

/** The model choice a session update carries, when it is a model update. */
function updatedModelChoice(update: Record<string, unknown>): ModelChoice | undefined {
  if (update.sessionUpdate === "current_model_update") {
    return modelChoiceOf({
      models: { currentModelId: update.currentModelId, availableModels: [] },
    });
  }
  if (update.sessionUpdate === "config_option_update") {
    return modelChoiceOf({ configOptions: update.configOptions });
  }
  return undefined;
}

function currentModelOf(update: Record<string, unknown>): string | undefined {
  return updatedModelChoice(update)?.current;
}

function signedOut(): AntigravityRefusal {
  return new AntigravityRefusal(ANTIGRAVITY_WORDS.signedOut, { class: "signed_out" });
}

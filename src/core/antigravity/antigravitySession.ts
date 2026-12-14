import { createHash } from "node:crypto";
import { join } from "node:path";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { ShellAuditBody } from "@shared/auditEvents";
import type { CutOff } from "@shared/authFailure";
import type { FmUsage } from "@shared/events";
import * as m from "@shared/i18n/messages.generated";
import { keepsOneAccount } from "@shared/providers";
import type { Reasoning } from "@shared/reasoning";
import { hostEnv, withTaskShell } from "../hostEnv";
import type { ServedInstructions, ServedState } from "../orchestrator/seat";
import { hostPlatform } from "../platform";
import { stageRunbookSkills } from "../runbooks/runbooks";
import { modelTurnsErrorMessage, outputCapErrorMessage } from "../session/bounds";
import type {
  ControlProfile,
  ModelSession,
  SessionEvent,
  SessionImage,
  SessionResume,
  SessionSpec,
  ThinkingLevel,
} from "../session/session";
import { ShellCalls } from "../session/shellCalls";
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
  dropAgyOwnSignInLink,
  hasAntigravityTokenFile,
  linkAgyOwnSignIn,
  unlinkAntigravityToken,
} from "./antigravityFolder";
import { antigravityCrewHome } from "./antigravityHomes";
import { antigravityInstructionsText } from "./antigravityInstructions";
import { currentModelOf, promptBlocks, updatedModelChoice } from "./antigravityPrompts";
import { AntigravityRecord } from "./antigravityRecord";
import { AGY_OLDEST_SERVED, ANTIGRAVITY_WORDS } from "./antigravityWords";
import { CrewGate, writeCrewHooks } from "./crewHooks";
import { agyCut, agyFieldGuide, agyNotEnabled } from "./toolBudget";

export { ANTIGRAVITY_WINDOWS_SHELL } from "./antigravityInstructions";
export { AGY_OLDEST_SERVED, ANTIGRAVITY_WORDS } from "./antigravityWords";

/**
 * One Antigravity crewmate's conversation, run by the Antigravity program
 * the person installed, in its mode for other apps (`agy acp`, the Agent
 * Client Protocol over its stdin and stdout), on the person's own Google
 * sign-in, which only the program holds (INF-3776, the captain's approved
 * plan). Infinitary never reads that sign-in, never calls Google itself,
 * names itself as itself and offers Gemini models only.
 *
 * The program runs its own coding tools; the app's tools reach it as a
 * loopback MCP server with a key of its own (`AcpToolServer`). A
 * crewmate's program asks before every call (`crewHooks`), and the action
 * gate answers each question (docs/action-gate.md, "Antigravity").
 * Instructions have no field of their own in
 * the protocol, so the app's arrive at the head of the conversation's first
 * prompt, and again at the head of the next prompt after they change.
 *
 * The program runs as Google ships it: its default agent, with its own
 * tools and its own system prompt, never a custom agent of the app's and
 * never a word added to that prompt (docs/antigravity-client.md, "Google's
 * terms"). Antigravity serves crewmates only; the first mate, which needs
 * no tool but the app's, never runs on it, so a spec with no built-in tools
 * is refused.
 *
 * What it can honestly deliver (`ANTIGRAVITY_CONTROL_PROFILE`): a steer
 * waits for the next turn; a turn is stopped with `session/cancel`;
 * background work runs inside the program, out of the host's sight; and
 * only a spent plan arrives typed, as the `refusal` stop, so every other
 * failure is prose.
 */

/** A steer waits for the next turn: nothing proved one into a running crewmate's turn. */
export const ANTIGRAVITY_CONTROL_PROFILE: ControlProfile = {
  steer: "followup-queue",
  interruptGranularity: "turn",
  quotaEvents: false,
  backgroundWork: "client",
  failureSignals: "text",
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
 * Characters of streamed answer and thinking taken as one output token, to
 * hold a model request to the spec's `maxOutputTokens`: the program has no
 * setting for it and reports usage only when a prompt is answered.
 */
const CHARS_PER_OUTPUT_TOKEN = 4;

/** The Agent Client Protocol version the client speaks. */
const ACP_PROTOCOL_VERSION = 1;

/** How long a cancelled turn may take to end before its program is stopped. */
const CANCEL_GRACE_MS = 10_000;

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
  /** Platform override for tests; defaults to `hostPlatform()`. */
  platform?: NodeJS.Platform;
};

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
  /** The conversation the turn's prompt went to, once sent. */
  live?: Live;
  /** Usage the turn's answer reported. */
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
    return ANTIGRAVITY_CONTROL_PROFILE;
  }
  private id: string | undefined;
  private live: Live | undefined;
  private attaching: Promise<Live> | undefined;
  private turn: Turn = { kind: "idle" };
  private life: "open" | "disposed" = "open";
  private readonly listeners = new Set<(event: SessionEvent) => void>();
  private held: string[] = [];
  private readonly gate = new CrewGate(() => ({ ...this.spec, sessionId: this.live?.sessionId }));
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
  /** The shell commands the program runs for the agent, for the audit stream alone. */
  private readonly shells: ShellCalls;

  private constructor(
    private readonly spec: SessionSpec,
    private readonly recordDir: string,
    private resumeId: string | undefined,
    private readonly deps: AntigravitySessionDeps,
  ) {
    this.toolServer = new AcpToolServer(spec.tools);
    this.own = new Set(spec.tools.map((tool) => tool.name));
    this.shells = new ShellCalls({ workingCopy: spec.cwd });
    this.fieldGuide = agyFieldGuide(spec.tools);
    this.instructions = spec.instructions.served;
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    this.retirement = { promise, resolve };
  }

  /**
   * Opens a crewmate's conversation: the program started, the conversation
   * new or reopened.
   */
  static async open(spec: SessionSpec, deps: AntigravitySessionDeps): Promise<AntigravitySession> {
    if (spec.shape.turns !== "rolling" || spec.builtins === "none") {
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

  shellCommands(listener: (body: ShellAuditBody) => void): () => void {
    return this.shells.listen(listener);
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
        requests: 1,
        afterTool: false,
        streamed: 0,
      };
      this.turn = turn;
      this.deps.onTurn?.(true);
      void this.run(turn, text, images);
    });
  }

  /** Held for the next turn, and given back undelivered (`takeUndeliveredSteers`). */
  steer(text: string, _images?: SessionImage[]): Promise<void> {
    if (this.life !== "open") return Promise.reject(new Error(ANTIGRAVITY_WORDS.ended));
    this.held.push(text);
    return Promise.resolve();
  }

  takeUndeliveredSteers(): string[] {
    const held = this.held;
    this.held = [];
    return held;
  }

  /** A crewmate's level is fixed when its conversation opens; only the first mate asks per turn. */
  setThinkingLevel(_level: ThinkingLevel): void {}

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
    this.shells.close();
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
    let ownSignInLink: string | undefined;
    if (accountGeminiDir) {
      if (!hasAntigravityTokenFile(accountGeminiDir)) throw signedOut();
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
    } else {
      const crewHome = await this.crewHome();
      // On agy's own sign-in: a link to an account folder from before, or a
      // token agy's fallback wrote into the task's folder, goes first.
      if (keepsOneAccount(ANTIGRAVITY_PROVIDER_ID)) {
        linkAgyOwnSignIn(crewHome, env);
        ownSignInLink = crewHome;
      } else unlinkAntigravityToken(crewHome);
      launch = { ...found, args: [...found.args, "--gemini-dir", crewHome] };
    }
    if (ownSignInLink)
      programsOnLink.set(ownSignInLink, (programsOnLink.get(ownSignInLink) ?? 0) + 1);
    let acp: AcpConnection;
    try {
      acp = new AcpConnection({ ...launch, cwd: this.spec.cwd, env: launchEnv }, (method, params) =>
        this.answerRequest(method, params),
      );
    } catch (caught) {
      if (ownSignInLink) releaseLink(ownSignInLink);
      throw caught;
    }
    acp.onNotification((method, params) => this.onNotification(acp, method, params));
    acp.onExit(() => {
      this.onExit(acp);
      if (ownSignInLink) releaseLink(ownSignInLink);
    });
    this.startup = { acp, models: new Map(), levels: new Map() };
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
    const capabilities = isRecord(info.agentCapabilities) ? info.agentCapabilities : {};
    const mcp = isRecord(capabilities.mcpCapabilities) ? capabilities.mcpCapabilities : {};
    // The installed program (1.5.6) advertises no MCP capabilities at all,
    // yet reaches an HTTP tool server named in `session/new` and lists its
    // tools before it answers. A program that says it serves HTTP is
    // trusted; any other is held to that listing, its one observable sign.
    if (mcp.http === false) throw new Error(ANTIGRAVITY_WORDS.noTools);
    const advertised = mcp.http === true;
    const address = await this.toolServer.start();
    this.toolServer.takeListed();
    // The app's tools reach the program's default agent as a server named
    // in `session/new`, the protocol's own way in. The program (1.5.26 on)
    // otherwise hides a server's tools behind its own `call_mcp_tool` and a
    // schema file per tool, which a crewmate reads first, spending its calls;
    // naming the server eager lists each tool by its own name, as before.
    const mcpServers = [{ type: "http", ...address }];
    const _meta = { antigravity: { eagerMcpServers: [address.name] } };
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
            { sessionId: reopen, cwd, mcpServers, _meta },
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
      opened = await acp.request(
        "session/new",
        { cwd, mcpServers, _meta },
        this.openWaitMs,
        (result) => {
          if (isRecord(result) && typeof result.sessionId === "string") {
            this.heardModel(acp, result.sessionId, modelChoiceOf(result).current);
          }
        },
      );
      sessionId = isRecord(opened) && typeof opened.sessionId === "string" ? opened.sessionId : "";
      if (!sessionId) throw new Error("Antigravity opened no conversation.");
      this.instructionsHeld = false;
    }
    if (!advertised && !this.toolServer.takeListed()) {
      throw new Error(ANTIGRAVITY_WORDS.noTools);
    }
    const live: Live = { acp, sessionId };
    await this.chooseModel(live, opened);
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
      this.spec.thinking.level,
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
    this.serve(chosen);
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

  /**
   * A crewmate's own folder for the program (`--gemini-dir`) with the hooks
   * that make it ask before every tool call (`crewHooks`).
   */
  private async crewHome(): Promise<string> {
    const home = await antigravityCrewHome(this.recordDir);
    await writeCrewHooks(home, this.deps.platform ?? hostPlatform());
    return home;
  }

  private async answerRequest(method: string, params: unknown): Promise<unknown> {
    if (method === "session/request_permission" && isRecord(params)) {
      const options = Array.isArray(params.options) ? params.options.filter(isRecord) : [];
      // A command the program asks leave for is one the agent asked for,
      // whether or not it later reports the call.
      if (isRecord(params.toolCall)) this.noteShell(params.toolCall);
      return this.gate.answer(params.toolCall, options);
    }
    throw new AcpError(-32601, `Infinitary does not answer ${method}.`);
  }

  /**
   * A command the program runs for the agent, read from its own `execute` call, so a shell prefix
   * of the person's own cannot hide it: `run_command`'s `CommandLine`, `Cwd` and `toolSummary`,
   * or an ACP agent's plain `command` and `cwd`.
   */
  private noteShell(call: Record<string, unknown>): void {
    const callId = typeof call.toolCallId === "string" ? call.toolCallId : "";
    if (!callId || call.kind !== "execute") return;
    const args = toolArgsOf(call);
    const text = (...keys: string[]) =>
      keys.map((key) => args[key]).find((value): value is string => typeof value === "string");
    const command = text("CommandLine", "command");
    if (command === undefined) return;
    const cwd = text("Cwd", "cwd"); // i18n-exempt: the program's own input key, never shown
    const description = text("toolSummary", "description");
    this.shells.started(callId, {
      command,
      ...(cwd ? { cwd } : {}),
      ...(description ? { description } : {}),
    });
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
          this.read(turn);
          turn.started.add(callId);
          this.gate.began(callId, update);
          const toolName = toolNameOf(update, this.own);
          this.record.toolCall(callId, toolName, toolArgsOf(update));
          this.noteShell(update);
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
          this.shells.ended(callId, isError);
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
          this.gate.ended(callId, result, () => this.turn === turn && this.abort());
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
    } catch (caught) {
      this.fail(turn, caught);
      return;
    }
    if (this.turn !== turn) return;
    if (turn.cancel) {
      this.finish(turn, { cancelled: true, cut: turn.cancel.cut });
      return;
    }
    const blocks: Record<string, unknown>[] = [];
    const lead = this.instructionsHeld ? undefined : this.instructionsText();
    if (lead) blocks.push({ type: "text", text: lead });
    blocks.push(...this.gate.words());
    blocks.push(...promptBlocks(text, images));
    this.emit({ type: "request_started" });
    this.sayModel();
    turn.live = live;
    if (await this.send(turn, live, blocks)) {
      if (lead) this.instructionsHeld = true;
    }
  }

  /** Sends the turn's prompt and reads its answer: answers whether the program took it. */
  private async send(
    turn: Running,
    live: Live,
    blocks: Record<string, unknown>[],
  ): Promise<boolean> {
    let answer: unknown;
    try {
      answer = await live.acp.request("session/prompt", {
        sessionId: live.sessionId,
        prompt: blocks,
      });
    } catch (caught) {
      if (this.turn !== turn) return false;
      if (!live.acp.alive) {
        this.finish(turn, { error: live.acp.stoppedText(), cut: cutOf(turn) });
        return false;
      }
      this.fail(turn, caught);
      return false;
    }
    if (this.turn !== turn) return true;
    turn.usage = usageOf(answer);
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
    return antigravityInstructionsText({
      spec: this.spec,
      instructions: this.instructions,
      fieldGuide: this.fieldGuide,
      platform: this.deps.platform,
      home: this.deps.home,
      runbookSkills: this.runbookSkills,
    });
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

/** A turn's cut, read fresh: an abort can arrive while the turn awaits its answer. */
function cutOf(turn: Running): string | undefined {
  return (turn as { cancel?: { cut?: string } }).cancel?.cut;
}

/**
 * How many programs now run in each task folder linked to agy's own token
 * (`linkAgyOwnSignIn`). Every session of a task shares that folder, and a
 * renewal starts the next session's program before the last one has exited,
 * so the link goes only when the last program on it ends.
 */
const programsOnLink = new Map<string, number>();

function releaseLink(folder: string): void {
  const left = (programsOnLink.get(folder) ?? 1) - 1;
  if (left > 0) {
    programsOnLink.set(folder, left);
    return;
  }
  programsOnLink.delete(folder);
  dropAgyOwnSignInLink(folder);
}

function signedOut(): AntigravityRefusal {
  return new AntigravityRefusal(ANTIGRAVITY_WORDS.signedOut, { class: "signed_out" });
}

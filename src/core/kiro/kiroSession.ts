import { createHash } from "node:crypto";
import * as m from "@shared/i18n/messages.generated";
import type { Reasoning } from "@shared/reasoning";
import { AcpToolServer } from "../antigravity/acpToolServer";
import { hostEnv, withTaskShell } from "../hostEnv";
import type { ServedInstructions, ServedState } from "../orchestrator/seat";
import type {
  ControlProfile,
  ModelSession,
  SessionEvent,
  SessionImage,
  SessionResume,
  SessionSpec,
  ThinkingLevel,
} from "../session/session";
import {
  ACP_AUTH_REQUIRED,
  AcpConnection,
  AcpError,
  type AcpLaunch,
  isRecord,
} from "./acpConnection";
import { KiroRecord } from "./kiroRecord";

export const KIRO_MODEL_PROVIDER = "kiro";
export const KIRO_CONTROL_PROFILE: ControlProfile = {
  steer: "native",
  interruptGranularity: "turn",
  quotaEvents: true,
  backgroundWork: "client",
  failureSignals: "typed",
};

export type KiroLaunch = (env: NodeJS.ProcessEnv, rootDir: string) => AcpLaunch | undefined;
export type KiroSessionDeps = {
  clientVersion: string;
  launch?: KiroLaunch;
  openWaitMs?: number;
  cancelGraceMs?: number;
  now?: () => number;
  onCutOff?: (accountId: string, cutOff: { class: "no_headroom" | "signed_out" }) => void;
};

const ACP_PROTOCOL_VERSION = 1;
const DEFAULT_OPEN_WAIT_MS = 120_000;
const DEFAULT_CANCEL_GRACE_MS = 10_000;

export class KiroSession implements ModelSession {
  private readonly listeners = new Set<(event: SessionEvent) => void>();
  private readonly toolServer: AcpToolServer;
  private record?: KiroRecord;
  private instructions?: ServedInstructions;
  private instructionsHeld = false;
  private reportedLimit?: ReturnType<typeof cutOffOf>;
  private cancelling?: { failure?: string };
  private readonly sessionSpec: SessionSpec;
  private readonly deps: KiroSessionDeps;
  private acp?: AcpConnection;
  private id = "";
  private life: "open" | "disposed" = "open";
  private running = false;
  private output = "";
  private held: string[] = [];
  private readonly done: Promise<void>;
  private finishDone!: () => void;

  private constructor(spec: SessionSpec, deps: KiroSessionDeps) {
    this.sessionSpec = spec;
    this.deps = deps;
    this.toolServer = new AcpToolServer(spec.tools);
    this.instructions = spec.instructions.served;
    this.done = new Promise((resolve) => {
      this.finishDone = resolve;
    });
  }

  static async open(spec: SessionSpec, deps: KiroSessionDeps): Promise<KiroSession> {
    // i18n-exempt: developer-facing factory boundary error.
    if (spec.binding.backend !== "kiro")
      throw new Error(`Kiro cannot open a ${spec.binding.backend} binding.`); // i18n-exempt: developer-facing factory boundary error.
    // i18n-exempt: developer-facing factory boundary error.
    if (spec.machine !== "local")
      throw new Error(`A Kiro session cannot run on machine ${spec.machine}.`); // i18n-exempt: developer-facing factory boundary error.
    const session = new KiroSession(spec, deps);
    try {
      await session.attach();
      return session;
    } catch (error) {
      session.dispose();
      if (error instanceof AcpError && error.code === ACP_AUTH_REQUIRED)
        deps.onCutOff?.(spec.binding.accountId, { class: "signed_out" });
      throw error;
    }
  }

  get backend() {
    return "kiro" as const;
  }
  get controlProfile() {
    return KIRO_CONTROL_PROFILE;
  }
  get sessionId() {
    return this.id;
  }
  resume(): SessionResume | undefined {
    return this.id ? { backend: "kiro", sessionId: this.id } : undefined;
  }
  recordPath(): string | undefined;
  recordPath(options: { refresh?: boolean }): string | undefined;
  recordPath(): string | undefined {
    return this.record?.path;
  }
  modelRef() {
    return this.sessionSpec.model ?? { provider: KIRO_MODEL_PROVIDER, id: "default" };
  }
  modelLabel() {
    return this.modelRef()?.id;
  }
  isStreaming() {
    return this.running;
  }
  subscribe(listener: (event: SessionEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  setThinkingLevel(_level: ThinkingLevel) {}
  reasoning(): Reasoning | undefined {
    return undefined;
  }
  serveInstructions(instructions: ServedInstructions) {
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
  takeUndeliveredSteers() {
    const held = this.held;
    this.held = [];
    return held;
  }

  async prompt(text: string, images?: SessionImage[], order?: string): Promise<void> {
    if (this.life !== "open") throw new Error("Kiro session is closed.");
    if (this.running) throw new Error("Kiro session is busy.");
    this.running = true;
    this.reportedLimit = undefined;
    this.output = "";
    this.emit({ type: "request_started" });
    try {
      if (!this.acp?.alive) {
        try {
          await this.attach();
        } catch (error) {
          await this.acp?.close();
          throw error;
        }
      }
      if (!this.running || this.cancelling) return;
      const answer = await this.sendPrompt(text, images, order);
      if (!this.running) return;
      if (this.reportedLimit) return this.limit(this.reportedLimit);
      if (isRecord(answer)) {
        const cutOff = cutOffOf(answer);
        if (cutOff) return this.limit(cutOff);
        if (answer.stopReason === "cancelled") return this.finishCancellation();
      }
      this.instructionsHeld = true;
    } catch (error) {
      if (this.cancelling) return this.finishCancellation();
      if (this.reportedLimit) return this.limit(this.reportedLimit);
      if (error instanceof AcpError && error.code === ACP_AUTH_REQUIRED) {
        this.limit({ class: "signed_out" });
      } else {
        this.finishTurn(m.kiroRequestFailed());
      }
    } finally {
      this.finishTurn(this.cancelling?.failure, !!this.cancelling);
    }
  }

  async steer(text: string, images?: SessionImage[], order?: string): Promise<void> {
    if (this.life !== "open") throw new Error("Kiro session is closed.");
    if (this.sessionSpec.shape.turns === "one") throw new Error("A one-shot cannot steer.");
    if (!this.running || !this.acp || this.cancelling) {
      this.held.push(text);
      return;
    }
    // A steer acknowledgement must never close the original prompt.
    await this.sendPrompt(text, images, order, true);
  }

  private finishCancellation() {
    this.finishTurn(this.cancelling?.failure, true);
  }

  async abort(failure?: string): Promise<void> {
    if (!this.running || !this.acp || this.cancelling) return;
    const acp = this.acp;
    const cut = { failure };
    this.cancelling = cut;
    acp.notify("session/cancel", { sessionId: this.id });
    const timer = setTimeout(() => {
      if (this.cancelling === cut) void acp.close(500);
    }, this.deps.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS);
    timer.unref();
  }

  async detach(): Promise<void> {
    if (this.running) return;
    const acp = this.acp;
    this.acp = undefined;
    await acp?.close();
  }
  dispose(): void {
    if (this.life === "disposed") return;
    this.life = "disposed";
    // i18n-exempt: developer-facing session failure.
    if (this.running) this.finishTurn("Kiro session closed.", true);
    const acp = this.acp;
    this.acp = undefined;
    void Promise.all([acp?.close(), this.toolServer.stop()]).finally(() => this.finishDone());
  }
  closed() {
    return this.done;
  }

  private async attach(): Promise<void> {
    // i18n-exempt: developer-facing invariant.
    if (this.sessionSpec.binding.backend !== "kiro") throw new Error("Kiro binding required."); // i18n-exempt: developer-facing invariant.
    const env = withTaskShell(hostEnv(), this.sessionSpec.shell);
    const launch = (
      this.deps.launch ??
      ((base, root) => ({
        command: "kiro-cli",
        args: ["acp", "--agent-engine", "v3", "--auth-method", "cli"],
        cwd: this.sessionSpec.cwd,
        env: { ...base, XDG_DATA_HOME: root },
      }))
    )(env, this.sessionSpec.binding.rootDir);
    // i18n-exempt: developer-facing missing-client error.
    if (!launch) throw new Error("Kiro CLI is not installed."); // i18n-exempt: developer-facing missing-client error.
    const acp = new AcpConnection(launch, async (method) => {
      // No client-side consent path exists for Kiro yet. Never grant an unexpected request.
      if (method === "session/request_permission") return { outcome: { outcome: "cancelled" } };
      throw new AcpError(-32601, "Unsupported Kiro request.");
    });
    this.acp = acp;
    const wait = this.deps.openWaitMs ?? DEFAULT_OPEN_WAIT_MS;
    await acp.request(
      "initialize",
      {
        protocolVersion: ACP_PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "infinitary", title: "Infinitary", version: this.deps.clientVersion },
      },
      wait,
    );
    const { cwd, shape, model, tools } = this.sessionSpec;
    const mcpServers = tools.length ? [{ type: "http", ...(await this.toolServer.start()) }] : [];
    const params = { cwd, mcpServers };
    const resume = shape.turns === "rolling" ? shape.record.resume : undefined;
    const previous = this.id || (resume?.backend === "kiro" ? resume.sessionId : "");
    let id = "";
    if (previous) {
      try {
        await acp.request("session/load", { ...params, sessionId: previous }, wait);
        id = previous;
      } catch (error) {
        // A missing conversation may start fresh. Never hide an auth or transport failure.
        if (!(error instanceof AcpError) || error.code === ACP_AUTH_REQUIRED) throw error;
      }
    }
    if (!id) {
      const opened = await acp.request("session/new", params, wait);
      if (!isRecord(opened) || typeof opened.sessionId !== "string" || !opened.sessionId)
        throw new Error("Kiro opened no conversation.");
      id = opened.sessionId;
    }
    if (model) {
      const answer = await acp.request(
        "session/set_config_option",
        {
          sessionId: id,
          configId: "model",
          value: model.id,
        },
        wait,
      );
      if (
        !isRecord(answer) ||
        !Array.isArray(answer.configOptions) ||
        !answer.configOptions.some(
          (item) => isRecord(item) && item.id === "model" && item.currentValue === model.id,
        )
      )
        throw new Error("Kiro did not select the requested model.");
    }
    this.id = id;
    this.instructionsHeld = false;
    if (shape.turns === "rolling") {
      this.record = new KiroRecord(KiroRecord.pathIn(shape.record.dir, id), id, cwd, this.deps.now);
      this.record.stamp(shape.record.stamp);
    }
    // session/load can replay old updates. Only live updates belong in this turn.
    acp.onNotification((method, params) => {
      if (this.acp === acp && this.running) this.onNotification(method, params);
    });
  }

  private sendPrompt(
    text: string,
    images?: SessionImage[],
    order?: string,
    steer = false,
  ): Promise<unknown> {
    if (!this.acp) return Promise.reject(new Error("Kiro ACP is not connected."));
    const lead =
      this.instructionsHeld || steer
        ? ""
        : [this.sessionSpec.instructions.base, this.instructions?.text]
            .filter(Boolean)
            .join("\n\n");
    const prompt = [
      ...(lead ? [{ type: "text", text: lead }] : []),
      { type: "text", text },
      ...(images ?? []).map((image) => ({
        type: "image",
        data: image.data,
        mimeType: image.mimeType,
      })),
    ];
    const entry = this.record?.user(text, images);
    this.emit({
      type: "input_read",
      textSha256: createHash("sha256").update(text).digest("hex"),
      ...(entry ? { entry: `id:${this.id}/${entry}` } : {}),
      ...(order ? { order } : {}),
    });
    return this.acp.request("session/prompt", { sessionId: this.id, prompt });
  }

  private onNotification(method: string, params: unknown): void {
    if (method !== "session/update" || !isRecord(params) || params.sessionId !== this.id) return;
    const update = isRecord(params.update) ? params.update : params;
    const kind = typeof update.sessionUpdate === "string" ? update.sessionUpdate : "";
    const text =
      isRecord(update.content) && typeof update.content.text === "string"
        ? update.content.text
        : typeof update.delta === "string"
          ? update.delta
          : typeof update.text === "string"
            ? update.text
            : "";
    if (kind === "agent_thought_chunk" && text) {
      this.record?.thinking(text);
      this.emit({ type: "thinking_delta", taskId: this.sessionSpec.owner, text });
    }
    if (kind === "agent_message_chunk" && text) {
      this.output += text;
      this.record?.text(text);
      this.emit({ type: "assistant_delta", taskId: this.sessionSpec.owner, text });
    }
    this.reportedLimit ??= cutOffOf(update);
  }

  private limit(cutOff: NonNullable<ReturnType<typeof cutOffOf>>) {
    if (!this.running) return;
    const binding = this.sessionSpec.binding;
    if (binding.backend === "kiro") this.deps.onCutOff?.(binding.accountId, cutOff);
    this.finishTurn(
      cutOff.class === "signed_out"
        ? m.settingsSubscriptionsSignedOutHoldText()
        : m.kiroUsageLimit(),
      false,
      cutOff,
    );
  }

  private finishTurn(error?: string, aborted = false, cutOff?: ReturnType<typeof cutOffOf>): void {
    if (!this.running) return;
    this.running = false;
    this.cancelling = undefined;
    this.record?.end(error ? "error" : aborted ? "aborted" : "stop", this.modelRef(), error);
    if (error)
      this.emit({
        type: "turn_failed",
        taskId: this.sessionSpec.owner,
        error,
        ...(cutOff ? { cutOff } : {}),
      });
    this.emit({ type: "turn_end", taskId: this.sessionSpec.owner });
    this.emit({
      type: "turn_closed",
      ...(error || aborted ? {} : this.output ? { text: this.output } : {}),
    });
  }
  private emit(event: SessionEvent) {
    for (const listener of this.listeners) listener(event);
  }
}

function cutOffOf(
  update: Record<string, unknown>,
): { class: "no_headroom" | "signed_out" } | undefined {
  const value = update.cutOff ?? update.cutoff;
  if (isRecord(value) && (value.class === "no_headroom" || value.class === "signed_out"))
    return { class: value.class };
  if (update.stopReason === "usage_limit" || update.reason === "quota_exhausted")
    return { class: "no_headroom" };
  if (update.stopReason === "auth_required") return { class: "signed_out" };
  return undefined;
}

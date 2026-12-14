import { randomUUID } from "node:crypto";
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
import { AcpConnection, type AcpLaunch, isRecord } from "./acpConnection";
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
  private readonly record?: KiroRecord;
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
    if (spec.shape.turns === "rolling") {
      const resume = spec.shape.record.resume;
      const sessionId = resume?.backend === "kiro" ? resume.sessionId : randomUUID();
      this.record = new KiroRecord(
        KiroRecord.pathIn(spec.shape.record.dir, sessionId),
        sessionId,
        spec.cwd,
        deps.now,
      );
    }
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
  serveInstructions(_instructions: ServedInstructions) {}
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

  prompt(text: string, images?: SessionImage[], order?: string): Promise<void> {
    if (this.life !== "open") return Promise.reject(new Error("Kiro session is closed."));
    if (this.running) return Promise.reject(new Error("Kiro session is busy."));
    this.running = true;
    this.output = "";
    this.emit({ type: "request_started" });
    this.emit({ type: "input_read", textSha256: text, ...(order ? { order } : {}) });
    return this.sendPrompt(text, images).finally(() => {
      if (this.running) this.finishTurn();
    });
  }

  steer(text: string, images?: SessionImage[]): Promise<void> {
    if (this.life !== "open") return Promise.reject(new Error("Kiro session is closed."));
    if (!this.running || !this.acp) {
      this.held.push(text);
      return Promise.resolve();
    }
    return this.sendPrompt(text, images);
  }

  async abort(failure?: string): Promise<void> {
    if (!this.running || !this.acp) return;
    this.acp.notify("session/cancel", { sessionId: this.id });
    await new Promise((resolve) =>
      setTimeout(resolve, this.deps.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS),
    );
    // i18n-exempt: developer-facing session failure.
    if (this.running) this.finishTurn(failure ?? "Kiro session aborted.", true);
  }

  async detach(): Promise<void> {
    if (this.running) await this.abort();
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
        args: ["acp"],
        cwd: this.sessionSpec.cwd,
        env: { ...base, XDG_DATA_HOME: root },
      }))
    )(env, this.sessionSpec.binding.rootDir);
    // i18n-exempt: developer-facing missing-client error.
    if (!launch) throw new Error("Kiro CLI is not installed."); // i18n-exempt: developer-facing missing-client error.
    this.acp = new AcpConnection(launch, async () => null);
    this.acp.onNotification((method, params) => this.onNotification(method, params));
    this.acp.onExit(() => {
      // i18n-exempt: developer-facing session failure.
      if (this.running) this.finishTurn("Kiro ACP stopped.", true);
    });
    await this.acp.request(
      "initialize",
      {
        protocolVersion: ACP_PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "infinitary", title: "Infinitary", version: this.deps.clientVersion },
      },
      this.deps.openWaitMs ?? DEFAULT_OPEN_WAIT_MS,
    );
    await this.toolServer.start();
    const resume =
      this.sessionSpec.shape.turns === "rolling" ? this.sessionSpec.shape.record.resume : undefined;
    let opened: unknown;
    if (resume?.backend === "kiro") {
      try {
        opened = await this.acp.request("session/resume", {
          sessionId: resume.sessionId,
          cwd: this.sessionSpec.cwd,
        });
      } catch {
        // A vendor root may retain no resumable conversation after a sweep; the
        // shared seam promises a fresh conversation rather than a permanent attach failure.
        opened = await this.acp.request("session/new", { cwd: this.sessionSpec.cwd });
      }
    } else {
      opened = await this.acp.request("session/new", { cwd: this.sessionSpec.cwd });
    }
    this.id =
      isRecord(opened) && typeof opened.sessionId === "string"
        ? opened.sessionId
        : resume?.backend === "kiro"
          ? resume.sessionId
          : "";
    // i18n-exempt: developer-facing protocol error.
    if (!this.id) throw new Error("Kiro opened no conversation."); // i18n-exempt: developer-facing protocol error.
    this.record?.stamp(
      this.sessionSpec.shape.turns === "rolling" ? this.sessionSpec.shape.record.stamp : undefined,
    );
  }

  private sendPrompt(text: string, images?: SessionImage[]): Promise<void> {
    if (!this.acp) return Promise.reject(new Error("Kiro ACP is not connected."));
    const prompt = [
      { type: "text", text },
      ...(images ?? []).map((image) => ({
        type: "image",
        data: image.data,
        mimeType: image.mimeType,
      })),
    ];
    return this.acp.request("session/prompt", { sessionId: this.id, prompt }).then(() => {
      if (this.running) this.finishTurn();
    });
  }

  private onNotification(method: string, params: unknown): void {
    if (method !== "session/update" || !isRecord(params) || params.sessionId !== this.id) return;
    const update = isRecord(params.update) ? params.update : params;
    const kind = typeof update.sessionUpdate === "string" ? update.sessionUpdate : "";
    const text =
      typeof update.delta === "string"
        ? update.delta
        : typeof update.text === "string"
          ? update.text
          : "";
    if (kind.includes("thought") && text)
      this.emit({ type: "thinking_delta", taskId: this.sessionSpec.owner, text });
    if (kind.includes("message") && text) {
      this.output += text;
      this.emit({ type: "assistant_delta", taskId: this.sessionSpec.owner, text });
    }
    const cutOff = cutOffOf(update);
    if (cutOff) {
      this.emit({
        type: "turn_failed",
        taskId: this.sessionSpec.owner,
        // i18n-exempt: developer-facing typed cut-off record.
        error: "Kiro reached its typed limit.",
        cutOff,
      });
      this.deps.onCutOff?.(
        this.sessionSpec.binding.backend === "kiro" ? this.sessionSpec.binding.accountId : "",
        cutOff,
      );
      // i18n-exempt: developer-facing typed cut-off record.
      this.finishTurn("Kiro reached its typed limit.", true);
      return;
    }
    if (kind === "turn_end" || kind === "turn_complete" || kind === "session_end")
      this.finishTurn();
  }

  private finishTurn(error?: string, aborted = false): void {
    if (!this.running) return;
    this.running = false;
    if (error) this.emit({ type: "turn_failed", taskId: this.sessionSpec.owner, error });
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

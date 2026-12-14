import { isAbsolute, relative, resolve } from "node:path";
import type { ShellAuditBody } from "@shared/auditEvents";

type Open = {
  command: string;
  description?: string;
  folder: string;
  at: number;
  answer?: { exitCode: number | null } | { jobId: string };
  /** A job's end heard before its call's own answer reached the agent. */
  jobEnd?: { exitCode: number | null; durationMs: number };
};

/**
 * The shell commands one session's agent asked for, read from its harness's
 * own view of each call (docs/audit-stream.md, "Shell commands"), for the
 * audit stream alone. They reach only in-process listeners (`listen`),
 * never the session's broadcast events, so no window or phone gets the text.
 *
 * Each call a harness starts is reported once (`shell.command`), when its
 * answer reaches the agent or, for one still open, when the session closes;
 * a call that became a background job reports that job's exit once more
 * (`shell.job_end`), after its command. A call id heard twice, as a program
 * may ask leave for a call it then reports, is one call.
 */
export class ShellCalls {
  private readonly listeners = new Set<(body: ShellAuditBody) => void>();
  private readonly open = new Map<string, Open>();
  /** Each call id already started, so a repeat of it is no new command. */
  private readonly seen = new Set<string>();
  /** The job each reported call became, until that job's end is reported. */
  private readonly jobs = new Map<string, string>();
  private closed = false;

  constructor(
    private readonly options: {
      /** The session's working copy, which each folder is named relative to. */
      workingCopy: string;
      now?: () => number;
    },
  ) {}

  /**
   * Hears every command from now on. Kept past the session's close, since a
   * background job may end after it.
   */
  listen(listener: (body: ShellAuditBody) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A command the agent asked for, as its harness read the call. */
  started(callId: string, call: { command: string; description?: string; cwd?: string }): void {
    if (this.closed || this.seen.has(callId)) return;
    this.seen.add(callId);
    this.open.set(callId, {
      command: call.command,
      ...(call.description ? { description: call.description } : {}),
      folder: this.folderOf(call.cwd),
      at: this.now(),
    });
  }

  /** What the shell answered the call: its exit code, or the background job it became. */
  answered(callId: string, answer: { exitCode: number | null } | { jobId: string }): void {
    const call = this.open.get(callId);
    if (call) call.answer = answer;
  }

  /** The call's answer reached the agent: it is reported now, once. */
  ended(callId: string, failed: boolean): void {
    const call = this.open.get(callId);
    if (!call) return;
    this.open.delete(callId);
    this.report(callId, call, { failed, durationMs: Math.max(0, this.now() - call.at) });
  }

  /** The background job a call became exited, with its code and how long it ran. */
  jobEnded(callId: string, end: { jobId: string; exitCode: number | null; durationMs: number }) {
    const open = this.open.get(callId);
    if (open) {
      if (open.answer && "jobId" in open.answer && open.answer.jobId === end.jobId)
        open.jobEnd = { exitCode: end.exitCode, durationMs: end.durationMs };
      return;
    }
    if (this.jobs.get(callId) !== end.jobId) return;
    this.jobs.delete(callId);
    this.emit({
      name: "shell.job_end",
      callId,
      jobId: end.jobId,
      exitCode: end.exitCode,
      durationMs: Math.max(0, Math.round(end.durationMs)),
    });
  }

  /**
   * The session closed: each call still open is reported as asked, with no
   * answer. A job already reported may still end and say so.
   */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const [callId, call] of [...this.open]) {
      this.open.delete(callId);
      this.report(callId, call, undefined);
    }
  }

  private report(
    callId: string,
    call: Open,
    end: { failed: boolean; durationMs: number } | undefined,
  ): void {
    const answer = call.answer;
    const jobId = answer && "jobId" in answer ? answer.jobId : undefined;
    const exitCode = answer && "exitCode" in answer ? answer.exitCode : undefined;
    this.emit({
      name: "shell.command",
      callId,
      command: call.command,
      ...(call.description ? { description: call.description } : {}),
      folder: call.folder,
      // A command that exited non-zero failed, whatever its tool's answer said.
      success: end !== undefined && !end.failed && (exitCode === undefined || exitCode === 0),
      ...(exitCode !== undefined ? { exitCode } : {}),
      ...(end ? { durationMs: Math.round(end.durationMs) } : {}),
      ...(jobId ? { jobId } : {}),
    });
    if (!jobId) return;
    if (call.jobEnd) {
      this.emit({
        name: "shell.job_end",
        callId,
        jobId,
        exitCode: call.jobEnd.exitCode,
        durationMs: Math.max(0, Math.round(call.jobEnd.durationMs)),
      });
      return;
    }
    this.jobs.set(callId, jobId);
  }

  /** The call's folder relative to the working copy, `.` for the copy itself or none named. */
  private folderOf(cwd: string | undefined): string {
    if (!cwd) return ".";
    const root = this.options.workingCopy;
    const path = relative(root, isAbsolute(cwd) ? cwd : resolve(root, cwd));
    return path === "" ? "." : path;
  }

  private emit(body: ShellAuditBody): void {
    for (const listener of this.listeners) {
      try {
        listener(body);
      } catch {
        // An audit listener's fault never reaches the agent's tool call.
      }
    }
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }
}

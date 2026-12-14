import type { AuditEvent } from "@shared/auditEvents";
import { cutText } from "@shared/textCut";
import { redactDeep, redactObserveText } from "../observe/redact";
import type { OrgComputer } from "./orgTelemetryFormats";
import { type OtlpBodies, otlpAttributes, otlpNanos, otlpResource } from "./usageReportFormats";

const SCOPE = { name: "infinitary.audit", version: "1" };

/** OTLP's severity number for INFO. */
const SEVERITY_INFO = 9;

/** One integration call's input bound as JSON, as the usage report cuts a call's arguments. */
export const AUDIT_INPUT_MAX = 2_000;

/** One event and the computer it happened on. */
export type AuditRecord = { event: AuditEvent; computer: OrgComputer };

/**
 * The audit events as log records in Claude Code's event shape (a body
 * naming the event, `event.name` and `event.timestamp`), as the
 * organization's errors go, so a collector forwards them to a SIEM by event
 * name (docs/audit-stream.md). `content` is the managed setup's tool-details
 * switch: with it on, a whole address, a downloaded file's name and an
 * integration call's input go, keys hidden; with it off, only sites and names.
 */
export function orgAuditBodies(
  records: readonly AuditRecord[],
  options: {
    resource: Record<string, string>;
    person: Record<string, string>;
    content: boolean;
  },
): OtlpBodies {
  if (records.length === 0) return {};
  const logRecords = records.map(({ event, computer }) => ({
    timeUnixNano: otlpNanos(event.at),
    observedTimeUnixNano: otlpNanos(event.at),
    severityNumber: SEVERITY_INFO,
    severityText: "INFO",
    body: { stringValue: bodyName(event) },
    attributes: otlpAttributes({
      ...options.person,
      "event.name": eventName(event),
      "event.timestamp": new Date(event.at).toISOString(),
      "infinitary.audit.id": event.id,
      "infinitary.computer": computer.kind,
      "host.name": computer.name || undefined,
      "user.name": computer.account || undefined,
      "infinitary.role": event.role,
      "infinitary.task.id": event.task.id,
      "infinitary.task.key": event.task.key,
      "infinitary.harness": event.harness,
      ...eventAttributes(event, options.content),
    }),
  }));
  return {
    logs: {
      resourceLogs: [
        {
          resource: otlpResource(options.resource),
          scopeLogs: [{ scope: SCOPE, logRecords }],
        },
      ],
    },
  };
}

/**
 * A shell command goes under Claude Code's own name for a tool's result, as
 * Claude's client sends each of its own commands, so one SIEM rule covers
 * every harness; every other event under Infinitary's.
 */
function bodyName(event: AuditEvent): string {
  return event.name === "shell.command" ? "claude_code.tool_result" : `infinitary.${event.name}`;
}

function eventName(event: AuditEvent): string {
  return event.name === "shell.command" ? "tool_result" : event.name;
}

function eventAttributes(
  event: AuditEvent,
  content: boolean,
): Record<string, string | number | undefined> {
  switch (event.name) {
    case "browser.page":
      return {
        "url.domain": auditSite(event.url),
        ...(content ? { "url.full": auditAddress(event.url) } : {}),
        "browser.outcome": event.outcome,
        "browser.refusal": event.refusal,
      };
    case "browser.download":
      return {
        "url.domain": auditSite(event.url),
        ...(content
          ? { "url.full": auditAddress(event.url), "file.name": redactObserveText(event.file) }
          : {}),
        "download.phase": event.phase,
        "file.size": event.bytes,
        "file.hash.sha256": event.sha256,
        "download.outcome": event.outcome,
      };
    case "integration.call":
      return {
        "integration.kind": event.kind,
        "integration.connection": event.connection,
        "integration.action": event.action,
        "integration.effect": event.effect,
        "integration.caller": event.caller,
        "integration.approval": event.approval,
        "integration.outcome": event.outcome,
        ...(content ? { "integration.input": auditInput(event.input) } : {}),
      };
    case "shell.command":
      return {
        // Claude's client's own fields, each a string as it sends them.
        // i18n-exempt: the tool's name in Claude's client's record, never shown to a person
        tool_name: "Bash",
        tool_use_id: event.callId,
        success: event.success ? "true" : "false",
        duration_ms: event.durationMs === undefined ? undefined : String(event.durationMs),
        ...shellParameters(event, content),
        "infinitary.shell.exit_code": exitCodeOf(event.exitCode),
        "infinitary.shell.job_id": event.jobId,
      };
    case "shell.job_end":
      return {
        tool_use_id: event.callId,
        "infinitary.shell.job_id": event.jobId,
        "infinitary.shell.exit_code": exitCodeOf(event.exitCode),
        success: event.exitCode === 0 ? "true" : "false",
        duration_ms: String(event.durationMs),
      };
  }
}

/** A command's longest text that leaves, as an integration call's input is cut. */
export const AUDIT_COMMAND_LEAVES_MAX = 2_000;

/**
 * A command in the fields Claude's client names: `tool_parameters`, whose
 * `bash_command` is the program and `full_command` the whole command, and
 * `tool_input`, the call's input. With the switch off only the program
 * goes, as Claude's client then sends no parameters at all.
 */
function shellParameters(
  event: Extract<AuditEvent, { name: "shell.command" }>,
  content: boolean,
): Record<string, string> {
  const program = auditProgram(event.command);
  if (!content) return { tool_parameters: JSON.stringify({ bash_command: program }) };
  const command = auditCommand(event.command);
  const description = event.description
    ? cutText(redactObserveText(event.description), AUDIT_COMMAND_LEAVES_MAX)
    : undefined;
  return {
    tool_parameters: JSON.stringify({
      bash_command: program,
      full_command: command,
      ...(description ? { description } : {}),
    }),
    tool_input: JSON.stringify({ command, ...(description ? { description } : {}) }),
    "infinitary.shell.folder": redactObserveText(event.folder),
  };
}

/** A signal's end has no code, so none goes; the record's `success` is false. */
function exitCodeOf(code: number | null | undefined): number | undefined {
  return code ?? undefined;
}

/** A whole command with the keys the observer's redaction recognizes hidden, then cut. */
export function auditCommand(command: string): string {
  return cutText(redactObserveText(command), AUDIT_COMMAND_LEAVES_MAX);
}

/**
 * The program a command runs: its first word after any `NAME=value`
 * settings, without its folder, as Claude's client names `bash_command`;
 * empty for a command that starts with none.
 */
export function auditProgram(command: string): string {
  for (const word of command.trim().split(/\s+/)) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) continue;
    const bare = word.replace(/^["']+|["']+$/g, "");
    return cutText(bare.slice(bare.lastIndexOf("/") + 1), 256);
  }
  return "";
}

/**
 * The site an address is on: a web address's host, or the scheme of one
 * only another app opens (`zoommtg:`), never its path or query.
 */
export function auditSite(address: string): string {
  const url = URL.parse(address);
  if (!url) return "";
  return /^(https?|wss?):$/.test(url.protocol) ? url.hostname : url.protocol;
}

/**
 * A whole address with its sign-in part dropped and the keys the observer's
 * redaction recognizes hidden, such as a query's `access_token=`.
 */
export function auditAddress(address: string): string {
  const url = URL.parse(address);
  if (url && (url.username || url.password)) {
    url.username = "";
    url.password = "";
    return redactObserveText(url.href);
  }
  return redactObserveText(address);
}

/** A call's input as JSON, keys hidden before the cut at `AUDIT_INPUT_MAX` characters. */
export function auditInput(input: unknown): string {
  const json = JSON.stringify(redactDeep(input ?? {})) ?? "{}";
  return cutText(json, AUDIT_INPUT_MAX);
}

import { z } from "zod";

/** The longest address an event keeps. */
export const AUDIT_URL_MAX = 8_192;
/** The longest file name an event keeps. */
export const AUDIT_FILE_MAX = 1_024;
/**
 * The longest command an event keeps. The sender cuts what leaves shorter,
 * after hiding keys, so a key that straddles this bound never leaves.
 */
export const AUDIT_COMMAND_MAX = 8_192;

/**
 * One audit event as the computer it happened on heard it
 * (docs/audit-stream.md): a top-level page the crew's browser opened or was
 * refused, a download's start or end, or an integration call. It holds the
 * whole address and input; the sender decides what of them leaves, by the
 * managed setup's tool-details switch, so a work computer can cross the
 * same event to the home, whose own setup decides there. A shell command is
 * one the agent asked for, read from its harness's own view of the call.
 */
const auditBaseSchema = z.object({
  /** A new id per event, the same on every collector it reaches, so a collector can drop a repeat. */
  id: z.string().min(1).max(64),
  at: z.number().int().nonnegative(),
  /** The task's id, and its key where the sending computer has it (docs/audit-stream.md). */
  task: z.object({ id: z.string().min(1).max(256), key: z.string().min(1).max(64).optional() }),
  role: z.enum(["firstmate", "crewmate", "other"]),
  /** The session's harness (`SessionFactory.backend`) where the sender knows it. */
  harness: z.enum(["pi", "claude", "antigravity", "kiro"]).optional(),
});

/** What the place an event is heard at knows of it; the sender adds the rest. */
export const auditBodySchema = z.discriminatedUnion("name", [
  z.object({
    name: z.literal("browser.page"),
    url: z.string().max(AUDIT_URL_MAX),
    outcome: z.enum(["opened", "refused"]),
    /** Why the browser refused it, as the policy names it (`RequestDecision.kind`). */
    refusal: z.string().max(64).optional(),
  }),
  z.object({
    name: z.literal("browser.download"),
    phase: z.enum(["start", "end"]),
    url: z.string().max(AUDIT_URL_MAX),
    file: z.string().max(AUDIT_FILE_MAX),
    bytes: z.number().int().nonnegative(),
    /** The saved file's digest, at the end of one that completed. */
    sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    /** How it ended; `not-saved` where the evidence folder could not take it. */
    outcome: z.enum(["completed", "cancelled", "interrupted", "not-saved"]).optional(),
  }),
  z.object({
    name: z.literal("integration.call"),
    /** The integration's kind (`IntegrationBinding.kind`), such as `github` or `mcp`. */
    kind: z.string().max(128),
    connection: z.string().max(256),
    action: z.string().max(256),
    effect: z.string().max(32),
    caller: z.enum(["firstmate", "task", "panel"]),
    /** What let it run, or `none` where nothing did. */
    approval: z.enum([
      "always",
      "place-asks",
      "place",
      "task",
      "job",
      "reader",
      "captain-once",
      "captain-task",
      "captain-always",
      "none",
    ]),
    outcome: z.enum(["ran", "refused", "unknown", "asked"]),
    input: z.unknown(),
  }),
  z.object({
    name: z.literal("shell.command"),
    /** The harness's id for the call, as Claude's client sends `tool_use_id`. */
    callId: z.string().min(1).max(256),
    command: z.string().max(AUDIT_COMMAND_MAX),
    /** The line the agent gave for what it does, where its tool takes one. */
    description: z.string().max(AUDIT_FILE_MAX).optional(),
    /** Where it ran, relative to the session's working copy (`.` for the copy itself). */
    folder: z.string().max(AUDIT_FILE_MAX),
    /** Whether the call answered without failing; a background job's start succeeds. */
    success: z.boolean(),
    /** The shell's exit code, where the call waited for it; null when a signal ended it. */
    exitCode: z.number().int().nullable().optional(),
    /** From the call's start to its answer, where both were heard. */
    durationMs: z.number().int().nonnegative().optional(),
    /** The background job the command became (`JobManager`). */
    jobId: z.string().min(1).max(64).optional(),
  }),
  z.object({
    name: z.literal("shell.job_end"),
    callId: z.string().min(1).max(256),
    jobId: z.string().min(1).max(64),
    exitCode: z.number().int().nullable(),
    /** From the command's start to the job's exit. */
    durationMs: z.number().int().nonnegative(),
  }),
]);
export type AuditBody = z.infer<typeof auditBodySchema>;
/** What a session hears of its own shell commands, in-process only. */
export type ShellAuditBody = Extract<AuditBody, { name: "shell.command" | "shell.job_end" }>;

export const auditEventSchema = z.intersection(auditBaseSchema, auditBodySchema);
export type AuditEvent = z.infer<typeof auditBaseSchema> & AuditBody;

/** Which computer an event happened on, as a crossed event names it. */
export const auditComputerSchema = z.object({
  name: z.string().max(256),
  account: z.string().max(256),
});

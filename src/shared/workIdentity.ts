import { z } from "zod";

/** Task identifiers accepted by a computer that runs work. */
export const placedTaskIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
/** The computer's own id for one callback, the same each time it asks again. */
export const workCallIdSchema = z.string().min(1).max(128);

/** A work request's arguments: the task it asks for, its call's id and its own fields. */
export function asked<T extends z.ZodRawShape>(shape: T) {
  return z.tuple([z.object({ task: placedTaskIdSchema, callId: workCallIdSchema, ...shape })]);
}
export const commitSchema = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);
/** An exact commit of another task on this computer, never that task's uncommitted files. */
export const workingCopyBaseSchema = z.object({
  task: placedTaskIdSchema,
  headSha: commitSchema,
  /** The last base assigned to this copy; refuse to replace any other commits. */
  previousHead: commitSchema.optional(),
});
export type WorkingCopyBase = z.infer<typeof workingCopyBaseSchema>;

/**
 * An order's id, taken from what the home saved before it asked: the inbox
 * rows a prompt or steer delivers, the task event that asked to stop.
 */
export const workOrderIdSchema = z.string().min(1).max(4096);

/**
 * The most bytes one answer or order carries of a file that crosses in
 * pieces: a conversation's record (`inf:session:copy`), a git bundle
 * (`inf:working-copy:read`), a downloaded artifact (`inf:working-copy:artifact`).
 */
export const PLACED_COPY_CHUNK_BYTES = 4 * 1024 * 1024;

/** One order's id and task, then its own fields: every order that acts carries both. */
export function ordered<T extends z.ZodRawShape>(shape: T) {
  return z.tuple([z.object({ orderId: workOrderIdSchema, task: placedTaskIdSchema, ...shape })]);
}

/** What an order that only does something answers. */
export const doneSchema = z.object({ ok: z.literal(true) });

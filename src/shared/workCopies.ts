import { z } from "zod";
import { commitSchema } from "./workIdentity";

/** The commit a task's working copy started from, and whether it was fetched first. */
export const dispatchBaseSchema = z.object({
  sha: z.string(),
  ref: z.string(),
  fetch: z.enum(["fetched", "failed", "none"]),
  fetchError: z.string().optional(),
});

/** What a task's work saved as one commit on its kept ref before its working copy goes. */
export const keptWorkSchema = z.object({
  ref: z.string().min(1).max(256),
  sha: commitSchema,
  dirty: z.boolean(),
  unlandedCommits: z.number().int().nonnegative(),
});

/** A git bundle waiting there to be read home (`inf:working-copy:read`). */
export const bundleSchema = z.object({
  size: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

/** Which of a task's refs a bundle carries: its branch, or the commit its work was kept in. */
export const bundledRefSchema = z.enum(["branch", "kept"]);
export type BundledRef = z.infer<typeof bundledRefSchema>;

/** What `read` reads: a bundle, or the pack of a task that moves. */
export const readableRefSchema = z.enum(["branch", "kept", "move"]);
export type ReadableRef = z.infer<typeof readableRefSchema>;

/** How many former names of a checked-out branch one reading carries. */
export const RENAMED_FROM_LIMIT = 32;

/**
 * What a working copy has checked out: its branch, null when its checkout is
 * detached, and the commit it points at (INF-2490). `dirty` says whether work
 * is left to commit at that checkout, untracked files included whatever the
 * repository's settings, read in the same answer as the branch and the
 * commit; absent from a computer that reads them apart
 * (`checkout-left-to-commit.md`). `renamedFrom` names the branch's former
 * names, oldest first, as its own log records each rename; absent where it
 * has none, and from a computer that does not read them
 * (`checkout-renamed-from.md`, INF-7081).
 */
export const checkedOutSchema = z.object({
  branch: z.string().min(1).max(255).nullable(),
  head: commitSchema,
  dirty: z.boolean().optional(),
  renamedFrom: z.array(z.string().min(1).max(255)).max(RENAMED_FROM_LIMIT).optional(),
});

export type CheckedOut = z.infer<typeof checkedOutSchema>;

/** How many of a working copy's unpushed commits one reading names by id. */
export const UNPUSHED_LIMIT = 50;

/**
 * The commits a working copy's checkout holds past the version the home
 * says was pushed (INF-7438, INF-8206): `head` is the checked-out tip,
 * `commits` the newest of the commits it is ahead by, at most
 * `UNPUSHED_LIMIT` (`working-copy-unpushed.md`).
 */
export const unpushedSchema = z.object({
  head: commitSchema,
  commits: z.array(commitSchema).min(1).max(UNPUSHED_LIMIT),
});

export type Unpushed = z.infer<typeof unpushedSchema>;

/** The most commits and paths a since-read names; the counts say how many there were. */
export const SINCE_READ_COMMITS = 50;
export const SINCE_READ_PATHS = 300;

/**
 * The commits and paths between the version a reviewer conversation last
 * read and the head it is assigned now (`review-since-read.md`): newest
 * commit first, each with its subject. A `from` the head does not build on,
 * such as after a rebase, names neither.
 */
export const sinceReadSchema = z.object({
  from: commitSchema,
  ancestor: z.boolean(),
  commits: z
    .array(z.object({ sha: commitSchema, subject: z.string().max(300) }))
    .max(SINCE_READ_COMMITS),
  commitCount: z.number().int().nonnegative(),
  paths: z.array(z.string()).max(SINCE_READ_PATHS),
  pathCount: z.number().int().nonnegative(),
});
export type SinceRead = z.infer<typeof sinceReadSchema>;

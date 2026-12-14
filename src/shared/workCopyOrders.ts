import { z } from "zod";
import {
  PROJECT_FILE_CHANGES_KEPT,
  PROJECT_FILE_SETTING_KEYS,
  projectFileChangeSchema,
  projectSettingChangeSchema,
} from "./projectFiles";
import {
  bundledRefSchema,
  bundleSchema,
  checkedOutSchema,
  dispatchBaseSchema,
  keptWorkSchema,
  readableRefSchema,
  sinceReadSchema,
  unpushedSchema,
} from "./workCopies";
import {
  commitSchema,
  doneSchema,
  ordered,
  placedTaskIdSchema,
  workingCopyBaseSchema,
} from "./workIdentity";

/**
 * The most kept files one `inf:working-copy:check-files` order names; the
 * home sends a read's files past it in the next order.
 */
export const CHECKED_FILES_MAX_PER_ORDER = 64;

/** A task's branch name, as git would take it; git itself refuses the rest when it makes the branch. */
const taskBranchSchema = z.string().min(1).max(255);

/** A file the home sent as a source file (`inf:session:source-file`), by its name there. */
const sourceFileSchema = z.object({
  name: z
    .string()
    .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/)
    .max(200),
  size: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

/**
 * The working-copy orders a home asks a computer that runs work, spread
 * into `workOrders` (`work.ts`).
 */
export const workingCopyOrders = {
  /**
   * Makes the task's working copy there: the project cloned there once,
   * then a working copy on the task's branch from where the project lives,
   * or one of a warm working copy that came back. One already there
   * answers where it is. With no project, it is one of the computer's own
   * local workspace, as a task with no project is here.
   */
  "inf:working-copy:prepare": {
    effect: "change",
    request: ordered({
      project: z
        .object({
          origin: z.string().min(1).max(4096),
          pushOrigin: z.string().min(1).max(4096).optional(),
        })
        .optional(),
      /** Use another task's local repository at this commit, without cloning or fetching. */
      base: workingCopyBaseSchema.optional(),
      /**
       * With no project: the commit of the home's default workspace the
       * working copy starts from, sent first (`inf:working-copy:seed`).
       */
      seed: commitSchema.optional(),
      /**
       * The task's branch as the home names it (docs/architecture.md, "A task's branch");
       * `fm/task-<task>` without one. The answer's `branch` is the one made.
       */
      branch: taskBranchSchema.optional(),
      /**
       * The branch new work starts from, when the project names one
       * (`working-branch-prepare.md`). An older computer never receives it.
       */
      workingBranch: z.string().min(1).max(250).optional(),
    }),
    response: z.union([
      z.object({ refused: z.literal("preparation-unknown") }),
      z.object({ refused: z.literal("preparation-failed"), message: z.string().max(2000) }),
      z.object({
        dir: z.string(),
        branch: z.string(),
        /** Acknowledges an exact base; the home refuses an older computer that ignores it. */
        headSha: commitSchema.optional(),
        cloned: z.boolean(),
        /** It cloned it with this computer's own sign-in where the project lives. */
        signedIn: z.boolean().optional(),
        /** How it got the working copy, absent when it was already there. */
        acquired: z
          .object({
            source: z.enum(["pool", "new"]),
            base: dispatchBaseSchema,
            ms: z.number().nonnegative(),
          })
          .optional(),
      }),
      /**
       * The host where the project lives refused the clone for want of this
       * computer's own sign-in (`forgeAuthRequired`): a typed refusal, so
       * the home holds the task for that sign-in and starts it by itself
       * once this computer reports one (docs/forge.md, "A computer's own
       * sign-in"). Nothing was made here for the task.
       */
      z.object({
        refused: z.literal("forge-sign-in"),
        host: z.string().min(1).max(253),
        /** The person's word for the host ("GitHub"). */
        name: z.string().min(1).max(64),
      }),
    ]),
  },
  /**
   * Sends the home's default workspace to a task with no project, so its
   * working copy there starts from the commit the home has and its work
   * merges back into it. The first ask names the commit alone: `have` when
   * this computer holds it, else `need` with the commits it holds that the
   * bundle may leave out. The bundle then crosses in pieces the way an
   * artifact does; `ready` once every byte is there and the commit is.
   */
  "inf:working-copy:seed": {
    effect: "change",
    request: z.tuple([
      z.object({
        task: placedTaskIdSchema,
        sha: commitSchema,
        piece: z
          .object({
            size: z.number().int().positive(),
            sha256: z.string().regex(/^[0-9a-f]{64}$/),
            offset: z.number().int().nonnegative(),
            data: z.string(),
          })
          .optional(),
      }),
    ]),
    response: z.object({
      outcome: z.enum(["have", "need", "partial", "ready"]),
      /** With `need`: commits this computer already holds. */
      have: z.array(commitSchema).max(64).optional(),
    }),
  },
  /** Installs the working copy's dependencies there, as a new one's are here. */
  "inf:working-copy:install": {
    effect: "change",
    request: ordered({}),
    response: z.union([
      z.object({ outcome: z.literal("skipped") }),
      z.object({ outcome: z.enum(["offline", "online"]), ms: z.number().nonnegative() }),
      z.object({ outcome: z.literal("failed"), ms: z.number().nonnegative(), error: z.string() }),
    ]),
  },
  /** Reads a task's committed revision and complete changed-file list on this computer. */
  "inf:working-copy:revision": {
    effect: "read",
    request: z.tuple([
      z.object({
        task: placedTaskIdSchema,
        headSha: commitSchema.optional(),
        /** The approved version a part started on (`built_on`), read from while the head builds on it. */
        builtOn: commitSchema.optional(),
        /** Recorded batch commits to consider as the starting point for the line count and the change reading. */
        batchBases: z.array(commitSchema).optional(),
        /**
         * The reading is compared with another: bring the default branch up
         * to date first when it may be stale. Absent, read as last fetched.
         */
        freshReading: z.boolean().optional(),
        /**
         * The project's working branch, which the review measures from in
         * place of the default branch (`working-branch-prepare.md`). An
         * older computer never receives it.
         */
        workingBranch: z.string().min(1).max(250).optional(),
        /**
         * The version a reviewer conversation last read: the answer names the
         * commits and paths since it (`review-since-read.md`). An older
         * computer never receives it.
         */
        since: commitSchema.optional(),
      }),
    ]),
    response: z.object({
      headSha: commitSchema,
      /** The approved version the changed files were read from; absent when read from the default branch. */
      builtOn: commitSchema.optional(),
      /**
       * The branch read in place of the default branch the clone's `origin`
       * names, as a full ref: the project's working branch when the order
       * named one, or for a task that followed its project to a new address,
       * that address's default branch. Absent when read from `origin`'s
       * default branch, or from an older computer.
       */
      base: z.string().min(1).max(512).optional(),
      changedFiles: z.array(z.string()),
      /** Host-measured text lines at headSha; absent when unavailable or on an older computer. */
      changeLines: z
        .object({
          base: commitSchema,
          added: z.number().int().nonnegative(),
          deleted: z.number().int().nonnegative(),
          /** Lines in files marked generated, apart from the counts above; absent from an older computer. */
          generated: z
            .object({
              added: z.number().int().nonnegative(),
              deleted: z.number().int().nonnegative(),
            })
            .optional(),
          /** What the change does under `.infinitary/`; absent from an older computer. */
          projectFiles: z.array(projectFileChangeSchema).max(PROJECT_FILE_CHANGES_KEPT).optional(),
          /** What it does to each setting `settings.json` sets; absent from an older computer. */
          projectSettings: z
            .array(projectSettingChangeSchema)
            .max(PROJECT_FILE_SETTING_KEYS.length)
            .optional(),
        })
        .optional(),
      /**
       * The change reading at that commit (INF-148), measured from the
       * nearest of `batchBases` it builds on (INF-8988). Absent from a
       * computer on an older contract, whose versions the home reads where
       * they come home.
       */
      changeReading: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .optional(),
      /**
       * The git tree id at that commit (INF-7520). Absent from a computer on
       * an older contract, which then carries no review or proof by files.
       */
      filesTree: z
        .string()
        .regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/)
        .optional(),
      /** The commits and paths since the order's `since`; absent when it named none or could not be read. */
      since: sinceReadSchema.optional(),
    }),
  },
  /**
   * Kept knowledge sources that name a file, each checked against the file
   * in the task's working copy there (`working-copy-shape.md`), in order.
   */
  "inf:working-copy:check-files": {
    effect: "read",
    request: z.tuple([
      z.object({
        task: placedTaskIdSchema,
        files: z
          .array(
            z.object({
              path: z.string().min(1).max(4096),
              fileDigest: z.string().regex(/^[0-9a-f]{64}$/),
              commit: z.string().min(1).max(64).nullable(),
              dirty: z.boolean(),
            }),
          )
          .max(CHECKED_FILES_MAX_PER_ORDER),
      }),
    ]),
    response: z.object({
      checks: z
        .array(
          z.object({
            state: z.enum(["unchanged", "changed", "missing", "unknown"]),
            detail: z.string().max(2000),
          }),
        )
        .max(64),
    }),
  },
  /** Whether the working copy holds edits or commits that never merged. */
  "inf:working-copy:status": {
    effect: "read",
    /**
     * `pushed`: the version where the project lives, which the answer's
     * `unpushed` is read against; absent asks nothing of it.
     */
    request: z.tuple([z.object({ task: placedTaskIdSchema, pushed: commitSchema.optional() })]),
    response: z.object({
      present: z.boolean(),
      dirty: z.boolean(),
      unlandedCommits: z.number().int().nonnegative(),
      /**
       * Where the project it was cloned from lives, as its clone there names
       * it; null for one of the computer's own local workspace. Absent from
       * a computer on an older contract, and when no working copy is there.
       */
      origin: z.string().max(4096).nullable().optional(),
      /** Its checkout; absent from a computer on an older contract, and when no copy is there. */
      checkedOut: checkedOutSchema.optional(),
      /**
       * The working copy's folder there; null when only its task branch is
       * left (`leftoverBranch`). Absent from a computer on an older contract
       * (`working-copy-shape.md`), and when no copy is there.
       */
      folder: z.string().min(1).max(4096).nullable().optional(),
      /** The task branch left with no folder beside it, which a removal cut short. */
      leftoverBranch: z.string().min(1).max(255).optional(),
      /**
       * The commits its checkout holds past `pushed`; absent when none are,
       * when `pushed` is not in the working copy or was not asked, and from
       * a computer on an older contract.
       */
      unpushed: unpushedSchema.optional(),
    }),
  },
  /**
   * Bundles one of the task's refs for the home, leaving out the commits it
   * says it has. `sha` is where the ref points, null when there is none;
   * with no `bundle` the home has that commit already.
   */
  "inf:working-copy:bundle": {
    effect: "change",
    request: z.tuple([
      z.object({
        task: placedTaskIdSchema,
        ref: bundledRefSchema,
        have: z.array(commitSchema).max(64),
        /**
         * With ref `branch`, another branch of the working copy's repository
         * to bundle in place of the task's own (INF-2490): one the crewmate
         * checked out to deliver. Sent only to a computer that lists
         * `checked-out-branch`.
         */
        branch: z.string().min(1).max(255).optional(),
      }),
    ]),
    response: z.object({ sha: commitSchema.nullable(), bundle: bundleSchema.optional() }),
  },
  /** The bundle (or move pack) made last for that ref, from `offset`: at most `PLACED_COPY_CHUNK_BYTES`. */
  "inf:working-copy:read": {
    effect: "read",
    request: z.tuple([
      z.object({
        task: placedTaskIdSchema,
        ref: readableRefSchema,
        offset: z.number().int().nonnegative(),
      }),
    ]),
    response: z.object({
      size: z.number().int().nonnegative(),
      offset: z.number().int().nonnegative(),
      /** The bytes from `offset`, base64. */
      data: z.string(),
    }),
  },
  /**
   * The task closed at home: what its working copy holds that never merged
   * is saved there as one commit on its kept ref, once, and answered the
   * same when asked again. Null when nothing is unmerged.
   */
  "inf:working-copy:keep": {
    effect: "change",
    /**
     * `always`: save one commit even when nothing is unmerged, as a
     * stronger-model retry's brief names it (`working-copy-shape.md`).
     */
    request: ordered({ always: z.literal(true).optional() }),
    response: z.object({ kept: keptWorkSchema.nullable() }),
  },
  /**
   * The task's work was rebuilt on `to`, the branch its working copy there
   * has checked out (docs/forge.md, "A rebuild on a new branch"): the
   * task's mark and its own remote move from `from` to `to`, and `from`
   * stays as an ordinary branch. With `restore`, it undoes such a move the
   * home did not record: `from` is the rebuilt branch still checked out.
   * Sent only to a computer that lists `working-copy-adopt-branch`.
   */
  "inf:working-copy:adopt-branch": {
    effect: "change",
    request: ordered({
      from: z.string().min(1).max(255),
      to: z.string().min(1).max(255),
      restore: z.boolean().optional(),
    }),
    response: doneSchema,
  },
  /**
   * Deletes the task's working copy there, once its kept work is at home:
   * `kept` names the commit the home holds, and must be the one the keep
   * answered; with null, nothing may be unmerged. `discard`: the person's
   * own discard of a kept copy, removed with whatever it holds
   * (`working-copy-shape.md`).
   */
  "inf:working-copy:retire": {
    effect: "change",
    request: ordered({ kept: commitSchema.nullable(), discard: z.literal(true).optional() }),
    response: doneSchema,
  },
  /**
   * One piece of an artifact the home downloaded for the task's crewmate,
   * written at `offset` into the working copy's
   * `.infinitary-artifacts/run-<runId>/artifact-<artifactId>.zip` (a computer
   * before 8.4: `.firstmate-artifacts/`) once every
   * piece is there and its digest matches; never over a file already there.
   */
  "inf:working-copy:artifact": {
    effect: "change",
    request: z.tuple([
      z.object({
        task: placedTaskIdSchema,
        runId: z.number().int().positive(),
        artifactId: z.number().int().positive(),
        /** A selection of the artifact's files, named by its SHA-256's start. */
        part: z
          .string()
          .regex(/^[0-9a-f]{12}$/)
          .optional(),
        size: z.number().int().nonnegative(),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        offset: z.number().int().nonnegative(),
        data: z.string(),
      }),
    ]),
    /** `exists` when a file was there already, which it never writes over. */
    response: z.object({ outcome: z.enum(["partial", "written", "exists"]) }),
  },
  /**
   * Packs the task's work to move it to another computer
   * (docs/helper.md, "Moving a started task"): its conversation must be idle
   * and is let go first, never closed, so the task can run here again if the
   * move does not finish. The pack - what is staged and not, untracked
   * files and the task's own folders - waits in `bundles/` for `read` with
   * `move`, and its branch's commits for `bundle` with `branch`.
   */
  "inf:working-copy:move-out": {
    effect: "change",
    request: ordered({
      /** Ignored files in the working copy that move too (`ComputerMove.keep`). */
      keep: z.array(z.string().min(1).max(4096)).max(256).optional(),
    }),
    response: z.object({ head: commitSchema, branch: z.string().min(1), pack: bundleSchema }),
  },
  /**
   * Makes the working copy of a task that moves here: asked
   * first with neither file, it answers the commits it holds that a bundle
   * may leave out (`need`); then, with the task's branch as a source file
   * (none when every commit is here) and its pack, it fetches the branch,
   * makes the working copy at `head` and unpacks the work, checked against
   * what left (`ready`). Asked again once ready, it answers the same.
   */
  "inf:working-copy:move-in": {
    effect: "change",
    request: ordered({
      /**
       * Where the project lives, to clone it from; or, for a project the
       * home keeps on itself or clones from a folder, its id, whose commits
       * come in the bundle alone, with the home's own branch and the commit
       * the task's branch left it at, which the repository there starts on.
       */
      project: z
        .union([
          z.object({
            origin: z.string().min(1).max(4096),
            pushOrigin: z.string().min(1).max(4096).optional(),
          }),
          z.object({
            local: z.string().min(1).max(64),
            base: z.object({ branch: z.string().min(1).max(255), sha: commitSchema }),
          }),
        ])
        .optional(),
      /** A task with no project: the home's workspace commit it sent first. */
      seed: commitSchema.optional(),
      head: commitSchema,
      bundle: sourceFileSchema.optional(),
      pack: sourceFileSchema.optional(),
      /** The task's branch as the home names it, as `inf:working-copy:prepare` takes it. */
      branch: taskBranchSchema.optional(),
    }),
    response: z.discriminatedUnion("outcome", [
      z.object({ outcome: z.literal("need"), have: z.array(commitSchema).max(64) }),
      z.object({ outcome: z.literal("ready"), dir: z.string(), branch: z.string() }),
    ]),
  },
} as const;

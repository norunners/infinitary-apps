import { z } from "zod";
import {
  openChangeInputSchema,
  showMergeCardInputSchema,
  stagedChangePresentationSchema,
} from "./changePresentation";
import { checkChangeInputSchema } from "./checkRepair";
import { crewResponseSchema } from "./crewResponses";
import { keptValidationInputSchema } from "./liveValidation";
import { keptRecoveryWaySchema, workWaitSchema } from "./recovery";
import { requiredActionRevisionInputSchema } from "./requiredActions";
import { placedCardAnswerSchema, placedCardSchema } from "./workCards";
import { asked } from "./workIdentity";
import { knowledgeReadInputSchema, recordKnowledgeInputSchema } from "./workKnowledge";

/**
 * The crewmate tools a computer that runs work serves by asking its home,
 * each declared once (docs/helper.md, "A crewmate tool there"). An entry is
 * one work request: the tool that asks it, the host callback the home
 * answers it with (`slot`, a `CrewmateToolDelegate` member, or a member of
 * its knowledge binding), the request fields that callback takes as its
 * arguments in order (`carries`, or `"fields"` for the request's own fields
 * as one object), the request's effect and its shapes. From these the
 * computer's forwarders (src/core/helper/toolCallbacks.ts), the home's
 * answers (src/core/placed/placedCallbacks.ts), the tools a conversation
 * there serves and the home's limit on each request are derived, and
 * `PlacedToolFieldCoverage` (src/core/session/toolCrossing.ts) fails the build
 * when a callback's field has no place in its request.
 */

/** The answer of every tool request that answers in words. */
export const toolTextSchema = z.object({ text: z.string() });

/**
 * A file one task hands another, by its kept name (`handover-files.md`,
 * INF-992): its sha256's first sixteen digits, then its own name reduced
 * to letters, digits, `_` and `-`, with one extension.
 */
export const HANDOVER_FILE_NAME = /^[0-9a-f]{16}-[A-Za-z0-9_-]{1,100}\.[A-Za-z0-9]{1,16}$/;

/** A handed file as a report declares it: never its content, only its kept name, size and sha256. */
export const handoverFileSchema = z.object({
  file: z.string().regex(HANDOVER_FILE_NAME),
  size: z
    .number()
    .int()
    .positive()
    .max(1024 * 1024 * 1024),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type HandoverFile = z.infer<typeof handoverFileSchema>;

/** One tool's request, as `WORK_TOOL_REQUESTS` declares it. */
export type WorkToolRequest = {
  tool: string;
  slot: string;
  carries: readonly string[] | "fields";
  effect: "read" | "change";
  /** A change that may be asked again: a cut-off is safe, and the home marks none begun. */
  repeats?: "safe";
  request: z.ZodType;
  response: z.ZodType;
};

export const WORK_TOOL_REQUESTS = {
  "inf:work:card": {
    tool: "emit_card",
    slot: "onCard",
    carries: ["card"],
    effect: "change",
    request: asked({ card: placedCardSchema }),
    response: placedCardAnswerSchema,
  },
  "inf:work:close-card": {
    tool: "close_card",
    slot: "onCloseCard",
    carries: "fields",
    effect: "change",
    request: asked({ cardId: z.string(), reason: z.string().optional() }),
    response: toolTextSchema,
  },
  "inf:work:followup": {
    tool: "file_followup",
    slot: "onFollowup",
    carries: ["input"],
    effect: "change",
    request: asked({
      input: z.object({
        title: z.string(),
        // An older home drops it, and the task reads its title's first three words (`short-titles.md`).
        shortTitle: z.string().optional(),
        goal: z.string(),
        why: z.string(),
        blocksMe: z.boolean().optional(),
        testFailure: z.boolean().optional(),
        testPath: z.string().optional(),
        // An unsafe data reader's offer row (`followup-build-rows.md`, `followup-offer.md`).
        issue: z.number().int().optional(),
        offer: z.string().optional(),
        startAs: z.enum(["reproduce", "plan"]).optional(),
      }),
    }),
    response: toolTextSchema,
  },
  "inf:work:start-program": {
    tool: "start_program",
    slot: "onStartProgram",
    carries: ["input"],
    effect: "change",
    request: asked({
      input: z.object({
        title: z.string().optional(),
        shortTitle: z.string().optional(),
        goal: z.string().optional(),
        script: z.string().optional(),
        args: z.unknown().optional(),
        bound: z.number().optional(),
        program: z.string().optional(),
        stop: z.boolean().optional(),
      }),
    }),
    response: toolTextSchema,
  },
  "inf:work:progress": {
    tool: "note_progress",
    slot: "onProgress",
    carries: ["text", "plan"],
    effect: "change",
    request: asked({
      text: z.string(),
      plan: z
        .array(
          z.object({
            label: z.string(),
            short: z.string(),
            state: z.enum(["done", "current", "next", "skipped"]),
          }),
        )
        .optional(),
    }),
    response: toolTextSchema,
  },
  "inf:work:report": {
    tool: "report",
    slot: "onReport",
    carries: ["text", "summary", "declared"],
    effect: "change",
    request: asked({
      text: z.string(),
      summary: z.string().optional(),
      declared: z
        .object({
          responses: z.array(crewResponseSchema).optional(),
          validation: keptValidationInputSchema.optional(),
          workWait: workWaitSchema.optional(),
          recoveryWays: z.array(keptRecoveryWaySchema).optional(),
          wait: z.object({ reason: z.string(), cardId: z.string().optional() }).optional(),
          finished: z.boolean().optional(),
          needsFirstmate: z.string().optional(),
          /** Where the captain typed the words it passes on (major 15); the home reads them. */
          captainWordsFrom: z.string().optional(),
          /** When it looks at its running job again (major 15); the home keeps it. */
          checkBack: z.object({ minutes: z.number(), waitingFor: z.string() }).optional(),
          /** The report's typed result (`report-result.md`); the home checks it. */
          result: z.record(z.string(), z.unknown()).optional(),
          /** Files it hands on (`handover-files.md`), sent home before the report. */
          files: z.array(handoverFileSchema).optional(),
          /** The tasks its task waits on (`report-waits-on.md`); the home resolves and links them. */
          waitsOn: z.array(z.string()).optional(),
          /** A stop the crew declares (`crew-stop.md`); the home moves the task to the backlog. */
          stop: z.object({ why: z.string(), until: z.string() }).optional(),
        })
        .optional(),
    }),
    response: toolTextSchema,
  },
  "inf:work:reply": {
    tool: "reply",
    slot: "onReply",
    carries: "fields",
    effect: "change",
    /** `interim` marks a still-working line. */
    request: asked({
      cardId: z.string(),
      text: z.string(),
      interim: z.boolean().optional(),
      /** Major 15: the captain message it answers, its operation and response. */
      answersMessage: z.number().int().optional(),
      /** The captain's message says they are done with the answer. */
      signsOff: z.boolean().optional(),
      /** What the captain's message decided, settling the card (`reply-settles.md`). */
      settles: z.string().optional(),
      operationId: z.string().optional(),
      response: crewResponseSchema.optional(),
    }),
    response: toolTextSchema,
  },
  /** Correct a required action's words (major 15); an older home lacks it. */
  "inf:work:revise-required-action": {
    tool: "revise_required_action",
    slot: "onReviseRequiredAction",
    carries: ["input"],
    effect: "change",
    request: asked({ input: requiredActionRevisionInputSchema }),
    response: toolTextSchema,
  },
  /** Read one card before revising or answering it (major 15); an older home lacks it. */
  "inf:work:read-card": {
    tool: "tasks",
    slot: "onReadCard",
    carries: ["cardId"],
    effect: "read",
    request: asked({ cardId: z.string().min(1) }),
    response: toolTextSchema,
  },
  "inf:work:tasks": {
    tool: "tasks",
    slot: "onQueryTasks",
    carries: ["input"],
    effect: "read",
    request: asked({
      input: z.object({
        project: z.string().optional(),
        status: z.enum(["open", "active", "done", "dropped", "live", "closed"]).optional(),
        key: z.string().optional(),
        field: z.string().optional(),
        text: z.string().optional(),
        parent: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
        skip: z.number().int().nonnegative().optional(),
        // One cut of a list that stops short, and its later pages.
        snapshot: z.boolean().optional(),
        ids: z.array(z.string()).max(100).optional(),
        // Every project and its folder instead of tasks (`project-folders.md`).
        projects: z.boolean().optional(),
        // With key: which tag names first_tag counts (`tasks-tag.md`).
        tag: z.string().optional(),
        // Only side-effect tasks, or none of them (`tasks-side-effect.md`).
        side_effect: z.boolean().optional(),
      }),
    }),
    response: z.object({
      rows: z.array(z.record(z.string(), z.unknown())),
      total: z.number().int().nonnegative(),
      projects: z
        .array(
          z.object({
            key: z.string(),
            name: z.string(),
            folder: z.string().optional(),
            // Each repository of a project of several (`project-repositories.md`).
            repositories: z
              .array(z.object({ name: z.string(), folder: z.string().optional() }))
              .optional(),
          }),
        )
        .optional(),
      order: z.array(z.string()).optional(),
    }),
  },
  "inf:work:read-workflow": {
    tool: "read_workflow",
    slot: "onReadWorkflow",
    carries: ["input"],
    effect: "read",
    request: asked({
      input: z.object({
        runId: z.number().int().positive(),
        // Omitted for the run's short read, which saves the home's run watch (since 8.5).
        jobId: z.number().int().positive().optional(),
        offset: z.number().int().positive().optional(),
        limit: z.number().int().min(1).max(500).optional(),
      }),
    }),
    response: toolTextSchema,
  },
  "inf:work:github-read": {
    tool: "github_read",
    slot: "onGithubRead",
    carries: ["input"],
    effect: "read",
    request: asked({
      input: z.object({
        path: z.string(),
        method: z.enum(["GET", "HEAD"]).optional(),
        // The fields a successful answer keeps (`github-read-fields.md`).
        fields: z.array(z.string()).optional(),
      }),
    }),
    response: toolTextSchema,
  },
  "inf:work:github-write": {
    tool: "github_write",
    slot: "onGithubWrite",
    carries: ["input"],
    effect: "change",
    request: asked({
      input: z.object({
        method: z.enum(["POST", "PATCH", "PUT", "DELETE"]),
        path: z.string(),
        body: z.string().optional(),
        validationEffect: z.string().optional(),
        allowance: z.string().optional(),
        // A reword of a waiting write (`github-write-replaces.md`).
        replaces: z.string().optional(),
      }),
    }),
    response: toolTextSchema,
  },
  /**
   * open_change: the home offers the task's branch where the project lives,
   * with its own sign-in, once it has brought the branch home.
   */
  "inf:work:prepare-change": {
    tool: "prepare_change",
    slot: "onPrepareChange",
    carries: ["input"],
    effect: "change",
    request: asked({ input: stagedChangePresentationSchema }),
    response: toolTextSchema,
  },
  "inf:work:open-change": {
    tool: "open_change",
    slot: "onOpenChange",
    carries: ["input"],
    effect: "change",
    request: asked({ input: openChangeInputSchema }),
    response: toolTextSchema,
  },
  /**
   * show_merge_card: the home walks the steps up to
   * the merge card and shows it, or answers the one thing missing.
   */
  "inf:work:show-merge-card": {
    tool: "show_merge_card",
    slot: "onShowMergeCard",
    carries: ["input"],
    effect: "change",
    request: asked({ input: showMergeCardInputSchema }),
    response: toolTextSchema,
  },
  /** check_change: the home reads the change's checks, and records what the crewmate declared. */
  "inf:work:check-change": {
    tool: "check_change",
    slot: "onCheckChange",
    carries: ["input"],
    effect: "change",
    request: asked({ input: checkChangeInputSchema }),
    response: toolTextSchema,
  },
  /**
   * download_artifact: the home downloads it with its own sign-in and
   * writes it into the task's working copy here (`inf:working-copy:artifact`)
   * before it answers.
   */
  "inf:work:download-artifact": {
    tool: "download_artifact",
    slot: "onDownloadArtifact",
    carries: ["input"],
    effect: "change",
    request: asked({
      input: z.object({
        runId: z.number().int().positive(),
        artifactId: z.number().int().positive(),
        /** One exact member streamed into task evidence. */
        file: z.string().min(1).max(4096).optional(),
        /** The archive's files instead of saving anything. */
        list: z.boolean().optional(),
        /** Paths inside the archive to save, or to narrow a listing to. */
        files: z.array(z.string().min(1).max(4096)).optional(),
        /** The listing's first file, 1-based. */
        offset: z.number().int().positive().optional(),
      }),
    }),
    response: toolTextSchema,
  },
  /**
   * knowledge: the home reads its own knowledge for the crewmate, as the
   * reader it binds for a crewmate of its own (docs/knowledge.md, "Who has
   * it"), from `KNOWLEDGE_THERE_SINCE` on.
   */
  "inf:work:knowledge": {
    tool: "knowledge",
    slot: "knowledge.read",
    carries: ["input"],
    effect: "read",
    request: asked({ input: knowledgeReadInputSchema }),
    response: toolTextSchema,
  },
  /**
   * record_knowledge: the home writes its own knowledge for the crewmate, under the same rules.
   * It repeats safely: knowledge keeps its own request id, so a cut-off is asked again.
   */
  "inf:work:record-knowledge": {
    tool: "record_knowledge",
    slot: "knowledge.record",
    carries: ["input"],
    effect: "change",
    repeats: "safe",
    request: asked({ input: recordKnowledgeInputSchema }),
    response: toolTextSchema,
  },
  /**
   * An unsafe data reader's integrations, its use_integration and its
   * web_read (docs/agents-reach.md, "An unsafe data reader"): the home
   * answers each under the reader's own rules and fences, so a reader held
   * on a computer that lists `fenced-reader.md` is served them there.
   */
  "inf:work:reader-integrations": {
    tool: "integrations",
    slot: "onIntegrations",
    carries: ["input"],
    effect: "read",
    request: asked({ input: z.object({ name: z.string().optional() }) }),
    response: toolTextSchema,
  },
  "inf:work:reader-use-integration": {
    tool: "use_integration",
    slot: "onUseIntegration",
    carries: ["input"],
    effect: "change",
    request: asked({
      input: z.object({
        name: z.string().min(1),
        action: z.string().min(1),
        input: z.record(z.string(), z.unknown()).optional(),
        reason: z.string().optional(),
      }),
    }),
    response: toolTextSchema,
  },
  "inf:work:web-read": {
    tool: "web_read",
    slot: "onWebRead",
    carries: ["input"],
    effect: "read",
    request: asked({
      input: z.object({ url: z.string(), part: z.number().int().positive().optional() }),
    }),
    response: toolTextSchema,
  },
} as const satisfies Record<`inf:work:${string}`, WorkToolRequest>;

export type WorkToolChannel = keyof typeof WORK_TOOL_REQUESTS;
/** A tool a computer that runs work serves by asking its home. */
export type WorkTool = (typeof WORK_TOOL_REQUESTS)[WorkToolChannel]["tool"];

/** The requests as `workRequests` publishes them: the declaration's own facts only. */
export function workRequestsOfTools() {
  return Object.fromEntries(
    Object.entries(WORK_TOOL_REQUESTS).map(
      ([channel, { tool: _tool, slot: _slot, carries: _carries, ...request }]) => [
        channel,
        request,
      ],
    ),
  ) as {
    [C in WorkToolChannel]: Omit<(typeof WORK_TOOL_REQUESTS)[C], "tool" | "slot" | "carries">;
  };
}

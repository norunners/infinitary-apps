import { z } from "zod";
import { type PlanEvent, planEventSchema } from "./planEvent";
import { isAnswerKind, KINDS_BY_DELIVERABLE } from "./routingPolicy";
import { shortTitleRefusal, TASK_TITLE_MAX } from "./taskTitle";

/**
 * A plan's parts and what each needs (docs/task-graph.md, "An approved
 * plan's chain"): what a plan card declares beside its steps for the
 * captain, so the first mate's one start_plan call files the whole chain.
 * The planner judges each need; the host keeps, checks and files them.
 */
const planRefSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/);

const partIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

/**
 * approved: the part needs the other work's code, files or output, which its
 * approved version holds; merged: something outside the part's working copy
 * must see that work merged or released, and `why` says what. A new card's
 * merged need carries a why (`mergedNeedRefusal`); a chain saved before
 * it was asked for has none and still files (docs/saved-data-compatibility.md,
 * "Plan needs saved without a why").
 */
export const planNeedSchema = z.object({
  on: planRefSchema,
  moment: z.enum(["approved", "merged"]).default("approved"),
  why: z.string().trim().min(1).max(120).optional(),
});
export type PlanNeed = z.infer<typeof planNeedSchema>;

export { type PlanEvent, planEventSchema };

export const PLAN_PART_GOAL_MAX = 2000;

/**
 * The tag wait a part or step names on a plan card (docs/task-graph.md, "A
 * part or step that waits for a tag"): the fields update_task sets on filed
 * work, `moment` tag and the optional `moment_tag` expression, which
 * start_plan files as the side-effect task's tag moment, so it is the one
 * tag wait every task takes, never a kind of its own.
 */
export const planTagWaitShape = {
  moment: z.literal("tag").optional(),
  moment_tag: z.string().trim().min(1).max(200).optional(),
};
export type PlanTagWait = { moment?: "tag" | undefined; moment_tag?: string | undefined };

/**
 * What a part delivers, read from the routing kinds (docs/task-graph.md, "An
 * approved plan's chain"): a change kind ships through the project's
 * delivery, and an answer kind files with the read-only constraint, so it
 * starts as an answer whatever that delivery is. `plan` is an answer: a
 * read-only plan of its own, filed when its needs clear.
 */
export const PLAN_PART_KINDS = [
  ...KINDS_BY_DELIVERABLE.change,
  ...KINDS_BY_DELIVERABLE.answer,
] as const;
export const planPartKindSchema = z.enum(PLAN_PART_KINDS);
export type PlanPartKind = z.infer<typeof planPartKindSchema>;

/** Whether a part of this kind finds something out and ships nothing; a part saved with no kind builds. */
export function isAnswerPart(part: { kind?: PlanPartKind | undefined }): boolean {
  return isAnswerKind(part.kind);
}

/**
 * A part's short title, refused past its room as an author's title is, with
 * the room and its length named (docs/task-record.md, "A task's short title").
 */
const shortTitleSchema = z
  .string()
  .trim()
  .min(1)
  .superRefine((shortTitle, context) => {
    const refused = shortTitleRefusal(shortTitle);
    if (refused) context.addIssue({ code: "custom", message: refused });
  });

export const planPartSchema = z.object({
  id: partIdSchema,
  title: z.string().trim().min(1).max(TASK_TITLE_MAX),
  short_title: shortTitleSchema.optional(),
  goal: z.string().trim().min(1).max(PLAN_PART_GOAL_MAX),
  /** The project's name or id; the plan's own when absent. */
  repo: z.string().trim().min(1).max(200).optional(),
  /**
   * What the part delivers (`PLAN_PART_KINDS`). A new card names it
   * (`missingKindRefusal`); a chain saved before kinds were asked for files a
   * part with none as implement (docs/saved-data-compatibility.md, "Plan
   * parts saved without a kind").
   */
  kind: planPartKindSchema.optional(),
  /**
   * Filed only when the captain's answer to this question holds one of these
   * values. `careful` is what cards saved before careful review moved to each
   * part's row (`review`) declared; nothing reads it, since those cards took
   * the tick reading once (`stampPlanChainTicks`), and emit_card refuses it
   * on a new card (`checkPlanDeclaration`).
   */
  when: z
    .object({
      question: z.string().min(1).max(64),
      values: z.array(z.string().min(1).max(200)).min(1).max(20),
      careful: z.array(z.string().min(1).max(200)).max(20).optional(),
    })
    .refine((when) => (when.careful ?? []).every((value) => when.values.includes(value)), {
      // i18n-exempt: served only to the model that declares the chain
      message: "each when.careful value must also be one of when.values",
    })
    .optional(),
  needs: z.array(planNeedSchema).max(20),
  /**
   * The planner's reason to recommend a careful review of this part: its
   * row's careful tick arrives ticked and marked recommended, with these
   * words under it (`planPartsStrip`).
   */
  review: z.string().trim().min(1).max(300).optional(),
  /** The part starts only once this event came, and its needs are met. */
  waits_for: planEventSchema.optional(),
  ...planTagWaitShape,
});
export type PlanPart = z.infer<typeof planPartSchema>;

/**
 * No fact bounds how many parts a plan files: its planner judges the plan's
 * size and the captain approves it on the plan card (docs/agents-reach.md,
 * "The limits ledger").
 */
export const planPartsSchema = z.array(planPartSchema);

/**
 * The first mate's reading of words sent with the approval, applied to the
 * declaration in the same write: drop or include a part or step, replace a part's
 * needs or outside event, or change its title, goal, project or kind.
 */
export const planChangeSchema = z.object({
  id: planRefSchema,
  drop: z.literal(true).optional(),
  /** Files a part or step whose `when` the captain's answers did not meet. */
  include: z.literal(true).optional(),
  title: z.string().trim().min(1).max(TASK_TITLE_MAX).optional(),
  short_title: shortTitleSchema.optional(),
  goal: z.string().trim().min(1).max(PLAN_PART_GOAL_MAX).optional(),
  repo: z.string().trim().min(1).max(200).optional(),
  kind: planPartKindSchema.optional(),
  needs: z.array(planNeedSchema).max(20).optional(),
  /** Sets the part's outside event, or with null files it without one. */
  waits_for: planEventSchema.nullable().optional(),
});
export type PlanChange = z.infer<typeof planChangeSchema>;
export const planChangesSchema = z.array(planChangeSchema).max(40);

/** The chain a plan card declared, kept on the plan's offer beside its steps. */
export type PlanChain = {
  parts: PlanPart[];
  /** Each step's prerequisites that name parts, by step id. */
  stepNeeds: Record<string, string[]>;
  /**
   * The app drew a careful review tick on each part's row of the card that
   * kept this chain (INF-7994), or `stampPlanChainTicks` carried a chain saved
   * before them into their answer, so start_plan reads careful review from
   * that answer alone. A chain without ticks reads no careful part.
   */
  rowTicks?: true;
  /** What start_plan filed: each part's and step's task id, the changes it applied and the parts as filed. */
  filed?: {
    at: number;
    tasks: Record<string, string>;
    changes: PlanChange[];
    parts: PlanPart[];
  };
  /** The first mate heard once that the approved plan is not filed. */
  remindedAt?: number;
};

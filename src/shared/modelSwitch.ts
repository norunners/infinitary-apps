import { z } from "zod";
import { slotSchema } from "./modelSlots";

/**
 * A switch of a started task to another model, asked while its crewmate's
 * turn runs (docs/task-record.md, "Switching a started task to another
 * model"): saved on the record so it survives a quit, and run once at the
 * end of that turn, or when the task next opens after a restart, before an
 * interrupted turn goes on. A new ask replaces it; Keep ends it. Written
 * only by the host.
 *
 * `model` is a named model (`provider/id` or a bare id), `level` the
 * Difficulty level whose app pick it takes; with neither it is the app's
 * pick with the provider it runs on left out (the sign-in card's Move).
 * `to` and `running` are the models as they stood when it was asked, by
 * `provider/id`, for the words that show it; the switch itself routes again
 * when it runs. `to` is absent only for an ask that met a turn begun while
 * it was being planned. `from`, `offered` and `keepCrashHold` carry the ask's own
 * conditions, as `MoveAsk` names them.
 */
export const modelSwitchSchema = z.object({
  at: z.number(),
  by: z.enum(["captain", "firstmate"]),
  model: z.string().min(1).optional(),
  level: slotSchema.optional(),
  to: z.string().min(1).optional(),
  running: z.string().min(1).optional(),
  from: z.string().min(1).optional(),
  offered: z.string().min(1).optional(),
  keepCrashHold: z.literal(true).optional(),
});
export type ModelSwitch = z.infer<typeof modelSwitchSchema>;

/**
 * A waiting switch as the record shows it, by the models' Settings names:
 * `waiting` until the turn ends, `switching` while the switch itself runs.
 * `to` is absent while no model is named yet: a level or the sign-in card's
 * Move before its switch has picked one.
 */
export const modelSwitchViewSchema = z.object({
  to: z.string().optional(),
  /**
   * The Difficulty level it goes to, for the badge's arrow: the level asked
   * for, or the strongest a named model is placed at, as routing records a
   * named model's tier. Absent when neither is known.
   */
  level: slotSchema.optional(),
  running: z.string(),
  state: z.enum(["waiting", "switching"]),
});
export type ModelSwitchView = z.infer<typeof modelSwitchViewSchema>;

/**
 * Why a model in the record's model menu cannot take the task now, by the
 * routing ladder's own per-model checks (`preferenceMissKind`): its
 * provider is not offered, no sign-in serves it where the task runs, the
 * person's settings (Use on, the crew's approval mode, the reader fence)
 * keep it off this task, it is in no level, its allowance is spent, it cannot read the pictures the brief
 * carries, or the brief does not fit its context window.
 */
export const switchMissSchema = z.enum([
  "provider",
  "unserved",
  "kept",
  "unplaced",
  "spent",
  "pictures",
  "context",
]);
export type SwitchMiss = z.infer<typeof switchMissSchema>;

/** One model in a level of the record's model menu, by its `provider/id` and Settings names. */
export const switchModelSchema = z.object({
  key: z.string().min(1),
  name: z.string(),
  provider: z.string(),
  miss: switchMissSchema.optional(),
});
export type SwitchModel = z.infer<typeof switchModelSchema>;

/**
 * One Difficulty level of the record's model menu: the model the app would
 * pick there now (`auto`, absent when none can take the task), then each
 * model placed there in Settings.
 */
export const switchLevelSchema = z.object({
  level: slotSchema,
  auto: z.object({ key: z.string().min(1), name: z.string() }).optional(),
  models: z.array(switchModelSchema),
});
export type SwitchLevel = z.infer<typeof switchLevelSchema>;

/**
 * What the record's model menu lists for a started task
 * (`inf:task:switch-options`): the model it runs on (`running`, by
 * `provider/id`), the choice it keeps or a waiting switch asked for
 * (`chosen`: a named model by its listed key, a level, or both; neither is
 * the app's pick at the level it runs at), and the four levels, strongest
 * first. A task that cannot switch answers why.
 */
export const switchOptionsSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    running: z.string().optional(),
    chosen: z.object({ model: z.string().optional(), level: slotSchema.optional() }),
    levels: z.array(switchLevelSchema),
  }),
  z.object({ ok: z.literal(false), text: z.string().min(1) }),
]);
export type SwitchOptions = z.infer<typeof switchOptionsSchema>;

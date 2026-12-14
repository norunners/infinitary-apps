import type { MessageName } from "@shared/i18n/messages.generated";
import { type Said, type SaidPart, said, saidLine, saidPart } from "@shared/i18n/said";
import {
  findNamedOffering,
  offeringKey,
  parseOfferingKey,
  SLOTS,
  type Slot,
} from "@shared/modelSlots";
import type { ModelSwitch, SwitchLevel, SwitchOptions } from "@shared/modelSwitch";
import type { WorkShape } from "@shared/routingPolicy";
import type { PreparedRouteOptions, Router } from "../routing/router";
import type { TaskRecord } from "../storage/taskRecords";

type Ref = { provider: string; id: string };

/**
 * What the record's model menu lists for a started task (docs/task-record.md,
 * "The model menu"): each Difficulty level, strongest first, with the model
 * the app would pick there now and each model placed there in Settings, a
 * model that cannot take the task marked with why. `pickAt` is the switch's
 * own plan for a level (`TaskMoves.planMove`), so Auto names the model a
 * pick of it would switch to.
 */
export function switchOptionsOf(input: {
  record: TaskRecord;
  /** The shape the task routes by, with any named model left out, as a switch routes. */
  shape: WorkShape;
  router: Router;
  prepared: PreparedRouteOptions;
  pickAt: (level: Slot) => Ref | undefined;
  modelName: (model: Ref) => string;
  providerName: (provider: string) => string;
}): SwitchOptions {
  const { record, router } = input;
  const placed = router.switchModels(record.prompt, input.shape, input.prepared);
  const levels: SwitchLevel[] = SLOTS.map((level) => {
    const auto = input.pickAt(level);
    return {
      level,
      ...(auto ? { auto: { key: offeringKey(auto), name: input.modelName(auto) } } : {}),
      models: placed
        .filter((model) => model.slots.includes(level))
        .map(({ ref, miss }) => ({
          key: offeringKey(ref),
          name: input.modelName(ref),
          provider: input.providerName(ref.provider),
          ...(miss ? { miss } : {}),
        })),
    };
  });
  const refs = placed.map((model) => model.ref);
  const listed = (name: string): string => {
    const found = findNamedOffering(name, refs);
    return found ? offeringKey(found) : name;
  };
  return {
    ok: true,
    ...(record.model ? { running: record.model } : {}),
    chosen: chosenOf(record.shape?.model_switch, record.shape ?? undefined, {
      listed,
      levelOf: (name) => switchLevelOf(router, name),
    }),
    levels,
  };
}

/**
 * The choice the menu checks: a waiting switch's ask, else what the task's
 * shape keeps - a named model, Premium as a premium ask, another level as
 * `level_ask` - else nothing, which is Auto at the level it runs at.
 */
function chosenOf(
  waiting: ModelSwitch | undefined,
  shape: WorkShape | undefined,
  read: { listed: (name: string) => string; levelOf: (name: string) => Slot | undefined },
): { model?: string; level?: Slot } {
  if (waiting?.model) {
    const level = read.levelOf(waiting.to ?? waiting.model);
    return { model: read.listed(waiting.model), ...(level ? { level } : {}) };
  }
  if (waiting?.level) return { level: waiting.level };
  if (shape?.override_model_id) return { model: read.listed(shape.override_model_id) };
  if (shape?.premium_ask) return { level: "premium" };
  if (shape?.level_ask) return { level: shape.level_ask };
  return {};
}

/**
 * The level a switch to a named model shows on the Difficulty badge: the
 * strongest it is placed at, which routing records as a named model's tier
 * (rule R0).
 */
export function switchLevelOf(router: Router | undefined, name: string): Slot | undefined {
  const slots = router?.slotsOf(parseOfferingKey(name)) ?? [];
  return SLOTS.find((slot) => slots.includes(slot));
}

type Choice = Partial<Pick<WorkShape, "override_model_id" | "premium_ask" | "level_ask">>;

/** Whether the shape already keeps this choice: the same named model, premium ask and level. */
export function keepsChoice(shape: WorkShape | undefined, choice: Choice): boolean {
  return (
    shape?.override_model_id === choice.override_model_id &&
    (shape?.premium_ask === true) === (choice.premium_ask === true) &&
    shape?.level_ask === choice.level_ask
  );
}

const LEVEL_WORDS = {
  premium: "uiSlotPremium",
  high: "uiSlotHigh",
  medium: "uiSlotMedium",
  low: "uiSlotLow",
} as const satisfies Record<Slot, MessageName>;

/** A level choice as its line names it: Premium for a premium ask, else its level. */
export function levelPart(choice: Choice): SaidPart {
  return saidPart(LEVEL_WORDS[choice.premium_ask ? "premium" : (choice.level_ask ?? "medium")]);
}

/**
 * The Activity line of a captain's choice that keeps the model the task
 * runs on, naming the switch it ended when one waited.
 */
export function choiceKeptLine(
  choice: string | SaidPart,
  running: string,
  ended: string | SaidPart | undefined,
): { text: string; said: Said } {
  return saidLine(
    ended
      ? said("crewmateModelChoiceKeptEndedCaptain", { choice, running, to: ended })
      : said("crewmateModelChoiceKeptCaptain", { choice, running }),
  );
}

import { z } from "zod";
import type { ActionLine } from "./actions";
import { HERE } from "./deviceNames";
import { levelName } from "./levelWords";
import { type Slot, slotSchema } from "./modelSlots";

/** Every spent-start card's id begins so, then the computer and the level. */
export const SPENT_START_CARD_PREFIX = "card-spent-start-";

/** The answer that keeps the stopped work waiting for the spent allowance, in place of a model. */
export const SPENT_START_WAIT = "wait";

/**
 * One spent-start card that is up (docs/routing.md, "A start a spent
 * allowance stops"): the computer and level it asks about, the tasks it
 * lists, the models signed in there with room, and when the allowance
 * resets, when a reading says.
 */
export const spentStartViewSchema = z.object({
  computer: z.string().min(1).max(64),
  /** That computer as a sentence names it. */
  who: z.string(),
  level: slotSchema,
  /** The tasks still waiting, as key and title. */
  tasks: z.array(z.string()),
  /** Every model signed in there with room, by Pi key and label. */
  models: z.array(z.object({ model: z.string(), label: z.string() })),
  resetsAt: z.number().optional(),
});
export type SpentStartView = z.infer<typeof spentStartViewSchema>;

export const spentStartsViewSchema = z.array(spentStartViewSchema);

/** A model's Pi key, or `SPENT_START_WAIT`. */
export const spentStartChoiceSchema = z.string().trim().min(1).max(256);

/**
 * The first mate's answer on the app's spent-start card from the captain's
 * words, as the cost limit card takes theirs through `update_task`: the app
 * runs the card's own answer and takes it down as answered.
 */
export const spentStartLines = {
  "spent-start": {
    area: "intelligence",
    tier: "asked",
    change: "inf:spent-starts:answer",
    current: "inf:spent-starts",
    value: z.strictObject({
      computer: z.string().min(1).max(64),
      level: slotSchema,
      choice: spentStartChoiceSchema,
    }),
    // i18n-exempt: served to the first mate, a model, never shown
    line: `Answer the app's own spent-start card (a spent allowance stopped starts on one computer at one level) from the captain's words, in place of their click: computer and level as current lists them, and choice a model key from its models to run that work on until the reset, or "${SPENT_START_WAIT}" to keep it stopped until the allowance resets, when the app tells you to start it. The app runs the card's answer and takes the card down; close_card never ends it.`,
    toRequest: (v) => [v.computer, v.level, v.choice],
    readValue: (current) => ({ cards: current as SpentStartView[] }),
    // The feed names the computer and the model as the card did, which the read after no longer shows.
    trailOf: (args, _result, before) => {
      const [computer, level, choice] = args as [string, Slot, string];
      const card = (before as SpentStartView[] | undefined)?.find(
        (up) => up.computer === computer && up.level === level,
      );
      const model = choice.trim();
      return {
        who: card?.who === HERE.This ? HERE.this : (card?.who ?? computer),
        level,
        ...(model === SPENT_START_WAIT
          ? {}
          : { model: card?.models.find((room) => room.model === model)?.label ?? model }),
      };
    },
    done: (v) => {
      // i18n-exempt: an operation's saved title, written in English like every catalog line's done
      const work = `the stopped ${levelName(v.level as Slot)} work on ${String(v.who)}`;
      return v.model === undefined
        ? // i18n-exempt: an operation's saved title, written in English like every catalog line's done
          `${work} waits for its allowance`
        : // i18n-exempt: an operation's saved title, written in English like every catalog line's done
          `${work} runs on ${String(v.model)}`;
    },
  },
} as const satisfies Record<string, ActionLine>;

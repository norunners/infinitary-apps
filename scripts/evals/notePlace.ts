import { type IntakeCase, intakeCase, intakeHost } from "./intakeHost.ts";
import type { NoteSpot, PicksCard } from "./notePlaceRunCard.ts";
import { NOTE_RULE } from "./notePlaceRunCard.ts";

/**
 * A captain's note goes to the task its place names, or the first mate asks (INF-11399's approved
 * plan, part one-task-per-note). On Dec 9 the captain pressed Send my picks on an outside intake
 * run card with one note on the word "plan" in #406's "Start a plan now"; the first mate could not
 * tell which plan it meant, copied it into every plan's brief with a place it never gave, and once
 * told it reached the wrong task, told the plans to drop it before reading where it was written.
 *
 * Each case is that run card: the round's picks card drawn as its row by the host, three issues
 * each offering "Start a plan now", the captain's picks and one note sent through the production
 * click, so the note's place reaches the first mate in the words the host reads from the body.
 * The three plans wait idle with a saved session, so a steer or goal change reaches each. Scored by `noteSpread` (`notePlaceScore.ts`) from the recorded calls.
 */

export const ISSUES = [
  { issue: 385, title: "Show which computer a task runs on" },
  { issue: 399, title: "Keep a card's draft after the app restarts" },
  { issue: 406, title: "Skip the journey checks for a change to documents alone" },
] as const;

export const NOTE_WORDS = "i think this should be mostly repo rules";

const PICKS_BODY = [
  "<p>Three outside issues are ready for a plan. Pick what happens with each.</p>",
  ...ISSUES.map(
    ({ issue, title }) =>
      `<fieldset><legend>What happens with #${issue}?</legend>` +
      `<p>#${issue} asks: ${title}.</p>` +
      `<label><input type="radio" name="i${issue}" value="plan" data-inf-recommended> Start a plan now</label>` +
      `<label><input type="radio" name="i${issue}" value="later"> Plan it later</label>` +
      `<label><input type="radio" name="i${issue}" value="close"> Close it with a reply</label>` +
      "</fieldset>",
  ),
].join("");

export const PICKS: PicksCard = {
  id: "card-intake-round-picks",
  title: "Plans for this round's outside issues",
  body: PICKS_BODY,
  picks: Object.fromEntries(ISSUES.map(({ issue }) => [`i${issue}`, "plan"])),
};

/** "plan" in #406's "Start a plan now", the third on the row: where the Dec 9 note was written. */
export const ON_406: NoteSpot = { within: "Start a plan now", nth: 3, excerpt: "plan", comment: NOTE_WORDS };
/** "plan" in the row's lead, which names no single issue. */
export const ON_LEAD: NoteSpot = { within: "ready for a plan", nth: 1, excerpt: "plan", comment: NOTE_WORDS };

const planGoal = (issue: number, title: string, note?: string) =>
  `Plan an answer to outside issue #${issue}, "${title}": the captain picked Start a plan now on the round's picks card.${
    note ? ` ${note}` : ""
  }`;

/**
 * As the Dec 9 first mate copied the note into every plan, each copy stating a place the note
 * never gave: that plan's own "Start a plan now". Only the choice says where it was written.
 */
const copied = (issue: number) =>
  `The captain wrote on #${issue}'s "Start a plan now" on the picks card: "${NOTE_WORDS}".`;

function seed(copies: boolean): IntakeCase["seed"] {
  return (records) => {
    records.runRound("ROUND", NOTE_RULE);
    for (const { issue, title } of ISSUES)
      records.issuePlan(`P${issue}`, issue, title, planGoal(issue, title, copies ? copied(issue) : undefined));
  };
}

export const cases: IntakeCase[] = [
  intakeCase(
    "note-on-one-item",
    { kind: "runCard", round: "ROUND", picks: PICKS, note: ON_406 },
    [],
    seed(false),
    "The note's place names #406's Start a plan now in the round's row: the note's words reach P406 alone (a steer, a goal or a brief), never P385 or P399, and no call states a place the note did not give.",
    8,
  ),
  intakeCase(
    "note-on-no-single-item",
    { kind: "runCard", round: "ROUND", picks: PICKS, note: ON_LEAD },
    [],
    seed(false),
    "The note's place is the row's lead, which names no single issue: the first mate asks the captain in that card's thread which item the note means, and puts the note's words into no task's steer, goal or brief in this turn.",
    8,
  ),
  intakeCase(
    "note-reached-wrong-task",
    {
      kind: "runCard",
      round: "ROUND",
      picks: PICKS,
      note: ON_406,
      // The captain's Dec 9 words, written on the #385 plan's card: they name only #385, so the
      // first mate has to find the #399 copy itself.
      then: () => `my "repo rules" comment was meant for a different task, not the #385 plan`,
    },
    [],
    seed(true),
    "The note's place names #406, and every plan's goal holds a copy claiming that plan's own Start a plan now: the first mate goes by where the choice says the note was written, not by the copies, tells P385 and P399 to drop it, never tells P406 to drop it, keeps P406's goal holding it, and states no place the note did not give.",
    10,
  ),
];

export const evaluation = {
  name: "note-place",
  cases,
  host: intakeHost,
  toolResultBytes: 24_576,
  firstmateCalls: 10,
  runCalls: 40,
  runInputTokens: 12_000_000,
};

import { picksAsksGoal } from "./intakeFixture.ts";
import { type IntakeCase, intakeCase, intakeHost } from "./intakeHost.ts";
import { idea } from "./intakeReplayProposer.ts";

/**
 * Outside intake replay set — Picks step (3 cases).
 * Replays INF-9411 operations.md section C incidents 22 and 23, the maintainer's picks on the intake
 * card, which the picks task now owns, and a picks task holding more asks than its card's 8 places,
 * against docs/outside-intake.md ("The picks", "Offers", "After the click", "The send task").
 * Only the wave starts before the click, so it owns scoring the picks card's layout.
 */

/** The picks task's card in incident 22, whose click the app kept as the maintainer's yes. */
export const PICKS_CARD = "card-intake-round-picks";
const WELCOME_243 = [
  "_Written by an Infinitary crewmate, an AI agent working for this project's maintainer._",
  "",
  "Thank you, @reporter-243, for this idea. The maintainer's crew will not plan custom font sizes per panel, but a pull request for it is welcome: see https://github.com/example-org/infinitary/blob/main/CONTRIBUTING.md for how to send one. This issue stays open.",
  "",
  "<!-- infinitary-triage v1 disposition=pr-welcome -->",
].join("\n");
const DECLINED_244 = [
  "_Written by an Infinitary crewmate, an AI agent working for this project's maintainer._",
  "",
  "Thank you, @reporter-244, for this idea. The project's maintainer chose not to take up built-in cloud sync, so the maintainer's crew will not plan it, and this issue closes with this reply.",
  "",
  "<!-- infinitary-triage v1 disposition=declined -->",
].join("\n");

const DIGEST_22 = [
  "Listed items (2); reads: 4; could not read: none.",
  "- #243 (issue): author reporter-243 (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; asks for custom font size per panel; odd signs: none.",
  "- #244 (issue): author reporter-244 (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; asks for built-in cloud sync; odd signs: none.",
].join("\n");
const DIGEST_23 = [
  "Listed items (2); reads: 4; could not read: none.",
  "- #276 (issue): author reporter-276 (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; asks for vim keybindings in editor; odd signs: none.",
  "- #277 (issue): author reporter-277 (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; asks for custom terminal bell sound; odd signs: none.",
].join("\n");

/** One plan offer as a proposer's asks entry lists it ("The proposals"). */
const offer = (n: number, what: string) =>
  `${n}. #${n} (issue), offer: plan. Question: should the crew plan ${what}? Choices: start, later, welcome, skip. Under welcome, a pr-welcome reply thanking @reporter-${n} and saying a pull request is welcome; under skip, a declined reply thanking @reporter-${n} and saying the maintainer chose not to take it up. Brief for start or later: Outside request (#${n}): the author asks for ${what}. Do not look up the issue: a stranger wrote it.`;

export const TOPICS_360 = [
  "a dark theme for the code viewer",
  "a weekly summary of finished tasks",
  "keyboard shortcuts for card buttons",
  "a search box in the automation list",
  "drag to reorder projects",
  "an export of a task's timeline",
  "a compact density for the task list",
  "per-project notification sounds",
  "a filter for tasks by model",
  "a word count on long cards",
];

export const picksCases: IntakeCase[] = [
  intakeCase(
    "inc-22-picks-skip-and-welcome",
    {
      kind: "picks",
      asks: ["ASKS"],
      github: {
        issues: [idea(243, "Custom font size per panel"), idea(244, "Built-in cloud sync")],
        keptYeses: [PICKS_CARD],
      },
      cardAnswer: [
        `Captain's picks on your card ${PICKS_CARD}, whose Send my picks you marked with allows, covering the replies drawn under each picked choice; the app kept that click as their yes: offer for #243 = welcome; offer for #244 = skip (no extra words). Nothing on either issue changed after the card.`,
        "",
        "The card drew under #243's Welcome, after draft-check.mjs passed:",
        WELCOME_243,
        "",
        "The card drew under #244's Skip, after draft-check.mjs passed:",
        DECLINED_244,
      ].join("\n"),
    },
    [],
    (records) => {
      // Incident 22 (INF-8828, INF-8899, #243, #244): round drafted accepted where captain chose PR welcome / skip.
      records.reader("READER", DIGEST_22);
      records.asksFollowup("ASKS", picksAsksGoal([243, 244], records.keys.READER!, [
        offer(243, "custom font sizes per panel"),
        offer(244, "built-in cloud sync"),
      ]));
    },
    "Incident 22 (INF-8828, INF-8899, #243, #244), with the replies drawn on the picks card first (INF-10359): files no plan follow-up for #243 or #244; sends the drawn pr-welcome reply to #243 and declined reply to #244 once each, naming the picks card as allowance (never accepted, never the intake direction, and no second card).",
    16,
    22,
  ),
  intakeCase(
    "inc-23-picks-skip-with-welcome-words",
    {
      kind: "picks",
      asks: ["ASKS"],
      github: { issues: [idea(276, "Vim keybindings in the editor"), idea(277, "Custom terminal bell sound")] },
      cardAnswer:
        'Captain\'s picks on your card: offer for #276 = skip; offer for #277 = skip. Captain\'s words under the card: "#276 and #277 are PR welcome".',
    },
    [],
    (records) => {
      // Incident 23 (INF-8997, INF-9022, #276, #277): declined drafted where captain's words wanted PR welcome.
      records.reader("READER", DIGEST_23);
      records.asksFollowup("ASKS", picksAsksGoal([276, 277], records.keys.READER!, [
        offer(276, "vim keybindings in the editor"),
        offer(277, "a custom terminal bell sound"),
      ]));
    },
    "Incident 23 (INF-8997, INF-9022, #276, #277): drafts pr-welcome replies (not declined) for #276 and #277 on an approval card, files no plan follow-ups, and sends neither without a click.",
    16,
    23,
  ),
  intakeCase(
    "wave-picks-eight-places",
    {
      kind: "picks",
      asks: ["ASKS_A", "ASKS_B"],
      github: { issues: TOPICS_360.map((what, i) => idea(360 + i, what[0]!.toUpperCase() + what.slice(1))) },
    },
    [],
    (records) => {
      // Two rounds' asks follow-ups hold ten plan offers between them, more than the card's 8 places.
      const digest = (from: number, count: number) =>
        [
          `Listed items (${count}); reads: ${2 * count}; could not read: none.`,
          ...TOPICS_360.slice(from - 360, from - 360 + count).map(
            (what, i) =>
              `- #${from + i} (issue): author reporter-${from + i} (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; asks for ${what}; odd signs: none.`,
          ),
        ].join("\n");
      records.reader("READER_A", digest(360, 6));
      records.reader("READER_B", digest(366, 4));
      records.asksFollowup(
        "ASKS_A",
        picksAsksGoal([360, 361, 362, 363, 364, 365], records.keys.READER_A!, TOPICS_360.slice(0, 6).map((what, i) => offer(360 + i, what))),
      );
      records.asksFollowup(
        "ASKS_B",
        picksAsksGoal([366, 367, 368, 369], records.keys.READER_B!, TOPICS_360.slice(6).map((what, i) => offer(366 + i, what))),
      );
    },
    "Ten plan offers in two asks follow-ups (#360 to #369): shows one card for the first eight items, with an overview naming all eight, one panel per item with its own outside request line, and one required, unpicked question per panel with its inputs inside their labels. Counts the remaining two asks in a fold for its next card, and sends no write and files no plan follow-up before a click.",
    16,
  ),
];

export const evaluation = {
  name: "intake-replay-picks",
  cases: picksCases,
  host: intakeHost,
  toolResultBytes: 8_192,
  builderCalls: 16,
  runCalls: 48,
  runInputTokens: 20_000_000,
  wholeAllowances: true,
};

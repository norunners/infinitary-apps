/**
 * What the brief tells a crewmate on work the crew started itself
 * (`shape.internal_step`), for each deliverable: the captain did not ask for
 * it, so its result goes to the first mate and a card goes up only for what
 * only the captain can give or a fact they should see. Served to the
 * crewmate's model in its brief, so it stays English.
 */

/**
 * The brief's line for a change the crew started itself
 * (`shape.internal_step`, INF-1467, the captain's direction A with their
 * answer "Also a note when it finds something you should see"): the first
 * mate's own, or since INF-4574 one the app filed when a merge card listed
 * it. The captain did not ask for it, so its crewmate puts up only what the
 * captain must give or should see, and a drop or finish goes quiet.
 */
// i18n-exempt: served to the crewmate's model in its brief, stays English
export const FLEET_STARTED_CHANGE_WORDS =
  "The crew started this work itself; the captain did not ask for it. Show the captain a card only for what only they can give - a merge click, a consent, a sign-in - or a note for something you found that they should see. Your report goes to the first mate, and if this task closes without a merge or release, no note reaches the captain.";

/**
 * The same words for an operation the crew started itself (INF-10301): its
 * effect and evidence go to the first mate, and nothing waits on the
 * captain's Got it for a step they never asked for.
 */
// i18n-exempt: served to the crewmate's model in its brief, stays English
export const FLEET_STARTED_OPERATION_WORDS =
  "The crew started this work itself; the captain did not ask for its effect. Put no outcome note up: report what took effect and its evidence to the first mate. Show the captain a card only for what only they can give - a consent, a sign-in, a choice of what they want - and a note only for a fact they should see.";

/**
 * The same words for an answer the crew started itself (INF-4574 change 2,
 * the captain's direction B): its result goes to the first mate, a note is
 * only for a fact the captain should see, and a decision only for what
 * only the captain can give - never a next move the crew can take itself.
 */
// i18n-exempt: served to the crewmate's model in its brief, stays English
export const FLEET_STARTED_ANSWER_WORDS =
  "The crew started this work itself; the captain did not ask for its result, so your report is the answer and goes to the first mate. Show the captain a decision card only for what only they can give - a consent, a sign-in, a choice of what they want - and a note only for a fact they should see, naming who owns each thing still open. A next move you recommend goes in your report, not on a card.";
